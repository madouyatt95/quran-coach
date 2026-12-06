import type { QuranLabFinding } from '../../lib/quranLabFeedback';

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

/** Follow a phonetic prefix even when the SDK recognises the verse without word separators. */
export function pronunciationProgress(reference: ReturnType<typeof pronunciationReference>, decoded: readonly number[]) {
    const observed = decoded.filter(reference.vowelsOnly ? isVowel : isConsonant);
    const expected = reference.phonemes;
    if (!expected.length || !observed.length || observed.length>expected.length*2) return { position: 0, complete: false };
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
    if (!matched || previous[matched]>Math.floor(Math.max(matched,observed.length)*.28)) return { position: 0, complete: false };
    return { position: reference.positions[matched-1], complete: matched===expected.length };
}

const vowels: Record<string,{label:string;mark?:string}> = {
    a: {label:'fatḥa',mark:'َ'}, i: {label:'kasra',mark:'ِ'}, u: {label:'ḍamma',mark:'ُ'},
    aa: {label:'ā long'}, ii: {label:'ī long'}, uu: {label:'ū long'},
};

export type PronunciationFinding = QuranLabFinding & {
    letter: string | null;
    target: string;
    observed: string;
    targetGlyph?: string;
    observedGlyph?: string;
};
export type PracticeFinding = PronunciationFinding | { kind: 'word'; word: number; label: string };

export function describeFinding(finding: QuranLabFinding, units: number[], tokenName: (unit: number) => string | null): PronunciationFinding {
    const vowelChange = finding.kind==='haraka' || finding.kind==='madd';
    const letterName = tokenName(units[vowelChange && finding.check!=='vowel_ins' ? finding.unit-1 : finding.unit]);
    const letter = letterName && /^[\u0621-\u064A]$/.test(letterName) ? letterName : null;
    if (finding.kind==='letter') return {...finding,letter,target:'Lettre à prononcer',observed:'Lettre reconnue',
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
    return {...finding,letter,target,observed,
        targetGlyph: letter&&expected?.mark ? letter+expected.mark : undefined,
        observedGlyph: letter&&heard?.mark ? letter+heard.mark : undefined,
    };
}
