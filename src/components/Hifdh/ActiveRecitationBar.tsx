import { Lightbulb, Mic, Square } from 'lucide-react';
import { formatNum, type MemoryCopy, type MemoryLang } from './memorizationI18n';

interface ActiveRecitationBarProps {
    lang: MemoryLang;
    dir: 'rtl' | 'ltr';
    copy: MemoryCopy;
    surahLabel: string;
    ayah: number;
    recentText: string;
    mode: 'teacher' | 'track' | 'hifdh' | 'exam';
    passiveCount?: number;
    showHint?: boolean;
    hintDisabled?: boolean;
    onHint?: () => void;
    onStop: () => void;
}

export function ActiveRecitationBar({
    lang,
    dir,
    copy,
    surahLabel,
    ayah,
    recentText,
    mode,
    passiveCount = 0,
    showHint,
    hintDisabled,
    onHint,
    onStop,
}: ActiveRecitationBarProps) {
    const modeFallback =
        mode === 'teacher'
            ? copy.modes.teacher
            : mode === 'hifdh'
                ? copy.modes.hifdh
                : mode === 'exam'
                    ? copy.modes.exam
                    : copy.modes.track;

    const snippetText = recentText || modeFallback;
    const snippetIsArabic = /[\u0600-\u06FF]/.test(snippetText);

    return (
        <div className="ql-active-bar" dir={dir} data-mode={mode}>
            <div className="ql-active-status">
                <span className="ql-active-mic" aria-hidden="true">
                    <Mic size={22} strokeWidth={2.2} />
                </span>
                <div className="ql-active-readout">
                    <span
                        className="ql-active-snippet"
                        lang={snippetIsArabic ? 'ar' : lang}
                        dir={snippetIsArabic ? 'rtl' : dir}
                    >
                        {snippetText}
                    </span>
                    <strong className="ql-active-ref">
                        {surahLabel} ({formatNum(ayah, lang)})
                        {mode === 'exam' && passiveCount > 0 && (
                            <span className="ql-active-remarks-pill">
                                {copy.summary.remarksCount(formatNum(passiveCount, lang))}
                            </span>
                        )}
                    </strong>
                </div>
            </div>

            <div className="ql-active-actions">
                {showHint && onHint && (
                    <button
                        type="button"
                        className="ql-active-hint"
                        disabled={hintDisabled}
                        onClick={onHint}
                        aria-label={copy.hintNextWord}
                    >
                        <Lightbulb size={17} />
                    </button>
                )}
                <button
                    type="button"
                    className="ql-stop-pill"
                    onClick={onStop}
                >
                    <span className="ql-stop-icon" aria-hidden="true">
                        <Square size={11} fill="currentColor" stroke="none" />
                    </span>
                    <span>{copy.stop}</span>
                </button>
            </div>
        </div>
    );
}
