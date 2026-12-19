import type { QuranLabFinding, QuranLabHead } from '../../lib/quranLabFeedback';
import type { pronunciationReference } from './pronunciationFeedback';

export type HeardSound = { id: number; firstMs: number; lastMs: number; confidence: number | null };
export type PronunciationChunk = {
    sounds: HeardSound[];
    settled: number;
    firstFrame: number;
    endMs?: number;
    early?: QuranLabHead;
    final?: QuranLabHead;
    timing?: QuranLabHead;
    qalqalah?: QuranLabHead;
    gem?: QuranLabHead;
};

export type PronunciationSite = { id: number; word: number; unit: number };
type Site = PronunciationSite;
const letter = (unit: number) => unit>=2 && unit<=29;
const shortVowel = (unit: number) => unit>=31 && unit<=33;
const voicedUnit = (unit: number) => unit>=2 && unit<=37;

/** A long-vowel token can mark a brief sound in the streaming decoder. */
export function isBriefVowel(expected: number, heard: HeardSound, next?: HeardSound) {
    return shortVowel(expected) && heard.id===expected+3 && heard.lastMs-heard.firstMs<=80
        && next !== undefined && letter(next.id) && next.firstMs-heard.firstMs<=200;
}

/** Discard a short, detached sound (or an opening Isti'adha / Basmala before verse 1)
 *  once the actual verse opening is recognised. */
export function pronunciationOnset(
    reference: ReturnType<typeof pronunciationReference>,
    sounds: readonly HeardSound[],
    settled: number,
    allowOpeningFormula = false,
) {
    const opening = reference.phonemes.slice(0, 6);
    if (reference.vowelsOnly || !sounds.length) return 0;

    if (opening.length >= 4 && settled) {
        for (let i = 1; i < Math.min(settled, 11); i++) {
            const before = sounds[i - 1];
            const after = sounds[i];
            const duration = before.lastMs - sounds[0].firstMs;
            const pause = after.firstMs - before.lastMs;
            if (duration > 1200) break;
            if (pause < 220 || after.id !== opening[0]) continue;
            const prefix = sounds.slice(0, i).filter(sound => letter(sound.id));
            // A brief, detached syllable may share the verse's first consonant.
            // Keep it when it already identifies a word or a longer opening.
            if (prefix[0]?.id === opening[0] && (reference.positions[1] !== 1 || prefix[1]?.id === opening[1])) return 0;
            const anchors = sounds.slice(i, Math.min(i + 18, settled)).filter(sound => letter(sound.id));
            const matches = (id: number, n: number) => anchors[n]?.id === id && (anchors[n].confidence ?? 0) >= .9;
            if (duration > 720 || pause < (duration > 420 || i > 6 ? 500 : 320)) {
                // A shorter gap needs a fully recognized opening and no trace of
                // its first consonant in the detached sounds.
                if (opening.length === 6 && prefix.every(sound => sound.id !== opening[0]) && opening.every(matches)) return i;
                continue;
            }
            if (opening.slice(0, 4).every(matches)) return i;
            // A longer, unbroken run also locates the start with an uncertain
            // earlier letter. Leave that letter in the take for correction.
            if (opening.length === 6 && opening.slice(3).every((id, n) => matches(id, n + 3))
                && matches(opening[0], 0) && (matches(opening[1], 1) || matches(opening[2], 2))) return i;
        }
    }

    // Skip an opening spoken prefix (Isti'adha / Basmala before verse 1, or a
    // re-spoken earlier word when resuming mid-verse after a correction) once
    // the expected target opening consonants appear clearly after it.
    if (allowOpeningFormula && opening.length >= 3) {
        const target = opening.slice(0, Math.min(5, opening.length));
        const allConsonants = sounds.filter(sound => letter(sound.id));
        const startsAtZero =
            allConsonants.length >= target.length &&
            target.filter((id, n) => allConsonants[n]?.id === id).length >= target.length - 1 &&
            allConsonants[0]?.id === target[0];
        if (startsAtZero) return 0;
        if (opening.length === 6 && opening[0] === 2 && opening[1] === 24 && reference.positions[1] === 1 &&
            reference.phonemes.length >= 8 && allConsonants.length >= 9 && allConsonants[0].id !== opening[1]) {
            const prefix = opening.slice(1,5).flatMap((id,n) =>
                reference.vowelsAfter[n+1] ? [id,reference.vowelsAfter[n+1]] : [id]);
            let accepted = 0;
            for (let start=2; start <= Math.min(16, allConsonants.length-7); start++) {
                if (allConsonants[start].firstMs - allConsonants[0].firstMs >= 4000 ||
                    allConsonants[start-1].id === opening[0] || ![1,2,3,4,6,7].every(n => {
                        const h = allConsonants[start+n-1];
                        return h.id === reference.phonemes[n] && (h.confidence ?? 0) >= .9;
                    })) continue;
                const at = sounds.indexOf(allConsonants[start]);
                if (prefix.length < 7 || !prefix.every((id,i) => sounds[at+i]?.id === id)) continue;
                if (accepted) return 0;
                accepted = at;
            }
            if (accepted) return accepted;
        }

        for (let i = 1; i < sounds.length; i++) {
            const after = sounds[i];
            if (!letter(after.id) || after.id !== target[0]) continue;
            const before = sounds[i - 1];
            const duration = before.lastMs - sounds[0].firstMs;
            if (duration > 18_000) break;
            const prefixCons = sounds.slice(0, i).filter(sound => letter(sound.id));
            if (prefixCons.length < 2) continue;
            const pause = after.firstMs - before.lastMs;
            // Require either a natural breath pause or at least 3 preceding consonants
            if (pause < 140 && prefixCons.length < 3) continue;
            const anchors = sounds.slice(i, Math.min(i + 20, sounds.length)).filter(sound => letter(sound.id));
            if (anchors.length < target.length) continue;
            let matched = 0;
            for (let n = 0; n < target.length; n++) {
                if (anchors[n]?.id === target[n] && (anchors[n].confidence ?? 1) >= .75) matched++;
            }
            const required = target.length <= 4 ? target.length : target.length - 1;
            const lastOk = anchors[target.length - 1]?.id === target[target.length - 1];
            if (matched >= required && (target.length <= 4 || lastOk)) {
                return i;
            }
        }
    }

    return 0;
}

/** Keep a unique, vocalized join after stray speech at startup. A preceding
 * substitution is allowed only with a due V5 finding and five right anchors. */
export function noisyOpeningGap(reference: ReturnType<typeof pronunciationReference>, stable: readonly HeardSound[], dueWord?: number) {
    const { phonemes: ref, positions: pos, vowelsAfter } = reference;
    if (reference.vowelsOnly || ref.length < 8 || reference.wordCount < 3) return;
    const heard = stable.filter(s => letter(s.id));
    if (heard.length < 6 || (heard[0].id === ref[0] && dueWord === undefined)) return;
    let result: number | undefined;
    for (let start = 3; start <= Math.min(12,ref.length-5); start++) {
        const word = pos[start], next = pos.indexOf(word+1);
        if (pos[start-1] === word || (dueWord !== undefined && word !== dueWord) ||
            next < start+2 || next+3 > ref.length) continue;
        const size = Math.min(5, ref.length-next);
        const right = ref.slice(next,next+size);
        const joined = [...ref.slice(0,start),...right];
        if (right.filter((id,n) => ref[start+n] !== id).length < 2 ||
            ref.some((_,i) => joined.every((id,n) => ref[i+n] === id))) continue;
        for (let offset=dueWord === undefined ? 1 : 0; offset <= Math.min(16,heard.length-joined.length); offset++) {
            if (heard[offset].firstMs - heard[0].firstMs > 2400 || heard[offset].id !== ref[0] ||
                !joined.every((id,n) => (heard[offset+n].confidence ?? 0) >= .9 && (n < start || heard[offset+n].id === id))) continue;
            const differences = joined.filter((id,n) => heard[offset+n].id !== id).length;
            if (differences && !(dueWord === word && size === 5 && differences === 1)) continue;
            const intact = offset - (next - start);
            if (intact >= 0 && ref.slice(0,next+size).filter((id,n) => heard[intact+n].id !== id).length <= 1) continue;
            if (differences && ref.some((_,i) => joined.every((_,n) => ref[i+n] === heard[offset+n].id))) continue;
            let pairs = 0;
            for (let n=0; n<joined.length-1 && pairs<2; n++) {
                const vowel = vowelsAfter[n < start ? n : next+n-start];
                const token = heard[offset+n], following = stable[stable.indexOf(token)+1];
                if (vowel && token.id === joined[n] && following?.id === vowel && (following.confidence ?? 0) >= .9) pairs++;
            }
            if (pairs !== 2) continue;
            if (result !== undefined) return;
            result = word;
        }
    }
    return result;
}

/** Confirm a suspected omission only when the stable audio joins two known neighbouring words. */
export function confirmsOmittedWord(reference: ReturnType<typeof pronunciationReference>, word: number, stable: readonly HeardSound[]) {
    if (reference.vowelsOnly) return false;
    const { phonemes, positions } = reference;
    const start = positions.indexOf(word);
    const end = positions.indexOf(word + 1);
    const right = end === start + 1 ? 3 : 2;
    if (start < 2 || end <= start || end + right > phonemes.length) return false;
    const heard = stable.filter(sound => letter(sound.id));
    const expected = [...phonemes.slice(start - 2, start), ...phonemes.slice(end, end + right)];
    if (expected.every((unit, offset) => unit === phonemes[start - 2 + offset])) return false;
    return expected.every((unit, offset) => {
        const sound = heard[start - 2 + offset];
        return sound?.id === unit && (sound.confidence ?? 0) >= .85;
    });
}

/** Recognise a missing word from consonants that have settled on both sides. */
export function liveWordOmission(reference: ReturnType<typeof pronunciationReference>, stable: readonly HeardSound[], allowClippedJoin = true) {
    if (reference.vowelsOnly) return undefined;
    const { phonemes, positions, vowelsAfter } = reference;
    const heard = stable.filter(sound => letter(sound.id));
    const confident = (sound?: HeardSound) => (sound?.confidence ?? 0) >= .9;
    const matchesAt = (units: readonly number[], from: number) => units.every((id, index) => {
        const sound = heard[from + index];
        return sound?.id === id && confident(sound);
    });
    const mismatch = heard.findIndex((sound, index) => sound.id !== phonemes[index]);
    if (mismatch < 0 || mismatch >= phonemes.length) return undefined;
    let exactWord = 0;
    for (let from = 0; from <= mismatch; from++) {
        const word = positions[from];
        if (from === 1 || positions[from - 1] === word) continue;
        const end = positions.indexOf(word + 1, from);
        const minimum = from === 0 ? 5 : 3;
        const count = Math.min(Math.max(5, mismatch - from + 3), heard.length - from, phonemes.length - end);
        if (end < from + (from === 0 ? 3 : 2) || count < minimum || from + count <= mismatch) continue;
        const continuation = phonemes.slice(end, end + count);
        if (from === 0 && continuation.filter((id, index) => id !== phonemes[index]).length < 3) continue;
        if (!matchesAt(phonemes.slice(0, from), 0)) continue;
        // The onset after an omission can be less clear on the native decoder.
        // Keep four fully settled consonants after it before interrupting.
        const supportedOnset = from>=2 && count>=5 && heard[from]?.id===continuation[0]
            && (heard[from].confidence??0)>=.85 && matchesAt(continuation.slice(1),from+1);
        if (!matchesAt(continuation,from) && !supportedOnset) continue;
        // A repeated word can admit two gaps at the same acoustic position.
        if (exactWord) return undefined;
        exactWord = word;
    }
    if (exactWord) return { word:exactWord, incomplete:false };

    // A clipped join can leave the first consonant of the incomplete word
    // in place of the following hamza. The two remaining anchors must match.
    const word = positions[mismatch], start = positions.indexOf(word), end = positions.indexOf(word + 1);
    if (allowClippedJoin && start >= 2 && end >= start + 2 && end + 3 <= phonemes.length
        && mismatch === start + 1 && phonemes[end] === 2 && matchesAt(phonemes.slice(0, start+1),0)
        && matchesAt(phonemes.slice(end+1,end+3),start+1)) return { word, incomplete:true };

    // Keep an aligned prefix even when its decoder drops one consonant.
    // A clipped word or an uncertain join needs stronger evidence after it.
    let shifted: { word:number; incomplete:boolean } | undefined;
    for (let from = 2; from + 3 <= heard.length && from + 6 <= phonemes.length; from++) {
        const candidate = positions[from];
        if (positions[from - 1] === candidate) continue;
        const after = positions.indexOf(candidate + 1, from);
        if (after < from + 2 || after <= mismatch) continue;
        for (const join of [from, from - 1]) {
            // With a short preceding prefix, keep at least two consonants before the gap.
            if (join < 2) continue;
            const prefix = heard.slice(0, join);
            if (prefix.filter(confident).length < Math.max(2, from - 1)) continue;
            const expected = phonemes.slice(0, from);
            if (join < from) {
                const dropped = prefix.findIndex((sound, index) => sound.id !== expected[index]);
                expected.splice(dropped < 0 ? join : dropped, 1);
                // A consonant shared by adjacent words does not establish the
                // preceding word if its clearly audible vowel belongs elsewhere.
                const left = prefix.at(-1)!;
                const observed = stable[stable.indexOf(left)+1];
                const vowel = vowelsAfter[from-1];
                if (dropped>=0 && vowel && observed && observed.id>=31 && observed.id<=36 && confident(observed)
                    && observed.firstMs-left.lastMs<=240 && (observed.id-vowel)%3!==0) continue;
            }
            const differences = prefix.flatMap((sound,index)=>sound.id===expected[index]?[]:[index]);
            const continuation = phonemes.slice(after, after + 4);
            if (differences.length) {
                // Preserve both sides of the gap when an earlier consonant
                // was unclear. A clipped onset still needs six following
                // consonants that identify the next words.
                if (join!==from || from<6 || differences.length!==1 || differences[0]>=from-3) continue;
                const later = phonemes.slice(after,after+6);
                if (later.length!==6 || !matchesAt(later,join)) {
                    const clipped = phonemes.slice(after+1,after+7);
                    if (after-from<3 || positions[after+1]!==candidate+1 || positions[after+6]<=candidate+1
                        || clipped.length!==6 || clipped.filter((id,index)=>id!==phonemes[from+index]).length<4
                        || !matchesAt(clipped,join)) continue;
                    if (shifted && shifted.word!==candidate) return undefined;
                    shifted = { word:candidate, incomplete:false };
                    continue;
                }
            }
            const distinct = continuation.length === 4 && continuation.filter((id,index)=>id!==phonemes[from+index]).length>=2;
            const doubledJoin = join===from && after-from>=3 && heard[join]?.id===continuation[0]
                && heard[join+1].firstMs-heard[join].lastMs<=180 && confident(heard[join])
                && phonemes.length>=after+5 && matchesAt(phonemes.slice(after,after+5),join+1);
            if (distinct && (matchesAt(continuation, join) || doubledJoin)) {
                if (shifted && shifted.word !== candidate) return undefined;
                shifted = { word:candidate, incomplete:false };
            }

            if (join !== from || positions[after + 1] !== candidate + 1) continue;
            // The decoder can retain the omitted word's first consonant at the join
            // and lose the following onset. Confirm the next word and its continuation.
            const partial = heard[join]?.id === phonemes[from] && confident(heard[join]);
            const at = after - from >= 2 + Number(partial) ? join + Number(partial) : -1;
            const linked = phonemes.slice(after + 1, after + 6);
            // A wrong first consonant of the following word may still be followed
            // by an unbroken, distinctive run spanning the next two words.
            const wrongOnset = !partial && heard[at]?.id !== phonemes[after] && matchesAt(linked, at+1);
            if (at >= 0 && linked.length === 5 && positions[after + 5] > candidate + 1
                && linked.filter((id, index) => id !== phonemes[from + Number(partial) + index]).length >= 3
                && (wrongOnset || matchesAt(linked, at)
                    || partial && matchesAt(linked.slice(0,1), at) && matchesAt(linked.slice(2), at+2))) {
                if (shifted && shifted.word !== candidate) return undefined;
                shifted ??= { word:candidate, incomplete:partial };
            }
        }
    }
    return shifted;
}

function lcsLength(a: readonly number[], b: readonly number[]): number {
    const m = a.length, n = b.length;
    if (!m || !n) return 0;
    const prev = new Array<number>(n + 1).fill(0);
    const curr = new Array<number>(n + 1).fill(0);
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            curr[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], curr[j - 1]);
        }
        for (let j = 0; j <= n; j++) prev[j] = curr[j];
    }
    return prev[n];
}

/**
 * Prefer a unique, anchored omission over a hypothesis of multiple missing words,
 * guarding against single-letter substitutions and clipped onsets while catching
 * 2-word verse skips, multi-word skips, and hesitation-then-skip.
 */
export function wordOmission(
    reference: ReturnType<typeof pronunciationReference>,
    stable: readonly HeardSound[],
    options: { allowClippedJoin?: boolean; strict?: boolean; afterRepair?: boolean } = {},
): { word: number; incomplete: boolean } | undefined {
    const { allowClippedJoin = true, strict = true, afterRepair = false } = options;
    const ref = reference.phonemes;
    const consonants = stable.filter(sound => letter(sound.id));
    const common = Math.min(consonants.length, ref.length);
    let first = -1;
    let secondDiff = false;
    for (let i = 0; i < common; i++) {
        if (ref[i] !== consonants[i].id) {
            if (first < 0) first = i;
            else { secondDiff = true; break; }
        }
    }
    if (first < 0 || !secondDiff) return undefined;

    // A single dropped onset can shift the remaining consonants by 1. Allow only
    // if that sound forms a 1-consonant word on its own or if the stream ends
    // cleanly on the final word after skipping a multi-consonant penultimate word.
    if (consonants.length < ref.length) {
        let allShifted = true;
        for (let i = first; i < consonants.length; i++) {
            if (consonants[i].id !== ref[i + 1]) { allShifted = false; break; }
        }
        if (allShifted) {
            const pos = reference.positions;
            let start = first;
            while (start > 0 && ref[start - 1] === ref[first]) start--;
            let isSingleConsWord = false;
            for (let i = start; i <= first; i++) {
                if ((i === 0 || pos[i - 1] !== pos[i]) && pos[i] !== pos[i + 1]) {
                    isSingleConsWord = true;
                    break;
                }
            }
            let skippedWordEnd = ref.length;
            for (let i = first + 1; i < pos.length; i++) {
                if (pos[i] > pos[first]) { skippedWordEnd = i; break; }
            }
            const missingTail = ref.length - consonants.length;
            const remainingAfterSkipped = ref.length - skippedWordEnd;
            let endsAsFinalWordAfterMultiConsSkip =
                skippedWordEnd - first >= 3 &&
                missingTail >= 2 &&
                remainingAfterSkipped >= 2 &&
                consonants.length - first === remainingAfterSkipped;
            if (endsAsFinalWordAfterMultiConsSkip) {
                for (let k = 0; k < remainingAfterSkipped; k++) {
                    if (consonants[first + k].id !== ref[skippedWordEnd + k]) {
                        endsAsFinalWordAfterMultiConsSkip = false;
                        break;
                    }
                }
            }
            if (!isSingleConsWord && !endsAsFinalWordAfterMultiConsSkip) return undefined;
        }
    }

    const gap = liveWordOmission(reference, stable, allowClippedJoin);
    if (gap) return gap;

    if (afterRepair && !reference.vowelsOnly) {
        const second = reference.positions.indexOf(2);
        if (second >= 3 && second + 5 < ref.length && reference.positions[second + 1] === 2 && reference.positions[second + 5] >= 3) {
            const onset = consonants.slice(0, 6);
            const suffix = ref.slice(second + 1, second + 6);
            const matchesAt = (offset: number) =>
                onset.length >= offset + 5
                && suffix.filter((id, k) => id !== ref[k + offset]).length >= 3
                && suffix.every((id, k) => onset[k + offset].id === id && (onset[k + offset].confidence ?? 0) >= 0.9);
            const lost = matchesAt(0);
            const changed = onset.length >= 6 && !ref.slice(0, second).includes(onset[0].id) && matchesAt(1);
            if (lost !== changed) return { word: 1, incomplete: false };
            // Match the native noisy-restart guard. Two plausible sounds
            // from the missing word are enough to veto this fallback.
            if (second >= 4 && second + 8 < ref.length && reference.positions[second + 8] >= 3) {
                const anchor = ref.slice(second + 1, second + 9);
                const skipped = ref.slice(0, second);
                for (let offset = 2; offset <= 4 && consonants.length >= offset + 8; offset++) {
                    const lead = consonants.slice(0, offset);
                    if (lead.filter(s => skipped.includes(s.id)).length > 1 || lead[offset - 1].id === skipped[second - 1]) continue;
                    if (anchor.filter((id, i) => ref[offset + i] !== id).length >= 5 &&
                        anchor.every((id, i) => consonants[offset + i].id === id && (consonants[offset + i].confidence ?? 0) >= 0.94)) {
                        return { word: 1, incomplete: false };
                    }
                }
            }
            // Require at least eight confident matches across two words
            // when the same consonant is clipped twice after a repair.
            const third = reference.positions.indexOf(3);
            const start = consonants[0];
            if (third - second >= 5 && third + 5 < ref.length && reference.positions[third + 5] === 3
                && start && !ref.slice(0, second).includes(start.id) && start.id !== ref[second]
                && (start.confidence ?? 0) >= 0.9 && consonants.length >= third - second + 4) {
                for (let clipped = third + 1; clipped <= third + 5; clipped++) {
                    if (ref[clipped] !== ref[third] && clipped !== third + 5) continue;
                    const tail = [...ref.slice(second + 1, third), ...ref.slice(third + 1, third + 6).filter((_, i) => third + 1 + i !== clipped)];
                    if (tail.filter((id, k) => id !== ref[k + 1]).length >= 5
                        && tail.every((id, k) => consonants[k + 1].id === id && (consonants[k + 1].confidence ?? 0) >= 0.9)) {
                        return { word: 1, incomplete: false };
                    }
                }
            }
        }
    }

    const result = strict ? strictMultiWordOmission(reference, stable) : undefined;
    if (strict && !result && !afterRepair) {
        const word = noisyOpeningGap(reference, stable);
        if (word !== undefined) return {word, incomplete:false};
    }
    // A clipped opening article after a stop can leave the end of the
    // first word clearly audible. Preserve a genuine skip of the whole word.
    if (result?.word === 1 && result.incomplete && ref[0] === 2 && ref[1] === 24) {
        const end = reference.positions.indexOf(2);
        if (end >= 3 && reference.vowelsAfter[end-2] && reference.vowelsAfter[end-1]) {
            const opening = stable.filter(s => s.id >= 2 && s.id <= 37).slice(0, 3);
            const suffix = [reference.vowelsAfter[end-2], ref[end-1], reference.vowelsAfter[end-1]];
            if (suffix.every((id, i) => opening[i]?.id === id && (opening[i].confidence ?? 0) >= .9)) return undefined;
        }
    }
    return result;
}

/**
 * Trailing-word omission at end-of-take silence (e.g. last verse of a Surah
 * or stopped reading where no following verse arrives): catches when words
 * 1...(N-1) were cleanly recited and the final word was completely omitted.
 */
export function omittedTrailingWordAtSilence(
    reference: ReturnType<typeof pronunciationReference>,
    sounds: readonly HeardSound[],
): number | undefined {
    if (reference.vowelsOnly || reference.wordCount < 2) return undefined;
    const lastWordIdx = reference.positions.indexOf(reference.wordCount);
    if (lastWordIdx < 3) return undefined;
    const trailingLen = reference.phonemes.length - lastWordIdx;
    if (trailingLen < 2) return undefined;
    const heard = sounds.filter(sound => letter(sound.id));
    const exactPrefix = heard.length === lastWordIdx
        && reference.phonemes.slice(0, lastWordIdx).every((id, i) => heard[i].id === id);
    const droppedWasl = !exactPrefix && reference.phonemes[0] === 2 && heard.length === lastWordIdx - 1
        && reference.phonemes.slice(1, lastWordIdx).every((id, i) => heard[i].id === id);
    if (!exactPrefix && !droppedWasl) return undefined;
    const tail = heard.slice(-3);
    const avg = tail.reduce((s, h) => s + (h.confidence ?? 0), 0) / tail.length;
    if (!tail.every(h => (h.confidence ?? 0) >= 0.74) || avg < 0.80) return undefined;
    return reference.wordCount;
}

/**
 * Strict omission detector for Maître Coranique mode:
 * catches skipped 1-consonant words (e.g. فِي / مَا / مِنْ), multi-word skips (2+ words in a row),
 * 2-word verse opening skips, hesitation/partial-start skips, and low-confidence human mic takes.
 */
export function strictMultiWordOmission(
    reference: ReturnType<typeof pronunciationReference>,
    stable: readonly HeardSound[],
): { word: number; incomplete: boolean } | undefined {
    if (reference.vowelsOnly || reference.wordCount < 2) return undefined;
    const { phonemes, positions, wordCount } = reference;
    const heard = stable.filter(sound => letter(sound.id));
    if (heard.length < 3) return undefined;

    const ok = (sound?: HeardSound, min = .82) => (sound?.confidence ?? 0) >= min;
    const anchorMatchesAt = (anchor: readonly number[], at: number, strictShort = false) => {
        if (at < 0 || at + anchor.length > heard.length) return false;
        const minSingle = strictShort ? .90 : (anchor.length >= 3 ? .55 : .78);
        const minAvg = strictShort ? .92 : (anchor.length >= 3 ? .68 : .84);
        let sum = 0;
        for (let k = 0; k < anchor.length; k++) {
            const s = heard[at + k];
            if (!s || s.id !== anchor[k] || !ok(s, minSingle)) return false;
            sum += s.confidence ?? 0;
        }
        return sum / anchor.length >= minAvg;
    };

    // Word start indices in `phonemes` (1-based word -> phoneme index)
    const wordStart: number[] = [];
    for (let w = 1; w <= wordCount; w++) {
        wordStart[w] = positions.indexOf(w);
    }
    const wordCons = (w: number) => {
        const s = wordStart[w];
        if (s < 0) return [];
        const e = w < wordCount && wordStart[w + 1] >= 0 ? wordStart[w + 1] : phonemes.length;
        return phonemes.slice(s, e);
    };
    const isAmbiguousDuplicate = (w: number) => {
        const cur = wordCons(w);
        if (!cur.length) return false;
        const next = w < wordCount ? wordCons(w + 1) : [];
        const prev = w > 1 ? wordCons(w - 1) : [];
        const same = (other: readonly number[]) => other.length === cur.length && cur.every((id, k) => id === other[k]);
        return same(next) || same(prev);
    };
    const alreadySpoken = (skipped: readonly number[], beforeJoin: number) =>
        skipped.length >= 2 && beforeJoin >= skipped.length && anchorMatchesAt(skipped, beforeJoin - skipped.length);

    // Find earliest consonant mismatch
    const mismatch = heard.findIndex((sound, idx) => sound.id !== phonemes[idx]);
    if (mismatch < 0 || mismatch >= phonemes.length) return undefined;

    // Pass 1: Direct aligned-prefix skip detection.
    // Prefer exact clean skips (!isHes, single-word, shift === 0) over hesitation/multi-word
    // hypotheses so an earlier short word never steals blame from a cleanly skipped later word.
    let bestPass1: { rank: number; word: number; incomplete: boolean } | undefined;
    for (let w = 1; w < wordCount; w++) {
        const startW = wordStart[w];
        if (startW < 0 || isAmbiguousDuplicate(w)) continue;
        if (heard.length < 4 && !(startW === 0 && wordCount === 2)) continue;

        // Verify prefix before `startW` roughly matches what was heard (tolerant to ±1 prefix shift, e.g. dropped opening hamzat-al-wasl)
        let bestShift = 0;
        if (startW > 0) {
            let bestMatches = -1;
            for (const shift of [0, -1, 1]) {
                let m = 0;
                for (let i = 0; i < startW; i++) {
                    const hi = i + shift;
                    if (hi >= 0 && hi < heard.length && heard[hi].id === phonemes[i]) m++;
                }
                if (m > bestMatches) {
                    bestMatches = m;
                    bestShift = shift;
                }
            }
            const allowedDiffs = Math.max(bestShift !== 0 ? 1 : 0, Math.floor(startW * 0.2));
            if (startW - bestMatches > allowedDiffs) continue;
        }

        const skippedWordCons = wordCons(w);
        if (startW + skippedWordCons.length <= mismatch) continue;

        // Try landing at any later word `targetW` (w+1 for 1-consonant / relaxed skip, w+2.. for multi-word skip)
        for (let targetW = w + 1; targetW <= wordCount; targetW++) {
            const targetStart = wordStart[targetW];
            if (targetStart < 0) continue;
            const remainingExpected = phonemes.length - targetStart;
            let anchorLen = Math.min(remainingExpected, targetW === wordCount && remainingExpected >= 2 ? remainingExpected : 3);
            if (anchorLen < 2) continue;
            if (heard.length < 4 && anchorLen < 3) continue;
            while (
                anchorLen < Math.min(remainingExpected, 6) &&
                phonemes.slice(targetStart, targetStart + anchorLen).filter((id, k) => id !== phonemes[startW + k]).length < 2
            ) {
                anchorLen++;
            }

            // Anchor gap right after the matched prefix (startW + bestShift),
            // +1 for an articulated hamzat-al-wasl, and +1..+2 when the learner hesitates
            // on the word before skipping it.
            const baseGap = startW + bestShift;
            const hasExtraWasl = heard[baseGap]?.id === 2 && phonemes[startW] !== 2;
            const skippedSpan = targetStart - startW;
            const maxHesitation = Math.min(2, Math.max(0, skippedSpan - 1));
            const gapCandidates: number[] = [];
            const pushGap = (g: number) => {
                if (g >= 0 && !gapCandidates.includes(g)) gapCandidates.push(g);
            };
            pushGap(baseGap);
            if (bestShift === 0) pushGap(startW - 1);
            if (hasExtraWasl) pushGap(baseGap + 1);
            for (let extra = 1; extra <= maxHesitation; extra++) {
                pushGap(baseGap + extra);
            }

            const anchor = phonemes.slice(targetStart, targetStart + anchorLen);
            // Ensure the anchor is clearly distinct from the expected unskipped text at `startW`
            const unskipped = phonemes.slice(startW, startW + anchorLen);
            const diffs = anchor.filter((id, k) => id !== unskipped[k]).length;
            if (diffs < Math.min(2, anchorLen)) continue;
            if (heard.length < 4 && (diffs < 2 || skippedWordCons.length < 3)) continue;

            for (const gapAt of gapCandidates) {
                if (gapAt < 0 || gapAt + anchorLen > heard.length) continue;
                const isHesitation = gapAt > baseGap && !(hasExtraWasl && gapAt === baseGap + 1);
                if (heard.length < 4 && isHesitation) continue;
                if (!isHesitation && gapAt > mismatch + 1 && bestShift === 0 && !hasExtraWasl) {
                    const leftOk = gapAt === startW && startW >= 3 && mismatch < startW - 2
                        && anchorMatchesAt(phonemes.slice(startW - 3, startW), gapAt - 3)
                        && remainingExpected >= 4
                        && anchorMatchesAt(phonemes.slice(targetStart, targetStart + 4), gapAt);
                    if (!leftOk) continue;
                }

                if (isHesitation) {
                    if (alreadySpoken(skippedWordCons, gapAt)) continue;
                    const betweenSounds = heard.slice(baseGap, gapAt);
                    const betweenIds = betweenSounds.map(s => s.id);
                    const matchedSkipped = lcsLength(betweenIds, skippedWordCons);
                    const gapMs = gapAt > 0 ? heard[gapAt].firstMs - heard[gapAt - 1].lastMs : 0;
                    const spokenSpanMs = (betweenSounds.at(-1)?.lastMs ?? 0) - (betweenSounds[0]?.firstMs ?? 0);
                    // Mispronunciation guard: if the user actually spoke consonants occupying this word's slot
                    // (even with 1-2 mispronounced letters!), NEVER convert a pronunciation mistake into "Mot oublié"!
                    if (betweenIds.length >= Math.max(2, skippedWordCons.length - 1)) continue;
                    if (spokenSpanMs >= 240 && betweenIds.length >= 1) continue;
                    if (matchedSkipped >= Math.ceil(skippedWordCons.length * 0.5)) continue;
                    if (skippedWordCons.length === 2 && matchedSkipped >= 1 && gapMs < 380) continue;
                    // For a short 2-consonant anchor at verse end, require a real hesitation gap (>= 260ms)
                    if (anchorLen < 3 && gapMs < 260) continue;
                }

                if (anchorMatchesAt(anchor, gapAt, heard.length < 4)) {
                    const rank = isHesitation ? 3 : (bestShift !== 0 ? 2 : (targetW > w + 1 ? 1 : 0));
                    if (rank === 0) return { word: w, incomplete: false };
                    if (!bestPass1 || rank < bestPass1.rank) {
                        bestPass1 = { rank, word: w, incomplete: isHesitation };
                    }
                }
            }
        }
    }
    if (bestPass1) return { word: bestPass1.word, incomplete: bestPass1.incomplete };
    if (heard.length < 4) return undefined;

    // Pass 2: Pause / hesitation-recovery skip detection.
    // Catches skipping a word after taking a long pause (>= 350ms), re-reading the preceding word,
    // stuttering 2-6 consonants, or having an earlier prefix shift (e.g. Basmala / extra consonants).
    for (let w = 1; w < wordCount; w++) {
        const startW = wordStart[w];
        if (startW < 0 || isAmbiguousDuplicate(w)) continue;
        const skippedWordCons = wordCons(w);
        if (!skippedWordCons.length) continue;
        const prevCons = w > 1 ? wordCons(w - 1) : [];

        for (let targetW = w + 1; targetW <= wordCount; targetW++) {
            const targetStart = wordStart[targetW];
            if (targetStart < 0) continue;
            const remainingExpected = phonemes.length - targetStart;
            const anchorLen = Math.min(remainingExpected, targetW === wordCount && remainingExpected >= 2 ? remainingExpected : 3);
            if (anchorLen < 2) continue;

            const anchor = phonemes.slice(targetStart, targetStart + anchorLen);
            const unskipped = phonemes.slice(startW, startW + anchorLen);
            if (anchor.filter((id, k) => id !== unskipped[k]).length < Math.min(2, anchorLen)) continue;
            if (skippedWordCons.length >= 2 && lcsLength(anchor, skippedWordCons) >= anchorLen) continue;

            for (let pos = 0; pos + anchorLen <= heard.length; pos++) {
                if (!anchorMatchesAt(anchor, pos)) continue;

                // Locate the latest tight occurrence of word `w - 1` before `pos`
                let prevEnd = 0;
                if (w > 1) {
                    if (!prevCons.length) continue;
                    let foundPrev = -1;
                    const lastPrevId = prevCons[prevCons.length - 1];
                    const minPrev = prevCons.length <= 2 ? prevCons.length : prevCons.length - 1;
                    for (let p = pos - 1; p >= 0; p--) {
                        if (heard[p].id !== lastPrevId) continue;
                        const exactStart = p - prevCons.length + 1;
                        if (exactStart >= 0 && heard[exactStart].id === prevCons[0]) {
                            const win = heard.slice(exactStart, p + 1).map(s => s.id);
                            if (lcsLength(win, prevCons) >= minPrev) {
                                foundPrev = p + 1;
                                break;
                            }
                        }
                        if (prevCons.length >= 2 && prevCons[0] === 2) {
                            const noWaslStart = p - prevCons.length + 2;
                            if (noWaslStart >= 0 && heard[noWaslStart].id === prevCons[1]) {
                                const win = heard.slice(noWaslStart, p + 1).map(s => s.id);
                                if (lcsLength(win, prevCons.slice(1)) >= prevCons.length - 1) {
                                    foundPrev = p + 1;
                                    break;
                                }
                            }
                        }
                    }
                    if (foundPrev < 0) continue;
                    prevEnd = foundPrev;
                } else if (pos === 0) {
                    continue;
                }

                // Measure the longest pause between the end of `w - 1` and the start of `targetW`
                let maxPauseInGap = 0;
                const pauseFrom = Math.max(1, prevEnd);
                for (let k = pauseFrom; k <= pos; k++) {
                    const dt = heard[k].firstMs - heard[k - 1].lastMs;
                    if (dt > maxPauseInGap) maxPauseInGap = dt;
                }
                const between = heard.slice(prevEnd, pos);
                // Pass 2 specifically handles pause/hesitation-then-skip (fluent skips are caught by Pass 1)
                if (maxPauseInGap < 350) continue;

                const matchedSkipped = lcsLength(between.map(s => s.id), skippedWordCons);
                // Mispronunciation guard: if the learner actually pronounced a word of comparable length in this slot
                // (even with wrong letters after taking a breath), NEVER turn a pronunciation mistake into "Mot oublié"!
                if (skippedWordCons.length >= 2 && between.length >= skippedWordCons.length - 1 && matchedSkipped >= 1) {
                    continue;
                }
                if (skippedWordCons.length >= 3 && between.length >= skippedWordCons.length) {
                    continue;
                }
                let isOmitted = false;
                if (skippedWordCons.length === 1) {
                    isOmitted = matchedSkipped === 0 && maxPauseInGap >= 350;
                } else if (skippedWordCons.length === 2) {
                    isOmitted = matchedSkipped === 0
                        || (matchedSkipped === 1 && skippedWordCons[0] !== 2 && maxPauseInGap >= 350 && between.length <= 2 && between[0]?.id === skippedWordCons[0]);
                } else if (skippedWordCons.length === 3) {
                    isOmitted = matchedSkipped <= 1;
                } else if (skippedWordCons.length === 4) {
                    isOmitted = matchedSkipped <= 1 || (matchedSkipped === 2 && maxPauseInGap >= 350);
                } else {
                    isOmitted = matchedSkipped <= 2;
                }
                if (!isOmitted) continue;

                return { word: w, incomplete: between.length > 0 };
            }
        }
    }

    // Pass 3: Drift-tolerant local-anchor omission detection for real human microphones.
    // On long verses, an earlier minor glitch or dropped hamza can shift the global index
    // by ±2..±6. Requiring leftAnchor (last 2-3 consonants before w) to touch rightAnchor
    // (first 3-4 consonants of targetW > w) with ZERO consonants in between guarantees
    // zero false positives on mispronounced words while catching real skips at 0.72-0.88 conf.
    if (heard.length >= 5) {
        const localMatch = (seq: readonly number[], at: number, minSingle = 0.65, minAvg = 0.78) => {
            if (at < 0 || at + seq.length > heard.length || !seq.length) return false;
            let sum = 0;
            for (let k = 0; k < seq.length; k++) {
                const c = heard[at + k].confidence ?? 0;
                if (heard[at + k].id !== seq[k] || c < minSingle) return false;
                sum += c;
            }
            return sum / seq.length >= minAvg;
        };
        for (let w = 2; w < wordCount; w++) {
            const startW = wordStart[w];
            if (startW < 2 || isAmbiguousDuplicate(w)) continue;
            const skippedWordCons = wordCons(w);
            if (!skippedWordCons.length || startW + skippedWordCons.length <= mismatch) continue;
            const leftLen = Math.min(3, startW);
            const leftAnchor = phonemes.slice(startW - leftLen, startW);
            for (let targetW = w + 1; targetW <= Math.min(wordCount, w + 3); targetW++) {
                const targetStart = wordStart[targetW];
                if (targetStart < 0) continue;
                if (skippedWordCons.length === 1 && (phonemes[startW] === phonemes[startW - 1] || phonemes[startW] === phonemes[targetStart])) {
                    continue;
                }
                const rem = phonemes.length - targetStart;
                const rightLen = Math.min(rem, targetW > w + 1 ? 4 : 3);
                if (rightLen < 3 && !(targetW === wordCount && rem === 2 && leftLen === 3)) continue;
                const rightAnchor = phonemes.slice(targetStart, targetStart + rightLen);
                const unskipped = phonemes.slice(startW, startW + rightLen);
                if (rightAnchor.filter((id, k) => id !== unskipped[k]).length < Math.min(2, rightAnchor.length)) continue;
                const joined = [...leftAnchor, ...rightAnchor];
                let occursIntact = false;
                for (let idx = 0; idx + joined.length <= phonemes.length; idx++) {
                    if (joined.every((id, k) => phonemes[idx + k] === id)) { occursIntact = true; break; }
                }
                if (occursIntact) continue;
                const lo = Math.max(leftLen, startW - 6);
                const hi = Math.min(heard.length - rightLen, startW + 6);
                for (let join = lo; join <= hi; join++) {
                    if (!localMatch(leftAnchor, join - leftLen)) continue;
                    const rightMinSingle = rightLen < 3 ? 0.82 : 0.65;
                    const rightMinAvg = rightLen < 3 ? 0.86 : 0.78;
                    if (!localMatch(rightAnchor, join, rightMinSingle, rightMinAvg)) continue;
                    if (alreadySpoken(skippedWordCons, join)) continue;
                    if (skippedWordCons.length >= 2 && localMatch(skippedWordCons, join, 0.65, 0.75)) continue;
                    return { word: w, incomplete: false };
                }
            }
        }
    }

    // A clipped earlier consonant can hide a one-consonant particle.
    // Require two complete vocalized sounds and a unique four-consonant continuation.
    if (heard.length >= 6) {
        const vowels = reference.vowelsAfter;
        for (let w = 2; w < wordCount; w++) {
            const start = wordStart[w];
            if (start < 3 || wordStart[w+1] !== start+1 || start+4 >= phonemes.length
                || vowels[start] < 34 || vowels[start] > 36 || !vowels[start-2] || !vowels[start-1]
                || phonemes[start] === phonemes[start-1] || phonemes[start] === phonemes[start+1]) continue;
            const joined = [phonemes[start-2], vowels[start-2], phonemes[start-1], vowels[start-1], phonemes[start+1]];
            const anchor = [...phonemes.slice(start-2, start), ...phonemes.slice(start+1, start+5)];
            if (phonemes.some((_, i) => anchor.every((id, k) => phonemes[i+k] === id))) continue;
            for (let at = Math.max(0, start-4); at <= start+8 && at + anchor.length <= heard.length; at++) {
                // A noisy start can push the join right. Recover the opening
                // first, tolerating at most a clipped initial consonant.
                if (at > start && (start < 5 || ![0, 1].some(clipped => {
                    const begin = at - (start - 2) + clipped;
                    return heard[begin].firstMs - heard[0].firstMs <= 2000 &&
                        phonemes.slice(clipped, start - 2).every((id, n) =>
                            heard[begin+n].id === id && ok(heard[begin+n], .9));
                }))) continue;
                if (!anchor.every((id, k) => heard[at+k].id === id && ok(heard[at+k], .9))) continue;
                const i = stable.indexOf(heard[at]);
                if (i >= 0 && joined.every((id, k) => stable[i+k]?.id === id && ok(stable[i+k], .9))
                    && stable[i+4].firstMs - stable[i+3].lastMs <= 220) return { word: w, incomplete: false };
            }
        }
    }

    return undefined;
}

export function pronunciationSites(units: number[], bar: number) {
    const sites: Site[]=[];
    let word=1;
    for (const id of units) {
        if (id===bar) word++;
        else sites.push({id,word,unit:sites.length});
    }
    return sites;
}

export function remainingPronunciation(units: number[], bar: number, fromWord: number) {
    let first=0, word=1;
    while (first<units.length&&word<fromWord) {
        if (units[first]===bar) word++;
        first++;
    }
    return word===fromWord?units.slice(first):[];
}

export function slicePronunciationHead(head: QuranLabHead, startMs: number, endMs: number) {
    const first = Math.max(0, Math.floor(startMs / 40) - 4);
    const last = Math.min(head.frames, Math.ceil(endMs / 40) + 4);
    if (last <= first || last - first > 1500 || head.classes !== 38 || head.values.length !== head.frames * head.classes) {
        return undefined;
    }
    const values = head.values instanceof Float32Array ? head.values.subarray(first * head.classes, last * head.classes)
        : Float32Array.from(Array.prototype.slice.call(head.values, first * head.classes, last * head.classes));
    return { frames: last - first, classes: head.classes, values };
}

export function createPronunciationFrameWindow() {
    type Packet = { first: number; final: QuranLabHead; early: QuranLabHead };
    const packets = new Map<number, Packet>();
    let tail = 0;
    function update(chunk: PronunciationChunk) {
        const { final, early, firstFrame } = chunk;
        if (!final || !early || final.classes !== 38 || early.classes !== 38 || final.frames !== early.frames
            || final.values.length !== final.frames * 38 || early.values.length !== early.frames * 38) return;
        packets.set(firstFrame, { first:firstFrame, final, early });
        tail = Math.max(tail, firstFrame + final.frames);
        for (const [first, packet] of packets) {
            if (first + packet.final.frames < tail - 1500) packets.delete(first);
        }
    }
    function range(fromMs: number, toMs: number, padding = 4) {
        const first = Math.max(0, Math.floor(fromMs / 40) - padding);
        const last = Math.min(tail, Math.ceil(toMs / 40) + padding);
        const frames = last - first;
        if (frames <= 0 || frames > 1500 || tail < Math.ceil(toMs / 40)) return;
        const final = new Float32Array(frames * 38), early = new Float32Array(frames * 38);
        const covered = new Uint8Array(frames);
        for (const packet of packets.values()) {
            const from = Math.max(first, packet.first);
            const to = Math.min(last, packet.first + packet.final.frames);
            for (let frame = from; frame < to; frame++) {
                const source = (frame - packet.first) * 38, target = (frame - first) * 38;
                covered[frame - first] = 1;
                for (let symbol = 0; symbol < 38; symbol++) {
                    final[target + symbol] = packet.final.values[source + symbol];
                    early[target + symbol] = packet.early.values[source + symbol];
                }
            }
        }
        if (covered.includes(0)) return;
        return {
            log_probs: { frames, classes: 38, values: final },
            inter1_log_probs: { frames, classes: 38, values: early },
        };
    }
    return { update, range };
}

export function createPronunciationAcoustics() {
    const history: Array<Float32Array | undefined> = [];
    const width = 38, frameMs = 40;
    function update(chunk: PronunciationChunk) {
        const head = chunk.early;
        if (head?.classes !== width || head.values.length !== head.frames * width) return;
        history.length = chunk.firstFrame;
        for (let frame = 0; frame < head.frames; frame++) {
            const values = new Float32Array(width);
            for (let id = 0; id < width; id++) values[id] = head.values[frame * width + id];
            history.push(values);
        }
    }
    function supports(expected: number, heard: HeardSound) {
        if (heard.confidence===null||heard.confidence<.88) return false;
        const start=Math.max(0,Math.round(heard.firstMs/frameMs)-4);
        const stop=Math.min(history.length-1,Math.round(heard.lastMs/frameMs)+1);
        let strong=false, votes=0;
        for(let f=start;f<=stop;f++){
            const frame=history[f];
            if (!frame) continue;
            const actual=frame[heard.id];
            const margin=actual-frame[expected];
            if(actual>=-4.3&&margin>=1.8)votes++;
            if(actual>=-.9&&margin>=2.4&&!frame.some((value,token)=>token>=2&&value>actual))strong=true;
        }
        // The intermediate head can peak several frames before the final head.
        return strong&&votes>=2;
    }
    function conflicts(sound: HeardSound, previous: number) {
        const onset=Math.max(0,Math.round(sound.firstMs/frameMs)-2);
        const offset=Math.min(history.length-1,Math.round(sound.lastMs/frameMs)+1);
        let contrary=0, agreeing=0;
        for (let at=onset; at<=offset; at++) {
            const frame=history[at];
            if (!frame) continue;
            const expected=frame[sound.id], old=frame[previous];
            if (old>=-.9&&old-expected>=2.4) contrary++;
            if (expected>=-3&&expected>=old) agreeing++;
        }
        return contrary>=2&&agreeing===0;
    }
    function omitsShortVowel(expected: number, before: HeardSound, after: HeardSound) {
        if (after.firstMs-before.lastMs > 220) return false;
        // Find the two consonants in the intermediate head as well. If it
        // heard the vowel between them, the decoder alone cannot confirm a fault.
        function peak(sound: HeardSound) {
            const first=Math.max(0,Math.round(sound.firstMs/frameMs)-4);
            const last=Math.min(history.length-1,Math.round(sound.lastMs/frameMs)+1);
            let frame=-1, probability=-3;
            for(let f=first;f<=last;f++){
                const value=history[f]?.[sound.id]??-Infinity;
                if(value>probability){frame=f;probability=value;}
            }
            return frame;
        }
        const left=peak(before), right=peak(after);
        if(left<0||right<=left||right-left>8) return false;
        for(let f=left;f<=right;f++){
            const frame=history[f];
            if(!frame || frame[expected]>=-4)return false;
        }
        return true;
    }
    return { update, supports, conflicts, omitsShortVowel };
}

/** Recover the reference positions when pauses or insertions shift the decoded prefix. */
function alignPronunciationPrefix(sites: Site[], sounds: HeardSound[]) {
    const band = 12, width = 2 * band + 1, unreachable = 10000;
    if (sounds.length > sites.length + band) return;
    const trace = new Uint8Array((sounds.length + 1) * width);
    let previous = new Uint16Array(width).fill(unreachable);
    let row = new Uint16Array(width);
    for (let col = band; col < width; col++) previous[col] = col - band;
    for (let i = 1; i <= sounds.length; i++) {
        row.fill(unreachable);
        for (let j = Math.max(0, i - band); j <= Math.min(sites.length, i + band); j++) {
            const col = j - i + band;
            const diagonal = j ? previous[col] + Number(sites[j - 1].id !== sounds[i - 1].id) : unreachable;
            const added = col + 1 < width ? previous[col + 1] + 1 : unreachable;
            const omitted = j && col > 0 ? row[col - 1] + 1 : unreachable;
            const best = Math.min(diagonal, added, omitted);
            row[col] = best;
            trace[i * width + col] = best === diagonal ? 1 : best === added ? 2 : 3;
        }
        [previous, row] = [row, previous];
    }
    let end = -1, cost = unreachable;
    for (let col = 0; col < width; col++) {
        if (previous[col] < cost) {
            end = sounds.length + col - band;
            cost = previous[col];
        }
    }
    if (end < 1 || cost > Math.floor(sounds.length * .3)) return;
    const matched = new Int32Array(sounds.length).fill(-1);
    for (let i = sounds.length, j = end; i > 0;) {
        const step = trace[i * width + j - i + band];
        if (step === 1) { matched[--i] = --j; }
        else if (step === 2) i--;
        else if (step === 3) j--;
        else return;
    }
    return matched;
}

/** Locate internal vowels inside a short word window with securely matched consonants. */
export function liveVowelWindows(sites: Site[], stable: HeardSound[], alreadyChecked: ReadonlySet<number>) {
    const consonants = sites.flatMap((site,i) => letter(site.id) ? [{site,i}] : []);
    const heard = stable.flatMap((sound,i) => letter(sound.id) ? [{sound,i}] : []);
    if (heard.length < 3) return [];
    const reference = alignPronunciationPrefix(consonants.map(anchor => anchor.site),heard.map(anchor => anchor.sound));
    if (!reference) return [];
    const exact = (i: number) => consonants[reference[i]]?.site.id === heard[i]?.sound.id
        && (heard[i]?.sound.confidence ?? 0) >= .84;
    const candidates = [];
    for (let i=1;i<heard.length;i++) {
        if (!exact(i-1) || !exact(i) || reference[i]!==reference[i-1]+1) continue;
        if (!(exact(i-2) && reference[i-2]===reference[i-1]-1)
            && !(exact(i+1) && reference[i+1]===reference[i]+1)) continue;
        const previous=consonants[reference[i-1]], next=consonants[reference[i]];
        const target=sites[previous.i+1];
        if (next.i!==previous.i+2 || !shortVowel(target.id) || target.word!==previous.site.word
            || target.word!==next.site.word || alreadyChecked.has(target.unit)) continue;
        const left=heard[i-1], right=heard[i];
        if (right.sound.firstMs-left.sound.lastMs>480) continue;
        const between=stable.slice(left.i+1,right.i);
        if (between.some(sound=>sound.id===target.id && (sound.confidence ?? 0) >= .8)
            || between.filter(sound=>shortVowel(sound.id)).length > 1) continue;
        const before=stable[left.i-1], after=stable[right.i+1];
        const start=Math.max(0,left.sound.firstMs-120,before ? (before.lastMs+left.sound.firstMs)/2-55 : 0);
        const end=Math.min(right.sound.lastMs+80,after ? (right.sound.lastMs+after.firstMs)/2+36 : Infinity);
        candidates.push({ target, start, end, anchorMs:left.sound.lastMs, units:sites.slice(previous.i,next.i+1).map(site=>site.id) });
    }
    return candidates;
}

/** Match phonetic errors when the stable decoding and an earlier acoustic head agree. */
export function createLivePronunciation(sites: Site[], omit?: number, acoustics = createPronunciationAcoustics()) {
    let previousSettled = 0;
    function sameClass(expected:number,heard:number) {
        return letter(expected)&&letter(heard)||shortVowel(expected)&&shortVowel(heard);
    }
    return (chunk: PronunciationChunk, minimumWord = 1, endOfVerse = false): QuranLabFinding | undefined => {
        const settled=chunk.sounds.slice(0,chunk.settled).filter(token=>voicedUnit(token.id));
        acoustics.update(chunk);
        const first=endOfVerse?0:Math.max(0,Math.min(previousSettled,settled.length)-5);
        previousSettled=settled.length;
        function signal(expected: Site, heard: HeardSound): QuranLabFinding | undefined {
            if (expected.word<minimumWord || expected.unit===omit || !acoustics.supports(expected.id,heard)) return;
            const isLetter=letter(expected.id);
            return { kind:isLetter?'letter':'haraka', check:isLetter?'cons_sub':'vowel_sub', unit:expected.unit,
                word:expected.word, expected:expected.id, heard:heard.id, experimental:false,
                fromMs: heard.firstMs, toMs: heard.lastMs };
        }
        // A clipped opening may destabilise the next onset. Compare the
        // contiguous anchors of competing edits before choosing a letter.
        const refCons = sites.filter(site => letter(site.id));
        const heardCons = settled.filter(sound => letter(sound.id));
        if (heardCons.length >= 6 && refCons[0]?.id !== heardCons[0].id) {
            const map = alignPronunciationPrefix(refCons, heardCons);
            if (map && map[0] === 1) {
                const flank = (i: number, step: number) => {
                    let n = 0;
                    while (n < 4) {
                        const k = i + step * (n + 1), j = map[i] + step * (n + 1);
                        if (!heardCons[k] || !refCons[j] || map[k] !== j || heardCons[k].id !== refCons[j].id ||
                            (heardCons[k].confidence ?? 0) < .9 ||
                            Math.abs(heardCons[k].firstMs - heardCons[k-step].firstMs) > 700) break;
                        n++;
                    }
                    return n;
                };
                const [a, b] = heardCons.map((_, i) => i).filter(i => {
                    const target = refCons[map[i]];
                    return target && target.id !== heardCons[i].id && target.word >= minimumWord &&
                        target.unit !== omit && (heardCons[i].confidence ?? 0) >= .9;
                });
                if (b !== undefined && refCons[map[a]].word === refCons[map[b]].word && map[a] > 0 &&
                    refCons[map[a]-1].word !== refCons[map[a]].word && map[b]-map[a] === b-a && b > a+1 &&
                    flank(b,-1) >= 1 && flank(b,1) >= 3 && flank(b,-1)+flank(b,1) > flank(a,-1)+flank(a,1)) {
                    const finding = signal(refCons[map[b]],heardCons[b]);
                    if (finding) return finding;
                }
            }
        }
        for(let i=first;i<settled.length;i++){
            for(let length=1;length<=3;length++){
                const next=i+length;
                const right = Math.min(Math.max(2, 3-i), settled.length-next);
                if (right < 0 || (right < Math.max(2, 3-i) && (!endOfVerse || i < 2))) break;
                if (right && settled[next].firstMs-settled[next-1].lastMs>650) break;
                const left = Math.min(i, right ? 2 : 4);
                const candidates: number[]=[];
                // At the start we know the selected word or the confirmed start of a new verse.
                const lower=i<2?i:Math.max(left,i-2), upper=Math.min(i<2?i:i+2,sites.length-length-right);
                for(let at=lower;at<=upper;at++){
                    if (right < 2 && at+length+right !== sites.length) continue;
                    const before = sites.slice(at-left,at).every((site, n) => site.id === settled[i-left+n].id);
                    const after = sites.slice(at+length,at+length+right).every((site,n) => site.id === settled[next+n].id);
                    if(!before||!after)continue;
                    let differs=true;
                    for(let n=0;n<length;n++){
                        const expected=sites[at+n].id,heard=settled[i+n].id;
                        if(expected===heard||!sameClass(expected,heard)){differs=false;break;}
                    }
                    if(differs)candidates.push(at);
                }
                if(candidates.length!==1)continue;
                const at=candidates[0];
                for(let n=0;n<length;n++){
                    const expected=sites[at+n],heard=settled[i+n];
                    if (!right && !letter(expected.id)) continue;
                    const finding=signal(expected,heard);
                    if (finding) return finding;
                }
            }
        }
        // A second nearby substitution can break the contiguous right context. The
        // selected word (or a validated repeat) provides a known start for this take.
        const index=settled.findIndex((sound,i)=>sites[i] && sites[i].id!==sound.id);
        if (index>=2 && sameClass(sites[index].id,settled[index].id)) {
            const anchors=settled.slice(index+1,index+5).filter((sound,i)=>sound.id===sites[index+i+1]?.id && (sound.confidence??0)>=.85);
            if (anchors.length>=2) {
                const finding=signal(sites[index],settled[index]);
                if (finding) return finding;
            }
        }
        if (index < 0 || settled.length < 6) return;
        const reference = alignPronunciationPrefix(sites, settled);
        if (reference) {
            const exact = (i: number) => sites[reference[i]]?.id === settled[i]?.id && (settled[i]?.confidence ?? 0) >= .85;
            for (let i = Math.max(2, first); i + 2 < settled.length; i++) {
                const at = reference[i];
                const site = sites[at], sound = settled[i];
                if (!site || site.id === sound.id || !sameClass(site.id, sound.id)) continue;
                if (!exact(i - 1) || !exact(i - 2) || reference[i - 1] !== at - 1 || !exact(i + 1) || !exact(i + 2)
                    || reference[i + 1] !== at + 1 || reference[i + 2] !== at + 2 || settled[i + 1].firstMs - sound.lastMs > 650) continue;
                const finding = signal(site, sound);
                if (finding) return finding;
            }
            for (let i = Math.max(2, first); i + 1 < settled.length; i++) {
                const at=reference[i]-1;
                const vowel=sites[at], before=sites[at-1], after=sites[at+1];
                if (!vowel || !shortVowel(vowel.id) || vowel.word<minimumWord || vowel.unit===omit) continue;
                if (before?.word!==vowel.word || after?.word!==vowel.word || !letter(before.id) || !letter(after.id)) continue;
                if (reference[i-2]!==at-2 || reference[i-1]!==at-1 || reference[i+1]!==at+2
                    || !exact(i-2) || !exact(i-1) || !exact(i) || !exact(i+1)) continue;
                if (acoustics.omitsShortVowel(vowel.id,settled[i-1],settled[i])) {
                    return { kind:'haraka', check:'vowel_del', unit:vowel.unit, word:vowel.word, expected:vowel.id, experimental:false };
                }
            }
        }
        // Catch whole-word / multi-consonant substitutions (e.g. reciting a wrong word mid-verse)
        // anchored by confirmed consonants before and after the substituted word (tolerant to ±2 prefix shift).
        if (refCons.length >= 4 && heardCons.length >= 4) {
            const wordsInRef = [...new Set(refCons.map(s => s.word))];
            for (const w of wordsInRef) {
                if (w < minimumWord) continue;
                const wStart = refCons.findIndex(s => s.word === w);
                const wEnd = refCons.findIndex(s => s.word > w);
                const wordCons = wEnd < 0 ? refCons.slice(wStart) : refCons.slice(wStart, wEnd);
                if (wStart < 2 || wordCons.length < 2) continue;

                // Locate left anchor (2 consonants right before word w) within prefix shift window
                const leftAnchor = refCons.slice(wStart - 2, wStart);
                let heardWordStart = -1;
                const leftMin = Math.max(0, wStart - 5);
                const leftMax = Math.min(heardCons.length - 2, wStart);
                let nearest = Infinity;
                for (let at = leftMin; at <= leftMax; at++) {
                    const distance = Math.abs(at - (wStart - leftAnchor.length));
                    if (distance < nearest && leftAnchor.every((site, k) =>
                        heardCons[at + k]?.id === site.id && (heardCons[at + k]?.confidence ?? 0) >= .76)) {
                        heardWordStart = at + leftAnchor.length;
                        nearest = distance;
                    }
                }
                if (heardWordStart < 0) continue;

                // Locate right anchor (first 2 consonants of next word) or endOfVerse for final word
                let heardWordEnd = -1;
                if (wEnd >= 0) {
                    const rightAnchor = refCons.slice(wEnd, Math.min(refCons.length, wEnd + 2));
                    if (rightAnchor.length < 2) continue;
                    const rightMin = heardWordStart + 1;
                    const rightMax = Math.min(heardCons.length - rightAnchor.length, heardWordStart + wordCons.length + 5);
                    for (let at = rightMin; at <= rightMax; at++) {
                        if (rightAnchor.every((site, k) => heardCons[at + k]?.id === site.id && (heardCons[at + k]?.confidence ?? 0) >= .78)) {
                            heardWordEnd = at;
                            break;
                        }
                    }
                } else if (endOfVerse && heardCons.length - heardWordStart >= Math.min(2, wordCons.length)) {
                    heardWordEnd = heardCons.length;
                }
                if (heardWordEnd <= heardWordStart) continue;

                const heardSlice = heardCons.slice(heardWordStart, heardWordEnd);
                // If every expected consonant of word w already appears in order inside heardSlice
                // (e.g. an extra hamzat-al-wasl or geminated consonant), this is NOT a word substitution.
                let matchedInOrder = 0;
                for (const h of heardSlice) {
                    if (matchedInOrder < wordCons.length && h.id === wordCons[matchedInOrder].id) {
                        matchedInOrder++;
                    }
                }
                if (matchedInOrder === wordCons.length) continue;
                if (heardSlice.length < wordCons.length && heardSlice.every((sound, i) =>
                    sound.id === wordCons[wordCons.length - heardSlice.length + i].id)) continue;

                // Compare wordCons against heardSlice: find acoustically confirmed or multi-consonant word substitution
                const limit = Math.min(wordCons.length, heardSlice.length);
                let confirmedDiff: { target: Site; heard: HeardSound } | undefined;
                let highConfFirstDiff: { target: Site; heard: HeardSound } | undefined;
                let diffCount = 0;
                let highConfDiffCount = 0;
                for (let k = 0; k < limit; k++) {
                    if (heardSlice[k].id !== wordCons[k].id) {
                        diffCount++;
                        if (wordCons[k].unit !== omit) {
                            if ((heardSlice[k].confidence ?? 0) >= .85) {
                                highConfDiffCount++;
                                highConfFirstDiff ??= { target: wordCons[k], heard: heardSlice[k] };
                            }
                            if (!confirmedDiff && acoustics.supports(wordCons[k].id, heardSlice[k])) {
                                confirmedDiff = { target: wordCons[k], heard: heardSlice[k] };
                            }
                        }
                    }
                }
                const picked = confirmedDiff ?? (highConfDiffCount >= 2 ? highConfFirstDiff : undefined);
                if (picked && (wEnd >= 0 || diffCount >= 2 || wordCons.length <= 2)) {
                    return {
                        kind: 'letter',
                        check: 'cons_sub',
                        unit: picked.target.unit,
                        word: picked.target.word,
                        expected: picked.target.id,
                        heard: picked.heard.id,
                        fromMs: picked.heard.firstMs, toMs: picked.heard.lastMs,
                        experimental: false,
                    };
                }
            }
        }
    };
}

