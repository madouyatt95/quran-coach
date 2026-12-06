import {useEffect, useRef, useState} from 'react';
import {Link, useLocation, useSearchParams} from 'react-router-dom';
import {BookOpen, ChevronLeft} from 'lucide-react';
import {useSmartBack} from '../hooks/usePageState';
import {fetchVerseText, tafsirPlainText, AVAILABLE_TAFSIRS} from '../lib/tafsirApi';
import {fetchAyahAudioUrl} from '../lib/quranApi';
import frenchPassages from '../lib/safhaFrenchPassages.json';
import chapters from '../lib/interactiveMushaf/chapters.json';
import {prayerSurahs} from '../lib/fahm/prayerStudy';
import {westernDigits} from '../lib/tafsirReferences';
import {profileStorage} from '../lib/profileStorage';
import {usePupitreLayout} from '../components/Pupitre/usePupitreLayout';
import {Pupitre, PupitreTop, PupitreBottom} from '../components/Pupitre/Pupitre';
import {TafsirNote} from '../components/TafsirStudyTools';
import {TafsirCommentary} from '../components/TafsirCommentary';
import {formatDivineNames} from '../lib/divineNames';
import './TafsirPage.css';

const SURAH_NAMES_FR: Record<number, string> = {
    1: "L'Ouverture", 2: "La Vache", 3: "La Famille d'Imran", 4: "Les Femmes", 5: "La Table Servie",
    6: "Les Bestiaux", 7: "Les Murailles", 8: "Le Butin", 9: "Le Repentir", 10: "Jonas",
    11: "Houd", 12: "Joseph", 13: "Le Tonnerre", 14: "Abraham", 15: "Al-Hijr",
    16: "Les Abeilles", 17: "Le Voyage Nocturne", 18: "La Caverne", 19: "Marie", 20: "Ta-Ha",
    21: "Les Prophètes", 22: "Le Pèlerinage", 23: "Les Croyants", 24: "La Lumière", 25: "Le Discernement",
    26: "Les Poètes", 27: "Les Fourmis", 28: "Le Récit", 29: "L'Araignée", 30: "Les Romains",
    31: "Luqman", 32: "La Prosternation", 33: "Les Coalisés", 34: "Saba", 35: "Le Créateur",
    36: "Ya-Sin", 37: "Les Rangés", 38: "Sad", 39: "Les Groupes", 40: "Le Pardonneur",
    41: "Les Versets Détaillés", 42: "La Consultation", 43: "L'Ornement", 44: "La Fumée", 45: "L'Agenouillée",
    46: "Les Dunes", 47: "Muhammad", 48: "La Victoire", 49: "Les Appartements", 50: "Qaf",
    51: "Qui Éparpillent", 52: "Le Mont", 53: "L'Étoile", 54: "La Lune", 55: "Le Tout Miséricordieux",
    56: "L'Événement", 57: "Le Fer", 58: "La Discussion", 59: "L'Exode", 60: "L'Éprouvée",
    61: "Le Rang", 62: "Le Vendredi", 63: "Les Hypocrites", 64: "La Fausse Alerte", 65: "Le Divorce",
    66: "L'Interdiction", 67: "La Royauté", 68: "La Plume", 69: "Celle qui Montre la Vérité", 70: "Les Voies d'Ascension",
    71: "Noé", 72: "Les Djinns", 73: "L'Enveloppé", 74: "Le Revêtu d'un Manteau", 75: "La Résurrection",
    76: "L'Homme", 77: "Les Envoyés", 78: "La Nouvelle", 79: "Les Anges qui Arrachent", 80: "Il s'est Renfrogné",
    81: "L'Obscurcissement", 82: "La Rupture", 83: "Les Fraudeurs", 84: "La Déchirure", 85: "Les Constellations",
    86: "L'Astre Nocturne", 87: "Le Très-Haut", 88: "L'Enveloppante", 89: "L'Aube", 90: "La Cité",
    91: "Le Soleil", 92: "La Nuit", 93: "Le Jour Montant", 94: "L'Ouverture de la Poitrine", 95: "Le Figuier",
    96: "L'Adhérence", 97: "La Destinée", 98: "La Preuve", 99: "La Secousse", 100: "Les Coursiers",
    101: "Le Fracas", 102: "La Course aux Richesses", 103: "Le Temps", 104: "Les Calomniateurs", 105: "L'Éléphant",
    106: "Quraych", 107: "L'Ustensile", 108: "L'Abondance", 109: "Les Infidèles", 110: "Le Secours Divin",
    111: "Les Fibres", 112: "Le Monothéisme Pur", 113: "L'Aube Naissante", 114: "Les Hommes"
};

const arabicEdition = AVAILABLE_TAFSIRS.find(item => item.id === 'safha_ar')!;
const frenchEdition = AVAILABLE_TAFSIRS.find(item => item.id === 'safha_fr')!;
const frenchChapters = chapters.map(chapter => {
    const ranges = frenchPassages.filter(([surah]) => surah === chapter.id);
    const verses = ranges.reduce((count, [, start, end]) => count + end - start + 1, 0);
    return {chapter, ranges, verses};
}).filter(item => item.verses > 0);
const completeFrenchChapters = frenchChapters.filter(({chapter, verses}) => verses === chapter.count);
const resumeKey = 'qc-tafsir-last-passage';
function savedPassage() {
    try { return profileStorage.getItem(resumeKey) || ''; } catch { return ''; }
}
function normalize(text: string) {
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
function SharePassage({passageKey, title}: {passageKey: string; title: string}) {
    const [notice, setNotice] = useState('');
    const url = 'https://www.quran-coach.fr/tafsir?' + passageKey;
    async function share() {
        setNotice('');
        if (navigator.share) {
            try { await navigator.share({title, url}); return; }
            catch (error) { if (error instanceof Error && error.name === 'AbortError') return; }
        }
        try { await navigator.clipboard.writeText(url); setNotice('Lien copié.'); }
        catch { setNotice(url); }
    }
    return <><button onClick={share}>Partager le passage</button>{notice && <small role="status">{notice}</small>}</>;
}

function Recitation({surah, ayah}: {surah: number; ayah: number}) {
    const current = useRef<HTMLAudioElement | null>(null);
    const [status, setStatus] = useState<'idle'|'loading'|'playing'|'error'>('idle');
    useEffect(() => () => { current.current?.pause(); current.current = null; }, []);
    async function play() {
        if (current.current) { current.current.pause(); current.current = null; setStatus('idle'); return; }
        const audio = new Audio();
        current.current = audio;
        setStatus('loading');
        try {
            const url = await fetchAyahAudioUrl(surah, ayah);
            if (current.current !== audio) return;
            if (!url) throw new Error();
            audio.src = url;
            audio.onended = () => { if (current.current === audio) { current.current = null; setStatus('idle'); } };
            audio.onerror = () => { if (current.current === audio) { current.current = null; setStatus('error'); } };
            await audio.play();
            if (current.current === audio) setStatus('playing');
        } catch { if (current.current === audio) { current.current = null; setStatus('error'); } }
    }
    return <button type="button" className="tafsir-tts-btn" onClick={play}>{status === 'playing' ? 'Arrêter la récitation' : status === 'loading' ? 'Annuler le chargement' : status === 'error' ? 'Réessayer la récitation' : 'Écouter le verset'}</button>;
}

export function TafsirPage() {
    const [params, setParams] = useSearchParams();
    const location = useLocation();
    const [resume] = useState(savedPassage);
    const query = params.has('surah') || params.has('ayah') || params.has('edition') ? params : new URLSearchParams(resume);
    const chapter = chapters.find(c => c.id === Number(query.get('surah'))) || chapters[0];
    const surah = chapter.id;
    const requested = Number(query.get('ayah'));
    const ayah = Number.isInteger(requested) && requested > 0 && requested <= chapter.count ? requested : 1;
    const edition = AVAILABLE_TAFSIRS.find(item => String(item.id) === query.get('edition')) || frenchEdition;
    const bilingual = edition.id === 'safha_fr' && query.get('compare') === 'ar';
    const layout = usePupitreLayout(true, 'course');
    const splitOnWideScreen = bilingual && layout.choice === 'auto' && layout.layout === 'plain' && layout.device.width >= 620;
    const layoutState = splitOnWideScreen ? {...layout, layout: 'book' as const} : layout;
    function makeParams(s: number, a: number, id: string | number, compare: boolean) {
        const next = new URLSearchParams({surah: String(s), ayah: String(a), edition: String(id)});
        if (compare && id === 'safha_fr') next.set('compare', 'ar');
        return next;
    }
    const move = (s: number, a: number, id = edition.id, compare = bilingual) =>
        setParams(makeParams(s, a, id, compare), {replace: true, state: location.state});
    const key = makeParams(surah, ayah, edition.id, bilingual).toString();
    const goBack = useSmartBack('/read?surah='+surah+'&ayah='+ayah);
    const [search, setSearch] = useState('');
    const [verse, setVerse] = useState<{key:string; value:Awaited<ReturnType<typeof fetchVerseText>>} | null>(null);
    const [verseAttempt, retryVerse] = useState(0);
    const verseKey = surah + ':' + ayah;
    useEffect(() => {
        const controller = new AbortController();
        const show = (value: Awaited<ReturnType<typeof fetchVerseText>>) => {
            if (!controller.signal.aborted) setVerse({key:verseKey,value});
        };
        fetchVerseText(surah,ayah,controller.signal).then(show, () => show(null));
        return () => controller.abort();
    }, [surah,ayah,verseKey,verseAttempt]);
    useEffect(() => {
        try { profileStorage.setItem(resumeKey, key); } catch { /* Private browsing. */ }
    }, [key]);
    const v = verse?.key === verseKey ? verse.value : null;
    const term = normalize(westernDigits(search));
    const nameTerm = term.replace(/[^\p{L}\p{N}]/gu, '');
    const matches = nameTerm ? chapters.filter(c => /^\d+$/.test(term) ? c.id === Number(term)
        : [c.latin, c.name, SURAH_NAMES_FR[c.id]].some(name => normalize(name).replace(/[^\p{L}\p{N}]/gu, '').includes(nameTerm))) : [];
    const exact = /^(\d{1,3})\s*:\s*(\d{1,3})$/.exec(term);
    const exactChapter = exact && chapters[Number(exact[1])-1];
    const exactValid = exact && exactChapter && +exact[2] >= 1 && +exact[2] <= exactChapter.count;
    const locationQuery = '?surah='+surah+'&ayah='+ayah;
    const prayerStudy = prayerSurahs.some(item => item.id === surah);
    return <main className="tafsir-page">
        <Pupitre title="Tafsir" activity="course" layoutState={layoutState} documentKey={key}>
        <PupitreTop aria-label="Verset et navigation">
        <header className="tafsir-header"><button className="tafsir-back-btn" aria-label="Retour" onClick={goBack}><ChevronLeft/></button><h1 className="tafsir-title"><BookOpen/> Tafsir</h1></header>
        <details className="tafsir-picker"><summary>{chapter.latin} · verset {ayah}</summary>
            <label>Rechercher une sourate ou un verset<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Al-Baqara ou 2:255"/></label>
            {term && <div className="tafsir-links">{exactValid ? <button onClick={()=>{move(exactChapter.id,+exact[2]);setSearch('');}}>{exactChapter.latin} · {exact[2]}</button> : matches.length ? matches.map(c=><button key={c.id} onClick={()=>{move(c.id,1);setSearch('');}}>{c.id}. {c.latin}</button>) : 'Aucun passage trouvé.'}</div>}
            <div className="tafsir-selectors"><label>Sourate<select aria-label="Sourate" value={surah} onChange={e=>move(+e.target.value,1)}>{chapters.map(c=><option key={c.id} value={c.id}>{c.id}. {c.latin} · {SURAH_NAMES_FR[c.id]}</option>)}</select></label>
            <label>Verset<select aria-label="Verset" value={ayah} onChange={e=>move(surah,+e.target.value)}>{Array.from({length:chapter.count},(_,i)=><option key={i+1}>{i+1}</option>)}</select></label></div>
            <details className="tafsir-sources"><summary>Juz ‘Amma · 37 sourates</summary>
                <div className="tafsir-links">{prayerSurahs.filter(c=>c.id!==1).map(c=><button key={c.id} onClick={()=>move(c.id,1)}>{c.id}. {c.latin}</button>)}</div>
            </details>
            <details className="tafsir-sources">
                <summary>Traduction française · {completeFrenchChapters.length} sourates complètes sur {chapters.length}</summary>
                <div className="tafsir-links">{completeFrenchChapters.map(({chapter}) =>
                    <button key={chapter.id} onClick={() => move(chapter.id, 1, 'safha_fr')}>{chapter.latin}</button>
                )}</div>
                {frenchChapters.length > completeFrenchChapters.length && <p>Passages disponibles dans les autres sourates</p>}
                <div className="tafsir-links">{frenchChapters.filter(({chapter, verses}) => verses < chapter.count).flatMap(({chapter, ranges}) =>
                    ranges.map(([, start, end]) => <button key={chapter.id+':'+start} onClick={() => move(chapter.id, start, 'safha_fr')}>{chapter.latin} · {start}{end > start ? '–'+end : ''}</button>)
                )}</div>
            </details>
        </details>
        <section className="tafsir-verse-card" data-pupitre-anchor={verseKey}><h2>{chapter.latin} · {verseKey}</h2>
            {v ? <><p className="tafsir-verse-arabic" lang="ar" dir="rtl">{formatDivineNames(v.arabic)}</p><p>{formatDivineNames(tafsirPlainText(v.translation))}</p></> : verse?.key===verseKey ? <button onClick={()=>{setVerse(null); retryVerse(n=>n+1);}}>Recharger le verset</button> : <p role="status">Chargement du verset…</p>}
            <div className="tafsir-links"><Recitation key={verseKey} surah={surah} ayah={ayah}/><SharePassage key={key} passageKey={key} title={chapter.latin+" · "+verseKey}/></div>
        </section>
        <nav className="tafsir-links" aria-label="Étudier ce verset">
            <Link to={'/read'+locationQuery}>Ouvrir ce verset dans le Mushaf</Link>
            <Link to={'/hifdh'+locationQuery}>Mémoriser ce verset</Link>
            <Link to={'/fahm'+locationQuery}>Comprendre ce verset avec Fahm</Link>
            {prayerStudy && <Link to={'/fahm/priere'+locationQuery}>{surah===1?'Étudier Al-Fatiha en prière':'Étudier ce verset du Juz ‘Amma'}</Link>}
        </nav>
            {(edition.id === 'safha_fr' || edition.id === 'safha_ar') && <button className="tafsir-compare" aria-pressed={bilingual} onClick={() => move(surah, ayah, 'safha_fr', !bilingual)}>
                {bilingual ? 'Fermer la comparaison arabe / français' : 'Comparer le texte arabe et la traduction française'}
            </button>}
        {bilingual && <section className="tafsir-content-card" aria-label="Commentaire original en arabe">
            <details open={layoutState.layout !== 'plain'}>
                <summary>Texte arabe d’Ibn Kathîr</summary>
                <TafsirCommentary key={verseKey} edition={arabicEdition} surah={surah} ayah={ayah}/>
            </details>
        </section>}
        </PupitreTop>
        <PupitreBottom aria-label="Commentaire"><section className="tafsir-content-card">
            <label>Édition<select aria-label="Édition" value={edition.id} onChange={e=>move(surah,ayah,e.target.value)}>{AVAILABLE_TAFSIRS.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <TafsirCommentary key={verseKey + ':' + edition.id} edition={edition} surah={surah} ayah={ayah} onEdition={id => move(surah, ayah, id)}/>
        </section>
        <nav className="tafsir-nav-hint" aria-label="Versets">
            <button disabled={surah === 1 && ayah === 1} onClick={() => ayah > 1 ? move(surah, ayah-1) : move(surah-1, chapters[surah-2].count)}>← Précédent</button>
            <span>{ayah} / {chapter.count}</span>
            <button disabled={surah === chapters.length && ayah === chapter.count} onClick={() => ayah < chapter.count ? move(surah, ayah+1) : move(surah+1, 1)}>Suivant →</button>
        </nav>
        <TafsirNote key={verseKey} surah={surah} ayah={ayah}/>
        </PupitreBottom></Pupitre>
    </main>;
}
