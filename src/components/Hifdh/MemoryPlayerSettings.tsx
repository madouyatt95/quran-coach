import { Headphones, Pause, Play, RotateCcw, Square } from 'lucide-react';
import { MUSHAF_RECITERS } from '../../lib/quranApi';
import { PLAYBACK_SPEEDS } from '../../stores/settingsStore';
import type { MemoryPlayerPreferences } from './memoryPlayerPreferences';

interface Props {
    preferences: MemoryPlayerPreferences;
    reciter: string;
    onChange: (values: Partial<MemoryPlayerPreferences>) => void;
    onReciter: (value: string) => void;
    range: string;
    status: string;
    onPlay: () => void;
    onStop: () => void;
    onVerse: () => void;
    onPassage: () => void;
}

export function MemoryPlayerSettings({
    preferences, reciter, onChange, onReciter, range, status, onPlay, onStop, onVerse, onPassage,
}: Props) {
    const active = status !== 'idle';
    const waiting = status === 'loading' || status === 'turn';
    const action = status === 'playing' ? 'Mettre en pause'
        : status === 'paused' ? 'Reprendre' : status === 'loading' ? 'Préparation…'
        : status === 'turn' ? 'À ton tour' : 'Écouter le passage';
    return <div className="memory-player-settings">
        <div className="memory-player-actions">
            <button type="button" className="memory-cta" onClick={onPlay} disabled={waiting}>
                {status === 'playing' ? <Pause/> : <Play/>}
                {action}
            </button>
            {active ? <button type="button" onClick={onStop}><Square/> Arrêter</button>
                : <button type="button" onClick={onVerse}><Headphones/> Écouter le verset</button>}
        </div>
        <button type="button" onClick={onPassage}>Choisir le passage · {range}</button>
        <label>Récitateur
            <select value={reciter} onChange={event => onReciter(event.target.value)}>
                {MUSHAF_RECITERS.map(voice => <option value={voice.id} key={voice.id}>{voice.name}</option>)}
            </select>
        </label>
        <fieldset>
            <legend>Vitesse de lecture</legend>
            <div className="memory-pace">
                {PLAYBACK_SPEEDS.map(speed => <button type="button" key={speed}
                    aria-label={'Vitesse ' + speed.toLocaleString('fr-FR') + '×'}
                    aria-pressed={preferences.speed === speed && !preferences.progressive}
                    onClick={() => onChange({ speed, progressive: false })}>
                    {speed.toLocaleString('fr-FR')}×
                </button>)}
            </div>
        </fieldset>
        <div className="memory-range">
            <label>Répétitions
                <select aria-label="Répétitions" value={preferences.progressive ? 3 : preferences.repetitions} disabled={preferences.progressive}
                    onChange={event => onChange({ repetitions: Number(event.target.value) })}>
                    {Array.from({ length: 20 }, (_, n) => <option key={n + 1} value={n + 1}>{n + 1}</option>)}
                </select>
            </label>
            <label>Répéter
                <select value={preferences.unit} onChange={event => onChange({ unit: event.target.value as MemoryPlayerPreferences['unit'] })}>
                    <option value="verse">Chaque verset</option>
                    <option value="passage">Le passage entier</option>
                </select>
            </label>
        </div>
        <label><input type="checkbox" checked={preferences.loop} onChange={e => onChange({ loop: e.target.checked })}/>
            <RotateCcw aria-hidden="true" size={16}/> Boucle continue
        </label>
        <label><input type="checkbox" checked={preferences.alternate} onChange={e => onChange({ alternate: e.target.checked })}/>
            À mon tour après chaque écoute
        </label>
        <label><input type="checkbox" checked={preferences.progressive} onChange={e => onChange({ progressive: e.target.checked })}/>
            Accélérer sur trois écoutes · 0,5× → 0,75× → 1×
        </label>
        <label><input type="checkbox" checked={preferences.phonetics} onChange={e => onChange({ phonetics: e.target.checked })}/>
            Afficher la phonétique du verset
        </label>
        <label><input type="checkbox" checked={preferences.translation} onChange={e => onChange({ translation: e.target.checked })}/>
            Afficher la traduction française
        </label>
    </div>;
}
