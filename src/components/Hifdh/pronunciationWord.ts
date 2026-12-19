import type { QuranLabFinding } from '../../lib/quranLabFeedback';
import { isBriefVowel, type pronunciationSites, type HeardSound, type PronunciationSite } from './pronunciationLive';

type WordForm = { units: number[]; focus: number; needsPause?: boolean; needsContinuation?: boolean; prefix?: number };
type WordPractice = { forms: WordForm[]; next: number[][]; qalqalah?: boolean; otherWords?: number[][] };
type WordResult = { status: 'matched'; first: number; consumed: number; focus?: HeardSound } | { status: 'waiting' | 'repeat' | 'unclear' };

const shortVowel = (unit: number) => unit >= 31 && unit <= 33;
const consonant = (unit: number) => unit >= 2 && unit <= 29;

function sameSound(expected: number, heard: number | undefined, inPrecedingWord: boolean) {
    if (expected===heard) return true;
    return inPrecedingWord && heard!==undefined
        && (shortVowel(expected) && heard===expected+3 || shortVowel(heard) && expected===heard+3);
}

function phoneDistance(expected: readonly number[], heard: readonly number[]) {
    let costs = Uint8Array.from({ length: expected.length + 1 }, (_, index) => index);
    for (const [index, unit] of heard.entries()) {
        const row = new Uint8Array(costs.length);
        row[0] = index + 1;
        for (let n = 1; n <= expected.length; n++) {
            row[n] = Math.min(row[n - 1] + 1, costs[n] + 1, costs[n - 1] + Number(unit !== expected[n - 1]));
        }
        costs = row;
    }
    return costs[expected.length];
}

// A single, well located change in an isolated repeat can justify a new cue.
// Avoid inferring a vowel change from noise, joined words or a final pause.
export function changedVowelOnRepeat(sites: PronunciationSite[], sounds: HeardSound[], previous: QuranLabFinding | { kind: 'word' },
    corroborates?: (expected: number, heard: HeardSound) => boolean): QuranLabFinding | undefined {
    const spoken = sounds.filter(sound => sound.id >= 2 && sound.id <= 37);
    const [onset, vowel] = spoken;
    if (sites.length >= 3 && onset && vowel && corroborates &&
        ((previous.kind === 'letter' && previous.unit === sites[0].unit) ||
         (previous.kind === 'haraka' && previous.unit === sites[1].unit)) &&
        consonant(sites[0].id) && onset.id === sites[0].id && (onset.confidence ?? 0) >= .9 &&
        shortVowel(sites[1].id) && shortVowel(vowel.id) && vowel.id !== sites[1].id &&
        vowel.firstMs - onset.lastMs <= 200 && corroborates(sites[1].id, vowel)) {
        return { kind:'haraka', check:'vowel_sub', unit:sites[1].unit, word:sites[1].word,
            experimental:false, expected:sites[1].id, heard:vowel.id, fromMs:vowel.firstMs, toMs:vowel.lastMs };
    }
    const ending = sites.slice(spoken.length).map(site => site.id);
    const validStop = ending.length === 1 && shortVowel(ending[0])
        || ending.length === 2 && [32,33].includes(ending[0]) && ending[1] === 30;
    if (spoken.length < 3 || spoken.length > sites.length || (ending.length && !validStop)) return;
    const different = spoken.flatMap((sound,i) => sound.id === sites[i].id ? [] : [i]);
    const i = different[0];
    if (different.length !== 1 || i === 0 || i + 1 >= spoken.length) return;
    const site = sites[i], observed = spoken[i];
    if (!shortVowel(site.id) || observed.id < 31 || observed.id > 36
        || (observed.confidence ?? 0) < .88 || (spoken[i-1].confidence ?? 0) < .72
        || (spoken[i+1].confidence ?? 0) < .72 || spoken.some(sound => (sound.confidence ?? 0) < .55)) return;
    if (previous.kind !== 'word' && previous.unit !== site.unit) {
        const old = sites.findIndex(candidate => candidate.unit === previous.unit);
        if (!['letter','haraka'].includes(previous.kind) || (spoken[old]?.confidence ?? 0) < .88) return;
    }
    const tooLong = observed.id === site.id + 3;
    if (tooLong && (isBriefVowel(site.id,observed,spoken[i+1]) || observed.lastMs - observed.firstMs < 140)) return;
    return { kind:tooLong ? 'madd' : 'haraka', check:tooLong ? 'short_to_long' : 'vowel_sub', unit:site.unit, word:site.word,
        experimental:false, expected:site.id, heard:observed.id, fromMs:observed.firstMs, toMs:observed.lastMs };
}

/** On a new isolated attempt, name a different consonant only if the
 * reference aligns uniquely, all other sounds match, and both heads agree. */
export function changedLetterOnRepeat(sites: PronunciationSite[], sounds: HeardSound[], previous: QuranLabFinding | { kind: 'word' },
    corroborates: (expected: number, heard: HeardSound) => boolean): QuranLabFinding | undefined {
    if (!['word','letter','haraka'].includes(previous.kind)) return;
    const spoken = sounds.filter(sound => sound.id >= 2 && sound.id <= 37);
    if (spoken.length < 3 || spoken.length !== sites.length || spoken.some(s => (s.confidence ?? 0) < .8)) return;
    const differing = sites.filter((site,i) => spoken[i].id !== site.id);
    if (differing.length !== 1) return;
    const target = differing[0], heard = spoken[sites.indexOf(target)];
    if (!consonant(target.id) || !consonant(heard.id) || !corroborates(target.id, heard)) return;
    // Never infer the substitution of another letter from a retry where the
    // original fault was not itself distinctly audible.
    if (previous.kind !== 'word' && previous.unit !== target.unit) {
        const old = sites.findIndex(s => s.unit === previous.unit);
        if ((spoken[old]?.confidence ?? 0) < .90) return;
    }
    return { kind:'letter', check:'cons_sub', experimental:false, unit:target.unit, word:target.word,
        expected:target.id, heard:heard.id, fromMs:heard.firstMs, toMs:heard.lastMs };
}

export function startsWithJoinedArticle(units: readonly number[], text: string) {
    return units.length > 0 && units[0] !== 2 && text.startsWith('ٱل');
}

export function wordPractice(sites: ReturnType<typeof pronunciationSites>, finding: QuranLabFinding | { kind: 'word'; word: number }, text: string, nextText = '',
    followingVerse: ReturnType<typeof pronunciationSites> = [], precedingSpelling?: (word: number) => string): WordPractice | null {
    const word = sites.filter(site => site.word === finding.word);
    if (!word.length) return null;
    const focus = finding.kind === 'word' ? -1 : word.findIndex(site => site.unit === finding.unit
        && (site.id === finding.expected || (finding.expected === undefined && ['madd','qalqalah','gemination','ghunnah','tafkhim','tarqiq','vowel_ins'].includes(finding.check))));
    if (finding.kind !== 'word' && focus < 0) return null;
    const units = word.map(site => site.id);
    const forms: WordForm[] = [{ units, focus }];
    if (finding.kind==='madd' && finding.check==='madd' && units[focus]>=34 && units[focus]<=36) {
        forms.push({ units: units.map((id,i)=>i===focus?id-3:id), focus });
    }

    // The isolated recording pronounces the article's hamzat al-wasl.
    if (startsWithJoinedArticle(units, text)) {
        for (const form of [...forms]) {
            forms.push({ units: [2, 31, ...form.units], focus: focus < 0 ? focus : focus + 2 });
            // Some fresh microphone takes retain the vowel of waṣl but lose its onset.
            forms.push({ units: [31, ...form.units], focus: focus < 0 ? focus : focus + 1 });
        }
    } else if (text.startsWith('ٱل') && units[0]===2 && shortVowel(units[1]) && focus!==0) {
        forms.push({ units:units.slice(1), focus:focus<0 ? focus : focus-1 });
    }
    // Allow a stop on the last consonant, unless the final vowel is the sound being practised.
    for (const form of [...forms]) {
        // In connected speech the streaming decoder can absorb the final
        // nasal token into the join. Keep the whole word and verify the next onset.
        if (form.focus < 0 && form.units.at(-1)===30 && shortVowel(form.units.at(-2) ?? 0)) {
            forms.push({ ...form, units:form.units.slice(0,-1), needsContinuation:true });
            // In isolation (waqf), a nūn sākinah word (e.g. عَن، مِن، أَن) is pronounced with clear ن (26) instead of ikhfāʾ/ghunnah (30).
            if (/ن[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]*$/u.test(text)) {
                forms.push({ ...form, units:[...form.units.slice(0,-1), 26], needsPause:true });
            }
        }
        if (form.focus < form.units.length - 1 && shortVowel(form.units[form.units.length - 1])) {
            forms.push({ ...form, units: form.units.slice(0, -1), needsPause: true });
            // Written tanwīn on a final alif can be read with madd ʿiwaḍ at a stop.
            if (form.units.at(-1)===31 && /(?:[\u064b\u08f0][\u0610-\u06ed]*[اى]|[اى][\u0610-\u06ed]*[\u064b\u08f0])[\u0610-\u06ed]*$/u.test(text)) {
                forms.push({ ...form, units:[...form.units.slice(0,-1),34], needsPause:true });
            }
        }
    }
    if (precedingSpelling) {
        const isolated = [...forms];
        const starts = new Set([finding.word-1,finding.word-2,1].filter(from=>from>=1 && from<finding.word));
        for (const from of starts) {
            const prefix = sites.filter(site=>site.word>=from && site.word<finding.word).map(site=>site.id);
            if (!prefix.length) continue;
            // The decoder can lose the opening hamza after the mic resumes.
            // Keep the entire word being checked, including any hamza it requires.
            const variants: {units:number[]; needsContinuation?:boolean}[] = [{units:prefix}];
            if (startsWithJoinedArticle(prefix,precedingSpelling(from))) {
                variants.push({units:[2,31,...prefix]}, {units:[31,...prefix]});
            } else if (prefix[0]===2 && shortVowel(prefix[1]) && prefix.length>=4) {
                variants.push({units:prefix.slice(1)});
            } else if (finding.kind!=='word' && from===finding.word-1 && consonant(prefix[0])
                && shortVowel(prefix[1]) && prefix.slice(2).some(consonant)) {
                // A restart in context can clip the start of the preceding word.
                variants.push({units:prefix.slice(1)});
                if (consonant(prefix.at(-1)!) && prefix.at(-1)!==units[0] && units.filter(consonant).length>=3) {
                    variants.push({units:prefix.slice(-1),needsContinuation:true});
                }
            }
            for (const {units:lead,needsContinuation} of variants) {
                for (const form of isolated) {
                    forms.push({ ...form, units:[...lead,...form.units], prefix:lead.length,
                        focus:form.focus < 0 ? -1 : lead.length+form.focus,
                        needsContinuation:needsContinuation || form.needsContinuation });
                }
            }
        }
    }
    const followingWord = sites.filter(site => site.word === finding.word + 1);
    const next = (followingWord.length ? followingWord : followingVerse).slice(0, 2).map(site => site.id);
    const starts = startsWithJoinedArticle(next, nextText) ? [next, [2, 31, ...next]] : [next];
    if (finding.kind !== 'word') return { forms, next: starts, ...(finding.kind==='qalqalah' && {qalqalah:true}) };
    const otherWords: number[][] = [];
    for (const verse of [sites, followingVerse]) {
        let last = 0;
        for (const site of verse) {
            if (verse === sites && site.word === finding.word) continue;
            if (site.word !== last) { last = site.word; otherWords.push([]); }
            otherWords.at(-1)!.push(site.id);
        }
    }
    return { forms, next: starts, otherWords };
}

export function matchRepeatedWord(practice: WordPractice, sounds: readonly HeardSound[], bar: number, final = false,
    wordConfirmed = false): WordResult {
    const decoded = sounds.flatMap((sound, index) => sound.id !== bar && sound.id !== 0 ? [{ sound, index }] : []);
    // A disconnected utterance before an isolated omission retry is
    // harmless only if the entire canonical word follows a genuine pause.
    const word = practice.forms[0];
    if (final && word && word.focus < 0 && word.units.length >= 2 && consonant(word.units[0]) && decoded.length > word.units.length) {
        const at = decoded.length - word.units.length;
        if (decoded[at].sound.firstMs - decoded[at - 1].sound.lastMs >= 420
            && word.units.every((id, i) => decoded[at+i].sound.id === id && (decoded[at+i].sound.confidence ?? 0) >= 0.94)) {
            return { status: 'matched', first: decoded[at].index, consumed: decoded[decoded.length-1].index + 1 };
        }
    }
    const [onset, start] = decoded;
    // The microphone can capture a detached glottal onset before the corrected word.
    // Ignore it only when the word starts after a pause on its expected consonant.
    const detachedHamza = onset?.sound.id === 2 && onset.sound.lastMs - onset.sound.firstMs <= 40
        && start && start.sound.id !== 2 && consonant(start.sound.id) && start.sound.firstMs - onset.sound.lastMs >= 160
        && practice.forms.some(({ units, prefix }) => !prefix && units[0] === start.sound.id);
    const openingSize = Math.min(3, decoded.length);
    const startsWithExpectedSound = practice.forms.some(({units})=>openingSize>0 && units.length>=openingSize
        && decoded.slice(0,openingSize).every(({sound},n)=>sameSound(units[n],sound.id,true)));
    const restartedWord = decoded.slice(1,7).findIndex(({ sound }, index) => {
        const previous = decoded[index].sound;
        const brief = previous.lastMs - onset.sound.firstMs <= (startsWithExpectedSound ? 220 : 420);
        return brief && sound.firstMs - previous.lastMs >= 300 && consonant(sound.id)
            && practice.forms.some(({units,prefix})=>units[0]===sound.id && units[0]!==onset.sound.id
                && (!prefix || !startsWithExpectedSound));
    });
    // A brief, disconnected sound can precede a fresh attempt in context.
    // The full corrected word must still match.
    const heard = decoded.slice(detachedHamza ? 1 : restartedWord + 1);
    const confident = (sound: HeardSound, minimum: number) => sound.confidence !== null && sound.confidence >= minimum;
    // Try exact match at offset 0 first, plus short sliding-window offsets on final takes when preceded by a real pause (>= 140ms).
    const maxOffset = final ? Math.min(3, Math.max(0, heard.length - 2)) : 0;
    for (let startOff = 0; startOff <= maxOffset; startOff++) {
        if (startOff > 0 && heard[startOff].sound.firstMs - heard[startOff - 1].sound.lastMs < 140) continue;
        const slice = startOff === 0 ? heard : heard.slice(startOff);
        for (const { units, focus, needsPause, needsContinuation, prefix = 0 } of practice.forms) {
            if (slice.length < units.length) continue;
            const tail = slice.slice(units.length);
            const following = tail.length > 0 && practice.next.some(nextP => nextP.length > 0
                && tail.slice(0, nextP.length).every(({ sound }, n) => sound.id === nextP[n]));
            if (needsContinuation && !practice.next.some(start => start.length >= 2 && tail.length >= start.length
                && start.every((unit, index) => tail[index].sound.id === unit && confident(tail[index].sound, .78)))) continue;
            const stopped = tail.length
                ? tail[0].sound.firstMs - slice[units.length - 1].sound.lastMs >= 140
                : final;
            if (!tail.length && !final || needsPause && !following && !stopped) continue;
            if (units.every((unit, n) => {
                const sound = slice[n].sound;
                const matches = sameSound(unit, sound.id, n < prefix)
                    || practice.qalqalah && n !== focus && isBriefVowel(unit, sound, slice[n + 1]?.sound);
                return matches && confident(sound, focus < 0 ? .45 : n === focus ? .70 : .38);
            })) {
                const first = slice[prefix].index;
                const consumed = slice[units.length - 1].index + 1;
                return focus < 0 ? { status: 'matched', first, consumed } : { status: 'matched', first, consumed, focus: slice[focus].sound };
            }
        }
    }
    // Resilient final-take fallback ONLY for real-mic low-confidence jitter (never overrides a clear >=0.80 mispronunciation!):
    if (final && heard.length >= 2) {
        const heardIds = heard.map(({ sound }) => sound.id);
        const heardCons = heard.filter(({ sound }) => consonant(sound.id));
        for (const { units, focus, needsContinuation, prefix = 0 } of practice.forms) {
            if (needsContinuation) continue;
            const targetUnits = units.slice(prefix);
            const targetCons = targetUnits.filter(consonant);
            if (targetCons.length < 3) continue;
            const targetFocus = focus >= prefix ? focus - prefix : -1;
            const focusUnit = targetFocus >= 0 ? targetUnits[targetFocus] : -1;
            if (focusUnit >= 0) {
                // An identical vowel elsewhere in this word cannot validate
                // the one under correction, even when the decoder hesitated.
                const focusHit = heard[targetFocus]?.sound;
                if (!focusHit || focusHit.id !== focusUnit || !confident(focusHit, .70)) continue;
            }
            // Reject if any substituted sound was heard with high confidence (>= 0.80) — that's a real mistake, not mic noise!
            const hasConfidentWrong = heard.some(({ sound }, idx) => {
                const exp = targetUnits[idx];
                return exp !== undefined && sound.id !== exp && confident(sound, .80);
            });
            if (hasConfidentWrong) continue;
            const actualConsIds = heardCons.map(({ sound }) => sound.id);
            const consDist = phoneDistance(targetCons, actualConsIds);
            const fullDist = phoneDistance(targetUnits, heardIds);
            if (consDist === 0 && fullDist <= 1) {
                const focusSound = focusUnit >= 0 ? heard[targetFocus].sound : undefined;
                const first = heard[0].index;
                const consumed = heard[heard.length - 1].index + 1;
                return focusUnit < 0
                    ? { status: 'matched', first, consumed }
                    : { status: 'matched', first, consumed, focus: focusSound };
            }
        }
    }
    if (final && practice.otherWords && heard.length) {
        // The microphone can mislabel a single frame at the onset of a word
        // spoken alone. Only an omission can be repaired from the lexical
        // identity of the word; a specific sound still needs a precise match.
        const first = heard[0].sound;
        const second = heard[1]?.sound;
        const clippedOnset = consonant(first.id) && second && first.lastMs-first.firstMs<=40
            && second.firstMs-first.lastMs<=160;
        if (clippedOnset) {
            const ids = heard.map(({sound}) => sound.id);
            const tail = ids.slice(1);
            const distinct = new Set(tail.filter(consonant)).size>=3 && tail.filter(shortVowel).length>=2;
            const ambiguous = practice.otherWords.some(word => {
                const stem = shortVowel(word.at(-1) ?? 0) ? word.slice(0,-1) : word;
                return ids.length>=stem.length && ids.length<=word.length
                    && ids.every((id,index) => id===word[index]);
            });
            if (distinct && !ambiguous && heard.slice(1).every(({sound})=>confident(sound,.9))
                && practice.forms.some(({ units, prefix, needsContinuation }) => !prefix && !needsContinuation
                    && units.length===ids.length && consonant(units[0]) && units[0]!==first.id
                    && tail.every((id,index)=>id===units[index+1]))) {
                return { status:'matched', first:heard[0].index, consumed:heard.at(-1)!.index+1 };
            }
        }
    }
    if (wordConfirmed) {
        // A lexical confirmation can validate a whole-word repair with a slightly incomplete
        // phone decode. A fault on a specific phoneme still requires that phoneme to match.
        const matches = new Map<number, {first: number; distance: number}>();
        for (const {units,focus,needsContinuation,prefix=0} of practice.forms) {
            if (focus>=0 || needsContinuation || !units.slice(0,prefix).every((unit,index)=>sameSound(unit,heard[index]?.sound.id,true))) continue;
            const target = units.slice(prefix);
            const consonants = target.filter(consonant);
            if (consonants.length<4) continue;
            for (let end=Math.max(prefix+4,units.length-2);end<=Math.min(units.length+1,heard.length);end++) {
                const tail=heard.slice(end);
                const following=practice.next.some(start=>start.length>=2 && start.every((unit,index)=>tail[index]?.sound.id===unit));
                if (!following && !(final && !tail.length)) continue;
                const observed = heard.slice(prefix,end).map(entry=>entry.sound);
                if (!observed.every(sound=>confident(sound,.83))) continue;
                const actual = observed.map(sound=>sound.id);
                const core = actual.filter(consonant);
                if (core.length!==consonants.length || core.at(-1)!==consonants.at(-1)
                    || core.filter((unit,index)=>unit!==consonants[index]).length>1) continue;
                const distance=phoneDistance(target,actual);
                const consumed=heard[end-1].index+1;
                if (distance<=2 && distance<(matches.get(consumed)?.distance??Infinity)) {
                    matches.set(consumed,{first:heard[prefix].index,distance});
                }
            }
        }
        const candidates=[...matches.entries()].sort((a,b)=>a[1].distance-b[1].distance);
        const best=candidates[0];
        if (best && best[1].distance!==candidates[1]?.[1].distance) {
            return {status:'matched',first:best[1].first,consumed:best[0]};
        }
    }
    if (!final) return { status: 'waiting' };
    if (practice.forms.some(({ units, focus, prefix = 0 }) => focus < 0 && heard.length <= units.length
        && heard.every(({sound}, index) => sameSound(units[index],sound.id,index<prefix)))) return { status:'unclear' };
    const clearSubstitution = practice.forms.some(({ units, focus, prefix = 0 }) => {
        if (focus < 0) return heard.length >= Math.max(2, units.length - 1)
            && units.slice(0,prefix).every((id,n)=>sameSound(id,heard[n]?.sound.id,true))
            && heard.length <= units.length + 2 && heard.every(({ sound }) => confident(sound, .85));
        const target = heard[focus]?.sound;
        return heard.length >= units.length && target && target.id !== units[focus] && confident(target, .88)
            && units.every((unit, n) => n === focus || sameSound(unit,heard[n].sound.id,n<prefix) && confident(heard[n].sound,.65));
    });
    return { status: clearSubstitution ? 'repeat' : 'unclear' };
}
