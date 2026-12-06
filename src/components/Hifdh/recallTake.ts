import { encodeWav } from '@tilawa/hifdh-v2/report';

const RATE = 16000;
const LIMIT = 20 * 60 * RATE;

/** One opt-in take, in one-second blocks; timestamps are on Tilawa's sample clock. */
export class RecallTake {
    private blocks = new Map<number, Int16Array>();
    private end = 0;
    private markers = new Map<string, number>();
    get durationMs() { return this.end / 16; }
    append(samples: Float32Array, startMs: number) {
        const first = Math.round(startMs * RATE / 1000);
        const length = Math.min(samples.length, LIMIT - first);
        for (let i = 0; i < length;) {
            const offset = (first + i) % RATE, block = Math.floor((first + i) / RATE);
            let dest = this.blocks.get(block);
            if (!dest) { dest = new Int16Array(RATE); this.blocks.set(block, dest); }
            const count = Math.min(length - i, RATE - offset);
            for (let j = 0; j < count; j++) dest[offset + j] = Math.round(Math.max(-1, Math.min(1, samples[i + j])) * 32767);
            i += count;
        }
        if (length > 0) this.end = Math.max(this.end, first + length);
    }
    mark(key: string, ms: number) {
        if (!this.markers.has(key) && ms >= 0 && ms < LIMIT / 16) this.markers.set(key, Math.round(ms * 16));
    }
    has(key: string) { const sample = this.markers.get(key); return sample !== undefined && sample <= this.end && this.end > 0; }
    fullRecording() {
        return this.end ? this.slice(0, this.end) : null;
    }
    clip(key: string) {
        if (!this.has(key)) return null;
        const center = this.markers.get(key)!;
        const first = Math.max(0, center - 3 * RATE), last = Math.min(this.end, center + 2 * RATE);
        return this.slice(first,last);
    }
    private slice(first:number,last:number) {
        const pcm = new Int16Array(last - first);
        for (let i = first; i < last;) {
            const offset = i % RATE, count = Math.min(last - i, RATE - offset);
            const block = this.blocks.get(Math.floor(i / RATE));
            if (block) pcm.set(block.subarray(offset, offset + count), i - first);
            i += count;
        }
        return new Blob([new Uint8Array(encodeWav(pcm)).buffer], { type: 'audio/wav' });
    }
}
