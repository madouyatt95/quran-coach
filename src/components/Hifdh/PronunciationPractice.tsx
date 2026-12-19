import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Headphones, Mic, RotateCcw, Square } from 'lucide-react';
import type { useQuranLabPractice } from './useQuranLabPractice';
import { recognitionRange } from './localRecallPage';
import type { PracticeFinding } from './pronunciationFeedback';
import type { TajwidCoachOptions } from './pronunciationTiming';

type Practice = ReturnType<typeof useQuranLabPractice>;
export type CoachExample = 'word' | 'context' | 'compare' | 'learner' | 'reference';
const labels = {
    cons_sub: 'Lettre incorrecte',
    cons_del: 'Lettre manquante',
    vowel_sub: 'Voyelle incorrecte',
    vowel_del: 'Voyelle manquante',
    vowel_ins: 'Voyelle ajoutée',
    short_to_long: 'Voyelle trop longue',
    long_to_short: 'Voyelle trop courte',
    madd: 'Durée du madd',
    gemination: 'Chadda peu audible',
    qalqalah: 'Qalqala peu audible',
} satisfies Record<Exclude<PracticeFinding, { kind:'word' }>['check'], string>;
export const coachFindingLabel = (finding: PracticeFinding) => finding.kind === 'word' ? finding.label : labels[finding.check];

export function coachTargetWord({surah,ayah,words,matchesPrint,finding}:{
    surah:number; ayah:number; words:readonly string[]; matchesPrint:boolean; finding:PracticeFinding;
}) {
    const [first,last]=matchesPrint ? recognitionRange(surah+':'+ayah,finding.word) : [finding.word,finding.word];
    return words.slice(first-1,last).join(' ');
}

export function usePronunciationControls({ practice, enabled, startWord, finding, playModel, stopModel, primeModel, onWord }: {
    practice: Practice; enabled: boolean; startWord: number; finding?: PracticeFinding;
    playModel: (finding?: PracticeFinding, example?: CoachExample, isRetry?: boolean, unclear?: boolean, attempt?: number, clipUrl?: string) => Promise<boolean | undefined>;
    stopModel: () => void; primeModel: () => void; onWord: (index: number) => void;
}) {
    const [silentModel, setSilentModel] = useState<PracticeFinding | null>(null);
    const example = useRef<CoachExample | undefined>(undefined);
    function start(options: Parameters<Practice['start']>[0] = {}) {
        stopModel();
        primeModel();
        setSilentModel(null);
        onWord(0);
        void practice.start(options);
    }
    function begin() {
        if (finding) start({ fromWord: finding.word, repeat: practice.correction?.finding, repeatClipUrl: practice.correction?.clipUrl, repeatAttempt: practice.correction?.attempt ?? 0 });
        else if (['done','error'].includes(practice.status) && practice.resumedAt > 1) start({ fromWord: practice.resumedAt });
        else start({ printedWord: startWord });
    }
    const actions = useRef({ playModel,start });
    actions.current = { playModel,start };
    const correction=enabled && practice.status==='correction' && practice.correction;
    useEffect(() => {
        if (!correction || document.hidden) {
            example.current = undefined;
            return;
        }
        if (correction.prompt === 'wait') return;
        let current=true;
        const { finding, holdAfterModel, prompt, attempt = 0, clipUrl }=correction;
        const isRetry = prompt === 'repeat' || prompt === 'unclear';
        const scope=example.current ?? 'word';
        example.current=undefined;
        void actions.current.playModel(finding, scope, isRetry, prompt === 'unclear', attempt, clipUrl).then(played=>{
            if (!current || document.hidden) return;
            if (!played) setSilentModel(finding);
            if (!holdAfterModel) actions.current.start({fromWord:finding.word,repeat:finding,repeatClipUrl:clipUrl,repeatAttempt:attempt,repeatPrompt:prompt==='unclear'?'unclear':undefined});
        });
        return ()=>{current=false;};
    },[correction]);
    async function skip(confirmedByLearner = false) {
        if (!finding) return;
        if (['opening','listening','analyzing'].includes(practice.status)) await practice.cancel();
        if (confirmedByLearner) {
            start({ fromWord: finding.word + 1, learnerAcceptedWord: finding.word });
        } else {
            start(finding.kind === 'word' ? { fromWord: finding.word, skipWordIssue: true } : { fromWord: finding.word, omitUnit: finding.unit });
        }
    }
    async function replay(scope: CoachExample = 'word') {
        if (practice.correction) {
            setSilentModel(null);
            example.current=scope;
            await practice.replayCorrection();
            return;
        }
        const played=await playModel(finding,scope);
        setSilentModel(played?null:finding??null);
    }
    return { begin, skip, replay, silent: !!finding && silentModel===finding };
}

export function TajwidCoachSettings({ rules, portrait, onRules, onPortrait }: {
    rules: TajwidCoachOptions; portrait: boolean;
    onRules: (rules: Partial<TajwidCoachOptions>) => void; onPortrait: (visible: boolean) => void;
}) {
    return <fieldset className="memory-coach-options">
        <legend>Vérifier pendant la récitation</legend>
        <label><input type="checkbox" checked={rules.madd} onChange={event=>onRules({ madd:event.target.checked })}/> Durée du madd</label>
        <label><input type="checkbox" checked={rules.qalqalah} onChange={event=>onRules({ qalqalah:event.target.checked })}/> Qalqala · expérimentale</label>
        <label><input type="checkbox" checked={portrait} onChange={event=>onPortrait(event.target.checked)}/> Afficher le cheikh pendant la correction</label>
    </fieldset>;
}

export function PronunciationPractice({ surah, ayah, words, startWord, practice, finding, index, options,
    controls, stopModel, playingModel, loadingModel, onNext, onLeave, onWord, onPickWord, onBegin }: {
    surah:number; ayah:number; words:string[]; startWord:number; practice:Practice; finding?:PracticeFinding; index:number;
    options:ReactNode;
    controls:ReturnType<typeof usePronunciationControls>; stopModel:()=>void;
    playingModel:boolean; loadingModel:boolean; onNext?:()=>void; onLeave:()=>void;
    onWord:(index:number)=>void; onPickWord:()=>void; onBegin:()=>void;
}) {
    const { status, correction, diagnosis }=practice;
    const busy=['preparing','opening','listening','analyzing'].includes(status);
    const word=finding && coachTargetWord({surah,ayah,words,matchesPrint:practice.matchesPrint,finding});
    return <div className="memory-coach-details">
        {!practice.available && <p role="alert">Quran Lab est indisponible sur cet appareil.</p>}
        {!busy && !correction && options}
        {status==='preparing' && <p role="status">{practice.preparation}</p>}
        {status==='opening' && <p role="status">Ouverture du micro…</p>}
        {status==='listening' && <p role="status">{correction?'Répétez le mot surligné.':'Récitation en cours.'}</p>}
        {status==='analyzing' && <p role="status">Analyse de la récitation…</p>}
        {correction?.prompt==='unclear' && <p role="status">Le son est insuffisamment clair. Répétez le mot seul.</p>}
        {correction?.prompt==='wait' && <p role="status">Touchez « Répéter » pour reprendre la vérification du mot.</p>}
        {loadingModel && <p role="status">Chargement du mot à répéter…</p>}
        {controls.silent && <p role="alert">Le modèle audio n’a pas pu être lu. Réessayez ou répétez le mot affiché.</p>}
        {practice.error && <p role="alert">{practice.error}</p>}
        {practice.passageComplete && <p role="status">Passage terminé.</p>}
        {practice.completedSuffix===false && <p role="status">Réessayez à partir du mot surligné.</p>}
        {diagnosis?.status==='insufficient' && <p>Le verset n’a pas pu être suivi en entier.</p>}
        {diagnosis?.status==='checked' && !finding && <p>Aucun signalement sur les vérifications disponibles.</p>}
        {finding && <article className="memory-pronunciation-finding">
            <div className="memory-pronunciation-word">
                <div><b>{coachFindingLabel(finding)}</b>{finding.kind!=='word' && finding.experimental && <small>Vérification expérimentale</small>}</div>
                <strong lang="ar" dir="rtl">{word}</strong>
            </div>
            {finding.kind!=='word' && <dl>
                <div><dt>Attendu</dt><dd>{finding.targetGlyph && <b lang="ar" dir="rtl">{finding.targetGlyph}</b>}{finding.target}</dd></div>
                <div><dt>Entendu</dt><dd>{finding.observedGlyph && <b lang="ar" dir="rtl">{finding.observedGlyph}</b>}{finding.observed}</dd></div>
            </dl>}
            {practice.findings.length>1 && <div className="memory-findings-nav">
                <button type="button" aria-label="Signalement précédent" disabled={index===0} onClick={()=>onWord(index-1)}><ChevronLeft size={17}/></button>
                <small>{index+1} sur {practice.findings.length}</small>
                <button type="button" aria-label="Signalement suivant" disabled={index>=practice.findings.length-1} onClick={()=>onWord(index+1)}><ChevronRight size={17}/></button>
            </div>}
        </article>}
        <div className="memory-inline-tools">
            {status==='listening' && <button type="button" onClick={()=>void practice.stop()}><Square size={16}/> {correction?'Vérifier le mot':'Terminer la prise'}</button>}
            {!busy && !practice.passageComplete && <button type="button" disabled={!practice.available||playingModel||loadingModel} onClick={onBegin}>
                {finding?<RotateCcw size={17}/>:<Mic size={17}/>}
                {correction?'Répéter ce mot':finding?'Reprendre à ce mot':practice.ready?(startWord>1?'Commencer à ce mot':'Commencer à réciter'):'Préparer le modèle'}
            </button>}
            {(!busy || correction && status==='listening') && <button type="button" onClick={()=>playingModel?stopModel():void controls.replay()}>
                <Headphones size={17}/> {playingModel?'Arrêter':finding?'Réécouter le mot':'Écouter le verset'}
            </button>}
            {correction && <button type="button" onClick={()=>{onPickWord();void controls.skip();}}>Passer le signalement</button>}
            {!busy && !finding && !practice.passageComplete && <button type="button" onClick={onPickWord}>Choisir le départ sur le Mushaf</button>}
            {onNext && !busy && !correction && (diagnosis||practice.completedSuffix===true) && <button type="button" onClick={onNext}>Verset suivant <ChevronRight size={16}/></button>}
            <button type="button" onClick={onLeave}>Quitter le coach</button>
        </div>
    </div>;
}
