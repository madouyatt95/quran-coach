import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { useAudioPlayerStore } from '../../stores/audioPlayerStore';
import { playClip, type RecallClip } from './recallPlayback';
import type { MemoryPlayerPreferences } from './memoryPlayerPreferences';
import { useRepeatTurn } from './useRepeatTurn';
import { primeAudioElement } from '../../lib/audioUnlock';
import type { CoachSpeech } from './coachSpeech';

export type MemoryAudioStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'turn';
interface Playback {
    status: MemoryAudioStatus;
    label: string;
    round: number;
    total: number;
    verseKey?: string;
    speech?: CoachSpeech;
}

type Clip = RecallClip | (() => Promise<RecallClip>);
const idle: Playback = { status: 'idle', label: '', round: 1, total: 1 };
const rates = [0.5, 0.75, 1];
const roundCount = (plan?: MemoryPlayerPreferences) => plan?.progressive ? rates.length : plan?.repetitions ?? 1;
const roundRate = (plan: MemoryPlayerPreferences | undefined, round: number) =>
    plan?.progressive ? rates[round - 1] : plan?.speed ?? 1;
// The native WebView already allows playback. Playing silence there can interrupt native capture.
const requiresBrowserGesture = !Capacitor.isNativePlatform();

export function useMemoryAudio(onVerse: (verse: number) => void) {
    const audio = useRef<HTMLAudioElement>(null);
    const playback = useRef<AbortController | null>(null);
    const activePractice = useRef<{ plan: MemoryPlayerPreferences; round: number } | null>(null);
    const priming = useRef<AbortController | null>(null);
    const primed = useRef(false);
    const [state, setState] = useState<Playback>(idle);
    const [activeWord, setActiveWord] = useState<string | null>(null);
    const turn = useRepeatTurn();

    const stop = useCallback(() => {
        playback.current?.abort();
        playback.current = null;
        activePractice.current = null;
        if (priming.current) {
            priming.current = null;
            audio.current?.pause();
        }
        turn.clear();
        setActiveWord(null);
        setState(idle);
    }, [turn.clear]);

    useEffect(() => {
        const suspend = () => { if (document.hidden) stop(); };
        document.addEventListener('visibilitychange', suspend);
        return () => {
            document.removeEventListener('visibilitychange', suspend);
            playback.current?.abort();
        };
    }, [stop]);

    function waitForTurn(signal: AbortSignal) {
        return new Promise<void>((resolve, reject) => {
            signal.throwIfAborted();
            const abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort, { once: true });
            turn.complete(true, () => {
                signal.removeEventListener('abort', abort);
                resolve();
            });
        });
    }

    function prime() {
        const element=audio.current;
        if(!requiresBrowserGesture||!element||primed.current||priming.current||playback.current||!navigator.vendor.includes('Apple'))return;
        const request=new AbortController();
        priming.current=request;
        void primeAudioElement(element).then(()=>{primed.current=true;}).catch(()=>undefined).finally(()=>{
            if(priming.current!==request)return;
            priming.current=null;
            element.pause();
        });
    }

    async function listen(load: (signal: AbortSignal) => Clip[] | Promise<Clip[]>, after = '', practice?: MemoryPlayerPreferences) {
        stop();
        const element = audio.current;
        if (!element) return;
        const run = new AbortController();
        const { signal } = run;
        playback.current = run;
        const session = practice ? { plan: { ...practice }, round: 1 } : null;
        activePractice.current = session;
        const plan = session?.plan;
        const player = useAudioPlayerStore.getState();
        if (player.isPlaying) player.togglePlay();
        setState({ ...idle, status: 'loading', label: 'Préparation de l’écoute…' });
        try {
            const source = load(signal);
            if (requiresBrowserGesture && !primed.current && navigator.vendor.includes('Apple') && navigator.userActivation?.isActive
                && (!Array.isArray(source) || source.some(clip => typeof clip==='function'))) {
                priming.current = run;
                void primeAudioElement(element).then(() => { primed.current = true; }).catch(() => undefined);
            }
            const clips = Array.isArray(source) ? source : await source;
            signal.throwIfAborted();
            if (priming.current===run) { priming.current=null; element.pause(); }
            if (!clips.length) throw Error('Aucun extrait à écouter.');
            const groups = plan?.unit === 'verse' ? clips.map(clip => [clip]) : [clips];
            const prepared = new Map<Clip,RecallClip>();
            do {
                for (const group of groups) {
                    for (let round = 1; round <= roundCount(plan); round++) {
                        if (session) session.round = round;
                        for (const item of group) {
                            signal.throwIfAborted();
                            const clip = prepared.get(item) ?? (typeof item === 'function' ? await item() : item);
                            signal.throwIfAborted();
                            prepared.set(item,clip);
                            if (clip.ayah) onVerse(clip.ayah);
                            setState({ status: 'loading', label: clip.label, round, total: Math.max(round,roundCount(plan)),
                                verseKey:clip.verseKey, speech:clip.speech });
                            const playing = playClip(element, clip, signal, roundRate(plan,round), setActiveWord);
                            const spoken = clip.analyzeSpeech?.(signal).then(speech => {
                                if (!signal.aborted && !element.ended) setState(current => ({...current,speech}));
                            }).catch(() => undefined);
                            try {
                                await playing;
                            } finally {
                                // The mic can open again once the local example analysis releases the voice model.
                                await spoken;
                            }
                        }
                        if (plan?.alternate) {
                            setState({ status: 'turn', label: 'À ton tour de réciter', round, total: Math.max(round,roundCount(plan)) });
                            await waitForTurn(signal);
                        }
                    }
                }
            } while (plan?.loop && !signal.aborted);
            if (!signal.aborted) setState({ ...idle, label: after });
            return !signal.aborted;
        } catch (error) {
            if (!signal.aborted) setState({ ...idle, label: error instanceof Error ? error.message : 'Extrait indisponible.' });
        } finally {
            if (playback.current === run) {
                if (priming.current===run) { priming.current=null; element.pause(); }
                playback.current = null;
                activePractice.current = null;
                turn.clear();
            }
        }
    }

    function updatePace({ speed, repetitions }: Pick<MemoryPlayerPreferences, 'speed' | 'repetitions'>) {
        const session = activePractice.current;
        if (!session) return;
        Object.assign(session.plan, { speed, repetitions, progressive: false });
        const element = audio.current;
        if (element && !priming.current) {
            element.defaultPlaybackRate = speed;
            element.playbackRate = speed;
        }
        setState(current => ({ ...current, total: Math.max(current.round, repetitions) }));
    }

    function pause() {
        if (state.status !== 'playing') return;
        audio.current?.pause();
        setState(current => ({ ...current, status: 'paused' }));
    }

    function resume() {
        if (state.status !== 'paused') return;
        void audio.current?.play().catch(() => stop());
    }

    function markPlaying() {
        if (!playback.current || priming.current) return;
        primed.current = true;
        turn.playing();
        setState(current => ({ ...current, status: 'playing' }));
    }

    return {
        ...state,
        activeWord,
        audio,
        listen,
        updatePace,
        prime,
        stop,
        pause,
        resume,
        markPlaying,
        markSilent: turn.pause,
    };
}
