// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createJSONStorage } from 'zustand/middleware';
import { createMemoryStorage } from '../test/memoryStorage';
import {
    computeRecitationProfile,
    computeRecurringWords,
    computeSurahProgress,
    useCoachHistoryStore,
} from './coachHistoryStore';
import { useSRSStore } from './srsStore';
import { computeCoachSummary, type CoachMistake } from '../components/Hifdh/useCoachSessionStats';

function makeLetterMistake(
    surah: number,
    ayah: number,
    word: number,
    wordText: string,
    targetGlyph: string,
    observedGlyph: string,
    ts = 1000,
): CoachMistake {
    return {
        id: `${surah}:${ayah}:${word}:cons_sub:1`,
        surah,
        ayah,
        word,
        wordCount: 4,
        wordText,
        status: 'corrected',
        timestamp: ts,
        finding: {
            kind: 'letter',
            check: 'cons_sub',
            unit: 1,
            word,
            experimental: false,
            expected: 4,
            heard: 17,
            letter: targetGlyph,
            target: 'Lettre à prononcer',
            observed: 'Lettre reconnue',
            targetGlyph,
            observedGlyph,
        },
    };
}

function makeWordOmission(
    surah: number,
    ayah: number,
    word: number,
    wordCount: number,
    wordText: string,
    ts = 2000,
): CoachMistake {
    return {
        id: `${surah}:${ayah}:${word}:word`,
        surah,
        ayah,
        word,
        wordCount,
        wordText,
        status: 'open',
        timestamp: ts,
        finding: { kind: 'word', word, label: 'Mot omis' },
    };
}

describe('coachHistoryStore', () => {
    beforeEach(() => {
        vi.stubGlobal('localStorage', createMemoryStorage());
        useCoachHistoryStore.persist.setOptions({ storage: createJSONStorage(() => localStorage) });
        useSRSStore.persist.setOptions({ storage: createJSONStorage(() => localStorage) });
        useSRSStore.setState({ cards: {} });
        useCoachHistoryStore.getState().clearHistory();
    });

    it('persists sessions, aggregates confusions, strengths, omission map, and recurring words', () => {
        const s1 = computeCoachSummary({
            mode: 'teacher',
            startedAt: 1000,
            endedAt: 61_000,
            startSurah: 104,
            startAyah: 1,
            endSurah: 104,
            endAyah: 3,
            readWords: new Set(['104:1:1', '104:1:2', '104:1:3', '104:1:4', '104:2:1', '104:2:2', '104:2:3', '104:2:4', '104:3:1', '104:3:2', '104:3:3', '104:3:4']),
            mistakes: [
                makeLetterMistake(104, 1, 2, 'لِّكُلِّ', 'ت', 'ط', 2000),
                makeWordOmission(104, 1, 4, 4, 'لُّمَزَةٍ', 3000),
            ],
        });
        const s2 = computeCoachSummary({
            mode: 'hifdh',
            startedAt: 100_000,
            endedAt: 160_000,
            startSurah: 104,
            startAyah: 1,
            endSurah: 104,
            endAyah: 2,
            readWords: new Set(['104:1:1', '104:1:2', '104:1:3', '104:1:4', '104:2:1', '104:2:2']),
            mistakes: [
                makeLetterMistake(104, 1, 2, 'لِّكُلِّ', 'ت', 'ط', 110_000),
                makeWordOmission(104, 2, 1, 4, 'ٱلَّذِى', 120_000),
            ],
        });

        useCoachHistoryStore.getState().recordSession(s1, { wordCounts: { '104:1': 4 } });
        useCoachHistoryStore.getState().recordSession(s2, { wordCounts: { '104:2': 4 } });

        const sessions = useCoachHistoryStore.getState().sessions;
        expect(sessions).toHaveLength(2);

        const profile = computeRecitationProfile(sessions);
        expect(profile.totalSessions).toBe(2);
        expect(profile.totalWords).toBe(18);
        expect(profile.letterConfusions[0]).toMatchObject({ expected: 'ت', heard: 'ط', count: 2 });
        expect(profile.omissionMap).toMatchObject({
            total: 2,
            fromMemory: 1,
            whileReading: 1,
            atStart: 1,
            atEnd: 1,
        });
        // Qalqalah, Shadda, Madd had 0 errors across 18 words -> listed as strengths
        expect(profile.strengths.map(s => s.key)).toContain('qalqalah');
        expect(profile.strengths.map(s => s.key)).toContain('madd');

        const recurring = computeRecurringWords(sessions);
        expect(recurring[0]).toMatchObject({ surah: 104, ayah: 1, word: 2, count: 2 });
    });

    it('recomputes accuracy and cleans stats when user marks a mistake as false positive', () => {
        const s = computeCoachSummary({
            mode: 'exam',
            startedAt: 1000,
            endedAt: 31_000,
            startSurah: 106,
            startAyah: 1,
            endSurah: 106,
            endAyah: 2,
            readWords: new Set(['106:1:1', '106:1:2', '106:2:1', '106:2:2', '106:2:3', '106:2:4']),
            mistakes: [makeLetterMistake(106, 1, 2, 'قُرَيْشٍ', 'ق', 'ك', 5000)],
        });
        const saved = useCoachHistoryStore.getState().recordSession(s);
        expect(saved.accuracyPercent).toBeLessThan(100);

        const updated = useCoachHistoryStore.getState().dismissMistake(saved.id, saved.mistakes[0].id);
        expect(updated?.accuracyPercent).toBe(100);
        expect(updated?.correctCount).toBe(6);

        const profile = computeRecitationProfile(useCoachHistoryStore.getState().sessions);
        expect(profile.letterConfusions).toHaveLength(0);
        expect(computeRecurringWords(useCoachHistoryStore.getState().sessions)).toHaveLength(0);
    });

    it('ranks surah revision priority from sessions and SRS cards', () => {
        const now = Date.now();
        const solid = computeCoachSummary({
            mode: 'teacher',
            startedAt: now - 30_000,
            endedAt: now,
            startSurah: 103,
            startAyah: 1,
            endSurah: 103,
            endAyah: 3,
            readWords: new Set(['103:1:1', '103:2:1', '103:2:2', '103:2:3', '103:2:4']),
            mistakes: [],
        });
        const fragile = computeCoachSummary({
            mode: 'teacher',
            startedAt: now - 60_000,
            endedAt: now - 40_000,
            startSurah: 104,
            startAyah: 1,
            endSurah: 104,
            endAyah: 2,
            readWords: new Set(['104:1:1', '104:1:2', '104:1:3', '104:1:4']),
            mistakes: [
                makeWordOmission(104, 1, 2, 4, 'لِّكُلِّ'),
                makeWordOmission(104, 1, 4, 4, 'لُّمَزَةٍ'),
            ],
        });
        useCoachHistoryStore.getState().recordSession(solid);
        useCoachHistoryStore.getState().recordSession(fragile);

        const progress = computeSurahProgress(useCoachHistoryStore.getState().sessions, {}, now);
        expect(progress[0]).toMatchObject({ surah: 104, status: 'review', fragileWordsCount: 2, nextAyahToReview: 1 });
        expect(progress[1]).toMatchObject({ surah: 103, status: 'solid', fragileWordsCount: 0 });
    });
});
