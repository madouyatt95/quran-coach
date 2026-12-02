import { expect, it } from 'vitest';
import type { CheckerEvent } from '@tilawa/hifdh-v2';
import { applyEvidence, emptyEvidence } from './recallEvidence';

const first: CheckerEvent = {type:'checker', v:1, timeMs:10, id:'a', state:'confirmed', errorClass:'wrong_word',
    location:{surah:112, ayah:1, word:2}, confidence:.9};
const verses = [['قل', 'هو', 'الله', 'أحد']];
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
