import { RecallRepair } from '../components/Hifdh/RecallRepair';
import { printedRecallWord, recognitionRange } from '../components/Hifdh/localRecallPage';
import { RecallBook } from '../components/Hifdh/RecallBook';
import { RecitationLibrary, saveRecitation } from '../components/Hifdh/RecitationLibrary';
import { StudyControls } from '../components/Mushaf/InteractiveTajweed/StudyControls';
import { useStudyPreferences } from '../components/Mushaf/InteractiveTajweed/studyPreferences';
import { MemorySheet } from '../components/Hifdh/MemorySheet';
import { MemoryAppearance } from '../components/Hifdh/MemoryAppearance';
import { MemoryTajwid, MemoryTajwidRules } from '../components/Hifdh/MemoryTajwid';
import { MemoryPlayerSettings } from '../components/Hifdh/MemoryPlayerSettings';
import { MemoryInlinePlayer } from '../components/Hifdh/MemoryInlinePlayer';
import { useMemoryAudio } from '../components/Hifdh/useMemoryAudio';
import { useMemoryPlayerPreferences, type MemoryPlayerPreferences } from '../components/Hifdh/memoryPlayerPreferences';
import {
    coachFindingLabel,
    PronunciationPractice,
    TajwidCoachSettings,
    usePronunciationControls,
    type CoachExample,
} from '../components/Hifdh/PronunciationPractice';
import { useQuranLabPractice } from '../components/Hifdh/useQuranLabPractice';
import type { PracticeFinding } from '../components/Hifdh/pronunciationFeedback';
import { type TajwidCoachOptions } from '../components/Hifdh/pronunciationTiming';
import { MemoryPassage } from '../components/Hifdh/MemoryPassage';
import { useMemoryEdition, levels, readMemoryPlace, keepMemoryPlace } from '../components/Hifdh/memoryEdition';
import { PAGE_MANIFEST, pageForVerse, quranWordAudioUrl } from '../lib/interactiveMushaf/model';
import { getJuzForPage } from '../data/juzData';
import { hizbAt } from '../components/Hifdh/memoryHizb';
import { readHifdhSession } from '../lib/hifdhSession';
import { profileStorage } from '../lib/profileStorage';
import { useReaderNotesStore } from '../stores/readerNotesStore';
import { useReadingBookmarkStore } from '../stores/readingBookmarkStore';
import { usePupitreLayout } from '../components/Pupitre/usePupitreLayout';
import { PupitrePreferences } from '../components/Pupitre/PupitrePreferences';
import type { MushafWord } from '../lib/interactiveMushaf/model';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
    ArrowLeft,
    BarChart3,
    ChevronLeft,
    ChevronRight,
    History,
    BookOpen,
    Bookmark,
    Headphones,
    Lightbulb,
    Mic,
    RotateCcw,
    Square,
    MoreHorizontal,
    Search,
    SlidersHorizontal,
    Palette,
    PanelsTopLeft,
    Sparkles,
    Timer,
    ListMusic,
    StickyNote,
    Languages,
} from 'lucide-react';
import { Pupitre, PupitreBottom, PupitreTop } from '../components/Pupitre/Pupitre';
import { useRecallListener } from '../components/Hifdh/useRecallListener';
import { applyEvidence, emptyEvidence, isRecallGap, pendingRecallGap, reviewRetryVerdict, rewindRecall } from '../components/Hifdh/recallEvidence';
import { nextRecallPrompt, reachedRecallEnd } from '../components/Hifdh/recallCourse';
import { useHifdhJourneyStore } from '../stores/hifdhJourneyStore';
import { useSRSStore } from '../stores/srsStore';
import chapters from '../lib/interactiveMushaf/chapters.json';
import { excerpt, mushafWordCount, type RecallClip } from '../components/Hifdh/recallPlayback';
import { fetchSurahTranslation, fetchSurahTransliteration, getAudioUrl, mushafReciter } from '../lib/quranApi';
import { formatNum, useMemoryLang, type MemoryLang } from '../components/Hifdh/memorizationI18n';
import { RecitationModeMenu, type RecitationModeId } from '../components/Hifdh/RecitationModeMenu';
import { TeacherIntroSheet } from '../components/Hifdh/TeacherIntroSheet';
import { ActiveRecitationBar } from '../components/Hifdh/ActiveRecitationBar';
import { CoachCorrectionSheet, type CorrectionTurnPhase } from '../components/Hifdh/CoachCorrectionSheet';
import { CoachSummarySheet } from '../components/Hifdh/CoachSummarySheet';
import { RecitationDashboardSheet } from '../components/Hifdh/RecitationDashboardSheet';
import { WebSheikhStage } from '../components/Hifdh/WebSheikhStage';
import {
    WordLoopDock,
    isWordInsideLoopSelection,
    type WordLoopSelection,
} from '../components/Hifdh/WordLoopDock';
import {
    readStoredCoachStyle,
    saveStoredCoachStyle,
    webCoachDirector,
    type WebCoachStyle,
} from '../lib/webCoachVoiceDirector';
import { useCoachSessionStats, type CoachMistake } from '../components/Hifdh/useCoachSessionStats';
import { useCoachHistoryStore } from '../stores/coachHistoryStore';
import { isNativeMushafAvailable, openNativeMushaf } from '../lib/nativeMushaf';
import { setHifdhInterfaceVersion } from '../lib/hifdhVersionPreference';
import './HifdhRecallPage.css';
import './MemoryReader.css';

function bounded(value: string | null, fallback: number, max: number) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= max ? n : fallback;
}

export default function HifdhRecallPage() {
    const [params] = useSearchParams();
    const navigate = useNavigate();
    const [legacy] = useState(() => readHifdhSession(profileStorage));
    const [recent] = useState(readMemoryPlace);
    const saved = params.get('resume') === 'session' ? legacy || recent : recent || legacy;
    const state = useLocation().state as { surah?: number; ayah?: number } | null;
    const requested = params.get('surah') ?? (state?.surah ? String(state.surah) : null);
    const chapter = chapters[bounded(requested, saved?.surah || 97, 114) - 1];
    const from = bounded(params.get('ayah') ?? (state?.ayah ? String(state.ayah) : null), (!requested && saved?.ayah) || 1, chapter.count);
    const to = Math.max(from, bounded(params.get('end'), Math.min((!requested && saved?.end) || chapter.count, chapter.count), chapter.count));
    const initialWord = bounded(params.get('word'), 1, mushafWordCount(chapter.id, from));

    // On iOS native app: replace the entire web memorization UI with our 100% Native SwiftUI Mushaf & Hifz Suite!
    const launchedNativeRef = useRef(false);
    useEffect(() => {
        if (!isNativeMushafAvailable() || launchedNativeRef.current) return;
        launchedNativeRef.current = true;
        void openNativeMushaf({
            surah: chapter.id,
            ayah: from,
            openDashboard: params.get('resume') === 'reviews',
        })
            .then(() => {
                navigate('/', { replace: true });
            })
            .catch(() => {
                launchedNativeRef.current = false;
            });
    }, [chapter.id, from, navigate, params]);

    if (isNativeMushafAvailable()) {
        return (
            <div style={{ minHeight: '100vh', background: '#f6f1e6', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24 }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#6b4f24' }}>Ouverture du Mushaf de Mémorisation…</div>
                <button
                    type="button"
                    onClick={() => void openNativeMushaf({ surah: chapter.id, ayah: from }).then(() => navigate('/', { replace: true }))}
                    style={{ background: '#6b4f24', color: '#fff', border: 'none', borderRadius: 14, padding: '12px 20px', fontWeight: 700, fontSize: 15 }}
                >
                    Ouvrir le Mushaf natif
                </button>
            </div>
        );
    }

    return (
        <Recall
            key={chapter.id + ':' + from + ':' + to + ':' + initialWord}
            chapter={chapter}
            from={from}
            to={to}
            initialMode={params.get('mode') || 'memory'}
            initialWord={initialWord}
            showReviews={params.get('resume') === 'reviews'}
            bridge={params.get('exercise') === 'liaison'}
            select={(s, a, end, mode, word) =>
                navigate(
                    '/hifdh?' +
                        new URLSearchParams({
                            surah: String(s),
                            ayah: String(a),
                            end: String(end),
                            mode,
                            ...(word && { word: String(word) }),
                            ...(params.has('step') ? { step: params.get('step')! } : {}),
                        }),
                    { replace: true },
                )
            }
        />
    );
}

type Panel =
    | 'menu'
    | 'settings'
    | 'coach'
    | 'library'
    | 'appearance'
    | 'passage'
    | 'layout'
    | 'saved'
    | 'focus'
    | 'review'
    | 'player'
    | 'text'
    | 'tajwid'
    | 'tajwid-rules'
    | 'revisions'
    | 'dashboard';

type Prompt = { kind: 'duo' | 'link'; model: number; target: number; stage: 'playing' | 'waiting' | 'recording' | 'review' };
type ActiveQlMode = null | 'teacher' | 'track' | 'hifdh' | 'exam';

const STRICT_TAJWID_DEFAULTS: TajwidCoachOptions = { madd: true, qalqalah: true };

function Recall({
    chapter,
    from,
    to,
    bridge,
    select,
    initialMode,
    initialWord,
    showReviews,
}: {
    chapter: (typeof chapters)[number];
    from: number;
    to: number;
    initialMode: string;
    initialWord: number;
    bridge: boolean;
    showReviews: boolean;
    select: (s: number, a: number, end: number, mode: string, word?: number) => void;
}) {
    const { lang, setLang, dir, copy } = useMemoryLang();
    const profile = useStudyPreferences(s => s.memorisation);
    const opensCoach = ['coach', 'pronunciation', 'combined', 'teacher'].includes(initialMode);
    const opensTrack = initialMode === 'track';
    const opensHifdh = initialMode === 'hifdh';
    const opensExam = initialMode === 'exam';

    const [mode, setMode] = useState(
        initialMode === 'record' || opensCoach || opensExam ? 'memory' : opensTrack ? 'follow' : opensHifdh ? 'reveal' : initialMode,
    );
    const [qlMode, setQlMode] = useState<ActiveQlMode>(
        opensCoach ? 'teacher' : opensExam ? 'exam' : opensTrack ? 'track' : opensHifdh ? 'hifdh' : null,
    );
    const [modeMenuOpen, setModeMenuOpen] = useState(false);
    const [showTeacherIntro, setShowTeacherIntro] = useState(opensCoach);
    const [launchNonce, setLaunchNonce] = useState(0);
    const [coachStyle, setCoachStyleState] = useState<WebCoachStyle>(readStoredCoachStyle);
    const [wordLoop, setWordLoop] = useState<WordLoopSelection | null>(null);
    const [loopActiveWordKey, setLoopActiveWordKey] = useState<string | null>(null);
    const updateCoachStyle = (next: WebCoachStyle) => {
        setCoachStyleState(next);
        saveStoredCoachStyle(next);
    };
    const autoStartTeacherRef = useRef(opensCoach || opensTrack || opensHifdh || opensExam);

    const [panel, setPanel] = useState<null | Panel>(initialMode === 'record' ? 'library' : showReviews ? 'revisions' : null);
    const [showColors, setShowColors] = useState(false);
    const edition = useMemoryEdition(s => s.options);
    const changeEdition = useMemoryEdition(s => s.change);
    const tajwidRules = edition.coachTajwid ?? STRICT_TAJWID_DEFAULTS;
    const updateTajwidRules = (patch: Partial<TajwidCoachOptions>) => changeEdition({ coachTajwid: { ...tajwidRules, ...patch } });
    const rememberEdition = useMemoryEdition(s => s.setRemember);
    useEffect(() => {
        rememberEdition(profile.remember);
    }, [profile.remember, rememberEdition]);

    const [spread, setSpread] = useState(false);
    const [now, tick] = useState(() => Date.now());
    const focusEnd = useMemoryEdition(s => s.focusDeadline);
    const setFocusEnd = useMemoryEdition(s => s.setFocusDeadline);
    const marks = useReadingBookmarkStore(s => s.bookmarks);
    const verseNotes = useReaderNotesStore(s => s.notes);
    const layout = usePupitreLayout(true, 'memorization');
    useEffect(() => {
        if (!focusEnd) return;
        const t = setInterval(() => tick(Date.now()), 1000);
        return () => clearInterval(t);
    }, [focusEnd]);
    useEffect(() => {
        if (focusEnd && now >= focusEnd) setFocusEnd(0);
    }, [focusEnd, now, setFocusEnd]);

    const [savedTake, setSavedTake] = useState('');
    const saveId = useRef(crypto.randomUUID());
    const [repair, setRepair] = useState<string | null>(null);
    const startOfTake = useRef(from);
    const endOfTake = useRef(to);
    const firstWordOfTake = useRef(1);
    const [verses, setVerses] = useState<string[][]>([]);
    const [loadError, setLoadError] = useState(false);
    const [retry, setRetry] = useState(0);
    const [phase, setPhase] = useState<'ready' | 'recite' | 'review'>('ready');
    const [ayah, setAyah] = useState(from);
    const [recitationStart, setRecitationStart] = useState({ ayah: from, word: initialWord });
    const [findingIndex, setFindingIndex] = useState(0);
    const [prompt, setPrompt] = useState<Prompt | null>(null);
    const promptRequest = useRef(0);
    const [reachedEnd, setReachedEnd] = useState(false);
    const confirmedEnd = useRef(false);
    const [answered, setAnswered] = useState(false);
    const [unconfirmed, setUnconfirmed] = useState<ReadonlySet<number>>(new Set());
    useEffect(() => keepMemoryPlace(chapter.id, ayah, to), [chapter.id, ayah, to]);
    const [follow, setFollow] = useState(true);
    const [hints, setHints] = useState<Set<string>>(new Set());
    const [evidence, setEvidence] = useState(emptyEvidence);
    const [scheduled, setScheduled] = useState(false);
    const [rated, setRated] = useState<Set<number>>(new Set());
    const [dismissed, setDismissed] = useState<Set<string>>(new Set());
    const [attempt, setAttempt] = useState(0);
    const [retain, setRetain] = useState(false);
    const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
    const [qlHeardWords, setQlHeardWords] = useState<Set<string>>(new Set());

    const sessionStats = useCoachSessionStats();
    const [reviewMistake, setReviewMistake] = useState<CoachMistake | null>(null);
    const narration = useMemoryAudio(setAyah);
    const audioStatus = narration.label;
    const stopExcerpts = narration.stop;
    const listen = narration.listen;
    const preferences = useMemoryPlayerPreferences(state => state.options);
    const savePlayerPreferences = useMemoryPlayerPreferences(state => state.update);
    const getDueCards = useSRSStore(state => state.getDueCards);
    const dueCards = panel === 'revisions' ? getDueCards() : [];

    const [phonetics, setPhonetics] = useState<{ surah: number; values: Map<number, string> } | null>(null);
    const [translations, setTranslations] = useState<{ surah: number; values: Map<number, string> } | null>(null);
    const captionSurah = narration.verseKey ? Number(narration.verseKey.split(':')[0]) : chapter.id;
    useEffect(() => {
        if (!preferences.phonetics) return;
        let active = true;
        void fetchSurahTransliteration(captionSurah)
            .catch(() => new Map<number, string>())
            .then(values => {
                if (active) setPhonetics({ surah: captionSurah, values });
            });
        return () => {
            active = false;
        };
    }, [captionSurah, preferences.phonetics]);
    useEffect(() => {
        if (!preferences.translation) return;
        let active = true;
        void fetchSurahTranslation(captionSurah, lang === 'en' ? 'en' : 'fr')
            .catch(() => new Map<number, string>())
            .then(values => {
                if (active) setTranslations({ surah: captionSurah, values });
            });
        return () => {
            active = false;
        };
    }, [captionSurah, preferences.translation, lang]);

    function liaison(a: number) {
        const n = verses[a - 1].length;
        const m = verses[a].length;
        void listen(
            () =>
                Promise.all([
                    excerpt(chapter.id, a, n, Math.max(1, n - 2), n, mushafReciter(edition.reciter).quranComId),
                    excerpt(chapter.id, a + 1, m, 1, Math.min(3, m), mushafReciter(edition.reciter).quranComId),
                ]),
            'À votre tour de réciter la liaison.',
        );
    }

    async function compare(key: string, marker: string, voiceOnly = false) {
        const blob = voice.take.current?.clip(marker);
        if (!blob) return;
        const [a, word] = key.split(':').map(Number);
        const count = verses[a - 1].length;
        const url = URL.createObjectURL(blob);
        try {
            await listen(async () => [
                { url, from: 0, label: 'Ma voix' },
                ...(voiceOnly
                    ? []
                    : [await excerpt(chapter.id, a, count, Math.max(1, word - 1), Math.min(count, word + 1), mushafReciter(edition.reciter).quranComId)]),
            ]);
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    const settling = useRef(false);
    const alive = useRef(true);
    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
        };
    }, []);

    useEffect(() => {
        const abort = new AbortController();
        setLoadError(false);
        fetch('/tilawa/v2/reference/surah-' + chapter.id + '.json', { signal: abort.signal })
            .then(async r => {
                if (!r.ok) throw Error();
                const words = await r.json();
                if (!Array.isArray(words) || words.length !== chapter.count || !words.every(row => Array.isArray(row) && row.length && row.every(w => typeof w === 'string')))
                    throw Error();
                if (!abort.signal.aborted) setVerses(words);
            })
            .catch(() => {
                if (!abort.signal.aborted) setLoadError(true);
            });
        return () => abort.abort();
    }, [chapter, retry]);

    const pendingRepair = useRef<string | null>(null);
    const [unverifiedRepair, setUnverifiedRepair] = useState<string | null>(null);
    // mic.stop() can emit the final checker events before React renders the
    // review. Read them synchronously before closing an automatic session.
    const finalReviewEvidence = useRef(emptyEvidence());
    const voice = useRecallListener(event => {
        const target = pendingRepair.current;
        if (fallbackReview && target && event.type === 'position') {
            if (event.observed[0]?.word.surah !== chapter.id || settling.current) return;
            const [a, t] = target.split(':').map(Number);
            const verdict = reviewRetryVerdict(target, event, verses[a - 1].length);
            if (verdict === 'waiting') return;
            if (verdict === 'missed') {
                setUnverifiedRepair(target);
                return;
            }
            pendingRepair.current = null;
            setUnverifiedRepair(null);
            const word = printedRecallWord(chapter.id + ':' + a, t);
            const last = event.observed[0].span.end;
            const end = last.ayah === a ? last.word : verses[a - 1].length;
            sessionStats.recordWordProgress(chapter.id, a, printedRecallWord(chapter.id + ':' + a, end), word);
            sessionStats.markWordCorrected(chapter.id, a, word);
            setEvidence(prev => {
                const heard = new Set(prev.heard);
                for (let i = t; i <= end; i++) heard.add(a + ':' + i);
                return { ...prev, heard };
            });
        }
        if (fallbackReview && settling.current && event.type === 'checker') {
            finalReviewEvidence.current = applyEvidence(finalReviewEvidence.current, event, chapter.id, from, to, verses, true);
        }
        setEvidence(prev => applyEvidence(prev, event, chapter.id, from, to, verses, fallbackReview));
        const loc = event.type === 'position' && event.state === 'locked' && event.observed[0]?.word;
        if (loc && loc.surah === chapter.id && loc.ayah >= from && loc.ayah <= to && verses[loc.ayah - 1]?.[loc.word - 1]) {
            setAyah(loc.ayah);
            if (mode === 'reveal') {
                const word = printedRecallWord(chapter.id + ':' + loc.ayah, loc.word);
                sessionStats.recordWordProgress(chapter.id, loc.ayah, word, word);
            } else sessionStats.recordWordProgress(chapter.id, loc.ayah, loc.word);
        }
        const end = endOfTake.current;
        if (reachedRecallEnd(event, chapter.id, end, verses[end - 1]?.length ?? 0)) {
            confirmedEnd.current = true;
            setReachedEnd(true);
        }
    });

    const running = voice.status !== 'idle';
    const pronunciation = qlMode !== null;
    const isTeacherMode = qlMode === 'teacher';
    const isExamMode = qlMode === 'exam';
    const isHifdh = qlMode === 'hifdh';
    const interrupts = isTeacherMode || isHifdh;
    const historySessionsCount = useCoachHistoryStore(s => s.sessions.length);
    const words = verses[ayah - 1] || [];
    const printedCount = mushafWordCount(chapter.id, ayah);
    const passageEnd = pronunciation && !isHifdh ? chapter.count : to;
    const currentMushafPage = pageForVerse(chapter.id, ayah) || 1;
    const pageSurahs = (() => {
        const keys = PAGE_MANIFEST[currentMushafPage]?.verseKeys ?? [];
        const seen = new Map<number, number>();
        for (const k of keys) {
            const [s, a] = k.split(':').map(Number);
            if (!seen.has(s)) seen.set(s, a);
        }
        return [...seen.entries()].map(([surahId, firstAyah]) => ({ surah: surahId, ayah: firstAyah }));
    })();

    const pronunciationPractice = useQuranLabPractice({
        surah: chapter.id,
        ayah,
        surahLength: chapter.count,
        words,
        printedWordCount: printedCount,
        preset: 'strict',
        trackOnly: qlMode === 'track',
        nonStop: isExamMode,
        recall: isHifdh ? {
            heard(verse, first, last, printed) {
                const key = chapter.id + ':' + verse;
                const lo = printed ? recognitionRange(key, first)[0] : first;
                const hi = printed ? recognitionRange(key, last)[1] : last;
                setQlHeardWords(prev => {
                    const updated = new Set(prev);
                    for (let t = lo; t <= hi; t++) updated.add(verse + ':' + t);
                    return updated.size === prev.size ? prev : updated;
                });
                sessionStats.recordWordProgress(chapter.id, verse, printedRecallWord(key, hi),
                    printedRecallWord(key, lo), mushafWordCount(chapter.id, verse));
            },
            rewind(verse, word, printed) {
                const first = printed ? recognitionRange(chapter.id + ':' + verse, word)[0] : word;
                setQlHeardWords(prev => rewindRecall(prev, verse, first));
                sessionStats.rewindReview(chapter.id, verse, printedRecallWord(chapter.id + ':' + verse, first));
            },
        } : undefined,
        timingRules: isTeacherMode || isExamMode ? tajwidRules : undefined,
        pageSurahs,
        onSwitchSurah: isHifdh ? undefined : (nextSurah, nextAyah) => {
            if (!qlMode) return;
            select(nextSurah, nextAyah, chapters[nextSurah - 1].count, qlMode, 1);
        },
        onPassiveFinding: (targetVerse, passiveFinding, verseWordCount) => {
            const vWords = verses[targetVerse - 1] ?? [];
            const [firstTok, lastTok] = recognitionRange(chapter.id + ':' + targetVerse, passiveFinding.word);
            const wordText = vWords.slice(Math.max(0, firstTok - 1), lastTok).join(' ') || vWords[passiveFinding.word - 1] || '';
            sessionStats.recordMistake(chapter.id, targetVerse, passiveFinding.word, wordText, passiveFinding, {
                wordCount: verseWordCount || mushafWordCount(chapter.id, targetVerse),
            });
        },
        onMistakeClip: (targetVerse, targetWord, clipUrl) => {
            sessionStats.attachMistakeClip(chapter.id, targetVerse, targetWord, clipUrl);
        },
        passage: pronunciation
            ? {
                  end: passageEnd,
                  verseWords: verse => verses[verse - 1] ?? [],
                  onVerse: (verse, resetCursor) => {
                      if (resetCursor) setEvidence(previous => ({ ...previous, position: null }));
                      setFindingIndex(0);
                      setAyah(verse);
                  },
              }
            : undefined,
        omissions: interrupts || isExamMode ? 'strict' : undefined,
    });

    const pronunciationBusy = pronunciation && ['opening', 'listening', 'analyzing'].includes(pronunciationPractice.status);
    const startWord = recitationStart.ayah === ayah ? recitationStart.word : 1;
    const awaitingStart = pronunciation && ['idle', 'preparing', 'ready'].includes(pronunciationPractice.status);
    const partialFirstVerse = firstWordOfTake.current > 1 && startOfTake.current === ayah;
    const finding = interrupts ? pronunciationPractice.correction?.finding ?? pronunciationPractice.findings[findingIndex] : undefined;

    const pronunciationControls = usePronunciationControls({
        practice: pronunciationPractice,
        enabled: interrupts,
        finding,
        startWord,
        playModel: listenPronunciation,
        stopModel: () => { webCoachDirector.stop(); stopExcerpts(); },
        primeModel: () => {
            narration.prime();
            webCoachDirector.prime();
        },
        onWord: setFindingIndex,
    });

    const voicePosition = finding?.word ?? pronunciationPractice.word;
    const hiddenExam = (phase === 'recite' && mode === 'oral') || (mode === 'link' && (prompt?.stage === 'waiting' || prompt?.stage === 'recording'));
    const keyAt = (word: number) => ayah + ':' + word;
    const cursor = evidence.position?.ayah === ayah ? evidence.position.word : 0;
    const hintStart = isHifdh ? recognitionRange(chapter.id + ':' + ayah, startWord)[0] - 1 : cursor;
    const next = words.findIndex((_, i) => i >= hintStart && !hints.has(keyAt(i + 1)) && !evidence.heard.has(keyAt(i + 1)) && !qlHeardWords.has(keyAt(i + 1)));
    const fallbackReview = mode === 'reveal' && (!pronunciation || isHifdh) && !pronunciationPractice.available;
    const issues =
        mode === 'follow' || (edition.level === 'off' && !fallbackReview)
            ? []
            : Object.entries(evidence.issues).filter(([id, issue]) => !issue.tentative && !dismissed.has(id) &&
                ((fallbackReview && isRecallGap(issue.label)) || (edition.level !== 'off' && profile.alerts.includes(issue.label))));

    const [firstFindingToken, lastFindingToken] = pronunciationPractice.matchesPrint
        ? recognitionRange(chapter.id + ':' + ayah, voicePosition)
        : [voicePosition, voicePosition];
    const printedVoicePosition = pronunciationPractice.matchesPrint ? voicePosition : printedRecallWord(chapter.id + ':' + ayah, voicePosition);
    const livePosition =
        pronunciation && !finding && pronunciationPractice.status === 'listening' && pronunciationPractice.matchedWord
            ? { ayah, word: printedVoicePosition }
            : null;
    const visibleAyah = livePosition?.ayah ?? ayah;
    const captionAyah = narration.verseKey ? Number(narration.verseKey.split(':')[1]) : visibleAyah;
    const captionRef = captionSurah + ':' + captionAyah;
    const captionIndex = chapters[captionSurah - 1].offset + captionAyah;

    // Silently pre-warm the Quran Lab model + CoreML Neural Engine as soon as the user opens /hifdh,
    // and warm the current verse's reciter timing metadata so corrections play without network lag.
    useEffect(() => {
        if (pronunciationPractice.available && pronunciationPractice.status === 'idle') {
            void pronunciationPractice.prepare();
        }
    }, [pronunciationPractice.available, pronunciationPractice.status]);

    useEffect(() => {
        if (!words.length) return;
        const reciter = mushafReciter(edition.reciter).quranComId;
        void excerpt(chapter.id, ayah, words.length, 1, 1, reciter).catch(() => undefined);
    }, [chapter.id, ayah, words.length, edition.reciter]);

    // Auto-start recitation deterministically right after mode switch / model prepare
    const beginRef = useRef((fresh = false) => {
        void fresh;
    });
    beginRef.current = (fresh = false) => {
        if (!pronunciation || !words.length) return;
        setShowTeacherIntro(false);
        if (!sessionStats.hasActiveSession() && qlMode) {
            sessionStats.beginSession(qlMode, chapter.id, ayah);
        }
        if (fresh) {
            stopExcerpts();
            narration.prime();
            webCoachDirector.prime();
            setFindingIndex(0);
            void pronunciationPractice.start({ printedWord: startWord });
        } else {
            pronunciationControls.begin();
        }
    };

    useEffect(() => {
        if (!autoStartTeacherRef.current || !qlMode) return;
        if (qlMode === 'hifdh' && !pronunciationPractice.available && words.length) {
            autoStartTeacherRef.current = false;
            setQlMode(null);
            sessionStats.beginSession('hifdh', chapter.id, ayah);
            beginVoice(ayah, to, startWord > 1 ? recognitionRange(chapter.id + ':' + ayah, startWord)[0] : undefined);
            return;
        }
        if (pronunciationPractice.status === 'idle' && pronunciationPractice.available) {
            void pronunciationPractice.prepare();
            return;
        }
        if ((pronunciationPractice.status === 'ready' || pronunciationPractice.status === 'done') && words.length > 0) {
            autoStartTeacherRef.current = false;
            beginRef.current(true);
        } else if (pronunciationPractice.status === 'error') {
            autoStartTeacherRef.current = false;
        }
    }, [qlMode, launchNonce, pronunciationPractice.status, pronunciationPractice.available, words.length]);

    const {
        recordWordProgress,
        recordMistake,
        markWordCorrected,
        finalizeSession,
        hasActiveSession,
    } = sessionStats;

    // Masked recall records only the settled prefix, never the predictive cursor.
    useEffect(() => {
        if (!pronunciation || isHifdh || !livePosition) return;
        recordWordProgress(
            chapter.id,
            livePosition.ayah,
            livePosition.word,
            startWord,
            mushafWordCount(chapter.id, livePosition.ayah),
        );
    }, [pronunciation, livePosition?.ayah, livePosition?.word, chapter.id, isHifdh, startWord, recordWordProgress]);

    // Record mistakes when strict correction triggers
    useEffect(() => {
        const activeFinding = pronunciationPractice.correction?.finding;
        if (!interrupts || !activeFinding) return;
        const [firstTok, lastTok] = pronunciationPractice.matchesPrint
            ? recognitionRange(chapter.id + ':' + ayah, activeFinding.word)
            : [activeFinding.word, activeFinding.word];
        const wordText = words.slice(Math.max(0, firstTok - 1), lastTok).join(' ') || words[activeFinding.word - 1] || '';
        const printedPos = pronunciationPractice.matchesPrint
            ? activeFinding.word
            : printedRecallWord(chapter.id + ':' + ayah, activeFinding.word);
        recordMistake(chapter.id, ayah, printedPos, wordText, activeFinding, {
            wordCount: printedCount,
            userClipUrl: pronunciationPractice.correction?.clipUrl,
        });
    }, [interrupts, pronunciationPractice.correction?.finding, pronunciationPractice.correction?.clipUrl, pronunciationPractice.matchesPrint, chapter.id, ayah, words, printedCount, recordMistake]);

    // Mark word as corrected when user succeeds in repeating it
    useEffect(() => {
        const accepted = pronunciationPractice.acceptedWord;
        if (!interrupts || !accepted) return;
        const printedPos = pronunciationPractice.matchesPrint
            ? accepted.word
            : printedRecallWord(chapter.id + ':' + accepted.verse, accepted.word);
        markWordCorrected(chapter.id, accepted.verse, printedPos);
    }, [interrupts, pronunciationPractice.acceptedWord, pronunciationPractice.matchesPrint, chapter.id, markWordCorrected]);

    // Auto-show summary when full passage completes in QuranLab mode
    useEffect(() => {
        if (!pronunciation || !pronunciationPractice.passageComplete) return;
        if (hasActiveSession()) {
            finalizeSession();
        }
        void pronunciationPractice.cancel();
        setQlMode(null);
        setShowTeacherIntro(false);
    }, [pronunciation, pronunciationPractice.passageComplete, hasActiveSession, finalizeSession]);

    const notes = new Map<string, Set<string>>();
    function mark(key: string, label: string) {
        const values = notes.get(key) || new Set();
        values.add(label);
        notes.set(key, values);
    }
    hints.forEach(key => mark(key, 'Indice demandé'));
    issues.forEach(([, issue]) => mark(issue.key, issue.label));
    const affected = [...new Set([...unconfirmed, ...[...notes.keys()].map(k => Number(k.split(':')[0]))])].sort((a, b) => a - b);

    function reset(start: number) {
        stopExcerpts();
        setRepair(null);
        voice.take.current = null;
        setConfirmed(new Set());
        setEvidence(emptyEvidence());
        setHints(new Set());
        setQlHeardWords(new Set());
        setDismissed(new Set());
        setUnconfirmed(new Set());
        setAyah(start);
        setRated(new Set());
        setScheduled(false);
        setAttempt(n => n + 1);
        setPhase('recite');
    }

    async function finish() {
        if (settling.current) return;
        settling.current = true;
        finalReviewEvidence.current = emptyEvidence();
        stopExcerpts();
        await voice.finish();
        if (alive.current) setPhase('review');
        settling.current = false;
    }

    function schedule() {
        if (scheduled) return;
        for (const a of affected) {
            const observations = [...notes]
                .filter(([key]) => Number(key.split(':')[0]) === a)
                .map(([key, labels]) => ({ word: Number(key.split(':')[1]), labels: [...labels] }));
            useHifdhJourneyStore.getState().record({
                surah: chapter.id,
                ayah: a,
                kind: 'recall',
                scope: 'verse',
                outcome: 'review',
                hints: observations.filter(o => o.labels.includes('Indice demandé')).length,
                observations,
            });
            useSRSStore.getState().addCard(chapter.id, a);
            useSRSStore.getState().reviewCard(chapter.id + ':' + a, 2);
        }
        setScheduled(true);
    }

    function confirmRecall() {
        if (partialFirstVerse || rated.has(ayah) || affected.includes(ayah)) return;
        useHifdhJourneyStore.getState().record({ surah: chapter.id, ayah, kind: 'recall', scope: 'verse', outcome: 'independent', hints: 0 });
        const srs = useSRSStore.getState();
        srs.addCard(chapter.id, ayah);
        srs.reviewCard(chapter.id + ':' + ayah, 4);
        setRated(previous => new Set([...previous, ayah]));
    }

    function beginVoice(start: number, end: number, word?: number, append = false, guided = false) {
        stopExcerpts();
        setShowColors(false);
        setReachedEnd(false);
        confirmedEnd.current = false;
        setAnswered(false);
        endOfTake.current = end;
        if (!append) {
            setSavedTake('');
            saveId.current = crypto.randomUUID();
            startOfTake.current = start;
            firstWordOfTake.current = word ?? 1;
            handledIssue.current.clear();
            const retrying = fallbackReview && pendingRepair.current === start + ':' + word;
            setEvidence(prev => retrying ? { ...emptyEvidence(), heard: prev.heard } : emptyEvidence());
            setUnconfirmed(new Set());
            setConfirmed(new Set());
            setDismissed(new Set());
        }
        setPhase('recite');
        void voice.start(
            chapter.id,
            start,
            end,
            retain,
            fallbackReview && edition.level === 'normal' ? 'strict' : edition.level,
            word,
            append,
            guided
                ? {
                      words: verses[start - 1]?.length ?? 1,
                      onPause: () => setAnswered(true),
                  }
                : undefined,
        );
    }

    function hint(a: number, w: number) {
        const key = a + ':' + w;
        voice.markHint(key);
        setHints(old => new Set([...old, key]));
    }

    function closePronunciation(finalize = false) {
        autoStartTeacherRef.current = false;
        webCoachDirector.stop();
        webCoachDirector.setSubtitle('');
        void pronunciationPractice.cancel();
        stopExcerpts();
        if (finalize) {
            sessionStats.finalizeSession();
        } else {
            sessionStats.discardSession();
        }
        setQlMode(null);
        setShowTeacherIntro(false);
        setFindingIndex(0);
    }

    function selectRecitationStart(word: MushafWord) {
        if (running || word.kind !== 'word') return;
        const [surah, verse] = word.verseKey.split(':').map(Number);

        // If Word-to-Word Mushaf Loop selection is active, tapping directly on the Mushaf picks Start -> End!
        if (wordLoop && !pronunciation) {
            const tapped = { surah, ayah: verse, word: word.position };
            if (!wordLoop.end && wordLoop.start.surah === surah) {
                setWordLoop({ start: wordLoop.start, end: tapped });
            } else {
                setWordLoop({ start: tapped });
            }
            return;
        }

        const canRetargetWhileWaiting =
            pronunciation &&
            pronunciationPractice.status === 'listening' &&
            !pronunciationPractice.matchedWord &&
            !finding &&
            (surah !== chapter.id || verse !== ayah);
        if (pronunciationBusy && !canRetargetWhileWaiting) return;
        stopExcerpts();
        if (surah !== chapter.id || verse < from || verse > to) {
            if (pronunciation) void pronunciationPractice.cancel();
            select(surah, verse, chapters[surah - 1].count, qlMode ?? mode, word.position);
            return;
        }
        if (pronunciation && pronunciationPractice.status !== 'preparing') {
            void pronunciationPractice.cancel();
            if (canRetargetWhileWaiting) autoStartTeacherRef.current = true;
        }
        setFindingIndex(0);
        setEvidence(emptyEvidence());
        setPhase('ready');
        setAyah(verse);
        setRecitationStart({ ayah: verse, word: word.position });
    }

    function wordState(w: MushafWord) {
        const [s, a] = w.verseKey.split(':').map(Number);
        const chosen = s === chapter.id && a >= from && a <= passageEnd && w.kind === 'word';
        const [firstToken, lastToken] = recognitionRange(w.verseKey, w.position);
        const firstKey = a + ':' + firstToken;
        const lastKey = a + ':' + lastToken;
        const heard = (evidence.heard.has(firstKey) && evidence.heard.has(lastKey)) || (qlHeardWords.has(firstKey) && qlHeardWords.has(lastKey));
        const peek = hints.has(firstKey) || hints.has(lastKey);
        const cur = evidence.position;
        const flagged = notes.has(firstKey) || notes.has(lastKey);
        const pronunciationMatch =
            pronunciation &&
            s === chapter.id &&
            a === ayah &&
            w.kind === 'word' &&
            (pronunciationPractice.matchesPrint ? voicePosition === w.position : voicePosition >= firstToken && voicePosition <= lastToken);
        const lexicalMatch = w.kind === 'word' && s === chapter.id && cur?.ayah === a && cur.word >= firstToken && cur.word <= lastToken;
        const followsVoice = w.kind === 'word' && s === chapter.id && a === livePosition?.ayah && w.position === livePosition.word;
        const recalled = (mode === 'reveal' || qlMode === 'hifdh' || follow) && heard;
        const memoryMask = (((mode === 'memory' || mode === 'reveal') && phase === 'recite') || isHifdh || (fallbackReview && !!repair)) && !peek && !recalled;
        const inWordLoop = w.kind === 'word' && isWordInsideLoopSelection(wordLoop, s, a, w.position);
        return {
            masked: chosen && (hiddenExam || (memoryMask && !(isHifdh && finding && pronunciationMatch))),
            current: inWordLoop || (pronunciation ? !finding && (livePosition ? followsVoice : pronunciationMatch) : chosen && lexicalMatch),
            reciting: pronunciation ? followsVoice : voice.status === 'listening' && chosen && lexicalMatch,
            playing: w.kind === 'word' && (w.key === narration.activeWord || w.key === loopActiveWordKey),
            pronunciationFinding: !!finding && pronunciationMatch,
            recitationStart: (awaitingStart || phase === 'ready' || (pronunciation && pronunciationPractice.status === 'listening' && !pronunciationPractice.matchedWord && !finding)) && w.kind === 'word'
                ? s === chapter.id && a === ayah && w.position === (pronunciation && pronunciationPractice.status === 'listening' ? Math.max(1, printedVoicePosition) : startWord)
                : undefined,
            framed: inWordLoop || (s === chapter.id && a === visibleAyah),
            review: chosen && (phase === 'review' || (profile.feedback === 'live' && !hiddenExam)) && flagged,
            colors: phase !== 'recite' || profile.recitalColors === 'always' || (profile.recitalColors === 'after' && heard) || (profile.recitalColors === 'request' && showColors),
        };
    }

    async function saveTake() {
        try {
            const blob = voice.take.current?.fullRecording();
            if (!blob) return;
            setSavedTake('saving');
            await saveRecitation(blob, chapter.id, startOfTake.current, endOfTake.current, saveId.current);
            setSavedTake('saved');
        } catch {
            setSavedTake('error');
        }
    }

    function openPanel(nextPanel: Panel) {
        setModeMenuOpen(false);
        if (nextPanel === 'coach') {
            setPanel(nextPanel);
            return;
        }
        if (pronunciation) {
            if (nextPanel === 'passage') void pronunciationPractice.cancel();
            else closePronunciation(false);
        }
        if (prompt) {
            promptRequest.current++;
            setPrompt(null);
        }
        if (nextPanel === 'tajwid' || nextPanel === 'tajwid-rules' || (nextPanel === 'player' && !running)) {
            setPanel(nextPanel);
            return;
        }
        stopExcerpts();
        if (running) void finish().then(() => { if (alive.current) setPanel(nextPanel); });
        else setPanel(nextPanel);
    }

    const repairMarker = repair && [...issues.filter(([, issue]) => issue.key === repair).map(([id]) => id), 'hint:' + repair].find(id => voice.take.current?.has(id));
    const page = pageForVerse(chapter.id, visibleAyah) || 1;
    const firstPage = spread && page % 2 === 0 ? page - 1 : page;
    const lastPage = spread ? firstPage + 1 : page;
    const division = getJuzForPage(page)?.number ?? 1;
    const pageTo = (p: number) => {
        const key = PAGE_MANIFEST[p]?.verseKeys[0];
        if (key) {
            const [s, a] = key.split(':').map(Number);
            go(s, a);
        }
    };

    function go(s: number, a: number, end?: number) {
        if (pronunciation) {
            void pronunciationPractice.cancel();
            setFindingIndex(0);
        }
        promptRequest.current++;
        setPrompt(null);
        stopExcerpts();
        voice.cancel();
        setRepair(null);
        setPanel(null);
        setModeMenuOpen(false);
        sessionStats.clearSummary();
        if (s === chapter.id) {
            setEvidence(emptyEvidence());
            setAyah(a);
            setPhase('ready');
            setRecitationStart({ ayah: a, word: 1 });
        }
        select(s, a, end ?? chapters[s - 1].count, qlMode ?? mode);
    }

    const titles: Record<Panel, string> = {
        menu: copy.menu.title,
        settings: copy.menu.settings,
        coach: copy.modes.teacher,
        library: copy.menu.library,
        appearance: copy.menu.appearance,
        passage: copy.searchPassage,
        layout: copy.menu.layout,
        saved: copy.menu.saved,
        focus: copy.menu.focus,
        review: copy.summary.title,
        player: copy.menu.player,
        text: copy.menu.text,
        tajwid: copy.menu.tajwid,
        'tajwid-rules': copy.menu.tajwid,
        revisions: copy.menu.revisions,
        dashboard: copy.dashboard.title,
    };

    const level = edition.level;
    const handledIssue = useRef(new Set<string>());
    const pendingGap = fallbackReview ? pendingRecallGap(evidence) : undefined;
    // Tilawa sometimes confirms an omission only while the microphone drains.
    // Never score a provisional prompt as a confirmed mistake.
    useEffect(() => {
        if (!fallbackReview) return;
        for (const {key, label, tentative} of Object.values(evidence.issues)) {
            if (tentative || !isRecallGap(label)) continue;
            const [a, t] = key.split(':').map(Number);
            const w = printedRecallWord(chapter.id + ':' + a, t);
            recordMistake(chapter.id, a, w, verses[a - 1][t - 1],
                { kind: 'word', word: w, label }, { wordCount: mushafWordCount(chapter.id, a) });
        }
    }, [evidence.issues, chapter.id, fallbackReview, recordMistake, verses]);

    async function pauseReviewAt(key: string) {
        const request = promptRequest.current;
        setRepair(key);
        await finish();
        if (!alive.current || request !== promptRequest.current) return;
        rewindToGap(key);
    }

    function rewindToGap(key: string) {
        const [a, t] = key.split(':').map(Number);
        setAyah(a);
        sessionStats.rewindReview(chapter.id, a, printedRecallWord(chapter.id + ':' + a, t));
        setEvidence(old => ({ ...old, position: null, heard: rewindRecall(old.heard, a, t) }));
    }

    // Let a self-correction or a retraction cancel the prompt. The timer
    // depends on the issue, not on the continually changing cursor.
    useEffect(() => {
        if (phase !== 'recite' || voice.status !== 'listening') return;
        if (unverifiedRepair && fallbackReview) {
            setUnverifiedRepair(null);
            void pauseReviewAt(unverifiedRepair);
            return;
        }
        if (!pendingGap) return;
        const [id, issue] = pendingGap;
        if (handledIssue.current.has(id)) return;
        const timer = window.setTimeout(() => {
            if (settling.current || handledIssue.current.has(id)) return;
            handledIssue.current.add(id);
            void pauseReviewAt(issue.key);
        }, 400);
        return () => window.clearTimeout(timer);
    }, [phase, voice.status, pendingGap?.[0], pendingGap?.[1].key, unverifiedRepair, fallbackReview]);
    useEffect(() => {
        if (phase !== 'recite' || voice.status !== 'listening' || ['follow', 'solo', 'duo', 'link', 'oral'].includes(mode)) return;
        const latest = issues.find(([id, v]) => !handledIssue.current.has(id) &&
            (profile.feedback === 'live' || (fallbackReview && isRecallGap(v.label))));
        if (!latest) return;
        handledIssue.current.add(latest[0]);
        if (fallbackReview && isRecallGap(latest[1].label)) {
            void pauseReviewAt(latest[1].key);
        } else {
            setRepair(latest[1].key);
            void finish();
        }
    }, [phase, voice.status, evidence.issues, profile.feedback, profile.alerts, mode, level, fallbackReview]);

    // Launch one of the 5 floating glassmorphism modes
    function selectFloatingMode(id: RecitationModeId) {
        setModeMenuOpen(false);
        setPanel(null);
        setRepair(null);
        sessionStats.clearSummary();
        handledIssue.current.clear();
        pendingRepair.current = null;
        setUnverifiedRepair(null);
        promptRequest.current++;
        setPrompt(null);

        if (id === 'record') {
            if (pronunciation) closePronunciation(false);
            setPanel('library');
            return;
        }
        if (id === 'listen') {
            if (pronunciation) closePronunciation(false);
            void listen(
                () => Array.from({ length: chapter.count - ayah + 1 }, (_, i) => oneVerse(ayah + i)),
                'Fin de la sourate',
                preferences,
            );
            return;
        }

        // Voice-powered modes: Teacher (strict), Track (live follow), Hifdh (masked recall)
        voice.cancel();
        stopExcerpts();
        narration.prime();
        webCoachDirector.prime();
        if (['opening', 'listening', 'analyzing'].includes(pronunciationPractice.status)) {
            void pronunciationPractice.cancel();
        }
        setEvidence(emptyEvidence());
        setHints(new Set());
        setQlHeardWords(new Set());
        setFindingIndex(0);

        if (id === 'teacher') {
            setMode('memory');
            setPhase('ready');
            setQlMode('teacher');
            setShowTeacherIntro(true);
            sessionStats.beginSession('teacher', chapter.id, ayah);
            autoStartTeacherRef.current = true;
            setLaunchNonce(n => n + 1);
            if (!pronunciationPractice.ready) {
                void pronunciationPractice.prepare();
            } else if (pronunciationPractice.status === 'error') {
                void pronunciationPractice.cancel();
            }
            return;
        }

        if (id === 'exam') {
            setMode('memory');
            setPhase('ready');
            setQlMode('exam');
            setShowTeacherIntro(false);
            sessionStats.beginSession('exam', chapter.id, ayah);
            autoStartTeacherRef.current = true;
            setLaunchNonce(n => n + 1);
            if (!pronunciationPractice.ready) {
                void pronunciationPractice.prepare();
            } else if (pronunciationPractice.status === 'error') {
                void pronunciationPractice.cancel();
            }
            return;
        }

        if (id === 'track') {
            setMode('follow');
            setShowTeacherIntro(false);
            sessionStats.beginSession('track', chapter.id, ayah);
            if (pronunciationPractice.available) {
                setQlMode('track');
                setPhase('ready');
                autoStartTeacherRef.current = true;
                setLaunchNonce(n => n + 1);
                if (!pronunciationPractice.ready) {
                    void pronunciationPractice.prepare();
                } else if (pronunciationPractice.status === 'error') {
                    void pronunciationPractice.cancel();
                }
            } else {
                setQlMode(null);
                beginVoice(ayah, chapter.count);
            }
            return;
        }

        if (id === 'hifdh') {
            setMode('reveal');
            setShowTeacherIntro(false);
            setQlMode('hifdh');
            setPhase('recite');
            autoStartTeacherRef.current = true;
            setLaunchNonce(n => n + 1);
            if (pronunciationPractice.available) {
                sessionStats.beginSession('hifdh', chapter.id, ayah);
                if (!pronunciationPractice.ready) {
                    void pronunciationPractice.prepare();
                } else if (pronunciationPractice.status === 'error') {
                    void pronunciationPractice.cancel();
                }
            }
        }
    }

    function launchExtraDrill(id: 'duo' | 'link' | 'oral' | 'manual') {
        setPanel(null);
        setRepair(null);
        if (pronunciation) closePronunciation(false);
        setMode(id === 'manual' ? 'memory' : id);
        if (id === 'manual') {
            reset(ayah);
            return;
        }
        setHints(new Set());
        if (id === 'duo' || id === 'link') {
            const model = id === 'link' ? Math.min(ayah, to - 1) : ayah;
            void playPrompt(id, model);
            return;
        }
        beginVoice(ayah, to);
    }

    async function finishReview(automatic = false) {
        if (settling.current) return;
        if (voice.status === 'loading') {
            voice.cancel();
            setPhase('ready');
            if (prompt) setPrompt({ ...prompt, stage: 'waiting' });
            return;
        }
        const request = promptRequest.current;
        await finish();
        if (!alive.current || request !== promptRequest.current) return;
        if (automatic && fallbackReview) {
            const gap = Object.values(finalReviewEvidence.current.issues).find(issue => !issue.tentative && isRecallGap(issue.label));
            if (gap) {
                setRepair(gap.key);
                rewindToGap(gap.key);
                return;
            }
        }
        if (prompt?.stage === 'recording') {
            if (!confirmedEnd.current) setUnconfirmed(previous => new Set([...previous, prompt.target]));
            const nextModel = nextRecallPrompt(prompt.kind, prompt.target, to);
            if (nextModel !== null) {
                if (automatic) void playPrompt(prompt.kind, nextModel, true);
                else setPrompt({ ...prompt, stage: 'review' });
                return;
            }
        }
        setPrompt(null);
        const summaryResult = sessionStats.finalizeSession();
        if (!summaryResult) setPanel('review');
    }

    const finishCourse = useRef(finishReview);
    finishCourse.current = finishReview;
    useEffect(() => {
        if (pendingGap || !(reachedEnd || answered) || voice.status !== 'listening' || !['solo', 'duo', 'follow', 'link', 'reveal', 'oral'].includes(mode)) return;
        const timer = setTimeout(() => void finishCourse.current(true), answered ? 0 : 550);
        return () => clearTimeout(timer);
    }, [reachedEnd, answered, voice.status, mode, pendingGap?.[0]]);
    useEffect(() => {
        if (voice.status === 'idle' && voice.error && prompt?.stage === 'recording') {
            setPhase('ready');
            setPrompt({ ...prompt, stage: 'waiting' });
        }
    }, [voice.status, voice.error, prompt]);

    const oneVerse = (verse: number): RecallClip => ({
        url: getAudioUrl(edition.reciter, chapter.offset + verse),
        from: 0,
        label: chapter.latin + ' · ' + verse,
        ayah: verse,
    });

    function recordPrompt(step: Prompt, append = false) {
        setAyah(step.target);
        setPrompt({ ...step, stage: 'recording' });
        beginVoice(step.target, step.target, undefined, append, true);
    }

    async function playPrompt(kind: Prompt['kind'], model: number, append = false) {
        const request = ++promptRequest.current;
        const target = kind === 'link' ? model + 1 : model;
        setAyah(model);
        setPhase('ready');
        setPrompt({ kind, model, target, stage: 'playing' });
        const played = await listen(() => [oneVerse(model)]);
        if (!alive.current || promptRequest.current !== request) return;
        const step = { kind, model, target, stage: 'waiting' } as const;
        if (played) recordPrompt(step, append);
        else setPrompt(step);
    }

    function listenVerse() {
        void listen(() => [oneVerse(ayah)], 'Fin du verset', preferences);
    }

    function listenPronunciation(targetFinding?: PracticeFinding, _scope: CoachExample = 'word', isRetry = false, unclear = false, attempt?: number, clipUrl?: string) {
        if (!targetFinding) return listen(() => [oneVerse(ayah)]);
        const verseKey = chapter.id + ':' + ayah;
        const target = pronunciationPractice.matchesPrint ? targetFinding.word : printedRecallWord(verseKey, targetFinding.word);
        if (target < 1 || target > printedCount) return Promise.resolve(false);
        const [firstW, lastW] = pronunciationPractice.matchesPrint
            ? recognitionRange(verseKey, targetFinding.word)
            : [target, target];
        const wordText = words.slice(Math.max(0, firstW - 1), lastW).join(' ') || words[target - 1] || '';
        stopExcerpts();
        if (_scope === 'compare' || _scope === 'learner' || _scope === 'reference') {
            const clip = clipUrl ?? pronunciationPractice.correction?.clipUrl;
            const reference = quranWordAudioUrl(verseKey, target);
            if (_scope === 'learner') return clip ? webCoachDirector.previewWord(clip, true) : Promise.resolve(false);
            if (_scope === 'reference') return reference ? webCoachDirector.previewWord(reference, false) : Promise.resolve(false);
            return clip && reference ? webCoachDirector.compareWord(clip, reference) : Promise.resolve(false);
        }
        return webCoachDirector.guideCorrection({
            finding: targetFinding,
            surah: chapter.id,
            ayah,
            wordPosition: target,
            wordText,
            lang,
            isRetry,
            attempt: attempt ?? pronunciationPractice.correction?.attempt ?? (isRetry ? 1 : 0),
            unclear,
            userClipUrl: clipUrl ?? pronunciationPractice.correction?.clipUrl,
            speakExplanation: coachStyle === 'sheikh',
        });
    }

    function listenMistakeWord(mistake: CoachMistake) {
        const verseKey = mistake.surah + ':' + mistake.ayah;
        const url = quranWordAudioUrl(verseKey, mistake.word);
        if (url) {
            void listen(async () => [{ url, from: 0, label: mistake.wordText, verseKey }]);
        } else {
            const ch = chapters[mistake.surah - 1];
            if (ch) void listen(async () => [{ url: getAudioUrl(edition.reciter, ch.offset + mistake.ayah), from: 0, label: ch.latin + ' · ' + mistake.ayah }]);
        }
    }

    function playPassage() {
        if (narration.status === 'playing') {
            narration.pause();
            return;
        }
        if (narration.status === 'paused') {
            narration.resume();
            return;
        }
        if (narration.status !== 'idle') {
            stopExcerpts();
            return;
        }
        void listen(() => Array.from({ length: to - from + 1 }, (_, index) => oneVerse(from + index)), 'Fin du passage', preferences);
    }

    function changePlayer(change: Partial<MemoryPlayerPreferences>) {
        const changesPace = change.speed !== undefined || change.repetitions !== undefined;
        const changesPlan = change.unit !== undefined || change.loop !== undefined || change.alternate !== undefined ||
            (change.progressive !== undefined && !changesPace);
        if (changesPlan) stopExcerpts();
        savePlayerPreferences(change);
        if (!changesPlan && changesPace) {
            narration.updatePace(useMemoryPlayerPreferences.getState().options);
        }
    }

    function listenWords(surah: number, verse: number, first: number, _last: number, _count: number) {
        stopExcerpts();
        setWordLoop({ start: { surah, ayah: verse, word: first } });
    }

    function listenFromWord(surah: number, verse: number, position: number) {
        const inside = surah === chapter.id && verse >= from && verse <= to;
        const end = inside ? to : verse;
        const reciter = mushafReciter(edition.reciter).quranComId;
        const clips = Array.from({ length: end - verse + 1 }, (_, index) => async () => {
            const number = verse + index;
            const count = mushafWordCount(surah, number);
            return { ...await excerpt(surah, number, count, index === 0 ? position : 1, count, reciter), ayah: inside ? number : undefined };
        });
        void listen(() => clips, 'Fin du passage', preferences);
    }

    const audioRunning = narration.status !== 'idle';
    const clock = focusEnd ? Math.max(0, Math.ceil((focusEnd - now) / 1000)) : 0;
    const links = (id: Panel, label: string, icon: React.ReactNode) => (
        <button key={id} type="button" onClick={() => openPanel(id)}>
            {icon}
            <span>{label}</span>
        </button>
    );
    const timingControls = (
        <TajwidCoachSettings
            rules={tajwidRules}
            portrait={!!edition.coachPortrait}
            onRules={updateTajwidRules}
            onPortrait={coachPortrait => changeEdition({ coachPortrait })}
        />
    );

    const practiceStatus = pronunciationPractice.status;
    const correctionActive = interrupts && !!pronunciationPractice.correction;
    const recording = running || (pronunciation && (practiceStatus === 'listening' || practiceStatus === 'opening' || practiceStatus === 'analyzing'));
    const justValidated =
        interrupts && practiceStatus === 'listening' && !correctionActive && !!pronunciationPractice.acceptedWord && !pronunciationPractice.matchedWord;
    const correction = pronunciationPractice.correction;

    const turnPhase: CorrectionTurnPhase =
        practiceStatus === 'opening'
            ? 'opening'
            : practiceStatus === 'analyzing'
                ? 'checking'
                : practiceStatus === 'listening'
                    ? correction?.prompt === 'unclear'
                        ? 'repeat-clearer'
                        : 'repeat'
                    : pronunciationControls.silent
                        ? 'silent'
                        : !audioRunning && (correction?.prompt === 'wait' || correction?.holdAfterModel)
                            ? 'retry'
                            : 'model';

    function beginFromDock() {
        setPanel(null);
        setWordLoop(null);
        setShowTeacherIntro(false);
        webCoachDirector.stop();
        webCoachDirector.prime();
        narration.prime();
        if (coachStyle === 'sheikh' && !finding) {
            webCoachDirector.setSubtitle(
                lang === 'ar'
                    ? 'بسم الله، ابدأ التلاوة...'
                    : lang === 'en'
                        ? 'Bismillah, begin reciting…'
                        : 'Bismillah, commence à réciter…',
            );
        }
        if (!sessionStats.hasActiveSession() && qlMode) {
            sessionStats.beginSession(qlMode, chapter.id, ayah);
        }
        pronunciationControls.begin();
    }

    function stopActiveSession() {
        if (pronunciation) {
            closePronunciation(true);
            setPhase('ready');
        } else if (running) {
            void finishReview();
        }
    }

    function handleSkipCorrection() {
        if (finding) {
            const printedPos = pronunciationPractice.matchesPrint
                ? finding.word
                : printedRecallWord(chapter.id + ':' + ayah, finding.word);
            sessionStats.markWordSkipped(chapter.id, ayah, printedPos);
        }
        void pronunciationControls.skip();
    }

    // Build live 2–3 word snippet for the emerald green bottom bar
    const activeWordIdx = livePosition ? livePosition.word : cursor;
    const recentArabicSnippet = (() => {
        if (isHifdh) {
            if (justValidated) return copy.correction.wordVerified;
            const heard = words.filter((_, i) => qlHeardWords.has(keyAt(i + 1)));
            return heard.slice(-3).join(' ');
        }
        if (activeWordIdx > 0 && words.length > 0) {
            const endIdx = Math.min(words.length, activeWordIdx);
            const startIdx = Math.max(0, endIdx - 3);
            return words.slice(startIdx, endIdx).join(' ');
        }
        if (justValidated) return copy.correction.wordVerified;
        return '';
    })();

    const activeBarMode: 'teacher' | 'track' | 'hifdh' | 'exam' =
        qlMode ?? (mode === 'reveal' ? 'hifdh' : 'track');

    const surahDisplayName = lang === 'ar' ? chapter.name : chapter.latin;
    const isPlainLayout = layout.layout === 'plain';
    const showPostureButton =
        layout.device.folded || layout.device.width >= 600 || !isPlainLayout;

    useEffect(() => {
        if (!isPlainLayout && modeMenuOpen) setModeMenuOpen(false);
    }, [isPlainLayout, modeMenuOpen]);

    // Determine which obsidian overlay sheet is currently active
    const showingSummary = !!sessionStats.summary && !panel;
    const showingCorrection = correctionActive && !!finding && !panel && !showingSummary;
    const showingTeacherIntro =
        isTeacherMode &&
        showTeacherIntro &&
        !showingCorrection &&
        !showingSummary &&
        !panel &&
        ['idle', 'preparing', 'ready', 'opening', 'error'].includes(practiceStatus);
    const showingActiveBar = recording && !showingCorrection && !showingTeacherIntro && !showingSummary;
    const showInlineModeMenu =
        !isPlainLayout && !showingActiveBar && !showingTeacherIntro && !showingCorrection && !showingSummary;
    const showIdleCapsule =
        !showingActiveBar && !showingSummary && !showingCorrection && (isPlainLayout || !showingTeacherIntro);

    const coursePrompt = prompt && (
        <div
            className="memory-recitation-prompt"
            aria-label={prompt.kind === 'duo' ? copy.menu.duoEcho : copy.menu.linking}
            data-course={prompt.kind}
            data-course-stage={prompt.stage}
            data-course-verse={prompt.target}
        >
            <b>{prompt.kind === 'duo' ? copy.menu.duoEcho : copy.menu.linking}</b>
            <span role="status">
                {prompt.stage === 'playing'
                    ? `${copy.correction.ayahBadge(formatNum(prompt.model, lang))}`
                    : prompt.stage === 'review'
                        ? `${copy.correction.ayahBadge(formatNum(prompt.target, lang))}`
                        : voice.status === 'loading'
                            ? copy.teacherIntro.openingMic
                            : copy.correction.ayahBadge(formatNum(prompt.target, lang))}
            </span>
            <div className="memory-inline-tools">
                {prompt.stage === 'waiting' && (
                    <>
                        <button type="button" onClick={() => void playPrompt(prompt.kind, prompt.model)}>
                            {copy.correction.replayWord}
                        </button>
                        <button type="button" onClick={() => recordPrompt(prompt)}>
                            {copy.teacherIntro.startNow}
                        </button>
                    </>
                )}
                {prompt.stage === 'review' && (
                    <>
                        <button
                            type="button"
                            onClick={() => {
                                setPrompt(null);
                                setPanel('review');
                            }}
                        >
                            {copy.summary.title}
                        </button>
                        <button type="button" onClick={() => void playPrompt(prompt.kind, prompt.target + 1, true)}>
                            {copy.nextPage}
                        </button>
                    </>
                )}
                {prompt.stage !== 'recording' && (
                    <button
                        type="button"
                        onClick={() => {
                            promptRequest.current++;
                            stopExcerpts();
                            setPrompt(null);
                        }}
                    >
                        {copy.teacherIntro.close}
                    </button>
                )}
            </div>
        </div>
    );

    const showingSheikhStage = coachStyle === 'sheikh' && pronunciation && (recording || showingCorrection) && !panel && !showingSummary;
    const teacherPortrait = showingSheikhStage
        ? <WebSheikhStage lang={lang} onChangeLang={setLang} showSubtitle={!showingCorrection && !isHifdh} />
        : null;

    const glassOverlay = (
        <>
            {showingTeacherIntro && (
                <TeacherIntroSheet
                    lang={lang}
                    dir={dir}
                    copy={copy}
                    surahName={surahDisplayName}
                    ayah={ayah}
                    coachStyle={coachStyle}
                    onChangeCoachStyle={updateCoachStyle}
                    onChangeLang={setLang}
                    status={practiceStatus === 'idle' || practiceStatus === 'preparing' || practiceStatus === 'ready' || practiceStatus === 'opening' || practiceStatus === 'error' ? practiceStatus : 'preparing'}
                    preparationText={pronunciationPractice.preparation}
                    errorText={pronunciationPractice.error}
                    available={pronunciationPractice.available}
                    onStart={() => {
                        webCoachDirector.prime();
                        narration.prime();
                        if (practiceStatus === 'error' || !pronunciationPractice.ready) {
                            autoStartTeacherRef.current = true;
                            void pronunciationPractice.prepare();
                        } else {
                            beginFromDock();
                        }
                    }}
                    onClose={() => closePronunciation(false)}
                />
            )}

            {showingCorrection && finding && (
                <CoachCorrectionSheet
                    key={chapter.id + ':' + ayah + ':' + printedVoicePosition}
                    wordKey={chapter.id + ':' + ayah + ':' + printedVoicePosition}
                    attempt={correction?.attempt ?? 0}
                    teacher={isPlainLayout ? null : teacherPortrait}
                    onStop={stopActiveSession}
                    onLearner={() => void pronunciationControls.replay('learner')}
                    lang={lang}
                    dir={dir}
                    copy={copy}
                    ayah={ayah}
                    words={words}
                    first={firstFindingToken}
                    last={lastFindingToken}
                    finding={finding}
                    phase={turnPhase}
                    uncertain={pronunciationPractice.correction?.prompt === 'unclear'}
                    userClipUrl={pronunciationPractice.correction?.clipUrl}
                    onCompare={() => void pronunciationControls.replay('compare')}
                    onReplay={() => void pronunciationControls.replay('reference')}
                    onRetry={beginFromDock}
                    onSkip={handleSkipCorrection}
                />
            )}

            {reviewMistake && !showingSummary && (
                <MemorySheet title={reviewMistake.wordText} onClose={() => setReviewMistake(null)}>
                    <button type="button" className="memory-primary" onClick={() => {
                        setReviewMistake(null);
                        if (!sessionStats.dismissLiveMistake(reviewMistake)) return;
                        if (finding && reviewMistake.surah === chapter.id && reviewMistake.ayah === ayah &&
                            reviewMistake.word === printedVoicePosition) void pronunciationControls.skip(true);
                    }}>Ce mot était correct</button>
                </MemorySheet>
            )}

            {showingSummary && sessionStats.summary && (
                <CoachSummarySheet
                    summary={sessionStats.summary}
                    lang={lang}
                    dir={dir}
                    copy={copy}
                    onDone={() => {
                        sessionStats.clearSummary();
                        setPhase('ready');
                    }}
                    onOpenDashboard={() => {
                        sessionStats.clearSummary();
                        openPanel('dashboard');
                    }}
                    onDismissMistake={sessionStats.dismissMistake}
                    onListenMistake={listenMistakeWord}
                    onJumpToMistake={mistake => {
                        sessionStats.clearSummary();
                        go(mistake.surah, mistake.ayah);
                    }}
                />
            )}
        </>
    );

    return (
        <div
            className="memory-reader ql-mushaf-shell"
            data-paper={edition.paper}
            data-ink={edition.ink}
            data-frame={edition.frame}
            data-band={edition.band}
            data-seal={edition.seal}
            data-curve={edition.curve}
            data-ql-active={recording || undefined}
            data-hifdh-review={isHifdh || undefined}
        >
            <audio
                ref={narration.audio}
                preload="metadata"
                onPlaying={narration.markPlaying}
                onPause={narration.markSilent}
                onWaiting={narration.markSilent}
            />

            <Pupitre activity="memorization" layoutState={layout} title={copy.menu.title} toolbar={false} documentKey={'hifdh-recall:' + chapter.id + ':' + attempt}>
                <PupitreTop>
                    {/* Minimal video-inspired top bar */}
                    <header className="memory-bar ql-topbar" dir="ltr">
                        <div className="ql-topbar-group">
                            <Link to="/" className="ql-top-icon" aria-label={copy.backHome}>
                                <ArrowLeft size={20} />
                            </Link>
                            <button
                                type="button"
                                className="ql-progress-badge"
                                onClick={() => openPanel(clock > 0 ? 'focus' : 'passage')}
                                aria-label={copy.searchPassage}
                            >
                                {clock > 0 ? (
                                    <span>
                                        {Math.floor(clock / 60)}:{String(clock % 60).padStart(2, '0')}
                                    </span>
                                ) : (
                                    <>
                                        <b>{formatNum(ayah, lang)}</b>
                                        <small>{formatNum(chapter.count, lang)}</small>
                                    </>
                                )}
                            </button>
                            <button
                                type="button"
                                className="ql-top-icon"
                                aria-label={copy.searchPassage}
                                onClick={() => openPanel('passage')}
                            >
                                <Search size={20} />
                            </button>
                        </div>

                        <div className="ql-topbar-group">
                            <button
                                type="button"
                                className="ql-top-icon ql-dashboard-btn"
                                data-has-data={historySessionsCount > 0 || undefined}
                                aria-label={copy.dashboard.buttonLabel}
                                onClick={() => openPanel('dashboard')}
                            >
                                <BarChart3 size={19} />
                            </button>
                            {showPostureButton && (
                                <button
                                    type="button"
                                    className="ql-top-icon ql-posture-btn"
                                    data-active={!isPlainLayout || undefined}
                                    aria-label={copy.menu.layout}
                                    onClick={() => openPanel('layout')}
                                >
                                    <PanelsTopLeft size={20} />
                                </button>
                            )}
                            <button
                                type="button"
                                className="ql-top-icon"
                                data-colors={profile.colors}
                                aria-label={copy.tajwidOptions}
                                onClick={() => openPanel('tajwid')}
                            >
                                <Sparkles size={20} />
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    closePronunciation(false);
                                    setHifdhInterfaceVersion('classic');
                                }}
                                aria-label="Revenir à l'ancienne version de mémorisation"
                                title="Revenir à l'ancienne version (Studio Hifdh)"
                                className="ql-top-icon ql-classic-switch"
                            >
                                <History size={19} aria-hidden="true" />
                                <span>Ancienne version</span>
                            </button>
                            <button
                                type="button"
                                className="ql-more-pill"
                                aria-label={copy.moreMenu}
                                onClick={() => openPanel('menu')}
                            >
                                <MoreHorizontal size={20} />
                            </button>
                        </div>
                    </header>

                    {isPlainLayout && teacherPortrait}

                    {/* Full-bleed interactive Mushaf */}
                    <RecallBook
                        surah={chapter.id}
                        ayah={visibleAyah}
                        busy={running || correctionActive || (pronunciationBusy && (pronunciationPractice.matchedWord || !!finding || pronunciationPractice.status !== 'listening')) || !!prompt}
                        state={wordState}
                        layout={layout}
                        onSpread={setSpread}
                        onHint={hint}
                        onReviewHold={word => {
                            if (!interrupts) return false;
                            const [surah, verse] = word.verseKey.split(':').map(Number);
                            const item = sessionStats.lastReviewableMistake(surah, verse, word.position);
                            if (!item) return false;
                            setReviewMistake(item);
                            return true;
                        }}
                        onStudy={async () => stopExcerpts()}
                        onVerse={a => {
                            if (a >= 1 && a <= chapter.count) {
                                setAyah(a);
                                setRecitationStart({ ayah: a, word: 1 });
                            }
                        }}
                        onNavigate={go}
                        onListenWords={listenWords}
                        onPlayFromWord={listenFromWord}
                        onSelectStart={selectRecitationStart}
                        activeWord={loopActiveWordKey ?? narration.activeWord}
                        practiceVerse={pronunciation ? chapter.id + ':' + visibleAyah : chapter.id + ':' + ayah}
                        practiceWord={awaitingStart ? startWord : livePosition?.word ?? printedVoicePosition}
                        autoZoom={showingSheikhStage && isPlainLayout ? 1.58 : undefined}
                    />
                </PupitreTop>

                <PupitreBottom aria-label={copy.openModes}>
                    <div className="memory-dock-anchor ql-dock-anchor">
                        {/* Obsidian Encre & Nuit overlays (Teacher Intro / Strict Correction / Session Summary) */}
                        {!isPlainLayout && !showingCorrection && teacherPortrait}
                        {glassOverlay}

                        {/* Floating 5-mode popover in plain mode (closed / flat single or double page) */}
                        {isPlainLayout && (
                            <RecitationModeMenu
                                open={modeMenuOpen}
                                dir={dir}
                                copy={copy}
                                disabledWords={!words.length}
                                quranLabAvailable={pronunciationPractice.available}
                                onSelect={selectFloatingMode}
                                onClose={() => setModeMenuOpen(false)}
                            />
                        )}

                        {/* Active listening pill OR idle capsule bar (navigation strip in desk/book) */}
                        {showingActiveBar ? (
                            <ActiveRecitationBar
                                lang={lang}
                                dir={dir}
                                copy={copy}
                                surahLabel={surahDisplayName}
                                ayah={visibleAyah}
                                recentText={recentArabicSnippet}
                                mode={activeBarMode}
                                passiveCount={sessionStats.liveMistakeCount}
                                showHint={qlMode === 'hifdh' || mode === 'reveal'}
                                hintDisabled={next < 0}
                                onHint={() => {
                                    if (next >= 0) hint(ayah, next + 1);
                                }}
                                onStop={stopActiveSession}
                            />
                        ) : showIdleCapsule ? (
                            <nav
                                className={`ql-idle-capsule${isPlainLayout ? '' : ' is-split'}`}
                                aria-label={copy.menu.title}
                                dir={dir}
                            >
                                <div className="ql-capsule-side">
                                    <button
                                        type="button"
                                        className="ql-page-nav"
                                        aria-label={copy.prevPage}
                                        disabled={firstPage <= 1}
                                        onClick={() => pageTo(firstPage - 1)}
                                    >
                                        {dir === 'rtl' ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
                                    </button>
                                    <button
                                        type="button"
                                        className="ql-capsule-meta"
                                        onClick={() => openPanel('passage')}
                                    >
                                        <strong>
                                            {formatNum(firstPage, lang)}
                                            {spread ? `–${formatNum(lastPage, lang)}` : ''}
                                        </strong>
                                        <small>{edition.hizb ? `${copy.hizbLabel} ${formatNum(hizbAt(chapter.id, visibleAyah), lang)}` : copy.pageLabel}</small>
                                    </button>
                                </div>

                                {isPlainLayout && (
                                    <button
                                        type="button"
                                        className="ql-capsule-mic"
                                        aria-label={copy.openModes}
                                        aria-expanded={modeMenuOpen}
                                        onClick={() => {
                                            if (showingTeacherIntro) {
                                                closePronunciation(false);
                                            } else {
                                                setModeMenuOpen(v => !v);
                                            }
                                        }}
                                    >
                                        <Mic size={22} strokeWidth={2.1} />
                                    </button>
                                )}

                                <div className="ql-capsule-side is-end">
                                    {audioRunning ? (
                                        <MemoryInlinePlayer
                                            preferences={preferences}
                                            status={narration.status}
                                            progress={`${narration.round}/${narration.total}`}
                                            disabled={running || pronunciationBusy || !!prompt}
                                            onPlay={playPassage}
                                            onChange={changePlayer}
                                        />
                                    ) : (
                                        <button
                                            type="button"
                                            className="ql-capsule-meta"
                                            onClick={() => openPanel('passage')}
                                        >
                                            <strong>{surahDisplayName}</strong>
                                            <small>
                                                {copy.juzLabel} {formatNum(division, lang)}
                                            </small>
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="ql-page-nav"
                                        aria-label={copy.nextPage}
                                        disabled={lastPage >= 604}
                                        onClick={() => pageTo(lastPage + 1)}
                                    >
                                        {dir === 'rtl' ? <ChevronLeft size={17} /> : <ChevronRight size={17} />}
                                    </button>
                                </div>
                            </nav>
                        ) : null}

                        {/* Inline 5-mode Encre & Nuit menu docked directly inside PupitreBottom in desk/book postures */}
                        {!isPlainLayout && (
                            <RecitationModeMenu
                                open={showInlineModeMenu}
                                inline
                                dir={dir}
                                copy={copy}
                                disabledWords={!words.length}
                                quranLabAvailable={pronunciationPractice.available}
                                onSelect={selectFloatingMode}
                                onClose={() => setModeMenuOpen(false)}
                            />
                        )}
                    </div>

                    {pronunciation && (
                        <span className="memory-coach-announcement" role="status">
                            {correctionActive && finding
                                ? coachFindingLabel(finding)
                                : pronunciationPractice.error || (justValidated ? copy.correction.wordVerified : null)}
                        </span>
                    )}

                    {!hiddenExam && (preferences.phonetics || preferences.translation) && !showingCorrection && !showingSummary && (
                        <div className="memory-captions">
                            {preferences.phonetics && (
                                <p className="memory-phonetics">
                                    {(phonetics?.surah === captionSurah && phonetics.values.get(captionIndex)) || 'Phonétique · ' + captionRef}
                                </p>
                            )}
                            {preferences.translation && (
                                <p className="memory-translation" lang={lang === 'en' ? 'en' : 'fr'}>
                                    {translations?.surah === captionSurah ? translations.values.get(captionIndex) || '' : captionRef}
                                </p>
                            )}
                        </div>
                    )}

                    {coursePrompt}
                    {pronunciation && practiceStatus === 'error' && !showingTeacherIntro && pronunciationPractice.error && (
                        <p className="memory-message" role="alert">
                            {pronunciationPractice.error}{' '}
                            <button type="button" onClick={beginFromDock}>
                                {copy.teacherIntro.retry}
                            </button>
                        </p>
                    )}
                    {(voice.error || loadError) && (
                        <p className="memory-message" role="alert">
                            {voice.error || 'Passage indisponible.'}{' '}
                            {loadError && (
                                <button type="button" onClick={() => setRetry(n => n + 1)}>
                                    {copy.teacherIntro.retry}
                                </button>
                            )}
                        </p>
                    )}

                    {audioStatus && !pronunciation && !showingSummary && (
                        <div className="memory-audio-status" aria-live="polite">
                            <span>{audioStatus}</span>
                            {audioRunning && (
                                <button type="button" onClick={stopExcerpts} aria-label={copy.stop}>
                                    <Square size={13} />
                                </button>
                            )}
                        </div>
                    )}

                    {phase === 'recite' && !pronunciation && !showingActiveBar && (
                        <div className="memory-inline-tools">
                            {!hiddenExam && (
                                <button type="button" disabled={next < 0} onClick={() => hint(ayah, next + 1)}>
                                    <Lightbulb /> {copy.hintNextWord}
                                </button>
                            )}
                            {!running && (
                                <button type="button" onClick={() => void finishReview()}>
                                    {copy.summary.title}
                                </button>
                            )}
                            {profile.recitalColors === 'request' && (
                                <button type="button" aria-pressed={showColors} onClick={() => setShowColors(!showColors)}>
                                    Tajwid
                                </button>
                            )}
                        </div>
                    )}

                    {/* Extra Pupitre / iPhone Duo desk controls */}
                    {!isPlainLayout && !showingCorrection && !showingSummary && !showingTeacherIntro && (
                        <>
                            <div className="memory-desk-actions">
                                {links('dashboard', copy.dashboard.tabProfile, <BarChart3 />)}
                                {links('settings', copy.menu.settings, <SlidersHorizontal />)}
                                {links('player', copy.menu.player, <Headphones />)}
                                {links('library', copy.menu.library, <ListMusic />)}
                                {links('appearance', copy.menu.appearance, <Palette />)}
                            </div>
                            <div className="memory-desk-passage">
                                <button type="button" aria-label={copy.prevPage} disabled={running || ayah <= 1} onClick={() => setAyah(a => Math.max(1, a - 1))}>
                                    <ChevronRight />
                                </button>
                                <div>
                                    <b>
                                        {surahDisplayName} · {formatNum(chapter.id, lang)}:{formatNum(ayah, lang)}
                                    </b>
                                    {phase === 'ready' && !(prompt?.kind === 'link' && prompt.stage === 'waiting') && (
                                        <span lang="ar" dir="rtl">
                                            {words.join(' ')}
                                        </span>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    aria-label={copy.nextPage}
                                    disabled={running || ayah >= chapter.count}
                                    onClick={() => setAyah(a => Math.min(chapter.count, a + 1))}
                                >
                                    <ChevronLeft />
                                </button>
                            </div>
                        </>
                    )}
                </PupitreBottom>
            </Pupitre>

            {panel && !repair && (
                <MemorySheet key={panel} title={titles[panel]} onClose={() => setPanel(null)} onBack={panel === 'tajwid-rules' ? () => setPanel('tajwid') : undefined}>
                    {panel === 'dashboard' && (
                        <RecitationDashboardSheet
                            lang={lang}
                            dir={dir}
                            copy={copy}
                            onListenWord={(s, a, w) => {
                                const url = quranWordAudioUrl(`${s}:${a}`, w);
                                if (!url) return;
                                void listen(() => [{ url, from: 0, label: copy.summary.listenWord, verseKey: `${s}:${a}` }]);
                            }}
                            onJumpToPassage={(s, a, w) => {
                                setPanel(null);
                                select(s, a, chapters[s - 1].count, 'memory', w);
                            }}
                        />
                    )}
                    {panel === 'menu' && (
                        <div className="ql-menu-panel" dir={dir}>
                            {/* FR / EN / AR Language switcher (without Wolof) */}
                            <div className="ql-lang-row">
                                <span className="ql-lang-title">
                                    <Languages size={16} aria-hidden="true" />
                                    {copy.languageLabel}
                                </span>
                                <div className="ql-lang-pills" role="group" aria-label={copy.languageLabel}>
                                    {(
                                        [
                                            ['fr', 'FR'],
                                            ['en', 'EN'],
                                            ['ar', 'عربي'],
                                        ] as const
                                    ).map(([code, label]) => (
                                        <button
                                            key={code}
                                            type="button"
                                            aria-pressed={lang === code}
                                            onClick={() => setLang(code as MemoryLang)}
                                        >
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="memory-menu-grid">
                                {links('player', copy.menu.player, <Headphones />)}
                                {links('appearance', copy.menu.appearance, <Palette />)}
                                {links('tajwid', copy.menu.tajwid, <Sparkles />)}
                                {links('settings', copy.menu.settings, <SlidersHorizontal />)}
                                {links('layout', copy.menu.layout, <PanelsTopLeft />)}
                                {links('library', copy.menu.library, <ListMusic />)}
                                {links('saved', copy.menu.saved, <Bookmark />)}
                                {links('focus', copy.menu.focus, <Timer />)}
                                {links('revisions', copy.menu.revisions, <RotateCcw />)}
                                {links('text', copy.menu.text, <BookOpen />)}
                            </div>

                            <details className="ql-extra-drills">
                                <summary>{copy.menu.extraDrills}</summary>
                                <div className="memory-menu-grid" style={{ marginTop: 8 }}>
                                    <button type="button" disabled={!words.length} onClick={() => launchExtraDrill('duo')}>
                                        {copy.menu.duoEcho}
                                    </button>
                                    <button type="button" disabled={!words.length || to === from} onClick={() => launchExtraDrill('link')}>
                                        {copy.menu.linking}
                                    </button>
                                    <button type="button" disabled={!words.length} onClick={() => launchExtraDrill('oral')}>
                                        {copy.menu.oralExam}
                                    </button>
                                    <button type="button" disabled={!words.length} onClick={() => launchExtraDrill('manual')}>
                                        {copy.menu.manualPractice}
                                    </button>
                                </div>
                            </details>
                        </div>
                    )}

                    {panel === 'passage' && <MemoryPassage page={page} surah={chapter.id} ayah={ayah} end={to} onGo={go} />}
                    {panel === 'appearance' && <MemoryAppearance openTajwid={() => setPanel('tajwid')} />}
                    {panel === 'tajwid' && <MemoryTajwid openRules={() => setPanel('tajwid-rules')} />}
                    {panel === 'tajwid-rules' && <MemoryTajwidRules />}
                    {panel === 'layout' && <PupitrePreferences state={layout} />}
                    {panel === 'coach' && pronunciation && (
                        <PronunciationPractice
                            surah={chapter.id}
                            ayah={ayah}
                            words={words}
                            startWord={startWord}
                            practice={pronunciationPractice}
                            finding={finding}
                            index={findingIndex}
                            options={timingControls}
                            controls={pronunciationControls}
                            stopModel={stopExcerpts}
                            playingModel={narration.status === 'playing'}
                            loadingModel={narration.status === 'loading'}
                            onLeave={() => closePronunciation(false)}
                            onWord={setFindingIndex}
                            onPickWord={() => setPanel(null)}
                            onBegin={beginFromDock}
                            onNext={
                                ayah < chapter.count
                                    ? () => {
                                          setPanel(null);
                                          setEvidence(emptyEvidence());
                                          setAyah(ayah + 1);
                                      }
                                    : undefined
                            }
                        />
                    )}
                    {panel === 'settings' && (
                        <>
                            <label>
                                Niveau de correction
                                <select value={level} onChange={e => changeEdition({ level: e.target.value as typeof level })}>
                                    {Object.entries(levels).map(([key, label]) => (
                                        <option value={key} key={key}>
                                            {label}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            {timingControls}
                            <StudyControls mode="memorisation" showRules={false} />
                            <label>
                                <input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)} /> Révéler les mots reconnus
                            </label>
                            <label>
                                <input type="checkbox" checked={retain} onChange={e => setRetain(e.target.checked)} /> Garder ma voix pour comparer au bilan
                            </label>
                        </>
                    )}
                    {panel === 'focus' && (
                        <>
                            {clock > 0 ? (
                                <>
                                    <p>Temps restant · {Math.ceil(clock / 60)} min</p>
                                    <button type="button" onClick={() => setFocusEnd(0)}>
                                        {copy.stop}
                                    </button>
                                </>
                            ) : (
                                <>
                                    <p>Choisissez la durée de votre séance.</p>
                                    {[5, 10, 15, 25].map(n => (
                                        <button
                                            key={n}
                                            type="button"
                                            onClick={() => {
                                                const time = Date.now();
                                                tick(time);
                                                setFocusEnd(time + n * 60000);
                                                setPanel(null);
                                            }}
                                        >
                                            {n} min
                                        </button>
                                    ))}
                                </>
                            )}
                        </>
                    )}
                    {panel === 'saved' && (
                        <>
                            {marks.length + Object.values(verseNotes).length === 0 && <p>Aucun signet ni note. Appuyez longuement sur un verset pour en garder une trace.</p>}
                            {marks.map(m => (
                                <button key={m.id || m.savedAt} type="button" onClick={() => go(m.surah, m.ayah)}>
                                    <Bookmark />
                                    {m.label || 'Signet'} · {m.surah}:{m.ayah}
                                </button>
                            ))}
                            {Object.values(verseNotes).map(n => (
                                <button key={n.surah + ':' + n.ayah} type="button" onClick={() => go(n.surah, n.ayah)}>
                                    <StickyNote />
                                    {n.surah}:{n.ayah} · {n.text}
                                </button>
                            ))}
                        </>
                    )}
                    {panel === 'player' && (
                        <>
                            <MemoryPlayerSettings
                                preferences={preferences}
                                reciter={edition.reciter}
                                range={chapter.id + ':' + from + '–' + to}
                                status={narration.status}
                                onChange={changePlayer}
                                onReciter={reciter => {
                                    stopExcerpts();
                                    changeEdition({ reciter });
                                }}
                                onPlay={playPassage}
                                onStop={stopExcerpts}
                                onVerse={listenVerse}
                                onPassage={() => openPanel('passage')}
                            />
                            {bridge && from < to && words.length > 0 && (
                                <button type="button" onClick={() => liaison(from)}>
                                    Travailler la liaison
                                </button>
                            )}
                            {audioStatus && <p role="status">{audioStatus}</p>}
                        </>
                    )}
                    {panel === 'revisions' && (
                        <>
                            {dueCards.length ? (
                                dueCards.map(card => (
                                    <button key={card.id} type="button" onClick={() => go(card.surah, card.ayah, card.ayah)}>
                                        {chapters[card.surah - 1]?.latin} · {copy.correction.ayahBadge(formatNum(card.ayah, lang))}
                                    </button>
                                ))
                            ) : (
                                <p>Aucun verset à réviser aujourd’hui.</p>
                            )}
                        </>
                    )}
                    {panel === 'library' && (
                        <RecitationLibrary
                            surah={chapter.id}
                            from={ayah}
                            to={to}
                            onBeforeRecord={() => {
                                stopExcerpts();
                                voice.cancel();
                            }}
                        />
                    )}
                    {panel === 'text' && (
                        <>
                            <p className="memory-simple" lang="ar" dir="rtl">
                                {words.map((w, i) => {
                                    const hidden =
                                        (mode === 'memory' || mode === 'reveal') &&
                                        phase === 'recite' &&
                                        !hints.has(keyAt(i + 1)) &&
                                        !(follow && (evidence.heard.has(keyAt(i + 1)) || qlHeardWords.has(keyAt(i + 1))));
                                    return (
                                        <button key={i} type="button" onClick={() => hint(ayah, i + 1)} aria-label={hidden ? 'Dévoiler ' + (i + 1) : w}>
                                            {hidden ? '•••' : w}
                                        </button>
                                    );
                                })}
                            </p>
                            {preferences.phonetics && (
                                <p>{phonetics?.values.get(chapter.offset + ayah) || (phonetics ? 'Phonétique indisponible.' : 'Chargement…')}</p>
                            )}
                            {preferences.translation && (
                                <p>{translations?.values.get(chapter.offset + ayah) || (translations ? 'Traduction indisponible.' : 'Chargement…')}</p>
                            )}
                            <button type="button" disabled={running || ayah <= 1} onClick={() => setAyah(a => Math.max(1, a - 1))}>
                                {copy.prevPage}
                            </button>
                            <button type="button" disabled={running || ayah >= chapter.count} onClick={() => setAyah(a => Math.min(chapter.count, a + 1))}>
                                {copy.nextPage}
                            </button>
                        </>
                    )}
                    {panel === 'review' && phase === 'review' && (
                        <section className="recall-console">
                            <h2>{copy.summary.title}</h2>
                            {voice.take.current && (
                                <>
                                    <button type="button" disabled={savedTake === 'saving' || savedTake === 'saved'} onClick={() => void saveTake()}>
                                        {savedTake === 'saved' ? 'Prise conservée' : copy.modes.record}
                                    </button>
                                    {savedTake === 'error' && <p role="alert">Sauvegarde impossible sur cet appareil.</p>}
                                </>
                            )}
                            <p>
                                {hints.size} indices · {issues.length} signalements
                            </p>
                            {!affected.length && (
                                <p>{evidence.heard.size ? copy.summary.subtitleZeroErrors : 'Séance terminée.'}</p>
                            )}
                            {affected.map(a => (
                                <div key={a} className="recall-review">
                                    <strong>
                                        {surahDisplayName} · {a}
                                    </strong>
                                    {unconfirmed.has(a) && <p>Fin du verset à vérifier.</p>}
                                    {[...notes]
                                        .filter(([key]) => Number(key.split(':')[0]) === a)
                                        .map(([key, labels]) => {
                                            const marker = [
                                                ...issues.filter(([, issue]) => issue.key === key).map(([id]) => id),
                                                'hint:' + key,
                                            ].find(id => voice.take.current?.has(id));
                                            return (
                                                <div key={key}>
                                                    <p>
                                                        <b dir="rtl" lang="ar">
                                                            {verses[a - 1][Number(key.split(':')[1]) - 1]}
                                                        </b>{' '}
                                                        {Array.from(labels).join(' · ')}
                                                    </p>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            stopExcerpts();
                                                            setRepair(key);
                                                        }}
                                                    >
                                                        {copy.correction.retryButton}
                                                    </button>
                                                    {marker && (
                                                        <button type="button" onClick={() => void compare(key, marker)}>
                                                            {copy.summary.listenWord}
                                                        </button>
                                                    )}
                                                    {!scheduled && issues.some(([, issue]) => issue.key === key) && (
                                                        <button
                                                            type="button"
                                                            disabled={confirmed.has(key)}
                                                            onClick={() => setConfirmed(prev => new Set([...prev, key]))}
                                                        >
                                                            {confirmed.has(key) ? '✓' : 'Confirmer'}
                                                        </button>
                                                    )}
                                                    {!scheduled && issues.some(([, issue]) => issue.key === key) && (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setDismissed(
                                                                    prev =>
                                                                        new Set([
                                                                            ...prev,
                                                                            ...issues.filter(([, issue]) => issue.key === key).map(([id]) => id),
                                                                        ]),
                                                                )
                                                            }
                                                        >
                                                            Écarter
                                                        </button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (a === from && a === to) reset(a);
                                            else select(chapter.id, a, a, mode);
                                        }}
                                    >
                                        <RotateCcw size={15} /> {copy.summary.practiceAgain}
                                    </button>
                                </div>
                            ))}
                            {!!affected.length && (
                                <button type="button" className="recall-action" disabled={scheduled} onClick={schedule}>
                                    {scheduled ? 'Ajouté aux révisions' : 'Ajouter à mes révisions'}
                                </button>
                            )}
                            {!partialFirstVerse && !affected.includes(ayah) && (
                                <button type="button" disabled={rated.has(ayah)} onClick={confirmRecall}>
                                    {rated.has(ayah) ? 'Rappel enregistré' : 'Valider ce verset'}
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => {
                                    reset(from);
                                    setPanel(null);
                                }}
                            >
                                Recommencer
                            </button>
                        </section>
                    )}
                </MemorySheet>
            )}

            {repair && (
                <MemorySheet
                    title={copy.correction.titleWord}
                    onClose={() => {
                        stopExcerpts();
                        setRepair(null);
                        setPanel('review');
                    }}
                >
                    <RecallRepair
                        key={repair}
                        surah={chapter.id}
                        ayah={Number(repair.split(':')[0])}
                        position={Number(repair.split(':')[1])}
                        verses={verses}
                        observation={issues.find(([, issue]) => issue.key === repair)?.[1].label ?? (fallbackReview ? 'Mot mal entendu' : undefined)}
                        beforeStart={stopExcerpts}
                        onClose={() => {
                            stopExcerpts();
                            setRepair(null);
                            setPanel('review');
                        }}
                        onModel={() => {
                            const [a, w] = repair.split(':').map(Number);
                            void listen(async () => [
                                await excerpt(chapter.id, a, verses[a - 1].length, w, w, mushafReciter(edition.reciter).quranComId),
                            ]);
                        }}
                        onMyVoice={repairMarker ? () => void compare(repair, repairMarker, true) : undefined}
                    />
                    <button
                        type="button"
                        className="memory-cta"
                        disabled={running}
                        onClick={() => {
                            const [a, token] = repair.split(':').map(Number);
                            stopExcerpts();
                            setRepair(null);
                            setPanel(null);
                            setAyah(a);
                            if (fallbackReview) {
                                pendingRepair.current = repair;
                                beginVoice(a, to, token);
                                return;
                            }
                            setPhase('recite');
                            void voice.start(chapter.id, a, to, retain, level);
                        }}
                    >
                        {fallbackReview ? copy.summary.practiceAgain : copy.teacherIntro.startNow}
                    </button>
                </MemorySheet>
            )}
            {wordLoop && !recording && (
                <WordLoopDock
                    selection={wordLoop}
                    defaultReciterId={edition.reciter}
                    onActiveWordKey={setLoopActiveWordKey}
                    onClose={() => {
                        setLoopActiveWordKey(null);
                        setWordLoop(null);
                    }}
                />
            )}
        </div>
    );
}
