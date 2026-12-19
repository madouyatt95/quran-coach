import { useCallback, useRef, useState } from 'react';
import type { PracticeFinding } from './pronunciationFeedback';
import { useCoachHistoryStore } from '../../stores/coachHistoryStore';

export type CoachSessionMode = 'teacher' | 'track' | 'hifdh' | 'exam';

export interface CoachMistake {
    id: string;
    surah: number;
    ayah: number;
    word: number;
    wordCount?: number;
    wordText: string;
    finding: PracticeFinding;
    status: 'open' | 'corrected' | 'skipped' | 'dismissed';
    timestamp: number;
    /** Transient in-memory data:audio/wav;base64,... clip for "Compare my voice -> reciter" */
    userClipUrl?: string;
}

export interface CoachSessionSummary {
    sessionId?: string;
    mode: CoachSessionMode;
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
    sessionId?: string;
    mode: CoachSessionMode;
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
    const activeMistakes = input.mistakes.filter(m => m.status !== 'dismissed');
    const mistakeWordKeys = new Set(activeMistakes.map(m => `${m.surah}:${m.ayah}:${m.word}`));
    const totalRead = Math.max(input.readWords.size, mistakeWordKeys.size);
    const correctedWords = new Set(
        activeMistakes.filter(m => m.status === 'corrected').map(m => `${m.surah}:${m.ayah}:${m.word}`),
    );
    const skippedWords = new Set(
        activeMistakes.filter(m => m.status === 'skipped').map(m => `${m.surah}:${m.ayah}:${m.word}`),
    );
    const correctedCount = correctedWords.size;
    const skippedCount = skippedWords.size;
    const correctCount = Math.max(0, totalRead - mistakeWordKeys.size);

    // Weighted accuracy reflecting flawless words, corrected words, and total remarks
    let accuracyPercent = 100;
    if (totalRead === 0) {
        accuracyPercent = 0;
    } else if (activeMistakes.length > 0) {
        const penalty = activeMistakes.reduce((sum, m) => sum + (m.status === 'corrected' ? 0.55 : 1), 0);
        const ratio = Math.max(0, Math.min(1, (totalRead - penalty) / totalRead));
        accuracyPercent = Math.round(ratio * 100);
    }

    const byKey = new Map<string, { check: Exclude<PracticeFinding, { kind: 'word' }>['check'] | 'word'; finding: PracticeFinding; count: number }>();
    for (const mistake of activeMistakes) {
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
        sessionId: input.sessionId,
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
        mode: CoachSessionMode;
        startedAt: number;
        startSurah: number;
        startAyah: number;
        endSurah: number;
        endAyah: number;
        readWords: Set<string>;
        verses: Set<string>;
        wordCounts: Record<string, number>;
        mistakes: CoachMistake[];
    } | null>(null);

    const [summary, setSummary] = useState<CoachSessionSummary | null>(null);
    const [liveMistakeCount, setLiveMistakeCount] = useState(0);

    const beginSession = useCallback((mode: CoachSessionMode, surah: number, ayah: number) => {
        setSummary(null);
        setLiveMistakeCount(0);
        activeRef.current = {
            mode,
            startedAt: Date.now(),
            startSurah: surah,
            startAyah: ayah,
            endSurah: surah,
            endAyah: ayah,
            readWords: new Set<string>(),
            verses: new Set<string>([`${surah}:${ayah}`]),
            wordCounts: {},
            mistakes: [],
        };
    }, []);

    const recordWordProgress = useCallback((surah: number, ayah: number, upToWord: number, fromWord = 1, verseWordCount?: number) => {
        const cur = activeRef.current;
        if (!cur || upToWord < 1) return;
        const vk = `${surah}:${ayah}`;
        cur.verses.add(vk);
        if (verseWordCount && verseWordCount > 0) cur.wordCounts[vk] = verseWordCount;
        for (let w = Math.max(1, fromWord); w <= upToWord; w++) {
            cur.readWords.add(`${surah}:${ayah}:${w}`);
        }
        if (surah > cur.endSurah || (surah === cur.endSurah && ayah > cur.endAyah)) {
            cur.endSurah = surah;
            cur.endAyah = ayah;
        }
    }, []);

    const rewindReview = useCallback((surah: number, ayah: number, word: number) => {
        const cur = activeRef.current;
        if (!cur || cur.mode !== 'hifdh') return;
        for (const key of cur.readWords) {
            const [s, a, w] = key.split(':').map(Number);
            if (s === surah && (a > ayah || (a === ayah && w > word))) cur.readWords.delete(key);
        }
        for (const key of cur.verses) {
            const [s, a] = key.split(':').map(Number);
            if (s === surah && a > ayah) {
                cur.verses.delete(key);
                delete cur.wordCounts[key];
            }
        }
        cur.endAyah = ayah;
    }, []);

    const recordMistake = useCallback((
        surah: number,
        ayah: number,
        word: number,
        wordText: string,
        finding: PracticeFinding,
        extra?: { wordCount?: number; userClipUrl?: string },
    ) => {
        const cur = activeRef.current;
        if (!cur || (finding.kind === 'word' && finding.incomplete)) return;
        const findingKey = finding.kind === 'word' ? 'word' : `${finding.check}:${finding.unit}`;
        const id = `${surah}:${ayah}:${word}:${findingKey}`;
        const vk = `${surah}:${ayah}`;
        cur.verses.add(vk);
        if (extra?.wordCount && extra.wordCount > 0) cur.wordCounts[vk] = extra.wordCount;
        cur.readWords.add(`${surah}:${ayah}:${word}`);
        if (surah > cur.endSurah || (surah === cur.endSurah && ayah > cur.endAyah)) {
            cur.endSurah = surah;
            cur.endAyah = ayah;
        }
        const existing = cur.mistakes.find(m => m.id === id || (m.surah === surah && m.ayah === ayah && m.word === word &&
            (m.status === 'open' || m.status === 'dismissed')));
        if (!existing) {
            cur.mistakes.push({
                id,
                surah,
                ayah,
                word,
                wordCount: extra?.wordCount ?? cur.wordCounts[vk],
                wordText,
                finding,
                status: 'open',
                timestamp: Date.now(),
                userClipUrl: extra?.userClipUrl,
            });
            setLiveMistakeCount(cur.mistakes.filter(m => m.status !== 'dismissed').length);
        } else if (existing.status === 'open') {
            existing.finding = finding;
            if (extra?.userClipUrl) existing.userClipUrl = extra.userClipUrl;
        }
    }, []);

    const attachMistakeClip = useCallback((surah: number, ayah: number, word: number, userClipUrl: string) => {
        const cur = activeRef.current;
        if (cur) {
            for (let i = cur.mistakes.length - 1; i >= 0; i--) {
                const m = cur.mistakes[i];
                if (m.surah === surah && m.ayah === ayah && m.word === word && !m.userClipUrl) {
                    m.userClipUrl = userClipUrl;
                    break;
                }
            }
        }
        setSummary(prev => {
            if (!prev) return prev;
            let changed = false;
            const mistakes = prev.mistakes.map(m => {
                if (m.surah === surah && m.ayah === ayah && m.word === word && !m.userClipUrl) {
                    changed = true;
                    return { ...m, userClipUrl };
                }
                return m;
            });
            return changed ? { ...prev, mistakes } : prev;
        });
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

    function lastReviewableMistake(surah: number, ayah: number, word: number) {
        return activeRef.current?.mistakes.slice().reverse().find(m =>
            m.surah === surah && m.ayah === ayah && m.word === word && m.status !== 'dismissed');
    }

    function dismissLiveMistake(mistake: CoachMistake) {
        const session = activeRef.current;
        if (!session?.mistakes.includes(mistake) || mistake.status === 'dismissed') return false;
        mistake.status = 'dismissed';
        setLiveMistakeCount(session.mistakes.filter(m => m.status !== 'dismissed').length);
        return true;
    }

    const dismissMistake = useCallback((mistakeId: string) => {
        setSummary(prev => {
            if (!prev) return prev;
            const nextMistakes = prev.mistakes.map(m =>
                m.id === mistakeId ? { ...m, status: 'dismissed' as const } : m,
            );
            const syntheticRead = new Set<string>();
            for (let i = 0; i < prev.totalRead; i++) syntheticRead.add(`r:${i}`);
            const recomputed = computeCoachSummary({
                sessionId: prev.sessionId,
                mode: prev.mode,
                startedAt: prev.startedAt,
                endedAt: prev.endedAt,
                startSurah: prev.startSurah,
                startAyah: prev.startAyah,
                endSurah: prev.endSurah,
                endAyah: prev.endAyah,
                readWords: syntheticRead,
                mistakes: nextMistakes,
            });
            if (prev.sessionId) {
                useCoachHistoryStore.getState().dismissMistake(prev.sessionId, mistakeId);
            }
            return recomputed;
        });
    }, []);

    const finalizeSession = useCallback(() => {
        const cur = activeRef.current;
        if (!cur) return null;
        const result = computeCoachSummary({
            ...cur,
            endedAt: Date.now(),
        });
        const versesCovered = [...cur.verses];
        const wordCounts = { ...cur.wordCounts };
        activeRef.current = null;
        setLiveMistakeCount(0);
        if (result.totalRead > 0 || result.mistakes.length > 0) {
            const saved = useCoachHistoryStore.getState().recordSession(result, {
                versesCovered,
                wordCounts,
            });
            const withId: CoachSessionSummary = {
                ...result,
                sessionId: saved.id,
            };
            setSummary(withId);
            return withId;
        }
        return null;
    }, []);

    const clearSummary = useCallback(() => {
        setSummary(null);
    }, []);

    const discardSession = useCallback(() => {
        activeRef.current = null;
        setLiveMistakeCount(0);
        setSummary(null);
    }, []);

    return {
        summary,
        liveMistakeCount,
        hasActiveSession: () => activeRef.current !== null,
        beginSession,
        recordWordProgress,
        rewindReview,
        recordMistake,
        attachMistakeClip,
        markWordCorrected,
        markWordSkipped,
        lastReviewableMistake,
        dismissLiveMistake,
        dismissMistake,
        finalizeSession,
        clearSummary,
        discardSession,
    };
}
