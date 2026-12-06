import { describe, expect, it } from 'vitest';
import { alignContinuousStream, buildContinuousTrack, mapRefWordToPrinted } from './continuousAligner';
import type { HeardSound } from './pronunciationLive';

function hear(ids: number[], confidence = 0.72): HeardSound[] {
    return ids.map((id, i) => ({ id, firstMs: i * 90, lastMs: i * 90 + 55, confidence }));
}

describe('continuousAligner', () => {
    // Surah Al-Asr (103): v1 وَٱلْعَصْرِ | v2 إِنَّ ٱلْإِنسَـٰنَ لَفِى خُسْرٍ
    const v1 = [28, 31, 24, 19, 31, 15, 11]; // 1 word, 5 consonants: [28, 24, 19, 15, 11]
    const v2 = [2, 32, 26, 31, 1, 24, 2, 32, 26, 13, 34, 26, 31, 1, 24, 31, 21, 35, 1, 8, 33, 13, 11]; // 4 words

    it('skips Basmala, tolerates waqf-dropped final consonant on Al-Asr 103:1, and transitions smoothly to 103:2 at human-mic confidence', () => {
        const track = buildContinuousTrack(
            [
                { verse: 1, units: v1, printedWordCount: 1 },
                { verse: 2, units: v2, printedWordCount: 4 },
            ],
            1,
        );
        const basmala = [3, 32, 13, 25, 32, 24, 34, 27, 32, 11, 31, 7, 25, 34, 26, 32, 11, 31, 7, 35, 25];
        const v1Clipped = [28, 31, 24, 19, 31, 15]; // final ر (11) dropped at waqf!
        const v2Start = [2, 32, 26, 31, 24, 2, 32, 26, 13, 34, 26]; // إِنَّ ٱلْإِنسَـٰنَ

        // After Basmala + clipped v1 with a brief pause -> completes verse 1!
        const atV1 = alignContinuousStream(track, hear([...basmala, ...v1Clipped], 0.68), {
            allowFreeStart: true,
            pauseMs: 500,
        });
        expect(atV1).not.toBeNull();
        expect(atV1!.verse).toBe(1);
        expect(atV1!.word).toBe(1);
        expect(atV1!.verseComplete).toBe(true);
        expect(atV1!.onsetSoundIndex).toBe(basmala.length);

        // Continuing seamlessly into v2 -> immediately advances to verse 2 word 2 and locates exact v2 sound offset!
        const atV2 = alignContinuousStream(track, hear([...basmala, ...v1Clipped, ...v2Start], 0.68), {
            allowFreeStart: true,
        });
        expect(atV2).not.toBeNull();
        expect(atV2!.verse).toBe(2);
        expect(atV2!.word).toBe(2);
        expect(atV2!.verseSoundOffset).toBe(basmala.length + v1Clipped.length);
    });

    it('recovers smoothly after a correction even if the user re-reads the corrected word before continuing', () => {
        // Modeled on Al-Humazah 104:1: w1 وَيْلٌ | w2 لِّكُلِّ | w3 هُمَزَةٍ | w4 لُّمَزَةٍ
        const humazah1 = [
            28, 31, 29, 24, 1, // w1
            24, 32, 23, 33, 24, 1, // w2 (just corrected)
            27, 33, 25, 31, 12, 31, 4, 1, // w3
            24, 33, 25, 31, 12, 31, 4, // w4
        ];
        const track = buildContinuousTrack([{ verse: 1, units: humazah1, printedWordCount: 4, fromWord: 3 }], 1);
        // User re-reads w2 (لِّكُلِّ) then w3 (هُمَزَةٍ) + w4 (لُّمَزَةٍ)
        const spoken = hear([24, 32, 23, 33, 24, 27, 33, 25, 31, 12, 31, 4, 24, 33, 25, 31, 12, 31, 4], 0.7);
        const res = alignContinuousStream(track, spoken, { allowFreeStart: true });
        expect(res).not.toBeNull();
        expect(res!.verse).toBe(1);
        expect(res!.word).toBe(4);
        expect(res!.verseComplete).toBe(true);
    });

    it('maps reference words proportionally when printed word count differs from Quran Lab wordBar count', () => {
        expect(mapRefWordToPrinted(1, 5, 4)).toBe(1);
        expect(mapRefWordToPrinted(5, 5, 4)).toBe(4);
        expect(mapRefWordToPrinted(3, 6, 4)).toBe(2);
    });

    it('rejects unrelated noise / wrong surah speech', () => {
        const track = buildContinuousTrack([{ verse: 1, units: v1, printedWordCount: 1 }], 1);
        const randomNoise = hear([5, 6, 17, 18, 22, 16, 14], 0.8);
        expect(alignContinuousStream(track, randomNoise, { allowFreeStart: true })).toBeNull();
    });
});
