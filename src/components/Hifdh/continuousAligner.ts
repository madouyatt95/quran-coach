import { pronunciationReference } from './pronunciationFeedback';
import type { HeardSound } from './pronunciationLive';

const isConsonant = (unit: number) => unit >= 2 && unit <= 29;
const isVowel = (unit: number) => unit >= 31 && unit <= 36;

export type TrackUnit = {
    id: number;
    verse: number;
    /** 1-based word index in Quran Lab reference units */
    word: number;
    /** 1-based printed word index on the Mushaf (always valid even if wordBar count differs) */
    printedWord: number;
    wordCount: number;
    printedWordCount: number;
    isVerseStart: boolean;
    isVerseEnd: boolean;
};

export type VerseTrackInput = {
    verse: number;
    units: number[];
    printedWordCount: number;
    fromWord?: number;
};

export type ContinuousTrack = {
    units: TrackUnit[];
    vowelsOnly: boolean;
    verseRanges: Map<number, { start: number; end: number; wordCount: number; printedWordCount: number }>;
};

export function mapRefWordToPrinted(word: number, refWordCount: number, printedWordCount: number) {
    if (printedWordCount <= 0) return Math.max(1, word);
    if (refWordCount <= 0 || refWordCount === printedWordCount) {
        return Math.min(printedWordCount, Math.max(1, word));
    }
    const ratio = (word - 0.5) / refWordCount;
    return Math.min(printedWordCount, Math.max(1, Math.floor(ratio * printedWordCount) + 1));
}

/** Flatten one or more consecutive verses into a single continuous consonant track. */
export function buildContinuousTrack(verses: readonly VerseTrackInput[], wordBar: number): ContinuousTrack {
    const units: TrackUnit[] = [];
    const verseRanges = new Map<number, { start: number; end: number; wordCount: number; printedWordCount: number }>();
    let anyConsonant = false;

    for (const v of verses) {
        if (v.units.some(isConsonant)) {
            anyConsonant = true;
            break;
        }
    }
    const vowelsOnly = !anyConsonant;

    for (const v of verses) {
        const ref = pronunciationReference(v.units, wordBar);
        const startWord = Math.max(1, v.fromWord ?? 1);
        const startIdx = units.length;
        const printedCount = Math.max(1, v.printedWordCount || ref.wordCount);

        for (let i = 0; i < ref.phonemes.length; i++) {
            const word = ref.positions[i];
            if (word < startWord) continue;
            units.push({
                id: ref.phonemes[i],
                verse: v.verse,
                word,
                printedWord: mapRefWordToPrinted(word, ref.wordCount, printedCount),
                wordCount: ref.wordCount,
                printedWordCount: printedCount,
                isVerseStart: units.length === startIdx,
                isVerseEnd: false,
            });
        }
        if (units.length > startIdx) {
            units[units.length - 1].isVerseEnd = true;
            verseRanges.set(v.verse, {
                start: startIdx,
                end: units.length,
                wordCount: ref.wordCount,
                printedWordCount: printedCount,
            });
        }
    }

    return { units, vowelsOnly, verseRanges };
}

export type StreamAlignment = {
    verse: number;
    word: number;
    printedWord: number;
    /** 0-based inclusive index in track.units of the furthest matched phoneme */
    trackIndex: number;
    /** Whether the current verse's expected phonemes are reached (or within 1 waqf consonant on pause) */
    verseComplete: boolean;
    /** Index in the input `sounds` array where the matched verse starts (when a verse transition occurred) */
    verseSoundOffset: number;
    /** Index in `sounds` where the alignment actually began (after any skipped Basmala/prefix) */
    onsetSoundIndex: number;
    /** Ratio of matched consonants in the aligned span (0..1) */
    quality: number;
};

/**
 * Semi-global continuous alignment of spoken Quran Lab tokens against a multi-verse track.
 *
 * - Free start in `sounds` when `allowFreeStart` is true (automatically skips Isti'adha,
 *   Basmala, throat-clearing, or re-spoken earlier words after a correction).
 * - Free end in `track` (tracks live prefix continuously across verse boundaries with
 *   ZERO brittle boundary heuristics or high-confidence cliffs).
 */
export function alignContinuousStream(
    track: ContinuousTrack,
    sounds: readonly HeardSound[],
    options: {
        allowFreeStart?: boolean;
        minConfidence?: number;
        pauseMs?: number;
        /** Preferred minimum track index to prevent backward jumps on repeated words */
        minTrackIndex?: number;
    } = {},
): StreamAlignment | null {
    const expected = track.units;
    if (!expected.length || !sounds.length) return null;

    const minConf = options.minConfidence ?? 0.4;
    const allowFreeStart = !!options.allowFreeStart;
    const relevant = track.vowelsOnly ? isVowel : isConsonant;

    const obs: Array<{ id: number; soundIndex: number; confidence: number }> = [];
    for (let i = 0; i < sounds.length; i++) {
        const s = sounds[i];
        if (!relevant(s.id)) continue;
        const conf = s.confidence ?? 0.9;
        if (conf < minConf) continue;
        obs.push({ id: s.id, soundIndex: i, confidence: conf });
    }
    if (!obs.length) return null;

    const m = obs.length;
    const n = expected.length;
    // Cap active window so DP stays O(ms) even on long takes
    const maxObs = Math.min(m, n + 40);
    const obsOffset = m - maxObs;
    const slice = obsOffset > 0 ? obs.slice(obsOffset) : obs;
    const rows = slice.length;

    // Score-based semi-global DP (Smith-Waterman style for free start, global-in-obs for anchored start)
    // Match = +3, Mismatch = -2, Gap = -2
    const MATCH = 3;
    const MISMATCH = -2;
    const GAP = -2;
    const NEG_INF = -1_000_000;

    // Track DP scores, start obs row, and traceback direction for recovering verse boundary offsets
    const dp = new Int32Array((rows + 1) * (n + 1));
    const startObsRow = new Int32Array((rows + 1) * (n + 1));
    // 1 = diag, 2 = up (ins in obs), 3 = left (del in track), 0 = free restart
    const trace = new Uint8Array((rows + 1) * (n + 1));
    const stride = n + 1;

    dp[0] = 0;
    startObsRow[0] = 0;
    for (let j = 1; j <= n; j++) {
        dp[j] = j * GAP;
        startObsRow[j] = 0;
        trace[j] = 3;
    }

    for (let i = 1; i <= rows; i++) {
        const rowOff = i * stride;
        const prevOff = (i - 1) * stride;
        if (allowFreeStart) {
            dp[rowOff] = 0;
            startObsRow[rowOff] = i;
            trace[rowOff] = 0;
        } else {
            dp[rowOff] = i * GAP;
            startObsRow[rowOff] = 0;
            trace[rowOff] = 2;
        }

        const obsId = slice[i - 1].id;
        for (let j = 1; j <= n; j++) {
            const diagScore = dp[prevOff + j - 1] + (obsId === expected[j - 1].id ? MATCH : MISMATCH);
            const upScore = dp[prevOff + j] + GAP;
            const leftScore = dp[rowOff + j - 1] + GAP;

            let best = diagScore;
            let dir = 1;
            let st = startObsRow[prevOff + j - 1];

            if (upScore > best) {
                best = upScore;
                dir = 2;
                st = startObsRow[prevOff + j];
            }
            if (leftScore > best) {
                best = leftScore;
                dir = 3;
                st = startObsRow[rowOff + j - 1];
            }

            // When allowFreeStart is true, allow starting cleanly at track index 0 from any obs row
            if (allowFreeStart && j === 1) {
                const fresh = obsId === expected[0].id ? MATCH : MISMATCH;
                if (fresh > best) {
                    best = fresh;
                    dir = 0;
                    st = i - 1;
                }
            }

            dp[rowOff + j] = best;
            startObsRow[rowOff + j] = st;
            trace[rowOff + j] = dir;
        }
    }

    // Best alignment MUST end at the latest spoken consonant (row = rows),
    // or at rows - 1 in case the very last token is a single noisy blip.
    let bestScore = NEG_INF;
    let bestJ = 0;
    let bestRow = rows;
    const minJ = Math.min(n, Math.max(1, (options.minTrackIndex ?? 0) + 1));

    for (const r of rows >= 2 ? [rows, rows - 1] : [rows]) {
        const rowOff = r * stride;
        const rowPenalty = r === rows ? 0 : 2;
        for (let j = 1; j <= n; j++) {
            const raw = dp[rowOff + j] - rowPenalty;
            // Slight preference for staying at or ahead of minTrackIndex
            const bonus = j >= minJ ? 1 : 0;
            const score = raw + bonus;
            if (score > bestScore || (score === bestScore && j < bestJ)) {
                bestScore = score;
                bestJ = j;
                bestRow = r;
            }
        }
    }

    if (bestJ <= 0 || bestScore <= 0) return null;

    // Traceback to compute exact match count, onset index, and where the active verse started in `sounds`
    const targetUnit = expected[bestJ - 1];
    const activeVerse = targetUnit.verse;
    let i = bestRow;
    let j = bestJ;
    let matchedCount = 0;
    let spanCount = 0;
    let onsetRow = startObsRow[bestRow * stride + bestJ];
    let verseFirstObsRow = bestRow - 1;

    while (i > 0 && j > 0) {
        const idx = i * stride + j;
        const dir = trace[idx];
        if (dir === 0) {
            if (slice[i - 1].id === expected[j - 1].id) matchedCount++;
            spanCount++;
            onsetRow = i - 1;
            if (expected[j - 1].verse === activeVerse) verseFirstObsRow = i - 1;
            break;
        } else if (dir === 1) {
            if (slice[i - 1].id === expected[j - 1].id) matchedCount++;
            spanCount++;
            if (expected[j - 1].verse === activeVerse) verseFirstObsRow = i - 1;
            i--;
            j--;
        } else if (dir === 2) {
            spanCount++;
            if (expected[j - 1].verse === activeVerse) verseFirstObsRow = i - 1;
            i--;
        } else {
            spanCount++;
            j--;
        }
    }

    if (matchedCount === 0 || spanCount === 0) return null;
    const quality = matchedCount / spanCount;

    // Minimum evidence gates:
    // - For 1-2 spoken consonants: must be exact (quality === 1) and match opening
    // - For 3+ spoken consonants: quality >= 0.62 (tolerates real human mic noise, drops & accents)
    // - When skipping a prefix (onsetRow > 0): require at least 3 matched consonants & quality >= 0.72
    if (onsetRow > 0) {
        if (matchedCount < 3 || quality < 0.72) return null;
    } else if (spanCount <= 2) {
        if (quality < 1) return null;
    } else if (quality < 0.6) {
        return null;
    }

    const range = track.verseRanges.get(activeVerse);
    const pauseMs = options.pauseMs ?? 0;
    const atExactEnd = range ? bestJ >= range.end : targetUnit.isVerseEnd;
    const atWaqfPenultimate =
        !!range &&
        range.end - range.start >= 4 &&
        bestJ === range.end - 1 &&
        pauseMs >= 420 &&
        quality >= 0.72;

    const onsetSoundIndex = slice[Math.max(0, Math.min(slice.length - 1, onsetRow))]?.soundIndex ?? 0;
    const verseSoundOffset = slice[Math.max(0, Math.min(slice.length - 1, verseFirstObsRow))]?.soundIndex ?? onsetSoundIndex;

    return {
        verse: activeVerse,
        word: targetUnit.word,
        printedWord: targetUnit.printedWord,
        trackIndex: bestJ - 1,
        verseComplete: atExactEnd || atWaqfPenultimate,
        verseSoundOffset,
        onsetSoundIndex,
        quality,
    };
}
