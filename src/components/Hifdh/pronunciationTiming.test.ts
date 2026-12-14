import { describe, expect, it } from 'vitest';
import type { QuranLabAnnotations } from '../../lib/quranLabFeedback';
import { pronunciationSites, type HeardSound, type PronunciationChunk } from './pronunciationLive';
import { createTajwidTimingCoach, tajwidCoachDefaults, type TajwidPace } from './pronunciationTiming';

const calibration = { contexts: { test: {
    madd: { status: 'validated', min_short_vowels: 2, cuts: {
        fixed2: {'2|4': 1.5, '4|6': 3}, lazim: { status: 'experimental', '2|4': 1.5, '4|6': 3 },
    } },
    qalqalah: { status: 'experimental', tau: .4 },
    gemination: { status:'validated', tau:.6 },
} } };

const newPace = (): TajwidPace => ({ shortVowels:[], twoCountVowels:[] });

function packet(tokens: [id:number, frames:number][], burst = .1, silence = 20): PronunciationChunk {
    const sounds: HeardSound[] = [];
    const path: number[] = [];
    for (const [id, frames] of tokens) {
        const firstMs = path.length*20;
        path.push(...Array<number>(frames).fill(id));
        sounds.push({ id, firstMs, lastMs: path.length*20, confidence: .98 });
    }
    path.push(...Array<number>(silence).fill(0));
    return {
        sounds, firstFrame: 0, settled: sounds.length, endMs: path.length*20,
        timing: { frames: path.length, classes: 38,
            values: path.flatMap(unit=>Array.from({ length: 38 }, (_,i)=>i===unit?0:-14)) },
        qalqalah: { frames: path.length, classes: 3, values: path.flatMap(()=>[1-burst, burst, 0]) },
    };
}

describe('Madd and qalqala during memorisation', () => {
    it('requires fresh acoustic evidence before accepting a shadda', () => {
        const sites = pronunciationSites([22,31,9],1);
        const target = {kind:'shadda',check:'gemination',unit:0,word:1,experimental:false} as const;
        const chunk = packet([[22,5],[31,2],[9,4]]);
        for (const held of [undefined,.2,.9]) {
            const coach = createTajwidTimingCoach(calibration,'test','strict',tajwidCoachDefaults,newPace());
            const frames = chunk.timing!.frames;
            const gem = held === undefined ? undefined : {frames,classes:2,values:Array(frames).fill([1-held,held]).flat()};
            coach.update({...chunk,gem});
            const result = coach.repeat(sites,chunk.sounds,undefined,target,true);
            expect(result.checked).toBe(held !== undefined);
            expect(result.finding?.kind).toBe(held === .2 ? 'shadda' : undefined);
        }
    });

    it('measures a settled madd during recitation and rechecks its duration before resuming', () => {
        const pace = newPace();
        const sites = pronunciationSites([22,31,9,33,1,7,34,11,32,1,12,31],1);
        const annotations: QuranLabAnnotations = { lengthening: [{ unit:5, class:'fixed2', scoring:[2] }], geminate:[] };
        const first = packet([[22,4],[31,2],[9,4],[33,2],[7,4],[34,8],[11,4],[32,2],[12,4],[31,2]]);
        const coach = createTajwidTimingCoach(calibration,'test','strict',tajwidCoachDefaults,pace);
        const follow = coach.follow(sites);
        coach.update(first);
        const error = follow(first.sounds,1,annotations);
        expect(error).toMatchObject({ kind:'madd', word:2, unit:5, counts:[2], heard:6, experimental:false });
        if (!error) throw Error('Expected a madd finding.');

        const retry = createTajwidTimingCoach(calibration,'test','strict',tajwidCoachDefaults,pace);
        const word = sites.filter(site=>site.word===2);
        const wrong = packet([[7,4],[34,8],[11,4],[32,2]]);
        retry.update(wrong);
        expect(retry.repeat(word,wrong.sounds,annotations,error,false)).toMatchObject({ finding:{ heard:6 } });
        const correct = packet([[7,4],[34,2],[11,4],[32,2]]);
        retry.update(correct);
        expect(retry.repeat(word,correct.sounds,annotations,error,false)).toEqual({ checked:true });
    });

    it('waits for the burst window, requires opt-in and accepts a corrected qalqala', () => {
        const sites = pronunciationSites([22,31,9,1,12,31],1);
        const sounds: [number,number][] = [[22,4],[31,2],[9,4],[12,4],[31,2]];
        const first = packet(sounds,.1,0);
        const full = packet(sounds);
        const enabled = { ...tajwidCoachDefaults, qalqalah:true };
        const standard = createTajwidTimingCoach(calibration,'test','strict',tajwidCoachDefaults,newPace());
        standard.update(full);
        expect(standard.follow(sites)(full.sounds,1)).toBeUndefined();

        const coach = createTajwidTimingCoach(calibration,'test','strict',enabled,newPace());
        const follow = coach.follow(sites);
        coach.update(first);
        expect(follow(first.sounds,1)).toBeUndefined();
        coach.update(full);
        const error = follow(full.sounds,1);
        expect(error).toMatchObject({ kind:'qalqalah', word:1, unit:2, expected:9, experimental:true });
        if (!error) throw Error('Expected a qalqala finding.');

        const retry = createTajwidTimingCoach(calibration,'test','strict',enabled,newPace());
        const word = sites.filter(site=>site.word===1);
        const weak = packet(sounds.slice(0,3));
        retry.update(weak);
        expect(retry.repeat(word,weak.sounds,undefined,error,false)).toMatchObject({ finding:{ kind:'qalqalah' } });
        const correct = packet(sounds.slice(0,3),.65);
        retry.update(correct);
        expect(retry.repeat(word,correct.sounds,undefined,error,false)).toEqual({ checked:true });
    });

    it('revisits a word when the qalqala evidence arrives after the decoded sounds', () => {
        const sites = pronunciationSites([22,31,9,1,12,31],1);
        const full = packet([[22,4],[31,2],[9,4],[12,4],[31,2]],.1,30);
        const coach = createTajwidTimingCoach(calibration,'test','strict',{ madd:false, qalqalah:true },newPace());
        const follow = coach.follow(sites);
        coach.update({ ...full, qalqalah:undefined });
        expect(follow(full.sounds,1)).toBeUndefined();
        coach.update(full);
        expect(follow(full.sounds,1)).toMatchObject({ kind:'qalqalah', word:1, unit:2 });
    });

    it('does not interrupt a qalqala when the release is audible one decoder frame earlier', () => {
        const sites = pronunciationSites([22,31,9,1,12,31],1);
        const full = packet([[22,4],[31,2],[9,4],[12,4],[31,2]],.33);
        const values = Array.from(full.qalqalah!.values);
        for (const frame of [10,11]) values.splice(frame*3,3,.01,.99,0);
        const coach = createTajwidTimingCoach(calibration,'test','strict',{ madd:false, qalqalah:true },newPace());
        coach.update({ ...full, qalqalah:{ ...full.qalqalah!, values } });
        expect(coach.follow(sites)(full.sounds,1)).toBeUndefined();
    });

    it('keeps waiting for a qalqala when the madd on the same word has already been checked', () => {
        const sites = pronunciationSites([22,31,9,33,1,7,34,9,1,12,31],1);
        const annotations: QuranLabAnnotations = { lengthening:[{ unit:5, class:'fixed2', scoring:[2] }], geminate:[] };
        const full = packet([[22,4],[31,2],[9,4],[33,2],[7,4],[34,2],[9,4],[12,4],[31,2]],.1);
        const coach = createTajwidTimingCoach(calibration,'test','strict',{ madd:true, qalqalah:true },newPace());
        const follow = coach.follow(sites);
        coach.update({ ...full, qalqalah:undefined });
        expect(follow(full.sounds,1,annotations)).toBeUndefined();
        coach.update(full);
        expect(follow(full.sounds,1,annotations)).toMatchObject({ kind:'qalqalah', word:2, unit:6 });
    });

    it('catches an exceptional two-count length without treating a normal vowel as an error', () => {
        const signed = { contexts:{ test:{ madd:{ status:'validated', min_short_vowels:3,
            cuts:{ fixed2:{ '2|4':9.433, '4|6':23.6 } },
            preset_cuts:{ very_sensitive:{ fixed2:{ '2|4':4, '4|6':23.6 } } },
        } } } };
        const sites = pronunciationSites([24,31,10,35,1,22,31,24,31,1,7,34,4,31,1,12,31],1);
        const annotations: QuranLabAnnotations = { lengthening:[
            { unit:3, class:'fixed2', scoring:[2] }, { unit:9, class:'fixed2', scoring:[2] },
        ], geminate:[] };
        const recite = (elapsed: number, anchor = true) => packet([
            [24,3],[31,7],[10,5],[35,anchor?10:48],
            [22,4],[31,7],[24,4],[31,7],[7,5],[34,elapsed],[4,4],[31,7],[12,4],[31,7],
        ]);
        const pace = newPace();
        const coach = createTajwidTimingCoach(signed,'test','balanced',tajwidCoachDefaults,pace);
        const extended = recite(48);
        coach.update(extended);
        const finding = coach.follow(sites)(extended.sounds,1,annotations);
        expect(finding).toMatchObject({ kind:'madd', word:3, counts:[2], heard:4, experimental:true });
        if (!finding) throw Error('Expected the overlong vowel to be detected.');
        const retry = createTajwidTimingCoach(signed,'test','balanced',tajwidCoachDefaults,pace);
        const good = packet([[7,5],[34,12],[4,4],[31,7]]);
        retry.update(good);
        expect(retry.repeat(sites.filter(site=>site.word===3),good.sounds,annotations,finding,false)).toEqual({ checked:true });

        const control = createTajwidTimingCoach(signed,'test','balanced',tajwidCoachDefaults,newPace());
        const unanchored = recite(48,false);
        control.update(unanchored);
        expect(control.follow(sites)(unanchored.sounds,1,annotations)).toBeUndefined();
    });

    it('keeps experimental madd disabled and ignores an unsettled word', () => {
        const sites = pronunciationSites([22,31,17,33,1,7,34,11,32,1,12,31],1);
        const annotations: QuranLabAnnotations = { lengthening: [{ unit:5, class:'lazim', scoring:[6] }], geminate:[] };
        const chunk = packet([[22,4],[31,2],[17,4],[33,2],[7,4],[34,2],[11,4],[32,2],[12,4],[31,2]]);
        const normal = createTajwidTimingCoach(calibration,'test','strict',{ ...tajwidCoachDefaults, qalqalah:true },newPace());
        normal.update(chunk);
        expect(normal.follow(sites)(chunk.sounds,1,annotations)).toBeUndefined();

        const supported: QuranLabAnnotations = { lengthening:[{ unit:5, class:'fixed2', scoring:[2] }], geminate:[] };
        const prolonged = packet([[22,4],[31,2],[17,4],[33,2],[7,4],[34,8],[11,4],[32,2],[12,4],[31,2]]);
        const coach = createTajwidTimingCoach(calibration,'test','strict',tajwidCoachDefaults,newPace());
        coach.update(prolonged);
        const follow = coach.follow(sites);
        expect(follow(prolonged.sounds.slice(0,6),1,supported)).toBeUndefined();
        expect(follow(prolonged.sounds,1,supported)).toMatchObject({ kind:'madd', unit:5, counts:[2], heard:6, experimental:false });
    });
});
