import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ChevronLeft, ChevronRight, Eye, Lightbulb, Mic, RotateCcw, Square } from 'lucide-react';
import { Pupitre, PupitreBottom, PupitreTop } from '../components/Pupitre/Pupitre';
import { useRecallListener } from '../components/Hifdh/useRecallListener';
import { applyEvidence, emptyEvidence } from '../components/Hifdh/recallEvidence';
import { useHifdhJourneyStore } from '../stores/hifdhJourneyStore';
import { useSRSStore } from '../stores/srsStore';
import chapters from '../lib/interactiveMushaf/chapters.json';
import { excerpt, playClip, type RecallClip } from '../components/Hifdh/recallPlayback';
import { getAudioUrl } from '../lib/quranApi';
import { useAudioPlayerStore } from '../stores/audioPlayerStore';
import './HifdhRecallPage.css';

function bounded(value: string | null, fallback: number, max: number) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= max ? n : fallback;
}
export default function HifdhRecallPage() {
    const [params, setParams] = useSearchParams();
    const chapter = chapters[bounded(params.get('surah'), 1, 114) - 1];
    const from = bounded(params.get('ayah'), 1, chapter.count);
    const to = Math.max(from, bounded(params.get('end'), Math.min(from + 4, chapter.count), chapter.count));
    return <Recall key={chapter.id + ':' + from + ':' + to} chapter={chapter} from={from} to={to} bridge={params.get('exercise') === 'liaison'}
        select={(s, a, end) => setParams({ surah: String(s), ayah: String(a), end: String(end) }, { replace: true })}/>;
}

function Recall({ chapter, from, to, bridge, select }: {
    chapter: typeof chapters[number]; from: number; to: number; bridge: boolean; select: (s: number, a: number, end: number) => void;
}) {
    const [verses, setVerses] = useState<string[][]>([]);
    const [loadError, setLoadError] = useState(false);
    const [retry, setRetry] = useState(0);
    const [selected, setSelected] = useState(chapter.id);
    const [first, setFirst] = useState(from);
    const [last, setLast] = useState(to);
    const [phase, setPhase] = useState<'ready' | 'recite' | 'review'>('ready');
    const [ayah, setAyah] = useState(from);
    const [follow, setFollow] = useState(true);
    const [hints, setHints] = useState<Set<string>>(new Set());
    const [evidence, setEvidence] = useState(emptyEvidence);
    const [scheduled, setScheduled] = useState(false);
    const [rated, setRated] = useState<Set<number>>(new Set());
    const [dismissed, setDismissed] = useState<Set<string>>(new Set());
    const [attempt, setAttempt] = useState(0);
    const [retain, setRetain] = useState(false);
    const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
    const [audioStatus, setAudioStatus] = useState('');
    const playback = useRef<AbortController | null>(null);
    const audio = useRef<HTMLAudioElement>(null);
    function stopExcerpts() {
        playback.current?.abort();
        playback.current = null;
        setAudioStatus('');
    }
    useEffect(() => {
        const suspend = () => { if (document.hidden) stopExcerpts(); };
        document.addEventListener('visibilitychange', suspend);
        return () => { document.removeEventListener('visibilitychange', suspend); playback.current?.abort(); };
    }, []);
    async function listen(load: () => Promise<RecallClip[]>, after = '') {
        stopExcerpts();
        const run = new AbortController();
        playback.current = run;
        const player = useAudioPlayerStore.getState();
        if (player.isPlaying) player.togglePlay();
        setAudioStatus('Préparation de l’extrait…');
        try {
            const clips = await load();
            for (const clip of clips) {
                if (run.signal.aborted || !audio.current) return;
                setAudioStatus(clip.label);
                await playClip(audio.current, clip, run.signal);
            }
            if (!run.signal.aborted) setAudioStatus(after);
        } catch (e) {
            if (!run.signal.aborted) setAudioStatus(e instanceof Error ? e.message : 'Extrait indisponible.');
        } finally { if (playback.current === run) playback.current = null; }
    }
    function liaison(a: number) {
        const n = verses[a - 1].length, m = verses[a].length;
        void listen(() => Promise.all([
            excerpt(chapter.id, a, n, Math.max(1, n - 2), n),
            excerpt(chapter.id, a + 1, m, 1, Math.min(3, m)),
        ]), 'À votre tour de réciter la liaison.');
    }
    async function compare(key: string, marker: string) {
        const blob = voice.take.current?.clip(marker);
        if (!blob) return;
        const [a, word] = key.split(':').map(Number), count = verses[a - 1].length;
        const url = URL.createObjectURL(blob);
        try {
            await listen(async () => [
                { url, from: 0, label: 'Ma voix · autour du signalement' },
                await excerpt(chapter.id, a, count, Math.max(1, word - 1), Math.min(count, word + 1)),
            ]);
        } finally { URL.revokeObjectURL(url); }
    }
    const settling = useRef(false);
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    useEffect(() => {
        const abort = new AbortController();
        setLoadError(false);
        fetch('/tilawa/v2/reference/surah-' + chapter.id + '.json', { signal: abort.signal }).then(async r => {
            if (!r.ok) throw Error();
            const words = await r.json();
            if (!Array.isArray(words) || words.length !== chapter.count || !words.every(row => Array.isArray(row) && row.length && row.every(w => typeof w === 'string'))) throw Error();
            if (!abort.signal.aborted) setVerses(words);
        }).catch(() => { if (!abort.signal.aborted) setLoadError(true); });
        return () => abort.abort();
    }, [chapter, retry]);
    const voice = useRecallListener(event => {
        setEvidence(prev => applyEvidence(prev, event, chapter.id, from, to, verses));
        const loc = event.type === 'position' && event.state === 'locked' && event.observed[0]?.word;
        if (loc && loc.surah === chapter.id && loc.ayah >= from && loc.ayah <= to && verses[loc.ayah - 1]?.[loc.word - 1]) setAyah(loc.ayah);
    });
    const running = voice.status !== 'idle';
    const words = verses[ayah - 1] || [];
    const keyAt = (word: number) => ayah + ':' + word;
    const cursor = evidence.position?.ayah === ayah ? evidence.position.word : 0;
    const next = words.findIndex((_, i) => i >= cursor && !hints.has(keyAt(i + 1)) && !evidence.heard.has(keyAt(i + 1)));
    const issues = Object.entries(evidence.issues).filter(([id]) => !dismissed.has(id));
    const notes = new Map<string, Set<string>>();
    function mark(key: string, label: string) {
        const values = notes.get(key) || new Set();
        values.add(label); notes.set(key, values);
    }
    hints.forEach(key => mark(key, 'Indice demandé'));
    issues.forEach(([, issue]) => mark(issue.key, issue.label));
    const affected = [...new Set([...notes.keys()].map(k => Number(k.split(':')[0])))].sort((a, b) => a - b);
    function reset(start: number) {
        stopExcerpts(); voice.take.current = null; setConfirmed(new Set());
        setEvidence(emptyEvidence()); setHints(new Set()); setDismissed(new Set());
        setAyah(start); setRated(new Set()); setScheduled(false); setAttempt(n => n + 1); setPhase('recite');
    }
    async function finish() {
        if (settling.current) return;
        settling.current = true;
        stopExcerpts();
        await voice.finish();
        if (alive.current) setPhase('review');
        settling.current = false;
    }
    function schedule() {
        if (scheduled) return;
        for (const a of affected) {
            const observations = [...notes].filter(([key]) => Number(key.split(':')[0]) === a).map(([key, labels]) => ({ word: Number(key.split(':')[1]), labels: [...labels] }));
            useHifdhJourneyStore.getState().record({ surah: chapter.id, ayah: a, kind: 'recall', scope: 'verse', outcome: 'review', hints: observations.filter(o => o.labels.includes('Indice demandé')).length, observations });
            useSRSStore.getState().addCard(chapter.id, a);
            useSRSStore.getState().reviewCard(chapter.id + ':' + a, 2);
        }
        setScheduled(true);
    }
    function confirmRecall() {
        if (rated.has(ayah) || affected.includes(ayah)) return;
        useHifdhJourneyStore.getState().record({ surah: chapter.id, ayah, kind: 'recall', scope: 'verse', outcome: 'independent', hints: 0 });
        const srs = useSRSStore.getState();
        srs.addCard(chapter.id, ayah);
        srs.reviewCard(chapter.id + ':' + ayah, 4);
        setRated(previous => new Set([...previous, ayah]));
    }
    const lastSelectable = chapters[selected - 1].count;
    return <main className="recall-page">
        <Link className="recall-back" to="/hifdh"><ArrowLeft size={17}/> Mémorisation</Link>
        <h1>Réciter de mémoire</h1>
        <audio ref={audio} preload="metadata"/>
        {phase === 'ready' && <form className="recall-selector" onSubmit={e => { e.preventDefault(); select(selected, first, last); }}>
            <label>Sourate<select value={selected} onChange={e => { const s = Number(e.target.value); setSelected(s); setFirst(1); setLast(Math.min(5, chapters[s - 1].count)); }}>{chapters.map(c => <option key={c.id} value={c.id}>{c.id} · {c.latin}</option>)}</select></label>
            <label>Du verset<input type="number" min={1} max={lastSelectable} required value={first || ''} onChange={e => { const n = Number(e.target.value); setFirst(n); setLast(v => Math.max(n, v)); }}/></label>
            <label>Au verset<input type="number" min={first || 1} max={lastSelectable} required value={last || ''} onChange={e => setLast(Number(e.target.value))}/></label>
            {(selected !== chapter.id || first !== from || last !== to) && <button className="recall-action">Appliquer le passage</button>}
        </form>}
        <Pupitre activity="memorization" title="Réciter de mémoire" documentKey={'hifdh-recall:' + chapter.id + ':' + attempt}>
            <PupitreTop><section className="recall-sheet" aria-label="Passage à réciter">
                <header><span>{chapter.latin}</span><span>{ayah} / {to}</span></header>
                <h2 dir="rtl" lang="ar">{chapter.name}</h2>
                {loadError ? <p role="alert">Passage indisponible. <button onClick={() => setRetry(n => n + 1)}>Réessayer</button></p> : !words.length ? <p role="status">Chargement du passage…</p> :
                <div className="recall-words" dir="rtl" lang="ar">{words.map((word, i) => {
                    const key = keyAt(i + 1), peeked = hints.has(key);
                    return phase === 'review' || peeked || (follow && evidence.heard.has(key))
                        ? <span key={key} className={peeked ? 'is-hint' : undefined}>{word}</span>
                        : <span key={key} aria-label={'Mot masqué ' + (i + 1)} lang="fr" className="recall-mask"/>;
                })}</div>}
                <footer><button aria-label="Verset précédent" disabled={running || ayah <= from} onClick={() => { stopExcerpts(); setAyah(a => a - 1); }}><ChevronLeft/></button>
                <span>Verset {chapter.id}:{ayah}</span><button aria-label="Verset suivant" disabled={running || ayah >= to} onClick={() => { stopExcerpts(); setAyah(a => a + 1); }}><ChevronRight/></button></footer>
            </section></PupitreTop>
            <PupitreBottom aria-label="Commandes de récitation">
                {audioStatus && <div className="recall-clip-status"><span role="status">{audioStatus}</span>{playback.current && <button onClick={stopExcerpts}>Arrêter l’extrait</button>}</div>}
                {phase === 'ready' && bridge && to > from && verses.length > 0 && <section className="recall-console">
                    <p lang="ar" dir="rtl">{verses[from - 1].slice(-3).join(' ')} ۞ {verses[from].slice(0,3).join(' ')}</p>
                    <button className="recall-action" onClick={() => liaison(from)}>Écouter la liaison {from} → {from + 1}</button>
                </section>}
                {phase !== 'review' && <section className="recall-console">
                    <label className="recall-toggle"><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)}/> Révéler les mots reconnus</label>
                    {!running && <label className="recall-toggle"><input type="checkbox" checked={retain} onChange={e => { setRetain(e.target.checked); if (!e.target.checked) voice.take.current = null; }}/> Garder ma voix pour ce bilan (sur cet appareil, 20 min maximum)</label>}
                    {voice.message && <p role="status">{voice.message}</p>}
                    {voice.error && <p role="alert">{voice.error}</p>}
                    <button className="recall-action" disabled={!words.length || voice.status === 'finishing' || (phase === 'ready' && (selected !== chapter.id || first !== from || last !== to))} onClick={() => {
                        if (voice.status === 'loading') { voice.cancel(); return; }
                        if (voice.status === 'listening') { void finish(); return; }
                        stopExcerpts(); setEvidence(emptyEvidence()); setConfirmed(new Set()); setDismissed(new Set()); setPhase('recite'); void voice.start(chapter.id, ayah, to, retain);
                    }}>{running ? <Square size={17}/> : <Mic size={18}/>} {voice.status === 'loading' ? 'Annuler la préparation' : voice.status === 'finishing' ? 'Préparation du bilan…' : running ? 'Terminer ma récitation' : 'Réciter avec le micro'}</button>
                    {phase === 'ready' && <><button disabled={!words.length || selected !== chapter.id || first !== from || last !== to} onClick={() => setPhase('recite')}>M’entraîner sans micro</button><small>Tilawa Lite · premier chargement d’environ 46 Mo. La voix est traitée sur cet appareil.</small></>}
                    {phase === 'recite' && <div className="recall-tools"><button disabled={next < 0} onClick={() => { const key = keyAt(next + 1); voice.markHint(key); setHints(old => new Set([...old, key])); }}><Lightbulb size={17}/> Mot suivant</button>
                    <button disabled={voice.status === 'loading' || voice.status === 'finishing'} onClick={async () => {
                        if (running) await voice.finish();
                        if (alive.current) void listen(async () => [{ url: getAudioUrl('ar.alafasy', chapter.offset + ayah), from: 0, label: 'Récitateur · ' + chapter.id + ':' + ayah }]);
                    }}>Réécouter le verset</button>
                    {!running && <button onClick={() => void finish()}><Eye size={17}/> Voir mon bilan</button>}</div>}
                    {phase === 'recite' && issues.length > 0 && <p role="status">{issues.length} signalement{issues.length > 1 ? 's' : ''} à vérifier au bilan.</p>}
                </section>}
                {phase === 'review' && <section className="recall-console"><h2>Mon bilan</h2>
                    <p>{hints.size} {hints.size > 1 ? 'mots dévoilés' : 'mot dévoilé'} · {issues.length} {issues.length > 1 ? 'signalements' : 'signalement'} à vérifier</p>
                    {!notes.size && <p>{evidence.heard.size ? 'Aucun passage signalé pendant le suivi.' : 'Séance sans résultat vocal. Comparez votre rappel avec le texte.'}</p>}
                    {affected.map(a => <div key={a} className="recall-review"><strong>{chapter.latin} · {a}</strong>
                        {[...notes].filter(([key]) => Number(key.split(':')[0]) === a).map(([key, labels]) => {
                            const marker = [...issues.filter(([, issue]) => issue.key === key).map(([id]) => id), 'hint:' + key].find(id => voice.take.current?.has(id));
                            return <div key={key}>
                            <p><b dir="rtl" lang="ar">{verses[a - 1][Number(key.split(':')[1]) - 1]}</b> {Array.from(labels).join(' · ')}</p>
                            {marker && <button onClick={() => void compare(key, marker)}>Comparer ma voix au récitateur</button>}
                            {!scheduled && issues.some(([, issue]) => issue.key === key) && <button disabled={confirmed.has(key)} onClick={() => setConfirmed(prev => new Set([...prev, key]))}>{confirmed.has(key) ? 'Confirmé' : 'Confirmer ce signalement'}</button>}
                            {!scheduled && issues.some(([, issue]) => issue.key === key) && <button onClick={() => setDismissed(prev => new Set([...prev, ...issues.filter(([, issue]) => issue.key === key).map(([id]) => id)]))}>Écarter ce signalement</button>}
                        </div>; })}
                        <button onClick={() => { if (a === from && a === to) reset(a); else select(chapter.id, a, a); }}><RotateCcw size={15}/> Revoir ce verset</button>
                    </div>)}
                    {to > from && <div className="recall-tools">{[...new Set([Math.min(ayah, to - 1), ...affected.map(a => Math.max(from, a - 1))])].map(a =>
                        <button key={a} onClick={() => liaison(a)}>Travailler la liaison {a} → {a + 1}</button>)}</div>}
                    {!!affected.length && <button className="recall-action" disabled={scheduled} onClick={schedule}>{scheduled ? 'Ajouté à mes révisions' : 'Ajouter à mes révisions'}</button>}
                    {!affected.includes(ayah) && <button disabled={rated.has(ayah)} onClick={confirmRecall}>{rated.has(ayah) ? 'Rappel enregistré' : 'J’ai récité le verset ' + ayah + ' sans aide'}</button>}
                    <button onClick={() => reset(from)}>Recommencer le passage</button>
                </section>}
            </PupitreBottom>
        </Pupitre>
        <small className="recall-credits"><a href="https://tilawa.dev/">Tilawa</a> · modèle sous <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> · texte <a href="https://tanzil.net/">Tanzil</a> · <a href="/tilawa/v2/NOTICE.md">Crédits</a></small>
    </main>;
}
