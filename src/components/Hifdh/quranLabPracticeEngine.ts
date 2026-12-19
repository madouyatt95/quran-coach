import { RecentCoachAudio } from './recentCoachAudio';
import type { observeOmissions } from './tilawaOmissions';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { TajweedDecoded, TajweedHeads } from '@quran-lab/tajweedformer';
import type { QuranLabWorkerInput } from '../../lib/quranLabPracticeWorker';
import type { HeardSound, PronunciationChunk } from './pronunciationLive';

const webKey = (import.meta.env.VITE_QURANLAB_KEY as string | undefined)?.trim();
const ios = Capacitor.getPlatform()==='ios';
const heads = ['log_probs', 'inter1_log_probs', 'timing_log_probs', 'gem', 'attr_qalqalah'] as const;
const sessionHeads = [...heads,'conf'];

export type VoiceEvent = { type: 'speechStarted' | 'interrupted' } | { type: 'ended'; reason: string; error?: unknown };
export type VoiceReference = { units: number[]; wordCount: number };
type VoiceTakeResult = { sounds: HeardSound[]; heads: QuranLabWorkerInput['heads'] };
export type VoiceTake = { extractClip?: (fromMs: number, toMs: number) => string | null; finish: () => Promise<VoiceTakeResult>; cancel: () => Promise<void>; push?: (audio: Float32Array) => void | Promise<void> };
export type VoiceModel = {
    context: string;
    wordBar: number;
    tokenName: (unit: number) => string | null;
    calibration: unknown;
    reference: (surah: number, ayah: number) => Promise<VoiceReference | null>;
    listen: (onChunk: (chunk: PronunciationChunk) => void, onEvent: (event: VoiceEvent) => void,
        signal: AbortSignal, silenceMs: number, shared?: boolean, timed?: boolean, lightweight?: boolean,
        captureAudio?: boolean, omissions?: ReturnType<typeof observeOmissions>) => Promise<VoiceTake>;
    extractClip?: (fromMs: number, toMs: number) => Promise<string | null>;
};
type VoiceClient = {
    download: (progress: (done: number,total: number) => void) => Promise<void>;
    warm: () => Promise<VoiceModel>;
};

type NativeHead = {frames: number; classes: number; samples: string};
type NativeResult = { sounds: HeardSound[]; heads: Record<string,NativeHead> };
const native = registerPlugin<{
    connect: () => Promise<void>;
    download: () => Promise<void>;
    warm: () => Promise<{context: string; wordBar: number; tokenNames: string[]; calibration: string}>;
    reference: (verse: {surah: number; ayah: number}) => Promise<VoiceReference>;
    startTake: (run: {id: string; silenceMs: number; shared: boolean; timed: boolean; lightweight?: boolean; captureAudio?: boolean}) => Promise<void>;
    pushTake: (input: {id: string; audio: string}) => Promise<void>;
    finishTake: (run: {id: string}) => Promise<NativeResult>;
    cancelTake: (run: {id: string}) => Promise<void>;
    extractClip: (input: {fromMs: number; toMs: number}) => Promise<{wavBase64: string}>;
    trace: (input: {message: string}) => Promise<void>;
    addListener(event: 'downloadProgress', callback: (progress: { done: number; total: number }) => void): Promise<PluginListenerHandle>;
    addListener(event: 'takeChunk', callback: (chunk: Omit<PronunciationChunk,'early'|'final'|'timing'|'qalqalah'> &
        { id: string; early?: NativeHead; final?: NativeHead; timing?: NativeHead; qalqalah?: NativeHead; gem?: NativeHead }) => void): Promise<PluginListenerHandle>;
    addListener(event: 'takeEvent', callback: (event: { id: string; type: 'speechStarted' | 'interrupted' | 'ended'; reason?: string; code?: string }) => void): Promise<PluginListenerHandle>;
}>('QuranLabVoice');

export const pronunciationAvailable = ios
    ? Capacitor.isPluginAvailable('QuranLabVoice')
    : !!webKey?.startsWith('qlk_v1_') && typeof navigator!=='undefined' && !!navigator.mediaDevices?.getUserMedia;

export function traceQuranLab(message: string) {
    if (ios && Capacitor.isPluginAvailable('QuranLabVoice')) {
        void native.trace({ message }).catch(() => undefined);
    }
}

function phoneSamples(samples: string) {
    const bytes=Uint8Array.from(atob(samples),character=>character.charCodeAt(0));
    return new Float32Array(bytes.buffer);
}
function decodeHead(head: NativeHead | undefined) {
    return head && { frames: head.frames, classes: head.classes, values: phoneSamples(head.samples) };
}

function encodeAudio(audio: Float32Array) {
    const bytes = new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength);
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 4096) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 4096));
    }
    return btoa(binary);
}

async function nativeTake(onChunk: (chunk: PronunciationChunk) => void, onEvent: (event: VoiceEvent) => void,
    signal: AbortSignal, silenceMs: number, shared = false, timed = false, lightweight = false, captureAudio = false): Promise<VoiceTake> {
    const id=crypto.randomUUID();
    const listeners: PluginListenerHandle[]=[];
    const cleanup=async()=>{
        signal.removeEventListener('abort', abort);
        await Promise.allSettled(listeners.splice(0).map(listener=>listener.remove()));
    };
    const cancel=async()=>{
        try { await native.cancelTake({id}); }
        finally { await cleanup(); }
    };
    const abort=()=>{void cancel().catch(()=>undefined);};
    try {
        listeners.push(await native.addListener('takeChunk',chunk=>{
            if (chunk.id!==id||signal.aborted) return;
            const {early,final,timing,qalqalah,gem,sounds,settled,firstFrame,endMs}=chunk;
            onChunk({sounds,settled,firstFrame,endMs,early:decodeHead(early),final:decodeHead(final),
                timing:decodeHead(timing),qalqalah:decodeHead(qalqalah),gem:decodeHead(gem)});
        }));
        listeners.push(await native.addListener('takeEvent',event=>{
            if (event.id!==id||signal.aborted) return;
            if (event.type==='ended') onEvent({type:'ended',reason:event.reason??'error',error:event.code?{code:event.code}:undefined});
            else onEvent({type:event.type});
        }));
        signal.throwIfAborted();
        signal.addEventListener('abort',abort,{once:true});
        await native.startTake({id,silenceMs,shared,timed,lightweight,captureAudio});
        return {
            cancel,
            push: shared ? audio => native.pushTake({ id, audio: encodeAudio(audio) }) : undefined,
            finish:async()=>{
                try {
                    const result=await native.finishTake({id});
                    const data: QuranLabWorkerInput['heads']={};
                    for (const name of heads) {
                        const head=result.heads[name];
                        if (head) data[name]={frames:head.frames,classes:head.classes,values:phoneSamples(head.samples)};
                    }
                    return { sounds:result.sounds,heads:data };
                } finally { await cleanup(); }
            },
        };
    } catch (error) {
        await cleanup();
        throw error;
    }
}

async function connectNative(): Promise<VoiceClient> {
    await native.connect();
    return {
        download: async progress=>{
            const listener=await native.addListener('downloadProgress',event=>progress(event.done,event.total));
            try { await native.download(); }
            finally { await listener.remove(); }
        },
        warm: async()=>{
            const model=await native.warm();
            return {
                context:model.context,
                wordBar:model.wordBar,
                tokenName:unit=>model.tokenNames[unit]??null,
                calibration:model.calibration?JSON.parse(model.calibration):null,
                reference:(surah,ayah)=>native.reference({surah,ayah}),
                listen:nativeTake,
                extractClip: async (fromMs, toMs) => {
                    try {
                        const res = await native.extractClip({ fromMs: Math.max(0, Math.round(fromMs)), toMs: Math.max(0, Math.round(toMs)) });
                        return res.wavBase64 ? `data:audio/wav;base64,${res.wavBase64}` : null;
                    } catch {
                        return null;
                    }
                },
            };
        },
    };
}

function readSounds(decoded: TajweedDecoded): HeardSound[] {
    return (decoded.tokens.length?decoded.tokens:decoded.words.flatMap(word=>word.tokens))
        .map(({id,firstMs,lastMs,confidence})=>({id,firstMs,lastMs,confidence}));
}

function readHeads(result: TajweedHeads): QuranLabWorkerInput['heads'] {
    const data: QuranLabWorkerInput['heads']={};
    for (const name of heads) {
        const head=result.get(name);
        if (head) data[name]={frames:head.frames,classes:head.classes,values:head.values};
    }
    return data;
}

async function connectWeb(): Promise<VoiceClient> {
    if (!webKey) throw new Error('Clé web absente');
    const {TajweedClient, Microphone}=await import('@quran-lab/tajweedformer');
    const client=await TajweedClient.create({key:webKey});
    return {
        download:async progress=>{
            await client.prefetch({onProgress:({bytesDone,bytesTotal})=>progress(bytesDone,bytesTotal)});
        },
        warm:async()=>{
            const model=await client.model();
            const context=model.defaultContext;
            return {
                context,
                wordBar:model.tokens.wordBar,
                tokenName:unit=>model.tokens.name(unit),
                calibration:model.calibration?.json??null,
                reference:async(surah,ayah)=>{
                    if (!model.reference) return null;
                    await model.reference.fetch();
                    return model.reference.units(surah,ayah);
                },
                listen:async(onChunk,onEvent,signal,silenceMs,shared,timed,lightweight,captureAudio,omissions)=>{
                    signal.throwIfAborted();
                    const options: NonNullable<Parameters<typeof model.listen>[0]> = {context,heads:lightweight ? ['log_probs','conf'] : sessionHeads,endOnSilenceMs:silenceMs,
                        onChunk:chunk=>onChunk({sounds:readSounds(chunk.decoded),settled:chunk.decoded.settled,
                            firstFrame:chunk.firstFrame,endMs:chunk.endMs,
                            early:lightweight ? undefined : chunk.heads.get('inter1_log_probs')??undefined,
                            final:lightweight ? undefined : chunk.heads.get('log_probs')??undefined,
                            timing:timed && !lightweight ? chunk.heads.get('timing_log_probs')??undefined : undefined,
                            gem:timed && !lightweight ? chunk.heads.get('gem')??undefined : undefined,
                            qalqalah:timed && !lightweight ? chunk.heads.get('attr_qalqalah')??undefined : undefined}),
                        onEvent:event=>{if(event.type==='speechStarted'||event.type==='interrupted'||event.type==='ended')onEvent(event);},
                    };
                    const mic = captureAudio && !shared ? await Microphone.open() : null;
                    const audio = mic ? new RecentCoachAudio() : null;
                    let closed = false;
                    const close = () => {
                        if (closed) return;
                        closed = true;
                        omissions?.stop();
                        mic?.close();
                        signal.removeEventListener('abort', close);
                        document.removeEventListener('visibilitychange', hidden);
                        window.removeEventListener('pagehide', interrupt);
                    };
                    const interrupt = () => {
                        if (closed) return;
                        close();
                        onEvent({ type: 'interrupted' });
                    };
                    const hidden = () => { if (document.hidden) interrupt(); };
                    let session;
                    try {
                        signal.throwIfAborted();
                        session = mic ? model.session({ ...options, sampleRate: mic.sampleRate })
                            : shared ? model.session(options) : await model.listen(options);
                    } catch (error) {
                        mic?.close();
                        throw error;
                    }
                    if (mic && audio) {
                        signal.addEventListener('abort', close, { once: true });
                        document.addEventListener('visibilitychange', hidden);
                        window.addEventListener('pagehide', interrupt);
                        void (async () => {
                            for await (const samples of mic.samples()) {
                                if (closed || signal.aborted) break;
                                audio.append(samples, mic.sampleRate);
                                session.push(samples);
                                omissions?.push(samples, mic.sampleRate);
                            }
                        })().catch(() => { if (!signal.aborted) interrupt(); });
                    }
                    return {
                        extractClip: audio ? (from, to) => audio.clip(from, to) : undefined,
                        cancel:()=>{ close(); return session.cancel(); },
                        push: shared ? audio => session.push(audio) : undefined,
                        finish:async()=>{
                            close();
                            const output=await session.finish();
                            return {sounds:readSounds(output.decoded()),heads:readHeads(output)};
                        },
                    };
                },
            };
        },
    };
}

let connected: Promise<VoiceClient> | undefined;
export function connectQuranLab() {
    connected ??= (ios?connectNative():connectWeb()).catch(error=>{
        connected=undefined;
        throw error;
    });
    return connected;
}
