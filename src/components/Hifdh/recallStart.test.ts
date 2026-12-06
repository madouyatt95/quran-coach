import { describe, expect, it } from 'vitest';
import { createEngine, loadReferenceIndex, MEMORIZATION_CLASSES, MODEL_REGISTRY,
    type CheckerEvent, type PositionEvent, type ReferenceAssetV3 } from '@tilawa/hifdh-v2';
import { referenceFromWord, restoreRecallPositions } from './recallStart';

const ayah = {
    s: 112, a: 1, w: ['قُلْ', 'هُوَ', 'ٱللَّهُ', 'أَحَدٌ'], p: 'قuل|هuوa|لAهu|ءaحaد', o: [0, 4, 9, 14],
    aux: { gem: '0000000001000000000', madd: '0000000000100000000', tafkheem: '2000000002200000000',
        ghunna: '0000000000000000000', qalqalah: '0000000000000000002' },
    waqf: [['قuل'], ['هuو'], ['لAه'], ['ءaحaد']], wm: [0, 1, 5, 0],
    iso: [['قuل'], ['هuوa'], ['ءaلAهu'], ['ءaحaد']], we: 'ءaحaدuن',
};
const asset: ReferenceAssetV3 = {
    version: 'ref-v3', profile: {}, inventory: { id: 'tilawa-atomic-v3', size: 38, compact_tokens: '|قuلهوaAءحدن' },
    ayahs: [{ ...ayah, s: 1 }, { ...ayah, s: 1, a: 2 }, ayah, { ...ayah, a: 2 }],
};

describe('coach start on a printed word', () => {
    it('restricts the pronunciation reference to the selected suffix and keeps the following verse intact', () => {
        const scoped = referenceFromWord(asset, 112, 1, 2, 3);
        expect(scoped.ayahs.slice(0, 2)).toEqual(asset.ayahs.slice(0, 2));
        expect(scoped.ayahs[2]).toMatchObject({
            w: ['ٱللَّهُ', 'أَحَدٌ'], p: 'لAهu|ءaحaد', o: [0, 5], iso: [['ءaلAهu'], ['ءaحaد']],
        });
        expect(scoped.ayahs[2].aux.gem).toBe(ayah.aux.gem.slice(9));
        expect(scoped.ayahs[3]).toEqual(asset.ayahs[3]);
        const index = loadReferenceIndex(scoped);
        expect(index.wordText?.[index.words.findIndex(word => word.surah === 112)]).toBe('ٱللَّهُ');
        const engine = createEngine({ reference: index, model: {
            manifest: MODEL_REGISTRY.tiers.find(tier => tier.tier === 'lite')!.manifest,
            supported: [...MEMORIZATION_CLASSES],
            backend: { name: 'test', async run() { throw Error('Aucun audio attendu.'); }, async release() {} },
        } });
        const session = engine.startMemorization({ surah: 112, fromAyah: 1, toAyah: 2 });
        expect(session.passage?.from).toEqual({ surah: 112, ayah: 1, word: 1 });
        session.dispose();
        expect(asset.ayahs[2].w).toHaveLength(4);
    });

    it('restores the original word numbers in tracking and corrections', () => {
        const first = { surah: 112, ayah: 1, word: 1 };
        const next = { surah: 112, ayah: 2, word: 1 };
        const position: PositionEvent = { type: 'position', v: 1, timeMs: 2000, referenceVersion: 'ref-v3',
            state: 'locked', expected: first, observed: [{ word: next, span: { start: first, end: next }, cost: 0, per: 0, confidence: 1 }] };
        const error: CheckerEvent = { type: 'checker', v: 1, id: 'test', timeMs: 50, errorClass: 'omitted_word',
            location: first, confidence: 1, state: 'confirmed' };
        expect(restoreRecallPositions(position, 112, 1, 3)).toMatchObject({
            expected: { ...first, word: 3 },
            observed: [{ word: next, span: { start: { ...first, word: 3 }, end: next } }],
        });
        expect(restoreRecallPositions(error, 112, 1, 3)).toMatchObject({ location: { ...first, word: 3 } });
        expect(() => referenceFromWord(asset, 112, 1, 2, 5)).toThrow('Mot de départ indisponible.');
    });
});
