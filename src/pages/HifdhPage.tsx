import {useRepeatTurn} from '../components/Hifdh/useRepeatTurn';
import {usePupitreLayout} from '../components/Pupitre/usePupitreLayout';
import {VerseStudio} from '../components/Hifdh/VerseStudio';
import {profileStorage} from '../lib/profileStorage';
import {usePageState} from '../hooks/usePageState';
import {Pupitre,PupitreTop,PupitreBottom,PupitreOnly} from '../components/Pupitre/Pupitre';
import { useHifdhWordStudy } from '../components/Hifdh/useHifdhWordStudy';
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useLocation, useNavigationType, Link } from 'react-router-dom';
import { parsePassage, passageUrl } from '../lib/learning';
import {
    Mic,
    Play,
    Pause,
    Repeat,
    Minus,
    Plus,
    RotateCcw,
    Square,
    Languages,
    AlignJustify,
    BookOpen,
    MousePointerClick,
    MoreVertical,
    Bookmark,
    Copy,
    Maximize,
    Settings2
} from 'lucide-react';
import { useQuranStore } from '../stores/quranStore';
import { useSettingsStore, PLAYBACK_SPEEDS } from '../stores/settingsStore';
import {readHifdhSession,saveHifdhSession,difficultPassages,type HifdhStep,type ReviewPassage} from '../lib/hifdhSession';
import { fetchSurah, fetchSurahTransliteration, fetchSurahTranslation, getAudioUrl } from '../lib/quranApi';
import { fetchWordTimings, getCurrentWordIndex } from '../lib/wordTimings';
import { SRSControls } from '../components/SRS/SRSControls';
import { useSRSStore } from '../stores/srsStore';
import { useListeningEvidenceStore } from '../stores/listeningEvidenceStore';
import { useCoach } from '../hooks/useCoach';
import { recitationWords } from '../lib/recitationMatching';
import { readCoachReviews, COACH_REVIEW_EVENT } from '../lib/coachSession';
import { CoachOverlay } from '../components/Coach/CoachOverlay';
import { useTranslation } from 'react-i18next';
import type { VerseWords } from '../lib/wordTimings';
import type { Ayah } from '../types';
import './HifdhPage.css';
import { HifdhJourney, type HifdhView } from '../components/Hifdh/HifdhJourney';
import { setHifdhInterfaceVersion } from '../lib/hifdhVersionPreference';

// Hifdh always uses Mishari Al-Afasy — only reciter with reliable word-by-word timings
const HIFDH_RECITER = 'ar.alafasy';
const HIFDH_RECITER_QURAN_COM_ID = 7;

export function HifdhPage() {
    const { t } = useTranslation();
    const [journeyActive,setJourneyActive] = useState(false);
    const location = useLocation();
    const navigationType=useNavigationType();
    const restoringSelection=useRef((()=>{try{return !!sessionStorage.getItem(`qc-page:${location.pathname}:selectedSurah:${location.search}`);}catch{return false;}})());
    const resumeMode = new URLSearchParams(location.search).get('resume');
    const [view, setView] = usePageState<HifdhView>('view:'+location.search,(location.search && resumeMode !== 'journey') || location.state ? 'training' : 'session');
    const incoming = parsePassage(new URLSearchParams(location.search));
    const { surahs } = useQuranStore();
    const { playbackSpeed, setPlaybackSpeed } = useSettingsStore();
    const [savedSession,setSavedSession] = useState(()=>readHifdhSession(profileStorage));
    const [step,setStep] = usePageState<HifdhStep>('step:'+location.search,'listen');
    const wordStudyHost=useRef<HTMLDivElement>(null);
    const [revealedHints,setRevealedHints]=useState<Set<string>>(()=>new Set());
    const posture = usePupitreLayout(!journeyActive&&view==='training','memorization');
    const [foldExercise,setFoldExercise] = useState(false);
    const practiceFold = foldExercise && (posture.layout==='desk' || posture.device.nativeFold?.layout==='desk');
    const [settingsOpen,setSettingsOpen] = useState(false);
    const [libraryOpen,setLibraryOpen] = useState(false);
    const [queue,setQueue] = useState<ReviewPassage[]>([]);
    const [queueIndex,setQueueIndex] = useState(0);
    const queueStep = useRef<HifdhStep>('review');
    const resumeAyah = useRef<number|null>(null);
    const sessionTouched = useRef(false);
    const handledResume = useRef('');
    const [audioError,setAudioError] = useState('');
    const playIntent = useRef(false);
    const exampleOnce = useRef(false);
    const playbackRequest = useRef(0);
    const completedPlayback = useRef(-1);
    const passageGeneration = useRef(0);
    const [sessionSaved,setSessionSaved] = useState(true);
    const { getDueCards, cards, addCard } = useSRSStore();
    const [reviewLog, setReviewLog] = useState(() => {
        try { return readCoachReviews(profileStorage); } catch { return []; }
    });
    const [loadError, setLoadError] = useState<string | null>(null);
    const [reloadPassage, setReloadPassage] = useState(0);
    useEffect(() => {
        const refresh = () => {
            try { setReviewLog(readCoachReviews(profileStorage)); } catch { /* Keep the current history. */ }
        };
        window.addEventListener(COACH_REVIEW_EVENT, refresh);
        window.addEventListener("storage", refresh);
        return () => {
            window.removeEventListener(COACH_REVIEW_EVENT, refresh);
            window.removeEventListener("storage", refresh);
        };
    }, []);

    // Selection state
    const [selectedSurah, setSelectedSurah] = usePageState('selectedSurah:'+location.search,incoming.surah);
    const [startAyah, setStartAyah] = usePageState('startAyah:'+location.search,incoming.ayah);
    const [endAyah, setEndAyah] = usePageState('endAyah:'+location.search,location.search ? incoming.ayah : 5);
    const [maxAyahs, setMaxAyahs] = useState(5);
    const [ayahs, setAyahs] = useState<Ayah[]>([]);
    const [currentAyahIndex, setCurrentAyahIndex] = usePageState('ayah:'+location.search,0);
    const initialAyahIndex=useRef(currentAyahIndex);

    // Partial selection (Word loop)
    const [selectionStart, setSelectionStart] = useState<{ ayahIndex: number; wordIndex: number } | null>(null);
    const [selectionEnd, setSelectionEnd] = useState<{ ayahIndex: number; wordIndex: number } | null>(null);

    // Timing cache for all ayahs in the current range
    const [allTimings, setAllTimings] = useState<Map<number, VerseWords>>(new Map());

    // Context Menu State
    const [activeMenu, setActiveMenu] = useState<number | null>(null);

    // Phonetics and Translations state
    const [showPhonetics, setShowPhonetics] = useState(false);
    const [transliterations, setTransliterations] = useState<Map<number, string>>(new Map());
    const [translations, setTranslations] = useState<Map<number, string>>(new Map());

    // Single verse display mode (profileStorage persisted)
    const [singleVerseMode, setSingleVerseMode] = useState(() => {
        try { return profileStorage.getItem('hifdh-single-verse') === 'true'; } catch { return false; }
    });

    // Word selection mode
    const [isWordSelectionMode, setIsWordSelectionMode] = useState(false);

    // Player state
    const audioRef = useRef<HTMLAudioElement>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [isLooping, setIsLooping] = useState(false);
    const [currentRepeat, setCurrentRepeat] = useState(1);
    const [maxRepeats, setMaxRepeats] = useState(1);
    const [alternate, setAlternate] = useState(false);
    const [progressive, setProgressive] = useState(false);
    const turn = useRepeatTurn();
    const {clear: clearTurn, complete: finishTurn} = turn;
    const rate = progressive && step === 'listen' ? [0.5, 0.75, 1][Math.min(2, currentRepeat - 1)] : playbackSpeed;
    const cadence = 'Écoute ' + currentRepeat + ' sur ' + maxRepeats + ' · ' + rate.toLocaleString('fr-FR') + '×';
    useEffect(() => { clearTurn(); }, [clearTurn, selectedSurah, startAyah, endAyah, view, step, selectionStart, selectionEnd, reloadPassage]);

    // Seeking state for cross-audio transitions
    const [seekOnLoad, setSeekOnLoad] = useState<number | null>(null);
    const [pokeEndTime, setPokeEndTime] = useState<number | null>(null);


    // Word timings
    const [wordTimings, setWordTimings] = useState<VerseWords | null>(null);
    const [activeWordIndex, setActiveWordIndex] = useState(-1);

    // Coach mode
    const coach = useCoach({
        ayahs,
        scoreKey: `${selectedSurah}:${startAyah}-${endAyah}`,
        playingIndex: currentAyahIndex,
        continuous: true,
    });

    const coachRef = useRef(coach);
    useEffect(() => {
        coachRef.current = coach;
    }, [coach]);

    const currentAyahIndexRef = useRef(currentAyahIndex);
    useEffect(() => {
        currentAyahIndexRef.current = currentAyahIndex;
    }, [currentAyahIndex]);

    // Auto-advance state
    const [autoAdvanceCountdown, setAutoAdvanceCountdown] = useState(false);
    const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const handleCoachReciterFinished = useCallback((currentCoach: typeof coach) => {
        playIntent.current=false;++playbackRequest.current;
        const audio = audioRef.current;
        if (audio) {
            audio.pause();
        }
        setIsPlaying(false);
        setPokeEndTime(null);

        const currentIndex = currentAyahIndexRef.current;

        if (currentCoach.coachMode === 'link') {
            // L'Enchaînement: Reciter played N -> Student plays N+1
            if (currentIndex < ayahs.length - 1) {
                setCurrentAyahIndex(currentIndex + 1);
                currentCoach.setDuoPhase('student');
                void currentCoach.startCoachListening(currentIndex + 1);
            } else {
                currentCoach.setDuoPhase(null);
            }
        } else {
            // Duo Echo: Reciter played N -> Student repeats N
            currentCoach.setDuoPhase('student');
            void currentCoach.startCoachListening(currentIndex);
        }
    }, [ayahs.length]);

    // Handle incoming verse from navigation state (Deep link)
    useEffect(() => {
        if ((navigationType==='POP'&&restoringSelection.current)||new URLSearchParams(location.search).has('resume')) return;
        const state = location.search ? parsePassage(new URLSearchParams(location.search)) : location.state as { surah?: number; ayah?: number };
        if (state?.surah && state?.ayah) {
            setView('training');
            setSelectedSurah(state.surah);
            setStartAyah(state.ayah);
            const requestedEnd = Number(new URLSearchParams(location.search).get('end'));
            const count = useQuranStore.getState().surahs.find(s => s.number === state.surah)?.numberOfAyahs || 286;
            setEndAyah(Number.isInteger(requestedEnd) && requestedEnd >= state.ayah && requestedEnd <= count ? requestedEnd : state.ayah);

        }
    }, [location.state, location.search]);

    const currentAyah = ayahs[currentAyahIndex];

    const dueCards = getDueCards();
    const allCards = Object.values(cards);

    const openPassage = (passage:ReviewPassage, nextStep:HifdhStep='listen') => {
        playIntent.current=false;++playbackRequest.current;audioRef.current?.pause();setIsPlaying(false);
        coach.selectCoachMode(null);setStep(nextStep);sessionTouched.current=true;
        setSelectedSurah(passage.surah);setStartAyah(passage.start);setEndAyah(passage.end);
        setCurrentAyahIndex(0);setLibraryOpen(false);setSettingsOpen(false);setReloadPassage(n=>n+1);
    };
    const startQueue = (passages:ReviewPassage[], nextStep:HifdhStep='review') => {
        if(!passages.length)return;
        queueStep.current=nextStep;
        setQueue(passages);setQueueIndex(0);openPassage(passages[0],nextStep);
    };
    const loadFromSRS = (surah:number,ayah:number) => startQueue([{surah,start:ayah,end:ayah}]);
    const advanceReview = () => {
        if(queueIndex+1<queue.length){const index=queueIndex+1;setQueueIndex(index);openPassage(queue[index],queueStep.current);}
        else if(queue.length){stopPlayback();void coach.stopCoachListening();coach.setDuoPhase('waiting');setQueue([]);setStep('review');}
        else if(currentAyahIndex<ayahs.length-1)setCurrentAyahIndex(i=>i+1);
    };
    const hardPassages = useMemo(()=>difficultPassages(reviewLog),[reviewLog]);
    const resumeSession = () => {
        if(!savedSession)return;
        resumeAyah.current=savedSession.ayah;
        setAlternate(savedSession.alternate === true);setProgressive(savedSession.progressive === true);
        setPlaybackSpeed(savedSession.speed);setMaxRepeats(savedSession.progressive ? 3 : savedSession.repeats);setShowPhonetics(savedSession.phonetics);setSingleVerseMode(savedSession.focus);
        setQueue([]);openPassage({surah:savedSession.surah,start:savedSession.start,end:savedSession.end},savedSession.step);
    };
    useEffect(() => {
        if (resumeMode !== 'session' || handledResume.current === location.key || !savedSession) return;
        handledResume.current = location.key;
        setView('training');
        resumeSession();
    // The location key ensures a single resume for each navigation, including a same-page menu action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [location.key, resumeMode, savedSession]);
    useEffect(() => {
        if (resumeMode !== 'reviews' || handledResume.current === location.key) return;
        handledResume.current = location.key;
        const due = useSRSStore.getState().getDueCards();
        setView(due.length ? 'training' : 'progress');
        if (due.length) startQueue(due.map(card => ({surah:card.surah,start:card.ayah,end:card.ayah})));
    // Opening a widget starts the review queue once; it never starts audio or the microphone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [location.key, resumeMode]);
    useEffect(()=>{
        if(!sessionTouched.current || !currentAyah || currentAyah.surah!==selectedSurah || currentAyah.numberInSurah<startAyah || currentAyah.numberInSurah>endAyah)return;
        try{const session={surah:selectedSurah,start:startAyah,end:endAyah,ayah:currentAyah.numberInSurah,speed:playbackSpeed,repeats:maxRepeats,alternate,progressive,phonetics:showPhonetics,focus:singleVerseMode,step,updatedAt:Date.now()};saveHifdhSession(profileStorage,session);setSavedSession(session);setSessionSaved(true);}
        catch{setSessionSaved(false);}
    },[selectedSurah,startAyah,endAyah,currentAyah,playbackSpeed,maxRepeats,alternate,progressive,showPhonetics,singleVerseMode,step,isPlaying]);

    // Update max ayahs when surah changes
    useEffect(() => {
        const surah = surahs.find(s => s.number === selectedSurah);
        if (surah) {
            setMaxAyahs(surah.numberOfAyahs);
        }
    }, [selectedSurah, surahs]);

    useEffect(() => {
        const fetchStart = startAyah;
        const fetchEnd = endAyah;
        let cancelled = false;
        setLoadError(null);
        coachRef.current.selectCoachMode(null);
        audioRef.current?.pause();
        setIsPlaying(false);
        setAyahs([]);
        setWordTimings(null);
        setAllTimings(new Map());
        playIntent.current=false;++playbackRequest.current;++passageGeneration.current;
        setAudioError('');setCurrentTime(0);setDuration(0);setSeekOnLoad(null);setPokeEndTime(null);
        fetchSurah(selectedSurah).then(surahData => {
            if (cancelled) return;
            const filtered = surahData.ayahs.filter(
                a => a.numberInSurah >= fetchStart && a.numberInSurah <= fetchEnd
            );
            if(!filtered.length){setLoadError('Ce passage ne contient aucun verset. Modifiez la sélection.');return;}
            setAyahs(filtered);
            setMaxAyahs(surahData.surah.numberOfAyahs);
            const resumed=filtered.findIndex(a=>a.numberInSurah===resumeAyah.current);
            setCurrentAyahIndex(resumed>=0?resumed:Math.min(initialAyahIndex.current,filtered.length-1));initialAyahIndex.current=0;resumeAyah.current=null;
            setCurrentRepeat(1);
            setSelectionStart(null);
            setSelectionEnd(null);
        }).catch(() => {
            if (!cancelled) setLoadError('Impossible de charger ce passage. Vérifiez votre connexion puis réessayez.');
        });
        return () => { cancelled = true; };
    }, [selectedSurah, startAyah, endAyah, reloadPassage]);

    useEffect(()=>{
        let cancelled=false;setTranslations(new Map());
        fetchSurahTranslation(selectedSurah).then(data=>{if(!cancelled)setTranslations(data);}).catch(()=>{});
        return ()=>{cancelled=true;};
    },[selectedSurah]);
    useEffect(()=>{
        if(!showPhonetics)return;
        let cancelled=false;setTransliterations(new Map());
        fetchSurahTransliteration(selectedSurah).then(data=>{if(!cancelled)setTransliterations(data);}).catch(()=>{});
        return ()=>{cancelled=true;};
    },[selectedSurah,showPhonetics]);

    const safePlay = useCallback(async()=>{
        const audio=audioRef.current;if(!audio)return;
        const request=++playbackRequest.current;playIntent.current=true;setAudioError('');
        try{await audio.play();if(request!==playbackRequest.current)return;setIsPlaying(true);}
        catch{if(request!==playbackRequest.current)return;playIntent.current=false;setIsPlaying(false);setAudioError('Lecture audio indisponible. Réessayez avec le bouton Écouter.');}
    },[]);
    const stopPlayback = useCallback(()=>{
        exampleOnce.current = false; clearTurn();
        playIntent.current=false;++playbackRequest.current;audioRef.current?.pause();setIsPlaying(false);
    },[clearTurn]);
    useEffect(()=>{const audio=audioRef.current;return ()=>{playIntent.current=false;++playbackRequest.current;audio?.pause();};},[]);

    const wordStudy = useHifdhWordStudy(`${selectedSurah}:${startAyah}:${endAyah}:${view}:${step}:${journeyActive}:${isWordSelectionMode}`, () => {
        stopPlayback(); setPokeEndTime(null); void coach.stopCoachListening();
    }, wordStudyHost);

    const effectiveRate = useRef(rate);
    useEffect(() => { effectiveRate.current = rate; if (audioRef.current) audioRef.current.playbackRate = rate; }, [rate]);

    // Load audio and fetch current timings
    useEffect(() => {
        if (ayahs.length > 0 && audioRef.current) {
            const ayah = ayahs[currentAyahIndex];
            if (!ayah) return;

            const audioUrl = getAudioUrl(HIFDH_RECITER, ayah.number);
            const audio = audioRef.current;

            const handleMetadata = () => {
                if (seekOnLoad !== null) {
                    audio.currentTime = seekOnLoad;
                    setSeekOnLoad(null);
                }
                // Only auto-play if we were already playing or if it's a specific seekOnLoad
                if (playIntent.current) void safePlay();
            };

            // Only update src if it's actually different (ignoring domain/relative mapping)
            // audio.src returns absolute URL, so we compare directly
            const currentSrc = audio.src;
            if (!currentSrc || currentSrc !== new URL(audioUrl, document.baseURI).href) {
                ++playbackRequest.current;
                audio.addEventListener('loadedmetadata', handleMetadata, { once: true });
                audio.src = audioUrl;
                audio.load();
                setCurrentTime(0);setDuration(0);
            } else if (seekOnLoad !== null) {
                // If src is same but we have a seek request
                if (audio.readyState >= 1) { // metadata loaded
                    handleMetadata();
                } else {
                    audio.addEventListener('loadedmetadata', handleMetadata, { once: true });
                }
            }

            audio.playbackRate = effectiveRate.current;
            setActiveWordIndex(-1);

            let cancelled = false;
            setWordTimings(null);
            fetchWordTimings(selectedSurah, ayah.numberInSurah, HIFDH_RECITER_QURAN_COM_ID).then(timings => {
                if (!cancelled) setWordTimings(timings);
            }).catch(() => { /* Plain text remains available without timings. */ });

            return () => {
                cancelled = true;
                audio.removeEventListener('loadedmetadata', handleMetadata);
            };
        }
    }, [ayahs, currentAyahIndex, selectedSurah, seekOnLoad, safePlay]);

    // Pre-fetch all timings in the selected range for cross-verse loops
    useEffect(() => {
        let cancelled = false;
        if (ayahs.length > 0) {
            const fetchAll = async () => {
                const newMap = new Map<number, VerseWords>();
                const results = await Promise.all(ayahs.map(async (ayah, idx) => {
                    const timings = await fetchWordTimings(selectedSurah, ayah.numberInSurah, HIFDH_RECITER_QURAN_COM_ID).catch(() => null);
                    return { idx, timings };
                }));

                results.forEach(({ idx, timings }) => {
                    if (timings) newMap.set(idx, timings);
                });

                if (!cancelled) setAllTimings(newMap);
            };
            void fetchAll();
        }
        return () => { cancelled = true; };
    }, [ayahs, selectedSurah]);

    // Handle Word Selection for Loop or Coach Initiation
    const handleWordClick = (aIdx: number, wIdx: number) => {
        clearTurn();
        setPokeEndTime(null);

        // Coach Initiation Logic
        if (coach.isCoachMode) {
            if (coach.duoPhase === 'waiting') {
                // Start the session explicitly from the clicked verse
                setCurrentAyahIndex(aIdx);

                if (coach.coachMode === 'solo' || coach.coachMode === 'magic_reveal') {
                    coach.setDuoPhase('student');
                    stopPlayback();
                    void coach.startCoachListening(aIdx);
                } else {
                    coach.setDuoPhase('reciter');
                }
                return;
            } else {
                // During active session, clicking a word provides a hint/jump
                stopPlayback();
                setCurrentAyahIndex(aIdx);
                coach.coachJumpToWord(aIdx, wIdx);
                return;
            }
        }

        const clickPos = aIdx * 1000 + wIdx;
        const clickedAyah = ayahs[aIdx];

        const processClick = (timings: VerseWords) => {
            const word = timings.words[wIdx];
            if (!word) return;
            const startTime = word.timestampFrom / 1000;

            if (!isWordSelectionMode) {
                // Lecture au clic (just play from this word immediately)
                resetSelection();
                playIntent.current=true;
                setIsPlaying(true);
                if(aIdx !== currentAyahIndex){setCurrentAyahIndex(aIdx);setSeekOnLoad(startTime);return;}
                setCurrentAyahIndex(aIdx);

                if (audioRef.current) {
                    if (audioRef.current.readyState >= 1) {
                        try {
                            audioRef.current.currentTime = startTime;
                            void safePlay();
                        } catch (err) {
                            console.warn("Could not seek before load completed.", err);
                        }
                    } else {
                        setSeekOnLoad(startTime);
                    }
                } else {
                    setSeekOnLoad(startTime);
                }
                return;
            }

            // Mode sélection de boucle (prevent playback on click, just select)
            if (selectionStart === null || (selectionStart !== null && selectionEnd !== null)) {
                // Start of a new selection
                setSelectionStart({ ayahIndex: aIdx, wordIndex: wIdx });
                setSelectionEnd(null);
                setCurrentAyahIndex(aIdx);
                setSeekOnLoad(startTime);
            } else {
                // Completing a selection range
                const startPos = selectionStart.ayahIndex * 1000 + selectionStart.wordIndex;

                if (clickPos < startPos) {
                    setSelectionEnd(selectionStart);
                    setSelectionStart({ ayahIndex: aIdx, wordIndex: wIdx });
                    setCurrentAyahIndex(aIdx);
                    setSeekOnLoad(startTime);
                } else {
                    setSelectionEnd({ ayahIndex: aIdx, wordIndex: wIdx });

                    // Auto-play the loop once selection is complete
                    const startT = allTimings.get(selectionStart.ayahIndex);
                    if (startT) {
                        const startW = startT.words[selectionStart.wordIndex];
                        if (startW) {
                            const loopStartTime = startW.timestampFrom / 1000;
                            if (selectionStart.ayahIndex === currentAyahIndex && audioRef.current && audioRef.current.readyState >= 1) {
                                audioRef.current.currentTime = loopStartTime;
                                void safePlay();
                            } else {
                                setCurrentAyahIndex(selectionStart.ayahIndex);
                                setSeekOnLoad(loopStartTime);
                            }
                            playIntent.current=true;setIsPlaying(true);
                        }
                    }
                }
            }
        };

        // If timings are already cached, process synchronously so mobile browsers don't block `play()`
        const cachedTimings = allTimings.get(aIdx);
        if (cachedTimings) {
            processClick(cachedTimings);
        } else {
            const generation=passageGeneration.current;
            fetchWordTimings(selectedSurah, clickedAyah.numberInSurah, HIFDH_RECITER_QURAN_COM_ID).then(fetched => {
                if (fetched && generation===passageGeneration.current) {
                    setAllTimings(prev => new Map(prev).set(aIdx, fetched));
                    processClick(fetched);
                }
            }).catch(()=>setAudioError('Le repérage des mots est indisponible. Utilisez Écouter pour lire le verset.'));
        }
    };

    const resetSelection = () => {
        setSelectionStart(null);
        setSelectionEnd(null);
    };

    // Coach: Auto-play reciter audio when entering 'reciter' phase
    useEffect(() => {
        if (!coach.isCoachMode || coach.duoPhase !== 'reciter' || !audioRef.current || ayahs.length === 0) return;

        void coachRef.current.stopCoachListening();
        resetSelection(); // Ensure no loop selection interferes
        playIntent.current=true;setIsPlaying(true);

        const triggerPlayback = async () => {
            const audio = audioRef.current;
            if (!audio) return;

            try {
                // Play full current verse
                setPokeEndTime(null);
                if (audio.readyState >= 1) {
                    audio.currentTime = 0;
                    await safePlay();
                } else {
                    setSeekOnLoad(0);
                }
            } catch (err) {
                console.warn('Autoplay prevented or interrupted:', err);
                setIsPlaying(false);
            }
        };

        // Brief timeout allows React to update DOM elements and sync the new src if needed
        const timer = setTimeout(triggerPlayback, 100);
        return () => clearTimeout(timer);
    }, [coach.isCoachMode, coach.duoPhase, currentAyahIndex, coach.coachMode, ayahs.length]);

    useEffect(() => {
        if (coach.isListening && (coach.coachMode === 'solo' || coach.coachMode === 'magic_reveal')) setCurrentAyahIndex(coach.activeAyahIndex);
    }, [coach.activeAyahIndex, coach.isListening, coach.coachMode]);

    // Auto-advance: when coach reaches 100% (student finishes)
    useEffect(() => {
        if (!coach.isCoachMode || !coach.coachAtEnd || coach.duoPhase !== 'student' || coach.showMistakesSummary || coach.selectedError || coach.allCoachWords.length === 0) {
            setAutoAdvanceCountdown(false);
            if (autoAdvanceTimerRef.current) {
                clearTimeout(autoAdvanceTimerRef.current);
                autoAdvanceTimerRef.current = null;
            }
            return;
        }

        // 100% reached
        setAutoAdvanceCountdown(true);
        autoAdvanceTimerRef.current = setTimeout(() => {
            setAutoAdvanceCountdown(false);
            void coach.stopCoachListening();
            if (currentAyahIndex >= ayahs.length - 1 || coach.coachMode === 'solo' || coach.coachMode === 'magic_reveal') {
                coach.setDuoPhase('waiting');
                coach.setShowMistakesSummary(true);
                setStep('review');
                return;
            }

            if (coach.coachMode === 'link') {
                if (currentAyahIndex < ayahs.length - 1) {
                    setCurrentAyahIndex(prev => prev + 1); // Student finished N+1 -> Reciter starts N+2
                    coach.setDuoPhase('reciter');
                }
            } else if (coach.coachMode === 'duo_echo') {
                if (currentAyahIndex < ayahs.length - 1) {
                    setCurrentAyahIndex(prev => prev + 1); // Student finished N -> Reciter starts N+1
                    coach.setDuoPhase('reciter');
                }
            }

        }, coach.coachMode === 'solo' || coach.coachMode === 'magic_reveal' ? 0 : 500);

        return () => {
            if (autoAdvanceTimerRef.current) {
                clearTimeout(autoAdvanceTimerRef.current);
                autoAdvanceTimerRef.current = null;
            }
        };
    }, [coach.coachAtEnd, coach.coachRevision, coach.isCoachMode, coach.coachMode, coach.duoPhase, coach.showMistakesSummary, coach.selectedError, coach.allCoachWords.length, currentAyahIndex, ayahs.length]);

    const selectedTimeRange = useMemo(() => {
        if (selectionStart === null || selectionEnd === null) return null;

        const startT = allTimings.get(selectionStart.ayahIndex);
        const endT = allTimings.get(selectionEnd.ayahIndex);

        if (!startT || !endT) return null;

        const startWord = startT.words[selectionStart.wordIndex];
        const endWord = endT.words[selectionEnd.wordIndex];

        if (!startWord || !endWord) return null;

        return {
            start: startWord.timestampFrom / 1000,
            end: endWord.timestampTo / 1000,
            startAyahIdx: selectionStart.ayahIndex,
            endAyahIdx: selectionEnd.ayahIndex
        };
    }, [allTimings, selectionStart, selectionEnd]);

    // Player logic
    const handlePlayPause = () => {
        sessionTouched.current=true;setPokeEndTime(null);
        if(!currentAyah)return;
        if(isPlaying || turn.waiting){stopPlayback();return;}
        if(selectedTimeRange && audioRef.current){
            playIntent.current=true;
            if(currentAyahIndex!==selectedTimeRange.startAyahIdx){setCurrentAyahIndex(selectedTimeRange.startAyahIdx);setSeekOnLoad(selectedTimeRange.start);return;}
            audioRef.current.currentTime=selectedTimeRange.start;
        }
        void safePlay();
    };

    function replayPassage() {
        stopPlayback(); void coach.stopCoachListening();
        exampleOnce.current = step === 'recite';
        if (exampleOnce.current) coach.setDuoPhase('waiting');
        else { coach.selectCoachMode(null); setCurrentRepeat(1); }
        setPokeEndTime(null);
        playIntent.current = true;
        if (selectedTimeRange && currentAyahIndex !== selectedTimeRange.startAyahIdx) {
            setCurrentAyahIndex(selectedTimeRange.startAyahIdx); setSeekOnLoad(selectedTimeRange.start);
        } else if (audioRef.current) {
            audioRef.current.currentTime = selectedTimeRange?.start ?? 0;
            void safePlay();
        }
    }

    const handleNext = useCallback(() => {
        setPokeEndTime(null);
        if (currentAyahIndex < ayahs.length - 1) {
            setCurrentAyahIndex(prev => prev + 1);
            setCurrentRepeat(1);
            resetSelection();
        } else if (isLooping) {
            setCurrentAyahIndex(0);
            setCurrentRepeat(1);
            resetSelection();
        } else {stopPlayback();setStep('recite');}
    }, [currentAyahIndex, ayahs.length, isLooping, stopPlayback]);

    const handleAudioEnded = useCallback(() => {
        if (!playIntent.current || completedPlayback.current === playbackRequest.current) return;
        completedPlayback.current = playbackRequest.current;
        const currentCoach = coachRef.current;
        if (currentCoach.isCoachMode && currentCoach.duoPhase === 'reciter') {
            handleCoachReciterFinished(currentCoach);
            return;
        }

        const completedVerse = ayahs[currentAyahIndex];
        if (completedVerse && !selectedTimeRange)
            useListeningEvidenceStore.getState().recordVerse(completedVerse.surah, completedVerse.numberInSurah, 'memorisation');

        if (selectedTimeRange && currentAyahIndex < selectedTimeRange.endAyahIdx) {
            setCurrentAyahIndex(currentAyahIndex + 1);
            setSeekOnLoad(0);
            return;
        }
        if (exampleOnce.current) { stopPlayback(); return; }
        finishTurn(alternate && step === 'listen', () => {
            if (currentRepeat < maxRepeats || isLooping && (selectedTimeRange || ayahs.length === 1)) {
                setCurrentRepeat(currentRepeat < maxRepeats ? currentRepeat + 1 : 1);
                playIntent.current = true;
                if (selectedTimeRange) {
                    setCurrentAyahIndex(selectedTimeRange.startAyahIdx);
                    setSeekOnLoad(selectedTimeRange.start);
                } else if (audioRef.current) {
                    audioRef.current.currentTime = 0;
                    void safePlay();
                }
            } else if (selectedTimeRange) { stopPlayback(); setCurrentRepeat(1); }
            else handleNext();
        });
    }, [currentRepeat, maxRepeats, handleNext, selectedTimeRange, handleCoachReciterFinished, currentAyahIndex, ayahs, isLooping, safePlay, stopPlayback, finishTurn, alternate, step]);

    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;

        let rafId: number | null = null;

        // The coach can hand off shortly before the reciter's audio ends.
        const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);

        // Use requestAnimationFrame for precise loop timing (60fps vs timeupdate ~4fps)
        const checkLoopPoint = () => {
            if (!audio || audio.paused) {
                rafId = null;
                return;
            }

            setCurrentTime(audio.currentTime);

            // Poke stop logic
            if (pokeEndTime !== null && audio.currentTime >= pokeEndTime) {
                stopPlayback();
                setPokeEndTime(null);

                const currentCoach = coachRef.current;
                if (currentCoach.isCoachMode && currentCoach.duoPhase === 'reciter') {
                    handleCoachReciterFinished(currentCoach);
                }
                return;
            }

            // Loop logic with larger margin for iOS
            if (selectedTimeRange && isPlaying) {
                const margin = 0.015;
                const isFinalVerseInRange = currentAyahIndex === selectedTimeRange.endAyahIdx;
                const isStartVerseInRange = currentAyahIndex === selectedTimeRange.startAyahIdx;

                // Handle end of range
                if (isFinalVerseInRange && audio.currentTime >= (selectedTimeRange.end - margin)) {
                    const currentCoach = coachRef.current;
                    if (currentCoach.isCoachMode && currentCoach.duoPhase === 'reciter') {
                        audio.pause();
                        setIsPlaying(false);
                        handleCoachReciterFinished(currentCoach);
                        return;
                    }

                    audio.pause();
                    handleAudioEnded();
                    return;
                }

                // Force seek on start verse if needed (extra safety)
                if (isStartVerseInRange && seekOnLoad === null && audio.currentTime < selectedTimeRange.start - 0.2) {
                    audio.currentTime = selectedTimeRange.start;
                }
            } else if (isPlaying && audio.currentTime >= (audio.duration - (isIOS ? 0.3 : 0.05))) {
                // Fallback for when no time range is selected (playing entire surah/page without selection)
                // Or in Duo Mode when playing a single un-selected verse
                const currentCoach = coachRef.current;
                if (currentCoach.isCoachMode && currentCoach.duoPhase === 'reciter') {
                    audio.pause();
                    setIsPlaying(false);
                    handleCoachReciterFinished(currentCoach);
                    return;
                }
            }

            // Sync highlighting
            if (wordTimings) {
                const index = getCurrentWordIndex(audio.currentTime * 1000, wordTimings.words);
                setActiveWordIndex(index);
            }

            rafId = requestAnimationFrame(checkLoopPoint);
        };

        const startRAF = () => {
            if (!rafId) {
                rafId = requestAnimationFrame(checkLoopPoint);
            }
        };

        const stopRAF = () => {
            if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
        };

        const updateDuration = () => setDuration(audio.duration);

        audio.addEventListener('play', startRAF);
        audio.addEventListener('pause', stopRAF);
        // React's onEnded owns this event. A second listener would advance twice
        // and accumulate on every player effect refresh.
        audio.addEventListener('loadedmetadata', updateDuration);

        // Start RAF if already playing
        if (isPlaying && !audio.paused) {
            startRAF();
        }

        return () => {
            stopRAF();
            audio.removeEventListener('play', startRAF);
            audio.removeEventListener('pause', stopRAF);
            audio.removeEventListener('loadedmetadata', updateDuration);
        };
    }, [wordTimings, selectedTimeRange, isPlaying, currentRepeat, maxRepeats, pokeEndTime, currentAyahIndex, seekOnLoad, handleCoachReciterFinished, stopPlayback, handleAudioEnded]);

    const formatTime = (time: number) => {
        const mins = Math.floor(time / 60);
        const secs = Math.floor(time % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    };

    useEffect(()=>{
        if(practiceFold){stopPlayback();setRevealedHints(new Set());}
    },[practiceFold,stopPlayback,selectedSurah,startAyah,endAyah]);
    return (
        <div className="hifdh-page">
            <div className="hifdh-page__header-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <h1 className="hifdh-page__header">{t('hifdh.title', 'Studio Hifdh')}</h1>
                <button
                    type="button"
                    onClick={() => {
                        stopPlayback();
                        void coach.stopCoachListening();
                        setHifdhInterfaceVersion('modern');
                    }}
                    style={{
                        padding: '7px 12px',
                        borderRadius: 999,
                        border: '1px solid rgba(201, 168, 76, 0.45)',
                        background: 'rgba(201, 168, 76, 0.16)',
                        color: 'inherit',
                        fontSize: 12,
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        cursor: 'pointer',
                        flexShrink: 0,
                    }}
                >
                    ✨ Nouvelle version
                </button>
            </div>

            {!journeyActive && <nav className="hifdh-view-nav" aria-label="Espaces de mémorisation">{(['session', 'training', 'progress'] as const).map((item, index) => <button key={item} aria-current={view === item ? 'page' : undefined} onClick={() => { stopPlayback(); void coach.stopCoachListening(); setView(item); }}>{['Séance', 'Entraînement', 'Progression'][index]}</button>)}</nav>}
            {loadError && <div className="coach-feedback" role="alert">
                <p>{loadError}</p>
                <button className="coach-action" onClick={() => setReloadPassage(value => value + 1)}>Réessayer le chargement</button>
            </div>}
            <HifdhJourney view={view} onView={setView} ayahs={ayahs} errors={reviewLog} onActive={setJourneyActive} onStart={()=>{stopPlayback();coach.selectCoachMode(null);}} onChoose={()=>{setView('training');requestAnimationFrame(()=>{const details=document.getElementById('hifdh-passage-settings') as HTMLDetailsElement|null;if(details){details.open=true;details.scrollIntoView({behavior:'smooth',block:'start'});}});}}/>
            <div className="hifdh-training" hidden={journeyActive || view !== 'training'}>



            <section className="hifdh-session-home" aria-label="Ma séance">
                {savedSession && <button onClick={resumeSession}>Reprendre ma séance <small>{surahs.find(s=>s.number===savedSession.surah)?.englishName || `Sourate ${savedSession.surah}`} · verset {savedSession.ayah}</small></button>}
                <button onClick={()=>setLibraryOpen(v=>!v)} aria-expanded={libraryOpen}>Mes révisions <small>{dueCards.length} aujourd’hui · {allCards.length} au total</small></button>
            </section>
            {!sessionSaved && <p role="alert">La sauvegarde de séance est indisponible sur cet appareil.</p>}
            {libraryOpen && <section className="hifdh-review-library" aria-label="Toutes mes révisions">
                <h2>Mes révisions du jour</h2>
                {dueCards.length ? <button className="hifdh-primary" onClick={()=>startQueue(dueCards.map(c=>({surah:c.surah,start:c.ayah,end:c.ayah})))}>Commencer les {dueCards.length} révisions</button> : <p>Aucune révision prévue aujourd’hui.</p>}
                <div className="hifdh-review-list">{[...allCards].sort((a,b)=>a.nextReviewDate.localeCompare(b.nextReviewDate)).map(card=><button key={card.id} onClick={()=>loadFromSRS(card.surah,card.ayah)}><strong>{surahs.find(s=>s.number===card.surah)?.englishName || `Sourate ${card.surah}`} · {card.ayah}</strong><small>{dueCards.some(c=>c.id===card.id)?'À réviser aujourd’hui':`Prochaine révision : ${new Date(card.nextReviewDate+'T12:00:00').toLocaleDateString('fr-FR')}`}</small></button>)}</div>
            </section>}
            <nav className="hifdh-steps" aria-label="Étapes de la séance">{(['listen','recite','review'] as const).map((value,i)=><button key={value} aria-current={step===value?'step':undefined} onClick={()=>{sessionTouched.current=true;stopPlayback();void coach.stopCoachListening();coach.setDuoPhase('waiting');setStep(value);}}><span>{i+1}</span>{['Écouter','Réciter','Réviser'][i]}</button>)}</nav>
            {queue.length>0 && <div className="hifdh-queue-status" role="status">Passage {queueIndex+1} sur {queue.length}<button onClick={advanceReview}>{queueIndex+1<queue.length?'Passage suivant':'Terminer la série'}</button></div>}
            {/* Selection */}
            <details id="hifdh-passage-settings" className="hifdh-passage-settings" onClickCapture={()=>{sessionTouched.current=true;}} onChangeCapture={()=>{sessionTouched.current=true;}}>
            <summary>{surahs.find(s=>s.number===selectedSurah)?.englishName || 'Choisir un passage'} · versets {startAyah}–{endAyah}<span>Modifier</span></summary>
            <div className="hifdh-selection">
                <div className="hifdh-selection__row">
                    <select
                        className="hifdh-selection__select"
                        value={selectedSurah}
                        aria-label="Sourate à mémoriser"
                        onChange={(e) => {const number=Number(e.target.value);setSelectedSurah(number);setStartAyah(1);setEndAyah(Math.min(5,surahs.find(s=>s.number===number)?.numberOfAyahs||5));sessionTouched.current=true;setQueue([]);}}
                    >
                        {surahs.map((s) => (
                            <option key={s.number} value={s.number}>
                                {s.number}. {s.name} ({s.englishName})
                            </option>
                        ))}
                    </select>
                </div>
                <div className="hifdh-verse-range">
                    <label className="hifdh-verse-range__label">{t('hifdh.versesRange', 'Versets :')}</label>
                    <div className="hifdh-verse-range__controls">
                        <div className="hifdh-verse-range__group">
                            <button
                                className="hifdh-verse-btn"
                                aria-label="Reculer le début du passage" onClick={() => setStartAyah(Math.max(1, startAyah - 1))}
                                disabled={startAyah <= 1}
                            >−</button>
                            <select
                                className="hifdh-verse-select"
                                aria-label="Premier verset" value={startAyah}
                                onChange={(e) => setStartAyah(parseInt(e.target.value))}
                            >
                                {Array.from({ length: endAyah }, (_, i) => i + 1).map(n => (
                                    <option key={n} value={n}>{n}</option>
                                ))}
                            </select>
                            <button
                                className="hifdh-verse-btn"
                                aria-label="Avancer le début du passage" onClick={() => setStartAyah(Math.min(endAyah, startAyah + 1))}
                                disabled={startAyah >= endAyah}
                            >+</button>
                        </div>
                        <span className="hifdh-verse-range__separator">→</span>
                        <div className="hifdh-verse-range__group">
                            <button
                                className="hifdh-verse-btn"
                                aria-label="Reculer la fin du passage" onClick={() => setEndAyah(Math.max(startAyah, endAyah - 1))}
                                disabled={endAyah <= startAyah}
                            >−</button>
                            <select
                                className="hifdh-verse-select"
                                aria-label="Dernier verset" value={endAyah}
                                onChange={(e) => setEndAyah(parseInt(e.target.value))}
                            >
                                {Array.from({ length: maxAyahs - startAyah + 1 }, (_, i) => startAyah + i).map(n => (
                                    <option key={n} value={n}>{n}</option>
                                ))}
                            </select>
                            <button
                                className="hifdh-verse-btn"
                                aria-label="Avancer la fin du passage" onClick={() => setEndAyah(Math.min(maxAyahs, endAyah + 1))}
                                disabled={endAyah >= maxAyahs}
                            >+</button>
                        </div>
                        <span className="hifdh-verse-range__total">/ {maxAyahs}</span>
                    </div>
                    <div className="hifdh-verse-range__actions">
                        <button
                            className="hifdh-verse-range__preset"
                            onClick={() => { setStartAyah(1); setEndAyah(maxAyahs); }}
                        >
                            {t('common.all', 'Tout')}
                        </button>
                        <button
                            className="hifdh-verse-range__preset"
                            onClick={() => { setEndAyah(startAyah); }}
                        >
                            {t('hifdh.oneVerse', '1 verset')}
                        </button>
                        <button
                            className="hifdh-verse-range__preset"
                            onClick={() => { setEndAyah(Math.min(startAyah + 4, maxAyahs)); }}
                        >
                            {t('hifdh.fiveVerses', '5 versets')}
                        </button>
                        <button
                            className={`hifdh-verse-range__preset ${singleVerseMode ? 'hifdh-verse-range__preset--active' : ''}`}
                            onClick={() => {
                                const next = !singleVerseMode;
                                setSingleVerseMode(next);
                                try { profileStorage.setItem('hifdh-single-verse', String(next)); } catch { }
                            }}
                            title={singleVerseMode ? t('hifdh.showAllVerses', 'Afficher tous les versets') : t('hifdh.showOneVerse', 'Afficher 1 seul verset')}
                        >
                            {singleVerseMode ? <AlignJustify size={14} /> : <BookOpen size={14} />}
                            {singleVerseMode ? ` ${t('common.all', 'Tous')}` : ` ${t('hifdh.focus', 'Focus')}`}
                        </button>
                    </div>
                </div>
            </div>

            </details>
            {audioError && <p className="hifdh-audio-error" role="alert">{audioError}</p>}
<div className="hifdh-step-hint">                <p>{step==='listen'?'Écoutez le passage, puis récitez à votre rythme.':step==='recite'?'Récitez le passage. Le suivi vocal vous aide à repérer les mots à retravailler.':'Évaluez votre rappel et préparez votre prochaine séance.'}</p></div>
            {/* Main Player Area */}
            {!journeyActive&&view==='training'&&<label className="hifdh-fold-option"><input type="checkbox" checked={foldExercise} onChange={e=>{setFoldExercise(e.target.checked);setRevealedHints(new Set());}}/> Replier pour réciter, rouvrir pour vérifier</label>}
            <div className="hifdh-main-card"><Pupitre activity="memorization" layoutState={posture} title="Mémorisation" className="hifdh-pupitre" enabled={!journeyActive&&view==='training'}><PupitreTop aria-label="Passage à mémoriser">
                <audio
                    ref={audioRef}
                    onEnded={event => { if (!event.isTrusted || event.currentTarget.ended) handleAudioEnded(); }}
                    onPlay={()=>setIsPlaying(true)}
                    onPlaying={turn.playing} onWaiting={turn.pause} onSeeking={turn.pause}
                    onPause={()=>{turn.pause();setIsPlaying(false);}}
                    onError={()=>{stopPlayback();setAudioError('Impossible de charger cet audio. Réessayez avec Écouter.');}}
                />

                {/* Surah Header Ornament */}
                {surahs.find(s => s.number === selectedSurah) && (
                    <div className="hifdh-surah-header-ornament">
                        <div className="hifdh-surah-header-text">{surahs.find(s => s.number === selectedSurah)?.name}</div>
                    </div>
                )}

                {/* Ayah View — Vertical List */}
                <div className="hifdh-ayah-container">
                    {ayahs.length > 0 ? (
                        <div className="hifdh-verses-list">
                            {(singleVerseMode ? [{ ayah: ayahs[currentAyahIndex], aIdx: currentAyahIndex }] : ayahs.map((ayah, aIdx) => ({ ayah, aIdx }))).map(({ ayah, aIdx }) => {
                                const isActive = aIdx === currentAyahIndex;
                                const wordsContent = isActive && wordTimings && (!coach.isCoachMode || wordTimings.words.length === recitationWords(ayah.text).length)
                                    ? wordTimings.words.map((word, wIdx) => {
                                        const isSelected = selectionStart !== null && selectionEnd !== null &&
                                            (aIdx * 1000 + wIdx) >= (selectionStart.ayahIndex * 1000 + selectionStart.wordIndex) &&
                                            (aIdx * 1000 + wIdx) <= (selectionEnd.ayahIndex * 1000 + selectionEnd.wordIndex);
                                        const isPartiallySelected = selectionStart !== null && selectionEnd === null &&
                                            selectionStart.ayahIndex === aIdx && selectionStart.wordIndex === wIdx;

                                        let coachClass = '';
                                        let wordState: string | undefined;
                                        if (coach.isCoachMode) {
                                            const key = `${aIdx}-${wIdx}`;
                                            wordState = coach.wordStates.get(key);
                                            if (wordState === 'correct') coachClass = 'hifdh-word--correct';
                                            else if (wordState === 'error') coachClass = 'hifdh-word--error';
                                            else if (wordState === 'current') coachClass = 'hifdh-word--current';
                                        }

                                        const isBlind = practiceFold || (coach.isCoachMode && coach.blindMode);
                                        const isRevealed = (!practiceFold && wordState === 'correct') || revealedHints.has(`${selectedSurah}:${ayah.numberInSurah}:${wIdx}`);
                                        const showText = !isBlind || isRevealed;

                                        return (
                                            <span
                                                key={`${aIdx}-${wIdx}`}
                                                className={`hifdh-word hifdh-word--active-ayah
                                                    ${activeWordIndex === wIdx ? 'highlight' : ''}
                                                    ${isSelected ? 'range-selected' : ''}
                                                    ${isPartiallySelected ? 'single-selected' : ''}
                                                    ${coachClass} ${foldExercise && isRevealed ? 'hifdh-assisted' : ''}
                                                    ${isBlind && !isRevealed ? 'hifdh-word--blind' : ''}
                                                    ${isBlind && isRevealed ? 'hifdh-word--revealed' : ''}
                                                `}
                                                {...wordStudy.bind(ayah, wIdx, wordTimings!.words.map(w => w.text), !isWordSelectionMode && showText)}
                                                onClick={() => handleWordClick(aIdx, wIdx)}
                                            >
                                                {showText ? word.text : '●●●'}{' '}
                                            </span>
                                        );
                                    })
                                    : recitationWords(ayah.text).map((wordText, wIdx) => {
                                        const isSelected = selectionStart !== null && selectionEnd !== null &&
                                            (aIdx * 1000 + wIdx) >= (selectionStart.ayahIndex * 1000 + selectionStart.wordIndex) &&
                                            (aIdx * 1000 + wIdx) <= (selectionEnd.ayahIndex * 1000 + selectionEnd.wordIndex);
                                        const isPartiallySelected = selectionStart !== null && selectionEnd === null &&
                                            selectionStart.ayahIndex === aIdx && selectionStart.wordIndex === wIdx;

                                        let coachClass = '';
                                        let wordState: string | undefined;
                                        if (coach.isCoachMode) {
                                            const key = `${aIdx}-${wIdx}`;
                                            wordState = coach.wordStates.get(key);
                                            if (wordState === 'correct') coachClass = 'hifdh-word--correct';
                                            else if (wordState === 'error') coachClass = 'hifdh-word--error';
                                            else if (wordState === 'current') coachClass = 'hifdh-word--current';
                                        }

                                        const isBlind = practiceFold || (coach.isCoachMode && coach.blindMode);
                                        const isRevealed = (!practiceFold && wordState === 'correct') || revealedHints.has(`${selectedSurah}:${ayah.numberInSurah}:${wIdx}`);
                                        const showText = !isBlind || isRevealed;

                                        return (
                                            <span
                                                key={`${aIdx}-${wIdx}`}
                                                className={`hifdh-word hifdh-word--dimmed
                                                    ${isSelected ? 'range-selected' : ''}
                                                    ${isPartiallySelected ? 'single-selected' : ''}
                                                    ${coachClass} ${foldExercise && isRevealed ? 'hifdh-assisted' : ''}
                                                    ${isBlind && !isRevealed ? 'hifdh-word--blind' : ''}
                                                    ${isBlind && isRevealed ? 'hifdh-word--revealed' : ''}
                                                `}
                                                {...wordStudy.bind(ayah, wIdx, recitationWords(ayah.text), !isWordSelectionMode && showText)}
                                                onClick={() => handleWordClick(aIdx, wIdx)}
                                            >
                                                {showText ? wordText : '●●●'}{' '}
                                            </span>
                                        );
                                    });

                                return (
                                    <div key={ayah.number} className={`hifdh-verse-card ${isActive ? 'hifdh-verse-card--active' : ''}`}>
                                        <div className="hifdh-verse-card__header">
                                            <span className="hifdh-verse-card__badge">{selectedSurah}:{ayah.numberInSurah}</span>
                                            <div style={{ position: 'relative' }}>
                                                <button 
                                                    className="hifdh-verse-card__more" aria-label={`Options du verset ${ayah.numberInSurah}`}
                                                    onClick={() => setActiveMenu(activeMenu === ayah.number ? null : ayah.number)}
                                                >
                                                    <MoreVertical size={16} />
                                                </button>
                                                {activeMenu === ayah.number && (
                                                    <div className="hifdh-verse-card__menu">
                                                        <button 
                                                            onClick={() => {
                                                                setActiveMenu(null);
                                                                // Bookmark (sauvegarde locale dans un 1er temps)
                                                                profileStorage.setItem('hifdh-bookmark', JSON.stringify({ surah: selectedSurah, ayah: ayah.numberInSurah }));
                                                                const saved={surah:selectedSurah,start:startAyah,end:endAyah,ayah:ayah.numberInSurah,speed:playbackSpeed,repeats:maxRepeats,alternate,progressive,phonetics:showPhonetics,focus:singleVerseMode,step,updatedAt:Date.now()};
                                                                saveHifdhSession(profileStorage,saved);setSavedSession(saved);
                                                                alert(`Verset ${selectedSurah}:${ayah.numberInSurah} mis en favori !`);
                                                            }}
                                                        >
                                                            <Bookmark size={14} style={{ marginRight: '8px' }} />
                                                            Mettre en favori
                                                        </button>
                                                        <button 
                                                            onClick={() => {
                                                                setActiveMenu(null);
                                                                let textToCopy = ayah.text;
                                                                if (translations.has(ayah.number)) {
                                                                    textToCopy += `\n\n${translations.get(ayah.number)}`;
                                                                }
                                                                navigator.clipboard.writeText(textToCopy);
                                                                alert('Texte copié !');
                                                            }}
                                                        >
                                                            <Copy size={14} style={{ marginRight: '8px' }} />
                                                            Copier le texte
                                                        </button>
                                                        <button 
                                                            onClick={() => {
                                                                setActiveMenu(null);
                                                                setCurrentAyahIndex(aIdx);
                                                                setSingleVerseMode(true); // Enable Focus Mode equivalent
                                                                profileStorage.setItem('hifdh-single-verse', 'true');
                                                                window.scrollTo({ top: 0, behavior: 'smooth' });
                                                            }}
                                                        >
                                                            <Maximize size={14} style={{ marginRight: '8px' }} />
                                                            Isoler ce verset
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                        
                                        <div className="hifdh-verse-card__arabic" dir="rtl">
                                            {wordsContent}
                                            <span className={`hifdh-verse-marker ${isActive ? 'hifdh-verse-marker--active' : ''}`}>
                                                ﴿{ayah.numberInSurah}﴾
                                            </span>
                                        </div>

                                        {!practiceFold && showPhonetics && transliterations.has(ayah.number) && (
                                            <div className="hifdh-verse-card__phonetics" dir="ltr">
                                                {transliterations.get(ayah.number)}
                                            </div>
                                        )}

                                        {!practiceFold && translations.has(ayah.number) && (
                                            <div className="hifdh-verse-card__translation" dir="ltr">
                                                {translations.get(ayah.number)}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="hifdh-loading-ayah">
                            {currentAyah?.text || t('common.loading', 'Chargement...')}
                        </div>
                    )}

                    {/* Phonetics Display moved per card */}
                </div>

            </PupitreTop><PupitreBottom aria-label="Récitation, répétitions et bilan"><PupitreOnly><div className="hifdh-pupitre-practice">
                <small>{cadence}{turn.waiting ? ' · À mon tour' : ''}</small>
                <nav aria-label="Commandes de l’exercice">
                {step === 'listen' ? <>
                    <button disabled={!currentAyah} onClick={replayPassage}>Rejouer</button>
                    <button disabled={!currentAyah} onClick={() => { stopPlayback(); coach.selectCoachMode('magic_reveal'); setStep('recite'); }}>À mon tour</button>
                    <button disabled={currentAyahIndex >= ayahs.length - 1} onClick={() => {stopPlayback(); handleNext();}}>Suivant</button>
                </> : step === 'recite' ? <>
                    <button disabled={!currentAyah} onClick={() => {
                        if (!coach.isCoachMode) coach.selectCoachMode('magic_reveal');
                        else if (!coach.blindMode) coach.toggleBlindMode();
                        const n = recitationWords(currentAyah.text).findIndex((_, i) => coach.wordStates.get(currentAyahIndex + '-' + i) !== 'correct' && !revealedHints.has(selectedSurah + ':' + currentAyah.numberInSurah + ':' + i));
                        if (n >= 0) setRevealedHints(old => new Set([...old, selectedSurah + ':' + currentAyah.numberInSurah + ':' + n]));
                    }}>Un indice</button>
                    <button disabled={!currentAyah} onClick={replayPassage}>Réécouter</button>
                    <button onClick={() => { stopPlayback(); void coach.stopCoachListening(); setStep('review'); }}>Terminer</button>
                </> : <button onClick={() => setStep('listen')}>Reprendre l’écoute</button>}
                {practiceFold && <button disabled={!coach.blindMode&&!practiceFold} onClick={()=>{const a=ayahs[currentAyahIndex];if(!a)return;const words=recitationWords(a.text);const next=words.findIndex((_,i)=>(practiceFold||coach.wordStates.get(`${currentAyahIndex}-${i}`)!=='correct')&&!revealedHints.has(`${selectedSurah}:${a.numberInSurah}:${i}`));if(next>=0)setRevealedHints(old=>new Set([...old,`${selectedSurah}:${a.numberInSurah}:${next}`]));}}>Révéler le prochain mot</button>}
                </nav>
                {step === 'recite' && <button aria-pressed={coach.blindMode} onClick={() => {
                    if (!coach.isCoachMode) coach.selectCoachMode('magic_reveal'); else coach.toggleBlindMode();
                }}>{coach.blindMode ? 'Afficher le passage' : 'Masquer le passage'}</button>}
                </div></PupitreOnly><div ref={wordStudyHost}/>{currentAyah&&!journeyActive&&view==='training'&&<VerseStudio key={currentAyah.number} ayah={currentAyah} observations={Object.entries(coach.coachMistakes||{}).filter(([key])=>key.startsWith(currentAyahIndex+'-'))} dismiss={coach.dismissCoachMistake} stopMain={()=>{stopPlayback();void coach.stopCoachListening();}} reference={getAudioUrl(HIFDH_RECITER,currentAyah.number)}/>}
            {practiceFold&&ayahs.length>1&&<label>Verset à réciter <select value={currentAyahIndex} onChange={e=>setCurrentAyahIndex(Number(e.target.value))}>{ayahs.map((a,i)=><option key={a.number} value={i}>{a.surah}:{a.numberInSurah}</option>)}</select></label>}
            <div className="hifdh-command-dock" role="region" aria-label="Lecteur flottant de mémorisation">
            <section id="hifdh-floating-settings" className="hifdh-dock-settings" hidden={!settingsOpen} onClickCapture={()=>{sessionTouched.current=true;}}>
                <h2>Réglages de lecture</h2>
                <div className="hifdh-practice-options">
                    <label><input type="checkbox" checked={alternate} onChange={e => { stopPlayback(); setAlternate(e.target.checked); }}/> À mon tour après chaque écoute</label>
                    <label><input type="checkbox" checked={progressive} onChange={e => {
                        stopPlayback(); setProgressive(e.target.checked); setCurrentRepeat(1);
                        if (e.target.checked) setMaxRepeats(3);
                    }}/> Accélérer sur trois écoutes · 0,5× → 0,75× → 1×</label>
                </div>
            <div className="hifdh-footer-controls">
                <div className="hifdh-control-group">
                    <button
                        className={`hifdh-footer-btn hifdh-phonetics-toggle ${showPhonetics ? 'active' : ''}`}
                        onClick={() => setShowPhonetics(!showPhonetics)}
                        title={t('hifdh.showPhonetics', 'Afficher la phonétique')}
                        aria-pressed={showPhonetics}
                    >
                        <Languages size={18} />
                        <span>{t('hifdh.phonetics', 'Phonétique')}</span>
                    </button>
                    <div className="hifdh-speed-row">
                        {PLAYBACK_SPEEDS.map(speed => (
                            <button
                                key={speed}
                                className={rate === speed ? 'active' : ''}
                                aria-label={`Vitesse ${speed.toLocaleString('fr-FR')}×`} aria-pressed={rate === speed}
                                onClick={() => { stopPlayback(); setProgressive(false); setPlaybackSpeed(speed); }}
                            >{speed.toLocaleString('fr-FR')}×</button>
                        ))}
                    </div>
                </div>


            </div>

                    <div className="hifdh-player__controls">
                {step==='listen' && <button className="hifdh-mode-button" aria-label="Passer à la récitation" title="Passer à la récitation" disabled={!currentAyah} onClick={()=>{stopPlayback();setStep('recite');sessionTouched.current=true;}}><Mic size={18}/></button>}
                        <button className="hifdh-player__btn" aria-label="Arrêter l’écoute" onClick={() => {
                            stopPlayback();
                            if (audioRef.current) {
                                audioRef.current.pause();
                                audioRef.current.currentTime = 0;
                                setIsPlaying(false);
                            }
                        }}><Square size={18} /></button>
                        <button className={`hifdh-player__btn ${isLooping ? 'hifdh-player__btn--active' : ''}`} aria-label="Répéter la plage en continu" aria-pressed={isLooping} onClick={() => setIsLooping(!isLooping)}>
                            <Repeat size={20} />
                        </button>
                        <button
                            className={`hifdh-coach-toggle ${isWordSelectionMode ? 'active' : ''}`}
                            onClick={() => {
                                setIsWordSelectionMode(!isWordSelectionMode);
                                if (isWordSelectionMode) resetSelection();
                            }}
                            title={isWordSelectionMode ? t('hifdh.disableWordSelection', 'Désactiver la sélection de mots') : t('hifdh.enableWordSelection', 'Activer la sélection de mots en boucle')}
                        >
                            <MousePointerClick size={18} />
                        </button>
            {!journeyActive && view === 'training' && <CoachOverlay compact onModeSelect={() => setStep('recite')}
                coach={coach}
                audioPlaying={isPlaying}
                stopAudio={stopPlayback}
                playAyahAtIndex={async () => { if (audioRef.current) { audioRef.current.currentTime = 0; await safePlay(); } }}
                onRetryAyah={(index) => {
                    stopPlayback();
                    setCurrentAyahIndex(index);
                    coach.setDuoPhase('student');
                    void coach.startCoachListening(index);
                }}
                onReviewAyah={(index) => {
                    const ayah = ayahs[index];
                    if (ayah) addCard(selectedSurah, ayah.numberInSurah);
                }}
                pageAyahsLength={ayahs.length}
                expectedText={ayahs.map(a => a.text).join(' ')}
            />}
                    </div>
            </section>
            {step === 'listen' && (progressive || alternate) && <div className="hifdh-cadence" role="status">{turn.waiting ? 'À mon tour · ' : ''}{cadence}</div>}
            <div className="hifdh-dock-main">
            <section className="hifdh-guided-action">

                <button className="hifdh-primary" aria-label={step==='listen'?(turn.waiting?'Arrêter l’alternance':isPlaying?'Mettre en pause':'Écouter le passage'):step==='recite'?(coach.isListening?'Terminer ma récitation':'Commencer ma récitation'):'Voir mon bilan et mes révisions'} disabled={!currentAyah} onClick={()=>{
                    sessionTouched.current=true;
                    if(step==='listen'){if(coach.isCoachMode)coach.selectCoachMode(null);handlePlayPause();}
                    else if(step==='recite'){
                        stopPlayback();
                        if(coach.isListening || coach.isStarting){void coach.stopCoachListening();setStep('review');}
                        else{if(!coach.isCoachMode)coach.selectCoachMode('solo');coach.setDuoPhase('student');void coach.startCoachListening(currentAyahIndex);}
                    } else {stopPlayback();void coach.stopCoachListening();document.getElementById('hifdh-review-summary')?.scrollIntoView({behavior:'smooth',block:'start'});}
                }}>{step==='recite' ? <Mic size={18}/> : step==='listen' ? (isPlaying ? <Pause size={18}/> : <Play size={18}/>) : <BookOpen size={18}/>} <span className="hifdh-dock-action-label">{step==='listen'?(turn.waiting?'Arrêter':isPlaying?'Pause':'Écouter'):step==='recite'?(coach.isStarting?'Annuler':coach.isListening?'Terminer':'Réciter'):'Mon bilan'}</span></button>

            </section>
                <div className="hifdh-repeat-control">
                    <button aria-label="Diminuer les répétitions" disabled={progressive || maxRepeats <= 1} onClick={() => { stopPlayback(); sessionTouched.current = true; const next = Math.max(1, maxRepeats - 1); setMaxRepeats(next); setCurrentRepeat(value => Math.min(value, next)); }}><Minus size={16} /></button>
                    <span className="hifdh-repeat-stat" aria-label={`Répétition ${currentRepeat} sur ${maxRepeats}`}><Repeat size={14}/>{currentRepeat}/{maxRepeats}</span>
                    <button aria-label="Augmenter les répétitions" disabled={progressive || maxRepeats >= 20} onClick={() => { stopPlayback(); sessionTouched.current = true; setMaxRepeats(prev => Math.min(20, prev + 1)); }}><Plus size={16} /></button>
                </div>
            <button className="hifdh-dock-settings-toggle" aria-label="Réglages : vitesse, répétitions et phonétique" aria-expanded={settingsOpen} aria-controls="hifdh-floating-settings" onClick={()=>setSettingsOpen(open=>!open)}><Settings2 size={21}/></button>
            </div>

                {/* Player Controls */}
                <div className="hifdh-player-ui" aria-label="Commandes audio">
                    <div className="hifdh-player__progress">
                        <span className="hifdh-player__time">{formatTime(currentTime)}</span>
                        <div className="hifdh-player__progress-bar">
                            <div
                                className="hifdh-player__progress-fill"
                                style={{ width: `${(currentTime / duration) * 100 || 0}%` }}
                            />
                        </div>
                        <span className="hifdh-player__time">{formatTime(duration)}</span>
                    </div>


                </div>
            </div>

            {/* Bottom Actions — Selection info */}
            {selectionStart !== null && !coach.isCoachMode && (
                <div className="hifdh-selection-bar">
                    <span>{t('hifdh.activeWordLoop', 'Boucle active de mots')}</span>
                    <button onClick={resetSelection}><RotateCcw size={14} /> {t('common.reset', 'Réinitialiser')}</button>
                </div>
            )}

            {/* Auto-advance toast */}
            {
                autoAdvanceCountdown && (
                    <div className="hifdh-auto-advance-toast">
                        {currentAyahIndex < ayahs.length - 1 ? 'Verset suivant…' : 'Fin de la séance…'}
                    </div>
                )
            }

            {/* Coach Overlay (progress bar, mic, modals) */}

            <section id="hifdh-review-summary" className="hifdh-summary">
                <h2>Mon bilan</h2>
                {coach.coachTotalProcessed>0 ? <><p><strong>{coach.coachTotalProcessed-coach.coachMistakesCount}</strong> mots reconnus · <strong>{coach.coachMistakesCount}</strong> à retravailler</p><small>Indication de reconnaissance vocale. Confirmez vous-même votre mémorisation.</small></> : <p>Après votre récitation, évaluez votre rappel pour planifier la prochaine révision.</p>}
                {hardPassages.length>0 && <><button className="hifdh-primary" onClick={()=>startQueue(hardPassages,'recite')}>Refaire mes {hardPassages.length} passages difficiles</button><details><summary>Mots à retravailler ({reviewLog.length})</summary><div className="hifdh-review-list">{hardPassages.map(p=><div key={`${p.surah}:${p.start}`} className="hifdh-review-entry"><button onClick={()=>startQueue([p],'recite')}><strong>{surahs.find(s=>s.number===p.surah)?.englishName || `Sourate ${p.surah}`} · verset {p.start}</strong><span lang="ar" dir="rtl">{reviewLog.filter(e=>difficultPassages([e]).some(v=>v.surah===p.surah&&v.start===p.start)).map(e=>e.expected).join(' · ')}</span></button><Link to={`/passage?surah=${p.surah}&ayah=${p.start}&from=hifdh`}>Fiche du verset →</Link></div>)}</div></details></>}
                {currentAyah && ayahs.length > 1 && <Link className="learning-btn" to={`/hifdh/recall?surah=${selectedSurah}&ayah=${Math.min(currentAyah.numberInSurah,endAyah-1)}&end=${Math.min(currentAyah.numberInSurah+1,endAyah)}&exercise=liaison`}>Travailler la liaison {Math.min(currentAyah.numberInSurah,endAyah-1)} → {Math.min(currentAyah.numberInSurah+1,endAyah)}</Link>}
                {currentAyah && <Link className="learning-btn" to={`/tafsir?surah=${currentAyah.surah}&ayah=${currentAyah.numberInSurah}`}>Lire le commentaire de ce verset</Link>}
                {currentAyah && <SRSControls surah={selectedSurah} ayah={currentAyah.numberInSurah} onReviewComplete={advanceReview}/>}
                <p className="hifdh-next-review">{dueCards.length ? `${dueCards.length} verset(s) à réviser aujourd’hui` : allCards.length ? `Prochaine révision : ${new Date([...allCards].sort((a,b)=>a.nextReviewDate.localeCompare(b.nextReviewDate))[0].nextReviewDate+'T12:00:00').toLocaleDateString('fr-FR')}` : 'Ajoutez un verset pour programmer vos révisions.'}</p>
            </section>

            <div style={{padding:"0 16px"}}><Link className="learning-btn" to={passageUrl({surah:selectedSurah,ayah:ayahs[currentAyahIndex]?.numberInSurah || startAyah}) + '&from=hifdh' + (new URLSearchParams(location.search).get('step') ? '&step=' + encodeURIComponent(new URLSearchParams(location.search).get('step')!) : '')}>Fiche du verset · comprendre et progresser</Link></div>

            {wordStudy.card}
            </PupitreBottom></Pupitre></div>
            </div>
        </div >
    );
}
