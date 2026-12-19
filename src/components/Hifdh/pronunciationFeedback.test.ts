import { expect, it } from 'vitest';
import { describeFinding, pronunciationProgress, pronunciationReference } from './pronunciationFeedback';
import { pronunciationSites } from './pronunciationLive';
import { frenchGuidance, detailedFindingExplanation } from '../../lib/webCoachVoiceDirector';

it('models the expected short vowel on an indistinct retry without borrowing one from the next word', () => {
    const sites = pronunciationSites([2,31,7,32,9,1,33], 1);
    const finding = {kind:'letter', check:'cons_sub', unit:0, word:1, experimental:false} as const;
    for (const [unit, expectedCue] of [[0,'fatha'], [2,'kasra'], [4,'unclear']] as const) {
        const described = describeFinding({...finding, unit}, sites, () => null);
        expect(frenchGuidance(described, true, true).file).toContain('guide_' + expectedCue + '_');
    }
    const inserted = describeFinding({...finding, kind:'haraka', check:'vowel_ins', unit:1}, sites, () => null);
    expect(frenchGuidance(inserted, true, true).file).toContain('guide_unclear_');
});

it('follows the reference when the model emits one stream without separators', () => {
    const reference=pronunciationReference([2,32,26,31,1,24,31,10,35,26,31,1,23,31,21,31,11,36],1);
    expect(pronunciationProgress(reference,[2,32,26,31,24,33,10])).toEqual({position:2,complete:false});
    expect(pronunciationProgress(reference,[2,32,26,31,24,33,10,35,26,31,23,31,21,31,11,36])).toEqual({position:3,complete:true});
    expect(pronunciationProgress(reference,[5,6,7,8,7])).toEqual({position:0,complete:false});
});

it('recovers smoothly in forgiving tracking mode after an initial hiccup or stumble', () => {
    const reference=pronunciationReference([2,31,24,31,25,1,28,31,6,31,19,31,24,1,23,31,28,31,9,31,27,31,25,1,21,35,1,4,31,16,31,24,35,24],1);
    // Dropped initial hamza on word 1 (3 consonants still match)
    expect(pronunciationProgress(reference,[24,25,28],{forgiving:true,minWord:1})).toEqual({position:2,complete:false});
    // Reciter stumbled/repeated in the middle, then clearly pronounced word 3 -> resyncs forward
    expect(pronunciationProgress(reference,[9,9,9,9,23,28,9,27,25],{forgiving:true,minWord:2})).toEqual({position:3,complete:false});
});

it('uses a neutral prompt for a clipped onset and acknowledges only a measured consonant repair', () => {
    const partial = {kind:'word', word:1, label:'Mot incomplet', incomplete:true} as const;
    expect(frenchGuidance(partial).file).toBe('guide_unclear_onset_1');
    const vowel = describeFinding({kind:'haraka', check:'vowel_sub', unit:1, word:1, experimental:false, expected:31},
        pronunciationSites([2,31,7,31,9],1), () => null);
    expect(frenchGuidance(vowel).file).toBe('guide_fatha_1');
    expect(frenchGuidance({...vowel,correctedLetter:true}).file).toBe('guide_letter_fixed_1');
    expect(frenchGuidance({...vowel,correctedLetter:true},true,true).file).not.toContain('fixed');
});

it('names both measured vowels, their letter and the changed retry, never guessing an unclear sound', () => {
    const vowels = [[31,'a'],[32,'i'],[33,'ou']] as const;
    for (const [expected, target] of vowels) {
        const sites = pronunciationSites([22,expected,24],1);
        for (const [heard, source] of vowels) {
            if (heard === expected) continue;
            const issue = describeFinding({kind:'haraka', check:'vowel_sub', unit:1, word:1, experimental:false, expected, heard},
                sites, id => id === 22 ? 'ق' : null);
            const base = 'guide_' + source + '_' + target;
            expect(frenchGuidance(issue).file).toBe(base + '_1');
            expect(frenchGuidance(issue,true).file).toBe(base + '_2');
            expect(frenchGuidance(issue,true,true).file).not.toContain(base);
            const detail = detailedFindingExplanation(issue,'قُلْ','fr');
            for (const text of ['ق','« '+source+' »','« '+target+' »']) expect(detail).toContain(text);
            expect(frenchGuidance({...issue,check:'vowel_del',heard:undefined}).file).toBe('guide_missing_'+target+'_1');
        }
    }
});

it('does not present a phoneme id as a madd measurement', () => {
    const finding = {kind:'madd', check:'long_to_short', word:1, unit:1, experimental:false, expected:34,heard:31,
        letter:'ق',target:'',observed:''} as const;
    expect(detailedFindingExplanation(finding,'','fr')).toMatch(/Prolonge/);
    expect(detailedFindingExplanation(finding,'','fr')).not.toMatch(/31|34|temps/);
    const measured = {...finding,check:'madd',counts:[4,6],heard:2} as const;
    expect(detailedFindingExplanation(measured,'','fr')).toContain('2 temps estimés sur « ق ». Vise 4 ou 6 temps');
});

it('labels deleted consonants as Absente and targets the exact letter+madd glyph on long_to_short', () => {
    const map: Record<number, string> = { 2: 'ء', 26: 'ن', 31: 'a', 34: 'aa' };
    const delSites = pronunciationSites([2, 31], 1);
    const del = describeFinding({ kind: 'letter', check: 'cons_del', unit: 0, word: 1, experimental: false, expected: 2 }, delSites, id => map[id] ?? null);
    expect(del.targetGlyph).toBe('ء');
    expect(del.observedGlyph).toBe('Absente');

    const maddSites = pronunciationSites([26, 34], 1);
    const madd = describeFinding({ kind: 'madd', check: 'long_to_short', unit: 1, word: 1, experimental: false, expected: 34, heard: 31 }, maddSites, id => map[id] ?? null);
    expect(madd.targetGlyph).toBe('نَا');
    expect(madd.observedGlyph).toBe('نَ');
});
