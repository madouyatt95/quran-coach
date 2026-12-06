import {create} from 'zustand';
import {persist} from '../../../lib/profilePersist';
import {canonicalTajwidRule} from '../../../lib/interactiveMushaf/tajwidRules';

export type StudyMode = 'lecture' | 'memorisation';
export type StudyProfile = {
    remember: boolean;
    colors: boolean;
    hiddenRules: string[];
    onlyRule: string | null;
    recitalColors: 'always' | 'after' | 'request' | 'never';
    frameVerse: boolean;
    underlineWord: boolean;
    markReview: boolean;
    alerts: string[];
    feedback: 'live' | 'review';
};
export const alertLabels = ['Mot omis', 'Mot différent', 'Mot ajouté', 'Passage sauté'];
const defaults: StudyProfile = {
    remember:true, colors: true, hiddenRules: [], onlyRule: null, recitalColors: 'always',
    frameVerse: true, underlineWord: true, markReview: true, alerts: alertLabels, feedback: 'review',
};
export const useStudyPreferences = create<{
    lecture: StudyProfile; memorisation: StudyProfile;
    change: (mode: StudyMode, patch: Partial<StudyProfile>) => void;
}>()(persist(set => ({
    lecture: defaults, memorisation: {...defaults, feedback:'live'},
    change: (mode, patch) => set(state => ({[mode]: {...state[mode], ...patch}})),
}), {name: 'qc-mushaf-study-profiles-v1', partialize:state=>({
    lecture:state.lecture.remember?state.lecture:{...defaults,remember:false},
    memorisation:state.memorisation.remember?state.memorisation:{...defaults,feedback:'live',remember:false},
})}));

export function ruleVisible(rule: string | null, profile: StudyProfile, show: boolean) {
    if (!rule || !show || !profile.colors) return false;
    const key = canonicalTajwidRule(rule);
    return profile.onlyRule
        ? canonicalTajwidRule(profile.onlyRule) === key
        : !profile.hiddenRules.some(hidden => canonicalTajwidRule(hidden) === key);
}
