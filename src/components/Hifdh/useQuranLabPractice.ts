import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { observeOmissions } from './tilawaOmissions';
import { vocalizedOmission } from './hifdhOmission';
import { connectQuranLab, pronunciationAvailable, traceQuranLab, type VoiceModel, type VoiceReference } from './quranLabPracticeEngine';
import { useAudioPlayerStore } from '../../stores/audioPlayerStore';
import type { QuranLabDiagnosis, QuranLabPreset } from '../../lib/quranLabFeedback';
import { loadQuranLabAnnotationRow, loadQuranLabAnnotationRows, matchQuranLabAnnotations } from '../../lib/quranLabAnnotations';
import type { QuranLabWorkerInput } from '../../lib/quranLabPracticeWorker';
import { describeFinding, pronunciationProgress, pronunciationReference, type PracticeFinding, type PronunciationFinding } from './pronunciationFeedback';
import { nextVerseBoundary, omittedBeforeNextVerse, omittedFinalWordAtTransition, type VerseBoundary } from './pronunciationBoundary';
import { createLivePronunciation, createPronunciationAcoustics, createPronunciationFrameWindow, liveVowelWindows, liveWordOmission, omittedTrailingWordAtSilence, pronunciationOnset, pronunciationSites, remainingPronunciation, strictMultiWordOmission, wordOmission, type PronunciationChunk } from './pronunciationLive';
import { changedLetterOnRepeat, changedVowelOnRepeat, matchRepeatedWord, startsWithJoinedArticle, wordPractice } from './pronunciationWord';
import { createTajwidTimingCoach, isTimingFinding, type TajwidCoachOptions, type TajwidPace } from './pronunciationTiming';
import { recognitionRange } from './localRecallPage';
import { mushafWordCount } from './recallPlayback';
import { alignContinuousStream, buildContinuousTrack, mapRefWordToPrinted, type ContinuousTrack } from './continuousAligner';

type Status = 'idle' | 'preparing' | 'ready' | 'opening' | 'listening' | 'analyzing' | 'correction' | 'done' | 'error';
type TakeEnd = 'silence' | 'limit' | 'manual' | 'complete';
type Take = {
    abort: AbortController;
    session?: Awaited<ReturnType<VoiceModel['listen']>>;
    timer?: ReturnType<typeof setTimeout>;
    scoring?: boolean;
    finish?: (reason: TakeEnd) => Promise<void>;
};
type Correction = { finding: PracticeFinding; prompt: 'listen' | 'repeat' | 'unclear' | 'wait'; holdAfterModel?: boolean; clipUrl?: string; attempt?: number };

function retryPrompt(previous: PracticeFinding, next: PracticeFinding): Correction['prompt'] {
    if (previous.kind === 'word' || next.kind === 'word') return previous.kind === next.kind ? 'repeat' : 'listen';
    // A new substitution at the same site gets its own first cue.
    const sameSound = !['cons_sub','vowel_sub'].includes(next.check) || previous.heard === next.heard;
    return sameSound && previous.check === next.check && previous.unit === next.unit ? 'repeat' : 'listen';
}
type AcceptedWord = { verse: number; word: number };
type StartOptions = {
    experimental?: boolean;
    fromWord?: number;
    printedWord?: number;
    omitUnit?: number;
    skipWordIssue?: boolean;
    repeat?: PracticeFinding;
    repeatPrompt?: Correction['prompt'];
    repeatClipUrl?: string;
    repeatAttempt?: number;
    acceptedWord?: AcceptedWord;
    learnerAcceptedWord?: number;
};
type PracticeState = {
    status: Status;
    error: string;
    preparation: string;
    word: number;
    matchedWord: boolean;
    resumedAt: number;
    completedSuffix: boolean | null;
    passageComplete: boolean;
    matchesPrint: boolean;
    diagnosis: QuranLabDiagnosis | null;
    findings: PronunciationFinding[];
    correction: Correction | null;
    acceptedWord: AcceptedWord | null;
};
const initial: PracticeState = { status: 'idle', error: '', preparation: '', word: 0, matchedWord: false, resumedAt: 1,
    completedSuffix: null, passageComplete: false, matchesPrint: false, diagnosis: null, findings: [], correction: null, acceptedWord: null };
let preparedModel: VoiceModel | undefined;
let activeTake: Take | null = null;
const verseReferences=new Map<string,ReturnType<VoiceModel['reference']>>();
function practiceReference(model:VoiceModel,surah:number,ayah:number) {
    const key=surah+':'+ayah;
    const pending=verseReferences.get(key);
    if(pending)return pending;
    const result=model.reference(surah,ayah).then(value=>{
        if(!value)verseReferences.delete(key);
        return value;
    }).catch(()=>{
        verseReferences.delete(key);
        return null;
    });
    if(verseReferences.size>=160)verseReferences.delete(verseReferences.keys().next().value!);
    verseReferences.set(key,result);
    return result;
}


function failure(code: string) { return Object.assign(new Error(code), { code }); }

function within<T>(promise: Promise<T>, delay: number, timeout: string, signal?: AbortSignal) {
    return new Promise<T>((resolve, reject) => {
        signal?.throwIfAborted();
        function clear() {
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
        }
        const abort = () => { clear(); reject(signal?.reason); };
        const timer = setTimeout(() => { clear(); reject(failure(timeout)); }, delay);
        signal?.addEventListener('abort', abort, { once: true });
        promise.then(value => { clear(); resolve(value); }, error => { clear(); reject(error); });
    });
}

function score(input: QuranLabWorkerInput, signal: AbortSignal) {
    return new Promise<QuranLabDiagnosis>((resolve, reject) => {
        signal.throwIfAborted();
        const worker = new Worker(new URL('../../lib/quranLabPracticeWorker.ts', import.meta.url), { type: 'module' });
        const clear = () => {
            clearTimeout(timeout);
            signal.removeEventListener('abort', abort);
            worker.terminate();
        };
        const abort = () => {
            clear();
            reject(signal.reason);
        };
        const timeout = setTimeout(() => {
            clear();
            resolve({ status: 'insufficient', findings: [], checks: [] });
        }, 30_000);
        signal.addEventListener('abort', abort, { once: true });
        worker.onmessage = (event: MessageEvent<QuranLabDiagnosis>) => {
            clear();
            resolve(event.data);
        };
        worker.onerror = () => {
            clear();
            reject(new Error('Analyse indisponible.'));
        };
        try {
            worker.postMessage(input);
        } catch (error) {
            clear();
            reject(error);
        }
    });
}

function describeFailure(error: unknown) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
    if (error instanceof Error && (error.name==='NotAllowedError' || ('reason' in error && error.reason === 'denied'))) {
        return 'Micro refusé. Autorisez-le dans les réglages pour réessayer.';
    }
    switch (code) {
        case 'connection_timeout': return 'Quran Lab ne répond pas sur cet appareil. Vérifiez la connexion puis réessayez.';
        case 'download_timeout': return 'Le téléchargement du modèle vocal tarde. Réessayez pour le reprendre.';
        case 'model_timeout': return 'Le modèle est téléchargé mais son démarrage a expiré. Réessayez.';
        case 'reference_timeout':
        case 'reference_missing': return 'Le repère vocal de ce verset est indisponible. Réessayez sur ce passage.';
        case 'microphone_timeout': return 'Le micro n’a pas répondu. Vérifiez son autorisation puis réessayez.';
        case 'analysis_timeout': return 'L’analyse a dépassé le délai. Réessayez avec ce verset.';
        case 'session_open': return 'Le micro termine la prise précédente. Réessayez dans un instant.';
        case 'native_key_missing': return 'La clé Quran Lab pour cette version iOS est absente.';
        case 'microphone_denied': return 'Micro refusé. Autorisez-le dans les réglages pour réessayer.';
        case 'microphone_unavailable': return 'Micro indisponible. Vérifiez qu’une autre application ne l’utilise pas.';
        case 'needs_connection':
        case 'download_failed': return 'Quran Lab a besoin d’une connexion pour ouvrir le modèle.';
        case 'invalid_key':
        case 'server_rejected': return 'Quran Lab n’a pas autorisé cette version de Quran Coach.';
        case 'runtime_unsupported': return 'Cette version du navigateur ne prend pas en charge Quran Lab.';
        case 'storage_full': return 'Libérez de l’espace pour télécharger le modèle vocal.';
        case 'interrupted': return 'La récitation a été interrompue. Vous pouvez recommencer.';
        default: return 'L’analyse de prononciation est indisponible. Réessayez.';
    }
}

function release(take: Take) {
    clearTimeout(take.timer);
    take.abort.abort();
    if (activeTake === take) activeTake = null;
    return take.session?.cancel().catch(() => undefined);
}

export function useQuranLabPractice({ surah, ayah: selectedAyah, surahLength, words, printedWordCount, passage, pageSurahs, onSwitchSurah, omissions, timingRules, preset = 'strict', trackOnly = false, nonStop = false, recall, onPassiveFinding, onMistakeClip }: {
    surah: number;
    ayah: number;
    surahLength?: number;
    words: readonly string[];
    printedWordCount: number;
    passage?: {
        end: number;
        verseWords: (ayah: number) => readonly string[];
        onVerse: (ayah: number, resetCursor?: boolean) => void;
    };
    pageSurahs?: ReadonlyArray<{ surah: number; ayah: number }>;
    onSwitchSurah?: (surah: number, ayah: number) => void;
    omissions?: 'normal' | 'strict';
    timingRules?: TajwidCoachOptions;
    preset?: QuranLabPreset;
    trackOnly?: boolean;
    nonStop?: boolean;
    /** Masked Hifdh checks omissions only. Progress is independent of the predictive cursor. */
    recall?: {
        heard: (verse: number, from: number, through: number, printed: boolean) => void;
        rewind: (verse: number, word: number, printed: boolean) => void;
    };
    onPassiveFinding?: (verse: number, finding: PracticeFinding, wordCount: number) => void;
    onMistakeClip?: (verse: number, word: number, clipUrl: string) => void;
}) {
    const [state, setState] = useState(initial);
    const current = useRef<Take | null>(null);
    const preparation = useRef<AbortController | null>(null);
    const tempo = useRef<TajwidPace>({ shortVowels:[], twoCountVowels:[] });
    const displayedVerse = useRef(selectedAyah);
    const available = pronunciationAvailable;

    const pendingResume = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const cancelTake = useCallback(() => {
        clearTimeout(pendingResume.current);
        pendingResume.current = undefined;
        const take = current.current;
        current.current = null;
        if (take) return release(take);
    }, []);

    const cancelCurrent = useCallback(() => {
        preparation.current?.abort();
        preparation.current = null;
        return cancelTake();
    }, [cancelTake]);

    useEffect(() => {
        setState(preparedModel ? { ...initial, status: 'ready' } : initial);
        function suspend() {
            if (document.hidden && (current.current || preparation.current || pendingResume.current !== undefined)) {
                cancelCurrent();
                setState(preparedModel ? { ...initial, status: 'ready' } : initial);
            }
        }
        document.addEventListener('visibilitychange', suspend);
        return () => {
            document.removeEventListener('visibilitychange', suspend);
            cancelCurrent();
        };
    }, [cancelCurrent, surah]);

    useEffect(() => {
        if (displayedVerse.current === selectedAyah) return;
        displayedVerse.current = selectedAyah;
        cancelTake();
        if (!preparation.current) {
            setState(preparedModel ? { ...initial, status: 'ready' } : initial);
        }
    }, [selectedAyah, cancelTake]);

    // Preload phonetic references (current surah window + visible page surahs) and Tajwid annotations
    // as soon as the model is warm, so tapping any recitation mode starts instantaneously.
    useEffect(() => {
        const model = preparedModel;
        if (!model || state.status === 'idle' || state.status === 'preparing') return;
        const abort = new AbortController();
        const endVerse = passage?.end ?? surahLength ?? selectedAyah;
        const limit = Math.min(endVerse, selectedAyah + 14);
        for (let a = selectedAyah; a <= limit; a++) {
            void practiceReference(model, surah, a);
        }
        if (pageSurahs?.length) {
            for (const cand of pageSurahs) {
                if (cand.surah !== surah) void practiceReference(model, cand.surah, cand.ayah);
            }
        }
        if (model.calibration) {
            void loadQuranLabAnnotationRows(surah, abort.signal);
        }
        return () => abort.abort();
    }, [surah, selectedAyah, passage?.end, state.status === 'ready']);

    async function prepare() {
        if (!available || preparation.current || current.current) return;
        if (preparedModel) {
            void practiceReference(preparedModel,surah,selectedAyah);
            setState({ ...initial, status: 'ready' });
            return;
        }
        const operation = new AbortController();
        preparation.current = operation;
        const { signal } = operation;
        const progress = (label: string) => {
            if (!signal.aborted) setState({ ...initial, status: 'preparing', preparation: label });
        };
        progress('Connexion au modèle vocal…');
        try {
            const client = await within(connectQuranLab(), 28_000, 'connection_timeout', signal);
            progress('Téléchargement du modèle vocal…');
            await within(client.download((done,total)=>{
                if (total>0) progress('Téléchargement du modèle vocal · '+Math.min(100,Math.floor(done/total*100))+' %');
            }), 115_000, 'download_timeout', signal);
            progress('Démarrage du modèle sur cet appareil…');
            const model = await within(client.warm(), 35_000, 'model_timeout', signal);
            if (signal.aborted) return;
            preparedModel = model;
            void practiceReference(model,surah,selectedAyah);
            setState({ ...initial, status: 'ready' });
        } catch (error) {
            if (!signal.aborted) setState({ ...initial, status: 'error', error: describeFailure(error) });
        } finally {
            if (preparation.current === operation) preparation.current = null;
        }
    }

    async function examplePhones(verse: number, position: number) {
        if (!preparedModel) return [];
        const reference = await practiceReference(preparedModel,surah,verse);
        if (!reference) return [];
        const word = reference.wordCount === mushafWordCount(surah,verse) ? position : recognitionRange(surah+':'+verse,position)[0];
        const remaining = remainingPronunciation(reference.units,preparedModel.wordBar,word);
        const end = remaining.indexOf(preparedModel.wordBar);
        return end < 0 ? remaining : remaining.slice(0,end);
    }

    async function measureExample(samples: Float32Array, signal: AbortSignal) {
        const model=preparedModel;
        if (!model || current.current || signal.aborted) return [];
        const opening=model.listen(()=>undefined,()=>undefined,signal,8000,true);
        void opening.then(take=>{ if (signal.aborted) void take.cancel().catch(()=>undefined); },()=>undefined);
        const example=await within(opening,1600,'analysis_timeout',signal);
        let finished=false;
        try {
            if (!example.push) return [];
            for (let offset=0;offset<samples.length;offset+=3200) {
                signal.throwIfAborted();
                await example.push(samples.subarray(offset,offset+3200));
            }
            const result=await within(example.finish(),1600,'analysis_timeout',signal);
            finished=true;
            return result.sounds;
        } finally {
            if (!finished) await example.cancel().catch(()=>undefined);
        }
    }

    const verseJaliMistakes = useRef(new Map<number, number>());

    async function start({ experimental = false, fromWord: resumeFrom = 1, printedWord, omitUnit, skipWordIssue, repeat, repeatClipUrl, repeatPrompt = 'listen', repeatAttempt = 0,
        acceptedWord: previousWord, learnerAcceptedWord }: StartOptions = {}, ayah = selectedAyah) {
        if (!available || current.current) return;
        clearTimeout(pendingResume.current);
        pendingResume.current = undefined;
        if (printedWord !== undefined) verseJaliMistakes.current.clear();
        const prepared = preparedModel;
        if (!prepared) { await prepare(); return; }
        const model = prepared;
        if (activeTake) {
            setState(previous => ({ ...previous, status: 'error', error: 'Le micro termine la prise précédente. Réessayez dans un instant.' }));
            return;
        }
        const take: Take = { abort: new AbortController() };
        activeTake = current.current = take;
        const { signal } = take.abort;
        let fromWord = resumeFrom;
        let verse = ayah;
        const lastVerse = passage?.end ?? ayah;
        const usesPassage = lastVerse > ayah;
        let cursor = fromWord;
        let matchedWord = false;
        let matchesPrint = state.matchesPrint;
        let canLocate = true;
        let expectedWordCount = 0;
        let acceptedWord = learnerAcceptedWord !== undefined ? { verse: ayah, word: learnerAcceptedWord } : previousWord ?? null;
        let correction: Correction | null = repeat ? { finding: repeat, prompt:repeatPrompt, clipUrl: repeatClipUrl, attempt: repeatAttempt } : null;
        function update(status: Status, patch: Partial<PracticeState> = {}) {
            if (current.current !== take) return;
            const currentPrintedCount = verse === selectedAyah ? printedWordCount : mushafWordCount(surah, verse);
            const reportedWord = !matchesPrint && expectedWordCount && currentPrintedCount
                ? mapRefWordToPrinted(cursor, expectedWordCount, currentPrintedCount)
                : cursor;
            setState({ ...initial, status, word: reportedWord, matchedWord, resumedAt: fromWord, matchesPrint: matchesPrint || !canLocate, acceptedWord, correction, ...patch });
        }
        function endTake() {
            if (current.current === take) current.current = null;
            release(take);
        }
        function fail(error: unknown) {
            if (signal.aborted) return;
            update('error', { error: describeFailure(error) });
            endTake();
        }

        try {
            update('opening');
            displayedVerse.current = ayah;
            passage?.onVerse(ayah, true);
            const player = useAudioPlayerStore.getState();
            if (player.isPlaying) player.togglePlay();
            window.dispatchEvent(new Event('quran-stop-playback'));

            const lookahead = usesPassage ? practiceReference(model,surah,ayah+1) : Promise.resolve(null);
            if (usesPassage && ayah + 2 <= lastVerse) void practiceReference(model, surah, ayah + 2);
            if (usesPassage && ayah + 3 <= lastVerse) void practiceReference(model, surah, ayah + 3);
            const annotationPack=timingRules?.madd && model.calibration ? loadQuranLabAnnotationRows(surah,signal) : undefined;
            const reference = await within(practiceReference(model, surah, ayah), 8_000, 'reference_timeout', signal);
            if (!reference) throw failure('reference_missing');
            function printedReference(source: VoiceReference, number: number) {
                // The disjoint letters can be separate spoken units on one printed word.
                const count=number===selectedAyah?printedWordCount:mushafWordCount(surah,number);
                return count===1&&source.wordCount>1
                    ? { units:source.units.filter(unit=>unit!==model.wordBar), wordCount:1 } : source;
            }
            let expected = printedReference(reference,ayah);
            expectedWordCount = expected.wordCount;
            let following = await within(lookahead, 8_000, 'reference_timeout', signal).catch(() => null);
            const rows=annotationPack && await within(annotationPack,2500,'reference_timeout',signal).catch(()=>undefined);
            signal.throwIfAborted();
            let annotations=matchQuranLabAnnotations(rows?.[ayah-1],reference.units);
            let pendingReference: Promise<void> | undefined;
            if (usesPassage && !following) throw failure('reference_missing');
            matchesPrint = expected.wordCount === (ayah === selectedAyah ? printedWordCount : mushafWordCount(surah,ayah));
            let verseWords = passage?.verseWords(ayah) ?? words;
            canLocate = matchesPrint || expected.wordCount === verseWords.length;

            // Preload other surahs visible on the same Mushaf page (for automatic lock-on like Alketab!)
            const pageTracks: Array<{ surah: number; ayah: number; track: ContinuousTrack }> = [];
            if (!repeat && onSwitchSurah && pageSurahs?.length) {
                for (const candidate of pageSurahs) {
                    if (candidate.surah === surah) continue;
                    void practiceReference(model, candidate.surah, candidate.ayah).then(ref => {
                        if (!ref || signal.aborted) return;
                        pageTracks.push({
                            surah: candidate.surah,
                            ayah: candidate.ayah,
                            track: buildContinuousTrack([{
                                verse: candidate.ayah,
                                units: ref.units,
                                printedWordCount: mushafWordCount(candidate.surah, candidate.ayah),
                            }], model.wordBar),
                        });
                    });
                }
            }
            if (printedWord !== undefined) {
                if (printedWord > 1 && !canLocate) throw failure('reference_missing');
                fromWord = matchesPrint ? printedWord : recognitionRange(surah + ':' + ayah, printedWord)[0];
                cursor = fromWord;
            }
            if (learnerAcceptedWord === expected.wordCount && fromWord === expected.wordCount + 1) {
                if (usesPassage) {
                    const accepted = acceptedWord ?? undefined;
                    endTake();
                    await start({ experimental, acceptedWord: accepted }, ayah + 1);
                } else {
                    update('done', { completedSuffix: true, passageComplete: true });
                    endTake();
                }
                return;
            }
            if (fromWord > expected.wordCount) throw failure('reference_missing');
            let sites = pronunciationSites(expected.units, model.wordBar);
            const continuing = fromWord > 1 || !!repeat || !!acceptedWord || omitUnit !== undefined;
            const annotationRow = continuing || usesPassage || recall ? Promise.resolve(undefined) : loadQuranLabAnnotationRow(surah, ayah, signal);
            function spelling(word: number) {
                const index = matchesPrint && expected.wordCount !== verseWords.length
                    ? recognitionRange(surah + ':' + verse, word)[0] : word;
                return verseWords[index - 1] ?? '';
            }
            const gate = canLocate && repeat ? wordPractice(sites, repeat, spelling(repeat.word),
                spelling(repeat.word + 1) || passage?.verseWords(verse+1)[0],
                following ? pronunciationSites(following.units,model.wordBar) : undefined, spelling) : null;
            if (repeat && !gate) {
                update('correction', { correction: { finding: repeat, prompt:'wait' }, error:'Le repère vocal de ce mot est indisponible.' });
                endTake();
                return;
            }

            const acoustics = createPronunciationAcoustics();
            const phonemeFrames = createPronunciationFrameWindow();
            if (!repeat && !acceptedWord && !skipWordIssue && omitUnit===undefined) {
                tempo.current={ shortVowels:[], twoCountVowels:[] };
            }
            const timingTarget=repeat && repeat.kind!=='word' && isTimingFinding(repeat) ? repeat : undefined;
            const timing = model.calibration && (timingRules?.madd || timingRules?.qalqalah || timingTarget?.check === 'gemination')
                ? createTajwidTimingCoach(model.calibration,model.context,preset,timingRules ?? {madd:false,qalqalah:false},tempo.current) : undefined;
            const repeatSites = repeat ? sites.filter(site => site.word === repeat.word) : [];
            function segmentAt(word: number, offset = 0, firstHeard?: number, afterMs?: number) {
                const suffix = remainingPronunciation(expected.units, model.wordBar, word);
                const linked = firstHeard !== undefined && spelling(word).startsWith('ٱ') && suffix[0] === 2
                    && suffix[1] >= 31 && suffix[1] <= 33 && suffix[2] === firstHeard;
                const units = linked ? suffix.slice(2) : suffix;
                const scopedSites=sites.filter(site=>site.word>=word).slice(linked ? 2 : 0);
                return {
                    word, offset, afterMs, sites:scopedSites, checkedVowels: new Set<number>(),
                    articleAtStart: startsWithJoinedArticle(suffix, spelling(word)),
                    reference: pronunciationReference(units, model.wordBar),
                    detect: canLocate && !recall ? createLivePronunciation(scopedSites,verse===ayah ? omitUnit : undefined,acoustics) : undefined,
                    tajwid: canLocate && !recall ? timing?.follow(scopedSites) : undefined,
                    revealedThrough: word - 1,
                };
            }
            let continuousTrack: ContinuousTrack = buildContinuousTrack([], model.wordBar);
            let nextVerseTrack: ContinuousTrack | null = null;
            let highestTrackIndex = 0;
            function rebuildContinuousTrack() {
                const list = [{
                    verse,
                    units: expected.units,
                    printedWordCount: verse === selectedAyah ? printedWordCount : mushafWordCount(surah, verse),
                    fromWord: segment.word,
                }];
                if (following) {
                    const nextExpected = printedReference(following, verse + 1);
                    const nextInput = {
                        verse: verse + 1,
                        units: nextExpected.units,
                        printedWordCount: mushafWordCount(surah, verse + 1),
                        fromWord: 1,
                    };
                    list.push(nextInput);
                    nextVerseTrack = buildContinuousTrack([nextInput], model.wordBar);
                } else {
                    nextVerseTrack = null;
                }
                continuousTrack = buildContinuousTrack(list, model.wordBar);
                highestTrackIndex = 0;
            }
            let segment = segmentAt(fromWord);
            rebuildContinuousTrack();
            function reportPrefix(through: number, finding?: PracticeFinding) {
                if (!recall || !canLocate || correction || signal.aborted) return;
                const last = Math.min(segment.word + through - 1, finding ? finding.word - 1 : expected.wordCount);
                if (last <= segment.revealedThrough) return;
                recall.heard(verse, segment.revealedThrough + 1, last, matchesPrint);
                segment.revealedThrough = last;
            }
            function soundOffset(sounds: PronunciationChunk['sounds'], settled = sounds.length) {
                let start = segment.offset;
                const allowPrefixSkip = !correction && ((surah !== 1 && verse === 1 && segment.word === 1) || (segment.word > 1 && !!acceptedWord));
                if (segment.afterMs !== undefined) {
                    const byTime = sounds.findIndex(sound => sound.firstMs > segment.afterMs! + 20);
                    start = byTime >= 0 ? byTime : sounds.length;
                    if (allowPrefixSkip && start < sounds.length) {
                        const tailSettled = Math.max(0, settled - start);
                        start += pronunciationOnset(segment.reference, sounds.slice(start), tailSettled, true);
                    }
                } else if (!start) {
                    start = pronunciationOnset(segment.reference, sounds, settled, allowPrefixSkip);
                } else if (allowPrefixSkip && start < sounds.length) {
                    const tailSettled = Math.max(0, settled - start);
                    start += pronunciationOnset(segment.reference, sounds.slice(start), tailSettled, true);
                }
                return segment.articleAtStart && sounds[start]?.id === 2 && sounds[start + 1]?.id === 31 ? start + 2 : start;
            }
            function nextStartsWithWasl() {
                return passage?.verseWords(verse+1)[0]?.startsWith('ٱ') ?? false;
            }
            function boundaryAt(sounds: PronunciationChunk['sounds'], settled: number, offset: number) {
                if (!following) return undefined;
                return nextVerseBoundary(segment.reference, pronunciationReference(following.units,model.wordBar),
                    sounds.slice(offset,settled), nextStartsWithWasl(), acceptedWord?.verse === verse);
            }
            function phoneticFinding(chunk: PronunciationChunk, end: number, endOfVerse: boolean) {
                const first = soundOffset(chunk.sounds,chunk.settled);
                const sounds = chunk.sounds.slice(first,end);
                const finding = segment.detect?.({
                    sounds, settled: Math.max(0, Math.min(chunk.settled-first, sounds.length)), firstFrame: chunk.firstFrame,
                }, segment.word, endOfVerse);
                return finding && describeFinding(finding, sites, model.tokenName);
            }
            function tajwidFinding(chunk: PronunciationChunk, end: number, final = false) {
                if (!segment.tajwid) return undefined;
                const start=soundOffset(chunk.sounds,chunk.settled);
                const sounds=chunk.sounds.slice(start,Math.min(end,chunk.settled)).filter(sound=>sound.id>=2 && sound.id<=37);
                // Deferred tajwid must never block the cursor or mask an
                // omission. An already open repair is checked independently.
                if (!nonStop && (verseJaliMistakes.current.get(verse) ?? 0) >= 2) return;
                const finding=segment.tajwid(sounds,segment.word,annotations,final);
                if (finding && !(verse===ayah && finding.unit===omitUnit)) {
                    return describeFinding(finding,sites,model.tokenName);
                }
            }
            function checkRepeat(sounds: PronunciationChunk['sounds'], first: number, consumed: number, final: boolean) {
                if (!timingTarget) return { checked:true };
                const spoken=sounds.slice(first,consumed).filter(sound=>sound.id>=2 && sound.id<=37);
                const after=sounds.slice(consumed).find(sound=>sound.id>=2 && sound.id<=37);
                return timing?.repeat(repeatSites,spoken,annotations,timingTarget,final,after) ?? { checked:false };
            }
            function repeatVerdict(sounds: PronunciationChunk['sounds'], boundary: boolean, final: boolean) {
                if (!gate || !correction) return { status:'waiting' } as const;
                const { finding }=correction;
                const changed = !recall && boundary && (changedVowelOnRepeat(repeatSites,sounds,finding,acoustics.supports)
                    ?? changedLetterOnRepeat(repeatSites,sounds,finding,acoustics.supports));
                if (changed) {
                    const measured = describeFinding(changed,sites,model.tokenName);
                    measured.correctedLetter = finding.kind === 'letter' && changed.kind === 'haraka' && changed.unit === finding.unit + 1;
                    measured.correctedVowel = changed.check === 'short_to_long' && finding.kind !== 'word' && changed.unit === finding.unit
                        && (finding.kind === 'haraka' || finding.correctedVowel === true);
                    return { status:'repeat', finding:measured } as const;
                }
                const match = matchRepeatedWord(gate,sounds,model.wordBar,boundary);
                if (match.status!=='matched') return match;
                if (match.focus && finding.kind!=='word' && (finding.kind==='letter'||finding.kind==='haraka')
                    && finding.heard!==undefined && finding.heard!==match.focus.id && acoustics.conflicts(match.focus,finding.heard)) {
                    return { status:final?'unclear':'waiting' } as const;
                }
                const rule=checkRepeat(sounds,match.first,match.consumed,final);
                if (rule.finding) return { status:'repeat', finding:describeFinding(rule.finding,sites,model.tokenName) } as const;
                return rule.checked ? match : { status:final?'unclear':'waiting' } as const;
            }
            function liveOmissionLabel() {
                if (canLocate && omissions) return 'Mot omis';
            }
            // A confirmed next-verse onset can look like a substitution at
            // the missing word. Preserve any earlier, independent finding.
            function withVerifiedEnding(issue: PracticeFinding | undefined, sounds: PronunciationChunk['sounds'], settled: number) {
                if (issue && (issue.word < expected.wordCount || (recall && issue.kind === 'word' && issue.incomplete))) return issue;
                return skippedEnding(sounds,settled) ?? issue;
            }
            function skippedEnding(sounds: PronunciationChunk['sounds'], settled: number, minimumOpeningSounds?: number): PracticeFinding | undefined {
                const label = liveOmissionLabel();
                const verified = acceptedWord;
                const afterVerifiedWord = verified?.verse === verse && verified.word + 1 === segment.word;
                if (!following || !label) return;
                const word = expected.wordCount;
                if (skipWordIssue && verse === ayah && word === resumeFrom) return;
                const offset = soundOffset(sounds,settled);
                const afterRepeat = afterVerifiedWord ? {
                    repeatsAtVerseStart: spelling(verified.word) === passage?.verseWords(verse+1)[0],
                } : undefined;
                const nextRef = pronunciationReference(following.units, model.wordBar);
                const slice = sounds.slice(offset, settled);
                if (omittedBeforeNextVerse(segment.reference, nextRef, slice, nextStartsWithWasl(), afterRepeat, minimumOpeningSounds)) {
                    return { kind: 'word', word, label };
                }
                if (minimumOpeningSounds === undefined && omissions === 'strict' && !segment.reference.vowelsOnly && !nextRef.vowelsOnly && nextRef.phonemes.length >= 4) {
                    const heardCons = slice.filter(s => s.id >= 2 && s.id <= 29);
                    const nextOpen = nextRef.phonemes.slice(0, 4);
                    const curPh = segment.reference.phonemes;
                    // Search if the learner jumped straight into the next verse before finishing the last word(s)
                    for (let w = 1; w < segment.reference.wordCount; w++) {
                        const cut = segment.reference.positions.indexOf(w + 1);
                        if (cut < 2 || cut + 4 > heardCons.length) continue;
                        let prefOk = 0;
                        for (let i = 0; i < cut; i++) if (heardCons[i]?.id === curPh[i]) prefOk++;
                        if (cut - prefOk > Math.floor(cut * 0.2)) continue;
                        const matchedNext = nextOpen.every((id, k) => heardCons[cut + k]?.id === id && (heardCons[cut + k]?.confidence ?? 0) >= .84);
                        const differsFromCur = nextOpen.filter((id, k) => id !== curPh[cut + k]).length >= 2;
                        if (matchedNext && differsFromCur) {
                            const skippedWord = segment.word + w;
                            if (skippedWord <= expected.wordCount && !(skipWordIssue && verse === ayah && skippedWord === resumeFrom)) {
                                return { kind: 'word', word: skippedWord, label };
                            }
                        }
                    }
                }
            }
            function endAfter(milliseconds: number) {
                clearTimeout(take.timer);
                take.timer = setTimeout(() => { void take.finish?.('limit'); }, milliseconds);
            }
            function acceptWord(consumed: number, lastMs?: number) {
                if (!repeat) return;
                traceQuranLab(`acceptWord v=${verse} w=${repeat.word} consumed=${consumed} lastMs=${lastMs ?? -1}`);
                // A repaired word must not silence later tajwid checks in this verse.
                verseJaliMistakes.current.delete(verse);
                acceptedWord = { verse, word:repeat.word };
                recall?.heard(verse, repeat.word, repeat.word, matchesPrint);
                correction = null;
                matchedWord = false;
                cursor = Math.min(repeat.word + 1, expected.wordCount);
                fromWord = cursor;
                segment = segmentAt(repeat.word + 1, consumed, undefined, lastMs);
                rebuildContinuousTrack();
                if (!take.scoring) {
                    endAfter(180_000);
                    update('listening');
                }
            }
            function advance(offset: number, firstHeard?: number, resetCursor = false, afterMs?: number) {
                if (!following || !passage) return;
                verse++;
                traceQuranLab(`advance -> v=${verse} offset=${offset} afterMs=${afterMs ?? -1}`);
                annotations=matchQuranLabAnnotations(rows?.[verse-1],following.units);
                expected = printedReference(following,verse);
                expectedWordCount = expected.wordCount;
                following = null;
                verseWords = passage.verseWords(verse);
                matchesPrint = expected.wordCount === mushafWordCount(surah,verse);
                canLocate = matchesPrint || expected.wordCount === verseWords.length;
                sites = pronunciationSites(expected.units,model.wordBar);
                fromWord = cursor = 1;
                matchedWord = false;
                segment = segmentAt(1,offset,firstHeard,afterMs);
                rebuildContinuousTrack();
                displayedVerse.current = verse;
                passage.onVerse(verse,resetCursor || undefined);
                update(take.scoring ? 'analyzing' : 'listening');
                if (verse < lastVerse) {
                    if (verse + 2 <= lastVerse) void practiceReference(model, surah, verse + 2);
                    if (verse + 3 <= lastVerse) void practiceReference(model, surah, verse + 3);
                    pendingReference = within(practiceReference(model,surah,verse+1),8_000,'reference_timeout',signal)
                        .then(next => {
                            if (signal.aborted) return;
                            if (!next) throw failure('reference_missing');
                            following = next;
                            rebuildContinuousTrack();
                            if (latestChunk) readChunk(latestChunk);
                        }).catch(fail);
                }
            }
            const reportedPassive = new Set<string>();
            async function wordClip(finding: PracticeFinding, chunk?: PronunciationChunk) {
                if (!chunk || (!session.extractClip && !model.extractClip)) return;
                const heard = chunk.sounds;
                // A missing word has no audio of its own. On a retry the mic clock starts anew.
                const isolated = !!gate && !!correction;
                const point = finding.kind === 'word' ? undefined : finding.fromMs;
                if (!isolated && point === undefined) return;
                const anchor = heard.findIndex(s => s.id >= 2 && (isolated || s.lastMs >= (point ?? 0)));
                if (anchor < 0) return;
                const wordSites = sites.filter(site => site.word === finding.word);
                const index = finding.kind === 'word' ? 0 : wordSites.findIndex(site => site.unit === finding.unit);
                if (!wordSites.length || (!isolated && index < 0)) return;
                let start = anchor, end = anchor;
                const before = isolated ? 0 : Math.max(0, index - Number(finding.kind !== 'word' && finding.check === 'vowel_del'));
                const after = wordSites.length - before - 1 - Number(!isolated && finding.kind !== 'word' && finding.check === 'vowel_del');
                while (start > 0 && anchor - start < before && heard[start - 1].id !== model.wordBar) start--;
                while (end + 1 < heard.length && end - anchor < after && heard[end + 1].id !== model.wordBar) end++;
                const from = heard[start].firstMs, to = heard[end].lastMs;
                if (to <= from || to - from > 4500) return;
                if (session.extractClip) return session.extractClip(from, to) ?? undefined;
                return await model.extractClip?.(from, to).catch(() => null) ?? undefined;
            }
            function recordPassive(finding: PracticeFinding) {
                const key = `${verse}:${finding.word}:${finding.kind}`;
                if (reportedPassive.has(key)) return;
                reportedPassive.add(key);
                traceQuranLab(`passive v=${verse} w=${finding.word} kind=${finding.kind}`);
                onPassiveFinding?.(verse, finding, expected.wordCount);
                const recordedVerse = verse;
                void wordClip(finding, latestChunk).then(url => {
                    if (url && !signal.aborted) onMistakeClip?.(recordedVerse, finding.word, url);
                });
            }
            async function presentCorrection(finding: PracticeFinding, prompt: Correction['prompt'] = 'listen', holdAfterModel = false, chunk = latestChunk) {
                if (finding.kind === 'word' && finding.incomplete && prompt !== 'wait') prompt = 'unclear';
                const clipUrl = await wordClip(finding, chunk);
                if (signal.aborted || current.current !== take) return;
                traceQuranLab(`correction v=${verse} w=${finding.word} kind=${finding.kind} prompt=${prompt}`);
                fromWord = cursor = finding.word;
                recall?.rewind(verse, finding.word, matchesPrint);
                displayedVerse.current = verse;
                passage?.onVerse(verse, true);
                // Silence and unclear turns are not fresh mistakes. A new finding
                // after the repair starts its own sequence from zero.
                const nextAttempt = correction && prompt !== 'listen'
                    ? repeatAttempt + Number(prompt === 'repeat') : 0;
                if (prompt !== 'unclear' && prompt !== 'wait' && (finding.kind === 'word' || finding.kind === 'letter' || finding.kind === 'haraka')) {
                    verseJaliMistakes.current.set(verse, (verseJaliMistakes.current.get(verse) ?? 0) + 1);
                }
                correction = { finding, prompt:holdAfterModel ? 'wait' : prompt, holdAfterModel, clipUrl, attempt: nextAttempt };
                update('correction');
            }
            async function pauseForCorrection(finding: PracticeFinding, prompt: Correction['prompt'] = 'listen') {
                if (nonStop && !repeat) {
                    recordPassive(finding);
                    return false;
                }
                if (take.scoring || !take.session) return false;
                take.scoring = true;
                try {
                    clearTimeout(take.timer);
                    await within(take.session.cancel(), 5_000, 'analysis_timeout', signal);
                    take.session = undefined;
                    await presentCorrection(finding, prompt);
                    endTake();
                } catch (error) {
                    fail(error);
                }
                return true;
            }

            function omissionFinding(stableSounds: PronunciationChunk['sounds'], finalSilence = false, atBoundary = false): PracticeFinding | undefined {
                const label = liveOmissionLabel();
                if (!label) return;
                const strict = omissions === 'strict';
                const exact = recall && vocalizedOmission(segment.sites, stableSounds, atBoundary);
                const local = (exact && { ...exact, word: exact.word - segment.word + 1 }) ?? wordOmission(segment.reference, stableSounds, {
                    allowClippedJoin: strict,
                    strict,
                    afterRepair: !!acceptedWord,
                }) ?? (liveWordOmission(segment.reference, stableSounds, strict)
                    ?? (strict ? strictMultiWordOmission(segment.reference, stableSounds) : undefined));
                const gap = (matchesPrint && (!local || local.incomplete)
                    ? observer?.find(verse, segment.word, expected.wordCount, segment.reference, stableSounds)
                    : undefined) ?? local;
                if (gap) {
                    const word = segment.word + gap.word - 1;
                    if (word <= expected.wordCount && !(skipWordIssue && verse===ayah && word===resumeFrom)) {
                        return { kind:'word', word, incomplete:gap.incomplete, label:gap.incomplete?'Mot omis ou incomplet':label };
                    }
                }
                if (finalSilence && strict) {
                    const missingLast = omittedTrailingWordAtSilence(segment.reference, stableSounds);
                    if (missingLast !== undefined) {
                        const word = segment.word + missingLast - 1;
                        if (word <= expected.wordCount && !(skipWordIssue && verse===ayah && word===resumeFrom)) {
                            return { kind:'word', word, incomplete:false, label };
                        }
                    }
                }
            }

            let speech = false;
            let ended: 'silence' | 'limit' | undefined;
            let latestChunk: PronunciationChunk | undefined;
            let checkingLiveVowel = false;
            function checkVowelWhileSpeaking(stable: PronunciationChunk['sounds']) {
                if (checkingLiveVowel || !canLocate || !model.calibration) return;
                const checked=segment.checkedVowels;
                const window=liveVowelWindows(segment.sites,stable,checked).find(candidate=>verse!==ayah || candidate.target.unit!==omitUnit);
                if (!window) return;
                const heads=phonemeFrames.range(window.start,window.end,0);
                if (!heads) return;
                checked.add(window.target.unit);
                checkingLiveVowel=true;
                const origin=segment;
                const deadline=AbortSignal.any([signal, AbortSignal.timeout(700)]);
                void score({ units:window.units, liveVowel:1, heads, context:model.context,
                    calibration:model.calibration, preset },deadline).catch(()=>undefined).then(diagnosis=>{
                    checkingLiveVowel=false;
                    if (signal.aborted || take.scoring || segment!==origin) return;
                    const finding=diagnosis?.findings.find(item=>item.unit===1 && (item.check==='vowel_sub'||item.check==='vowel_del'));
                    if (finding) {
                        const {unit,word}=window.target;
                        void pauseForCorrection(describeFinding({...finding,unit,word,fromMs:window.anchorMs + 1,toMs:window.end},sites,model.tokenName));
                    } else if (latestChunk) readChunk(latestChunk);
                });
            }
            function crossBoundary(sounds: PronunciationChunk['sounds'], offset: number, boundary: VerseBoundary): PracticeFinding | undefined {
                const start = offset + boundary.offset;
                advance(start,sounds[start]?.id,boundary.omittedOpening);
                const label = boundary.omittedOpening && liveOmissionLabel();
                if (label) return { kind:'word', word:1, label };
            }
            function readChunk(chunk: PronunciationChunk) {
                if (signal.aborted || take.scoring) return;
                if (latestChunk !== chunk) { acoustics.update(chunk); phonemeFrames.update(chunk); timing?.update(chunk); }
                latestChunk = chunk;
                speech ||= chunk.sounds.length > 0;
                if (!take.session) return;
                if (gate && correction) {
                    const stableSounds = chunk.sounds.slice(0,chunk.settled);
                    const lastSound = chunk.sounds.at(-1);
                    const silenceMs = lastSound && chunk.endMs !== undefined ? chunk.endMs - lastSound.lastMs : 0;
                    const pausedAfterRepeat = silenceMs >= 260;
                    let result = repeatVerdict(stableSounds,pausedAfterRepeat,false);
                    if (result.status === 'waiting' && pausedAfterRepeat && chunk.sounds.length > stableSounds.length) {
                        result = repeatVerdict(chunk.sounds,true,false);
                    }
                    if (result.status === 'repeat') {
                        const next = ('finding' in result ? result.finding : undefined) ?? correction.finding;
                        void pauseForCorrection(next,retryPrompt(correction.finding,next));
                        return;
                    }
                    if (result.status !== 'matched') {
                        if (silenceMs >= 1200) void take.finish?.('silence');
                        return;
                    }
                    const acceptedMs = (pausedAfterRepeat || result.consumed === chunk.sounds.length) && result.consumed > 0
                        ? chunk.sounds[result.consumed - 1]?.lastMs
                        : undefined;
                    acceptWord(result.consumed, acceptedMs);
                }
                if (segment.word > expected.wordCount) {
                    if (following) {
                        advance(segment.offset, chunk.sounds[segment.offset]?.id, false, segment.afterMs);
                    } else {
                        if (verse === lastVerse) void take.finish?.('complete');
                        return;
                    }
                }
                const offset = soundOffset(chunk.sounds,chunk.settled);
                const settled = Math.max(0, chunk.settled - offset);
                const boundary = boundaryAt(chunk.sounds,chunk.settled,offset);
                const end = boundary ? offset + boundary.offset : chunk.sounds.length;
                const remaining = chunk.sounds.slice(offset,end);
                const stableSounds = remaining.slice(0, settled);
                const lastSpokenEarly = remaining.at(-1);
                const pauseMsEarly = lastSpokenEarly && chunk.endMs !== undefined ? chunk.endMs - lastSpokenEarly.lastMs : 0;
                if (!trackOnly && pauseMsEarly < 1050 && skippedEnding(chunk.sounds, chunk.settled, 2)
                    && !skippedEnding(chunk.sounds, chunk.settled)) return;
                // 1. Live Lahn (letter/vowel) & Tajwid FIRST so mispronounced words are NEVER misclassified as "Mot oublié"!
                const liveLahnOrTajwid = trackOnly ? undefined : (phoneticFinding(chunk, end, boundary != null) ?? tajwidFinding(chunk, end));
                const liveOmission = (trackOnly || liveLahnOrTajwid) ? undefined : (omissionFinding(stableSounds, false, !!boundary)
                    ?? (omissions === 'strict' && pauseMsEarly >= 500 && remaining.length > stableSounds.length
                        ? omissionFinding(remaining)
                        : undefined));
                const finding = trackOnly ? undefined : withVerifiedEnding(liveLahnOrTajwid ?? liveOmission,chunk.sounds,chunk.settled);
                const stableProgress = pronunciationProgress(segment.reference, stableSounds.map(sound => sound.id),
                    recall ? { onHeardPrefix: n => reportPrefix(n, finding) } : undefined);
                if (finding) {
                    void pauseForCorrection(finding);
                    if (!nonStop) return;
                }
                const stable = stableProgress.position;
                if (!trackOnly && !recall && canLocate && !boundary?.omittedOpening) checkVowelWhileSpeaking(stableSounds);
                const missingWordBefore = (nextStartInChunk: number): PracticeFinding | undefined => {
                    if (trackOnly || !canLocate || segment.reference.vowelsOnly) return undefined;
                    if (following && !(skipWordIssue && verse === ayah && expected.wordCount === resumeFrom)) {
                        const label = liveOmissionLabel();
                        if (label) {
                            const nextRef = pronunciationReference(following.units, model.wordBar);
                            if (omittedFinalWordAtTransition(
                                segment.reference,
                                nextRef,
                                chunk.sounds.slice(offset, nextStartInChunk),
                                chunk.sounds.slice(nextStartInChunk),
                                nextStartsWithWasl(),
                            )) {
                                return { kind: 'word', word: expected.wordCount, label };
                            }
                        }
                    }
                    if (omissions !== 'strict') return undefined;
                    const fullRef = segment.reference.phonemes;
                    const positions = segment.reference.positions;
                    const relWordCount = segment.reference.wordCount;
                    if (relWordCount < 2 || fullRef.length < 4) return undefined;
                    const preCons = chunk.sounds.slice(offset, nextStartInChunk)
                        .filter(s => s.id >= 2 && s.id <= 29)
                        .map(s => s.id);
                    // Mispronunciation guard: if the learner actually spoke as many consonants as the full verse
                    // (within 1 consonant), NO word was omitted — any mismatch is a pronunciation mistake, not an omission!
                    if (preCons.length >= fullRef.length - 1) return undefined;
                    const lcs = (a: readonly number[], b: readonly number[]) => {
                        const dp = new Array<number>(b.length + 1).fill(0);
                        for (let i = 1; i <= a.length; i++) {
                            let prev = 0;
                            for (let j = 1; j <= b.length; j++) {
                                const temp = dp[j];
                                dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
                                prev = temp;
                            }
                        }
                        return dp[b.length];
                    };
                    const fullLcs = lcs(preCons, fullRef);
                    const consonantShortfall = fullRef.length - preCons.length;
                    for (let relW = 1; relW <= relWordCount; relW++) {
                        const actualWord = segment.word + relW - 1;
                        if (actualWord > expected.wordCount) break;
                        if (skipWordIssue && verse === ayah && actualWord === resumeFrom) continue;
                        const startIdx = positions.indexOf(relW);
                        if (startIdx < 0) continue;
                        let endIdx = fullRef.length;
                        for (let nextW = relW + 1; nextW <= relWordCount; nextW++) {
                            const nextStart = positions.indexOf(nextW);
                            if (nextStart >= 0) {
                                endIdx = nextStart;
                                break;
                            }
                        }
                        const wordLen = endIdx - startIdx;
                        if (wordLen < 2) continue;
                        if (consonantShortfall < Math.max(2, wordLen - 1)) continue;
                        const withoutWord = [...fullRef.slice(0, startIdx), ...fullRef.slice(endIdx)];
                        const marginal = fullLcs - lcs(preCons, withoutWord);
                        if (marginal === 0) {
                            return { kind: 'word', word: actualWord, label: 'Mot omis' };
                        }
                    }
                    return undefined;
                };
                if (boundary != null) {
                    if (!trackOnly && checkingLiveVowel && !boundary.omittedOpening) return;
                    const boundaryEnd = offset + boundary.offset;
                    const boundaryIssue = trackOnly
                        ? undefined
                        : (phoneticFinding(chunk, boundaryEnd, true)
                            ?? tajwidFinding(chunk, boundaryEnd, true)
                            ?? missingWordBefore(boundaryEnd));
                    if (boundaryIssue) {
                        void pauseForCorrection(boundaryIssue);
                        if (!nonStop) return;
                    }
                    const opening = crossBoundary(chunk.sounds,offset,boundary);
                    if (!trackOnly && opening) {
                        void pauseForCorrection(opening);
                        if (nonStop) readChunk(chunk);
                    } else readChunk(chunk);
                    return;
                }

                const edgeConfidence = trackOnly ? 0.42 : 0.55;
                const undecided = remaining.slice(settled).filter(sound => sound.confidence == null || sound.confidence >= edgeConfidence);
                const liveSounds = undecided.length ? [...stableSounds, ...undecided] : stableSounds;
                const lastSpoken = remaining.at(-1);
                const pauseMs = lastSpoken && chunk.endMs !== undefined ? chunk.endMs - lastSpoken.lastMs : 0;

                // Continuous multi-verse DP alignment: resilient to human mic confidence (0.50+),
                // short waqf-clipped verses, Basmala, post-correction re-reads, and seamless verse boundaries.
                const baseOffset = segment.afterMs !== undefined
                    ? (() => {
                        const idx = chunk.sounds.findIndex(s => s.firstMs > segment.afterMs! + 20);
                        return idx >= 0 ? idx : chunk.sounds.length;
                    })()
                    : segment.offset;
                const streamSlice = chunk.sounds.slice(baseOffset);
                const allowFreeStart = !recall && !correction && ((surah !== 1 && verse === 1 && segment.word === 1) || (segment.word > 1 && !!acceptedWord) || trackOnly);
                const aligned = streamSlice.length
                    ? alignContinuousStream(continuousTrack, streamSlice, {
                        allowFreeStart,
                        minConfidence: trackOnly ? 0.42 : 0.48,
                        pauseMs,
                        minTrackIndex: highestTrackIndex,
                    })
                    : null;

                // Multi-surah page auto-detection: if nothing matched the active surah yet,
                // check if the user started reciting another surah visible on the same Mushaf page!
                if (!matchedWord && !repeat && !correction && !aligned && onSwitchSurah && pageTracks.length > 0) {
                    const spokenConsCount = chunk.sounds.filter(s => s.id >= 2 && s.id <= 29 && (s.confidence ?? 0.9) >= 0.5).length;
                    if (spokenConsCount >= 4) {
                        for (const candidate of pageTracks) {
                            const hit = alignContinuousStream(candidate.track, chunk.sounds, {
                                allowFreeStart: true,
                                minConfidence: 0.5,
                                pauseMs,
                            });
                            if (hit && hit.quality >= 0.8 && hit.trackIndex >= 3) {
                                traceQuranLab(`autoSwitchSurah ${surah} -> ${candidate.surah}:${candidate.ayah}`);
                                take.scoring = true;
                                endTake();
                                onSwitchSurah(candidate.surah, candidate.ayah);
                                return;
                            }
                        }
                    }
                }

                // Seamless continuous verse boundary transition when DP aligner has clearly entered verse + 1
                const nextTrackRange = aligned && aligned.verse === verse + 1 ? continuousTrack.verseRanges.get(verse + 1) : undefined;
                const nextVerseMatchedCons = nextTrackRange ? aligned!.trackIndex - nextTrackRange.start + 1 : 0;
                const advanceToNextAt = (nextStartInChunk: number) => {
                    const finalIssue = trackOnly
                        ? undefined
                        : (withVerifiedEnding(phoneticFinding(chunk, nextStartInChunk, true)
                            ?? tajwidFinding(chunk, nextStartInChunk, true)
                            ?? omissionFinding(chunk.sounds.slice(offset, nextStartInChunk), false, true),chunk.sounds,chunk.settled)
                            ?? missingWordBefore(nextStartInChunk));
                    if (finalIssue) {
                        void pauseForCorrection(finalIssue);
                        if (!nonStop) return;
                    }
                    advance(nextStartInChunk, chunk.sounds[nextStartInChunk]?.id);
                    readChunk(chunk);
                };
                if (usesPassage && following && aligned && aligned.verse === verse + 1 && nextVerseMatchedCons >= (trackOnly ? 2 : 3)) {
                    advanceToNextAt(baseOffset + aligned.verseSoundOffset);
                    return;
                }
                // Fast-cadence (Hadr) & real-voice safety net: once near the end of the current verse
                // (or past its consonant length), directly lock onto the next verse opening even if
                // fast co-articulation or a soft waqf consonant lowered the earlier verse's global score.
                if (usesPassage && following && nextVerseTrack && !correction && streamSlice.length >= 6) {
                    const nearEnd = cursor >= Math.max(1, expected.wordCount - 1)
                        || streamSlice.filter(s => s.id >= 2 && s.id <= 29).length >= Math.max(4, segment.reference.phonemes.length);
                    if (nearEnd) {
                        const directNext = alignContinuousStream(nextVerseTrack, streamSlice, {
                            allowFreeStart: true,
                            minConfidence: trackOnly ? 0.42 : 0.48,
                            pauseMs,
                        });
                        const minDirectCons = trackOnly ? 2 : 3;
                        if (directNext && directNext.trackIndex >= minDirectCons && directNext.quality >= 0.78 && directNext.onsetSoundIndex > 0) {
                            advanceToNextAt(baseOffset + directNext.onsetSoundIndex);
                            return;
                        }
                    }
                }

                const trackOpts = trackOnly ? { forgiving: true, minWord: Math.max(1, cursor - segment.word + 1) } : undefined;
                const fullProgress = liveSounds.length > stableSounds.length
                    ? pronunciationProgress(segment.reference, liveSounds.map(sound => sound.id), trackOpts)
                    : (trackOnly && !stableProgress.position
                        ? pronunciationProgress(segment.reference, stableSounds.map(sound => sound.id), trackOpts)
                        : stableProgress);
                const alignedWordPos = aligned && aligned.verse === verse ? (aligned.word - segment.word + 1) : 0;
                if (aligned && aligned.verse === verse && aligned.trackIndex > highestTrackIndex) {
                    highestTrackIndex = aligned.trackIndex;
                }
                const current = Math.max(fullProgress.position, alignedWordPos);
                const position = trackOnly
                    ? Math.max(stable, current)
                    : (current > stable ? Math.min(current, Math.max(stable + 2, alignedWordPos)) : stable);
                const word = segment.word + position - 1;
                if (position && (!matchedWord || word > cursor)) {
                    cursor = Math.max(cursor, word);
                    matchedWord = true;
                    traceQuranLab(`track v=${verse} w=${cursor}/${expected.wordCount} stable=${stable}/${expected.wordCount} complete=${stableProgress.complete}`);
                    update('listening');
                }
                const refPh = segment.reference.phonemes;
                const liveCons = liveSounds.filter(sound => segment.reference.vowelsOnly ? (sound.id >= 31 && sound.id <= 36) : (sound.id >= 2 && sound.id <= 29));
                // At waqf on a verse ending in a consonant cluster (e.g. وَٱلْعَصْرِ -> صْ رْ),
                // the final unvoiced consonant can be soft/dropped even though the verse is finished.
                const waqfAlmostComplete = !segment.reference.vowelsOnly && refPh.length >= 4
                    && cursor >= expected.wordCount && pauseMs >= 460
                    && liveCons.length >= refPh.length - 1 && liveCons.length <= refPh.length + 1
                    && liveCons[liveCons.length - 1]?.id === refPh[refPh.length - 2]
                    && refPh.slice(0, -1).filter((id, idx) => liveCons[idx]?.id === id).length >= refPh.length - 2;
                const alignedComplete = !!aligned && aligned.verse === verse && aligned.verseComplete;
                const finalWordMissingNow = !trackOnly && omissions === 'strict' && cursor >= expected.wordCount
                    ? missingWordBefore(end)?.word === expected.wordCount
                    : false;
                const endWordPaused = cursor >= expected.wordCount && pauseMs >= (trackOnly ? 260 : 480)
                    && !finalWordMissingNow
                    && (!aligned || (aligned.verse === verse && aligned.word >= expected.wordCount));
                const verseFinished = stableProgress.complete || fullProgress.complete || waqfAlmostComplete || alignedComplete || endWordPaused;
                const pauseThreshold = trackOnly ? 160 : (stableProgress.complete ? 300 : 400);
                if ((usesPassage || recall) && verseFinished && (trackOnly || !checkingLiveVowel || endWordPaused)) {
                    if (following && pauseMs >= pauseThreshold && lastSpoken) {
                        const endChunk = remaining.length > stableSounds.length
                            ? { ...chunk, settled: chunk.sounds.length }
                            : chunk;
                        const finalIssue = trackOnly
                            ? undefined
                            : (phoneticFinding(endChunk, end, true)
                                ?? tajwidFinding(chunk, end, true)
                                ?? omissionFinding(remaining)
                                ?? missingWordBefore(end));
                        if (finalIssue) {
                            void pauseForCorrection(finalIssue);
                            if (!nonStop) return;
                        }
                        advance(chunk.sounds.length, undefined, false, lastSpoken.lastMs);
                        return;
                    }
                    if (following && verseFinished) {
                        const scanSounds = trackOnly ? liveSounds : (stableProgress.complete ? stableSounds : liveSounds);
                        const expectedCount = segment.reference.phonemes.length;
                        const relevant = (id: number) => segment.reference.vowelsOnly ? id >= 31 && id <= 36 : id >= 2 && id <= 29;
                        let seen = 0;
                        let splitAt = -1;
                        for (let i = 0; i < scanSounds.length; i++) {
                            if (relevant(scanSounds[i].id)) {
                                seen++;
                                if (seen === expectedCount) {
                                    splitAt = i + 1;
                                    break;
                                }
                            }
                        }
                        const minTrailing = trackOnly ? 2 : 3;
                        if (splitAt > 0 && scanSounds.length - splitAt >= minTrailing) {
                            const trailing = scanSounds.slice(splitAt).map(sound => sound.id);
                            const nextRef = pronunciationReference(following.units, model.wordBar);
                            if (pronunciationProgress(nextRef, trailing, trackOnly ? { forgiving: true } : undefined).position >= 1) {
                                const finalIssue = trackOnly ? undefined : (phoneticFinding(chunk, offset + splitAt, true) ?? tajwidFinding(chunk, offset + splitAt, true) ?? missingWordBefore(offset + splitAt));
                                if (finalIssue) {
                                    void pauseForCorrection(finalIssue);
                                    if (!nonStop) return;
                                }
                                advance(offset + splitAt, chunk.sounds[offset + splitAt]?.id);
                                readChunk(chunk);
                                return;
                            }
                        }
                    }
                    if (!following && verse === lastVerse && pauseMs >= (trackOnly ? 550 : 900)) {
                        const finalIssue = trackOnly ? undefined : (phoneticFinding(chunk, end, true) ?? tajwidFinding(chunk, end, true) ?? missingWordBefore(end));
                        if (finalIssue) {
                            void pauseForCorrection(finalIssue);
                            if (!nonStop) return;
                        }
                        void take.finish?.('complete');
                        return;
                    }
                }
            }

            // Tilawa can finish after the last Quran Lab packet. Recheck that
            // packet without moving the cursor or reopening a completed take.
            function checkLateOmission() {
                const chunk = latestChunk;
                if (!chunk || !take.session || !matchesPrint || correction || take.scoring || signal.aborted) return;
                const start = soundOffset(chunk.sounds, chunk.settled);
                const stable = chunk.sounds.slice(start, chunk.settled);
                const gap = observer?.find(verse, segment.word, expected.wordCount, segment.reference, stable);
                if (!gap) return;
                const word = segment.word + gap.word - 1;
                if (skipWordIssue && verse === ayah && word === resumeFrom) return;
                void pauseForCorrection({ kind: 'word', word, label: 'Mot omis' });
            }
            const observer = !trackOnly && omissions === 'strict' && Capacitor.getPlatform() === 'web'
                ? observeOmissions({ surah, fromAyah: ayah, toAyah: lastVerse }, signal, recall ? checkLateOmission : undefined) : undefined;
            const opening = model.listen(readChunk, event => {
                if (signal.aborted || take.scoring) return;
                if (event.type === 'speechStarted') speech = true;
                if (event.type === 'interrupted') fail(failure('interrupted'));
                if (event.type !== 'ended') return;
                if (event.reason === 'error') { fail(event.error ?? failure('interrupted')); return; }
                if (event.reason === 'silence' || event.reason === 'limit') {
                    ended = event.reason;
                    void take.finish?.(ended);
                }
            }, signal, repeat ? 5000 : (usesPassage ? 25000 : 12000), false, !!timing, trackOnly, !trackOnly, observer);
            void opening.then(session => { if (signal.aborted) void session.cancel().catch(() => undefined); }, () => {});
            const session = await within(opening, 18_000, 'microphone_timeout', signal);
            take.session = session;
            signal.throwIfAborted();

            take.finish = async reason => {
                if (take.scoring || signal.aborted) return;
                take.scoring = true;
                clearTimeout(take.timer);
                const wordWasPending = !!gate && !!correction;
                const holdAfterModel = reason === 'manual' && !wordWasPending;
                update('analyzing');
                let continuation: { ayah:number; options:StartOptions } | undefined;
                try {
                    const { sounds, heads } = await within(session.finish(), 22_000, 'analysis_timeout', signal);
                    take.session = undefined;
                    const finalChunk = { sounds, settled: sounds.length, firstFrame: 0, early: heads.inter1_log_probs,
                        timing:heads.timing_log_probs, qalqalah:heads.attr_qalqalah, gem:heads.gem };
                    acoustics.update(finalChunk);
                    timing?.update(finalChunk);
                    if (gate && correction) {
                        const result = repeatVerdict(sounds,true,true);
                        if (result.status !== 'matched') {
                            const finding=('finding' in result?result.finding:undefined)??correction.finding;
                            const prompt = result.status === 'repeat' ? retryPrompt(correction.finding,finding)
                                : speech || sounds.length ? 'unclear' : 'wait';
                            await presentCorrection(finding, prompt, false, finalChunk);
                            return;
                        }
                        acceptWord(result.consumed, result.consumed === sounds.length ? sounds[result.consumed - 1]?.lastMs : undefined);
                    }
                    while (!signal.aborted) {
                        if (verse < lastVerse && !following) await pendingReference;
                        signal.throwIfAborted();
                        if (segment.word > expected.wordCount && following) {
                            advance(segment.offset,sounds[segment.offset]?.id,false,segment.afterMs);
                            continue;
                        }
                        const offset = soundOffset(sounds);
                        const boundary = boundaryAt(sounds,sounds.length,offset);
                        const end = boundary ? offset + boundary.offset : sounds.length;
                        const heard = sounds.slice(offset,end);
                        const finding = trackOnly ? undefined : withVerifiedEnding(phoneticFinding(finalChunk, end, true)
                            ?? tajwidFinding(finalChunk, end, true)
                            ?? omissionFinding(heard, !boundary && (reason === 'silence' || reason === 'manual'), !!boundary),sounds,sounds.length);
                        if (recall) pronunciationProgress(segment.reference, heard.map(sound => sound.id), {
                            onHeardPrefix: n => reportPrefix(n, finding),
                        });
                        if (finding) {
                            if (nonStop) {
                                recordPassive(finding);
                            } else {
                                await presentCorrection(finding, 'listen', holdAfterModel);
                                return;
                            }
                        }
                        if (boundary === undefined) break;
                        const opening = crossBoundary(sounds,offset,boundary);
                        if (!trackOnly && opening) {
                            if (nonStop) {
                                recordPassive(opening);
                            } else {
                                await presentCorrection(opening, 'listen', holdAfterModel);
                                return;
                            }
                        }
                    }
                    signal.throwIfAborted();
                    const heard = sounds.slice(soundOffset(sounds)).map(sound => sound.id);
                    const progress = pronunciationProgress(segment.reference, heard);
                    const complete = segment.word > expected.wordCount || progress.complete;
                    if (continuing || usesPassage || recall) {
                        const autoEnded = reason === 'silence' || reason === 'limit' || reason === 'complete';
                        if (!document.hidden && (autoEnded || reason==='manual' && wordWasPending)) {
                            if (complete && verse<lastVerse && autoEnded) {
                                continuation={ ayah:verse+1, options:{ experimental, acceptedWord:acceptedWord??undefined } };
                                return;
                            }
                            if (acceptedWord && !complete) {
                                // On a pause, keep only the prefix that the fresh take confirmed.
                                const remainingSites=sites.filter(site=>site.word>=segment.word);
                                const observed=sounds.slice(soundOffset(sounds)).filter(sound=>sound.id>=2&&sound.id<=37);
                                const lastMatched=observed.findIndex((sound,index)=>sound.id!==remainingSites[index]?.id
                                    || (sound.confidence??0)<.75);
                                const fromWord=remainingSites[lastMatched<0?observed.length:lastMatched]?.word??segment.word;
                                continuation={ ayah:verse, options:{ experimental, fromWord, acceptedWord } };
                                return;
                            }
                            if ((usesPassage || recall) && !complete && autoEnded && !wordWasPending) {
                                const resumeWord = Math.min(expected.wordCount, Math.max(segment.word, recall ? segment.revealedThrough : cursor));
                                continuation={ ayah:verse, options:{ experimental, fromWord:resumeWord, acceptedWord:acceptedWord??undefined } };
                                return;
                            }
                        }
                        cursor = complete ? expected.wordCount : Math.max(cursor, segment.word + progress.position - 1);
                        update('done', { completedSuffix: complete, resumedAt: cursor, passageComplete: !!passage && complete && verse===lastVerse });
                        return;
                    }
                    const row = await within(annotationRow, 8_000, 'analysis_timeout', signal);
                    const calibration = model.calibration;
                    const diagnosis: QuranLabDiagnosis = !speech && !heard.length || !complete
                        ? { status: 'insufficient', findings: [], checks: [] }
                        : calibration
                            ? await score({ units: expected.units, heads, calibration, context: model.context, preset,
                                allowExperimental: experimental, timingRules, annotations: matchQuranLabAnnotations(row, reference.units) }, signal)
                            : { status: 'unsupported', findings: [], checks: [] };
                    const findings = canLocate ? [...diagnosis.findings].sort((a, b) => a.unit - b.unit)
                        .map(finding => describeFinding(finding, sites, model.tokenName)) : [];
                    update('done', { diagnosis: canLocate || diagnosis.status !== 'checked'
                        ? diagnosis : { status: 'insufficient', findings: [], checks: [] }, findings });
                } catch (error) {
                    if (!signal.aborted) update('error', { error: describeFailure(error) });
                } finally {
                    const resume = !signal.aborted ? continuation : undefined;
                    endTake();
                    if (resume) {
                        if (Capacitor.getPlatform() === 'ios') {
                            // Give AVAudioSession a brief beat to settle between native takes.
                            pendingResume.current = setTimeout(() => {
                                pendingResume.current = undefined;
                                if (!document.hidden && !current.current) void start(resume.options, resume.ayah);
                            }, 160);
                        } else {
                            void start(resume.options, resume.ayah);
                        }
                    }
                }
            };
            update('listening');
            endAfter(repeat ? 30_000 : 180_000);
            if (latestChunk) readChunk(latestChunk);
            if (ended) void take.finish(ended);
        } catch (error) {
            fail(error);
        }
    }

    return {
        ...state,
        available,
        ready: !!preparedModel,
        prepare,
        examplePhones,
        measureExample,
        start,
        async replayCorrection() {
            const { correction } = state;
            if (!correction) return;
            await cancelCurrent();
            setState(value => value.correction !== correction ? value : {
                ...value, status:'correction', correction:{ ...correction, prompt:'listen' },
            });
        },
        stop: () => current.current?.finish?.('manual'),
        cancel: () => {
            const closing=cancelCurrent();
            setState(preparedModel ? { ...initial, status: 'ready' } : initial);
            return closing;
        },
    };
}
