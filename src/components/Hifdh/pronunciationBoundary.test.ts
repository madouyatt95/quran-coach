import { expect, it } from 'vitest';
import { nextVerseBoundary, omittedBeforeNextVerse, omittedFinalWordAtTransition } from './pronunciationBoundary';
import { pronunciationReference } from './pronunciationFeedback';

const first = pronunciationReference([21, 33, 24, 1, 27, 33, 28, 31, 1, 24, 34, 27, 33, 1, 2, 31, 7, 31, 9], 1);
const next = pronunciationReference([2,31,24,24,34,27,33,1,29,31,25,31,9], 1);
const firstVoice = [21,33,24,27,33,28,31,24,34,27,33,2,31,7,31,9];
const nextVoice = [2,31,24,24,34,27,33,29,31,25,31,9];
const hear = (units: number[]) => units.map((id,index) => ({ id, firstMs:index*80, lastMs:index*80+65, confidence:.99 }));
const nextVerseSound = (...args: Parameters<typeof nextVerseBoundary>) => nextVerseBoundary(...args)?.offset;


it('finds the start of the next verse even when it follows without silence', () => {
    expect(nextVerseSound(first,next,hear([...firstVoice,...nextVoice]),false)).toBe(firstVoice.length);
});

it('does not advance before the next verse has enough matching sounds', () => {
    expect(nextVerseSound(first,next,hear(firstVoice),false)).toBeUndefined();
    expect(nextVerseSound(first,next,hear([...firstVoice,2,31]),false)).toBeUndefined();
    expect(nextVerseSound(first,next,hear([...firstVoice,4,10,7,18]),false)).toBeUndefined();
});

it('can locate a verse whose opening word was left out after an intact and verified ending', () => {
    const following = pronunciationReference([16,8,7,1,12,11,13,16,5,21],1);
    const withOmission = hear([...firstVoice,12,11,13,16,5,21]);
    expect(nextVerseSound(first,following,withOmission,false)).toBeUndefined();
    expect(nextVerseSound(first,following,withOmission,false,true)).toBe(firstVoice.length);
    expect(nextVerseSound(first,following,hear(firstVoice),false,true)).toBeUndefined();
});

it('finds the omitted opening after a repair when the next word also loses its onset', () => {
    // Al-Mulk 67:2–3, recorded from the Mac microphone after accepting a repaired word.
    const tail = [24,25,28,4,28,24,7,29,4,24,29,3,24,28,23,25,2,29,23,25,2,7,13,26,19,25,24,28,
        27,28,24,19,12,12,24,20,21,11];
    const current = pronunciationReference(tail,1);
    const following = pronunciationReference([2,24,10,1,8,24,22,1,13,3,19,1,13,25,28,4],1);
    const joined = hear([...tail,24,22,13,3,19]);
    const paused = joined.map((sound,index) => index < tail.length ? sound
        : { ...sound, firstMs:sound.firstMs+500, lastMs:sound.lastMs+500 });
    expect(nextVerseBoundary(current,following,joined,true,true)).toBeUndefined();
    expect(nextVerseBoundary(current,following,paused,true,true))
        .toEqual({ offset:tail.length, omittedOpening:true });
    const imperfectPrefix = paused.map((sound,index) => index===4 ? { ...sound, id:13 } : sound);
    expect(nextVerseBoundary(current,following,imperfectPrefix,true,true))
        .toEqual({ offset:tail.length, omittedOpening:true });
    expect(nextVerseBoundary(current,following,paused.slice(0,-1),true,true)).toBeUndefined();
    const withSubstitutedOnset = hear([...tail,22,24,22,13,3,19]).map((sound,index) => index < tail.length ? sound
        : { ...sound, firstMs:sound.firstMs+500, lastMs:sound.lastMs+500 });
    expect(nextVerseBoundary(current,following,withSubstitutedOnset,true)).toBeUndefined();
    expect(nextVerseBoundary(current,following,withSubstitutedOnset,true,true))
        .toEqual({ offset:tail.length, omittedOpening:true });
    const audibleOpening = withSubstitutedOnset.map((sound,index) => index===tail.length ? { ...sound, id:10 } : sound);
    expect(nextVerseBoundary(current,following,audibleOpening,true,true)).toBeUndefined();
    expect(nextVerseBoundary(current,following,hear([...tail,2,24,10,8,24,22]),true,true))
        .toEqual({ offset:tail.length, omittedOpening:false });
    const incompleteEnding = paused.filter((_,index)=>index!==tail.length-1);
    expect(nextVerseBoundary(current,following,incompleteEnding,true,true)).toBeUndefined();
});

it('allows a single uncertain interior consonant without losing the verse boundary', () => {
    const heard = [...firstVoice,...nextVoice];
    heard[5]=12;
    expect(nextVerseSound(first,next,hear(heard),false)).toBe(firstVoice.length);
});

it('accepts a pronounced joined article and ignores a vowel that closes the preceding verse', () => {
    const joined = pronunciationReference([24,24,34,27,33,1,29,31,25,31,9],1);
    expect(nextVerseSound(first,joined,hear([...firstVoice,33,...nextVoice]),true)).toBe(firstVoice.length+1);
});

it('splits the linked opening of Al-Mulk without requiring the optional hamza', () => {
    const ending=pronunciationReference([23,33,24,32,1,14,31,29,2,32,30,1,22,31,9,35,11],1);
    const opening=pronunciationReference([2,31,24,31,10,35,1,8,31,24,31,22,31],1);
    const prefix=[23,33,24,32,14,31,29,2,32,30,22,31,9,35,11];
    const linked=[24,31,10,35,8,31,24,31,22,31];
    expect(nextVerseSound(ending,opening,hear([...prefix,...linked]),true)).toBe(prefix.length);
    expect(nextVerseSound(ending,opening,hear([...prefix,2,31,...linked]),true)).toBe(prefix.length);
    expect(nextVerseSound(ending,opening,hear([...prefix,...linked]),false)).toBeUndefined();
});

it('can keep following a recognised verse when a consonant at its opening is wrong', () => {
    const heard = [...firstVoice, ...nextVoice];
    heard[firstVoice.length] = 3;
    expect(nextVerseSound(first,next,hear(heard),false)).toBe(firstVoice.length);
    expect(nextVerseSound(first,next,hear(heard),false,true)).toBe(firstVoice.length);
    heard[firstVoice.length+2] = 5;
    expect(nextVerseSound(first,next,hear(heard),false)).toBeUndefined();
    expect(nextVerseSound(first,next,hear(heard),false,true)).toBeUndefined();
});

it('reanchors with a stable following opening after a short verse lost two phones',()=>{
    const current=pronunciationReference([2,31,24,34,27,33,1,15,31,25,31,9],1);
    const following=pronunciationReference([24,31,25,1,29,31,24,32,9,1,28,31,24,31,25],1);
    const recovered=[24,34,27,33,31,25,31,9];
    const tail=[24,31,25,29,31,24,32,9,28,31,24,31,25];
    expect(nextVerseSound(current,following,hear([...recovered,...tail]),false)).toBe(recovered.length);
    expect(nextVerseSound(current,following,hear([...recovered,...tail.slice(0,4)]),false)).toBeUndefined();
});

it('keeps the short ending of Al-Ikhlas aligned after an isolated repair', () => {
    const ending = pronunciationReference([2,31,7,31,9],1);
    const opening = pronunciationReference([2,31,24,34,27,33,1,15,31,25,31,9],1);
    const prefix = [28,31,2,31,7,31,9];
    const joined = [24,34,27,33,15,25,31,9];
    const physical = hear([...prefix,...joined]);
    physical[0].lastMs=physical[0].firstMs;
    expect(nextVerseBoundary(ending,opening,physical,true,true)).toEqual({offset:prefix.length,omittedOpening:false});
    expect(nextVerseBoundary(ending,opening,physical,true)).toBeUndefined();
    const wrongEnding = physical.map((sound,index) => index===6 ? {...sound,id:11} : sound);
    expect(nextVerseBoundary(ending,opening,wrongEnding,true,true)).toBeUndefined();
    expect(nextVerseBoundary(ending,opening,physical.slice(0,prefix.length+4),true,true)).toBeUndefined();
});

it('finds the next verse after a whole internal word is missing in the Al-Mulk microphone trace', () => {
    const current = pronunciationReference([4,3,11,23,1,24,10,1,3,29,9,27,1,24,25,24,23,1,28,27,28,1,
        19,24,1,23,24,1,14,29,2,1,22,9,11],1);
    const following = pronunciationReference([2,24,10,1,8,24,22,1,24,25,28,4],1);
    const skipped = [4,3,11,23,24,10,24,25,24,23,28,27,28,19,24,23,24,14,29,2,22,9,11];
    const opening = [24,10,8,24,22,24,25];
    expect(nextVerseBoundary(current,following,hear([...skipped,...opening]),true))
        .toEqual({ offset:skipped.length, omittedOpening:false });
    expect(nextVerseBoundary(current,following,hear([...skipped,...opening.slice(0,3)]),true)).toBeUndefined();
});

it('distinguishes an omitted last word from a valid ending or a work in progress', () => {
    const skipped = hear([...firstVoice.slice(0,-5), ...nextVoice]);
    expect(omittedBeforeNextVerse(first,next,skipped,false)).toBe(true);
    expect(omittedBeforeNextVerse(first,next,hear(firstVoice.slice(0,-5)),false)).toBe(false);
    expect(omittedBeforeNextVerse(first,next,hear([...firstVoice,...nextVoice]),false)).toBe(false);
    expect(omittedBeforeNextVerse(first,next,skipped.map(sound => ({ ...sound, confidence: .72 })),false)).toBe(false);
});

it('can check an omitted last word after a verified repeat provides the preceding anchor', () => {
    const remaining = pronunciationReference([2,31,7,31,9],1);
    const afterRepeat = { repeatsAtVerseStart:false };
    expect(omittedBeforeNextVerse(remaining,next,hear(nextVoice),false)).toBe(false);
    expect(omittedBeforeNextVerse(remaining,next,hear(nextVoice),false,afterRepeat)).toBe(true);
    expect(omittedBeforeNextVerse(remaining,next,hear([...firstVoice.slice(-5),...nextVoice]),false,afterRepeat)).toBe(false);
    expect(omittedBeforeNextVerse(remaining,next,hear(nextVoice.slice(0,6)),false,afterRepeat)).toBe(false);
});

it('requires independent anchors when the model merges the repeated opening consonants', () => {
    const ending = pronunciationReference([2,31,7,31,9],1);
    const folded = hear([34,27,33,29,31,25,31,9]);
    expect(omittedBeforeNextVerse(ending,next,folded,false,{ repeatsAtVerseStart:true })).toBe(true);
    expect(omittedBeforeNextVerse(ending,next,folded,false,{ repeatsAtVerseStart:false })).toBe(false);
    expect(omittedBeforeNextVerse(ending,next,folded.slice(0,5),false,{ repeatsAtVerseStart:true })).toBe(false);
    expect(omittedBeforeNextVerse(ending,next,[...hear([2,31,7,31,9]), ...folded],false,{ repeatsAtVerseStart:true })).toBe(false);
});

it('detects the verse boundary after a short waqf-clipped verse like Al-Asr 103:1 (وَٱلْعَصْرِ)', () => {
    // 103:1 وَٱلْعَصْرِ -> [28,31,24,19,31,15,11] (5 consonants), final ر (11) unvoiced/dropped at waqf
    const alAsr1 = pronunciationReference([28, 31, 24, 19, 31, 15, 11], 1);
    // 103:2 إِنَّ ٱلْإِنسَـٰنَ لَفِى خُسْرٍ
    const alAsr2 = pronunciationReference([2, 32, 26, 31, 1, 24, 2, 32, 26, 13, 34, 26, 31, 1, 24, 31, 21, 35, 1, 8, 33, 13, 11], 1);
    const clippedV1 = [28, 31, 24, 19, 31, 15]; // final ر dropped
    const startV2 = [2, 32, 26, 31, 24, 2, 32, 26, 13, 34, 26];
    const stream = [...clippedV1, ...startV2].map((id, i) => ({
        id,
        firstMs: i * 90 + (i >= clippedV1.length ? 300 : 0),
        lastMs: i * 90 + 50 + (i >= clippedV1.length ? 300 : 0),
        confidence: 0.96,
    }));
    expect(nextVerseBoundary(alAsr1, alAsr2, stream, false))
        .toEqual({ offset: clippedV1.length, omittedOpening: false });
});

it('waits for the continuation when a repeated opening sounds like an error on the last word', () => {
    const ikhlas = pronunciationReference([22,33,24,1,27,33,28,31,1,24,34,27,33,1,2,31,7,31,9],1);
    const following = pronunciationReference([2,31,24,34,27,33,1,15,31,25,31,9],1);
    const prefix = [22,24,27,28,24,27];
    const shortOpening = hear([...prefix,24,27]);
    expect(omittedBeforeNextVerse(ikhlas,following,shortOpening,true,undefined,2)).toBe(true);
    expect(omittedBeforeNextVerse(ikhlas,following,shortOpening,true)).toBe(false);
    expect(omittedBeforeNextVerse(ikhlas,following,hear([...prefix,24,27,15,25,9]),true)).toBe(true);
    expect(omittedBeforeNextVerse(ikhlas,following,hear([...prefix,28,7,9]),true,undefined,2)).toBe(false);
});

it('detects skipping a 5-consonant final word like الْعَالَمِينَ in Al-Fatiha 1:2 before 1:3', () => {
    const fatiha2 = pronunciationReference([2, 7, 25, 9, 1, 24, 24, 27, 1, 11, 3, 1, 24, 19, 24, 25, 26], 1);
    const fatiha3 = pronunciationReference([2, 11, 7, 25, 26, 1, 11, 7, 25], 1);
    const skipped = hear([...fatiha2.phonemes.slice(0, 9), ...fatiha3.phonemes.slice(0, 6)]);
    expect(omittedBeforeNextVerse(fatiha2, fatiha3, skipped, true)).toBe(true);
    const intact = hear([...fatiha2.phonemes, ...fatiha3.phonemes.slice(0, 6)]);
    expect(omittedBeforeNextVerse(fatiha2, fatiha3, intact, true)).toBe(false);
});

it('catches omitted final word at verse transition even with 0.80 human mic confidence', () => {
    const baqara2 = pronunciationReference([10, 24, 23, 1, 24, 23, 4, 3, 1, 24, 11, 29, 3, 1, 21, 27, 1, 27, 9, 26, 1, 24, 25, 4, 22, 26], 1);
    const baqara3 = pronunciationReference([2, 24, 10, 26, 1, 29, 2, 25, 26, 26], 1);
    const soft = (ids: number[]) => ids.map((id, i) => ({ id, firstMs: i * 80, lastMs: i * 80 + 45, confidence: 0.80 }));
    const baqara2LastIdx = baqara2.positions.indexOf(baqara2.wordCount);
    expect(omittedFinalWordAtTransition(baqara2, baqara3, soft(baqara2.phonemes.slice(0, baqara2LastIdx)), soft(baqara3.phonemes.slice(0, 5)), true)).toBe(true);
    expect(omittedFinalWordAtTransition(baqara2, baqara3, soft(baqara2.phonemes), soft(baqara3.phonemes.slice(0, 5)), true)).toBe(false);
});
