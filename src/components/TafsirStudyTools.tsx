import {useEffect, useMemo, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import {fetchVerseText, tafsirPlainText} from '../lib/tafsirApi';
import {citedHadiths, citedVerses, referenceKey, type VerseReference} from '../lib/tafsirReferences';
import {pageForVerse} from '../lib/interactiveMushaf/model';
import chapters from '../lib/interactiveMushaf/chapters.json';
import {useReaderNotesStore} from '../stores/readerNotesStore';

function ReferenceDialog({reference, onClose}: {reference: VerseReference; onClose: () => void}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [ayah, setAyah] = useState(reference.ayah);
    const [attempt, setAttempt] = useState(0);
    const [entry, setEntry] = useState<{ayah: number; value: Awaited<ReturnType<typeof fetchVerseText>>}>();
    useEffect(() => {
        const node = dialog.current;
        node?.showModal();
        return () => node?.close();
    }, []);
    useEffect(() => {
        const controller = new AbortController();
        const show = (value: Awaited<ReturnType<typeof fetchVerseText>>) => {
            if (!controller.signal.aborted) setEntry({ayah, value});
        };
        fetchVerseText(reference.surah, ayah, controller.signal).then(show, () => show(null));
        return () => controller.abort();
    }, [reference.surah, ayah, attempt]);
    const current = entry?.ayah === ayah ? entry : undefined;
    return <dialog className="tafsir-reference" ref={dialog} aria-labelledby="tafsir-reference-title" onCancel={onClose}>
        <h3 id="tafsir-reference-title">{chapters[reference.surah-1].latin} · {referenceKey(reference)}</h3>
        {current ? current.value ? <>
            <p lang="ar" dir="rtl">{current.value.arabic}</p>
            <p>{tafsirPlainText(current.value.translation)}</p>
        </> : <button onClick={() => {setEntry(undefined); setAttempt(n => n+1);}}>Recharger le verset cité</button> : <p role="status">Chargement du verset cité…</p>}
        {reference.ayah < reference.end && <nav className="tafsir-nav-hint" aria-label="Versets de la citation">
            <button disabled={ayah === reference.ayah} onClick={() => setAyah(ayah-1)}>← Précédent</button>
            <span>Verset {ayah}</span>
            <button disabled={ayah === reference.end} onClick={() => setAyah(ayah+1)}>Suivant →</button>
        </nav>}
        <div className="tafsir-links">
            <Link to={'/read?surah='+reference.surah+'&ayah='+ayah}>Ouvrir dans le Mushaf</Link>
            <button autoFocus onClick={onClose}>Revenir au commentaire</button>
        </div>
    </dialog>;
}

export function TafsirReferences({text, knownPassage}: {text: string; knownPassage?: string}) {
    const verses = useMemo(() => citedVerses(text), [text]);
    const hadiths = useMemo(() => citedHadiths(text, knownPassage), [text, knownPassage]);
    const [active, setActive] = useState<VerseReference>();
    if (!verses.length && !hadiths.length) return null;
    return <>
        {verses.length > 0 && <div className="tafsir-links" role="group" aria-label="Versets cités">
            {verses.map(ref => <button key={referenceKey(ref)} onClick={() => setActive(ref)}>Coran {referenceKey(ref)}</button>)}
        </div>}
        {hadiths.length > 0 && <details><summary>Sources des hadiths</summary>
            <div className="tafsir-links">{hadiths.map(h => <a key={h.url} href={h.url} target="_blank" rel="noreferrer">
                {h.exact ? h.label : 'Consulter le recueil · ' + h.label}
            </a>)}</div>
        </details>}
        {active && <ReferenceDialog reference={active} onClose={() => setActive(undefined)}/>}
    </>;
}

export function TafsirNote({surah,ayah}: {surah:number;ayah:number}) {
    const note=useReaderNotesStore(s=>s.notes[surah+':'+ayah]);
    const save=useReaderNotesStore(s=>s.save);
    const [value,setValue]=useState(note?.text||'');
    const page=pageForVerse(surah,ayah);
    if (!page) return null;
    return <details className="tafsir-sources"><summary>Ma note sur ce verset</summary>
        <label>Note personnelle<textarea maxLength={2000} value={value} onChange={e=>setValue(e.target.value)}/></label>
        <button disabled={!value.trim()||value.trim()===note?.text} onClick={()=>save({surah,ayah,page,kind:note?.kind||'personal',text:value})}>Enregistrer</button>
    </details>;
}
