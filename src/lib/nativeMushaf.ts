import { Capacitor, registerPlugin } from '@capacitor/core';
import { useCoachHistoryStore, type CoachHistoryMode, type RecordedCoachSession } from '../stores/coachHistoryStore';
import { useSRSStore } from '../stores/srsStore';
import { keepMemoryPlace } from '../components/Hifdh/memoryEdition';

export interface NativeMushafOpenOptions {
    surah?: number;
    ayah?: number;
    page?: number;
    openIkhtibar?: boolean;
    openDashboard?: boolean;
}

export interface NativeMushafCloseResult {
    closed: boolean;
    page?: number;
    surah?: number;
    ayah?: number;
    sessionsJson?: string;
    fsrsJson?: string;
}

export interface NativeTasbihItemPayload {
    id: string;
    text: string;
    textFr: string;
    descFr: string;
    target: number;
}

export interface NativeTasbihOpenOptions {
    initialId: string;
    items: NativeTasbihItemPayload[];
    counts: Record<string, number>;
}

export interface NativeTasbihResult {
    counts: Record<string, number>;
    lastId?: string;
}

interface NativeMushafBridge {
    open(options?: NativeMushafOpenOptions): Promise<NativeMushafCloseResult>;
    openTasbih(options: NativeTasbihOpenOptions): Promise<NativeTasbihResult>;
    close(): Promise<{ closed: boolean }>;
    getHistory(): Promise<NativeMushafCloseResult>;
}

const NativeMushaf = registerPlugin<NativeMushafBridge>('NativeMushaf');

export function isNativeMushafAvailable(): boolean {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
}

interface NativeStoredMistake {
    id: string;
    surah: number;
    ayah: number;
    word: number;
    wordCount?: number;
    wordText: string;
    category: 'letter' | 'haraka' | 'word' | 'madd' | 'shadda' | 'qalqalah';
    check: string;
    expectedGlyph: string;
    heardGlyph: string;
    headerTitle?: string;
    counts?: number[];
    heardCount?: number;
    status: 'open' | 'corrected' | 'skipped' | 'dismissed';
    timestamp: number;
}

interface NativeStoredSession {
    id: string;
    mode: string;
    startedAt: number;
    endedAt: number;
    durationSec: number;
    startSurah: number;
    startAyah: number;
    endSurah: number;
    endAyah: number;
    surahsCovered: number[];
    versesCovered: string[];
    totalRead: number;
    correctCount: number;
    correctedCount: number;
    skippedCount: number;
    accuracyPercent: number;
    mistakes: NativeStoredMistake[];
}

interface NativeFSRSCard {
    surah: number;
    ayah: number;
    lastRating: number;
}

function mapMode(mode: string): CoachHistoryMode {
    if (mode === 'exam') return 'exam';
    if (mode === 'teacher') return 'teacher';
    return 'hifdh';
}

function syncNativePayloadToStores(result: NativeMushafCloseResult) {
    if (result.surah && result.ayah) {
        keepMemoryPlace(result.surah, result.ayah, result.ayah);
    }

    if (result.sessionsJson) {
        try {
            const nativeSessions = JSON.parse(result.sessionsJson) as NativeStoredSession[];
            if (Array.isArray(nativeSessions) && nativeSessions.length > 0) {
                const existing = useCoachHistoryStore.getState().sessions;
                const existingIds = new Set(existing.map(s => s.id));
                const toAdd: RecordedCoachSession[] = [];

                for (const s of nativeSessions) {
                    const id = `native-${s.id}`;
                    if (existingIds.has(id)) continue;
                    toAdd.push({
                        id,
                        mode: mapMode(s.mode),
                        startedAt: Math.round(s.startedAt * 1000),
                        endedAt: Math.round(s.endedAt * 1000),
                        durationSec: s.durationSec,
                        startSurah: s.startSurah,
                        startAyah: s.startAyah,
                        endSurah: s.endSurah,
                        endAyah: s.endAyah,
                        surahsCovered: s.surahsCovered,
                        versesCovered: s.versesCovered,
                        totalRead: s.totalRead,
                        correctCount: s.correctCount,
                        correctedCount: s.correctedCount,
                        skippedCount: s.skippedCount,
                        accuracyPercent: s.accuracyPercent,
                        mostFrequentCheck: null,
                        mistakes: s.mistakes.map(m => ({
                            id: m.id,
                            surah: m.surah,
                            ayah: m.ayah,
                            word: m.word,
                            wordCount: m.wordCount,
                            wordText: m.wordText,
                            status: m.status,
                            timestamp: Math.round(m.timestamp * 1000),
                            finding: m.category === 'word'
                                ? { kind: 'word' as const, word: m.word, label: m.headerTitle || 'Mot oublié' }
                                : {
                                    kind: m.category,
                                    check: (m.check || 'sub') as never,
                                    word: m.word,
                                    unit: 0,
                                    letter: m.expectedGlyph,
                                    target: m.expectedGlyph,
                                    observed: m.heardGlyph,
                                    targetGlyph: m.expectedGlyph,
                                    observedGlyph: m.heardGlyph,
                                    counts: m.counts,
                                    heard: m.heardCount,
                                } as never,
                        })),
                    });
                }

                if (toAdd.length > 0) {
                    const merged = [...toAdd, ...existing]
                        .sort((a, b) => b.endedAt - a.endedAt)
                        .slice(0, 150);
                    useCoachHistoryStore.setState({ sessions: merged });
                }
            }
        } catch {
            // Ignore malformed sync payload
        }
    }

    if (result.fsrsJson) {
        try {
            const cards = JSON.parse(result.fsrsJson) as NativeFSRSCard[];
            if (Array.isArray(cards)) {
                const srs = useSRSStore.getState();
                for (const c of cards) {
                    const key = `${c.surah}:${c.ayah}`;
                    if (!srs.cards[key]) {
                        srs.addCard(c.surah, c.ayah);
                    }
                    const q = c.lastRating >= 4 ? 5 : c.lastRating === 3 ? 4 : c.lastRating === 2 ? 2 : 1;
                    srs.reviewCard(key, q);
                }
            }
        } catch {
            // Ignore malformed FSRS payload
        }
    }
}

export async function openNativeMushaf(options?: NativeMushafOpenOptions): Promise<NativeMushafCloseResult> {
    const result = await NativeMushaf.open(options ?? {});
    syncNativePayloadToStores(result);
    return result;
}

export async function openNativeTasbih(options: NativeTasbihOpenOptions): Promise<NativeTasbihResult> {
    return await NativeMushaf.openTasbih(options);
}
