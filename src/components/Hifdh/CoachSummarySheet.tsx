import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, AudioLines, BarChart3, Check, CheckCircle2, Clock, Volume2 } from 'lucide-react';
import chapters from '../../lib/interactiveMushaf/chapters.json';
import type { CoachMistake, CoachSessionSummary } from './useCoachSessionStats';
import {
    formatClock,
    formatNum,
    localizedFindingLabel,
    type MemoryCopy,
    type MemoryLang,
} from './memorizationI18n';

interface CoachSummarySheetProps {
    summary: CoachSessionSummary;
    lang: MemoryLang;
    dir: 'rtl' | 'ltr';
    copy: MemoryCopy;
    onDone: () => void;
    onOpenDashboard?: () => void;
    onDismissMistake?: (mistakeId: string) => void;
    onListenMistake: (mistake: CoachMistake) => void;
    onJumpToMistake: (mistake: CoachMistake) => void;
}

function surahTitle(id: number, lang: MemoryLang): string {
    const ch = chapters[id - 1];
    if (!ch) return String(id);
    return lang === 'ar' ? ch.name : ch.latin;
}

export function CoachSummarySheet({
    summary,
    lang,
    dir,
    copy,
    onDone,
    onOpenDashboard,
    onDismissMistake,
    onListenMistake,
    onJumpToMistake,
}: CoachSummarySheetProps) {
    const [showMistakes, setShowMistakes] = useState(false);
    const [comparingId, setComparingId] = useState<string | null>(null);
    const [comparePhase, setComparePhase] = useState<'user' | 'reciter' | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);

    const activeMistakes = summary.mistakes.filter(m => m.status !== 'dismissed');

    function handleCompare(mistake: CoachMistake) {
        if (!mistake.userClipUrl) {
            onListenMistake(mistake);
            return;
        }
        try {
            audioRef.current?.pause();
        } catch {
            // ignore
        }
        const audio = new Audio(mistake.userClipUrl);
        audioRef.current = audio;
        setComparingId(mistake.id);
        setComparePhase('user');
        audio.onended = () => {
            setComparePhase('reciter');
            onListenMistake(mistake);
            setTimeout(() => {
                setComparingId(prev => (prev === mistake.id ? null : prev));
                setComparePhase(null);
            }, 1600);
        };
        audio.onerror = () => {
            setComparingId(null);
            setComparePhase(null);
            onListenMistake(mistake);
        };
        void audio.play().catch(() => {
            setComparingId(null);
            setComparePhase(null);
            onListenMistake(mistake);
        });
    }

    const startName = surahTitle(summary.startSurah, lang);
    const endName = surahTitle(summary.endSurah, lang);
    const rangeLabel =
        summary.startSurah === summary.endSurah
            ? copy.summary.rangeSingle(startName)
            : copy.summary.rangeSpan(startName, endName);

    const gradeTitle =
        summary.accuracyPercent >= 75
            ? copy.summary.gradeExcellent
            : summary.accuracyPercent >= 50
                ? copy.summary.gradeGood
                : copy.summary.gradePractice;

    const gradeSubtitle =
        activeMistakes.length === 0
            ? copy.summary.subtitleZeroErrors
            : summary.correctedCount > 0
                ? copy.summary.subtitleCorrected(formatNum(summary.correctedCount, lang))
                : copy.summary.subtitleNeedsWork(formatNum(activeMistakes.length, lang));

    // SVG circular progress ring geometry
    const radius = 34;
    const circumference = 2 * Math.PI * radius;
    const progressOffset = circumference * (1 - Math.max(0, Math.min(100, summary.accuracyPercent)) / 100);

    const frequentLabel = summary.mostFrequentCheck
        ? `${localizedFindingLabel(summary.mostFrequentCheck.finding, lang)} · ${copy.summary.times(formatNum(summary.mostFrequentCheck.count, lang))}`
        : null;

    return (
        <section
            className="ql-glass-sheet ql-summary-sheet"
            dir={dir}
            aria-label={copy.summary.title}
        >
            <span className="ql-sheet-handle" aria-hidden="true" />

            {!showMistakes ? (
                <>
                    <header className="ql-summary-head">
                        <div className="ql-summary-titles">
                            <h2>{copy.summary.title}</h2>
                            <small>{rangeLabel}</small>
                        </div>
                        <span className="ql-summary-timer">
                            <Clock size={14} aria-hidden="true" />
                            <span>{formatClock(summary.durationSec, lang)}</span>
                        </span>
                    </header>

                    {/* Hero percentage card */}
                    <div className="ql-summary-hero">
                        <div className="ql-score-ring" aria-hidden="true">
                            <svg viewBox="0 0 84 84">
                                <circle className="ql-ring-track" cx="42" cy="42" r={radius} />
                                <circle
                                    className="ql-ring-fill"
                                    cx="42"
                                    cy="42"
                                    r={radius}
                                    strokeDasharray={circumference}
                                    strokeDashoffset={progressOffset}
                                />
                            </svg>
                            <span className="ql-ring-value">
                                {lang === 'ar'
                                    ? `%${formatNum(summary.accuracyPercent, lang)}`
                                    : `${summary.accuracyPercent}%`}
                            </span>
                        </div>
                        <div className="ql-summary-hero-copy">
                            <h3>{gradeTitle}</h3>
                            <p>{gradeSubtitle}</p>
                        </div>
                    </div>

                    {/* 3 metric tiles */}
                    <div className="ql-summary-metrics">
                        <div className="ql-metric-tile is-correct">
                            <strong>{formatNum(summary.correctCount, lang)}</strong>
                            <small>{copy.summary.statCorrect}</small>
                        </div>
                        <div className="ql-metric-tile is-corrected">
                            <strong>{formatNum(summary.correctedCount, lang)}</strong>
                            <small>{copy.summary.statCorrected}</small>
                        </div>
                        <div className="ql-metric-tile is-read">
                            <strong>{formatNum(summary.totalRead, lang)}</strong>
                            <small>{copy.summary.statRead}</small>
                        </div>
                    </div>

                    {/* Most frequent error pill */}
                    {frequentLabel && (
                        <div className="ql-summary-frequent">
                            <span className="ql-frequent-title">{copy.summary.mostFrequent}</span>
                            <span className="ql-frequent-arrow" aria-hidden="true">
                                {dir === 'rtl' ? <ArrowLeft size={14} /> : <ArrowRight size={14} />}
                            </span>
                            <span className="ql-frequent-value">{frequentLabel}</span>
                        </div>
                    )}

                    {/* Bottom action pills */}
                    <div className="ql-summary-actions">
                        <button
                            type="button"
                            className="ql-mistakes-btn"
                            disabled={summary.mistakes.length === 0}
                            onClick={() => setShowMistakes(true)}
                        >
                            <strong>{copy.summary.mistakesButton}</strong>
                            <small>{copy.summary.remarksCount(formatNum(activeMistakes.length, lang))}</small>
                        </button>
                        {onOpenDashboard && (
                            <button
                                type="button"
                                className="ql-dashboard-link-btn"
                                onClick={onOpenDashboard}
                                aria-label={copy.summary.openDashboard}
                            >
                                <BarChart3 size={16} />
                                <span>{copy.summary.openDashboard}</span>
                            </button>
                        )}
                        <button type="button" className="ql-done-btn" onClick={onDone}>
                            {copy.summary.doneButton}
                        </button>
                    </div>
                </>
            ) : (
                <>
                    <header className="ql-summary-head">
                        <div className="ql-summary-titles">
                            <h2>{copy.summary.mistakesListTitle}</h2>
                            <small>{copy.summary.remarksCount(formatNum(activeMistakes.length, lang))}</small>
                        </div>
                        <button
                            type="button"
                            className="ql-back-pill"
                            onClick={() => setShowMistakes(false)}
                        >
                            {copy.summary.backToSummary}
                        </button>
                    </header>

                    <div className="ql-mistakes-list">
                        {summary.mistakes.length === 0 ? (
                            <p className="ql-mistakes-empty">{copy.summary.noMistakes}</p>
                        ) : (
                            summary.mistakes.map(mistake => {
                                const isDismissed = mistake.status === 'dismissed';
                                const isComparing = comparingId === mistake.id;
                                return (
                                    <article
                                        key={mistake.id}
                                        className={`ql-mistake-row${isDismissed ? ' is-dismissed' : ''}`}
                                    >
                                        <div className="ql-mistake-info">
                                            <div className="ql-mistake-word-line">
                                                <strong lang="ar" dir="rtl">{mistake.wordText}</strong>
                                                <span className="ql-mistake-ref">
                                                    {surahTitle(mistake.surah, lang)} · {copy.correction.ayahBadge(formatNum(mistake.ayah, lang))}
                                                </span>
                                            </div>
                                            <small>{localizedFindingLabel(mistake.finding, lang)}</small>
                                            {mistake.status === 'corrected' && (
                                                <span className="ql-mistake-badge is-corrected">
                                                    <CheckCircle2 size={12} aria-hidden="true" />
                                                    {copy.summary.statusCorrected}
                                                </span>
                                            )}
                                            {isDismissed && (
                                                <span className="ql-mistake-badge is-dismissed">
                                                    <Check size={12} aria-hidden="true" />
                                                    {copy.summary.statusDismissed}
                                                </span>
                                            )}
                                        </div>
                                        <div className="ql-mistake-btns">
                                            {mistake.userClipUrl && !isDismissed && (
                                                <button
                                                    type="button"
                                                    className={`ql-mini-btn is-compare${isComparing ? ' is-playing' : ''}`}
                                                    onClick={() => handleCompare(mistake)}
                                                >
                                                    <AudioLines size={14} />
                                                    <span>
                                                        {isComparing
                                                            ? comparePhase === 'user'
                                                                ? copy.summary.playingMyVoice
                                                                : copy.summary.playingReciter
                                                            : copy.summary.compareVoice}
                                                    </span>
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                className="ql-mini-btn"
                                                onClick={() => onListenMistake(mistake)}
                                                aria-label={copy.summary.listenWord}
                                            >
                                                <Volume2 size={15} />
                                                <span>{copy.summary.listenWord}</span>
                                            </button>
                                            <button
                                                type="button"
                                                className="ql-mini-btn is-accent"
                                                onClick={() => onJumpToMistake(mistake)}
                                            >
                                                {copy.summary.practiceAgain}
                                            </button>
                                            {onDismissMistake && !isDismissed && (
                                                <button
                                                    type="button"
                                                    className="ql-mini-btn is-dismiss"
                                                    onClick={() => onDismissMistake(mistake.id)}
                                                >
                                                    <Check size={14} />
                                                    <span>{copy.summary.iReadItRight}</span>
                                                </button>
                                            )}
                                        </div>
                                    </article>
                                );
                            })
                        )}
                    </div>

                    <div className="ql-summary-actions">
                        <button type="button" className="ql-done-btn is-full" onClick={onDone}>
                            {copy.summary.doneButton}
                        </button>
                    </div>
                </>
            )}
        </section>
    );
}
