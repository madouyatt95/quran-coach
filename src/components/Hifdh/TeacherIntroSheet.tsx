import { GraduationCap, Lightbulb, Loader2, Mic, RotateCcw, UserRound, X } from 'lucide-react';
import { formatNum, type MemoryCopy, type MemoryLang } from './memorizationI18n';
import type { WebCoachStyle } from '../../lib/webCoachVoiceDirector';

interface TeacherIntroSheetProps {
    lang: MemoryLang;
    dir: 'rtl' | 'ltr';
    copy: MemoryCopy;
    surahName: string;
    ayah: number;
    coachStyle: WebCoachStyle;
    onChangeCoachStyle: (style: WebCoachStyle) => void;
    onChangeLang?: (lang: MemoryLang) => void;
    status: 'idle' | 'preparing' | 'ready' | 'opening' | 'error';
    preparationText: string;
    errorText: string;
    available: boolean;
    onStart: () => void;
    onClose: () => void;
}

export function TeacherIntroSheet({
    lang,
    dir,
    copy,
    surahName,
    ayah,
    coachStyle,
    onChangeCoachStyle,
    onChangeLang,
    status,
    preparationText,
    errorText,
    available,
    onStart,
    onClose,
}: TeacherIntroSheetProps) {
    const busy = status === 'preparing' || status === 'opening';
    const pctMatch = preparationText.match(/(\d+)\s*%/);
    const pct = pctMatch ? Number(pctMatch[1]) : undefined;

    const pillLabel = !available
        ? copy.teacherIntro.unavailable
        : status === 'preparing'
            ? (pct !== undefined ? copy.teacherIntro.downloading(pct) : copy.teacherIntro.preparing)
            : status === 'opening'
                ? copy.teacherIntro.openingMic
                : status === 'error'
                    ? copy.teacherIntro.retry
                    : copy.teacherIntro.startNow;

    return (
        <section
            className="ql-glass-sheet ql-teacher-intro"
            dir={dir}
            aria-label={copy.teacherIntro.title}
        >
            <div className="ql-sheet-glow" aria-hidden="true" />
            <button
                type="button"
                className="ql-sheet-dismiss"
                aria-label={copy.teacherIntro.close}
                onClick={onClose}
            >
                <X size={18} />
            </button>

            <header className="ql-teacher-intro-head">
                {coachStyle === 'sheikh' ? (
                    <img
                        src="/coach-assets/sheikh_rest.jpg"
                        alt="Sheikh virtuel"
                        style={{
                            width: 48,
                            height: 48,
                            borderRadius: '50%',
                            objectFit: 'cover',
                            objectPosition: 'center top',
                            border: '2px solid rgba(212, 175, 55, 0.55)',
                            flexShrink: 0,
                        }}
                    />
                ) : (
                    <span className="ql-teacher-cap" aria-hidden="true">
                        <GraduationCap size={28} strokeWidth={2.1} />
                    </span>
                )}
                <h2>{coachStyle === 'sheikh' ? 'Sheikh virtuel' : copy.teacherIntro.title}</h2>
            </header>

            {/* Style selector: Sheikh virtuel (with voice feedback & auto-zoom) vs Classique */}
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    justifyContent: 'space-between',
                    margin: '8px 0 10px',
                    flexWrap: 'nowrap',
                }}
            >
                <div
                    role="group"
                    aria-label="Style du coach"
                    style={{
                        display: 'inline-flex',
                        flex: 1,
                        padding: 3,
                        borderRadius: 999,
                        background: 'rgba(107, 79, 36, 0.12)',
                        gap: 3,
                    }}
                >
                    <button
                        type="button"
                        onClick={() => onChangeCoachStyle('sheikh')}
                        style={{
                            flex: 1,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 5,
                            padding: '7px 10px',
                            borderRadius: 999,
                            border: 'none',
                            whiteSpace: 'nowrap',
                            fontSize: 12.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                            background: coachStyle === 'sheikh' ? '#6b4f24' : 'transparent',
                            color: coachStyle === 'sheikh' ? '#fff' : 'inherit',
                        }}
                    >
                        <UserRound size={14} />
                        <span>Sheikh virtuel</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => onChangeCoachStyle('classic')}
                        style={{
                            flex: 1,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 5,
                            padding: '7px 10px',
                            borderRadius: 999,
                            border: 'none',
                            whiteSpace: 'nowrap',
                            fontSize: 12.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                            background: coachStyle === 'classic' ? '#6b4f24' : 'transparent',
                            color: coachStyle === 'classic' ? '#fff' : 'inherit',
                        }}
                    >
                        <GraduationCap size={14} />
                        <span>Classique</span>
                    </button>
                </div>

                {coachStyle === 'sheikh' && onChangeLang && (
                    <div
                        role="group"
                        aria-label="Langue du Sheikh"
                        style={{
                            display: 'inline-flex',
                            padding: 3,
                            borderRadius: 999,
                            background: 'rgba(107, 79, 36, 0.12)',
                            gap: 2,
                            flexShrink: 0,
                        }}
                    >
                        {(['fr', 'en', 'ar'] as const).map(code => (
                            <button
                                key={code}
                                type="button"
                                onClick={() => onChangeLang(code)}
                                style={{
                                    border: 'none',
                                    borderRadius: 999,
                                    padding: '6px 8px',
                                    fontSize: 11,
                                    fontWeight: 700,
                                    whiteSpace: 'nowrap',
                                    cursor: 'pointer',
                                    background: lang === code ? '#178a47' : 'transparent',
                                    color: lang === code ? '#fff' : 'inherit',
                                }}
                            >
                                {code.toUpperCase()}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            <div className="ql-teacher-info-card">
                <p>
                    <Lightbulb size={16} className="ql-inline-bulb" aria-hidden="true" />{' '}
                    {coachStyle === 'sheikh'
                        ? 'Le Sheikh zoome automatiquement le Mushaf, t’explique à voix haute chaque erreur et te fait réécouter le mot exact avant de répéter.'
                        : copy.teacherIntro.description}
                </p>
            </div>

            <div className="ql-teacher-start-meta">
                <strong>{copy.teacherIntro.canRecite(surahName, formatNum(ayah, lang))}</strong>
                <small>{copy.teacherIntro.tapOtherAyah}</small>
            </div>

            {status === 'error' && errorText && (
                <p className="ql-teacher-error" role="alert">
                    {errorText}
                </p>
            )}

            <button
                type="button"
                className="ql-teacher-pill"
                data-busy={busy || undefined}
                data-error={status === 'error' || undefined}
                disabled={!available || busy}
                onClick={onStart}
            >
                {busy ? (
                    <Loader2 size={20} className="ql-spin" aria-hidden="true" />
                ) : status === 'error' ? (
                    <RotateCcw size={18} aria-hidden="true" />
                ) : (
                    <Mic size={19} aria-hidden="true" />
                )}
                <span>{pillLabel}</span>
            </button>
        </section>
    );
}
