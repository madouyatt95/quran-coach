import { describe, expect, it } from 'vitest';
import { vocalizedOmission } from './hifdhOmission';
import { pronunciationSites } from './pronunciationLive';
import { pronunciationProgress, pronunciationReference } from './pronunciationFeedback';

const hear = (units: number[], confidence = .98) => units.map((id, i) => ({
    id, confidence, firstMs: i * 80, lastMs: i * 80 + 45,
}));

describe('masked recall evidence', () => {
    const first = [2, 32, 26, 35];
    const second = [2, 31, 26, 31];
    const tail = [13, 31, 3, 33, 23, 31];
    const sites = pronunciationSites([...first, 1, ...second, 1, ...tail], 1);
    it('can distinguish adjacent words sharing the same consonants by their vowels', () => {
        expect(vocalizedOmission(sites, hear([...second, ...tail]))).toEqual({ word: 1, incomplete: false });
        expect(vocalizedOmission(sites, hear([...first, ...tail]))).toEqual({ word: 2, incomplete: false });
    });
    it('asks for confirmation without a penalty for one of two identical occurrences', () => {
        const doubled = pronunciationSites([...first, 1, ...first, 1, ...tail], 1);
        expect(vocalizedOmission(doubled, hear([...first, ...tail]))).toEqual({ word: 2, incomplete: true });
        expect(vocalizedOmission(doubled, hear([...first, ...first, ...tail]))).toBeUndefined();
    });
    it('ignores a pause, a single changed vowel, short or uncertain audio', () => {
        expect(vocalizedOmission(sites, hear(first))).toBeUndefined();
        expect(vocalizedOmission(sites, hear([...first, 2, 33, 26, 31]))).toBeUndefined();
        expect(vocalizedOmission(sites, hear([...first, ...tail.slice(0, 2)]))).toBeUndefined();
        expect(vocalizedOmission(sites, hear([...second, ...tail], .55))).toBeUndefined();
    });
    it('only asks about a near-identical ending once the next verse has started', () => {
        const twice = pronunciationSites([...tail, 1, 9, 31, 23, 31, 30, 1, 9, 31, 23, 34], 1);
        const oneEnding = hear([...tail, 9, 31, 23, 34]);
        expect(vocalizedOmission(twice, oneEnding)).toBeUndefined();
        expect(vocalizedOmission(twice, oneEnding, true)).toEqual({ word: 2, incomplete: true });
        expect(vocalizedOmission(twice, hear([...tail, 9, 31, 23, 31, 30]), true)).toBeUndefined();
        expect(vocalizedOmission(twice, hear([...tail, 9, 31, 23, 34], .4), true)).toBeUndefined();
        expect(vocalizedOmission(twice, hear([...tail, 9, 31, 23, 31, 30, 9, 31, 23, 34]), true)).toBeUndefined();
    });
    it('a tracking jump cannot reveal a deleted word or the words beyond it', () => {
        const ref = pronunciationReference([2, 5, 6, 1, 7, 8, 1, 9, 10, 11, 12], 1);
        let revealed = 0;
        const tracked = pronunciationProgress(ref, [2, 5, 6, 9, 10, 11, 12], { onHeardPrefix: n => { revealed = n; } });
        expect(tracked.position).toBe(3);
        expect(revealed).toBe(1);
    });
});
