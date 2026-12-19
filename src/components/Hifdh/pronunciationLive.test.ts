import { describe, expect, it } from 'vitest';
import { confirmsOmittedWord, createLivePronunciation, createPronunciationAcoustics, createPronunciationFrameWindow, liveVowelWindows, liveWordOmission, omittedTrailingWordAtSilence, pronunciationOnset, pronunciationSites, remainingPronunciation, slicePronunciationHead, strictMultiWordOmission, wordOmission, type PronunciationChunk } from './pronunciationLive';
import { pronunciationReference } from './pronunciationFeedback';
import { noisyOpeningGap } from './pronunciationLive';

const units=[2,32,26,31,1,24,31,10,35,26,31,1,23,31,21,31,11,36];
const sites=pronunciationSites(units,1);
const expected=sites.map(site=>site.id);
const altered=expected.map((unit,index)=>index===5?32:unit);
const makeChunk=(heard: number[],settled: number,early=heard): PronunciationChunk=>({
    sounds:heard.map((id,i)=>({id,firstMs:i*80,lastMs:i*80+40,confidence:.98})),
    settled,firstFrame:0,early:{frames:early.length*2,classes:38,values:early.flatMap(id=>Array.from({length:76},(_,n)=>n%38===id?-.1:-6))},
});

describe('phonetic coaching while a take is open',()=>{
    it('recognises a unique vocalized join after speech preceding a short verse', () => {
        const noise = [23,13,25,35,15,31,24,29,23,31,26,14,36];
        const ikhlas = pronunciationReference([22,33,24,1,27,33,28,31,1,24,34,27,33,1,2,31,7,31,9],1);
        const prefix = [...noise,22,24,27,33,28,31], tail = [2,31,7,31,9];
        const take = (ids:number[]) => makeChunk(ids, ids.length).sounds;
        expect(wordOmission(ikhlas,take([...prefix,...tail]))).toEqual({word:3,incomplete:false});
        expect(noisyOpeningGap(ikhlas,take([...prefix,24,34,27,33,...tail]))).toBeUndefined();
        const reference = pronunciationReference([2,32,29,34,23,31,1,26,31,19,3,33,9,33,1,28,31,2,32,29,34,23,31,1,26,31,13,4,31,19,35,26],1);
        const clipped = take([...noise,2,32,29,34,27,33,28,31,2,32,29,34,23,31,26,31,13,4,31,19,35,26]);
        expect(noisyOpeningGap(reference,clipped)).toBeUndefined();
        expect(noisyOpeningGap(reference,clipped,2)).toBe(2);
        expect(noisyOpeningGap(reference,clipped,3)).toBeUndefined();
    });
    it('keeps the disputed consonant after recovering a joined article', () => {
        const ref = pronunciationReference([2,31,24,31,10,35,1,8,31,24,31,22,31,1,24,25,31,28,4,31],1);
        const noise = [21,31,4,32,14,11,32,24,25,34,3,31,35];
        const audio = makeChunk([...noise,24,31,10,35,8,31,24,31,21,31,24,25,31,28,4,31],29).sounds;
        expect(pronunciationOnset(ref,audio,audio.length,true)).toBe(noise.length);
        expect(pronunciationOnset(ref,audio,audio.length,false)).toBe(0);
    });
    it('recovers the clipped opening after room noise before reporting a short particle', () => {
        const ref = pronunciationReference([10,34,24,32,23,31,1,24,23,32,4,34,3,33,1,24,34,1,11,31,29,3,31,1,21,35,27,32],1);
        const noisy = [24,32,25,34,23,34,26,29,13,4,24,34,24,32,23,31,24,23,32,4,34,3,33];
        const tail = [11,31,29,3,31,21,35,27,32];
        const gap = (ids: number[]) => wordOmission(ref, makeChunk(ids, ids.length).sounds);
        expect(gap([...noisy,...tail])).toEqual({word:3,incomplete:false});
        expect(gap([...noisy,24,34,...tail])).toBeUndefined();
        expect(gap([...noisy,34,...tail])).toBeUndefined();
        expect(gap([...noisy,...tail.slice(0,4)])).toBeUndefined();
    });
    it('requires acoustic support to prefer a better anchored letter over a disputed onset', () => {
        const verse = pronunciationSites([2,31,24,31,10,35,1,8,31,24,31,22,31,1,24,25,31,28,4,31,1,28,31,24,7,31,29,34,4,31],1);
        const disputed = [24,31,10,35,28,31,24,31,21,31,24,25,31,28,4,31,28,31];
        const firstOnly = [...disputed];
        firstOnly[8] = 22;
        const check = (early:number[]) => createLivePronunciation(verse)(makeChunk(disputed, disputed.length, early));
        expect(check(disputed)).toMatchObject({word:2, expected:22, heard:21});
        expect(check(firstOnly)).toMatchObject({word:2, expected:8, heard:28});
    });
    it('needs both vocalized anchors to catch a skipped short particle after an earlier decoder merge', () => {
        const ref = pronunciationReference([10,34,24,32,23,31,1,24,23,32,4,34,3,33,1,24,34,1,11,31,29,3,31,1,21,35,27,32],1);
        const first = [10,34,24,32,23,31,21,32,4,34,3,33], tail = [11,31,29,3,31,21,35,27,32];
        const take = makeChunk([...first,...tail],21).sounds;
        expect(wordOmission(ref,take)).toEqual({word:3,incomplete:false});
        expect(wordOmission(ref,makeChunk([...first,24,34,...tail],23).sounds)).toBeUndefined();
        take[9].confidence = .6;
        expect(wordOmission(ref,take)).toBeUndefined();
    });
    it('distinguishes a clipped article at a verse boundary from a skipped first word', () => {
        const ref = pronunciationReference([2,31,24,31,10,35,1,8,31,24,31,22,31,1,13,31,3,19,31],1);
        const next = [8,31,24,31,22,31,13,31,3,19,31];
        expect(wordOmission(ref, makeChunk([31,10,35,...next],14).sounds)).toBeUndefined();
        expect(wordOmission(ref, makeChunk(next,11).sounds)).toEqual({word:1, incomplete:false});
    });
    it('needs both words as evidence when the microphone clips two joins after a repair', () => {
        const ref = pronunciationReference([24,25,31,28,4,31,1,28,31,24,7,31,29,34,4,31,1,24,32,29,31,3,24,33,28,31,23,33,25], 1);
        const sample = makeChunk([22,33,24,7,31,29,34,4,31,29,3,33,28,31,23], 15).sounds;
        const options = { afterRepair: true };
        expect(wordOmission(ref, sample, options)).toEqual({ word: 1, incomplete: false });
        expect(wordOmission(ref, sample.slice(0,-1), options)).toBeUndefined();
        expect(wordOmission(ref, sample.map((s,i) => i === 10 ? {...s, confidence: 0.6} : s), options)).toBeUndefined();
        expect(wordOmission(ref, makeChunk(ref.phonemes, ref.phonemes.length).sounds, options)).toBeUndefined();
    });
    it('requires a strong continuation and no evidence of the missing word after a noisy repair', () => {
        const ref = pronunciationReference([24,25,31,28,4,31,1,28,31,24,7,31,29,34,4,31,1,24,32,29,31,3,24,33,28,31,23,33,25], 1);
        const restart = [23,33,24,17,31,24,7,31,29,34,4,31,24,32,29,31,3,24,33,28];
        const sample = makeChunk(restart, restart.length).sounds;
        const options = { afterRepair: true };
        expect(wordOmission(ref, sample, options)).toEqual({ word: 1, incomplete: false });
        expect(wordOmission(ref, sample.slice(0,-3), options)).toBeUndefined();
        expect(wordOmission(ref, sample.map((s,i) => i === 16 ? {...s, confidence: 0.6} : s), options)).toBeUndefined();
        const check = (prefix: number[]) => {
            const ids = [...prefix, ...restart.slice(5)];
            return wordOmission(ref, makeChunk(ids, ids.length).sounds, options);
        };
        expect(check([23,24,25,28,4])).toBeUndefined();
        expect(check([23,25,28])).toEqual({ word: 1, incomplete: true });
    });
    it('can check an internal vowel in Al-Mulk as soon as the consonants around it are settled', () => {
        const opening=[2,31,24,31,10,35,1,8,31,24,31,22,31,1,24,25,31,28,4,31];
        const altered=[2,31,24,31,10,35,8,33,24,32,22];
        const stable=makeChunk(altered,altered.length).sounds;
        const sites=pronunciationSites(opening,1);
        const windows=liveVowelWindows(sites,stable,new Set());
        expect(windows).toMatchObject([
            {target:{word:2,unit:7,id:31},units:[8,31,24]},
            {target:{word:2,unit:9,id:31},units:[24,31,22]},
        ]);
        const clean=makeChunk(opening.filter(id=>id!==1),opening.length).sounds;
        expect(liveVowelWindows(sites,clean,new Set())).toEqual([]);
        expect(liveVowelWindows(sites,stable.slice(0,8),new Set())).toEqual([]);
    });
    it('can score both heads of the verse before advancing, and rejects a missing chunk', () => {
        const history=createPronunciationFrameWindow();
        const head = {frames:5,classes:38,values:new Float32Array(5*38).fill(-2)};
        history.update({sounds:[],settled:0,firstFrame:0,early:head,final:head});
        history.update({sounds:[],settled:0,firstFrame:10,early:head,final:head});
        expect(history.range(160,400)).toBeUndefined();
        history.update({sounds:[],settled:0,firstFrame:5,early:head,final:head});
        const verse = history.range(160,400)!;
        expect(verse.log_probs.frames).toBe(14);
        expect(verse.inter1_log_probs.values.at(-1)).toBe(-2);
    });
    it('slices the final acoustic evidence at the resumed verse instead of scoring the earlier turn', () => {
        const frames=120;
        const values=Float32Array.from({length:frames*38},(_,i)=>Math.floor(i/38));
        const sliced=slicePronunciationHead({frames,classes:38,values},3200,4100);
        expect(sliced?.frames).toBe(31);
        expect(sliced?.values[0]).toBe(76);
        expect(sliced?.values[sliced.values.length-1]).toBe(106);
        expect(slicePronunciationHead({frames,classes:38,values},5300,5500)).toBeUndefined();
    });

    it('can confirm an omission with two stable neighbouring sounds on each side', () => {
        const reference = pronunciationReference([22,33,24,1,27,33,28,31,1,24,34,27,33,1,2,31,7,31,9], 1);
        const clean = makeChunk(reference.phonemes, reference.phonemes.length).sounds;
        const omission = [...clean.slice(0,4), ...clean.slice(6)];
        expect(confirmsOmittedWord(reference, 3, omission)).toBe(true);
        expect(confirmsOmittedWord(reference, 3, clean)).toBe(false);
        expect(confirmsOmittedWord(reference, 3, omission.slice(0,5))).toBe(false);
        expect(confirmsOmittedWord(reference, 3, omission.map(sound => ({ ...sound, confidence: .7 })))).toBe(false);
        expect(liveWordOmission(reference, omission)).toEqual({ word: 3, incomplete: false });
        const clipped = omission.map((sound, index) => index === 4 ? { ...sound, id: 24 } : sound);
        expect(liveWordOmission(reference, clipped)).toEqual({ word: 3, incomplete: true });
        expect(liveWordOmission(reference, clean)).toBeUndefined();
        expect(liveWordOmission(reference, omission.slice(0,6))).toBeUndefined();
        expect(liveWordOmission(reference, omission.map(sound => ({ ...sound, confidence: .89 })))).toBeUndefined();
    });

    it('detects the skipped third word in Al-Mulk even when the previous consonant drops out', () => {
        // After the joined opening, the physical microphone take decoded the word
        // after سَبْعَ, even though it lost the closing consonant of خَلَقَ.
        const reference = pronunciationReference([24,10,1,8,24,22,1,13,3,19,1,13,25,28,4,1,17,3,22], 1);
        const heard = [24,10,8,24,13,25,28,4,17];
        const stable = makeChunk(heard, heard.length).sounds;
        expect(liveWordOmission(reference, stable.slice(0,7))).toBeUndefined();
        expect(liveWordOmission(reference, stable.slice(0,8))).toEqual({ word:3, incomplete:false });
        const withPrecedingConsonant = makeChunk([24,10,8,24,22,13,25,28,4], 9).sounds;
        withPrecedingConsonant[4].confidence = .78;
        expect(liveWordOmission(reference, withPrecedingConsonant)).toEqual({ word:3, incomplete:false });
        const uncertainContinuation = stable.map((sound,index) => index===6 ? { ...sound, confidence:.72 } : sound);
        expect(liveWordOmission(reference, uncertainContinuation)).toBeUndefined();
        const cleanWithDecoderDropout = reference.phonemes.filter((_,index) => index!==4);
        expect(liveWordOmission(reference, makeChunk(cleanWithDecoderDropout, cleanWithDecoderDropout.length).sounds)).toBeUndefined();
    });

    it('recognises the omission after an isolated microphone noise or a doubled consonant at the join', () => {
        const reference = pronunciationReference([4,3,11,23,1,24,10,1,3,29,9,27,1,24,25,24,23,1,28,27,28],1);
        const phones = [4,3,11,23,24,10,24,24,25,24,23,28];
        const noisyTake = makeChunk([28,23,...phones],phones.length+2).sounds.map((sound,index) => index<2
            ? sound : {...sound,firstMs:sound.firstMs+450,lastMs:sound.lastMs+450});
        expect(pronunciationOnset(reference,noisyTake,5)).toBe(0);
        expect(pronunciationOnset(reference,noisyTake,noisyTake.length)).toBe(2);
        const anchored = noisyTake.slice(2);
        expect(liveWordOmission(reference,anchored,false)).toEqual({word:3,incomplete:false});
        expect(liveWordOmission(reference,anchored.slice(0,-1),false)).toBeUndefined();
        const continuous = makeChunk([28,23,...phones],phones.length+2).sounds;
        expect(pronunciationOnset(reference,continuous,continuous.length)).toBe(0);
        const correct = makeChunk(reference.phonemes,reference.phonemes.length).sounds;
        expect(liveWordOmission(reference,correct,false)).toBeUndefined();
    });

    it('restarts Al-Mulk after a detached syllable from the physical microphone trace', () => {
        const reference = pronunciationReference([4,31,3,34,11,31,23,31,1,24,31,10,35,1,3,32,29,31,9,32,27,32,1,
            24,25,33,24,23,33,1,28,31,27,33,28,31,1,19,31,24,34],1);
        // The isolated syllable shared the verse's first consonant, and the
        // beginning of the word after the omission lost its lām.
        const ids = [4,31,3,34,11,31,23,31,24,31,10,35,31,25,33,24,23,33,28,31,27,33,28,31,19,31,24,34];
        const voice = makeChunk(ids,ids.length).sounds.map(sound=>({...sound,firstMs:sound.firstMs+1700,lastMs:sound.lastMs+1700}));
        const detached = makeChunk([4,32],2).sounds;
        const captured = [...detached,...voice];
        expect(pronunciationOnset(reference,captured,8)).toBe(0);
        expect(pronunciationOnset(reference,captured,captured.length)).toBe(2);
        expect(liveWordOmission(reference,captured.slice(2),false)).toEqual({word:3,incomplete:false});
        const spokenPrefix = [...makeChunk([4,31,3,34],4).sounds,...voice];
        expect(pronunciationOnset(reference,spokenPrefix,spokenPrefix.length)).toBe(0);

        const longerNoise = makeChunk([22,36,25,32,26,31,21,13,31,23],10).sounds.map(sound=>({
            ...sound,firstMs:sound.firstMs*.8,lastMs:sound.lastMs*.8,
        }));
        const impaired = [4,31,25,34,11,31,23,31,24,31,10,35,24,25,33,24,23,33,28,31,27,33,28,31,19,31];
        const restarted = makeChunk(impaired,impaired.length).sounds.map(sound=>({
            ...sound,firstMs:sound.firstMs+1700,lastMs:sound.lastMs+1700,
        }));
        const withRoomNoise = [...longerNoise,...restarted];
        expect(pronunciationOnset(reference,withRoomNoise,withRoomNoise.length)).toBe(longerNoise.length);
        expect(liveWordOmission(reference,restarted,false)).toEqual({word:3,incomplete:false});

        // A second acoustic take kept the same early substitution and lost
        // the first consonant after the omitted word.
        const afterGap = impaired.slice(13);
        const clipped = [...impaired.slice(0,12),...afterGap];
        const mic = makeChunk(clipped,clipped.length).sounds;
        expect(liveWordOmission(reference,mic,false)).toEqual({word:3,incomplete:false});
        expect(liveWordOmission(reference,mic.slice(0,21),false)).toBeUndefined();
        const readWord = [...impaired.slice(0,12),3,32,29,31,9,32,27,32,...afterGap];
        expect(liveWordOmission(reference,makeChunk(readWord,readWord.length).sounds,false)).toBeUndefined();

        const shortGap = voice.map(sound=>({...sound,firstMs:sound.firstMs-1100,lastMs:sound.lastMs-1100}));
        const background = makeChunk([13,8,32,35],4).sounds.map((sound,index)=>({...sound,
            firstMs:[0,160,200,360][index],lastMs:[0,160,200,360][index],
        }));
        const closeOnset = [...background,...shortGap];
        expect(pronunciationOnset(reference,closeOnset,12)).toBe(0);
        expect(pronunciationOnset(reference,closeOnset,closeOnset.length)).toBe(4);
        expect(liveWordOmission(reference,closeOnset.slice(4),false)).toEqual({word:3,incomplete:false});
    });

    it('uses the vowel actually recited to distinguish adjacent words after a verified repeat', () => {
        // After the Al-Mulk repair the decoder dropped kāf from kulli. Its
        // final lām and kasra still distinguish it from ʿalā.
        const reference = pronunciationReference([24,25,33,24,23,33,1,28,31,27,33,28,31,1,
            19,31,24,34,1,23,33,24,32,1,14,31,29,2,32,30,1,22,31,9,35,11],1);
        const heard = [24,25,33,24,23,33,28,31,27,33,28,31,24,32,14,31,29,2,32,22,31,9,35,11];
        const stable = makeChunk(heard,heard.length).sounds;
        expect(liveWordOmission(reference,stable,false)).toEqual({word:3,incomplete:false});
        expect(liveWordOmission(reference,makeChunk(heard.filter((_,index)=>index!==13),heard.length-1).sounds,false))
            .toBeUndefined();
    });

    it('recognises a second omission on the Duo when only the next onset has a lower confidence', () => {
        const reference = pronunciationReference([24,25,24,23,1,28,27,28,1,19,24,1,23,24,1,14,29,2,1,22,9,11],1);
        const phones = [24,25,24,23,28,27,28,23,24,14,29,2,22,9];
        const stable = makeChunk(phones,phones.length).sounds;
        stable[7].confidence = .88;
        expect(liveWordOmission(reference,stable.slice(0,11),false)).toBeUndefined();
        expect(liveWordOmission(reference,stable.slice(0,12),false)).toEqual({word:3,incomplete:false});
        expect(liveWordOmission(reference,stable.map((sound,index)=>index===7 ? {...sound,confidence:.82} : sound),false))
            .toBeUndefined();
        const intact = makeChunk(reference.phonemes,reference.phonemes.length).sounds;
        intact[9].confidence = .88;
        expect(liveWordOmission(reference,intact,false)).toBeUndefined();
    });

    it('finds the incomplete word in Al-Baqara when the following onset also drops out', () => {
        const reference = pronunciationReference([10,24,23,1,24,23,4,3,1,24,1,11,29,3,1,21,27,1,27,9,1,24,24,25,4,22,26], 1);
        const heard = [10,24,23,24,23,4,3,24,11,27,27,9,24,24,25];
        const stable = makeChunk(heard, heard.length).sounds;
        expect(liveWordOmission(reference, stable.slice(0,12))).toBeUndefined();
        expect(liveWordOmission(reference, stable)).toEqual({ word:4, incomplete:true });
        const intact = reference.phonemes.filter((_,index)=>index!==11);
        expect(liveWordOmission(reference, makeChunk(intact, intact.length).sounds)).toBeUndefined();
    });

    it('does not guess which occurrence is missing when consecutive words sound the same', () => {
        const reference = pronunciationReference([2,26,1,2,7,13,4,25,1,2,7,13,4,25,1,24,2,21,13,23,25], 1);
        const heard = [2,26,2,7,13,4,25,24,2,21,13,23,25];
        expect(liveWordOmission(reference, makeChunk(heard, heard.length).sounds)).toBeUndefined();
    });

    it('can confirm the clipped word in Fatir after hearing the next words despite a shifted consonant', () => {
        const reference = pronunciationReference([28,2,1,29,23,10,3,23,1,21,22,9,1,23,10,3,4,1,11,13,24,1,25,1,22,3,24,23], 1);
        const heard = [28,2,29,23,10,3,23,21,22,9,23,13,11,25,22,3];
        const sample = makeChunk(heard, heard.length).sounds;
        expect(liveWordOmission(reference, sample.slice(0,-1),false)).toBeUndefined();
        expect(liveWordOmission(reference, sample,false)).toEqual({ word:4, incomplete:true });
    });

    it('can confirm an omission when the decoder changes the following consonant in Fatir', () => {
        const reference = pronunciationReference([19,9,28,26,1,2,26,25,1,29,9,19,1,7,12,3,27,1,24,29,23,26], 1);
        const ids = [19,9,28,26,2,26,25,19,12,3,27,24,29,23,26];
        const sample = makeChunk(ids, ids.length).sounds;
        expect(liveWordOmission(reference, sample.slice(0,12),false)).toBeUndefined();
        expect(liveWordOmission(reference, sample,false)).toEqual({ word:3, incomplete:false });
    });

    it('waits for the actual vowel and following sounds to settle, then points to a word before the end',()=>{
        const check=createLivePronunciation(sites);
        expect(check(makeChunk(altered.slice(0,8),7))).toBeUndefined();
        expect(check(makeChunk(altered.slice(0,8),8))).toMatchObject({kind:'haraka',word:2,unit:5,expected:31,heard:32});
    });

    it('does not interrupt when the acoustic heads disagree or when the sound matches',()=>{
        expect(createLivePronunciation(sites)(makeChunk(altered,12,expected))).toBeUndefined();
        expect(createLivePronunciation(sites)(makeChunk(expected,12))).toBeUndefined();
    });

    it('can confirm the first of two separated substitutions after a known start', () => {
        const sounds=expected.map((unit,index)=>index===5 ? 33 : index===7 ? 25 : unit);
        const check=createLivePronunciation(sites);
        expect(check(makeChunk(sounds,8))).toBeUndefined();
        expect(check(makeChunk(sounds,11))).toMatchObject({ kind:'haraka', word:2, unit:5, expected:31, heard:33 });
    });

    it('keeps printed positions on restart and respects a skipped signal',()=>{
        expect(remainingPronunciation(units,1,2)).toEqual(units.slice(5));
        expect(remainingPronunciation(units,1,4)).toEqual([]);
        expect(createLivePronunciation(sites,5)(makeChunk(altered,8))).toBeUndefined();
    });

    it('can use acoustic evidence received before the new verse acquired its word position', () => {
        const opening = expected.map((id,i) => i === 1 ? 33 : id);
        const first = makeChunk(opening,2);
        const acoustics = createPronunciationAcoustics();
        acoustics.update({ ...first, early: first.early && { ...first.early, frames: 4, values: Array.from(first.early.values).slice(0, 4*38) } });
        const check = createLivePronunciation(sites, undefined, acoustics);
        const following = makeChunk(opening,5);
        expect(check({ ...following, firstFrame: 4, early: undefined }))
            .toMatchObject({ kind: 'haraka', word: 1, unit: 1 });
    });

    it('checks a confirmed closing consonant on the final packet', () => {
        const ending = [2,31,15,32,22,33,27];
        const sound = makeChunk([...ending.slice(0,-1),29], ending.length);
        const check = createLivePronunciation(pronunciationSites(ending, 1));
        expect(check(sound)).toBeUndefined();
        expect(check(sound,1,true)).toMatchObject({ kind:'letter', word:1, expected:27, heard:29 });
    });

    it('still finds a wrong vowel after several stopped words changed the phonetic offset', () => {
        const stoppedWords = [22,33,24,31,1,7,31,6,33,1,10,31,11,33,1,25,31,14,33,1,2,31,18,31,13,31,17];
        const observed = [22,33,24,7,31,6,10,31,11,25,31,14,2,32,18,31,13,31,17];
        expect(createLivePronunciation(pronunciationSites(stoppedWords,1))(makeChunk(observed,observed.length)))
            .toMatchObject({ kind:'haraka', word:5, expected:31, heard:32 });
        const clean = observed.map((id,i)=>i===13?31:id);
        expect(createLivePronunciation(pronunciationSites(stoppedWords,1))(makeChunk(clean,clean.length))).toBeUndefined();
    });

    it('can confirm a missing internal vowel after returning to live recitation', () => {
        const opening = [23,33,21,33,28,31,26,1,2,31,7,31,9];
        const omitted = [23,33,21,33,28,31,26,2,7,31,9];
        const sites = pronunciationSites(opening,1);
        const sample = makeChunk(omitted,omitted.length);
        // Preserve the alternative vowel between the two audible consonants
        // for the disagreement case.
        const early = Array.from(sample.early!.values);
        early[(8*2-1)*38+31]=-.1;
        expect(createLivePronunciation(sites)(sample,1,true))
            .toMatchObject({kind:'haraka', check:'vowel_del', word:2, unit:8, expected:31});
        expect(createLivePronunciation(sites)({...sample,early:{...sample.early!,values:early}},1,true)).toBeUndefined();
        const stopped = pronunciationSites([23,33,21,33,28,31,26,1,2,31,7,31,9,33],1);
        const joined = makeChunk([23,33,21,33,28,31,26,2,31,7,31,9],12);
        expect(createLivePronunciation(stopped)(joined,1,true)).toBeUndefined();
    });
    it('catches whole-word / multi-consonant substitution even with a prefix wasl shift', () => {
        // Modeled on Al-Ma'un 107:2: [w1: ف ذ ل ك] [w2: ل ذ ي] [w3: ي د ع] [w4: ل ي ت م]
        const units = [21,31,10,34,24,32,23,31, 1, 24,31,10,35, 1, 29,31,9,33,19,33, 1, 24,29,31,4,35,25,31];
        const sites = pronunciationSites(units, 1);
        // Reciter inserts an extra hamzat-al-wasl before w2 AND substitutes w3 (يَحُضُّ: 29,31,7,33,16,33) for يَدُعُّ (29,31,9,33,19,33)
        const substituted = [21,31,10,34,24,32,23,31, 2,31, 24,31,10,35, 29,31,7,33,16,33, 24,29,31,4,35,25,31];
        expect(createLivePronunciation(sites)(makeChunk(substituted, substituted.length)))
            .toMatchObject({ kind: 'letter', check: 'cons_sub', word: 3, expected: 9, heard: 7 });
        // Clean recitation with the same extra hamza must NOT false-flag
        const cleanWithWasl = [21,31,10,34,24,32,23,31, 2,31, 24,31,10,35, 29,31,9,33,19,33, 24,29,31,4,35,25,31];
        expect(createLivePronunciation(sites)(makeChunk(cleanWithWasl, cleanWithWasl.length))).toBeUndefined();
    });

    it('catches whole-word substitution before a short final word (Ash-Sharh 94:5)', () => {
        // فَإِنَّ مَعَ ٱلْعُسْرِ يُسْرًا
        const units = [21,31,2,32,26,31, 1, 25,31,19,31, 1, 24,19,33,13,11,32, 1, 29,33,13,11,34];
        const sites = pronunciationSites(units, 1);
        // Reciter substitutes ظَهْرَكَ (18,31,27,11,31,23,31) for ٱلْعُسْرِ (24,19,33,13,11,32), even with soft final ر
        const wrong = [21,31,2,32,26,31, 25,31,19,31, 18,31,27,11,31,23,31, 29,33,13,11,34];
        const chunk = makeChunk(wrong, wrong.length);
        chunk.sounds[chunk.sounds.length - 2].confidence = 0.6; // soft final ر of يُسْرًا
        expect(createLivePronunciation(sites)(chunk))
            .toMatchObject({ kind: 'letter', check: 'cons_sub', word: 3, expected: 24, heard: 18 });
    });
});


describe('strictMultiWordOmission (Maître Coranique)', () => {
    // 5-word verse modeled on Al-Qadr Ayah 1: [w1: 2,26] [w2: 2,26,12,24,26,27] [w3: 21 (1-consonant فِي)] [w4: 24,29,24,4] [w5: 24,22,9,11]
    const alQadr1 = pronunciationReference([2,32,26,34, 1, 2,31,26,12,31,24,26,34,27,33, 1, 21,35, 1, 24,31,29,24,31,4,32, 1, 24,22,31,9,11,32], 1);

    it('detects skipping a 1-consonant word like فِي', () => {
        // Speak w1, w2, SKIP w3 (فِي), speak w4, w5
        const skippedFi = [2,26, 2,26,12,24,26,27, 24,29,24,4, 24,22,9,11];
        const stable = makeChunk(skippedFi, skippedFi.length).sounds;
        expect(strictMultiWordOmission(alQadr1, stable)).toEqual({ word: 3, incomplete: false });
    });

    it('detects skipping 2 consecutive words', () => {
        // Speak w1, SKIP w2 & w3, jump straight to w4 & w5
        const skippedTwo = [2,26, 24,29,24,4, 24,22,9,11];
        const stable = makeChunk(skippedTwo, skippedTwo.length).sounds;
        expect(strictMultiWordOmission(alQadr1, stable)).toEqual({ word: 2, incomplete: false });
    });

    it('detects skipping a 1-consonant particle (عَن) even when the opening hamza was dropped', () => {
        // Modeled on Al-Ma'un 107:5: الَّذِينَ هُمْ عَن صَلَاتِهِمْ سَاهُونَ
        const maun5 = pronunciationReference([
            2,31,24,31,10,35,26,31, 1,
            27,33,25, 1,
            19,31,30, 1,
            15,31,24,34,4,32,27,32,25, 1,
            13,34,27,36,26,
        ], 1);
        // Opening hamza (2) dropped + عَن (19) skipped
        const skippedAn = [24,10,26, 27,25, 15,24,4,27,25, 13,27,26];
        expect(strictMultiWordOmission(maun5, makeChunk(skippedAn, skippedAn.length).sounds))
            .toEqual({ word: 3, incomplete: false });
        // Opening hamza (2) dropped, but عَن (19) IS spoken -> must NOT false-flag
        const cleanDroppedHamza = [24,10,26, 27,25, 19, 15,24,4,27,25, 13,27,26];
        expect(strictMultiWordOmission(maun5, makeChunk(cleanDroppedHamza, cleanDroppedHamza.length).sounds))
            .toBeUndefined();
    });

    it('detects skipping a middle word (يَوْمِ) when the next word starts with an articulated hamzat-al-wasl (ٱلدِّينِ)', () => {
        // Modeled on Al-Fatihah 1:4: مَالِكِ يَوْمِ ٱلدِّينِ
        const fatiha4 = pronunciationReference([25,34,24,32,23,32, 1, 29,31,28,25,32, 1, 9,35,26], 1);
        // Reciter skips يَوْمِ and pronounces ٱلدِّينِ with leading hamza (2)
        const skippedYawmi = [25,24,23, 2, 9,26];
        expect(strictMultiWordOmission(fatiha4, makeChunk(skippedYawmi, skippedYawmi.length).sounds))
            .toEqual({ word: 2, incomplete: false });
        // Clean recitation must NOT false-flag
        const cleanFatiha4 = [25,24,23, 29,28,25, 9,26];
        expect(strictMultiWordOmission(fatiha4, makeChunk(cleanFatiha4, cleanFatiha4.length).sounds))
            .toBeUndefined();
    });

    it('does not false-flag a clean recitation', () => {
        const clean = makeChunk(alQadr1.phonemes, alQadr1.phonemes.length).sounds;
        expect(strictMultiWordOmission(alQadr1, clean)).toBeUndefined();
    });

    it('detects hesitating on a word (starting 1-2 consonants then pausing and skipping to the next word)', () => {
        // Al-Qadr 97:1: [w1: 2,26] [w2: 2,26,12,24,26,27] [w3: 21] [w4: 24,29,24,4] [w5: 24,22,9,11]
        // Learner says w1, starts w2 with [2, 26], hesitates 600ms, then skips w2+w3 and jumps to w4 [24, 29, 24, 4]
        const seq = [2, 26, 2, 26, 24, 29, 24, 4];
        const sounds = seq.map((id, i) => ({
            id,
            firstMs: i * 100 + (i >= 4 ? 600 : 0),
            lastMs: i * 100 + 60 + (i >= 4 ? 600 : 0),
            confidence: 0.74,
        }));
        expect(strictMultiWordOmission(alQadr1, sounds)).toEqual({ word: 2, incomplete: true });
    });

    it('detects skipping a word after pausing and repeating the preceding word', () => {
        // Al-Humazah 104:1: [w1: 28,29,24] [w2: 24,23,24] [w3: 27,25,12,4] [w4: 24,25,12,4]
        const humazah1 = pronunciationReference([
            28,31,29,24,33, 1,
            24,32,23,33,24,32, 1,
            27,33,25,31,12,31,4,32, 1,
            24,33,25,31,12,31,4,32,
        ], 1);
        // Says w1, pauses 900ms, repeats w1, hesitates on w2 [24], pauses 600ms, skips w2 -> says w3 + w4
        const seq = [28,29,24, 28,29,24, 24, 27,25,12,4, 24,25,12,4];
        const sounds = seq.map((id, i) => {
            const extraPause = (i >= 3 ? 900 : 0) + (i >= 7 ? 600 : 0);
            return { id, firstMs: i * 100 + extraPause, lastMs: i * 100 + 60 + extraPause, confidence: 0.72 };
        });
        expect(strictMultiWordOmission(humazah1, sounds)).toEqual({ word: 2, incomplete: true });

        // Clean mid-verse breath pause (1s after w2 with 1 soft consonant) must NOT false-flag
        const cleanBreath = [28,29,24, 24,23,24, 27,25,12,4, 24,25,12,4];
        const breathSounds = cleanBreath.map((id, i) => {
            const extraPause = i >= 6 ? 1000 : 0;
            return { id, firstMs: i * 100 + extraPause, lastMs: i * 100 + 60 + extraPause, confidence: i === 5 ? 0.62 : 0.85 };
        });
        expect(strictMultiWordOmission(humazah1, breathSounds)).toBeUndefined();
    });

    it('skips Basmala before a 1-word verse 1 like Al-Asr (وَٱلْعَصْرِ)', () => {
        // Modeled on Al-Asr 103:1: وَٱلْعَصْرِ -> consonants [28, 24, 19, 15, 11]
        const alAsr1 = pronunciationReference([28, 31, 24, 19, 31, 15, 11, 32], 1);
        const basmala = [3, 32, 13, 25, 32, 24, 34, 27, 32, 11, 31, 7, 25, 34, 26, 32, 11, 31, 7, 35, 25];
        const verse1 = [28, 31, 24, 19, 31, 15, 11, 32];
        const sounds = [...basmala, ...verse1].map((id, i) => ({
            id,
            firstMs: i * 160 + (i >= basmala.length ? 300 : 0),
            lastMs: i * 160 + 100 + (i >= basmala.length ? 300 : 0),
            confidence: 0.95,
        }));
        expect(pronunciationOnset(alAsr1, sounds, sounds.length, true)).toBe(basmala.length);
        // Without Basmala, offset stays 0
        const direct = verse1.map((id, i) => ({ id, firstMs: i * 120, lastMs: i * 120 + 80, confidence: 0.95 }));
        expect(pronunciationOnset(alAsr1, direct, direct.length, true)).toBe(0);
    });

    it('detects skipping word 1 of a 2-word verse (Al-Fatiha 1:3) and trailing-word silence omission (Al-Qadr 97:5)', () => {
        const fatiha3 = pronunciationReference([2, 11, 7, 25, 26, 1, 11, 7, 25], 1);
        expect(wordOmission(fatiha3, makeChunk([11, 7, 25], 3).sounds)).toEqual({ word: 1, incomplete: false });
        expect(wordOmission(fatiha3, makeChunk(fatiha3.phonemes, fatiha3.phonemes.length).sounds)).toBeUndefined();

        const qadr5 = pronunciationReference([13, 24, 25, 1, 27, 29, 1, 7, 4, 1, 25, 17, 24, 19, 1, 24, 21, 6, 11], 1);
        expect(omittedTrailingWordAtSilence(qadr5, makeChunk(qadr5.phonemes.slice(0, 11), 11).sounds)).toBe(5);
        expect(omittedTrailingWordAtSilence(qadr5, makeChunk(qadr5.phonemes, qadr5.phonemes.length).sounds)).toBeUndefined();
        expect(omittedTrailingWordAtSilence(qadr5, makeChunk(qadr5.phonemes.slice(0, 7), 7).sounds)).toBeUndefined();
    });

    it('detects mid-verse word omission under long-verse drift and realistic 0.80 mic confidence (Pass 3)', () => {
        const baqara3 = pronunciationReference([
            2, 24, 10, 26, 1, 29, 2, 25, 26, 26, 1, 3, 24, 20, 29, 3, 1, 28, 29, 22, 25, 26, 1, 15, 24, 4, 1, 28, 25, 25, 1, 11, 12, 22, 26, 27, 25,
        ], 1);
        const toSounds = (ids: number[]) => ids.map((id, i) => ({
            id, firstMs: i * 80, lastMs: i * 80 + 45, confidence: 0.80,
        }));
        const driftedSkip = toSounds([24, 10, 26, 29, 25, 26, 26, 3, 24, 20, 29, 3, 28, 29, 22, 25, 26, 28, 25, 25, 11, 12, 22, 26, 27, 25]);
        expect(strictMultiWordOmission(baqara3, driftedSkip)).toEqual({ word: 5, incomplete: false });
        const driftedIntact = toSounds([24, 10, 26, 29, 25, 26, 26, 3, 24, 20, 29, 3, 28, 29, 22, 25, 26, 15, 24, 4, 28, 25, 25, 11, 12, 22, 26, 27, 25]);
        expect(strictMultiWordOmission(baqara3, driftedIntact)).toBeUndefined();
    });
});
