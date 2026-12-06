import { expect, it, vi } from 'vitest';
import type { PositionEvent } from '@tilawa/hifdh-v2';
import { nextRecallPrompt, reachedRecallEnd, recallAnswerEndpoint } from './recallCourse';

it('waits for the last confidently located word before switching performers',()=>{
    const word={ surah:112, ayah:2, word:2 };
    const position={ word, span:{start:{...word,word:1},end:word}, confidence:.94, cost:0, per:0 };
    const event:PositionEvent={ type:'position', v:1, timeMs:3000, referenceVersion:'test', expected:null,
        observed:[position], state:'locked' };
    expect(reachedRecallEnd(event,112,2,2)).toBe(true);
    expect(reachedRecallEnd({...event,hold:'start'},112,2,2)).toBe(false);
    expect(reachedRecallEnd({...event,observed:[{...position,confidence:.62}]},112,2,2)).toBe(false);
    expect(reachedRecallEnd(event,112,3,2)).toBe(false);
});

it('keeps the original echo and alternating exam sequences within the selected passage',()=>{
    expect(nextRecallPrompt('duo',1,4)).toBe(2);
    expect(nextRecallPrompt('duo',3,4)).toBe(4);
    expect(nextRecallPrompt('duo',4,4)).toBeNull();
    expect(nextRecallPrompt('link',2,4)).toBe(3);
    expect(nextRecallPrompt('link',2,3)).toBeNull();
    expect(nextRecallPrompt('link',4,4)).toBeNull();
});

it('ends a guided response once after sustained speech and a pause', () => {
    const end = vi.fn();
    const accept = recallAnswerEndpoint(2, end);
    const quiet = new Float32Array(400 * 16);
    const voice = new Float32Array(650 * 16).fill(.07);
    accept(quiet, 2100);
    expect(end).not.toHaveBeenCalled();
    accept(voice, 2900);
    accept(quiet, 3800);
    expect(end).not.toHaveBeenCalled();
    accept(quiet, 5100);
    accept(quiet, 6300);
    expect(end).toHaveBeenCalledTimes(1);
});
