import { useEffect, useState } from 'react';
import { webCoachDirector, type SheikhDirectorSnapshot } from '../../lib/webCoachVoiceDirector';
import type { MemoryLang } from './memorizationI18n';
import './WebSheikhStage.css';

export function WebSheikhStage({
    lang,
    onChangeLang,
    showSubtitle,
}: {
    lang: MemoryLang;
    onChangeLang: (l: MemoryLang) => void;
    showSubtitle: boolean;
}) {
    const [snap, setSnap] = useState<SheikhDirectorSnapshot>({ speaking: false, mouthOpenness: 0, subtitle: '' });

    useEffect(() => webCoachDirector.subscribe(setSnap), []);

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

            {showSubtitle && snap.subtitle && (
                <p className="web-sheikh-subtitle">{snap.subtitle}</p>
            )}
        </div>
    );
}
