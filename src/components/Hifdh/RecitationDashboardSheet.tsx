import { useMemo, useState } from 'react';
import {
    AlertCircle,
    ArrowLeft,
    ArrowRight,
    BarChart3,
    BookOpen,
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Clock,
    Play,
    Sparkles,
    Trash2,
    Volume2,
} from 'lucide-react';
import chapters from '../../lib/interactiveMushaf/chapters.json';
import {
    computeRecitationProfile,
    computeRecurringWords,
    computeSurahProgress,
    useCoachHistoryStore,
    type CoachHistoryMode,
    type RecurringWordEntry,
} from '../../stores/coachHistoryStore';
import { useSRSStore } from '../../stores/srsStore';
import {
    formatClock,
    formatNum,
    localizedFindingLabel,
    type MemoryCopy,
    type MemoryLang,
} from './memorizationI18n';

export type DashboardTab = 'profile' | 'words' | 'surahs' | 'sessions';

interface RecitationDashboardSheetProps {
    lang: MemoryLang;
    dir: 'rtl' | 'ltr';
    copy: MemoryCopy;
    initialTab?: DashboardTab;
    onListenWord: (surah: number, ayah: number, word: number) => void;
    onJumpToPassage: (surah: number, ayah: number, word?: number) => void;
}

function surahTitle(id: number, lang: MemoryLang): string {
    const ch = chapters[id - 1];
    if (!ch) return String(id);
    return lang === 'ar' ? ch.name : ch.latin;
}

function modeBadge(mode: CoachHistoryMode, copy: MemoryCopy): string {
    if (mode === 'teacher') return copy.modes.teacher;
    if (mode === 'hifdh') return copy.modes.hifdh;
    if (mode === 'exam') return copy.modes.exam;
    return copy.modes.track;
}

function formatShortDate(ts: number, lang: MemoryLang): string {
    try {
        const locale = lang === 'ar' ? 'ar-SA' : lang === 'en' ? 'en-US' : 'fr-FR';
        return new Intl.DateTimeFormat(locale, {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
        }).format(new Date(ts));
    } catch {
        return new Date(ts).toLocaleDateString();
    }
}

export function RecitationDashboardSheet({
    lang,
    dir,
    copy,
    initialTab = 'profile',
    onListenWord,
    onJumpToPassage,
}: RecitationDashboardSheetProps) {
    const [tab, setTab] = useState<DashboardTab>(initialTab);
    const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);

    const sessions = useCoachHistoryStore(s => s.sessions);
    const dismissMistake = useCoachHistoryStore(s => s.dismissMistake);
    const deleteSession = useCoachHistoryStore(s => s.deleteSession);
    const clearHistory = useCoachHistoryStore(s => s.clearHistory);
    const srsCards = useSRSStore(s => s.cards);

    const profile = useMemo(() => computeRecitationProfile(sessions), [sessions]);
    const recurringWords = useMemo(() => computeRecurringWords(sessions), [sessions]);
    const surahProgress = useMemo(() => computeSurahProgress(sessions, srsCards), [sessions, srsCards]);

    const d = copy.dashboard;
    const totalMinutes = Math.max(profile.totalDurationSec > 0 ? 1 : 0, Math.round(profile.totalDurationSec / 60));

    return (
        <div className="ql-dash" dir={dir}>
            <nav className="ql-dash-tabs" role="tablist" aria-label={d.title}>
                {(
                    [
                        { id: 'profile', label: d.tabProfile, icon: <BarChart3 size={14} /> },
                        { id: 'words', label: d.tabWords, count: recurringWords.length, icon: <AlertCircle size={14} /> },
                        { id: 'surahs', label: d.tabSurahs, count: surahProgress.filter(s => s.status === 'review').length, icon: <BookOpen size={14} /> },
                        { id: 'sessions', label: d.tabSessions, count: sessions.length, icon: <Clock size={14} /> },
                    ] as Array<{ id: DashboardTab; label: string; count?: number; icon: React.ReactNode }>
                ).map(item => (
                    <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={tab === item.id}
                        className={`ql-dash-tab${tab === item.id ? ' is-active' : ''}`}
                        onClick={() => setTab(item.id)}
                    >
                        {item.icon}
                        <span>{item.label}</span>
                        {item.count !== undefined && item.count > 0 && (
                            <em className="ql-dash-tab-badge">{formatNum(item.count, lang)}</em>
                        )}
                    </button>
                ))}
            </nav>

            {tab === 'profile' && (
                <div className="ql-dash-body">
                    {sessions.length === 0 ? (
                        <div className="ql-dash-empty">
                            <BarChart3 size={28} aria-hidden="true" />
                            <strong>{d.emptyTitle}</strong>
                            <p>{d.emptySubtitle}</p>
                        </div>
                    ) : (
                        <>
                            {/* 4 KPI cards */}
                            <div className="ql-dash-kpis">
                                <div className="ql-dash-kpi is-mint">
                                    <strong>
                                        {formatNum(profile.avgAccuracy, lang)}%
                                        {profile.recentTrend !== 0 && (
                                            <em className={`ql-dash-trend${profile.recentTrend > 0 ? ' is-up' : ' is-down'}`}>
                                                {profile.recentTrend > 0 ? '+' : ''}
                                                {formatNum(profile.recentTrend, lang)}
                                            </em>
                                        )}
                                    </strong>
                                    <small>{d.statAccuracy}</small>
                                </div>
                                <div className="ql-dash-kpi">
                                    <strong>{formatNum(profile.totalWords, lang)}</strong>
                                    <small>{d.statWords}</small>
                                </div>
                                <div className="ql-dash-kpi">
                                    <strong>{formatNum(profile.totalSessions, lang)}</strong>
                                    <small>{d.statSessions}</small>
                                </div>
                                <div className="ql-dash-kpi">
                                    <strong>{formatNum(totalMinutes, lang)}</strong>
                                    <small>{d.statMinutes}</small>
                                </div>
                            </div>

                            {/* Letter confusions */}
                            <section className="ql-dash-card">
                                <h3>{d.confusionsTitle}</h3>
                                {profile.letterConfusions.length === 0 ? (
                                    <p className="ql-dash-muted">{d.confusionsEmpty}</p>
                                ) : (
                                    <div className="ql-dash-chip-grid">
                                        {profile.letterConfusions.map(pair => (
                                            <div key={pair.key} className="ql-confusion-chip">
                                                <span className="ql-conf-expected" lang="ar">{pair.expected}</span>
                                                <span className="ql-conf-arrow" aria-hidden="true">
                                                    {dir === 'rtl' ? <ArrowLeft size={12} /> : <ArrowRight size={12} />}
                                                </span>
                                                <span className="ql-conf-heard" lang="ar">{pair.heard}</span>
                                                <em className="ql-conf-count">{d.wordsCount(formatNum(pair.count, lang))}</em>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                {profile.vowelConfusions.length > 0 && (
                                    <>
                                        <h4 className="ql-dash-subhead">{d.vowelConfusionsTitle}</h4>
                                        <div className="ql-dash-chip-grid">
                                            {profile.vowelConfusions.map(pair => (
                                                <div key={pair.key} className="ql-confusion-chip is-vowel">
                                                    <span className="ql-conf-expected">{pair.expected}</span>
                                                    <span className="ql-conf-arrow" aria-hidden="true">
                                                        {dir === 'rtl' ? <ArrowLeft size={12} /> : <ArrowRight size={12} />}
                                                    </span>
                                                    <span className="ql-conf-heard">{pair.heard}</span>
                                                    <em className="ql-conf-count">{d.wordsCount(formatNum(pair.count, lang))}</em>
                                                </div>
                                            ))}
                                        </div>
                                    </>
                                )}
                            </section>

                            {/* Madd balance gauge */}
                            <section className="ql-dash-card">
                                <div className="ql-dash-card-head">
                                    <h3>{d.maddGaugeTitle}</h3>
                                    <small>
                                        {d.maddSummary(
                                            formatNum(profile.maddBalance.shortCount, lang),
                                            formatNum(profile.maddBalance.longCount, lang),
                                        )}
                                    </small>
                                </div>
                                <div className="ql-madd-gauge">
                                    <div className="ql-madd-track">
                                        <span className="ql-madd-sweetspot" />
                                        <span
                                            className="ql-madd-marker"
                                            style={{ left: `${profile.maddBalance.tendencyScore}%` }}
                                        />
                                    </div>
                                    <div className="ql-madd-labels">
                                        <span>{d.maddShort}</span>
                                        <span>{d.maddBalanced}</span>
                                        <span>{d.maddLong}</span>
                                    </div>
                                </div>
                            </section>

                            {/* Omission map */}
                            {profile.omissionMap.total > 0 && (
                                <section className="ql-dash-card">
                                    <div className="ql-dash-card-head">
                                        <h3>{d.omissionsTitle}</h3>
                                        <small>{formatNum(profile.omissionMap.total, lang)}</small>
                                    </div>
                                    <div className="ql-omission-grid">
                                        <div className="ql-omission-pill">
                                            <span>{d.omissionsMemory}</span>
                                            <strong>{formatNum(profile.omissionMap.fromMemory, lang)}</strong>
                                        </div>
                                        <div className="ql-omission-pill">
                                            <span>{d.omissionsReading}</span>
                                            <strong>{formatNum(profile.omissionMap.whileReading, lang)}</strong>
                                        </div>
                                        <div className="ql-omission-pill">
                                            <span>{d.omissionsStart}</span>
                                            <strong>{formatNum(profile.omissionMap.atStart, lang)}</strong>
                                        </div>
                                        <div className="ql-omission-pill">
                                            <span>{d.omissionsMiddle}</span>
                                            <strong>{formatNum(profile.omissionMap.inMiddle, lang)}</strong>
                                        </div>
                                        <div className="ql-omission-pill">
                                            <span>{d.omissionsEnd}</span>
                                            <strong>{formatNum(profile.omissionMap.atEnd, lang)}</strong>
                                        </div>
                                    </div>
                                </section>
                            )}

                            {/* Positive strengths */}
                            {profile.strengths.length > 0 && (
                                <section className="ql-dash-card is-strength">
                                    <h3>
                                        <Sparkles size={14} aria-hidden="true" />
                                        <span>{d.strengthsTitle}</span>
                                    </h3>
                                    <div className="ql-strength-list">
                                        {profile.strengths.map(st => (
                                            <span key={st.key} className="ql-strength-pill">
                                                <CheckCircle2 size={13} aria-hidden="true" />
                                                {d.strengthsItem(d.ruleNames[st.key], formatNum(st.wordsChecked, lang))}
                                            </span>
                                        ))}
                                    </div>
                                </section>
                            )}
                        </>
                    )}
                </div>
            )}

            {tab === 'words' && (
                <div className="ql-dash-body">
                    {recurringWords.length === 0 ? (
                        <div className="ql-dash-empty">
                            <CheckCircle2 size={28} aria-hidden="true" />
                            <p>{d.wordsEmpty}</p>
                        </div>
                    ) : (
                        <div className="ql-dash-list">
                            {recurringWords.slice(0, 40).map((entry: RecurringWordEntry) => (
                                <article key={entry.key} className="ql-dash-row">
                                    <div className="ql-dash-row-main">
                                        <div className="ql-dash-word-head">
                                            <strong lang="ar" dir="rtl">{entry.wordText || '—'}</strong>
                                            <span className="ql-dash-count-pill">
                                                {d.wordsCount(formatNum(entry.count, lang))}
                                            </span>
                                            <span className="ql-dash-ref">
                                                {surahTitle(entry.surah, lang)} · {copy.correction.ayahBadge(formatNum(entry.ayah, lang))}
                                            </span>
                                        </div>
                                        <small>{localizedFindingLabel(entry.lastFinding, lang)}</small>
                                    </div>
                                    <div className="ql-dash-row-actions">
                                        <button
                                            type="button"
                                            className="ql-mini-btn"
                                            onClick={() => onListenWord(entry.surah, entry.ayah, entry.word)}
                                            aria-label={copy.summary.listenWord}
                                        >
                                            <Volume2 size={14} />
                                        </button>
                                        <button
                                            type="button"
                                            className="ql-mini-btn is-accent"
                                            onClick={() => onJumpToPassage(entry.surah, entry.ayah, entry.word)}
                                        >
                                            {copy.summary.practiceAgain}
                                        </button>
                                    </div>
                                </article>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {tab === 'surahs' && (
                <div className="ql-dash-body">
                    {surahProgress.length === 0 ? (
                        <div className="ql-dash-empty">
                            <BookOpen size={28} aria-hidden="true" />
                            <p>{d.surahsEmpty}</p>
                        </div>
                    ) : (
                        <div className="ql-dash-list">
                            {surahProgress.map(item => {
                                const ch = chapters[item.surah - 1];
                                const statusLabel =
                                    item.status === 'review'
                                        ? d.surahStatusReview
                                        : item.status === 'solid'
                                            ? d.surahStatusSolid
                                            : d.surahStatusLearning;
                                const recency =
                                    item.daysSinceLast === null
                                        ? null
                                        : item.daysSinceLast === 0
                                            ? d.surahToday
                                            : d.surahDaysAgo(formatNum(item.daysSinceLast, lang));
                                return (
                                    <article key={item.surah} className={`ql-dash-row ql-surah-row is-${item.status}`}>
                                        <div className="ql-dash-row-main">
                                            <div className="ql-dash-word-head">
                                                <strong className="ql-surah-title">
                                                    {formatNum(item.surah, lang)}. {ch ? (lang === 'ar' ? ch.name : ch.latin) : item.surah}
                                                </strong>
                                                {lang !== 'ar' && ch && (
                                                    <span className="ql-surah-ar" lang="ar">{ch.name}</span>
                                                )}
                                                <span className={`ql-status-pill is-${item.status}`}>{statusLabel}</span>
                                            </div>
                                            <small className="ql-surah-meta">
                                                {item.lastAccuracy !== null && `${formatNum(item.lastAccuracy, lang)}%`}
                                                {item.fragileWordsCount > 0 && ` · ${d.surahFragileWords(formatNum(item.fragileWordsCount, lang))}`}
                                                {item.dueCardsCount > 0 && ` · ${d.surahDueCards(formatNum(item.dueCardsCount, lang))}`}
                                                {recency && ` · ${recency}`}
                                            </small>
                                        </div>
                                        <div className="ql-dash-row-actions">
                                            <button
                                                type="button"
                                                className="ql-mini-btn is-accent"
                                                onClick={() => onJumpToPassage(item.surah, item.nextAyahToReview)}
                                            >
                                                <Play size={13} />
                                                <span>{d.surahReviewAction}</span>
                                            </button>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {tab === 'sessions' && (
                <div className="ql-dash-body">
                    {sessions.length === 0 ? (
                        <div className="ql-dash-empty">
                            <Clock size={28} aria-hidden="true" />
                            <p>{d.sessionsEmpty}</p>
                        </div>
                    ) : (
                        <>
                            <div className="ql-dash-list">
                                {sessions.map(session => {
                                    const expanded = expandedSessionId === session.id;
                                    const activeMistakes = session.mistakes.filter(m => m.status !== 'dismissed');
                                    const startName = surahTitle(session.startSurah, lang);
                                    const endName = surahTitle(session.endSurah, lang);
                                    const range =
                                        session.startSurah === session.endSurah
                                            ? startName
                                            : `${startName} → ${endName}`;
                                    return (
                                        <article key={session.id} className="ql-dash-session">
                                            <div className="ql-dash-session-head">
                                                <button
                                                    type="button"
                                                    className="ql-dash-session-toggle"
                                                    onClick={() => setExpandedSessionId(expanded ? null : session.id)}
                                                >
                                                    <div className="ql-dash-session-info">
                                                        <div className="ql-dash-word-head">
                                                            <strong>{range}</strong>
                                                            <span className="ql-mode-tag">{modeBadge(session.mode, copy)}</span>
                                                        </div>
                                                        <small>
                                                            {formatShortDate(session.endedAt, lang)} · {formatClock(session.durationSec, lang)} · {formatNum(session.totalRead, lang)} {copy.summary.statRead.toLowerCase()}
                                                        </small>
                                                    </div>
                                                    <div className="ql-dash-session-score">
                                                        <span className={`ql-score-pill${session.accuracyPercent >= 85 ? ' is-high' : session.accuracyPercent < 65 ? ' is-low' : ''}`}>
                                                            {formatNum(session.accuracyPercent, lang)}%
                                                        </span>
                                                        {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                                                    </div>
                                                </button>
                                                <button
                                                    type="button"
                                                    className="ql-dash-delete-btn"
                                                    onClick={() => deleteSession(session.id)}
                                                    aria-label="Supprimer"
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </div>

                                            {expanded && (
                                                <div className="ql-dash-session-details">
                                                    {session.mistakes.length === 0 ? (
                                                        <p className="ql-dash-muted">{copy.summary.subtitleZeroErrors}</p>
                                                    ) : (
                                                        session.mistakes.map(m => {
                                                            const isDismissed = m.status === 'dismissed';
                                                            return (
                                                                <div key={m.id} className={`ql-dash-session-mistake${isDismissed ? ' is-dismissed' : ''}`}>
                                                                    <div className="ql-dash-row-main">
                                                                        <div className="ql-dash-word-head">
                                                                            <strong lang="ar" dir="rtl">{m.wordText}</strong>
                                                                            <span className="ql-dash-ref">
                                                                                {surahTitle(m.surah, lang)} · {copy.correction.ayahBadge(formatNum(m.ayah, lang))}
                                                                            </span>
                                                                        </div>
                                                                        <small>{localizedFindingLabel(m.finding, lang)}</small>
                                                                    </div>
                                                                    <div className="ql-dash-row-actions">
                                                                        <button
                                                                            type="button"
                                                                            className="ql-mini-btn"
                                                                            onClick={() => onListenWord(m.surah, m.ayah, m.word)}
                                                                        >
                                                                            <Volume2 size={13} />
                                                                        </button>
                                                                        {!isDismissed && (
                                                                            <button
                                                                                type="button"
                                                                                className="ql-mini-btn is-dismiss"
                                                                                onClick={() => dismissMistake(session.id, m.id)}
                                                                            >
                                                                                <Check size={13} />
                                                                                <span>{copy.summary.iReadItRight}</span>
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            );
                                                        })
                                                    )}
                                                    {activeMistakes.length === 0 && session.mistakes.length > 0 && (
                                                        <small className="ql-dash-muted">{copy.summary.subtitleZeroErrors}</small>
                                                    )}
                                                </div>
                                            )}
                                        </article>
                                    );
                                })}
                            </div>
                            <button
                                type="button"
                                className="ql-dash-clear-btn"
                                onClick={() => clearHistory()}
                            >
                                <Trash2 size={14} />
                                <span>{d.clearAll}</span>
                            </button>
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
