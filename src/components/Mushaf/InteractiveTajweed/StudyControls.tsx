import {RULES} from '../../../lib/interactiveMushaf/ruleLabels';
import {alertLabels,useStudyPreferences,type StudyMode,type StudyProfile} from './studyPreferences';

export function StudyControls({mode, showRules = true}: {mode: StudyMode; showRules?: boolean}) {
    const profile = useStudyPreferences(s => s[mode]);
    const change = useStudyPreferences(s => s.change);
    const update = (patch: Partial<StudyProfile>) => change(mode, patch);
    const toggle = (list: string[], key: string) => list.includes(key) ? list.filter(item => item !== key) : [...list, key];
    return <div className="study-controls">
        <label><input type="checkbox" checked={profile.remember} onChange={e=>update({remember:e.target.checked})}/> Mémoriser mes réglages pour {mode === 'lecture' ? 'Lecture' : 'Mémorisation'}</label>
        {showRules&&<details><summary>Règles à afficher</summary>
            <label><input type="checkbox" checked={profile.colors} onChange={e => update({colors:e.target.checked})}/> Couleurs du tajwid</label>
            {profile.onlyRule && <button onClick={()=>update({onlyRule:null})}>Toutes mes règles · quitter {RULES[profile.onlyRule]}</button>}
            <fieldset disabled={!profile.colors || !!profile.onlyRule}>{Object.entries(RULES).map(([rule,label]) =>
                <label key={rule}><input type="checkbox" checked={!profile.hiddenRules.includes(rule)} onChange={()=>update({hiddenRules:toggle(profile.hiddenRules, rule)})}/> {label}</label>)}</fieldset>
            <label>Pendant ma récitation <select aria-label="Pendant ma récitation" value={profile.recitalColors} onChange={e=>update({recitalColors:e.target.value as StudyProfile['recitalColors']})}>
                <option value="always">Toujours afficher les couleurs</option><option value="after">Après ma tentative</option><option value="request">Sur demande</option>
            </select></label>
        </details>}
        <details><summary>Guide visuel</summary>{([['frameVerse','Encadrer le verset'],['underlineWord','Souligner le mot courant'],['markReview','Repérer les mots à revoir']] as const).map(([key,label]) =>
            <label key={key}><input type="checkbox" checked={profile[key]} onChange={e=>update({[key]:e.target.checked})}/> {label}</label>)}</details>
        {mode==='memorisation' && <details><summary>Choisir ce que le coach me signale</summary>
            {alertLabels.map(label=><label key={label}><input type="checkbox" checked={profile.alerts.includes(label)} onChange={()=>update({alerts:toggle(profile.alerts,label)})}/> {label}</label>)}
            <label>Afficher les signalements <select aria-label="Afficher les signalements" value={profile.feedback} onChange={e=>update({feedback:e.target.value as StudyProfile['feedback']})}><option value="review">Au bilan</option><option value="live">Pendant ma récitation</option></select></label>
        </details>}
    </div>;
}
