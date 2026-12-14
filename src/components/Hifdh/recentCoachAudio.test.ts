import { expect, it } from 'vitest';
import { RecentCoachAudio } from './recentCoachAudio';

it('keeps only the selected word even when the clock wraps and the input rate is 48 kHz', () => {
    const audio = new RecentCoachAudio();
    audio.append(new Float32Array(48000 * 7).fill(-.5), 48000);
    audio.append(new Float32Array(48000 * 2).fill(.25), 48000);
    expect(audio.clip(0, 1000)).toBeNull();
    const clip = audio.clip(7900, 8200)!;
    const bytes = Uint8Array.from(atob(clip.split(',')[1]), c => c.charCodeAt(0));
    const pcm = new Int16Array(bytes.buffer, 44);
    expect(pcm).toHaveLength(4800);
    expect(pcm.every(x => x === 8192)).toBe(true);
});
