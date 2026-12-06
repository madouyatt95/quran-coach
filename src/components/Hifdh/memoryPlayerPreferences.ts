import { create } from 'zustand';
import { persist } from '../../lib/profilePersist';
import { profileStorage } from '../../lib/profileStorage';
import { readHifdhSession } from '../../lib/hifdhSession';
import { useSettingsStore } from '../../stores/settingsStore';

export interface MemoryPlayerPreferences {
    speed: number;
    repetitions: number;
    unit: 'verse' | 'passage';
    loop: boolean;
    alternate: boolean;
    progressive: boolean;
    phonetics: boolean;
    translation: boolean;
}

const legacy = readHifdhSession(profileStorage);
const defaults: MemoryPlayerPreferences = {
    speed: legacy?.speed ?? useSettingsStore.getState().playbackSpeed,
    repetitions: legacy?.repeats ?? 1,
    unit: 'verse',
    loop: false,
    alternate: legacy?.alternate === true,
    progressive: legacy?.progressive === true,
    phonetics: legacy?.phonetics === true,
    translation: false,
};
export const useMemoryPlayerPreferences = create<{
    options: MemoryPlayerPreferences;
    update: (values: Partial<MemoryPlayerPreferences>) => void;
}>()(persist(set => ({
    options: defaults,
    update: values => set(({ options }) => ({ options: { ...options, ...values } })),
}), {
    name: 'qc-memory-audio-v1',
    merge: (saved, state) => ({
        ...state,
        options: {...state.options, ...(saved as {options?:Partial<MemoryPlayerPreferences>}|undefined)?.options},
    }),
}));
