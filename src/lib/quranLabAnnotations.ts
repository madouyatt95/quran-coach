import type { QuranLabAnnotations } from './quranLabFeedback';

type Lengthening = QuranLabAnnotations['lengthening'][number];
export type QuranLabAnnotationRow = readonly [
    unitSequence: string,
    lengthening: ReadonlyArray<readonly [number, Lengthening['class'], readonly number[]]>,
    geminate: readonly number[],
];

export function matchQuranLabAnnotations(
    row: QuranLabAnnotationRow | undefined,
    expected: ArrayLike<number>,
): QuranLabAnnotations | undefined {
    if (!row) return undefined;
    const [encoded, lengths, geminate] = row;
    const reference = atob(encoded);
    if (reference.length !== expected.length) return undefined;
    for (let i = 0; i < reference.length; i++) {
        if (reference.charCodeAt(i) !== expected[i]) return undefined;
    }
    return {
        lengthening: lengths.map(([unit, kind, scoring]) => ({ unit, class: kind, scoring })),
        geminate,
    };
}

export async function loadQuranLabAnnotationRow(surah: number, ayah: number, signal: AbortSignal) {
    const rows = await loadQuranLabAnnotationRows(surah, signal);
    return rows?.[ayah-1];
}

const annotationCache = new Map<number, readonly QuranLabAnnotationRow[]>();
export async function loadQuranLabAnnotationRows(surah: number, signal: AbortSignal) {
    const saved=annotationCache.get(surah);
    if (saved) return saved;
    try {
        const response = await fetch('/data/quranlab-phonetics-v1/' + surah + '.json', { signal });
        if (!response.ok) return undefined;
        const rows: QuranLabAnnotationRow[] = await response.json();
        if (!Array.isArray(rows) || signal.aborted) return undefined;
        if (annotationCache.size>=24) annotationCache.delete(annotationCache.keys().next().value!);
        annotationCache.set(surah,rows);
        return rows;
    } catch {
        return undefined;
    }
}
