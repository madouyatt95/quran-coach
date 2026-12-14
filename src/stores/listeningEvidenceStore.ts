import {profileStorage} from '../lib/profileStorage';
import { create } from 'zustand';
import {persist} from '../lib/profilePersist';
import {createJSONStorage} from 'zustand/middleware';

export interface ListeningEvidence {
    id: string;
    surah: number;
    ayah?: number;
    at: string;
    source: 'mushaf' | 'memorisation' | 'lecteur' | 'passage';
}

interface ListeningEvidenceState {
    entries: ListeningEvidence[];
    recordVerse: (surah: number, ayah: number, source: ListeningEvidence['source']) => void;
    recordSurah: (surah: number) => void;
    remove: (id: string) => void;
}

// History is best effort. A denied or full storage must not interrupt the
// media 'ended' handler. Zustand still holds the current session in memory.
const evidenceStorage = createJSONStorage(() => ({
    getItem(key: string) {
        try { return profileStorage.getItem(key); } catch { return null; }
    },
    setItem(key: string, value: string) {
        try { profileStorage.setItem(key, value); } catch { /* memory only */ }
    },
    removeItem(key: string) {
        try { profileStorage.removeItem(key); } catch { /* memory only */ }
    },
}));

let nextLocalId = 0;
const evidenceId = () => globalThis.crypto?.randomUUID?.() ?? Date.now() + '-' + ++nextLocalId;

export const useListeningEvidenceStore = create<ListeningEvidenceState>()(persist((set) => ({
    entries: [],
    recordVerse: (surah, ayah, source) => set(state => {
        if (!Number.isInteger(surah) || surah < 1 || surah > 114 || !Number.isInteger(ayah) || ayah < 1) return state;
        return { entries: [{ id: evidenceId(), surah, ayah, at: new Date().toISOString(), source }, ...state.entries].slice(0, 2000) };
    }),
    recordSurah: surah => set(state => {
        if (!Number.isInteger(surah) || surah < 1 || surah > 114) return state;
        return { entries: [{ id: evidenceId(), surah, at: new Date().toISOString(), source: 'lecteur' as const }, ...state.entries].slice(0, 2000) };
    }),
    remove: id => set(state => ({ entries: state.entries.filter(entry => entry.id !== id) })),
}), { name: 'quran-coach-listening-evidence-v1', storage: evidenceStorage }));
