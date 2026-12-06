import { useId, type ReactNode } from 'react';
import {
    ArrowLeft,
    ArrowRight,
    AudioLines,
    Clock,
    GraduationCap,
    RotateCcw,
    Volume2,
    XCircle,
} from 'lucide-react';
import type { PracticeFinding } from './pronunciationFeedback';
import {
    formatNum,
    localizedFindingLabel,
    localizedFindingTitle,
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
    words: readonly string[];
    first: number;
    last: number;
    finding: PracticeFinding;
    phase: CorrectionTurnPhase;
    userClipUrl?: string;
    onCompare?: () => void;
    onReplay: () => void;
    onRetry: () => void;
    onSkip: () => void;
}

const ARABIC_COMBINING = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/;

/**
 * Highlights the first occurrence of a base Arabic letter (plus its trailing diacritics)
 * using a plain inline <span> so Arabic cursive joining remains intact.
 */
function highlightTargetLetter(text: string, letter: string | null | undefined, accentClass: string): ReactNode {
    if (!letter) return text;
    // Match ta marbuta / ta / ha equivalents too
    const candidates = letter === 'ت' ? ['ت', 'ة'] : letter === 'ه' ? ['ه', 'ة'] : [letter];
    let idx = -1;
    for (const c of candidates) {
        const pos = text.indexOf(c);
        if (pos >= 0) {
            idx = pos;
            break;
        }
    }
    if (idx < 0) return text;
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

export function CoachCorrectionSheet({
    lang,
    dir,
    copy,
    ayah,
    words,
    first,
    last,
    finding,
    phase,
    userClipUrl,
    onCompare,
    onReplay,
    onRetry,
    onSkip,
}: CoachCorrectionSheetProps) {
    const titleId = useId();
    const isTajwid = finding.kind === 'madd' || finding.kind === 'qalqalah' || finding.kind === 'shadda';
    const busy = phase === 'model' || phase === 'opening' || phase === 'checking';
    const expectedWord = words.slice(Math.max(0, first - 1), last).join(' ');

    // Context window around the flagged word (up to 4 words, matching the reference video strip)
    const contextStart = Math.max(0, first - 2);
    const contextEnd = Math.min(words.length, last + 2);
    const showsVerseEnd = contextEnd >= words.length;

    const headerTitle = localizedFindingTitle(finding, lang);
    const errorCategory = localizedFindingLabel(finding, lang);

    // Tajwid-specific detail strings (e.g. Qalqala — not pronounced (0 of 1 counts), Madd — 2 of 4 counts)
    let tajwidSubline = errorCategory;
    let tajwidCountLabel = '';
    if (finding.kind === 'qalqalah') {
        tajwidSubline = copy.correction.qalqalahNotPronounced(formatNum(1, lang));
        tajwidCountLabel = copy.correction.qalqalahCount(formatNum(1, lang));
    } else if (finding.kind === 'madd') {
        const expectedCount = finding.counts?.length ? finding.counts[0] : 4;
        const heardCount = finding.heard ?? 0;
        tajwidSubline = copy.correction.maddDuration(formatNum(heardCount, lang), formatNum(expectedCount, lang));
        tajwidCountLabel = copy.correction.maddCount(formatNum(heardCount, lang), formatNum(expectedCount, lang));
    } else if (finding.kind === 'shadda') {
        tajwidSubline = copy.correction.shaddaWeak;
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
                                    : copy.correction.promptRepeatPart;

    const targetGlyph = finding.kind !== 'word' ? finding.targetGlyph || finding.letter || undefined : undefined;
    const observedGlyph = finding.kind !== 'word' ? finding.observedGlyph || undefined : undefined;
    const isListeningNow = phase === 'repeat' || phase === 'repeat-clearer';

    return (
        <section
            className="ql-glass-sheet ql-correction-sheet"
            dir={dir}
            aria-labelledby={titleId}
            data-theme={isTajwid ? 'tajwid' : 'lahn'}
            data-phase={phase}
            data-listening={isListeningNow || undefined}
        >
            <div className="ql-sheet-glow" aria-hidden="true" />

            <header className="ql-correction-head">
                <div className="ql-correction-title">
                    <span className="ql-correction-head-icon" aria-hidden="true">
                        {isTajwid ? <Clock size={21} strokeWidth={2.2} /> : <GraduationCap size={22} strokeWidth={2.1} />}
                    </span>
                    <h2 id={titleId}>{headerTitle}</h2>
                </div>
                <div className="ql-correction-head-actions">
                    {userClipUrl && onCompare && (
                        <button
                            type="button"
                            className="ql-correction-compare-btn"
                            disabled={busy}
                            onClick={onCompare}
                            aria-label={copy.summary.compareVoice}
                        >
                            <AudioLines size={15} />
                            <span>{copy.summary.compareVoice}</span>
                        </button>
                    )}
                    <button
                        type="button"
                        className="ql-correction-replay-btn"
                        disabled={busy}
                        onClick={onReplay}
                        aria-label={copy.correction.replayWord}
                        title={copy.correction.replayWord}
                    >
                        <Volume2 size={18} />
                    </button>
                </div>
            </header>

            {/* Diagnostic card (rose for Lahn, warm amber for Tajwid) */}
            <div className="ql-diag-card" data-theme={isTajwid ? 'tajwid' : 'lahn'}>
                <div className="ql-diag-top">
                    <div className="ql-diag-word-group">
                        <span className="ql-diag-badge" aria-hidden="true">
                            {isTajwid ? <Clock size={15} strokeWidth={2.3} /> : <XCircle size={16} strokeWidth={2.3} />}
                        </span>
                        <strong className="ql-diag-word" lang="ar" dir="rtl">
                            {expectedWord}
                        </strong>
                    </div>
                    <span className="ql-diag-ayah">{copy.correction.ayahBadge(formatNum(ayah, lang))}</span>
                </div>

                <p className="ql-diag-subtitle">{isTajwid ? tajwidSubline : errorCategory}</p>

                {finding.kind !== 'word' && !isTajwid && (targetGlyph || observedGlyph) && (
                    <div className="ql-diag-compare">
                        <div className="ql-glyph-tile is-correct">
                            <b lang="ar" dir="rtl">{targetGlyph ?? finding.target}</b>
                            <small>{copy.correction.correctLabel}</small>
                        </div>
                        <span className="ql-compare-arrow" aria-hidden="true">
                            {dir === 'rtl' ? <ArrowLeft size={16} /> : <ArrowRight size={16} />}
                        </span>
                        <div className="ql-glyph-tile is-heard">
                            <b lang="ar" dir="rtl">{observedGlyph ?? finding.observed}</b>
                            <small>{copy.correction.heardLabel}</small>
                        </div>
                    </div>
                )}

                {finding.kind !== 'word' && isTajwid && (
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
            </div>

            {/* Zoomed calligraphic word context strip */}
            <div className="ql-context-strip" dir="rtl" lang="ar">
                {words.slice(contextStart, contextEnd).map((wordText, index) => {
                    const pos = contextStart + index + 1;
                    const isTarget = pos >= first && pos <= last;
                    const accentClass = isTajwid ? 'ql-letter-tajwid' : 'ql-letter-lahn';
                    const content =
                        isTarget && finding.kind !== 'word'
                            ? highlightTargetLetter(wordText, finding.letter, accentClass)
                            : wordText;
                    return (
                        <button
                            key={pos}
                            type="button"
                            className={`ql-context-word${isTarget ? ' is-target' : ''}`}
                            data-theme={isTajwid ? 'tajwid' : 'lahn'}
                            onClick={onReplay}
                            aria-label={isTarget ? copy.correction.replayWord : wordText}
                        >
                            {content}
                        </button>
                    );
                })}
                {showsVerseEnd && (
                    <span className="ql-context-ayah-mark" aria-hidden="true">
                        {formatNum(ayah, 'ar')}
                    </span>
                )}
            </div>

            {/* Live animated waveform instruction prompt */}
            <div className="ql-correction-prompt" role="status" data-active={isListeningNow || undefined}>
                <AudioLines size={18} className="ql-wave-icon" aria-hidden="true" />
                <span>{promptText}</span>
            </div>

            {/* Bottom actions */}
            <div className="ql-correction-footer">
                {(phase === 'retry' || phase === 'silent') && (
                    <button type="button" className="ql-retry-pill" onClick={onRetry}>
                        <RotateCcw size={16} aria-hidden="true" />
                        <span>{copy.correction.retryButton}</span>
                    </button>
                )}
                <button
                    type="button"
                    className="ql-skip-pill"
                    disabled={phase === 'opening' || phase === 'checking'}
                    onClick={onSkip}
                >
                    {copy.correction.skip}
                </button>
            </div>
        </section>
    );
}
