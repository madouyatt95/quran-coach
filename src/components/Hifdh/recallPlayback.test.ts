import { expect, it } from 'vitest';
import { clipBounds, mushafWordCount, playClip } from './recallPlayback';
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
 expect(take.fullRecording()).toBeNull();
 take.append(new Float32Array(16000*4).fill(.25),0);
 take.mark('a',3000);
 take.mark('b',4000);
 const bytes = await take.clip('a')!.arrayBuffer();
 expect(bytes.byteLength).toBe(44+3*16000*2);
 expect(new DataView(bytes).getInt16(44,true)).toBe(8192);
 expect(take.clip('b')!.size).toBe(44+3*16000*2);
 expect(take.fullRecording()!.size).toBe(44+4*16000*2);
 take.mark('late',20*60*1000);
 expect(take.has('late')).toBe(false);
});

it('starts a full verse directly at the selected playback speed and stops on abort', async () => {
    class TestAudio extends EventTarget {
        src = '';
        defaultPlaybackRate = 1;
        playbackRate = 1;
        playedAt = 0;
        paused = false;
        play() {
            this.playedAt = this.playbackRate;
            return Promise.resolve();
        }
        pause() { this.paused = true; }
    }
    const audio = new TestAudio();
    const abort = new AbortController();
    const playback = playClip(audio as unknown as HTMLAudioElement, {
        url: 'https://example.test/verse.mp3', from: 0, label: 'Verset',
    }, abort.signal, 0.5);
    expect(audio.playedAt).toBe(0.5);
    abort.abort();
    await expect(playback).rejects.toMatchObject({ name: 'AbortError' });
    expect(audio.paused).toBe(true);
});

it('uses printed word positions during a clipped recording and clears the highlight at its end',async () => {
    class TestAudio extends EventTarget {
        src='';
        currentTime=0;
        duration=6;
        paused=true;
        load() { this.dispatchEvent(new Event('loadedmetadata')); }
        async play() { this.paused=false; this.dispatchEvent(new Event('playing')); }
        pause() { this.paused=true; }
    }
    const audio=new TestAudio();
    const seen: (string|null)[]=[];
    const done=playClip(audio as unknown as HTMLAudioElement,{
        url:'https://example.test/verse.mp3', from:2, to:4, label:'Extrait', verseKey:'2:6',
        words:[{position:3,timestampFrom:2000,timestampTo:2999},{position:4,timestampFrom:3000,timestampTo:4000}],
    },new AbortController().signal,1,key=>seen.push(key));
    expect(audio.currentTime).toBe(2);
    audio.currentTime=3.5;
    audio.dispatchEvent(new Event('timeupdate'));
    audio.currentTime=4;
    audio.dispatchEvent(new Event('timeupdate'));
    await done;
    expect(seen).toEqual(['2:6:3','2:6:4',null]);
    expect(audio.paused).toBe(true);
    expect(mushafWordCount(2,6)).toBe(11);
    expect(mushafWordCount(97,5)).toBe(5);
});
