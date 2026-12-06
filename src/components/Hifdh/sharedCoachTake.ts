import type { EngineEvent, Microphone } from '@tilawa/hifdh-v2';
import type { PreparedMicrophone } from '@tilawa/hifdh-v2/web';
import type { VoiceTake } from './quranLabPracticeEngine';
import type { MemoryLevel } from './memoryEdition';
import { correctionPolicies, createRecallEngine } from './recallEngine';
import { restoreRecallPositions } from './recallStart';

export async function sharedCoachTake(options: {
    phonetics: VoiceTake;
    mic: PreparedMicrophone;
    signal: AbortSignal;
    surah: number;
    ayah: number;
    toAyah?: number;
    word: number;
    level: MemoryLevel;
    onWord: (event: EngineEvent) => void;
    onError: (error: unknown) => void;
}): Promise<VoiceTake> {
    const { phonetics, mic: prepared, signal, surah, ayah, toAyah = ayah, word, level, onWord, onError } = options;
    const push = phonetics.push;
    if (!push) throw new Error('Partage local du micro indisponible.');
    const engine = await createRecallEngine(surah, ayah, toAyah, word, signal);
    let mic: Microphone | undefined;
    try {
        signal.throwIfAborted();
        const policy = correctionPolicies[level];
        const words = engine.startMemorization({ surah, fromAyah: ayah, toAyah }, level === 'normal'
            ? { ...policy, confirm: { after: 'next-word' } } : policy);
        let received = 0;
        const buffer = new Float32Array(1920);
        let pending = Promise.resolve();
        let queued = 0;
        let closed = false;
        let ending = false;
        let acceptsAudio = true;
        function failed(error: unknown) {
            if (!ending && !closed && !signal.aborted) onError(error);
        }
        function flush() {
            if (!received || !acceptsAudio) return;
            if (queued >= 16) { failed(new Error('Le moteur vocal prend du retard.')); return; }
            const audio = buffer.slice(0, received);
            received = 0;
            queued++;
            pending = pending.then(() => {
                if (!closed && !signal.aborted && acceptsAudio) return push!(audio);
            }).catch(error=>{
                // A last Web Audio block can arrive after Quran Lab's automatic silence stop.
                if (error?.code === 'session_closed') acceptsAudio=false;
                else failed(error);
            }).finally(() => { queued--; });
        }
        words.onAudio(samples => {
            if (closed || signal.aborted || !acceptsAudio) return;
            for (let offset = 0; offset < samples.length;) {
                const count = Math.min(buffer.length - received, samples.length - offset);
                buffer.set(samples.subarray(offset, offset + count), received);
                received += count;
                offset += count;
                if (received === buffer.length) {
                    flush();
                    if (received === buffer.length) break;
                }
            }
        });
        words.subscribe(event => {
            if (!closed && !signal.aborted) onWord(restoreRecallPositions(event, surah, ayah, word));
        });
        mic = await engine.listen(words, { prepared, onError: failed });
        signal.throwIfAborted();
        return {
            async finish() {
                ending = true;
                try {
                    await mic?.stop();
                    flush();
                    await pending;
                    return await phonetics.finish();
                } finally {
                    closed = true;
                    await engine.dispose();
                }
            },
            async cancel() {
                closed = true;
                words.dispose();
                prepared.release();
                await Promise.allSettled([mic?.stop(), phonetics.cancel()]);
                await engine.dispose();
            },
        };
    } catch (error) {
        prepared.release();
        await mic?.stop().catch(() => undefined);
        await engine.dispose().catch(() => undefined);
        throw error;
    }
}
