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

/** Discard a short, detached sound only after the actual opening has settled. */
export function pronunciationOnset(reference: ReturnType<typeof pronunciationReference>, sounds: readonly HeardSound[], settled: number) {
    const opening = reference.phonemes.slice(0,6);
    if (reference.vowelsOnly || opening.length<4 || !settled) return 0;
    for (let i=1;i<Math.min(settled,11);i++) {
        const before = sounds[i-1];
        const after = sounds[i];
        const duration = before.lastMs-sounds[0].firstMs;
        const pause = after.firstMs-before.lastMs;
        if (duration>1200) break;
        if (pause<220 || after.id!==opening[0]) continue;
        const prefix = sounds.slice(0,i).filter(sound=>letter(sound.id));
        // A brief, detached syllable may share the verse's first consonant.
        // Keep it when it already identifies a word or a longer opening.
        if (prefix[0]?.id===opening[0] && (reference.positions[1]!==1 || prefix[1]?.id===opening[1])) return 0;
        const anchors = sounds.slice(i,Math.min(i+18,settled)).filter(sound=>letter(sound.id));
        const matches = (id: number, n: number) => anchors[n]?.id===id && (anchors[n].confidence??0)>=.9;
        if (duration>720 || pause<(duration>420 || i>6 ? 500 : 320)) {
            // A shorter gap needs a fully recognized opening and no trace of
            // its first consonant in the detached sounds.
            if (opening.length===6 && prefix.every(sound=>sound.id!==opening[0]) && opening.every(matches)) return i;
            continue;
        }
        if (opening.slice(0,4).every(matches)) return i;
        // A longer, unbroken run also locates the start with an uncertain
        // earlier letter. Leave that letter in the take for correction.
        if (opening.length===6 && opening.slice(3).every((id,n)=>matches(id,n+3))
            && matches(opening[0],0) && (matches(opening[1],1) || matches(opening[2],2))) return i;
    }
    return 0;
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

/**
 * Strict omission detector for Maître Coranique mode:
 * catches skipped 1-consonant words (e.g. فِي / مَا / مِنْ) and multi-word skips (2+ words in a row),
 * as well as omissions when an earlier consonant had slightly lower confidence (< 0.90).
 */
export function strictMultiWordOmission(
    reference: ReturnType<typeof pronunciationReference>,
    stable: readonly HeardSound[],
): { word: number; incomplete: boolean } | undefined {
    if (reference.vowelsOnly || reference.wordCount < 2) return undefined;
    const { phonemes, positions, wordCount } = reference;
    const heard = stable.filter(sound => letter(sound.id));
    if (heard.length < 4) return undefined;

    const ok = (sound?: HeardSound, min = .82) => (sound?.confidence ?? 0) >= min;

    // Word start indices in `phonemes` (1-based word -> phoneme index)
    const wordStart: number[] = [];
    for (let w = 1; w <= wordCount; w++) {
        wordStart[w] = positions.indexOf(w);
    }

    // Find earliest consonant mismatch
    const mismatch = heard.findIndex((sound, idx) => sound.id !== phonemes[idx]);
    if (mismatch < 0 || mismatch >= phonemes.length) return undefined;

    // Check skipping word `w` (1 or more consecutive words up to `targetW - 1`)
    for (let w = 1; w < wordCount; w++) {
        const startW = wordStart[w];
        if (startW < 0) continue;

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

        // Try landing at any later word `targetW` (w+1 for 1-consonant / relaxed skip, w+2.. for multi-word skip)
        for (let targetW = w + 1; targetW <= wordCount; targetW++) {
            const targetStart = wordStart[targetW];
            if (targetStart < 0) continue;
            const remainingExpected = phonemes.length - targetStart;
            const anchorLen = Math.min(remainingExpected, targetW === wordCount && remainingExpected >= 2 ? remainingExpected : 3);
            if (anchorLen < 2) continue;

            // Anchor gap strictly right after the matched prefix (startW + bestShift),
            // plus +1 when the next word starts with an articulated hamzat-al-wasl (id === 2) not in the elided reference.
            const baseGap = startW + bestShift;
            const hasExtraWasl = heard[baseGap]?.id === 2 && phonemes[startW] !== 2;
            const gapCandidates = bestShift === 0
                ? (hasExtraWasl ? [startW, startW + 1, startW - 1] : [startW, startW - 1])
                : (hasExtraWasl ? [baseGap, baseGap + 1] : [baseGap]);
            for (const gapAt of gapCandidates) {
                if (gapAt < 0 || gapAt + anchorLen > heard.length) continue;
                if (gapAt > mismatch + 1 && bestShift === 0 && !hasExtraWasl) continue;

                const anchor = phonemes.slice(targetStart, targetStart + anchorLen);
                // Ensure the anchor is clearly distinct from the expected unskipped text at `startW`
                const unskipped = phonemes.slice(startW, startW + anchorLen);
                const diffs = anchor.filter((id, k) => id !== unskipped[k]).length;
                if (diffs < Math.min(2, anchorLen)) continue;

                const matchedAnchor = anchor.every((id, k) => heard[gapAt + k]?.id === id && ok(heard[gapAt + k], .82));
                if (matchedAnchor) {
                    return { word: w, incomplete: false };
                }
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
        candidates.push({ target, start, end, units:sites.slice(previous.i,next.i+1).map(site=>site.id) });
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
                word:expected.word, expected:expected.id, heard:heard.id, experimental:false };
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
        const refCons = sites.filter(site => letter(site.id));
        const heardCons = settled.filter(sound => letter(sound.id));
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
                for (let at = leftMin; at <= leftMax; at++) {
                    if (leftAnchor.every((site, k) => heardCons[at + k]?.id === site.id && (heardCons[at + k]?.confidence ?? 0) >= .76)) {
                        heardWordStart = at + 2;
                        break;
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
                        experimental: false,
                    };
                }
            }
        }
    };
}

