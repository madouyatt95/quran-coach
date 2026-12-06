import { describe, expect, it, vi } from 'vitest';
import type { CheckerEvent } from '@tilawa/hifdh-v2';
import { createRecallEngine } from './recallEngine';
import { sharedCoachTake } from './sharedCoachTake';

vi.mock('./recallEngine', () => ({ correctionPolicies: { normal: {} }, createRecallEngine: vi.fn() }));

describe('coach using a single microphone', () => {
    it('sends the same take to both engines, restores word numbers and drains the last phonemes', async () => {
        let input: ((samples: Float32Array) => void) | undefined;
        let lexical: ((event: CheckerEvent) => void) | undefined;
        const words = {
            onAudio: (listener: typeof input) => { input = listener; },
            subscribe: (listener: typeof lexical) => { lexical = listener; },
            dispose: vi.fn(),
        };
        const mic = { stop: vi.fn(async () => { input?.(new Float32Array([0.25])); return []; }) };
        const engine = { startMemorization: vi.fn(() => words), listen: vi.fn(async () => mic), dispose: vi.fn(async () => {}) };
        vi.mocked(createRecallEngine).mockResolvedValue(engine as unknown as Awaited<ReturnType<typeof createRecallEngine>>);
        const prepared = { release: vi.fn() } as unknown as Parameters<typeof sharedCoachTake>[0]['mic'];
        const onWord = vi.fn(), onError = vi.fn();
        const push = vi.fn(async (_audio: Float32Array) => {});
        const finished = { sounds: [], heads: {} };
        const phonetics = { push, cancel: vi.fn(async () => {}), finish: vi.fn(async () => finished) };
        const signal = new AbortController().signal;
        const take = await sharedCoachTake({ phonetics, mic: prepared, signal, surah: 112, ayah: 1, toAyah: 3, word: 2, level: 'normal', onWord, onError });

        input?.(new Float32Array(1920));
        lexical?.({ type: 'checker', v: 1, id: 'mistake', timeMs: 200, state: 'confirmed', confidence: 1,
            errorClass: 'omitted_word', location: { surah: 112, ayah: 1, word: 1 } });
        expect(await take.finish()).toBe(finished);
        expect(engine.listen).toHaveBeenCalledOnce();
        expect(engine.startMemorization).toHaveBeenCalledWith({ surah:112, fromAyah:1, toAyah:3 }, { confirm: { after: 'next-word' } });
        expect(engine.listen).toHaveBeenCalledWith(words, expect.objectContaining({ prepared }));
        expect(onWord).toHaveBeenCalledWith(expect.objectContaining({ location: { surah: 112, ayah: 1, word: 2 } }));
        expect(push.mock.calls.map(([audio]) => audio.length)).toEqual([1920, 1]);
        expect(push.mock.calls[1][0][0]).toBe(0.25);
        expect(engine.dispose).toHaveBeenCalledOnce();
        expect(onError).not.toHaveBeenCalled();
    });
});
