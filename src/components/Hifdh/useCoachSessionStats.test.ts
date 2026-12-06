import { describe, expect, it } from 'vitest';
import { computeCoachSummary, type CoachMistake } from './useCoachSessionStats';
import { formatClock, formatNum, localizedFindingLabel, localizedFindingTitle, MEMORY_COPY } from './memorizationI18n';
import type { PracticeFinding } from './pronunciationFeedback';

describe('computeCoachSummary', () => {
    it('computes accurate metrics, corrected count, and most frequent error', () => {
        const lahn: PracticeFinding = {
            kind: 'haraka',
            check: 'vowel_sub',
            unit: 4,
            word: 2,
            expected: 33,
            heard: 31,
            letter: 'ت',
            target: 'ḍamma',
            observed: 'fatḥa',
            targetGlyph: 'ةُ',
            observedGlyph: 'تَ',
            experimental: false,
        };
        const qalqalah: PracticeFinding = {
            kind: 'qalqalah',
            check: 'qalqalah',
            unit: 9,
            word: 3,
            expected: 17,
            heard: 0,
            letter: 'ط',
            target: 'Rebond de la consonne',
            observed: 'Rebond peu audible',
            targetGlyph: 'ط',
            experimental: true,
        };

        const readWords = new Set<string>();
        for (let w = 1; w <= 24; w++) readWords.add(`97:1:${w}`);

        const mistakes: CoachMistake[] = [
            { id: '97:4:2:vowel_sub:4', surah: 97, ayah: 4, word: 2, wordText: 'الْمَلَائِكَةُ', finding: lahn, status: 'corrected', timestamp: 1000 },
            { id: '97:5:3:qalqalah:9', surah: 97, ayah: 5, word: 3, wordText: 'مَطْلَعِ', finding: qalqalah, status: 'skipped', timestamp: 2000 },
        ];

        const summary = computeCoachSummary({
            mode: 'teacher',
            startedAt: 10_000,
            endedAt: 61_000,
            startSurah: 97,
            startAyah: 1,
            endSurah: 98,
            endAyah: 1,
            readWords,
            mistakes,
        });

        expect(summary.durationSec).toBe(51);
        expect(summary.totalRead).toBe(24);
        expect(summary.correctedCount).toBe(1);
        expect(summary.skippedCount).toBe(1);
        expect(summary.correctCount).toBe(22);
        expect(summary.accuracyPercent).toBeGreaterThan(80);
        expect(summary.accuracyPercent).toBeLessThan(100);
        expect(summary.mostFrequentCheck?.count).toBe(1);
    });

    it('returns 100% accuracy when words are read with zero mistakes', () => {
        const readWords = new Set(['97:1:1', '97:1:2', '97:1:3']);
        const summary = computeCoachSummary({
            mode: 'track',
            startedAt: 0,
            endedAt: 12_000,
            startSurah: 97,
            startAyah: 1,
            endSurah: 97,
            endAyah: 1,
            readWords,
            mistakes: [],
        });
        expect(summary.accuracyPercent).toBe(100);
        expect(summary.correctCount).toBe(3);
        expect(summary.mostFrequentCheck).toBeNull();
    });
});

describe('memorizationI18n (FR / EN / AR, no wo)', () => {
    it('supports FR, EN and AR without Wolof', () => {
        expect(Object.keys(MEMORY_COPY).sort()).toEqual(['ar', 'en', 'fr']);
        expect(formatNum(24, 'ar')).toBe('٢٤');
        expect(formatNum(24, 'fr')).toBe('24');
        expect(formatClock(51, 'ar')).toBe('٠:٥١');
        expect(formatClock(51, 'en')).toBe('0:51');
    });

    it('localizes lahn and tajwid finding titles and labels cleanly', () => {
        const qalqalah: PracticeFinding = {
            kind: 'qalqalah',
            check: 'qalqalah',
            unit: 2,
            word: 1,
            letter: 'ط',
            target: 'Rebond',
            observed: 'Faible',
            experimental: true,
        };
        expect(localizedFindingTitle(qalqalah, 'fr')).toContain('Qalqala');
        expect(localizedFindingTitle(qalqalah, 'en')).toContain('Qalqalah');
        expect(localizedFindingTitle(qalqalah, 'ar')).toContain('القلقلة');
        expect(localizedFindingLabel(qalqalah, 'ar')).toContain('القلقلة');
    });
});
