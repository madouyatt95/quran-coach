import { describe, expect, it } from 'vitest';
import alFatiha from '../../public/data/quranlab-phonetics-v1/1.json';
import alBaqara from '../../public/data/quranlab-phonetics-v1/2.json';
import { matchQuranLabAnnotations, type QuranLabAnnotationRow } from './quranLabAnnotations';

describe('Quran Lab phonetic annotations', () => {
    it('matches the canonical Basmala with the word boundaries preserved', () => {
        const annotated = matchQuranLabAnnotations(alFatiha[0] as unknown as QuranLabAnnotationRow,
            [3, 32, 13, 25, 32, 1, 24, 34, 27, 32, 1, 11, 31, 7, 25, 34, 26, 32, 1, 11, 31, 7, 35, 25]);
        expect(annotated?.geminate).toEqual([5, 9, 16]);
        expect(annotated?.lengthening).toContainEqual({ unit: 19, class: 'free', scoring: [2, 3, 4, 5, 6] });
    });

    it('keeps the phonetic position and scoring tolerance for muttasil', () => {
        const row = alBaqara[4] as unknown as QuranLabAnnotationRow;
        const expected = Uint8Array.from(atob(row[0]), character => character.charCodeAt(0));
        expect(matchQuranLabAnnotations(row, expected)?.lengthening[0]).toEqual({
            unit: 3, class: 'muttasil', scoring: [4, 5, 6],
        });
    });

    it('does not apply timings or gemination if the reference vocabulary changes', () => {
        const row = alFatiha[0] as unknown as QuranLabAnnotationRow;
        const expected = Uint8Array.from(atob(row[0]), character => character.charCodeAt(0));
        expected[1] = 31;
        expect(matchQuranLabAnnotations(row, expected)).toBeUndefined();
        expect(matchQuranLabAnnotations(row, expected.filter(unit => unit !== 1))).toBeUndefined();
    });
});
