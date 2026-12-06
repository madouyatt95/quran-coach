import type { HeardSound } from './pronunciationLive';

export type MouthPose = 'rest' | 'closed' | 'open' | 'round' | 'spread' | 'soft' | 'teeth';
type Cue = { pose: MouthPose; start: number; end: number };
export type CoachSpeech = { cues: Cue[]; source: 'audio' | 'reference'; duration: number; word: number };

function pose(id: number): MouthPose {
    if (id===3 || id===25) return 'closed';
    if (id===31 || id===34 || id===7 || id===19) return 'open';
    if (id===28 || id===33 || id===36) return 'round';
    if (id===29 || id===32 || id===35) return 'spread';
    if ([4,5,9,10,12,13,14,15,18,21].includes(id)) return 'teeth';
    return 'soft';
}

export function soundsToSpeech(sounds: readonly HeardSound[], duration: number, word: number): CoachSpeech | undefined {
    const cues = sounds.filter(sound=>sound.id>=2 && sound.id<=36 && (sound.confidence??0)>=.35
        && sound.firstMs>=0 && sound.firstMs<duration).map(sound=>({
        pose:pose(sound.id), start:sound.firstMs, end:Math.min(duration,Math.max(sound.firstMs+32,sound.lastMs+40)),
    }));
    return cues.length ? { cues, source:'audio', duration, word } : undefined;
}

function referenceSpeech(units: readonly number[], from: number, to: number, duration: number, word: number): CoachSpeech {
    const phonemes=units.filter(id=>id>=2 && id<=36);
    const weights=phonemes.map(id=>id>=34 ? 2.4 : id>=31 ? 1.2 : id===3 || id===25 ? .75 : 1);
    let start=from;
    const scale=(to-from)/Math.max(1,weights.reduce((sum,size)=>sum+size,0));
    const cues=phonemes.map((id,i)=>{
        const end=start+weights[i]*scale;
        const cue={ pose:pose(id), start, end };
        start=end;
        return cue;
    });
    return { cues, source:'reference', duration, word };
}

export function estimateCoachSpeech(units: readonly number[], word: number) {
    return referenceSpeech(units,45,940,1000,word);
}

/** Shape the mouth before a sound starts and hold its shape through a long vowel. */
export function mouthAt(speech: CoachSpeech, time: number, audioDuration: number) {
    const t=time*(speech.duration>0 && audioDuration>0 ? speech.duration/audioDuration : 1);
    const { cues }=speech;
    const index = cues.findIndex(cue => t < cue.start + 32);
    const to = cues[index], from = index < 0 ? cues.at(-1) : cues[index - 1];
    const start = to ? Math.max(0, to.start - 54, from ? from.start + 32 : 0) : Infinity;
    const rest = !from || !to || to.start - from.end > 132;
    function transition(left: MouthPose, right: MouthPose, at: number, duration: number) {
        const phase = Math.max(0, Math.min(1, (t - at) / duration));
        if (phase <= 0 || left === right) return {left, right:left, blend:0};
        if (phase >= 1) return {left:right, right, blend:0};
        return {left, right, blend:phase * phase * (3 - 2 * phase)};
    }
    if (to && t >= start) {
        return transition(rest ? 'rest' : from!.pose, to.pose, start, to.start + 32 - start);
    }
    if (rest && from) return transition(from.pose, 'rest', from.end, Math.min(90, start - from.end));
    const held = from?.pose ?? 'rest';
    return {left:held, right:held, blend:0};
}

type Analyzer = (pcm: Float32Array, signal: AbortSignal) => Promise<HeardSound[]>;
const measurements = new Map<string, { samples: number; sounds: HeardSound[] }>();

export async function speechForClip(url: string, units: readonly number[], word: number, analyze: Analyzer, signal: AbortSignal) {
    const cached=measurements.get(url);
    if (cached) {
        const duration=cached.samples/16;
        const track=soundsToSpeech(cached.sounds,duration,word);
        if (track) return track;
    }
    try {
        const clipSignal=AbortSignal.any([signal,AbortSignal.timeout(1600)]);
        const response=await fetch(url,{signal:clipSignal});
        if (!response.ok) throw Error('Audio indisponible');
        const decoder=new OfflineAudioContext(1,1,16000);
        const decoded=await decoder.decodeAudioData(await response.arrayBuffer());
        clipSignal.throwIfAborted();
        const pcm=decoded.getChannelData(0);
        const duration=pcm.length/16;
        const sounds=pcm.length<=16000*12 ? await analyze(pcm,clipSignal).catch(()=>[]) : [];
        signal.throwIfAborted();
        const track=soundsToSpeech(sounds,duration,word);
        if (track) {
            if (measurements.size>=40) {
                const oldest=measurements.keys().next().value;
                if (oldest) measurements.delete(oldest);
            }
            measurements.set(url,{ samples:pcm.length, sounds });
            return track;
        }
        let first = 0, last = pcm.length - 1;
        while (first<last && Math.abs(pcm[first])<.018) first++;
        while (last>first && Math.abs(pcm[last])<.018) last--;
        return referenceSpeech(units,first/16,last/16,duration,word);
    } catch (error) {
        if (signal.aborted) throw error;
        // The known sounds still provide articulation if the recording cannot be analyzed locally.
        return estimateCoachSpeech(units,word);
    }
}
