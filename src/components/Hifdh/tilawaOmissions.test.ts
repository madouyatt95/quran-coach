import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pronunciationReference } from './pronunciationFeedback';
import { corroboratesOmission, observeOmissions } from './tilawaOmissions';

const reference = pronunciationReference([22,33,24,1,27,33,28,31,1,24,34,27,33,1,2,31,7,31,9], 1);
const sounds = (ids: number[]) => ids.map((id,i)=>({ id, firstMs:i*80, lastMs:i*80+45, confidence:0.99 }));
const gap = sounds([22,24,27,28,2,7,9]);

describe('hybrid omissions', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => {
        // Expire the idle worker before the next test installs a new mock.
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
    it('can confirm a gap even with a clipped join, without accepting a single missing letter', () => {
        const joined = pronunciationReference([2,24,10,1,8,24,22,1,24,25,28,4,1,28,24,7,29,4,1,24,29,3],1);
        const prefix = [2,24,10,8,24,22];
        const check = (tail: number[]) => corroboratesOmission(3,joined,sounds([...prefix,...tail]));
        expect(check([24,7,29,4])).toBe(true);
        expect(check([24,7,29])).toBe(false);
        expect(check([24,28,4,28])).toBe(false);
    });
    it('requires a clear displacement, never a pause, repeated letter or substitution', () => {
        expect(corroboratesOmission(3,reference,gap)).toBe(true);
        expect(corroboratesOmission(1,reference,sounds([27,28,24,27,2,7,9]))).toBe(true);
        for (const ids of [[22,24,27,28],[22,24,27,28,2],[22,24,27,28,2,27,2,7,9],[22,24,27,28,24,27,2,7,9]]) {
            expect(corroboratesOmission(3,reference,sounds(ids))).toBe(false);
        }
        expect(corroboratesOmission(3,reference,gap.map((s,i)=>i===4?{...s,confidence:.3}:s))).toBe(false);
    });

    it('rechecks late Hifdh evidence, never trusting a provisional Tilawa hint on its own', () => {
        const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: vi.fn() };
        vi.stubGlobal('Worker',class { constructor(){ return worker; } });
        const abort = new AbortController();
        const late = vi.fn();
        const observer = observeOmissions({surah:112,fromAyah:1,toAyah:4},abort.signal,late)!;
        const take = worker.postMessage.mock.calls[0][0].take;
        const inject = (confidence: number) => worker.onmessage({data:{
            take,type:'finding',count:4,event:{id:'early',errorClass:'omitted_word',location:{surah:112,ayah:1,word:3},
                confidence,state:'suspected',due:false,timeMs:420},
        }});
        inject(.76);
        expect(late).not.toHaveBeenCalled();
        inject(.91);
        expect(late).toHaveBeenCalledOnce();
        expect(observer.find(1,1,4,reference,sounds(reference.phonemes))).toBeUndefined();
        expect(observer.find(1,1,4,reference,gap)?.word).toBe(3);
        abort.abort();
        expect(observer.find(1,1,4,reference,gap)).toBeUndefined();
    });

    it('withdraws a suspicion and discards stale signals, unrelated verses and interrupted takes', () => {
        const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: vi.fn() };
        vi.stubGlobal('Worker',class { constructor(){ return worker; } });
        const abort = new AbortController();
        const observer = observeOmissions({surah:112,fromAyah:1,toAyah:4},abort.signal)!;
        const take = worker.postMessage.mock.calls[0][0].take;
        const inject = (phase: string, due: boolean, source = take) => worker.onmessage({data:{
            take:source,type:'finding',count:4,event:{id:'a',errorClass:'omitted_word',location:{surah:112,ayah:1,word:3},
                confidence:.94,state:phase,due,timeMs:420},
        }});
        const found = () => observer.find(1,1,4,reference,gap);
        inject('suspected',false);
        expect(found()).toBeUndefined();
        inject('suspected',true,take-1);
        expect(found()).toBeUndefined();
        inject('suspected',true);
        expect(found()?.word).toBe(3);
        expect(observer.find(1,1,5,reference,gap)).toBeUndefined();
        inject('resolved',false);
        expect(found()).toBeUndefined();
        inject('confirmed',false);
        expect(found()?.word).toBe(3);
        expect(observer.find(2,1,4,reference,gap)).toBeUndefined();
        expect(found()).toBeUndefined();
        inject('confirmed',false);
        abort.abort();
        expect(found()).toBeUndefined();
        expect(worker.postMessage).toHaveBeenLastCalledWith({type:'stop',take},[]);
    });
});
