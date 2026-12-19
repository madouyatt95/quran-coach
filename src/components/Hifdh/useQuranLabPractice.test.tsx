// @vitest-environment jsdom

import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PronunciationChunk } from './pronunciationLive';
import type { TajwidCoachOptions } from './pronunciationTiming';
import type { VoiceEvent } from './quranLabPracticeEngine';
import { scoreQuranLabTake, type QuranLabDiagnosis } from '../../lib/quranLabFeedback';
import type { QuranLabWorkerInput } from '../../lib/quranLabPracticeWorker';
import { useQuranLabPractice } from './useQuranLabPractice';

const engine = vi.hoisted(() => ({ listen: vi.fn() }));
const references = [
    { units: [22,33,24,1,27,33,28,31,1,24,34,27,33,1,2,31,7,31,9], wordCount: 4 },
    { units: [2,31,24,34,27,33,1,15,31,25,31,9], wordCount: 2 },
];
const words = [
    ['قُلْ','هُوَ','ٱللَّهُ','أَحَدٌ'],
    ['ٱللَّهُ','ٱلصَّمَدُ'],
];
vi.mock('./quranLabPracticeEngine', () => ({
    pronunciationAvailable: true,
    traceQuranLab: () => {},
    connectQuranLab: async () => ({
        download: async () => {},
        warm: async () => ({
            context: 'test', wordBar: 1, tokenName: (unit: number) => String(unit),
            calibration: { classes:['vowel_del'], contexts:{test:{
                qalqalah:{status:'experimental',tau:.4},
                fusion:{heads:['log_probs','inter1_log_probs'],a:{default:.8},clip:[-30,30],inter1_prep:'word bar merged into blank'},
                sites:{vowel_del:{status:'validated',thresholds:{strict:4}}},
            }} },
            reference: async (_surah: number, verse: number) => references[verse - 1],
            listen: engine.listen,
        }),
    }),
}));

type Capture = {
    chunk: (chunk: PronunciationChunk) => void;
    event: (event: VoiceEvent) => void;
    finalChunk?: PronunciationChunk;
};
let captures: Capture[];
let practice: ReturnType<typeof useQuranLabPractice>;
let currentAyah: number;
let root: Root;
let host: HTMLDivElement;

const recall = { heard: vi.fn(), rewind: vi.fn() };
function Coach({ timingRules, hifdh, end = 2 }: { timingRules?: TajwidCoachOptions; hifdh?: boolean; end?: number }) {
    const [ayah, setAyah] = useState(1);
    currentAyah = ayah;
    practice = useQuranLabPractice({
        surah: 112, ayah, words: words[ayah - 1], printedWordCount: words[ayah - 1].length,
        timingRules,
        passage: { end, verseWords: verse => words[verse - 1], onVerse: setAyah },
        omissions: hifdh ? 'strict' : 'normal',
        recall: hifdh ? recall : undefined,
    });
    return null;
}

function timedPacket(ids: number[], burst: number): PronunciationChunk {
    const chunk=packet(ids);
    const path=[...ids.flatMap(id=>[id,id,id,id]),...Array<number>(30).fill(0)];
    return { ...chunk, endMs:path.length*20,
        timing:{ frames:path.length, classes:38, values:path.flatMap(id=>Array.from({ length:38 },(_,i)=>i===id?0:-14)) },
        qalqalah:{ frames:path.length, classes:3, values:path.flatMap(()=>[1-burst,burst,0]) },
    };
}

function packet(ids: number[], firstFrame = 0, frames = ids.length * 2): PronunciationChunk {
    return {
        firstFrame, settled: ids.length,
        sounds: ids.map((id, i) => ({ id, firstMs: i * 80, lastMs: i * 80 + 40, confidence: .98 })),
        early: { frames, classes: 38, values: Array.from({ length: frames * 38 }, (_, i) =>
            ids[Math.floor((firstFrame + Math.floor(i / 38)) / 2)] === i % 38 ? -.1 : -7) },
    };
}

beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    captures = [];
    engine.listen.mockImplementation(async (chunk: Capture['chunk'], event: Capture['event']) => {
        const capture: Capture = { chunk, event };
        captures.push(capture);
        return {
            cancel: async () => {},
            extractClip: (from: number, to: number) => [captures.indexOf(capture), from, to].join('/'),
            finish: async () => ({
                sounds: capture.finalChunk?.sounds ?? [],
                heads: { inter1_log_probs: capture.finalChunk?.early },
            }),
        };
    });
    host = document.createElement('div');
    root = createRoot(host);
    await act(async () => { root.render(<Coach/>); });
    await act(async () => { await practice.prepare(); });
    await act(async () => { await practice.start(); });
    expect(practice.status).toBe('listening');
});

afterEach(async () => {
    await act(async () => { root.unmount(); });
    host.remove();
    vi.unstubAllGlobals();
});

const firstVerse = references[0].units.filter(unit => unit !== 1);
const nextVerse = references[1].units.filter(unit => unit !== 1);
const omittedLastWord = () => packet([...firstVerse.slice(0,-5), ...nextVerse]);

describe('Révision du Hifdh', () => {
    async function startReview(word = 1, end = 2) {
        await act(async () => { await practice.cancel(); });
        await act(async () => { root.render(<Coach hifdh end={end}/>); });
        recall.heard.mockClear();
        recall.rewind.mockClear();
        await act(async () => { await practice.start({ printedWord: word }); });
    }

    it('blocks on a missing word, rejects a different word and resumes only after a fresh correct repeat', async () => {
        await startReview();
        const omission = packet([...firstVerse.slice(0, 3), ...firstVerse.slice(7)]);
        await act(async () => captures[1].chunk(packet(firstVerse.slice(0, 3))));
        await act(async () => captures[1].chunk(omission));
        expect(practice.status).toBe('correction');
        expect(practice.correction?.finding).toMatchObject({ kind: 'word', word: 2 });
        expect(recall.rewind).toHaveBeenCalledWith(1, 2, true);
        expect(recall.heard.mock.calls).toEqual([[1, 1, 1, true]]);
        await act(async () => { await practice.start({ fromWord: 2, repeat: practice.correction!.finding }); });
        const wrong = { ...packet(firstVerse.slice(-5)), endMs: 2000 };
        captures[2].finalChunk = wrong;
        await act(async () => captures[2].chunk(wrong));
        expect(practice.status).toBe('correction');
        expect(practice.correction?.finding).toMatchObject({ kind: 'word', word: 2 });
        expect(practice.acceptedWord).toBeNull();
        await act(async () => { await practice.start({ fromWord: 2, repeat: practice.correction!.finding }); });
        await act(async () => captures[3].chunk({ ...packet(firstVerse.slice(3, 7)), endMs: 940 }));
        expect(practice.acceptedWord).toEqual({ verse: 1, word: 2 });
        expect(recall.heard).toHaveBeenLastCalledWith(1, 2, 2, true);
        expect(practice.word).toBe(3);
        expect(currentAyah).toBe(1);
        await act(async () => captures[3].chunk(packet([...firstVerse.slice(3), ...nextVerse])));
        expect(practice.correction).toBeNull();
        expect(currentAyah).toBe(2);
    });

    it('interrupts again when the next omission occurs in the same take after a repair', async () => {
        await startReview();
        await act(async () => captures[1].chunk(packet([...firstVerse.slice(0, 7), ...firstVerse.slice(-5)])));
        expect(practice.correction?.finding).toMatchObject({ kind: 'word', word: 3 });
        await act(async () => { await practice.start({ fromWord: 3, repeat: practice.correction!.finding }); });
        const repaired = [2,31,24,34,27,33];
        await act(async () => captures[2].chunk({ ...packet(repaired), endMs: 1080 }));
        await act(async () => captures[2].chunk(packet([...repaired, ...nextVerse.slice(2)])));
        expect(currentAyah).toBe(1);
        expect(practice.acceptedWord).toEqual({ verse: 1, word: 3 });
        expect(practice.correction?.finding).toMatchObject({ kind: 'word', word: 4 });
        expect(recall.rewind.mock.calls).toEqual([[1, 3, true], [1, 4, true]]);
    });

    it('does not silently leave a missing last word behind at a verse boundary', async () => {
        await startReview();
        await act(async () => captures[1].chunk(omittedLastWord()));
        expect(currentAyah).toBe(1);
        expect(practice.correction?.finding).toMatchObject({ kind: 'word', word: 4 });
        await act(async () => { await practice.start({ fromWord: 4, repeat: practice.correction!.finding }); });
        await act(async () => captures[2].chunk({ ...packet(firstVerse.slice(-5)), endMs: 1150 }));
        expect(currentAyah).toBe(2);
        expect(practice.word).toBe(1);
        expect(recall.heard).toHaveBeenLastCalledWith(1, 4, 4, true);
    });

    it('does not reveal tentative words, earlier words at a selected start or interrupt for a vowel alone', async () => {
        await startReview(2);
        const sample = packet([27,32,28,31,24,34,27,33]);
        await act(async () => captures[1].chunk({ ...sample, settled: 0 }));
        expect(recall.heard).not.toHaveBeenCalled();
        await act(async () => captures[1].chunk(sample));
        expect(recall.heard.mock.calls).toEqual([[1, 2, 3, true]]);
        expect(practice.correction).toBeNull();
    });

    it('waits for the corrected opening word and ignores packets from the canceled microphone', async () => {
        await startReview();
        await act(async () => captures[1].chunk(packet(firstVerse.slice(3))));
        expect(practice.correction?.finding).toMatchObject({ kind: 'word', word: 1 });
        await act(async () => { await practice.start({ fromWord: 1, repeat: practice.correction!.finding }); });
        await act(async () => captures[1].chunk(packet([...firstVerse, ...nextVerse])));
        expect(practice.correction?.finding).toMatchObject({ kind: 'word', word: 1 });
        expect(recall.heard).not.toHaveBeenCalled();
        await act(async () => captures[2].chunk({ ...packet(firstVerse.slice(0, 3)), endMs: 920 }));
        expect(practice.acceptedWord).toEqual({ verse: 1, word: 1 });
        expect(practice.word).toBe(2);
    });

    it('completes a one-verse selection without starting the next verse', async () => {
        await startReview(1, 1);
        captures[1].finalChunk = packet(firstVerse);
        await act(async () => captures[1].event({ type:'ended', reason:'silence' }));
        expect(practice.passageComplete).toBe(true);
        expect(currentAyah).toBe(1);
        expect(recall.heard.mock.calls).toEqual([[1, 1, 4, true]]);
    });
});

describe('corrections in a continuous Quran Lab take', () => {
    it('starts on the next word when the learner dismisses an erroneous signal', async () => {
        await act(async () => captures[0].chunk(packet([22,33,24,27,32,28,31,24,34,27,33])));
        expect(practice.correction?.finding).toMatchObject({ kind:'haraka', word:2 });
        await act(async () => { await practice.start({ fromWord:3, learnerAcceptedWord:2 }); });
        expect(practice).toMatchObject({ status:'listening', resumedAt:3, correction:null, acceptedWord:{verse:1,word:2} });
        await act(async () => captures[1].chunk(packet([24,34,27,33,2,31,7,31,9,...nextVerse])));
        expect(currentAyah).toBe(2);
    });

    it('leaves a verse only once when its last flagged word is dismissed', async () => {
        await act(async () => captures[0].chunk(omittedLastWord()));
        expect(practice.correction?.finding).toMatchObject({ kind:'word', word:4 });
        await act(async () => { await practice.start({ fromWord:5, learnerAcceptedWord:4 }); });
        expect(practice).toMatchObject({status:'listening', resumedAt:1, correction:null});
        expect(currentAyah).toBe(2);
        expect(captures).toHaveLength(2);
    });

    it('can interrupt a missed internal vowel before the next word, without finishing the take', async () => {
        const scoreLive=vi.fn();
        vi.stubGlobal('Worker',class {
            onmessage?: (event: {data: QuranLabDiagnosis})=>void;
            postMessage({heads,...input}: QuranLabWorkerInput) {
                scoreLive(input);
                queueMicrotask(()=>this.onmessage?.({data:scoreQuranLabTake({...input,heads:{get:name=>heads[name]}})}));
            }
            terminate() {}
        });
        const heard=[22,33,24,27,33,28,31,24,34,27,33,2,7];
        const chunk=packet(heard,0,heard.length*2+3);
        const take=captures[0];
        await act(async () => take.chunk({...chunk,final:chunk.early}));
        expect(scoreLive).toHaveBeenCalledWith(expect.objectContaining({liveVowel:1,units:[2,31,7]}));
        expect(practice.status).toBe('correction');
        expect(practice.correction?.finding).toMatchObject({kind:'haraka',check:'vowel_del',word:4,expected:31});
    });
    it.each(['manual', 'silence'] as const)('uses the final phonemes to detect an omission on %s', async reason => {
        captures[0].finalChunk = omittedLastWord();
        await act(async () => {
            if (reason === 'manual') await practice.stop();
            else captures[0].event({ type: 'ended', reason: 'silence' });
        });
        expect(practice.status).toBe('correction');
        expect(practice.correction).toMatchObject({
            finding: { kind: 'word', word: 4, label: 'Mot omis' }, holdAfterModel: reason === 'manual',
            prompt: reason==='manual' ? 'wait' : 'listen',
        });
    });

    it('detects an omitted word immediately after the previous correction is accepted', async () => {
        await act(async () => captures[0].chunk(packet([22,33,24,27,33,28,31,25,34,27,33,2,31,7,31,9])));
        const first=practice.correction?.finding;
        expect(first).toMatchObject({ kind:'letter', word:3 });
        await act(async () => { await practice.start({ fromWord:3, repeat:first }); });
        // The iPhone's decoder folded the repeated opening into Allahu and
        // produced only the remaining vowel and consonants of the next verse.
        await act(async () => captures[1].chunk(packet([2,31,24,34,27,33])));
        await act(async () => captures[1].chunk(packet([2,31,24,34,27,33,34,27,33,15,31,25,31,9])));
        expect(practice.acceptedWord).toEqual({ verse:1,word:3 });
        expect(practice.correction?.finding).toMatchObject({ kind:'word', word:4, label:'Mot omis' });
    });

    it('keeps the active verse until the recording contains the next opening', async () => {
        await act(async () => captures[0].chunk(packet([22,33,24,27,32,28,31,24,34,27,33])));
        const first=practice.correction?.finding;
        expect(first).toMatchObject({ kind:'haraka', word:2 });
        await act(async () => { await practice.start({ fromWord:2, repeat:first }); });

        const restOfVerse = [27,33,28,31,24,34,27,33,2,31,7,31,9];
        await act(async () => captures[1].chunk(packet(restOfVerse.slice(0,8))));
        expect(practice.acceptedWord).toEqual({ verse:1, word:2 });
        await act(async () => captures[1].chunk(packet([...restOfVerse,2,31])));
        expect(currentAyah).toBe(1);
        expect(practice.status).toBe('listening');

        await act(async () => captures[1].chunk(packet([...restOfVerse,...nextVerse])));
        expect(currentAyah).toBe(2);
        expect(practice.status).toBe('listening');
        expect(practice.correction).toBeNull();
    });

    it('corrects the next word after a successful repeat, then checks the beginning of the next verse', async () => {
        await act(async () => {
            captures[0].chunk(packet([22,33,24,27,32,28,31,24,34,27,33]));
        });
        const first = practice.correction?.finding;
        expect(first).toMatchObject({ kind: 'haraka', word: 2 });
        await act(async () => { await practice.start({ fromWord: 2, repeat: first }); });

        await act(async () => {
            captures[1].chunk(packet([27,33,28,31,25,34,27,33,2,31,7,31,9]));
        });
        const second = practice.correction?.finding;
        expect(second).toMatchObject({ kind: 'letter', word: 3, expected: 24, heard: 25 });
        await act(async () => { await practice.start({ fromWord: 3, repeat: second }); });

        const continued = [24,34,27,33,2,31,7,31,9,2,32,24,34,27,33,15,31,25,31,9];
        await act(async () => {
            // The possible onset arrives before enough sounds have settled to split the verses.
            captures[2].chunk(packet(continued.slice(0, 11)));
            captures[2].chunk(packet(continued, 22, continued.length * 2 - 22));
        });
        expect(practice.correction?.finding).toMatchObject({ kind: 'haraka', word: 1, expected: 31, heard: 32 });
        expect(practice.status).toBe('correction');
    });

    it('corrects the same consonant substitution in two consecutive verses without Tilawa', async () => {
        await act(async () => captures[0].chunk(packet([22,33,24,15,33,28,31,24,34,27,33,2,31,7,31,9])));
        const finding = practice.correction?.finding;
        expect(finding).toMatchObject({ check:'cons_sub', kind:'letter', word:2, expected:27, heard:15 });
        await act(async () => { await practice.start({ fromWord:2, repeat:finding }); });

        const resumed=packet([27,33,28,31,24,34,27,33,2,31,7,31,9,3,31,24,34,27,33,15,31,25,31,9]);
        await act(async () => captures[1].chunk(resumed));
        expect(currentAyah).toBe(2);
        expect(practice.correction?.finding).toMatchObject({ check:'cons_sub', kind:'letter', word:1, expected:2, heard:3 });
        expect(practice.acceptedWord).toEqual({ verse:1,word:2 });
    });

    it('reopens the next verse after an isolated repair at the previous verse ending', async () => {
        await act(async () => captures[0].chunk(omittedLastWord()));
        const finding = practice.correction?.finding;
        expect(finding).toMatchObject({ kind: 'word', word: 4 });
        await act(async () => { await practice.start({ fromWord: 4, repeat: finding }); });
        const exact = packet([2,31,7,31,9]);
        await act(async () => captures[1].chunk(exact));
        expect(currentAyah).toBe(1);
        expect(practice.correction?.finding).toMatchObject({ word:4 });
        captures[1].finalChunk = exact;
        await act(async () => captures[1].event({ type:'ended', reason:'silence' }));
        expect(practice.status).toBe('listening');
        expect(currentAyah).toBe(2);
        expect(captures).toHaveLength(3);
        await act(async () => captures[2].chunk(packet([2,32,24,34,27,33,15,31,25,31,9])));
        expect(practice.correction?.finding).toMatchObject({ kind: 'haraka', word: 1, expected: 31, heard:32 });
    });

    it('resumes at the next word after an isolated repair and follows the joined second verse', async () => {
        await act(async () => { await practice.cancel(); });
        await act(async () => { await practice.start({ fromWord:3, repeat:{kind:'word',word:3,label:'Mot omis'} }); });
        const isolated = [2,31,24,34,27,33];
        await act(async () => captures[1].chunk({...packet(isolated),endMs:1200}));
        expect(practice.acceptedWord).toEqual({verse:1,word:3});
        expect(practice.word).toBe(4);
        expect(currentAyah).toBe(1);

        const ending = [28,31,2,31,7,31,9];
        await act(async () => captures[1].chunk(packet([...isolated,...ending])));
        expect(practice.word).toBe(4);
        const continued = packet([...isolated,...ending,...nextVerse.slice(2)]);
        await act(async () => captures[1].chunk(continued));
        expect(currentAyah).toBe(2);
        expect(practice.status).toBe('listening');
        expect(practice.correction).toBeNull();
        expect(captures).toHaveLength(2);
    });

    it('rejects a wrong repeat and keeps the target when the two pronunciation heads disagree', async () => {
        const error=packet([22,33,24,27,32,28,31,24,34,27,33]);
        await act(async () => captures[0].chunk(error));
        const original=practice.correction?.finding;
        expect(original).toMatchObject({ kind:'haraka',word:2,expected:33,heard:32 });
        await act(async () => { await practice.start({ fromWord:2,repeat:original }); });

        const wrong=packet([27,32,28,31]);
        await act(async () => captures[1].chunk({ ...wrong,endMs:900 }));
        expect(practice.correction).toMatchObject({ prompt:'repeat',finding:{word:2} });
        expect(practice.acceptedWord).toBeNull();
        await act(async () => { await practice.start({ fromWord:2,repeat:original }); });

        const ambiguous={ ...packet([27,33,28,31]),early:wrong.early };
        captures[2].finalChunk=ambiguous;
        await act(async () => captures[2].chunk({ ...ambiguous,endMs:900 }));
        expect(practice.status).toBe('listening');
        await act(async () => captures[2].event({ type:'ended',reason:'silence' }));
        expect(practice.correction).toMatchObject({ prompt:'unclear',finding:{word:2} });
        expect(practice.acceptedWord).toBeNull();
        await act(async () => { await practice.start({ fromWord:2,repeat:original }); });

        const corrected=packet([27,33,28,31,25,34,27,33,2,31,7,31,9]);
        await act(async () => captures[3].chunk(corrected));
        expect(practice.acceptedWord).toEqual({ verse:1,word:2 });
        expect(practice.correction?.finding).toMatchObject({ kind:'letter',word:3 });
    });

    it('compares only the latest isolated attempt and drops it when the new take is silent', async () => {
        await act(async () => captures[0].chunk(packet([22,33,24,27,32,28,31,24,34,27,33])));
        const original = practice.correction?.finding;
        expect(original).toMatchObject({kind:'haraka',word:2});
        await act(async () => { await practice.start({ fromWord:2, repeat:original }); });
        await act(async () => captures[1].chunk({...packet([27,32,28,31]),endMs:900}));
        expect(practice.correction?.clipUrl).toBe('1/0/280');
        await act(async () => { await practice.start({fromWord:2, repeat:original, repeatClipUrl: practice.correction?.clipUrl}); });
        expect(practice.correction?.clipUrl).toBe('1/0/280');
        await act(async () => captures[2].event({type:'ended',reason:'silence'}));
        expect(practice.correction?.clipUrl).toBeUndefined();
        expect(practice.correction?.prompt).toBe('wait');
    });

    it('changes the cue after a repaired vowel is too long and accepts a fresh correct take', async () => {
        await act(async () => captures[0].chunk(packet([22,33,24,27,32,28,31,24,34,27,33])));
        const original = practice.correction?.finding;
        expect(original).toMatchObject({kind:'haraka',word:2,expected:33});
        await act(async () => { await practice.start({ fromWord:2,repeat:original }); });
        const held = packet([27,36,28,31]);
        held.sounds[1].lastMs = 280;
        held.sounds[2] = {...held.sounds[2],firstMs:300,lastMs:350};
        held.sounds[3] = {...held.sounds[3],firstMs:370,lastMs:420};
        await act(async () => captures[1].chunk({...held,endMs:950}));
        expect(practice.acceptedWord).toBeNull();
        expect(practice.correction).toMatchObject({prompt:'listen',finding:{word:2,check:'short_to_long',correctedVowel:true}});
        await act(async () => { await practice.start({fromWord:2,repeat:practice.correction?.finding}); });
        await act(async () => captures[2].chunk({...packet([27,33,28,31]),endMs:870}));
        expect(practice.acceptedWord).toEqual({verse:1,word:2});
        expect(practice.correction).toBeNull();
    });

    it('updates advice after a new consonant is heard, then accepts only a fresh correct take', async () => {
        await act(async () => captures[0].chunk(packet([22,33,24,15,33,28,31,24,34,27,33,2,31,7,31,9])));
        const first=practice.correction?.finding;
        expect(first).toMatchObject({kind:'letter',word:2,expected:27,heard:15});
        await act(async () => { await practice.start({ fromWord:2, repeat:first, repeatAttempt:1 }); });
        await act(async () => captures[1].chunk({...packet([16,33,28,31]),endMs:900}));
        expect(practice.correction).toMatchObject({ finding:{kind:'letter',word:2,expected:27,heard:16}, prompt:'listen',attempt:0 });
        const fresh=practice.correction!.finding;
        await act(async () => { await practice.start({ fromWord:2, repeat:fresh }); });
        await act(async () => captures[2].chunk({...packet([16,33,28,31]),endMs:900}));
        expect(practice.correction).toMatchObject({prompt:'repeat',attempt:1});
        await act(async () => { await practice.start({ fromWord:2, repeat:fresh,repeatAttempt:1 }); });
        await act(async () => captures[3].chunk({...packet([27,33,28,31]),endMs:900}));
        expect(practice).toMatchObject({correction:null,word:3,resumedAt:3,acceptedWord:{verse:1,word:2}});
        await act(async () => captures[2].chunk({...packet([16,33,28,31]),endMs:940}));
        expect(practice).toMatchObject({correction:null,word:3});
    });

    it('does not validate another occurrence of the target sound during an uncertain repair', async () => {
        await act(async () => captures[0].chunk(packet([22,33,24,27,32,28,31,24,34,27,33])));
        const first = practice.correction!.finding;
        await act(async () => { await practice.start({fromWord:2, repeat:first, repeatAttempt:1}); });
        captures[1].finalChunk = packet([27,33,28,31]);
        captures[1].finalChunk.sounds[1].confidence = .2;
        await act(async () => captures[1].event({type:'ended',reason:'silence'}));
        expect(practice.correction).toMatchObject({prompt:'unclear',attempt:1});
        expect(practice.acceptedWord).toBeNull();
    });

    it('rechecks the qalqala before advancing in pronunciation-only mode', async () => {
        await act(async () => { await practice.cancel(); root.render(<Coach timingRules={{ madd:false, qalqalah:true }}/>); });
        await act(async () => { await practice.start(); });
        const full=references[0].units.filter(unit=>unit!==1);
        await act(async () => captures[1].chunk(timedPacket(full,.1)));
        const first=practice.correction?.finding;
        expect(first).toMatchObject({ kind:'qalqalah', word:4, expected:9, experimental:true });
        const last=full.slice(-5);
        await act(async () => { await practice.start({ fromWord:4, repeat:first }); });
        await act(async () => captures[2].chunk(timedPacket(last,.1)));
        expect(practice.correction?.finding).toMatchObject({ kind:'qalqalah', word:4 });
        expect(currentAyah).toBe(1);

        await act(async () => { await practice.start({ fromWord:4, repeat:practice.correction?.finding }); });
        await act(async () => captures[3].chunk(timedPacket(last,.7)));
        expect(practice.status).toBe('listening');
        expect(practice.correction).toBeNull();
        expect(currentAyah).toBe(2);
    });

    it('advances automatically to the next ayah after finishing the current ayah and pausing to breathe', async () => {
        const done = packet(firstVerse);
        const lastMs = done.sounds.at(-1)!.lastMs;
        await act(async () => captures[0].chunk({ ...done, endMs: lastMs + 500 }));
        expect(currentAyah).toBe(2);
        expect(practice.status).toBe('listening');
    });

    it('auto-resumes immediately after a corrected word pause even before trailing tokens settle', async () => {
        const wrong = packet([22,33,24, 27,32,28,31, 24,34,27,33]);
        await act(async () => captures[0].chunk(wrong));
        const finding = practice.correction?.finding;
        expect(finding).toMatchObject({ word: 2 });

        await act(async () => { await practice.start({ fromWord: 2, repeat: finding }); });
        const repeated = packet([27,33,28,31]);
        const lastMs = repeated.sounds.at(-1)!.lastMs;
        // Leave last token unsettled as often happens in streaming chunks
        await act(async () => captures[1].chunk({ ...repeated, settled: repeated.sounds.length - 1, endMs: lastMs + 520 }));
        expect(practice.status).toBe('listening');
        expect(practice.correction).toBeNull();
        expect(practice.acceptedWord).toEqual({ verse: 1, word: 2 });
    });
});
