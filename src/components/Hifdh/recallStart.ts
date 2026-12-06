import type { EngineEvent, ReferenceAssetV3 } from '@tilawa/hifdh-v2';

/** Give Tilawa the actual suffix while keeping its pronunciation alternatives and timing labels aligned. */
export function referenceFromWord(asset: ReferenceAssetV3, surah: number, fromAyah: number, toAyah: number, fromWord: number): ReferenceAssetV3 {
    const ayahs = asset.ayahs.filter(row => row.s === surah && row.a >= fromAyah && row.a <= toAyah);
    const first = ayahs[0];
    if (!first || first.a !== fromAyah || fromWord < 1 || fromWord > first.w.length) {
        throw new RangeError('Mot de départ indisponible.');
    }
    const index = fromWord - 1;
    const offset = first.o[index];
    const { gem, madd, tafkheem, ghunna, qalqalah } = first.aux;
    const suffix = {
        ...first,
        w: first.w.slice(index),
        p: first.p.slice(offset),
        o: first.o.slice(index).map(value => value - offset),
        iso: first.iso.slice(index),
        waqf: first.waqf.slice(index),
        wm: first.wm.slice(index),
        aux: { gem: gem.slice(offset), madd: madd.slice(offset), tafkheem: tafkheem.slice(offset),
            ghunna: ghunna.slice(offset), qalqalah: qalqalah.slice(offset) },
    };
    // The tracker recognises the basmala and the opening of Al-Fatiha using these two source rows.
    const opening = asset.ayahs.filter(row => row.s === 1 && row.a <= 2 && !ayahs.includes(row));
    const reference = [...opening, suffix, ...ayahs.slice(1)].sort((a, b) => a.s - b.s || a.a - b.a);
    return { ...asset, ayahs: reference };
}

/** Only the cropped verse has local word numbers. Restore the Mushaf numbering before following or reporting it. */
export function restoreRecallPositions(event: EngineEvent, surah: number, ayah: number, fromWord: number): EngineEvent {
    const restore = <T extends { surah: number; ayah: number; word: number }>(word: T): T =>
        word.surah === surah && word.ayah === ayah ? { ...word, word: word.word + fromWord - 1 } : word;
    if (event.type === 'checker') return { ...event, location: restore(event.location) };
    if (event.type !== 'position') return event;
    const candidate = (item: (typeof event.observed)[number]) => ({
        ...item, word: restore(item.word), span: { start: restore(item.span.start), end: restore(item.span.end) },
    });
    const relocated = event.relocated && { from: restore(event.relocated.from), to: restore(event.relocated.to) };
    return {
        ...event,
        expected: event.expected && restore(event.expected),
        observed: event.observed.map(candidate),
        ...(event.hypotheses && { hypotheses: event.hypotheses.map(candidate) }),
        ...(relocated && { relocated }),
    };
}
