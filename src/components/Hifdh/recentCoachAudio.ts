import { encodeWav } from '@tilawa/hifdh-v2/report';

// Only the last few seconds of this microphone turn are needed for word A/B.
export class RecentCoachAudio {
    private readonly pcm = new Int16Array(8 * 16000);
    private written = 0;
    private offset = 0;

    append(samples: Float32Array, sampleRate: number) {
        const step = sampleRate / 16000;
        if (!(step > 0)) return;
        for (; this.offset < samples.length; this.offset += step) {
            const value = Math.max(-1, Math.min(1, samples[Math.floor(this.offset)]));
            this.pcm[this.written++ % this.pcm.length] = Math.round(value * 32767);
        }
        this.offset -= samples.length;
    }

    clip(fromMs: number, toMs: number) {
        const first = Math.max(0, Math.floor(fromMs * 16));
        const end = Math.min(this.written, Math.ceil(toMs * 16));
        if (first < this.written - this.pcm.length || end <= first || end - first > 72000) return null;
        const word = new Int16Array(end - first);
        for (let i = first; i < end; i++) word[i - first] = this.pcm[i % this.pcm.length];
        const bytes = encodeWav(word);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 4096) binary += String.fromCharCode(...bytes.subarray(i, i + 4096));
        return 'data:audio/wav;base64,' + btoa(binary);
    }
}
