import { useEffect, useState } from 'react';
import { AudioLines, RotateCcw, Volume2 } from 'lucide-react';
import {
    detailedFindingExplanation,
    webCoachDirector,
    type SheikhDirectorSnapshot,
} from '../../lib/webCoachVoiceDirector';
import type { PracticeFinding } from './pronunciationFeedback';
import { localizedFindingTitle, type MemoryLang } from './memorizationI18n';
import { highlightTargetLetter } from './CoachCorrectionSheet';
import './WebSheikhStage.css';

export function WebSheikhStage({
    lang,
    onChangeLang,
    finding,
    wordText,
    uncertainText,
    userClipUrl,
    onCompare,
    onReplay,
    onRetry,
    onSkip,
    canRetry,
}: {
    lang: MemoryLang;
    onChangeLang: (l: MemoryLang) => void;
    finding?: PracticeFinding | null;
    wordText?: string;
    uncertainText?: string;
    userClipUrl?: string;
    onCompare?: () => void;
    onReplay?: () => void;
    onRetry?: () => void;
    onSkip?: () => void;
    canRetry?: boolean;
}) {
    const [snap, setSnap] = useState<SheikhDirectorSnapshot>({ speaking: false, mouthOpenness: 0, subtitle: '' });

    useEffect(() => webCoachDirector.subscribe(setSnap), []);

    const isTajwid = finding && (finding.kind === 'madd' || finding.kind === 'qalqalah' || finding.kind === 'shadda');
    const speakOpacity = snap.speaking ? Math.min(1, Math.max(0, (snap.mouthOpenness - 0.06) * 1.25)) : 0;
    const haloScale = snap.speaking ? 1 + snap.mouthOpenness * 0.11 : 1;

    return (
        <div className="web-sheikh-stage" aria-label="Sheikh virtuel">
            {/* Compact FR / EN / AR voice selector */}
            <div className="web-sheikh-lang-pill" role="group" aria-label="Langue du Sheikh">
                {(['fr', 'en', 'ar'] as const).map(code => (
                    <button
                        key={code}
                        type="button"
                        className={lang === code ? 'is-active' : undefined}
                        onClick={() => onChangeLang(code)}
                    >
                        {code.toUpperCase()}
                    </button>
                ))}
            </div>

            <div className="web-sheikh-portrait-wrap">
                <div
                    className={`web-sheikh-halo${snap.speaking ? ' is-speaking' : ''}`}
                    style={{ transform: `scale(${haloScale.toFixed(3)})` }}
                />
                <div className="web-sheikh-circle">
                    <img
                        src="/coach-assets/sheikh_rest.jpg"
                        alt="Sheikh virtuel"
                        className="web-sheikh-img"
                        draggable={false}
                    />
                    <img
                        src="/coach-assets/sheikh_speak.jpg"
                        alt=""
                        aria-hidden="true"
                        className="web-sheikh-img web-sheikh-img-speak"
                        style={{ opacity: speakOpacity }}
                        draggable={false}
                    />
                </div>
            </div>

            {!finding && snap.subtitle && (
                <p className="web-sheikh-subtitle">{snap.subtitle}</p>
            )}

            {finding && (
                <div className={`web-sheikh-banner${isTajwid ? ' is-tajwid' : ''}`} role="status">
                    <div className="web-sheikh-banner-info">
                        <div className="web-sheikh-banner-head">
                            <span>{uncertainText || localizedFindingTitle(finding, lang)}</span>
                            {wordText && (
                                <span className="web-sheikh-banner-word" lang="ar" dir="rtl">
                                    {finding.kind === 'word' || uncertainText ? wordText :
                                        highlightTargetLetter(wordText, finding.letter, isTajwid ? 'ql-letter-tajwid' : 'ql-letter-lahn')}
                                </span>
                            )}
                        </div>
                        <p className="web-sheikh-banner-desc">
                            {uncertainText ? null : detailedFindingExplanation(finding, wordText || '', lang)}
                        </p>
                    </div>
                    <div className="web-sheikh-banner-actions">
                        {userClipUrl && onCompare && (
                            <button
                                type="button"
                                className="web-sheikh-btn"
                                onClick={onCompare}
                                title="Comparer ta voix et le récitateur"
                            >
                                <AudioLines size={13} />
                                <span>A/B</span>
                            </button>
                        )}
                        {onReplay && (
                            <button
                                type="button"
                                className="web-sheikh-btn is-icon"
                                onClick={onReplay}
                                aria-label="Réécouter le mot"
                                title="Réécouter"
                            >
                                <Volume2 size={14} />
                            </button>
                        )}
                        {canRetry && onRetry && (
                            <button
                                type="button"
                                className="web-sheikh-btn is-primary"
                                onClick={onRetry}
                            >
                                <RotateCcw size={12} />
                                <span>Répéter</span>
                            </button>
                        )}
                        {onSkip && (
                            <button type="button" className="web-sheikh-btn" onClick={onSkip}>
                                Passer
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
