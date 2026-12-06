import type { EngineEvent } from '@tilawa/hifdh-v2';

export interface RecallEvidence {
    position: { ayah: number; word: number } | null;
    heard: Set<string>;
    issues: Record<string, { key: string; label: string }>;
}
export const emptyEvidence = (): RecallEvidence => ({ position: null, heard: new Set(), issues: {} });
const labels: Partial<Record<Extract<EngineEvent, { type: 'checker' }>['errorClass'], string>> = {
    omitted_word: 'Mot omis', added_word: 'Mot ajouté', wrong_word: 'Mot différent', skipped_passage: 'Passage sauté',
};
export const recallIssueLabel = (errorClass: keyof typeof labels) => labels[errorClass];

export function applyEvidence(state: RecallEvidence, event: EngineEvent, surah: number, from: number, to: number, verses: string[][]): RecallEvidence {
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
    else if (issues[event.id]) delete issues[event.id];
    else return state;
    return { ...state, issues };
}
