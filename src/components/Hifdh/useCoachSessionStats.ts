import { useCallback, useRef, useState } from 'react';
import type { PracticeFinding } from './pronunciationFeedback';

export interface CoachMistake {
    id: string;
    surah: number;
    ayah: number;
    word: number;
    wordText: string;
    finding: PracticeFinding;
    status: 'open' | 'corrected' | 'skipped';
    timestamp: number;
}

export interface CoachSessionSummary {
    mode: 'teacher' | 'track' | 'hifdh';
    startedAt: number;
    endedAt: number;
    durationSec: number;
    startSurah: number;
    startAyah: number;
    endSurah: number;
    endAyah: number;
    totalRead: number;
    correctCount: number;
    correctedCount: number;
    skippedCount: number;
    accuracyPercent: number;
    mistakes: CoachMistake[];
    mostFrequentCheck: {
        check: PracticeFinding['kind'] | Exclude<PracticeFinding, { kind: 'word' }>['check'];
        finding: PracticeFinding;
        count: number;
    } | null;
}

export function computeCoachSummary(input: {
    mode: 'teacher' | 'track' | 'hifdh';
    startedAt: number;
    endedAt: number;
    startSurah: number;
    startAyah: number;
    endSurah: number;
    endAyah: number;
    readWords: ReadonlySet<string>;
    mistakes: readonly CoachMistake[];
}): CoachSessionSummary {
    const durationSec = Math.max(1, Math.round((input.endedAt - input.startedAt) / 1000));
    const mistakeWordKeys = new Set(input.mistakes.map(m => `${m.surah}:${m.ayah}:${m.word}`));
    const totalRead = Math.max(input.readWords.size, mistakeWordKeys.size);
    const correctedWords = new Set(
        input.mistakes.filter(m => m.status === 'corrected').map(m => `${m.surah}:${m.ayah}:${m.word}`),
    );
    const skippedWords = new Set(
        input.mistakes.filter(m => m.status === 'skipped').map(m => `${m.surah}:${m.ayah}:${m.word}`),
    );
    const correctedCount = correctedWords.size;
    const skippedCount = skippedWords.size;
    const correctCount = Math.max(0, totalRead - mistakeWordKeys.size);

    // Weighted accuracy reflecting flawless words, corrected words, and total remarks
    let accuracyPercent = 100;
    if (totalRead === 0) {
        accuracyPercent = 0;
    } else if (input.mistakes.length > 0) {
        const penalty = input.mistakes.reduce((sum, m) => sum + (m.status === 'corrected' ? 0.55 : 1), 0);
        const ratio = Math.max(0, Math.min(1, (totalRead - penalty) / totalRead));
        accuracyPercent = Math.round(ratio * 100);
    }

    const byKey = new Map<string, { check: Exclude<PracticeFinding, { kind: 'word' }>['check'] | 'word'; finding: PracticeFinding; count: number }>();
    for (const mistake of input.mistakes) {
        const key = mistake.finding.kind === 'word' ? 'word' : mistake.finding.check;
        const prev = byKey.get(key);
        if (prev) prev.count += 1;
        else byKey.set(key, { check: key, finding: mistake.finding, count: 1 });
    }
    let mostFrequentCheck: CoachSessionSummary['mostFrequentCheck'] = null;
    for (const entry of byKey.values()) {
        if (!mostFrequentCheck || entry.count > mostFrequentCheck.count) {
            mostFrequentCheck = entry;
        }
    }

    return {
        mode: input.mode,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        durationSec,
        startSurah: input.startSurah,
        startAyah: input.startAyah,
        endSurah: input.endSurah,
        endAyah: input.endAyah,
        totalRead,
        correctCount,
        correctedCount,
        skippedCount,
        accuracyPercent,
        mistakes: [...input.mistakes],
        mostFrequentCheck,
    };
}

export function useCoachSessionStats() {
    const activeRef = useRef<{
        mode: 'teacher' | 'track' | 'hifdh';
        startedAt: number;
        startSurah: number;
        startAyah: number;
        endSurah: number;
        endAyah: number;
        readWords: Set<string>;
        mistakes: CoachMistake[];
    } | null>(null);

    const [summary, setSummary] = useState<CoachSessionSummary | null>(null);

    const beginSession = useCallback((mode: 'teacher' | 'track' | 'hifdh', surah: number, ayah: number) => {
        setSummary(null);
        activeRef.current = {
            mode,
            startedAt: Date.now(),
            startSurah: surah,
            startAyah: ayah,
            endSurah: surah,
            endAyah: ayah,
            readWords: new Set<string>(),
            mistakes: [],
        };
    }, []);

    const recordWordProgress = useCallback((surah: number, ayah: number, upToWord: number, fromWord = 1) => {
        const cur = activeRef.current;
        if (!cur || upToWord < 1) return;
        for (let w = Math.max(1, fromWord); w <= upToWord; w++) {
            cur.readWords.add(`${surah}:${ayah}:${w}`);
        }
        if (surah > cur.endSurah || (surah === cur.endSurah && ayah > cur.endAyah)) {
            cur.endSurah = surah;
            cur.endAyah = ayah;
        }
    }, []);

    const recordMistake = useCallback((surah: number, ayah: number, word: number, wordText: string, finding: PracticeFinding) => {
        const cur = activeRef.current;
        if (!cur) return;
        const findingKey = finding.kind === 'word' ? 'word' : `${finding.check}:${finding.unit}`;
        const id = `${surah}:${ayah}:${word}:${findingKey}`;
        cur.readWords.add(`${surah}:${ayah}:${word}`);
        if (surah > cur.endSurah || (surah === cur.endSurah && ayah > cur.endAyah)) {
            cur.endSurah = surah;
            cur.endAyah = ayah;
        }
        const existing = cur.mistakes.find(m => m.id === id);
        if (!existing) {
            cur.mistakes.push({
                id,
                surah,
                ayah,
                word,
                wordText,
                finding,
                status: 'open',
                timestamp: Date.now(),
            });
        }
    }, []);

    const markWordCorrected = useCallback((surah: number, ayah: number, word: number) => {
        const cur = activeRef.current;
        if (!cur) return;
        for (const m of cur.mistakes) {
            if (m.surah === surah && m.ayah === ayah && m.word === word && m.status === 'open') {
                m.status = 'corrected';
            }
        }
    }, []);

    const markWordSkipped = useCallback((surah: number, ayah: number, word: number) => {
        const cur = activeRef.current;
        if (!cur) return;
        for (const m of cur.mistakes) {
            if (m.surah === surah && m.ayah === ayah && m.word === word && m.status === 'open') {
                m.status = 'skipped';
            }
        }
    }, []);

    const finalizeSession = useCallback(() => {
        const cur = activeRef.current;
        if (!cur) return null;
        const result = computeCoachSummary({
            ...cur,
            endedAt: Date.now(),
        });
        activeRef.current = null;
        if (result.totalRead > 0 || result.mistakes.length > 0) {
            setSummary(result);
            return result;
        }
        return null;
    }, []);

    const clearSummary = useCallback(() => {
        setSummary(null);
    }, []);

    const discardSession = useCallback(() => {
        activeRef.current = null;
        setSummary(null);
    }, []);

    return {
        summary,
        hasActiveSession: () => activeRef.current !== null,
        beginSession,
        recordWordProgress,
        recordMistake,
        markWordCorrected,
        markWordSkipped,
        finalizeSession,
        clearSummary,
        discardSession,
    };
}
