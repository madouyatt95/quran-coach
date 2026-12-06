import { create } from 'zustand';
import { persist } from '../lib/profilePersist';
import type { CoachMistake, CoachSessionSummary } from '../components/Hifdh/useCoachSessionStats';
import type { PracticeFinding } from '../components/Hifdh/pronunciationFeedback';
import { useSRSStore, type SRSCard } from './srsStore';

export type CoachHistoryMode = 'teacher' | 'track' | 'hifdh' | 'exam';

export interface StoredCoachMistake extends Omit<CoachMistake, 'status'> {
    status: 'open' | 'corrected' | 'skipped' | 'dismissed';
    wordCount?: number;
}

export interface RecordedCoachSession extends Omit<CoachSessionSummary, 'mode' | 'mistakes'> {
    id: string;
    mode: CoachHistoryMode;
    surahsCovered: number[];
    versesCovered: string[];
    mistakes: StoredCoachMistake[];
}

export interface ConfusionPair {
    key: string;
    kind: 'letter' | 'haraka';
    expected: string;
    heard: string;
    count: number;
}

export interface MaddBalance {
    shortCount: number;
    longCount: number;
    otherMaddCount: number;
    totalIssues: number;
    /** 0 = too short, 50 = balanced, 100 = too long */
    tendencyScore: number;
}

export interface OmissionMap {
    total: number;
    fromMemory: number;
    whileReading: number;
    atStart: number;
    inMiddle: number;
    atEnd: number;
}

export interface RecitationStrength {
    key: 'letter' | 'haraka' | 'word' | 'madd' | 'shadda' | 'qalqalah';
    wordsChecked: number;
}

export interface RecitationProfile {
    totalSessions: number;
    totalWords: number;
    totalDurationSec: number;
    avgAccuracy: number;
    recentTrend: number;
    letterConfusions: ConfusionPair[];
    vowelConfusions: ConfusionPair[];
    categoryCounts: Record<'letter' | 'haraka' | 'word' | 'madd' | 'shadda' | 'qalqalah', number>;
    strengths: RecitationStrength[];
    maddBalance: MaddBalance;
    omissionMap: OmissionMap;
}

export interface RecurringWordEntry {
    key: string;
    surah: number;
    ayah: number;
    word: number;
    wordText: string;
    count: number;
    lastAt: number;
    lastFinding: PracticeFinding;
    latestSessionId: string;
    latestMistakeId: string;
}

export type SurahMasteryStatus = 'review' | 'learning' | 'solid';

export interface SurahProgressEntry {
    surah: number;
    status: SurahMasteryStatus;
    sessionsCount: number;
    lastPracticedAt: number | null;
    daysSinceLast: number | null;
    lastAccuracy: number | null;
    bestAccuracy: number | null;
    fragileWordsCount: number;
    dueCardsCount: number;
    nextAyahToReview: number;
}

const MAX_SESSIONS = 150;
const DAY_MS = 86_400_000;

function recomputeSessionMetrics(session: RecordedCoachSession): RecordedCoachSession {
    const activeMistakes = session.mistakes.filter(m => m.status !== 'dismissed');
    const mistakeWordKeys = new Set(activeMistakes.map(m => `${m.surah}:${m.ayah}:${m.word}`));
    const totalRead = Math.max(session.totalRead, mistakeWordKeys.size);
    const correctedWords = new Set(
        activeMistakes.filter(m => m.status === 'corrected').map(m => `${m.surah}:${m.ayah}:${m.word}`),
    );
    const skippedWords = new Set(
        activeMistakes.filter(m => m.status === 'skipped').map(m => `${m.surah}:${m.ayah}:${m.word}`),
    );
    const correctedCount = correctedWords.size;
    const skippedCount = skippedWords.size;
    const correctCount = Math.max(0, totalRead - mistakeWordKeys.size);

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
    let mostFrequentCheck: RecordedCoachSession['mostFrequentCheck'] = null;
    for (const entry of byKey.values()) {
        if (!mostFrequentCheck || entry.count > mostFrequentCheck.count) {
            mostFrequentCheck = entry;
        }
    }

    return {
        ...session,
        totalRead,
        correctCount,
        correctedCount,
        skippedCount,
        accuracyPercent,
        mostFrequentCheck,
    };
}

function stripTransientAudio(mistake: CoachMistake, wordCounts?: Record<string, number>): StoredCoachMistake {
    const verseKey = `${mistake.surah}:${mistake.ayah}`;
    return {
        id: mistake.id,
        surah: mistake.surah,
        ayah: mistake.ayah,
        word: mistake.word,
        wordText: mistake.wordText,
        finding: mistake.finding,
        status: mistake.status,
        timestamp: mistake.timestamp,
        wordCount: wordCounts?.[verseKey] ?? mistake.wordCount,
    };
}

export function computeRecitationProfile(sessions: readonly RecordedCoachSession[]): RecitationProfile {
    const categoryCounts: RecitationProfile['categoryCounts'] = {
        letter: 0,
        haraka: 0,
        word: 0,
        madd: 0,
        shadda: 0,
        qalqalah: 0,
    };

    const letterPairs = new Map<string, ConfusionPair>();
    const vowelPairs = new Map<string, ConfusionPair>();
    const maddBalance: MaddBalance = {
        shortCount: 0,
        longCount: 0,
        otherMaddCount: 0,
        totalIssues: 0,
        tendencyScore: 50,
    };
    const omissionMap: OmissionMap = {
        total: 0,
        fromMemory: 0,
        whileReading: 0,
        atStart: 0,
        inMiddle: 0,
        atEnd: 0,
    };

    let totalWords = 0;
    let totalDurationSec = 0;
    let weightedAccuracySum = 0;
    let weightedWordSum = 0;

    for (const session of sessions) {
        totalWords += session.totalRead;
        totalDurationSec += session.durationSec;
        if (session.totalRead > 0) {
            weightedAccuracySum += session.accuracyPercent * session.totalRead;
            weightedWordSum += session.totalRead;
        }

        for (const m of session.mistakes) {
            if (m.status === 'dismissed') continue;
            const f = m.finding;
            categoryCounts[f.kind] = (categoryCounts[f.kind] ?? 0) + 1;

            if (f.kind === 'letter') {
                const exp = f.targetGlyph || f.letter;
                const obs = f.observedGlyph;
                if (exp && obs && exp !== obs) {
                    const key = `${exp}->${obs}`;
                    const prev = letterPairs.get(key);
                    if (prev) prev.count += 1;
                    else letterPairs.set(key, { key, kind: 'letter', expected: exp, heard: obs, count: 1 });
                }
            } else if (f.kind === 'haraka') {
                const exp = f.target;
                const obs = f.observed;
                if (exp && obs && exp !== obs) {
                    const key = `${exp}->${obs}`;
                    const prev = vowelPairs.get(key);
                    if (prev) prev.count += 1;
                    else vowelPairs.set(key, { key, kind: 'haraka', expected: exp, heard: obs, count: 1 });
                }
            } else if (f.kind === 'word') {
                omissionMap.total += 1;
                if (session.mode === 'hifdh') omissionMap.fromMemory += 1;
                else omissionMap.whileReading += 1;

                if (m.word <= 1) omissionMap.atStart += 1;
                else if (m.wordCount && m.word >= m.wordCount) omissionMap.atEnd += 1;
                else omissionMap.inMiddle += 1;
            }

            if (f.kind !== 'word' && (f.kind === 'madd' || f.check === 'long_to_short' || f.check === 'short_to_long' || f.check === 'madd')) {
                maddBalance.totalIssues += 1;
                if (f.check === 'long_to_short') {
                    maddBalance.shortCount += 1;
                } else if (f.check === 'short_to_long') {
                    maddBalance.longCount += 1;
                } else if (f.counts?.length && typeof f.heard === 'number') {
                    const minTarget = Math.min(...f.counts);
                    const maxTarget = Math.max(...f.counts);
                    if (f.heard < minTarget) maddBalance.shortCount += 1;
                    else if (f.heard > maxTarget) maddBalance.longCount += 1;
                    else maddBalance.otherMaddCount += 1;
                } else {
                    maddBalance.otherMaddCount += 1;
                }
            }
        }
    }

    if (maddBalance.shortCount + maddBalance.longCount > 0) {
        const diff = maddBalance.longCount - maddBalance.shortCount;
        const denom = maddBalance.shortCount + maddBalance.longCount;
        maddBalance.tendencyScore = Math.round(50 + (diff / denom) * 42);
    }

    const avgAccuracy = weightedWordSum > 0 ? Math.round(weightedAccuracySum / weightedWordSum) : 0;

    // Trend comparing last 3 sessions vs previous 3 sessions
    let recentTrend = 0;
    const scored = sessions.filter(s => s.totalRead > 0);
    if (scored.length >= 2) {
        const recent = scored.slice(0, Math.min(3, Math.floor(scored.length / 2)));
        const older = scored.slice(recent.length, recent.length * 2);
        if (older.length > 0) {
            const recentAvg = recent.reduce((sum, s) => sum + s.accuracyPercent, 0) / recent.length;
            const olderAvg = older.reduce((sum, s) => sum + s.accuracyPercent, 0) / older.length;
            recentTrend = Math.round(recentAvg - olderAvg);
        }
    }

    const strengths: RecitationStrength[] = [];
    if (totalWords >= 12) {
        const order: RecitationStrength['key'][] = ['qalqalah', 'shadda', 'madd', 'word', 'haraka', 'letter'];
        for (const key of order) {
            if (categoryCounts[key] === 0) {
                strengths.push({ key, wordsChecked: totalWords });
            }
        }
    }

    return {
        totalSessions: sessions.length,
        totalWords,
        totalDurationSec,
        avgAccuracy,
        recentTrend,
        letterConfusions: [...letterPairs.values()].sort((a, b) => b.count - a.count).slice(0, 8),
        vowelConfusions: [...vowelPairs.values()].sort((a, b) => b.count - a.count).slice(0, 6),
        categoryCounts,
        strengths: strengths.slice(0, 4),
        maddBalance,
        omissionMap,
    };
}

export function computeRecurringWords(sessions: readonly RecordedCoachSession[]): RecurringWordEntry[] {
    const map = new Map<string, RecurringWordEntry>();
    // Sessions are stored newest-first
    for (const session of sessions) {
        for (const m of session.mistakes) {
            if (m.status === 'dismissed') continue;
            const key = `${m.surah}:${m.ayah}:${m.word}`;
            const prev = map.get(key);
            if (prev) {
                prev.count += 1;
                if (m.timestamp > prev.lastAt) {
                    prev.lastAt = m.timestamp;
                    prev.lastFinding = m.finding;
                    prev.latestSessionId = session.id;
                    prev.latestMistakeId = m.id;
                    if (m.wordText) prev.wordText = m.wordText;
                }
            } else {
                map.set(key, {
                    key,
                    surah: m.surah,
                    ayah: m.ayah,
                    word: m.word,
                    wordText: m.wordText,
                    count: 1,
                    lastAt: m.timestamp,
                    lastFinding: m.finding,
                    latestSessionId: session.id,
                    latestMistakeId: m.id,
                });
            }
        }
    }
    return [...map.values()].sort((a, b) => (b.count - a.count) || (b.lastAt - a.lastAt));
}

export function computeSurahProgress(
    sessions: readonly RecordedCoachSession[],
    srsCards: Record<string, SRSCard> = {},
    now = Date.now(),
): SurahProgressEntry[] {
    const todayIso = new Date(now).toISOString().split('T')[0];
    const surahIds = new Set<number>();

    for (const s of sessions) {
        for (const id of s.surahsCovered) surahIds.add(id);
        surahIds.add(s.startSurah);
        surahIds.add(s.endSurah);
    }
    for (const card of Object.values(srsCards)) {
        surahIds.add(card.surah);
    }

    const entries: SurahProgressEntry[] = [];
    for (const surah of surahIds) {
        const surahSessions = sessions.filter(
            s => s.surahsCovered.includes(surah) || s.startSurah === surah || s.endSurah === surah,
        );
        const sessionsCount = surahSessions.length;
        const latest = surahSessions[0] ?? null;
        const lastPracticedAt = latest?.endedAt ?? null;
        const daysSinceLast = lastPracticedAt !== null ? Math.max(0, Math.floor((now - lastPracticedAt) / DAY_MS)) : null;
        const lastAccuracy = latest ? latest.accuracyPercent : null;
        const bestAccuracy = surahSessions.length
            ? Math.max(...surahSessions.map(s => s.accuracyPercent))
            : null;

        // Fragile words across the last 3 sessions touching this surah
        const recentFragileWords = new Set<string>();
        let firstFragileAyah: number | null = null;
        for (const s of surahSessions.slice(0, 3)) {
            for (const m of s.mistakes) {
                if (m.surah !== surah || m.status === 'dismissed') continue;
                recentFragileWords.add(`${m.ayah}:${m.word}`);
                if (firstFragileAyah === null || m.ayah < firstFragileAyah) {
                    firstFragileAyah = m.ayah;
                }
            }
        }

        const dueCards = Object.values(srsCards).filter(
            c => c.surah === surah && c.nextReviewDate <= todayIso,
        );
        const dueCardsCount = dueCards.length;
        const earliestDueAyah = dueCards.length ? Math.min(...dueCards.map(c => c.ayah)) : null;

        const fragileWordsCount = recentFragileWords.size;
        let status: SurahMasteryStatus = 'learning';
        if (
            dueCardsCount > 0
            || (lastAccuracy !== null && lastAccuracy < 75)
            || fragileWordsCount >= 3
            || (daysSinceLast !== null && daysSinceLast >= 5 && (lastAccuracy ?? 0) < 92)
        ) {
            status = 'review';
        } else if (lastAccuracy !== null && lastAccuracy >= 90 && fragileWordsCount === 0 && dueCardsCount === 0) {
            status = 'solid';
        }

        const nextAyahToReview = firstFragileAyah ?? earliestDueAyah ?? latest?.startAyah ?? 1;

        entries.push({
            surah,
            status,
            sessionsCount,
            lastPracticedAt,
            daysSinceLast,
            lastAccuracy,
            bestAccuracy,
            fragileWordsCount,
            dueCardsCount,
            nextAyahToReview,
        });
    }

    const rank: Record<SurahMasteryStatus, number> = { review: 0, learning: 1, solid: 2 };
    return entries.sort((a, b) => {
        if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
        if (b.fragileWordsCount !== a.fragileWordsCount) return b.fragileWordsCount - a.fragileWordsCount;
        if (b.dueCardsCount !== a.dueCardsCount) return b.dueCardsCount - a.dueCardsCount;
        return (b.lastPracticedAt ?? 0) - (a.lastPracticedAt ?? 0);
    });
}

interface CoachHistoryState {
    sessions: RecordedCoachSession[];
    recordSession: (
        summary: Omit<CoachSessionSummary, 'mode'> & { mode: CoachHistoryMode },
        extra?: { versesCovered?: string[]; wordCounts?: Record<string, number> },
    ) => RecordedCoachSession;
    dismissMistake: (sessionId: string, mistakeId: string) => RecordedCoachSession | null;
    undismissMistake: (sessionId: string, mistakeId: string) => RecordedCoachSession | null;
    deleteSession: (sessionId: string) => void;
    clearHistory: () => void;
}

function makeId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `ql-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const useCoachHistoryStore = create<CoachHistoryState>()(
    persist(
        set => ({
            sessions: [],

            recordSession: (summary, extra) => {
                const id = makeId();
                const surahs = new Set<number>([summary.startSurah, summary.endSurah]);
                const verses = new Set<string>(extra?.versesCovered ?? []);
                if (verses.size === 0) {
                    verses.add(`${summary.startSurah}:${summary.startAyah}`);
                    verses.add(`${summary.endSurah}:${summary.endAyah}`);
                }
                const storedMistakes = summary.mistakes.map(m => {
                    surahs.add(m.surah);
                    verses.add(`${m.surah}:${m.ayah}`);
                    return stripTransientAudio(m, extra?.wordCounts);
                });

                const entry = recomputeSessionMetrics({
                    ...summary,
                    id,
                    surahsCovered: [...surahs].sort((a, b) => a - b),
                    versesCovered: [...verses],
                    mistakes: storedMistakes,
                });

                set(state => ({
                    sessions: [entry, ...state.sessions].slice(0, MAX_SESSIONS),
                }));

                // Sync recited verses into SRS spaced-repetition store (for teacher / hifdh / exam)
                if (summary.mode !== 'track' && summary.totalRead > 0) {
                    try {
                        const srs = useSRSStore.getState();
                        const mistakesByVerse = new Map<string, number>();
                        for (const m of storedMistakes) {
                            if (m.status === 'dismissed') continue;
                            const vk = `${m.surah}:${m.ayah}`;
                            mistakesByVerse.set(vk, (mistakesByVerse.get(vk) ?? 0) + 1);
                        }
                        for (const vk of verses) {
                            const [sStr, aStr] = vk.split(':');
                            const sNum = Number(sStr), aNum = Number(aStr);
                            if (!Number.isInteger(sNum) || !Number.isInteger(aNum)) continue;
                            srs.addCard(sNum, aNum);
                            const errCount = mistakesByVerse.get(vk) ?? 0;
                            const quality = errCount === 0 ? (summary.mode === 'hifdh' ? 5 : 4) : errCount === 1 ? 2 : 1;
                            srs.reviewCard(vk, quality);
                        }
                    } catch {
                        // Never block session persistence if SRS store fails
                    }
                }

                return entry;
            },

            dismissMistake: (sessionId, mistakeId) => {
                let updatedSession: RecordedCoachSession | null = null;
                set(state => ({
                    sessions: state.sessions.map(session => {
                        if (session.id !== sessionId) return session;
                        const next = recomputeSessionMetrics({
                            ...session,
                            mistakes: session.mistakes.map(m =>
                                m.id === mistakeId ? { ...m, status: 'dismissed' as const } : m,
                            ),
                        });
                        updatedSession = next;
                        return next;
                    }),
                }));
                return updatedSession;
            },

            undismissMistake: (sessionId, mistakeId) => {
                let updatedSession: RecordedCoachSession | null = null;
                set(state => ({
                    sessions: state.sessions.map(session => {
                        if (session.id !== sessionId) return session;
                        const next = recomputeSessionMetrics({
                            ...session,
                            mistakes: session.mistakes.map(m =>
                                m.id === mistakeId ? { ...m, status: 'open' as const } : m,
                            ),
                        });
                        updatedSession = next;
                        return next;
                    }),
                }));
                return updatedSession;
            },

            deleteSession: sessionId => {
                set(state => ({
                    sessions: state.sessions.filter(s => s.id !== sessionId),
                }));
            },

            clearHistory: () => set({ sessions: [] }),
        }),
        { name: 'quran-coach-recitation-history-v1' },
    ),
);
