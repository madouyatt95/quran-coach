import { useEffect, useId, useState, type ReactNode } from 'react';
import {
    ArrowLeft,
    ArrowRight,
    AudioLines,
    Clock,
    GraduationCap,
    RotateCcw,
    Volume2,
    ChevronDown,
    Square,
} from 'lucide-react';
import type { PracticeFinding } from './pronunciationFeedback';
import { cachedMushafWord } from '../../lib/interactiveMushaf/service';
import { loadFrenchWords } from '../../lib/interactiveMushaf/french';
import { detailedFindingExplanation, frenchGuidance } from '../../lib/webCoachVoiceDirector';
import {
    formatNum,
    localizedFindingLabel,
    type MemoryCopy,
    type MemoryLang,
} from './memorizationI18n';

export type CorrectionTurnPhase =
    | 'model'
    | 'repeat'
    | 'repeat-clearer'
    | 'opening'
    | 'checking'
    | 'retry'
    | 'silent';

interface CoachCorrectionSheetProps {
    lang: MemoryLang;
    dir: 'rtl' | 'ltr';
    copy: MemoryCopy;
    ayah: number;
    wordKey: string;
    attempt: number;
    teacher?: ReactNode;
    words: readonly string[];
    first: number;
    last: number;
    finding: PracticeFinding;
    uncertain?: boolean;
    phase: CorrectionTurnPhase;
    userClipUrl?: string;
    onCompare: () => void;
    onLearner: () => void;
    onStop: () => void;
    onReplay: () => void;
    onRetry: () => void;
    onSkip: () => void;
}

const ARABIC_COMBINING = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/;

/**
 * Highlights the verified occurrence of a base Arabic letter (plus its trailing diacritics)
 * using a plain inline <span> so Arabic cursive joining remains intact.
 */
export function highlightTargetLetter(text: string, letter: string | null | undefined, accentClass: string, occurrence = 0, expectedCount = 1): ReactNode {
    if (!letter) return text;
    const base = [...letter].find(ch => /[\u0621-\u064A\u0671]/.test(ch)) ?? letter;
    // Match Arabic orthographic equivalents (Hamza seats, Ta marbuta, Alif forms)
    const equivalents: Record<string, string[]> = {
        'ء': ['ء', 'أ', 'إ', 'ؤ', 'ئ', 'ٱ'],
        'أ': ['أ', 'ء', 'إ', 'ؤ', 'ئ'],
        'إ': ['إ', 'ء', 'أ', 'ؤ', 'ئ'],
        'ت': ['ت', 'ة'],
        'ه': ['ه', 'ة'],
        'ا': ['ا', 'ى', 'ٰ', 'ٱ'],
        'ي': ['ي', 'ى', 'ئ'],
        'و': ['و', 'ؤ'],
    };
    const candidates = equivalents[base] ?? [base];
    const matches: number[] = [];
    for (let i = 0; i < text.length; i++) {
        if (candidates.includes(text[i])) matches.push(i);
    }
    // Sun letters, silent alif and joined forms do not always map one-to-one.
    // Avoid pointing at the wrong glyph when the mapping is ambiguous.
    if (matches.length !== expectedCount || matches[occurrence] === undefined) return text;
    const idx = matches[occurrence];
    let end = idx + 1;
    while (end < text.length && ARABIC_COMBINING.test(text[end])) {
        end++;
    }
    return (
        <>
            {text.slice(0, idx)}
            <span className={accentClass}>{text.slice(idx, end)}</span>
            {text.slice(end)}
        </>
    );
}

const labels = {
    fr: { voice: 'Ma voix', model: 'Modèle', attempt: 'Essai', details: 'Détail du mot', repeat: 'Répète seulement ce mot' },
    en: { voice: 'My voice', model: 'Reciter', attempt: 'Try', details: 'Word details', repeat: 'Repeat just this word' },
    ar: { voice: 'صوتي', model: 'القارئ', attempt: 'محاولة', details: 'تفاصيل الكلمة', repeat: 'كرّر هذه الكلمة وحدها' },
};

function WordGloss({ wordKey, lang }: { wordKey: string; lang: MemoryLang }) {
    const [phonetic, setPhonetic] = useState('');
    const [meaning, setMeaning] = useState('');
    useEffect(() => {
        let active = true;
        void cachedMushafWord(wordKey).then(word => {
            if (active && word?.transliteration) setPhonetic(word.transliteration);
        });
        if (lang === 'fr') void loadFrenchWords(Number(wordKey.split(':')[0])).then(data => {
            if (active) setMeaning((data[wordKey] ?? '').replace(/^[«\s]+|[»\s]+$/gu, ''));
        }).catch(() => undefined);
        return () => { active = false; };
    }, [wordKey, lang]);
    if (!phonetic && !meaning) return null;
    return <p className="ql-gloss" dir="ltr">{[phonetic, lang === 'fr' && meaning].filter(Boolean).join(' · ')}</p>;
}

export function CoachCorrectionSheet({
    lang,
    dir,
    copy,
    ayah,
    wordKey,
    teacher,
    attempt,
    words,
    first,
    last,
    finding,
    phase,
    uncertain,
    userClipUrl,
    onCompare,
    onLearner,
    onStop,
    onReplay,
    onRetry,
    onSkip,
}: CoachCorrectionSheetProps) {
    const titleId = useId();
    const [expanded, setExpanded] = useState(false);
    const local = labels[lang];
    const isTajwid = finding.kind === 'madd' || finding.kind === 'qalqalah' || finding.kind === 'shadda';
    const busy = phase === 'model' || phase === 'opening' || phase === 'checking';
    const expectedWord = words.slice(Math.max(0, first - 1), last).join(' ');

    // Context window around the flagged word (up to 4 words, matching the reference video strip)
    const contextStart = Math.max(0, first - 2);
    const contextEnd = Math.min(words.length, last + 2);
    const showsVerseEnd = contextEnd >= words.length;

    const headerTitle = uncertain ? copy.correction.promptRepeatClearer : localizedFindingLabel(finding, lang);

    // Tajwid count badge (e.g. 2/4 counts, 1/1 Qalqala)
    let tajwidCountLabel = '';
    if (!uncertain && finding.kind === 'madd' && finding.check === 'madd' && finding.counts?.length === 1 && finding.heard !== undefined) {
        const expectedCount = finding.counts[0];
        const heardCount = finding.heard;
        tajwidCountLabel = copy.correction.maddCount(formatNum(heardCount, lang), formatNum(expectedCount, lang));
    }

    const promptText =
        phase === 'model'
            ? copy.correction.promptListen
            : phase === 'opening'
                ? copy.correction.promptOpening
                : phase === 'checking'
                    ? copy.correction.promptChecking
                    : phase === 'repeat-clearer'
                        ? copy.correction.promptRepeatClearer
                        : phase === 'retry'
                            ? copy.correction.promptWait
                            : phase === 'silent'
                                ? copy.correction.promptSilent
                                : isTajwid
                                    ? copy.correction.promptRepeatTajwid
                                    : local.repeat;

    const targetGlyph = finding.kind !== 'word' ? finding.targetGlyph || finding.letter || undefined : undefined;
    const observedGlyph = finding.kind !== 'word' && finding.check !== 'cons_del' ? finding.observedGlyph || undefined : undefined;
    const isListeningNow = phase === 'repeat' || phase === 'repeat-clearer';
    const guide = uncertain || lang !== 'fr' ? undefined : frenchGuidance(finding, attempt > 0);
    const lens = finding.kind === 'word' || uncertain ? expectedWord :
        highlightTargetLetter(expectedWord, finding.letter, isTajwid ? 'ql-letter-tajwid' : 'ql-letter-lahn',
            finding.letterIndex, finding.letterCount);

    return (
        <section
            className="ql-glass-sheet ql-correction-sheet"
            dir={dir}
            aria-labelledby={titleId}
            data-theme={isTajwid ? 'tajwid' : 'lahn'}
            data-phase={phase}
            data-listening={isListeningNow || undefined}
        >
            <header className="ql-correction-head">
                <div className="ql-correction-title">
                    {isTajwid ? <Clock size={18} aria-hidden /> : <GraduationCap size={19} aria-hidden />}
                    <h2 id={titleId}>{headerTitle}</h2>
                </div>
                <small className="ql-diag-ayah">{copy.correction.ayahBadge(formatNum(ayah, lang))} · {local.attempt} {formatNum(attempt + 1, lang)}</small>
                <button type="button" className="ql-correction-replay-btn" aria-label={copy.stop} onClick={onStop}>
                    <Square size={15} fill="currentColor" />
                </button>
            </header>
            <div className="ql-lens-body">
                {teacher}
                <button className="ql-word-lens" type="button" aria-expanded={expanded}
                    aria-label={local.details + ' · ' + expectedWord} onClick={() => setExpanded(value => !value)}>
                    <strong lang="ar" dir="rtl">{lens}</strong>
                    <ChevronDown size={16} aria-hidden />
                </button>
                <div className="ql-lens-note">
                    {!uncertain && <p className="ql-diag-subtitle">{detailedFindingExplanation(finding, expectedWord, lang)}</p>}
                    {(attempt > 0 || expanded) && guide && <p className="ql-lens-tip">{guide.text}</p>}
                    <WordGloss key={wordKey} wordKey={wordKey} lang={lang} />
                </div>
            </div>

            {expanded && <div className="ql-diag-card" data-theme={isTajwid ? 'tajwid' : 'lahn'}>
                {!uncertain && finding.kind !== 'word' && !isTajwid && targetGlyph && (
                    <div className="ql-diag-compare">
                        <div className="ql-glyph-tile is-correct">
                            <b lang="ar" dir="rtl">{targetGlyph ?? finding.target}</b>
                            <small>{copy.correction.correctLabel}</small>
                        </div>
                        {observedGlyph && <><span className="ql-compare-arrow" aria-hidden="true">
                            {dir === 'rtl' ? <ArrowLeft size={16} /> : <ArrowRight size={16} />}
                        </span>
                        <div className="ql-glyph-tile is-heard">
                            <b lang="ar" dir="rtl">{observedGlyph ?? finding.observed}</b>
                            <small>{copy.correction.heardLabel}</small>
                        </div></>}
                    </div>
                )}

                {!uncertain && finding.kind !== 'word' && isTajwid && (
                    <div className="ql-diag-tajwid-metric">
                        {targetGlyph && (
                            <div className="ql-glyph-tile is-tajwid">
                                <b lang="ar" dir="rtl">{targetGlyph}</b>
                                <small>{copy.correction.soundLabel}</small>
                            </div>
                        )}
                        {tajwidCountLabel && <span className="ql-tajwid-count">{tajwidCountLabel}</span>}
                    </div>
                )}
                <div className="ql-context-strip" dir="rtl" lang="ar">
                    {words.slice(contextStart, contextEnd).map((text, index) => {
                        const pos = contextStart + index + 1;
                        return <span key={pos} className={'ql-context-word' + (pos >= first && pos <= last ? ' is-target' : '')} data-theme={isTajwid ? 'tajwid' : 'lahn'}>{text}</span>;
                    })}
                    {showsVerseEnd && <span className="ql-context-ayah-mark">{formatNum(ayah, 'ar')}</span>}
                </div>
            </div>}

            <div className="ql-lens-audio">
                {userClipUrl && <button type="button" disabled={busy} onClick={onLearner}>
                    <AudioLines size={17} />{local.voice}
                </button>}
                <button type="button" disabled={busy} onClick={onReplay}>
                    <Volume2 size={17} />{local.model}
                </button>
                {userClipUrl && <button type="button" disabled={busy} onClick={onCompare}>
                    {copy.summary.compareVoice}
                </button>}
                <button type="button" disabled={phase === 'opening' || phase === 'checking'} onClick={onSkip}>{copy.correction.skip}</button>
            </div>

            {/* Live animated waveform instruction prompt */}
            <div className="ql-correction-prompt" role="status" data-active={isListeningNow || undefined}>
                <AudioLines size={18} className="ql-wave-icon" aria-hidden="true" />
                <span>{promptText}</span>
            </div>

            {(phase === 'retry' || phase === 'silent') && (
                <button type="button" className="ql-retry-pill" onClick={onRetry}>
                    <RotateCcw size={16} aria-hidden="true" />
                    <span>{copy.correction.retryButton}</span>
                </button>
            )}
        </section>
    );
}
