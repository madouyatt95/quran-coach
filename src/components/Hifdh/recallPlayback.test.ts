import { expect, it } from 'vitest';
import { clipBounds } from './recallPlayback';
import { RecallTake } from './recallTake';

it('cuts only the requested word range from a complete timeline', () => {
 const words = [1,2,3,4].map(position => ({position, timestampFrom:(position-1)*500, timestampTo:position*500}));
 expect(clipBounds(words,4,2,4)).toEqual({from:.5,to:2});
 expect(clipBounds(words.slice(1),4,2,4)).toBeNull();
 expect(clipBounds(words,4,4,5)).toBeNull();
});
it('keeps bounded local clips on the sample clock including the beginning and end of a take',async () => {
 const take = new RecallTake();
 take.mark('a',1000);
 expect(take.clip('a')).toBeNull();
 take.append(new Float32Array(16000*4).fill(.25),0);
 take.mark('a',3000);
 take.mark('b',4000);
 const bytes = await take.clip('a')!.arrayBuffer();
 expect(bytes.byteLength).toBe(44+3*16000*2);
 expect(new DataView(bytes).getInt16(44,true)).toBe(8192);
 expect(take.clip('b')!.size).toBe(44+3*16000*2);
 take.mark('late',20*60*1000);
 expect(take.has('late')).toBe(false);
});
