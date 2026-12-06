import { useId, type RefObject } from 'react';
import { ArrowRight, AudioLines, Headphones, RotateCcw, SkipForward, Volume2 } from 'lucide-react';
import { coachFindingLabel } from './PronunciationPractice';
import type { PracticeFinding } from './pronunciationFeedback';
import type { CoachSpeech } from './coachSpeech';
import { CoachPortrait } from './CoachPortrait';

type TurnPhase = 'model' | 'repeat' | 'repeat-clearer' | 'opening' | 'checking' | 'retry' | 'silent';
const messages = {
    model: 'Écoute l’exemple',
    repeat: 'À toi de répéter',
    'repeat-clearer': 'Répète le mot plus distinctement',
    opening: 'Le micro se rouvre',
    checking: 'Vérification du mot',
    retry: 'Répète le mot surligné',
    silent: 'L’exemple audio est indisponible',
} satisfies Record<TurnPhase, string>;

export function MemoryCoachTurn({ ayah, words, first, last, finding, phase, portrait, audio, speech, onReplay, onContext, onRetry, onSkip }: {
    ayah:number; words:readonly string[]; first:number; last:number; finding:PracticeFinding;
    phase:TurnPhase; portrait:boolean; audio:RefObject<HTMLAudioElement|null>; speech?:CoachSpeech;
    onReplay:()=>void; onContext:()=>void; onRetry:()=>void; onSkip:()=>void;
}) {
    const title = useId();
    const busy = phase==='model' || phase==='opening' || phase==='checking';
    const timing = finding.kind==='madd' || finding.kind==='qalqalah';
    const expectedWord = words.slice(first - 1, last).join(' ');
    const contextStart = Math.max(0, first - 2);
    const example = phase==='model' ? speech : undefined;
    return <section className="memory-coach-turn" aria-labelledby={title} data-phase={phase} data-finding={finding.kind}>
        <header className="memory-coach-turn-intro">
            {portrait && <CoachPortrait audio={audio} speech={example}/>}
            <div className="memory-coach-turn-heading">
                <small>Verset {ayah}{finding.kind!=='word' && finding.experimental ? ' · Vérification expérimentale' : ''}</small>
                <h2 id={title}>{coachFindingLabel(finding)}</h2>
            </div>
            <strong className="memory-coach-turn-word" lang="ar" dir="rtl">{expectedWord}</strong>
        </header>
        {finding.kind!=='word' && <dl className="memory-coach-turn-compare" data-timing={timing || undefined}>
            <div data-sound="heard">
                <dt>Entendu</dt>
                <dd>{finding.observedGlyph && <b lang="ar" dir="rtl">{finding.observedGlyph}</b>}{finding.observed}</dd>
            </div>
            <ArrowRight aria-hidden="true"/>
            <div data-sound="target">
                <dt>Attendu</dt>
                <dd>{finding.targetGlyph && <b lang="ar" dir="rtl">{finding.targetGlyph}</b>}{finding.target}</dd>
            </div>
        </dl>}
        <p className="memory-coach-turn-context" lang="ar" dir="rtl">
            {words.slice(contextStart, last + 1).map((text,index) => {
                const word = contextStart + index + 1;
                const spoken = example?.word===word;
                return word>=first && word<=last
                    ? <mark key={word} data-speaking={spoken || undefined}>{text}</mark>
                    : <span key={word} data-speaking={spoken || undefined}>{text}</span>;
            })}
        </p>
        <p className="memory-coach-turn-instruction" role="status"><AudioLines aria-hidden="true"/>{messages[phase]}</p>
        <div className="memory-coach-turn-actions">
            <button type="button" disabled={busy} onClick={onReplay}><Volume2/> Écouter le mot</button>
            {words.length>1 && <button type="button" disabled={busy} onClick={onContext}><Headphones/> Le passage</button>}
            {(phase==='retry' || phase==='silent') && <button type="button" onClick={onRetry}><RotateCcw/> Répéter</button>}
            <button type="button" disabled={phase==='opening'||phase==='checking'} onClick={onSkip}><SkipForward/> Passer</button>
        </div>
    </section>;
}
