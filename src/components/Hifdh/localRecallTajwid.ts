import type { TajweedSegment } from '../../lib/interactiveMushaf/model';

type RuleRun = [start: number, end: number, rule: number];
type VerseRuns = [checksum: string, words: [wordIndex: number, runs: RuleRun[]][]];
interface TajwidPack { version: 1; rules: string[]; surahs: VerseRuns[][] }

let loadingPack: Promise<TajwidPack | null> | null = null;

export function loadLocalRecallTajwid(): Promise<TajwidPack | null> {
    if (!loadingPack) {
        loadingPack = fetch('/data/hafs-tajwid-v1.json').then(async response => {
            if (!response.ok) throw new Error('Données locales du tajwid indisponibles');
            const data = await response.json() as TajwidPack;
            if (data.version !== 1 || data.surahs.length !== 114 || !data.rules.length) {
                throw new Error('Édition locale du tajwid inconnue');
            }
            return data;
        }).catch(() => {
            loadingPack = null;
            return null;
        });
    }
    return loadingPack;
}

function checksum(words: readonly string[]): string {
    let value = 0x811c9dc5;
    const verse = words.join(' ');
    for (let i = 0; i < verse.length; i++) value = Math.imul(value ^ verse.charCodeAt(i), 0x01000193);
    return (value >>> 0).toString(16).padStart(8, '0');
}

function wordSegments(text: string, runs: RuleRun[], rules: string[]): TajweedSegment[] {
    const segments: TajweedSegment[] = [];
    let cursor = 0;
    for (const [start, end, rule] of runs) {
        if (!rules[rule] || start < cursor || end <= start || end > text.length) return [{ text, rule: null }];
        if (start > cursor) segments.push({ text: text.slice(cursor, start), rule: null });
        segments.push({ text: text.slice(start, end), rule: rules[rule] });
        cursor = end;
    }
    if (cursor < text.length) segments.push({ text: text.slice(cursor), rule: null });
    return segments;
}

export function recallVerseTajwid(pack: TajwidPack | null, surah: number, ayah: number, words: string[]) {
    const record = pack?.surahs[surah - 1]?.[ayah - 1];
    // Use this edition's offsets only when the exact original characters still match.
    if (!pack || !record || checksum(words) !== record[0]) return new Map<number, TajweedSegment[]>();
    return new Map(record[1].flatMap(([wordIndex, runs]) => {
        const word = words[wordIndex];
        return word ? [[wordIndex, wordSegments(word, runs, pack.rules)] as const] : [];
    }));
}

export function recallWordSegments(words: string[], annotations: Map<number, TajweedSegment[]>, from: number, to: number) {
    const result: TajweedSegment[] = [];
    for (let i = from; i <= to; i++) {
        if (i > from) result.push({ text: ' ', rule: null });
        result.push(...(annotations.get(i) ?? [{ text: words[i], rule: null }]));
    }
    return result;
}
