// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useMemoryAudio } from './useMemoryAudio';
import type { MemoryPlayerPreferences } from './memoryPlayerPreferences';

vi.mock('../../stores/audioPlayerStore', () => ({ useAudioPlayerStore: {getState: () => ({isPlaying:false})} }));
let root: Root, api: ReturnType<typeof useMemoryAudio>, media: HTMLAudioElement;
const visits: number[] = [];
const clips = [2,3,4].map(ayah => ({url:'https://example.test/'+ayah+'.mp3',label:String(ayah),ayah,from:0}));
const plan: MemoryPlayerPreferences = {speed:1,repetitions:3,unit:'verse',loop:false,alternate:false,
    progressive:false,phonetics:false,translation:false};
function Harness(){
    api = useMemoryAudio(verse => visits.push(verse));
    return <audio ref={api.audio} onPlaying={api.markPlaying} onPause={api.markSilent}/>;
}
beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
    visits.length = 0;
    vi.spyOn(HTMLMediaElement.prototype,'play').mockImplementation(async function(this: HTMLMediaElement) {
        this.dispatchEvent(new Event('playing'));
    });
    vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(() => {});
    root = createRoot(document.createElement('div'));
    await act(async () => root.render(<Harness/>));
    media = api.audio.current!;
});
afterEach(async () => {
    await act(async () => root.unmount());
    vi.restoreAllMocks(); vi.unstubAllGlobals();
});
async function end() {
    await act(async () => {media.dispatchEvent(new Event('ended'));});
}
it.each([
    ['verse', [2,2,2,3,3,3,4,4,4]],
    ['passage', [2,3,4,2,3,4,2,3,4]],
] as const)('plays precisely three rounds by %s then stops', async (unit, order) => {
    await act(async () => { void api.listen(() => clips,'',{...plan,unit}); });
    for(const n of order) {
        expect(media.src).toBe('https://example.test/'+n+'.mp3');
        await end();
    }
    expect(visits).toEqual(order);
    expect(api.status).toBe('idle');
    expect(media.play).toHaveBeenCalledTimes(9);
});
it('keeps the current round when paused and applies a reduced count to the next verse', async () => {
    await act(async () => { void api.listen(() => clips,'',plan); });
    await end();
    await act(async () => api.pause());
    await act(async () => api.updatePace({speed:0.75,repetitions:2}));
    await act(async () => api.resume());
    expect(api.round).toBe(2);
    for(let i=0;i<5;i++) await end();
    expect(visits).toEqual([2,2,3,3,4,4]);
    expect(api.status).toBe('idle');
});
it('does not append a previous queue after changing passage while loading',async () => {
    let finish!: (v:typeof clips) => void;
    await act(async () => { void api.listen(() => new Promise(resolve => {finish=resolve;}),'',plan); });
    await act(async () => { void api.listen(() => [clips[2]],'',{...plan,repetitions:2}); });
    await act(async () => finish(clips));
    await end(); await end();
    expect(visits).toEqual([4,4]);
    expect(api.status).toBe('idle');
});
