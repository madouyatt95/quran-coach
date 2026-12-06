import { ChevronRight } from 'lucide-react';
import { RULES } from '../../lib/interactiveMushaf/ruleLabels';
import { canonicalTajwidRule } from '../../lib/interactiveMushaf/tajwidRules';
import { useStudyPreferences } from '../Mushaf/InteractiveTajweed/studyPreferences';
import { fallbackRuleColor, tajwidColorGroups } from '../Mushaf/InteractiveTajweed/glyphStyle';
import { memoryPaperTheme, useMemoryEdition } from './memoryEdition';
import './MemoryTajwid.css';

const mainRules = [
    'ghunnah', 'qalqalah', 'idgham_ghunnah', 'idgham_wo_ghunnah', 'iqlab', 'ikhafa',
    'ikhafa_shafawi', 'idgham_shafawi', 'madda_necessary', 'madda_obligatory', 'madda_permissible',
];
const extras = ['madda_normal', 'madda_separated', 'ham_wasl', 'silent', 'laam_shamsiyah', 'idgham_mutajanisayn', 'idgham_mutaqaribayn', 'tafkhim'];
type SwitchProps = {
    label: string;
    checked: boolean;
    onChange: (value: boolean) => void;
    color?: string;
};

function TajwidSwitch({ label, checked, onChange, color }: SwitchProps) {
    return <label className="memory-rule-switch">
        <span className="memory-rule-label">
            {color && <span className="memory-tajwid-dot" style={{ backgroundColor: color }} aria-hidden="true"/>}
            {label}
        </span>
        <input role="switch" type="checkbox" checked={checked}
            onChange={event => onChange(event.target.checked)}/>
    </label>;
}

export function MemoryTajwid({ openRules }: { openRules: () => void }) {
    const profile = useStudyPreferences(state => state.memorisation);
    const change = useStudyPreferences(state => state.change);
    const hizb = useMemoryEdition(state => state.options.hizb);
    const changeEdition = useMemoryEdition(state => state.change);
    const update = (patch: Partial<typeof profile>) => change('memorisation', patch);
    const hiddenRules = profile.hiddenRules.map(canonicalTajwidRule);
    const included = mainRules.filter(rule => !hiddenRules.includes(rule)).length;

    return <div className="memory-tajwid">
        <div className="memory-tajwid-card">
            <TajwidSwitch label="Couleurs du tajwid" checked={profile.colors} onChange={colors => update({ colors })}/>
            <button type="button" className="memory-rules-entry" onClick={openRules}>
                <span>Règles à afficher<small>{included} / {mainRules.length} règles principales</small></span>
                <ChevronRight size={17}/>
            </button>
        </div>
        <div className="memory-tajwid-card">
            <TajwidSwitch label="Repères de hizb" checked={hizb} onChange={value => changeEdition({ hizb:value })}/>
        </div>
        <label>Pendant ma récitation
            <select value={profile.recitalColors} onChange={event => update({ recitalColors: event.target.value as typeof profile.recitalColors })}>
                <option value="always">Toujours afficher</option>
                <option value="after">Révéler avec les mots récités</option>
                <option value="request">Afficher sur demande</option>
                <option value="never">Masquer pendant la récitation</option>
            </select>
        </label>
    </div>;
}

export function MemoryTajwidRules() {
    const profile = useStudyPreferences(state => state.memorisation);
    const change = useStudyPreferences(state => state.change);
    const paper = useMemoryEdition(state => memoryPaperTheme(state.options.paper));
    const update = (patch: Partial<typeof profile>) => change('memorisation', patch);
    const hiddenRules = profile.hiddenRules.map(canonicalTajwidRule);
    const selected = profile.onlyRule ? canonicalTajwidRule(profile.onlyRule) : '';

    function renderRule(rule: string) {
        const checked = !hiddenRules.includes(rule);
        return <TajwidSwitch key={rule} label={RULES[rule]} checked={checked}
            color={fallbackRuleColor(rule, paper)}
            onChange={enabled => update({
                onlyRule: null,
                hiddenRules: enabled
                    ? hiddenRules.filter(hidden => hidden !== rule)
                    : [...new Set([...hiddenRules, rule])],
            })}/>;
    }

    return <div className="memory-tajwid">
        {!profile.colors && <p>Les couleurs sont coupées sur la page. Les règles choisies s’appliqueront quand tu les réactiveras.</p>}
        <div className="memory-tajwid-card" aria-label="Règles principales">
            {mainRules.map(renderRule)}
        </div>
        <details>
            <summary>Autres signes et règles</summary>
            {extras.map(renderRule)}
        </details>
        <label>Travailler une règle
            <select value={selected} onChange={event => update({ onlyRule: event.target.value || null, colors: true })}>
                <option value="">Toutes les règles choisies</option>
                {[...mainRules,...extras].map(rule => <option key={rule} value={rule}>{RULES[rule]}</option>)}
            </select>
        </label>
        <details>
            <summary>Légende du Mushaf</summary>
            <ul className="memory-tajwid-legend">
                {tajwidColorGroups.map(group=><li key={group.label}>
                    <span className="memory-tajwid-dot" style={{backgroundColor:group.shades[paper]}} aria-hidden="true"/>
                    {group.label}
                </li>)}
            </ul>
        </details>
        <a className="memory-tajwid-source" href="https://github.com/cpfair/quran-tajweed" target="_blank" rel="noreferrer">
            Source des annotations hors ligne · CC BY 4.0
        </a>
    </div>;
}
