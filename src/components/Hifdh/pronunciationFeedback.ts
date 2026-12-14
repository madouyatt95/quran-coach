import type { QuranLabFinding } from '../../lib/quranLabFeedback';
import type { PronunciationSite } from './pronunciationLive';

const isConsonant = (unit: number) => unit>=2 && unit<=29;
const isVowel = (unit: number) => unit>=31 && unit<=36;

export function pronunciationReference(units: number[], wordBar: number) {
    const vowelsOnly = !units.some(isConsonant);
    const relevant = vowelsOnly ? isVowel : isConsonant;
    const phonemes: number[] = [], positions: number[] = [], vowelsAfter: number[] = [];
    let word = 1;
    for (let i=0;i<units.length;i++) {
        const unit = units[i];
        if (unit===wordBar) word++;
        else if (relevant(unit)) {
            phonemes.push(unit);
            positions.push(word);
            vowelsAfter.push(isVowel(units[i+1]) ? units[i+1] : 0);
        }
    }
    return { phonemes, positions, vowelsAfter, wordCount: word, vowelsOnly };
}

export type PronunciationProgressOptions = {
    forgiving?: boolean;
    minWord?: number;
};

function editDistance(a: readonly number[], b: readonly number[]) {
    let prev = Uint16Array.from({ length: b.length + 1 }, (_, i) => i);
    let curr = new Uint16Array(b.length + 1);
    for (let i = 0; i < a.length; i++) {
        curr[0] = i + 1;
        for (let j = 1; j <= b.length; j++) {
            const sub = prev[j - 1] + Number(a[i] !== b[j - 1]);
            curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, sub);
        }
        [prev, curr] = [curr, prev];
    }
    return prev[b.length];
}

/** Follow a phonetic prefix even when the SDK recognises the verse without word separators. */
export function pronunciationProgress(
    reference: ReturnType<typeof pronunciationReference>,
    decoded: readonly number[],
    options?: PronunciationProgressOptions,
) {
    const observed = decoded.filter(reference.vowelsOnly ? isVowel : isConsonant);
    const expected = reference.phonemes;
    const forgiving = !!options?.forgiving;
    if (!expected.length || !observed.length || observed.length > expected.length * (forgiving ? 2.5 : 2)) {
        return { position: 0, complete: false };
    }
    let previous = Uint16Array.from({ length: expected.length+1 }, (_,i) => i);
    let next = new Uint16Array(previous.length);
    for (let i=0; i<observed.length; i++) {
        next[0] = i+1;
        for (let n=1; n<=expected.length; n++) {
            const substitution = previous[n-1]+Number(expected[n-1]!==observed[i]);
            next[n] = Math.min(previous[n]+1,next[n-1]+1,substitution);
        }
        [previous,next] = [next,previous];
    }
    // A tie favours the shorter prefix so an unheard word is not highlighted.
    let matched = 0;
    for (let n=1; n<=expected.length; n++) if (previous[n]<previous[matched]) matched=n;
    const span = Math.max(matched, observed.length);
    const maxEdits = forgiving && span >= 3
        ? Math.max(1, Math.floor(span * 0.34))
        : Math.floor(span * 0.28);
    if (matched && previous[matched] <= maxEdits) {
        return { position: reference.positions[matched-1], complete: matched===expected.length };
    }

    // In forgiving tracking mode, resync from the recent tail so a minor stumble or
    // repeated word never freezes the live highlight for the rest of the verse.
    if (forgiving && observed.length >= 3) {
        const minWord = Math.max(1, options?.minWord ?? 1);
        const maxWord = Math.min(reference.wordCount, minWord + 3);
        const tailLen = Math.min(5, observed.length);
        const tail = observed.slice(-tailLen);
        let bestWord = 0;
        let bestEnd = 0;
        let bestCost = Infinity;
        for (let start = 0; start < expected.length; start++) {
            const startWord = reference.positions[start];
            if (startWord < minWord || startWord > maxWord) continue;
            for (const width of [tailLen - 1, tailLen, tailLen + 1]) {
                if (width < 3 || start + width > expected.length) continue;
                const endWord = reference.positions[start + width - 1];
                if (endWord > maxWord) continue;
                const cost = editDistance(tail, expected.slice(start, start + width));
                if (cost <= 1 && (cost < bestCost || (cost === bestCost && endWord < bestWord))) {
                    bestCost = cost;
                    bestWord = endWord;
                    bestEnd = start + width;
                }
            }
        }
        if (bestWord) {
            return { position: bestWord, complete: bestEnd === expected.length };
        }
    }

    return { position: 0, complete: false };
}

const vowels: Record<string,{label:string;mark?:string}> = {
    a: {label:'fatḥa',mark:'َ'}, i: {label:'kasra',mark:'ِ'}, u: {label:'ḍamma',mark:'ُ'},
    aa: {label:'ā long'}, ii: {label:'ī long'}, uu: {label:'ū long'},
};

export type PronunciationFinding = QuranLabFinding & {
    letter: string | null;
    correctedVowel?: boolean;
    correctedLetter?: boolean;
    referenceVowelForRetry?: number;
    target: string;
    observed: string;
    targetGlyph?: string;
    observedGlyph?: string;
};
export type PracticeFinding = PronunciationFinding | { kind: 'word'; word: number; label: string; incomplete?: boolean };

export function describeFinding(finding: QuranLabFinding, sites: PronunciationSite[], tokenName: (unit: number) => string | null): PronunciationFinding {
    const vowelChange = finding.kind==='haraka' || finding.kind==='madd';
    const letterSite = sites[vowelChange && finding.check!=='vowel_ins' ? finding.unit-1 : finding.unit];
    const letterName = letterSite ? tokenName(letterSite.id) : null;
    const letter = letterName && /^[\u0621-\u064A]$/.test(letterName) ? letterName : null;
    const vowelSite = sites[finding.kind === 'letter' ? finding.unit + 1 : finding.unit];
    const referenceVowelForRetry = vowelSite?.word === finding.word && vowelSite.id >= 31 && vowelSite.id <= 33
        && (finding.kind === 'letter' || (finding.kind === 'haraka' && finding.check !== 'vowel_ins')) ? vowelSite.id : undefined;
    if (finding.kind==='letter') return {...finding,letter,referenceVowelForRetry,target:'Lettre à prononcer',observed:'Lettre reconnue',
        targetGlyph:letter??undefined,observedGlyph:tokenName(finding.heard??-1)??undefined};
    if (finding.kind==='qalqalah') return {...finding,letter,target:'Rebond de la consonne',observed:'Rebond peu audible',
        targetGlyph:letter??undefined};
    if (finding.kind==='shadda') return {...finding,letter,target:'Consonne redoublée',observed:'Redoublement peu audible'};
    const expected = vowels[tokenName(finding.expected ?? -1) ?? ''];
    if (finding.counts?.length) {
        const longSign=({ aa:'َا', ii:'ِي', uu:'ُو' } as Record<string,string>)[tokenName(finding.expected??-1)??''];
        return {...finding,letter,target:finding.counts.join(' ou ')+' temps',observed:finding.heard+' temps estimés',
            targetGlyph:letter&&longSign?letter+longSign:undefined};
    }
    const heard = vowels[tokenName(finding.heard ?? -1) ?? ''];
    const target = expected?.label ?? (finding.check==='vowel_ins'?'Sans voyelle ajoutée':'Son du récitateur');
    const observed = heard?.label ?? (finding.check==='vowel_del'?'Voyelle peu audible':'Son à réécouter');
    return {...finding,letter,referenceVowelForRetry,target,observed,
        targetGlyph: letter&&expected?.mark ? letter+expected.mark : undefined,
        observedGlyph: letter&&heard?.mark ? letter+heard.mark : undefined,
    };
}
