import type { EngineEvent } from '@tilawa/hifdh-v2';

export function reachedRecallEnd(event: EngineEvent, surah: number, ayah: number, lastWord: number) {
    if (event.type !== 'position' || event.state !== 'locked' || event.hold || event.spanHold || lastWord < 1) return false;
    const position = event.observed[0];
    return !!position && position.word.surah === surah && position.word.ayah === ayah
        && position.word.word === lastWord && position.confidence >= .7;
}

export function nextRecallPrompt(kind: 'duo' | 'link', target: number, end: number) {
    const model = target + 1;
    return model + Number(kind === 'link') <= end ? model : null;
}

/** In guided turns, finish the learner's response after speech followed by a pause. */
export function recallAnswerEndpoint(words: number, onPause: () => void) {
    let spoken=0, lastSound=0, ended=false;
    const minimum=Math.max(500,Math.min(2800,words*180));
    const pause=words>8 ? 2800 : 1850;
    return (samples: Float32Array, startMs: number)=>{
        if (ended || !samples.length) return;
        const duration=samples.length/16;
        const power=samples.reduce((sum,sample)=>sum+sample*sample,0)/samples.length;
        if (power>=.00013) {
            spoken+=duration;
            lastSound=startMs+duration;
        } else if (spoken>=minimum && startMs+duration-lastSound>=pause) {
            ended=true;
            onPause();
        }
    };
}
