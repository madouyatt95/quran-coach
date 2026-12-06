import { Pause, Play, Square } from 'lucide-react';
import { PLAYBACK_SPEEDS } from '../../stores/settingsStore';
import type { MemoryPlayerPreferences } from './memoryPlayerPreferences';
import type { MemoryAudioStatus } from './useMemoryAudio';

const repetitions = Array.from({ length: 20 }, (_, index) => index + 1);
const speedLabel = (speed: number) => speed.toLocaleString('fr-FR') + '×';

export function MemoryInlinePlayer({ preferences, status, progress, disabled, onPlay, onChange }: {
    preferences: MemoryPlayerPreferences;
    status: MemoryAudioStatus;
    progress: string;
    disabled: boolean;
    onPlay: () => void;
    onChange: (change: Partial<MemoryPlayerPreferences>) => void;
}) {
    const waiting = status === 'loading' || status === 'turn';
    const action = status === 'playing' ? 'Mettre en pause' : status === 'paused' ? 'Reprendre l’écoute'
        : waiting ? 'Arrêter l’écoute' : 'Écouter le passage';
    return <div className="memory-dock-transport" role="group" aria-label="Lecteur de mémorisation">
        <button className="memory-play-button" type="button" aria-label={action} disabled={disabled} onClick={onPlay}>
            {status === 'playing' ? <Pause/> : waiting ? <Square/> : <Play/>}
            <small>{progress}</small>
        </button>
        <select aria-label="Vitesse" title="Vitesse" value={preferences.progressive ? 'progressive' : preferences.speed}
            onChange={event => onChange({ speed: Number(event.target.value), progressive: false })}>
            {preferences.progressive && <option value="progressive" disabled>Auto</option>}
            {PLAYBACK_SPEEDS.map(speed => <option key={speed} value={speed}>{speedLabel(speed)}</option>)}
        </select>
        <select aria-label="Répétitions" title="Répétitions" value={preferences.progressive ? 'progressive' : preferences.repetitions}
            onChange={event => onChange({ repetitions: Number(event.target.value), progressive: false })}>
            {preferences.progressive && <option value="progressive" disabled>×3</option>}
            {repetitions.map(count => <option key={count} value={count}>×{count}</option>)}
        </select>
    </div>;
}
