import type { CheckerEvent } from '@tilawa/hifdh-v5';
import type { pronunciationReference } from './pronunciationFeedback';
import { noisyOpeningGap, type HeardSound } from './pronunciationLive';

type Passage = { surah: number; fromAyah: number; toAyah: number };
export type OmissionInput = { take: number } & (
    { type: 'start'; passage: Passage } | { type: 'stop' } | { type: 'audio'; pcm: Float32Array; rate: number }
);
export type OmissionOutput = { take: number } & (
    { type: 'failed' | 'ready' } | { type: 'consumed'; seconds: number }
    | { type: 'finding'; event: CheckerEvent; count: number }
);
type Reference = ReturnType<typeof pronunciationReference>;

// Same independent anchor as LivePronunciationDetectors.corroboratesOmission.
// A pause, a repeated consonant or a single letter substitution cannot suffice.
export function corroboratesOmission(word: number, ref: Reference, stable: readonly HeardSound[]) {
    const start = ref.positions.indexOf(word);
    const next = ref.positions.indexOf(word + 1);
    if (ref.vowelsOnly || word < 1 || word >= ref.wordCount || start < 0 || next <= start) return false;
    const heard = stable.filter(s => s.id >= 2 && s.id <= 29);
    const span = Math.min(4, ref.phonemes.length - next, heard.length - start);
    if (span < 2) return false;
    for (let i = Math.max(0, start - 3); i < start; i++) {
        if (heard[i].id !== ref.phonemes[i] || (heard[i].confidence ?? 0) < .8) return false;
    }
    const right = heard.slice(start, start + span);
    if (right.some(s => (s.confidence ?? 0) < .82)) return false;
    const different = right.filter((s,i) => s.id !== ref.phonemes[start + i]).length;
    if (different < 2) return false;
    if (next > start + 1 && right.every((s,i) => s.id === ref.phonemes[start + 1 + i])) return false;
    if (right.every((s,i) => s.id === ref.phonemes[next + i])) return true;
    if (span !== 4 || next + span >= ref.phonemes.length || start < 2 ||
        right.some(s => (s.confidence ?? 0) < .9)) return false;
    const matchesDropping = (base: number, at: number) =>
        right.every((s,i) => s.id === ref.phonemes[base + i + Number(i >= at)]);
    if ([0,1,2,3,4].some(at => matchesDropping(start, at))) return false;
    return [0,1,2].filter(at => matchesDropping(next, at)).length === 1;
}

let cached: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let serial = 0;
export function observeOmissions(passage: Passage, signal: AbortSignal, onRecallCandidate?: () => void) {
    if (typeof Worker === 'undefined' || signal.aborted) return;
    let worker: Worker;
    try {
        worker = cached ??= new Worker(new URL('./tilawaOmissions.worker.ts', import.meta.url), { type: 'module' });
    } catch { return; }
    clearTimeout(idle);
    const take = ++serial;
    const pending = new Map<string, { event: CheckerEvent; count: number }>();
    const queue: { pcm: Float32Array; rate: number }[] = [];
    let closed = false, ready = false, seconds = 0;
    const send = (message: OmissionInput) => {
        try {
            worker.postMessage(message, message.type === 'audio' ? [message.pcm.buffer] : []);
        } catch { close(true); }
    };
    const stop = () => close(false);
    function close(failed: boolean) {
        if (closed) return;
        closed = true;
        signal.removeEventListener('abort', stop);
        queue.length = 0;
        pending.clear();
        if (serial !== take) return;
        worker.onmessage = worker.onerror = null;
        const discard = () => {
            worker.terminate();
            if (cached === worker) cached = undefined;
        };
        if (failed) discard();
        else {
            send({ type: 'stop', take });
            idle = setTimeout(discard, 30000);
        }
    }
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = () => close(true);
    worker.onmessage = ({ data }: MessageEvent<OmissionOutput>) => {
        if (closed || data.take !== take) return;
        if (data.type === 'failed') close(true);
        if (data.type === 'ready') {
            ready = true;
            for (const block of queue) send({ type: 'audio', take, ...block });
            queue.length = 0;
        }
        if (data.type === 'consumed') seconds = Math.max(0, seconds - data.seconds);
        if (data.type === 'finding') {
            const { event, count } = data;
            const loc = event.location;
            pending.delete(event.id);
            // In masked review the speaker can stop immediately after the following
            // word. A strong early hint still needs independent, settled phonemes.
            const early = onRecallCandidate && event.confidence >= .90;
            if (event.errorClass === 'omitted_word' && loc.surah === passage.surah &&
                loc.ayah >= passage.fromAyah && loc.ayah <= passage.toAyah && event.confidence >= .8 &&
                (event.state === 'confirmed' || (event.state === 'suspected' && (event.due || early)))) {
                pending.set(event.id, { event, count });
                onRecallCandidate?.();
            }
        }
    };
    send({ type: 'start', take, passage });
    return {
        stop,
        push(samples: Float32Array, rate: number) {
            if (closed || serial !== take) return;
            seconds += samples.length / rate;
            // Do not turn a discontinuity or an overloaded phone into a false alert.
            if (seconds > 6) return close(true);
            const block = { pcm: new Float32Array(samples), rate };
            if (ready) send({ type: 'audio', take, ...block });
            else queue.push(block);
        },
        find(verse: number, from: number, wordCount: number, ref: Reference, stable: readonly HeardSound[]) {
            if (closed || serial !== take || !stable.length || ref.wordCount + from - 1 !== wordCount) return;
            const time = stable[stable.length - 1].lastMs;
            let earliest = Infinity;
            for (const [id, {event, count}] of pending) {
                const loc = event.location;
                if (loc.ayah < verse || event.timeMs < time - 3500) { pending.delete(id); continue; }
                if (count !== wordCount || loc.ayah !== verse || event.timeMs > time + 650) continue;
                const index = loc.word - from + 1;
                if (corroboratesOmission(index, ref, stable) ||
                    ((event.state === 'confirmed' || event.due) && from === 1 && noisyOpeningGap(ref, stable, index) === index)) earliest = Math.min(index, earliest);
            }
            if (earliest !== Infinity) return { word: earliest, incomplete: false };
        },
    };
}
