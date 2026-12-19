import { describe, expect, it } from 'vitest';
import { pronunciationSites, type HeardSound } from './pronunciationLive';
import { changedVowelOnRepeat, matchRepeatedWord, wordPractice } from './pronunciationWord';

const units = [4, 31, 26, 31, 12, 31, 24, 33, 1, 24, 25, 31, 24, 34, 2, 32, 23, 31, 4, 33, 1, 28, 31, 11, 36, 7, 33];
const sites = pronunciationSites(units, 1);
const ending = sites.find(site => site.word === 2 && site.id === 4)!;
const finding = { kind: 'letter', check: 'cons_sub', ...ending, expected: 4, heard: 5, experimental: false } as const;
const isolated = [2, 31, 24, 25, 31, 24, 34, 2, 32, 23, 31, 4, 33];
const sounds = (ids: number[], confidence = .99): HeardSound[] => ids.map((id, i) => ({
    id, confidence, firstMs: i * 70, lastMs: i * 70 + 45,
}));

describe('isolated word repetition', () => {
    it('can isolate the entire missing word after a detached utterance but not a weak or changed vowel', () => {
        const practice = wordPractice(pronunciationSites([24,34],1), {kind:'word',word:1}, 'لَا')!;
        function retry(gap: number, last=34, score=.99) {
            const take = sounds([32,13,32,4,31,4,3,24,24,last]);
            for (const phone of take.slice(8)) { phone.firstMs+=gap; phone.lastMs+=gap; }
            take[9].confidence=score;
            return matchRepeatedWord(practice,take,1,true);
        }
        expect(retry(480)).toMatchObject({status:'matched',first:8,consumed:10});
        for (const result of [retry(40), retry(480,35), retry(480,34,.60)]) expect(result.status).not.toBe('matched');
    });
    it('reassesses the same word after an omission, a wrong vowel and a prolonged vowel', () => {
        const word = pronunciationSites([22,33,24],1);
        const mistake = changedVowelOnRepeat(word,sounds([22,31,24]),{kind:'word'})!;
        expect(mistake).toMatchObject({kind:'haraka',expected:33,heard:31,unit:1});
        const held = sounds([22,36,24]);
        held[1].lastMs = 270;
        held[2] = {...held[2],firstMs:280,lastMs:340};
        const duration = changedVowelOnRepeat(word,held,mistake)!;
        expect(duration).toMatchObject({check:'short_to_long',unit:1});
        expect(changedVowelOnRepeat(word,sounds([22,33,24]),duration)).toBeUndefined();
        const retry = wordPractice(word,duration,'قُلْ')!;
        expect(matchRepeatedWord(retry,sounds([22,33,24]),1,true)).toMatchObject({status:'matched',consumed:3});
    });

    it('recognises a repaired consonant and identifies a new internal vowel at a stop', () => {
        const word = pronunciationSites([2,31,7,31,9,33,30],1);
        const first = { ...finding, unit:0, word:1, expected:2, heard:28 };
        const attempt = sounds([2,32,7,31,9]);
        expect(changedVowelOnRepeat(word,attempt,first)).toMatchObject({check:'vowel_sub',unit:1,heard:32});
        attempt[0].confidence = .57;
        expect(changedVowelOnRepeat(word,attempt,first)).toBeUndefined();
        expect(changedVowelOnRepeat(word,sounds([28,32,7,31,9]),first)).toBeUndefined();
    });

    it('identifies a new onset vowel on a partial repetition only with acoustic corroboration', () => {
        const word = pronunciationSites([2,31,7,31,9],1);
        const first = { ...finding, unit:0, word:1, expected:2, heard:28 };
        const attempt = sounds([2,32,31]);
        expect(changedVowelOnRepeat(word,attempt,first,() => false)).toBeUndefined();
        expect(changedVowelOnRepeat(word,attempt,first,(target,heard) => target === 31 && heard.id === 32))
            .toMatchObject({kind:'haraka', unit:1, expected:31, heard:32});
    });

    it('avoids diagnosing an uncertain vowel, a short decoder stretch or a pause ending', () => {
        const word = pronunciationSites([22,33,24,31],1);
        for (const take of [sounds([22,31,24],.5),sounds([22,36,24]),sounds([22,33,24,32]),sounds([22,33,24])]) {
            expect(changedVowelOnRepeat(word,take,{kind:'word'})).toBeUndefined();
        }
    });
    const practice = wordPractice(sites, finding, 'ٱلْمَلَـٰٓئِكَةُ')!;

    it('validates the whole word including the article as spoken in the long-press recording', () => {
        expect(matchRepeatedWord(practice, sounds(isolated.slice(0, -2)), 1)).toEqual({ status: 'waiting' });
        expect(matchRepeatedWord(practice, sounds(isolated), 1)).toEqual({ status:'waiting' });
        expect(matchRepeatedWord(practice, sounds(isolated), 1, true)).toMatchObject({ status:'matched',consumed:13,focus:{id:4} });
        expect(matchRepeatedWord(practice, sounds(isolated, .68), 1, true)).toEqual({ status: 'unclear' });
    });

    it('leaves the following words in the same take, including raw separator offsets', () => {
        const joined = sounds([...isolated, 1, 28, 31, 11]);
        const result = matchRepeatedWord(practice, joined, 1);
        expect(result).toMatchObject({ status: 'matched', consumed: 13 });
        if (result.status === 'matched') {
            expect(joined.slice(result.consumed).map(sound => sound.id)).toEqual([1, 28, 31, 11]);
        }
    });

    it('rechecks the whole word after a detached glottal sound without losing the next word', () => {
        const reference = pronunciationSites([8,31,24,31,22,31,1,24,25,31],1);
        const practice = wordPractice(reference,{ kind:'haraka', check:'vowel_sub', word:1, unit:1,
            expected:31, heard:33, experimental:false },'خَلَقَ')!;
        const detached = { id:2, firstMs:400, lastMs:400, confidence:.99 };
        const word = sounds([8,31,24,31,22,31,24,25]).map(sound => ({
            ...sound, firstMs:sound.firstMs+640, lastMs:sound.lastMs+640,
        }));
        expect(matchRepeatedWord(practice,[detached,...word],1))
            .toMatchObject({ status:'matched', first:1, consumed:7, focus:{ id:31 } });
        const unchanged = word.map((sound,index) => index===1 ? { ...sound, id:33 } : sound);
        expect(matchRepeatedWord(practice,[detached,...unchanged],1,true)).toEqual({ status:'repeat' });
        expect(matchRepeatedWord(practice,[{ ...detached, firstMs:590, lastMs:620 },...word],1))
            .toEqual({ status:'waiting' });
        const syllable = [{ id:24, firstMs:180, lastMs:180, confidence:.99 },
            { id:34, firstMs:220, lastMs:220, confidence:.99 }];
        expect(matchRepeatedWord(practice,[...syllable,...word],1))
            .toMatchObject({ status:'matched', first:2, consumed:8, focus:{ id:31 } });
        expect(matchRepeatedWord(practice,[...syllable,...unchanged],1,true)).toEqual({ status:'repeat' });
    });

    it('locates the corrected qalqala when the previous word only retains its ending', () => {
        const reference = pronunciationSites([24,31,25,1,29,31,24,32,9,1,28,31,24,31,25],1);
        const practice = wordPractice(reference,{ kind:'qalqalah', check:'qalqalah', word:2, unit:7,
            expected:9, experimental:true },'يَلِدْ','وَلَمْ',[],() => 'لَمْ')!;
        const continued = [31,25,29,31,24,32,9,28,31];
        expect(matchRepeatedWord(practice,sounds(continued),1)).toMatchObject({
            status:'matched', first:2, consumed:7, focus:{ id:9 },
        });
        const differentLetter = continued.map((id,index) => index===6 ? 8 : id);
        expect(matchRepeatedWord(practice,sounds(differentLetter),1).status).toBe('waiting');
        const clipped = [25,29,31,24,32,9,28,31];
        expect(matchRepeatedWord(practice,sounds(clipped),1)).toMatchObject({
            status:'matched', first:1, consumed:6, focus:{ id:9 },
        });
        expect(matchRepeatedWord(practice,sounds(clipped.slice(0,-1)),1)).toEqual({status:'waiting'});
        expect(matchRepeatedWord(practice,sounds(clipped.map((id,index)=>index===5?8:id)),1)).toEqual({status:'waiting'});
        const briefMislabeledVowel = sounds([29,34,24,32,9,28,31]);
        expect(matchRepeatedWord(practice,briefMislabeledVowel,1)).toMatchObject({status:'matched',consumed:5,focus:{id:9}});
        const sustained = briefMislabeledVowel.map((sound,index)=>index>=2
            ? {...sound,firstMs:sound.firstMs+160,lastMs:sound.lastMs+160} : sound);
        expect(matchRepeatedWord(practice,sustained,1)).toEqual({status:'waiting'});
    });

    it('validates the corrected word even if the next word starts with a new mistake', () => {
        expect(matchRepeatedWord(practice, sounds([...isolated, 1, 23, 32, 11]), 1))
            .toMatchObject({ status: 'matched', consumed: isolated.length });
        expect(matchRepeatedWord(practice, sounds([...isolated.slice(0, -1), 23, 32, 11]), 1))
            .toEqual({ status: 'waiting' });
    });

    it('requests a new attempt on a clear substitution without advancing on silence', () => {
        const wrong = [...isolated.slice(0, -2), 5, 33];
        expect(matchRepeatedWord(practice, sounds(wrong), 1)).toEqual({ status: 'waiting' });
        expect(matchRepeatedWord(practice, sounds(wrong), 1, true)).toEqual({ status: 'repeat' });
        expect(matchRepeatedWord(practice, [], 1, true)).toEqual({ status: 'unclear' });
    });

    it('allows a pause after the same correct letter while checking a targeted final vowel', () => {
        expect(matchRepeatedWord(practice, sounds(isolated.slice(0, -1)), 1, true)).toMatchObject({ status: 'matched', consumed: 12 });
        const vowel = wordPractice(sites, { ...finding, kind: 'haraka', check: 'vowel_sub', unit: ending.unit + 1,
            expected: 33, heard: 31 }, 'ٱلْمَلَـٰٓئِكَةُ')!;
        expect(matchRepeatedWord(vowel, sounds(isolated.slice(0, -1)), 1, true)).toEqual({ status: 'unclear' });
    });

    it('rehearses the complete omitted word and asks for another attempt after a different word', () => {
        const omitted = wordPractice(sites, { kind: 'word', word: 2 }, 'ٱلْمَلَـٰٓئِكَةُ')!;
        expect(matchRepeatedWord(omitted, sounds(isolated.slice(0, -1)), 1, true)).toEqual({ status: 'matched', first:0, consumed:12 });
        const wrong = isolated.map((id, i) => i === 3 ? 26 : id);
        expect(matchRepeatedWord(omitted, sounds(wrong), 1, true)).toEqual({ status: 'repeat' });
        expect(matchRepeatedWord(omitted, sounds(wrong, .7), 1, true)).toEqual({ status: 'unclear' });
    });

    it('accepts a pronounced ʿiwaḍ at a stop on a final alif', () => {
        const huda=wordPractice(pronunciationSites([27,33,9,31,1,24,32,25],1),{ kind:'word',word:1 },'هُدًۭى')!;
        expect(matchRepeatedWord(huda,sounds([27,33,9,34]),1)).toEqual({ status:'waiting' });
        expect(matchRepeatedWord(huda,sounds([27,33,9,34]),1,true)).toMatchObject({ status:'matched',consumed:4 });
    });

    it('validates a repeated word inside the preceding phrase and leaves the next mistake for the live check', ()=>{
        const contextual=wordPractice(sites,finding,'ٱلْمَلَـٰٓئِكَةُ','',undefined,()=>'تَنَزَّلُ')!;
        const lead=units.slice(0,units.indexOf(1));
        const joined=[...lead,...isolated.slice(2)];
        expect(matchRepeatedWord(contextual,sounds([...joined,23,32,11]),1))
            .toMatchObject({ status:'matched',first:lead.length,consumed:joined.length,focus:{id:4} });
        const wrong=[...joined.slice(0,-2),5,33];
        expect(matchRepeatedWord(contextual,sounds(wrong),1,true)).toEqual({ status:'repeat' });
        expect(matchRepeatedWord(contextual,sounds([...lead,24,25]),1,true)).toEqual({ status:'unclear' });
    });

    it('can confirm a full repeat in context after unrelated audio before the verse', () => {
        const reference = pronunciationSites([4,31,3,34,11,31,23,31,1,24,31,10,35,1,
            3,32,29,31,9,32,27,32,1,19,31,24,34,1,23,33,24,32],1);
        const practice = wordPractice(reference,{kind:'word',word:4},'عَلَىٰ','كُلِّ',[],()=> '')!;
        const recited = sounds(reference.map(site=>site.id)).map(sound => ({
            ...sound, firstMs:sound.firstMs+550, lastMs:sound.lastMs+550,
        }));
        const noise = sounds([21,31]);
        expect(matchRepeatedWord(practice,[...noise,...recited],1))
            .toMatchObject({status:'matched',first:22,consumed:26});
        expect(matchRepeatedWord(practice,[...noise,...recited.filter((_,index)=>index!==20)],1,true).status)
            .not.toBe('matched');
    });

    it('can confirm the word after detached sound that shares the first two phones with a contextual form', () => {
        const reference = pronunciationSites([4,31,3,34,11,31,23,31,1,24,31,10,35,1,3,32,29,31,9,32,27,32,1,24,25,33,24,23,33],1);
        const practice = wordPractice(reference,{kind:'word',word:3},'بِيَدِهِ','ٱلْمُلْكُ',[],
            word=>word===2?'ٱلَّذِي':'تَبَارَكَ')!;
        const word = sounds(reference.map(site=>site.id)).map(sound => ({
            ...sound, firstMs:sound.firstMs+950, lastMs:sound.lastMs+950,
        }));
        const noise = sounds([2,31,31,4,32,14]);
        expect(matchRepeatedWord(practice,[...noise,...word],1))
            .toMatchObject({status:'matched',first:18,consumed:26});
        expect(matchRepeatedWord(practice,[...noise,...word.filter((_,index)=>index!==16)],1,true).status)
            .not.toBe('matched');
    });

    it('can rejoin a full correction when the preceding word loses its leading hamza', () => {
        const contextual = wordPractice(pronunciationSites([24,34,27,33,1,2,31,7,31,9],1),
            {kind:'word',word:2}, 'أَحَدْ', '', [], ()=>'ٱللَّهُ')!;
        const lead=[31,24,34,27,33];
        const word=[2,31,7,31,9];
        expect(matchRepeatedWord(contextual,sounds([...lead,...word,2]),1))
            .toMatchObject({status:'matched',first:5,consumed:10});
        expect(matchRepeatedWord(contextual,sounds([...lead,...word.slice(1),2]),1,true).status)
            .not.toBe('matched');
    });

    it('can verify a word with an article when the decoder clips its onset at microphone start', () => {
        const reference=pronunciationSites([24,34,27,33,1,2,31,7,31,9],1);
        const article=wordPractice(reference,{kind:'word',word:1},'ٱللَّهُ','أَحَدْ')!;
        expect(matchRepeatedWord(article,sounds([31,24,34,27,33,2,31]),1))
            .toMatchObject({status:'matched',first:0,consumed:5});
        const hardHamza=wordPractice(reference,{kind:'word',word:2},'أَحَدْ')!;
        expect(matchRepeatedWord(hardHamza,sounds([31,7,31,9]),1,true).status).not.toBe('matched');
    });

    it('rechecks the corrected vowel even if the decoder lengthens a vowel in the preceding word', () => {
        const reference = pronunciationSites([23,33,21,33,28,31,26,1,2,31,7,31,9],1);
        const practice = wordPractice(reference,{kind:'haraka',check:'vowel_sub',word:2,unit:8,
            expected:31,heard:32,experimental:false},'أَحَدْ','',[],()=> 'كُفُوًا')!;
        const preceding=[23,33,21,36,28,31,26];
        expect(matchRepeatedWord(practice,sounds([...preceding,2,31,7,31,9]),1,true))
            .toMatchObject({status:'matched',first:7,consumed:12,focus:{id:31}});
        expect(matchRepeatedWord(practice,sounds([...preceding,2,32,7,31,9]),1,true)).toEqual({status:'repeat'});
    });

    it('can validate the Al-Mulk word after a clipped decode when Tilawa independently recognises it',()=>{
        const reference=pronunciationSites([3,32,29,31,9,32,27,32,1,24,25,33,24,23,33],1);
        const repeat=wordPractice(reference,{kind:'word',word:1},'بِيَدِهِ','ٱلْمُلْكُ')!;
        const imperfect=[24,32,29,31,9,27,32];
        const heard=sounds([...imperfect,24,25,33,24]);
        expect(matchRepeatedWord(repeat,heard,1)).toEqual({status:'waiting'});
        expect(matchRepeatedWord(repeat,heard,1,false,true)).toMatchObject({status:'matched',first:0,consumed:7});
        expect(matchRepeatedWord(repeat,sounds([...imperfect,24]),1,false,true)).toEqual({status:'waiting'});
        const wrong=sounds([24,32,29,31,10,27,32,24,25,33,24]);
        expect(matchRepeatedWord(repeat,wrong,1,false,true)).toEqual({status:'waiting'});

        const vowel=wordPractice(reference,{kind:'haraka',check:'vowel_sub',word:1,unit:3,
            expected:31,heard:32,experimental:false},'بِيَدِهِ','ٱلْمُلْكُ')!;
        expect(matchRepeatedWord(vowel,heard,1,false,true)).toEqual({status:'waiting'});
    });

    it('identifies an omitted word spoken alone when only its first short frame was mislabelled', () => {
        const units=[3,32,29,31,9,32,27,32,1,24,25,33,24,23,33];
        const reference=pronunciationSites(units,1);
        const omitted=wordPractice(reference,{kind:'word',word:1},'بِيَدِهِ','ٱلْمُلْكُ')!;
        // The Duo reported this onset when playing the correctly pronounced
        // isolated word through the Mac's speakers.
        const native=sounds([24,32,29,31,9,32,27,32]);
        native[0].lastMs=native[0].firstMs;
        expect(matchRepeatedWord(omitted,native,1)).toEqual({status:'waiting'});
        expect(matchRepeatedWord(omitted,native,1,true)).toMatchObject({status:'matched',first:0,consumed:8});
        expect(matchRepeatedWord(omitted,native.slice(0,-1),1,true)).toMatchObject({status:'matched',consumed:7});
        expect(matchRepeatedWord(omitted,native.slice(0,-2),1,true).status).not.toBe('matched');
        const wrongVowel=native.map((sound,index)=>index===3 ? {...sound,id:33} : sound);
        const sustainedOnset=native.map((sound,index)=>index===0 ? {...sound,lastMs:80} : sound);
        expect(matchRepeatedWord(omitted,wrongVowel,1,true).status).not.toBe('matched');
        expect(matchRepeatedWord(omitted,sustainedOnset,1,true).status).not.toBe('matched');

        const alternate=pronunciationSites([...units,1,...native.map(sound=>sound.id)],1);
        const competing=wordPractice(alternate,{kind:'word',word:1},'بِيَدِهِ')!;
        expect(matchRepeatedWord(competing,native,1,true).status).not.toBe('matched');

        const letter=wordPractice(reference,{kind:'letter',check:'cons_sub',word:1,unit:0,
            expected:3,heard:24,experimental:false},'بِيَدِهِ')!;
        expect(matchRepeatedWord(letter,native,1,true)).toEqual({status:'repeat'});
    });

    it('validates the repeated Fatir word when the decoder drops its final nasal at the join', () => {
        const reference = pronunciationSites([24,31,27,33,25,1,19,31,10,34,3,33,30,1,14,31,9,35,9,33],1);
        const practice = wordPractice(reference,{kind:'word',word:2},'عَذَابٌ','شَدِيدٌ',[],()=> 'لَهُمْ')!;
        const repeated = [24,31,27,33,25,19,31,10,34,3,33];
        expect(matchRepeatedWord(practice,sounds(repeated),1,true)).toEqual({status:'unclear'});
        expect(matchRepeatedWord(practice,sounds([...repeated,14]),1)).toEqual({status:'waiting'});
        expect(matchRepeatedWord(practice,sounds([...repeated,14,31,9,35,9]),1))
            .toMatchObject({status:'matched',first:5,consumed:11});
        const wrongWord = repeated.map((id,index)=>index===7?11:id);
        expect(matchRepeatedWord(practice,sounds([...wrongWord,14,31,9]),1).status).toBe('waiting');
    });

    it('validates an isolated nūn sākinah word (عَن) pronounced with clear ن instead of ikhfāʾ', () => {
        const reference = pronunciationSites([2,31,24,31,10,35,26,31,1,27,33,25,1,19,31,30,1,15,31,24,34,4,32,27,32,25], 1);
        const practice = wordPractice(reference, { kind: 'word', word: 3 }, 'عَن', 'صَلَاتِهِمْ')!;
        expect(matchRepeatedWord(practice, sounds([19, 31, 26]), 1, true))
            .toMatchObject({ status: 'matched', first: 0, consumed: 3 });
        expect(matchRepeatedWord(practice, sounds([19, 31, 30, 15, 31]), 1))
            .toMatchObject({ status: 'matched', first: 0, consumed: 3 });
    });
});
