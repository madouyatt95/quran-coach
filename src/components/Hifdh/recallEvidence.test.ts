import { expect, it } from 'vitest';
import type { CheckerEvent, PositionEvent } from '@tilawa/hifdh-v2';
import { applyEvidence, emptyEvidence, isRecallGap, pendingRecallGap, reviewRetryVerdict, rewindRecall } from './recallEvidence';

function lockedSpan(first: number, last: number, confidence = .85, per = .07): PositionEvent {
    const start = { surah: 105, ayah: 1, word: first };
    const end = { ...start, word: last };
    return { type: 'position', state: 'locked', v: 1, referenceVersion: 'test', timeMs: 3000, expected: end,
        observed: [{ word: end, span: { start, end }, confidence, per, cost: per }] };
}
it('checks the beginning of a retry when the tracker locks several words later', () => {
    expect(reviewRetryVerdict('1:3', lockedSpan(3, 3), 7)).toBe('matched');
    expect(reviewRetryVerdict('1:3', lockedSpan(3, 4, .53), 7)).toBe('waiting');
    expect(reviewRetryVerdict('1:3', lockedSpan(3, 5, .76, .083), 7)).toBe('matched');
    expect(reviewRetryVerdict('1:3', lockedSpan(4, 6, 1, 0), 7)).toBe('missed');
    expect(reviewRetryVerdict('1:3', lockedSpan(3, 7), 7)).toBe('missed');
    expect(reviewRetryVerdict('1:3', lockedSpan(3, 5, .86, .32), 7)).toBe('waiting');
    expect(reviewRetryVerdict('1:3', { ...lockedSpan(3, 4), spanHold: true }, 7)).toBe('waiting');
});
it('allows the last corrected word to be followed by the next verse in the same breath', () => {
    const continued = lockedSpan(7, 1);
    continued.observed[0].span.end.ayah = 2;
    expect(reviewRetryVerdict('1:7', continued, 7)).toBe('matched');
    continued.observed[0].span.start = { surah: 105, ayah: 2, word: 1 };
    expect(reviewRetryVerdict('1:7', continued, 7)).toBe('missed');
});

it('rewinds the mask to the missing word, leaving previous verses and earlier words visible', () => {
    const heard = new Set(['1:1','1:2','2:1','2:2','2:3','3:1']);
    expect(rewindRecall(heard, 2, 2)).toEqual(new Set(['1:1','1:2','2:1']));
    expect(heard.size).toBe(6);
    expect(isRecallGap('Mot omis')).toBe(true);
    expect(isRecallGap('Passage sauté')).toBe(true);
    expect(isRecallGap('Mot ajouté')).toBe(false);
});

const first: CheckerEvent = {type:'checker', v:1, timeMs:10, id:'a', state:'confirmed', errorClass:'wrong_word',
    location:{surah:112, ayah:1, word:2}, confidence:.9};
const verses = [['قل', 'هو', 'الله', 'أحد']];
it('waits for forward evidence and drops a tentative omission after a self-correction', () => {
    const gap = { ...first, state: 'suspected', errorClass: 'omitted_word' } as const;
    const initial = emptyEvidence();
    expect(applyEvidence(initial, gap, 112, 1, 1, verses)).toBe(initial);
    expect(applyEvidence(initial, {...gap, confidence: .6}, 112, 1, 1, verses, true)).toBe(initial);
    const suspect = applyEvidence(initial, gap, 112, 1, 1, verses, true);
    expect(pendingRecallGap(suspect)).toBeUndefined();
    const advanced = { ...suspect, position: { ayah: 1, word: 3 } };
    expect(pendingRecallGap(advanced)?.[1]).toMatchObject({key:'1:2', tentative:true});
    expect(pendingRecallGap({...advanced, heard: new Set(['1:2'])})).toBeUndefined();
    const weaker = applyEvidence(advanced, {...gap, confidence: .79}, 112, 1, 1, verses, true);
    expect(pendingRecallGap(weaker)).toBeUndefined();
    expect(pendingRecallGap({...weaker, position:{ayah:1, word:4}})?.[0]).toBe('a');
    expect(pendingRecallGap(applyEvidence(advanced, {...gap, state:'resolved'}, 112, 1, 1, verses, true))).toBeUndefined();
    const certain = applyEvidence(advanced, {...gap, state:'confirmed'}, 112, 1, 1, verses, true);
    expect(pendingRecallGap(certain)).toBeUndefined();
    expect(certain.issues.a).toEqual({key:'1:2', label:'Mot omis'});
});
it('indexes the same word as the displayed text and retracts a resolved issue', () => {
    const state = applyEvidence(emptyEvidence(), first, 112, 1, 1, verses);
    expect(state.issues.a.key).toBe('1:2');
    expect(applyEvidence(state, {...first, state:'resolved'}, 112, 1, 1, verses).issues).toEqual({});
    expect(applyEvidence(state, {...first, id:'b', state:'suspected'}, 112, 1, 1, verses)).toBe(state);
});
it('ignores a candidate outside the declared verse and an invalid word', () => {
    const state = emptyEvidence();
    expect(applyEvidence(state, first, 113, 1, 1, verses)).toBe(state);
    expect(applyEvidence(state, {...first, location:{...first.location,word:5}}, 112, 1, 1, verses)).toBe(state);
});
