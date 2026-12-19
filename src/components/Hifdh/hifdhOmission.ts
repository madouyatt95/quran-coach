import type { HeardSound, PronunciationSite } from './pronunciationLive';

/**
 * Adjacent words can share their consonants. Only prefer a different gap
 * when removing one whole word makes the full vocalized prefix exact.
 * The speaker must have reached an identifiable part of the next word.
 */
export function vocalizedOmission(sites: readonly PronunciationSite[], stable: readonly HeardSound[], atBoundary = false) {
    const heard = stable.filter(s => s.id >= 2 && s.id <= 37);
    if (heard.length < 3 || heard.length >= sites.length) return;
    const first = heard.findIndex((s, i) => s.id !== sites[i].id);
    if (first < 0) return;
    const singleDifference = !heard.slice(first + 1).some((s, i) => s.id !== sites[first + 1 + i].id);
    // Two very similar endings may differ only by a final vowel. During
    // speech a single changed sound cannot distinguish a pause from a gap.
    // At a verse boundary, ask for a retry only if deleting the penultimate
    // word explains the entire take, including the complete final word.
    if (singleDifference && !atBoundary) return;
    let result: number | undefined;
    let repeated = false;
    for (let start = 0; start <= first;) {
        const word = sites[start].word;
        let next = start + 1;
        while (next < sites.length && sites[next].word === word) next++;
        const size = next - start;
        if (heard.length + size <= sites.length && heard.length - start >= 3 &&
            heard.slice(start).every((s, i) => s.id === sites[next + i].id)) {
            if (size < 2) return;
            if (singleDifference && (sites.at(-1)?.word !== word + 1 || heard.length + size !== sites.length)) return;
            if (result !== undefined) {
                // Two identical adjacent words, but only one occurrence was
                // heard. Ask for the second without attributing a mistake.
                if (repeated || word !== result + 1 || start < size ||
                    !sites.slice(start, next).every((s, i) => sites[start - size + i].word === result &&
                        sites[start - size + i].id === s.id)) return;
                repeated = true;
            }
            const anchor = heard.slice(start, start + 8);
            if (anchor.filter(s => s.id <= 29).length < 2 || !anchor.some(s => s.id >= 31 && s.id <= 36)
                || heard.slice(Math.max(0, start - 3), start + 8).some(s => (s.confidence ?? 0) < .9)) return;
            result = word;
        }
        start = next;
    }
    if (result !== undefined) return { word: result, incomplete: repeated || singleDifference };
}
