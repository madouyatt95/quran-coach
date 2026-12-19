import type { EngineEvent, PositionEvent } from '@tilawa/hifdh-v2';

export interface RecallEvidence {
    position: { ayah: number; word: number } | null;
    heard: Set<string>;
    issues: Record<string, { key: string; label: string; tentative?: boolean; confidence?: number }>;
}
export const emptyEvidence = (): RecallEvidence => ({ position: null, heard: new Set(), issues: {} });
const labels: Partial<Record<Extract<EngineEvent, { type: 'checker' }>['errorClass'], string>> = {
    omitted_word: 'Mot omis', added_word: 'Mot ajouté', wrong_word: 'Mot différent', skipped_passage: 'Passage sauté',
};
export const recallIssueLabel = (errorClass: keyof typeof labels) => labels[errorClass];

/** An explicit masked review must stop on confirmed gaps even when the
 * generic listener is configured to give its other feedback at the end. */
export function isRecallGap(label: string) {
    return label === labels.omitted_word || label === labels.skipped_passage;
}

export function rewindRecall(heard: Set<string>, verse: number, word: number) {
    const remaining = new Set<string>();
    for (const key of heard) {
        const [v, w] = key.split(':').map(Number);
        if (v < verse || (v === verse && w < word)) remaining.add(key);
    }
    return remaining.size === heard.size ? heard : remaining;
}

// Tilawa can lock several words into a fresh take. Its cursor is the
// *last* word, while the beginning of the aligned span tells us whether
// the learner included the requested word at all.
export function reviewRetryVerdict(key: string, event: PositionEvent, verseLength: number) {
    const best = event.observed[0];
    if (!best || event.state !== 'locked' || event.hold || event.spanHold) return 'waiting';
    const [verse, word] = key.split(':').map(Number);
    const { start, end } = best.span;
    if (end.ayah < verse || (end.ayah === verse && end.word < word)) return 'waiting';
    const distance = end.ayah === verse ? end.word - word
        : end.ayah === verse + 1 ? verseLength - word + end.word : Infinity;
    const local = distance <= 3;
    if (best.confidence >= .70 && best.per <= .10) {
        if (start.ayah > verse || (start.ayah === verse && start.word > word)) return 'missed';
        if (local && start.ayah === verse && start.word === word) return 'matched';
    }
    // A long clean tail is not evidence that the first word was corrected.
    return local ? 'waiting' : 'missed';
}

export function applyEvidence(state: RecallEvidence, event: EngineEvent, surah: number, from: number, to: number, verses: string[][], review = false): RecallEvidence {
    const ref = event.type === 'position' && event.state === 'locked' ? event.observed[0]?.word : event.type === 'checker' ? event.location : null;
    if (!ref || ref.surah !== surah || ref.ayah < from || ref.ayah > to || !verses[ref.ayah - 1]?.[ref.word - 1]) return state;
    const key = ref.ayah + ':' + ref.word;
    if (event.type === 'position') {
        if (state.position?.ayah === ref.ayah && state.position.word === ref.word) return state;
        return { ...state, position: ref, heard: new Set([...state.heard, key]) };
    }
    if (event.type !== 'checker') return state;
    const issues = { ...state.issues };
    const label = recallIssueLabel(event.errorClass);
    if (event.state === 'confirmed' && label) issues[event.id] = { key, label };
    else if (review && event.state === 'suspected' && event.confidence >= .75 && label && isRecallGap(label)) {
        issues[event.id] = { key, label, tentative: true, confidence: event.confidence };
    }
    else if (issues[event.id]) delete issues[event.id];
    else return state;
    return { ...state, issues };
}

export function pendingRecallGap(state: RecallEvidence) {
    const position = state.position;
    if (!position) return;
    return Object.entries(state.issues).find(([, issue]) => {
        if (!issue.tentative || state.heard.has(issue.key)) return false;
        const [verse, word] = issue.key.split(':').map(Number);
        const distance = (issue.confidence ?? 0) >= .85 ? 1 : 2;
        return position.ayah > verse || (position.ayah === verse && position.word >= word + distance);
    });
}
