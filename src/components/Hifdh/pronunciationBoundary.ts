import type { pronunciationReference } from './pronunciationFeedback';
import { liveWordOmission, type HeardSound } from './pronunciationLive';

type Reference = ReturnType<typeof pronunciationReference>;
type Anchor = { id: number; index: number; confidence: number };
export type VerseBoundary = { offset: number; omittedOpening: boolean };

function openingsFor(next: Reference, wasl: boolean, count: number) {
    const opening = next.phonemes.slice(0,count);
    if (!wasl || next.vowelsOnly) return [opening];
    return opening[0] === 2 ? [opening, next.phonemes.slice(1,count+1)] : [[2,...opening], opening];
}

export function omittedBeforeNextVerse(current: Reference, next: Reference, sounds: readonly HeardSound[],
    nextStartsWithWasl: boolean, afterRepeat?: { repeatsAtVerseStart: boolean }, minimumOpeningSounds?: number): boolean {
    if (current.vowelsOnly || next.vowelsOnly || next.phonemes.length < 4) return false;
    const lastWord = current.positions.indexOf(current.wordCount);
    if (lastWord < 2 && !(lastWord === 0 && afterRepeat && next.phonemes.length >= 5)) return false;

    const heard = sounds.filter(sound => sound.id >= 2 && sound.id <= 29);
    const prefix = current.phonemes.slice(0, lastWord);
    const ending = current.phonemes.slice(lastWord);
    const openLen = ending.length >= 5 ? Math.min(next.phonemes.length, 6) : 5;
    const openings = openingsFor(next, nextStartsWithWasl, openLen);
    if (openLen > 5) openings.push(...openingsFor(next, nextStartsWithWasl, 5));
    if (afterRepeat?.repeatsAtVerseStart) {
        // The streaming decoder can merge the onset when the verified word is
        // repeated by the next verse. Keep at least one consonant of that word
        // and corroborate it with the following consonants.
        const secondWord = next.positions.indexOf(2);
        for (let from = 1; from < secondWord; from++) {
            const suffix = next.phonemes.slice(from, from + 4);
            if (suffix.length === 4) openings.push(suffix);
        }
    }
    if (!prefix.every((id, i) => heard[i]?.id === id && (heard[i].confidence ?? 0) >= .9)) return false;
    return openings.some(start => {
        const intact = [...ending, ...start];
        const diffs = start.filter((id, i) => id !== intact[i]).length;
        // Require an unambiguous change to the next verse, including beyond a shared first sound.
        // Long final words (5+ consonants, e.g. الْعَالَمِينَ / يَعْلَمُونَ) are allowed when
        // the next verse opening spans into word 2 OR diverges on >= 3 consonants.
        const longLastWordOk = start.length >= 5 && (
            (next.positions[start.length - 1] ?? 0) >= 2 || diffs >= 3
        );
        if ((ending.length >= start.length && !longLastWordOk) || diffs < 2) return false;
        const available = Math.min(start.length, heard.length - lastWord);
        if (available < (minimumOpeningSounds ?? start.length)) return false;
        const heardOpening = start.slice(0, available);
        if (minimumOpeningSounds !== undefined && heardOpening.filter((id, i) => id !== intact[i]).length < 2) return false;
        return heardOpening.every((id, i) => heard[lastWord+i]?.id === id && (heard[lastWord+i].confidence ?? 0) >= .9);
    });
}

function lcsLen(a: readonly number[], b: readonly number[]): number {
    const dp = new Array<number>(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
        let prev = 0;
        for (let j = 1; j <= b.length; j++) {
            const tmp = dp[j];
            dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
            prev = tmp;
        }
    }
    return dp[b.length];
}

/**
 * Trailing-word omission when transitioning from verse N -> N+1:
 * resilient to earlier mid-verse glitches and realistic human mic confidences (0.72-0.88).
 */
export function omittedFinalWordAtTransition(
    current: Reference,
    next: Reference,
    completedSounds: readonly HeardSound[],
    nextSounds: readonly HeardSound[],
    nextStartsWithWasl: boolean,
): boolean {
    if (current.vowelsOnly || next.vowelsOnly || current.wordCount < 2) return false;
    const lastWordIdx = current.positions.indexOf(current.wordCount);
    if (lastWordIdx < 3) return false;
    const ending = current.phonemes.slice(lastWordIdx);
    if (ending.length < 2) return false;
    const comp = completedSounds.filter(s => s.id >= 2 && s.id <= 29);
    const nxt = nextSounds.filter(s => s.id >= 2 && s.id <= 29);
    if (comp.length < 3 || nxt.length < 3) return false;
    if (comp.length >= current.phonemes.length - Math.max(1, ending.length - 2)) return false;

    const leftLen = Math.min(3, lastWordIdx);
    const leftAnchor = current.phonemes.slice(lastWordIdx - leftLen, lastWordIdx);
    const tailSlice = comp.slice(-leftLen);
    const leftMatches = tailSlice.every((s, i) => s.id === leftAnchor[i] && (s.confidence ?? 0) >= 0.70);
    const leftAvg = tailSlice.reduce((acc, s) => acc + (s.confidence ?? 0), 0) / leftLen;
    if (!leftMatches || leftAvg < 0.78) return false;
    if (ending.length >= 2 && comp.length >= ending.length) {
        const tailEnd = comp.slice(-ending.length).map(s => s.id);
        if (lcsLen(tailEnd, ending) >= Math.max(2, ending.length - 1)) return false;
    }

    const openLen = Math.min(4, next.phonemes.length);
    if (openLen < 3) return false;
    const openings: number[][] = [next.phonemes.slice(0, openLen)];
    if (nextStartsWithWasl) {
        if (next.phonemes[0] === 2 && next.phonemes.length > openLen) {
            openings.push(next.phonemes.slice(1, openLen + 1));
        } else if (next.phonemes[0] !== 2) {
            openings.push([2, ...next.phonemes.slice(0, openLen - 1)]);
        }
    }
    return openings.some(open => {
        if (nxt.length < open.length) return false;
        const intact = [...ending, ...open];
        const diffs = open.filter((id, i) => id !== intact[i]).length;
        if (diffs < 2) return false;
        const ok = open.every((id, i) => nxt[i].id === id && (nxt[i].confidence ?? 0) >= 0.70);
        const avg = open.reduce((acc, _, i) => acc + (nxt[i].confidence ?? 0), 0) / open.length;
        return ok && avg >= 0.78;
    });
}

function followsOmittedOpening(next: Reference, start: readonly Anchor[], openings: readonly number[][], afterRepair: boolean) {
    const secondWord = next.positions.indexOf(2);
    if (secondWord < 3) return false;
    function matches(from: number, offset = 0) {
        const continuation = next.phonemes.slice(from, from + 5);
        return continuation.length === 5 && next.positions[from + 4] >= 3
            && continuation.every((id,n) => start[n+offset]?.id === id && start[n+offset].confidence >= .9)
            && openings.every(opening => continuation.filter((id,n) => id !== opening[n+offset]).length >= 3);
    }
    // The following word can lose its onset, or the decoder can substitute it.
    // Only ignore a substituted onset after a repair and when it is foreign to the missing word.
    return matches(secondWord) || matches(secondWord+1) || (afterRepair && start[0] !== undefined
        && !next.phonemes.slice(0,secondWord).includes(start[0].id) && matches(secondWord+1,1));
}

/** Score a reliably located ending when whole words may have been skipped inside the verse. */
function distanceWithWordOmissions(reference: Reference, heard: readonly Anchor[], end: number) {
    const { phonemes, positions } = reference;
    const wordStarts = new Map<number, number>();
    let start = 0;
    for (let n = 1; n < positions.length; n++) {
        if (positions[n] === positions[n - 1]) continue;
        if (start > 0 && n - start >= 2) wordStarts.set(n, start);
        start = n;
    }
    let previous = Uint16Array.from({ length: phonemes.length + 1 }, (_, n) => n);
    let row = new Uint16Array(previous.length);
    for (let i = 0; i < end; i++) {
        row[0] = i + 1;
        for (let n = 1; n <= phonemes.length; n++) {
            row[n] = Math.min(previous[n] + 1, row[n - 1] + 1,
                previous[n - 1] + Number(heard[i].id !== phonemes[n - 1]));
            const missing = wordStarts.get(n);
            if (missing !== undefined) row[n] = Math.min(row[n], row[missing] + 1);
        }
        [previous, row] = [row, previous];
    }
    return previous[phonemes.length];
}

/** Locate the next verse in settled Quran Lab audio, including after a missed word. */
export function nextVerseBoundary(current: Reference, next: Reference, sounds: readonly HeardSound[],
    nextStartsWithWasl: boolean, afterRepair = false): VerseBoundary | undefined {
    const expected = current.phonemes;
    if (!expected.length || !next.phonemes.length) return undefined;
    const tolerance = expected.length >= 4 ? Math.max(1, Math.min(4, Math.floor(expected.length / 7))) : 0;
    const openings = openingsFor(next, nextStartsWithWasl, 5);
    const relevant = (part: Reference, id: number) => part.vowelsOnly ? id >= 31 && id <= 36 : id >= 2 && id <= 29;
    const heard: Anchor[] = [];
    for (let index = 0; index < sounds.length && heard.length < expected.length + tolerance + 6; index++) {
        const { id, confidence } = sounds[index];
        if (relevant(current, id)) heard.push({ id, index, confidence: confidence ?? 0 });
    }
    if (afterRepair && !current.vowelsOnly && expected.length >= 3 && expected.length < 7
        && heard.length > expected.length && heard[0].id !== expected[0]) {
        const onset = sounds[heard[0].index];
        const first = sounds[heard[1].index];
        // After a verified repeat, the remaining verse may be only one word.
        // A brief sound beforehand must not throw off its exact ending.
        if (onset.lastMs-onset.firstMs<=40 && first.firstMs-onset.lastMs<=160
            && expected.every((id,n) => heard[n+1].id===id && heard[n+1].confidence>=.9)) heard.shift();
    }
    const tail = Math.min(2, expected.length);
    const matchedTail = (length: number, end: number, confidence = 0) => expected.slice(-length).every((id, offset) => {
        const sound = heard[end - length + offset];
        return sound?.id === id && sound.confidence >= confidence;
    });
    let bestDistance = Infinity;
    let best: VerseBoundary | undefined;
    let previous = Uint16Array.from({ length: expected.length + 1 }, (_, index) => index);
    let row = new Uint16Array(previous.length);
    for (let i = 1; i <= Math.min(heard.length, expected.length + tolerance); i++) {
        row[0] = i;
        // The narrow edit band is enough when the learner has recited the preceding words.
        const first = Math.max(1, i - tolerance);
        const last = Math.min(expected.length, i + tolerance);
        if (first > 1) row[first - 1] = tolerance + 1;
        for (let j = first; j <= last; j++) {
            row[j] = Math.min(previous[j] + 1, row[j - 1] + 1,
                previous[j - 1] + Number(heard[i - 1].id !== expected[j - 1]));
        }
        if (last < expected.length) row[last + 1] = tolerance + 1;
        [previous, row] = [row, previous];
        const exactTail = matchedTail(tail, i);
        // At waqf on a short/final cluster (e.g. وَٱلْعَصْرِ -> صْ رْ), the final unvoiced consonant can be dropped.
        const waqfDroppedFinal = !exactTail && expected.length >= 4 && i >= expected.length - 1
            && heard[i - 1]?.id === expected[expected.length - 2]
            && (expected.length < 5 || heard[i - 2]?.id === expected[expected.length - 3]);
        if (i < Math.max(tail, Math.ceil(expected.length * .55)) || (!exactTail && !waqfDroppedFinal)) continue;
        const distance = i < expected.length - tolerance ? Infinity : previous[expected.length];
        const start: Anchor[] = [];
        for (let at = heard[i - 1].index + 1; at < sounds.length && start.length < 6; at++) {
            const { id, confidence } = sounds[at];
            if (relevant(next, id)) start.push({ id, index: at, confidence: confidence ?? 0 });
        }
        if (!start.length) continue;
        const candidates = openings.filter(prefix => !(nextStartsWithWasl && start[0].id === 2 && prefix[0] !== 2));
        const stablePrefix = (prefix: readonly number[]) => prefix.length >= 5 && prefix.every((id, n) =>
            start[n]?.id === id && start[n].confidence >= .9);
        const strongOpening = candidates.some(stablePrefix);
        const exactOpening = candidates.some(prefix => prefix.slice(0, 3 + Number(prefix.length > 5))
            .every((id, n) => start[n]?.id === id));
        const changedOpening = distance === 0 && candidates.some(prefix => prefix.length >= 5 && start.length >= prefix.length
            && prefix.at(-1) === start[prefix.length - 1].id
            && prefix.filter((id, n) => start[n].id === id && start[n].confidence >= .84).length >= prefix.length - 1);
        const gap = sounds[start[0].index].firstMs - sounds[start[0].index - 1].lastMs;
        const omittedOpening = !exactOpening && !current.vowelsOnly && !next.vowelsOnly
            && (liveWordOmission(next, sounds.slice(start[0].index), false)?.word === 1
                || gap >= 340 && followsOmittedOpening(next, start, openings, afterRepair));
        const clearTail = matchedTail(expected.length <= 8 ? tail : 3, i, .9);
        const verifiedEnding = distance === 0 || clearTail && distance <= Math.min(2, Math.floor(expected.length / 13));
        const normal = waqfDroppedFinal
            ? distance <= 1 && (strongOpening || (exactOpening && gap >= 180))
            : distance <= tolerance && (exactOpening || changedOpening
                || omittedOpening && verifiedEnding && (afterRepair || gap >= 340));
        // A distinctive next opening and a matching tail can recover the
        // boundary even when the learner skipped an internal word.
        const recovered = !normal && clearTail && (strongOpening || omittedOpening && gap >= 340)
            && distanceWithWordOmissions(current, heard, i) <= 2;
        const rank = normal ? distance : recovered ? tolerance + 1 : Infinity;
        if (rank < bestDistance) {
            bestDistance = rank;
            best = { offset: start[0].index, omittedOpening: omittedOpening && !changedOpening };
        }
    }
    return best;
}
