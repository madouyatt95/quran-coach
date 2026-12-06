import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { connectQuranLab, pronunciationAvailable, traceQuranLab, type VoiceModel, type VoiceReference } from './quranLabPracticeEngine';
import { useAudioPlayerStore } from '../../stores/audioPlayerStore';
import type { QuranLabDiagnosis, QuranLabPreset } from '../../lib/quranLabFeedback';
import { loadQuranLabAnnotationRow, loadQuranLabAnnotationRows, matchQuranLabAnnotations } from '../../lib/quranLabAnnotations';
import type { QuranLabWorkerInput } from '../../lib/quranLabPracticeWorker';
import { describeFinding, pronunciationProgress, pronunciationReference, type PracticeFinding, type PronunciationFinding } from './pronunciationFeedback';
import { nextVerseBoundary, omittedBeforeNextVerse, type VerseBoundary } from './pronunciationBoundary';
import { createLivePronunciation, createPronunciationAcoustics, createPronunciationFrameWindow, liveVowelWindows, liveWordOmission, pronunciationOnset, pronunciationSites, remainingPronunciation, strictMultiWordOmission, type PronunciationChunk } from './pronunciationLive';
import { matchRepeatedWord, startsWithJoinedArticle, wordPractice } from './pronunciationWord';
import { createTajwidTimingCoach, isTimingFinding, type TajwidCoachOptions, type TajwidPace } from './pronunciationTiming';
import { recognitionRange } from './localRecallPage';
import { mushafWordCount } from './recallPlayback';

type Status = 'idle' | 'preparing' | 'ready' | 'opening' | 'listening' | 'analyzing' | 'correction' | 'done' | 'error';
type TakeEnd = 'silence' | 'limit' | 'manual' | 'complete';
type Take = {
    abort: AbortController;
    session?: Awaited<ReturnType<VoiceModel['listen']>>;
    timer?: ReturnType<typeof setTimeout>;
    scoring?: boolean;
    finish?: (reason: TakeEnd) => Promise<void>;
};
type Correction = { finding: PracticeFinding; prompt: 'listen' | 'repeat' | 'unclear' | 'wait'; holdAfterModel?: boolean };
type AcceptedWord = { verse: number; word: number };
type StartOptions = {
    experimental?: boolean;
    fromWord?: number;
    printedWord?: number;
    omitUnit?: number;
    skipWordIssue?: boolean;
    repeat?: PracticeFinding;
    repeatPrompt?: Correction['prompt'];
    acceptedWord?: AcceptedWord;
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
    if(verseReferences.size>=48)verseReferences.delete(verseReferences.keys().next().value!);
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

export function useQuranLabPractice({ surah, ayah: selectedAyah, words, printedWordCount, passage, omissions, timingRules, preset = 'strict', trackOnly = false }: {
    surah: number;
    ayah: number;
    words: readonly string[];
    printedWordCount: number;
    passage?: {
        end: number;
        verseWords: (ayah: number) => readonly string[];
        onVerse: (ayah: number, resetCursor?: boolean) => void;
    };
    omissions?: 'normal' | 'strict';
    timingRules?: TajwidCoachOptions;
    preset?: QuranLabPreset;
    trackOnly?: boolean;
}) {
    const [state, setState] = useState(initial);
    const current = useRef<Take | null>(null);
    const preparation = useRef<AbortController | null>(null);
    const tempo = useRef<TajwidPace>({ shortVowels:[], twoCountVowels:[] });
    const displayedVerse = useRef(selectedAyah);
    const available = pronunciationAvailable;

    const cancelTake = useCallback(() => {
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
            if (document.hidden && (current.current || preparation.current)) {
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

    async function start({ experimental = false, fromWord: resumeFrom = 1, printedWord, omitUnit, skipWordIssue, repeat, repeatPrompt = 'listen',
        acceptedWord: previousWord }: StartOptions = {}, ayah = selectedAyah) {
        if (!available || current.current) return;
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
        let acceptedWord = previousWord ?? null;
        let correction: Correction | null = repeat ? { finding: repeat, prompt:repeatPrompt } : null;
        function update(status: Status, patch: Partial<PracticeState> = {}) {
            if (current.current !== take) return;
            setState({ ...initial, status, word: cursor, matchedWord, resumedAt: fromWord, matchesPrint, acceptedWord, correction, ...patch });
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
            let following = await within(lookahead, 8_000, 'reference_timeout', signal);
            const rows=annotationPack && await within(annotationPack,2500,'reference_timeout',signal).catch(()=>undefined);
            signal.throwIfAborted();
            let annotations=matchQuranLabAnnotations(rows?.[ayah-1],reference.units);
            let pendingReference: Promise<void> | undefined;
            if (usesPassage && !following) throw failure('reference_missing');
            matchesPrint = expected.wordCount === (ayah === selectedAyah ? printedWordCount : mushafWordCount(surah,ayah));
            let verseWords = passage?.verseWords(ayah) ?? words;
            let canLocate = matchesPrint || expected.wordCount === verseWords.length;
            if (printedWord !== undefined) {
                if (printedWord > 1 && !canLocate) throw failure('reference_missing');
                fromWord = matchesPrint ? printedWord : recognitionRange(surah + ':' + ayah, printedWord)[0];
                cursor = fromWord;
            }
            if (fromWord > expected.wordCount) throw failure('reference_missing');
            let sites = pronunciationSites(expected.units, model.wordBar);
            const continuing = fromWord > 1 || !!repeat || !!previousWord || omitUnit !== undefined;
            const annotationRow = continuing || usesPassage ? Promise.resolve(undefined) : loadQuranLabAnnotationRow(surah, ayah, signal);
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
            if (!repeat && !previousWord && !skipWordIssue && omitUnit===undefined) {
                tempo.current={ shortVowels:[], twoCountVowels:[] };
            }
            const timing=timingRules && model.calibration && (timingRules.madd || timingRules.qalqalah)
                ? createTajwidTimingCoach(model.calibration,model.context,preset,timingRules,tempo.current) : undefined;
            const timingTarget=repeat && repeat.kind!=='word' && isTimingFinding(repeat) ? repeat : undefined;
            const repeatSites=timingTarget ? sites.filter(site=>site.word===timingTarget.word) : [];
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
                    detect: canLocate ? createLivePronunciation(scopedSites,verse===ayah ? omitUnit : undefined,acoustics) : undefined,
                    tajwid: canLocate ? timing?.follow(scopedSites) : undefined,
                };
            }
            let segment = segmentAt(fromWord);
            function soundOffset(sounds: PronunciationChunk['sounds'], settled = sounds.length) {
                let start = segment.offset;
                if (segment.afterMs !== undefined) {
                    const byTime = sounds.findIndex(sound => sound.firstMs > segment.afterMs! + 20);
                    start = byTime >= 0 ? byTime : sounds.length;
                } else if (!start) {
                    start = pronunciationOnset(segment.reference,sounds,settled);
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
                return finding && describeFinding(finding, sites.map(site=>site.id), model.tokenName);
            }
            function tajwidFinding(chunk: PronunciationChunk, end: number, final = false) {
                if (!segment.tajwid) return undefined;
                const start=soundOffset(chunk.sounds,chunk.settled);
                const sounds=chunk.sounds.slice(start,Math.min(end,chunk.settled)).filter(sound=>sound.id>=2 && sound.id<=37);
                const finding=segment.tajwid(sounds,segment.word,annotations,final);
                if (finding && !(verse===ayah && finding.unit===omitUnit)) {
                    return describeFinding(finding,sites.map(site=>site.id),model.tokenName);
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
                const match = matchRepeatedWord(gate,sounds,model.wordBar,boundary);
                if (match.status!=='matched') return match;
                const { finding }=correction;
                if (match.focus && finding.kind!=='word' && (finding.kind==='letter'||finding.kind==='haraka')
                    && finding.heard!==undefined && finding.heard!==match.focus.id && acoustics.conflicts(match.focus,finding.heard)) {
                    return { status:final?'unclear':'waiting' } as const;
                }
                const rule=checkRepeat(sounds,match.first,match.consumed,final);
                if (rule.finding) return { status:'repeat', finding:describeFinding(rule.finding,sites.map(site=>site.id),model.tokenName) } as const;
                return rule.checked ? match : { status:final?'unclear':'waiting' } as const;
            }
            function liveOmissionLabel() {
                if (canLocate && omissions) return 'Mot omis';
            }
            function skippedEnding(sounds: PronunciationChunk['sounds'], settled: number): PracticeFinding | undefined {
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
                if (omittedBeforeNextVerse(segment.reference, nextRef, slice, nextStartsWithWasl(), afterRepeat)) {
                    return { kind: 'word', word, label };
                }
                if (omissions === 'strict' && !segment.reference.vowelsOnly && !nextRef.vowelsOnly && nextRef.phonemes.length >= 4) {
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
                acceptedWord = { verse, word:repeat.word };
                correction = null;
                matchedWord = false;
                cursor = Math.min(repeat.word + 1, expected.wordCount);
                segment = segmentAt(repeat.word + 1, consumed, undefined, lastMs);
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
                following = null;
                verseWords = passage.verseWords(verse);
                matchesPrint = expected.wordCount === mushafWordCount(surah,verse);
                canLocate = matchesPrint || expected.wordCount === verseWords.length;
                sites = pronunciationSites(expected.units,model.wordBar);
                fromWord = cursor = 1;
                matchedWord = false;
                segment = segmentAt(1,offset,firstHeard,afterMs);
                displayedVerse.current = verse;
                passage.onVerse(verse,resetCursor || undefined);
                update(take.scoring ? 'analyzing' : 'listening');
                if (verse < lastVerse) {
                    if (verse + 2 <= lastVerse) void practiceReference(model, surah, verse + 2);
                    pendingReference = within(practiceReference(model,surah,verse+1),8_000,'reference_timeout',signal)
                        .then(next => {
                            if (signal.aborted) return;
                            if (!next) throw failure('reference_missing');
                            following = next;
                            if (latestChunk) readChunk(latestChunk);
                        }).catch(fail);
                }
            }
            function presentCorrection(finding: PracticeFinding, prompt: Correction['prompt'] = 'listen', holdAfterModel = false) {
                traceQuranLab(`correction v=${verse} w=${finding.word} kind=${finding.kind} prompt=${prompt}`);
                fromWord = cursor = finding.word;
                displayedVerse.current = verse;
                passage?.onVerse(verse, true);
                correction = { finding, prompt:holdAfterModel ? 'wait' : prompt, holdAfterModel };
                update('correction');
            }
            async function pauseForCorrection(finding: PracticeFinding, prompt: Correction['prompt'] = 'listen') {
                if (take.scoring || !take.session) return false;
                take.scoring = true;
                try {
                    clearTimeout(take.timer);
                    await within(take.session.cancel(), 5_000, 'analysis_timeout', signal);
                    take.session = undefined;
                    presentCorrection(finding, prompt);
                    endTake();
                } catch (error) {
                    fail(error);
                }
                return true;
            }

            function omissionFinding(stableSounds: PronunciationChunk['sounds']): PracticeFinding | undefined {
                const label = liveOmissionLabel();
                if (!label) return;
                const gap = liveWordOmission(segment.reference, stableSounds, omissions === 'strict')
                    ?? (omissions === 'strict' ? strictMultiWordOmission(segment.reference, stableSounds) : undefined);
                if (!gap) return;
                const word = segment.word + gap.word - 1;
                if (word <= expected.wordCount && !(skipWordIssue && verse===ayah && word===resumeFrom)) {
                    return { kind:'word', word, label:gap.incomplete?'Mot omis ou incomplet':label };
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
                        void pauseForCorrection(describeFinding({...finding,unit,word},sites.map(site=>site.id),model.tokenName));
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
                    const pausedAfterRepeat = silenceMs >= 480;
                    let result = repeatVerdict(stableSounds,pausedAfterRepeat,false);
                    if (result.status === 'waiting' && pausedAfterRepeat && chunk.sounds.length > stableSounds.length) {
                        result = repeatVerdict(chunk.sounds,true,false);
                    }
                    if (result.status === 'repeat') {
                        void pauseForCorrection(('finding' in result?result.finding:undefined)??correction.finding,'repeat');
                        return;
                    }
                    if (result.status !== 'matched') {
                        if (silenceMs >= 1200) void take.finish?.('silence');
                        return;
                    }
                    const acceptedMs = pausedAfterRepeat && result.consumed === chunk.sounds.length
                        ? chunk.sounds[result.consumed - 1]?.lastMs
                        : undefined;
                    acceptWord(result.consumed, acceptedMs);
                }
                if (segment.word > expected.wordCount) {
                    if (following) advance(segment.offset,chunk.sounds[segment.offset]?.id,false,segment.afterMs);
                    else {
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
                const liveOmission = omissionFinding(stableSounds)
                    ?? (omissions === 'strict' && pauseMsEarly >= 500 && remaining.length > stableSounds.length
                        ? omissionFinding(remaining)
                        : undefined);
                const finding = trackOnly ? undefined : (liveOmission ?? skippedEnding(chunk.sounds,chunk.settled)
                    ?? phoneticFinding(chunk,end,boundary != null) ?? tajwidFinding(chunk,end));
                if (finding) {
                    void pauseForCorrection(finding);
                    return;
                }
                const stableProgress = canLocate ? pronunciationProgress(segment.reference, stableSounds.map(sound => sound.id)) : { position: 0, complete: false };
                const stable = stableProgress.position;
                if (!trackOnly && canLocate && !boundary?.omittedOpening) checkVowelWhileSpeaking(stableSounds);
                if (boundary != null) {
                    if (!trackOnly && checkingLiveVowel && !boundary.omittedOpening) return;
                    const opening = crossBoundary(chunk.sounds,offset,boundary);
                    if (!trackOnly && opening) void pauseForCorrection(opening);
                    else readChunk(chunk);
                    return;
                }
                if (!canLocate) return;

                const undecided = remaining.slice(settled);
                const fullProgress = undecided.some(sound => (sound.confidence ?? 0) >= .85)
                    ? pronunciationProgress(segment.reference, remaining.map(sound => sound.id))
                    : stableProgress;
                const current = fullProgress.position;
                const position = current === stable + 1 ? current : stable;
                const word = segment.word + position - 1;
                if (position && (!matchedWord || word > cursor)) {
                    cursor = Math.max(cursor, word);
                    matchedWord = true;
                    traceQuranLab(`track v=${verse} w=${cursor}/${expected.wordCount} stable=${stable}/${expected.wordCount} complete=${stableProgress.complete}`);
                    update('listening');
                }
                const lastSpoken = remaining.at(-1);
                const pauseMs = lastSpoken && chunk.endMs !== undefined ? chunk.endMs - lastSpoken.lastMs : 0;
                const verseFinished = stableProgress.complete || fullProgress.complete;
                if (usesPassage && verseFinished && !checkingLiveVowel) {
                    if (following && pauseMs >= 450 && lastSpoken) {
                        const endChunk = remaining.length > stableSounds.length
                            ? { ...chunk, settled: chunk.sounds.length }
                            : chunk;
                        const finalIssue = trackOnly
                            ? undefined
                            : (omissionFinding(remaining) ?? phoneticFinding(endChunk, end, true) ?? tajwidFinding(chunk, end, true));
                        if (finalIssue) {
                            void pauseForCorrection(finalIssue);
                            return;
                        }
                        advance(chunk.sounds.length, undefined, false, lastSpoken.lastMs);
                        return;
                    }
                    if (following && stableProgress.complete) {
                        const expectedCount = segment.reference.phonemes.length;
                        const relevant = (id: number) => segment.reference.vowelsOnly ? id >= 31 && id <= 36 : id >= 2 && id <= 29;
                        let seen = 0;
                        let splitAt = -1;
                        for (let i = 0; i < stableSounds.length; i++) {
                            if (relevant(stableSounds[i].id)) {
                                seen++;
                                if (seen === expectedCount) {
                                    splitAt = i + 1;
                                    break;
                                }
                            }
                        }
                        if (splitAt > 0 && stableSounds.length - splitAt >= 3) {
                            const trailing = stableSounds.slice(splitAt).map(sound => sound.id);
                            const nextRef = pronunciationReference(following.units, model.wordBar);
                            if (pronunciationProgress(nextRef, trailing).position >= 1) {
                                const finalIssue = trackOnly ? undefined : tajwidFinding(chunk, offset + splitAt, true);
                                if (finalIssue) {
                                    void pauseForCorrection(finalIssue);
                                    return;
                                }
                                advance(offset + splitAt, chunk.sounds[offset + splitAt]?.id);
                                readChunk(chunk);
                                return;
                            }
                        }
                    }
                    if (!following && verse === lastVerse && pauseMs >= 900) {
                        const finalIssue = trackOnly ? undefined : tajwidFinding(chunk, end, true);
                        if (finalIssue) {
                            void pauseForCorrection(finalIssue);
                            return;
                        }
                        void take.finish?.('complete');
                        return;
                    }
                }
            }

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
            }, signal, repeat || usesPassage ? 8000 : 3500, false, !!timing);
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
                        timing:heads.timing_log_probs, qalqalah:heads.attr_qalqalah };
                    acoustics.update(finalChunk);
                    timing?.update(finalChunk);
                    if (gate && correction) {
                        const result = repeatVerdict(sounds,true,true);
                        if (result.status !== 'matched') {
                            const finding=('finding' in result?result.finding:undefined)??correction.finding;
                            correction={ finding,prompt:result.status==='repeat'?'repeat':speech||sounds.length?'unclear':'wait' };
                            update('correction');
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
                        const finding = trackOnly ? undefined : (omissionFinding(heard) ?? skippedEnding(sounds,sounds.length)
                            ?? phoneticFinding(finalChunk,end,true) ?? tajwidFinding(finalChunk,end,true));
                        if (finding) {
                            presentCorrection(finding, 'listen', holdAfterModel);
                            return;
                        }
                        if (boundary === undefined) break;
                        const opening = crossBoundary(sounds,offset,boundary);
                        if (!trackOnly && opening) {
                            presentCorrection(opening, 'listen', holdAfterModel);
                            return;
                        }
                    }
                    signal.throwIfAborted();
                    const heard = sounds.slice(soundOffset(sounds)).map(sound => sound.id);
                    const progress = pronunciationProgress(segment.reference, heard);
                    const complete = segment.word > expected.wordCount || progress.complete;
                    if (continuing || usesPassage) {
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
                            if (usesPassage && !complete && autoEnded && !wordWasPending) {
                                const resumeWord = Math.min(expected.wordCount, Math.max(segment.word, cursor));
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
                        .map(finding => describeFinding(finding, sites.map(site=>site.id), model.tokenName)) : [];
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
                            setTimeout(() => {
                                if (!current.current) void start(resume.options, resume.ayah);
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
