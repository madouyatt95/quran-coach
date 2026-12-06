import { useEffect, useRef } from 'react';
import { AudioLines, Brain, ChevronRight, Disc, Ear, GraduationCap } from 'lucide-react';
import type { MemoryCopy } from './memorizationI18n';

export type RecitationModeId = 'track' | 'teacher' | 'hifdh' | 'listen' | 'record';

interface RecitationModeMenuProps {
    open: boolean;
    dir: 'rtl' | 'ltr';
    copy: MemoryCopy;
    disabledWords?: boolean;
    quranLabAvailable: boolean;
    onSelect: (mode: RecitationModeId) => void;
    onClose: () => void;
}

export function RecitationModeMenu({
    open,
    dir,
    copy,
    disabledWords,
    quranLabAvailable,
    onSelect,
    onClose,
}: RecitationModeMenuProps) {
    const panelRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open, onClose]);

    if (!open) return null;

    const primaryItems: Array<{
        id: RecitationModeId;
        label: string;
        tone: 'mint' | 'slate';
        icon: React.ReactNode;
        disabled?: boolean;
    }> = [
        {
            id: 'teacher',
            label: copy.modes.teacher,
            tone: 'mint',
            icon: <GraduationCap size={21} strokeWidth={2.1} />,
            disabled: disabledWords || !quranLabAvailable,
        },
        {
            id: 'hifdh',
            label: copy.modes.hifdh,
            tone: 'slate',
            icon: <Brain size={20} strokeWidth={2.05} />,
            disabled: disabledWords,
        },
    ];

    const secondaryItems: Array<{
        id: RecitationModeId;
        label: string;
        tone: 'gold' | 'ear' | 'rec';
        icon: React.ReactNode;
        disabled?: boolean;
    }> = [
        {
            id: 'track',
            label: copy.modes.track,
            tone: 'gold',
            icon: <AudioLines size={19} strokeWidth={2.1} />,
            disabled: disabledWords,
        },
        {
            id: 'listen',
            label: copy.modes.listen,
            tone: 'ear',
            icon: <Ear size={19} strokeWidth={2.05} />,
            disabled: disabledWords,
        },
        {
            id: 'record',
            label: copy.modes.record,
            tone: 'rec',
            icon: <Disc size={19} strokeWidth={2.1} />,
        },
    ];

    return (
        <div
            className="ql-mode-backdrop"
            onPointerDown={e => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div
                ref={panelRef}
                className="ql-mode-popover"
                role="menu"
                dir={dir}
                aria-label={copy.openModes}
            >
                <div className="ql-mode-heading">{copy.openModes}</div>

                <div className="ql-mode-primary-list">
                    {primaryItems.map(item => (
                        <button
                            key={item.id}
                            type="button"
                            role="menuitem"
                            className="ql-mode-item is-primary"
                            data-mode={item.id}
                            data-tone={item.tone}
                            disabled={item.disabled}
                            onClick={() => onSelect(item.id)}
                        >
                            <span className="ql-mode-icon" aria-hidden="true">
                                {item.icon}
                            </span>
                            <span className="ql-mode-label">{item.label}</span>
                            <ChevronRight size={16} className="ql-mode-chevron" aria-hidden="true" />
                        </button>
                    ))}
                </div>

                <div className="ql-mode-secondary-grid">
                    {secondaryItems.map(item => (
                        <button
                            key={item.id}
                            type="button"
                            role="menuitem"
                            className="ql-mode-tile"
                            data-mode={item.id}
                            data-tone={item.tone}
                            disabled={item.disabled}
                            onClick={() => onSelect(item.id)}
                        >
                            <span className="ql-mode-icon" aria-hidden="true">
                                {item.icon}
                            </span>
                            <span className="ql-mode-label">{item.label}</span>
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
}
