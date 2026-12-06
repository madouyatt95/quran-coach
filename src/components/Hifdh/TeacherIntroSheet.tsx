import { GraduationCap, Lightbulb, Loader2, Mic, RotateCcw, X } from 'lucide-react';
import { formatNum, type MemoryCopy, type MemoryLang } from './memorizationI18n';

interface TeacherIntroSheetProps {
    lang: MemoryLang;
    dir: 'rtl' | 'ltr';
    copy: MemoryCopy;
    surahName: string;
    ayah: number;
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
                <span className="ql-teacher-cap" aria-hidden="true">
                    <GraduationCap size={28} strokeWidth={2.1} />
                </span>
                <h2>{copy.teacherIntro.title}</h2>
            </header>

            <div className="ql-teacher-info-card">
                <p>
                    <Lightbulb size={16} className="ql-inline-bulb" aria-hidden="true" />{' '}
                    {copy.teacherIntro.description}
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
