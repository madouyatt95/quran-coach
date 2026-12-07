import { useCallback, useEffect, useRef, useState } from 'react';
import { Gauge, Mic, Pause, Play, Repeat, X } from 'lucide-react';
import { CHAPTERS, quranWordAudioUrl } from '../../lib/interactiveMushaf/model';
import { getAudioUrl } from '../../lib/quranApi';
import './WordLoopDock.css';

export interface WordLoopRange {
    surah: number;
    ayah: number;
    first: number;
    last: number;
    wordCount: number;
}

const SPEED_PRESETS = [0.5, 0.75, 0.85, 1.0, 1.2, 1.5];
const REPEAT_PRESETS = [1, 3, 5, 7, 10, 20, 0]; // 0 = infinity

function formatSpeed(rate: number) {
    return `${rate.toFixed(rate % 1 === 0 ? 0 : 2).replace('.', ',')}×`;
}

function formatRepeats(n: number) {
    return n === 0 ? '∞' : `${n}×`;
}

export function WordLoopDock({
    range,
    reciterId,
    onActiveWordKey,
    onClose,
}: {
    range: WordLoopRange;
    reciterId: string;
    onActiveWordKey: (key: string | null) => void;
    onClose: () => void;
}) {
    const [playing, setPlaying] = useState(false);
    const [rate, setRate] = useState(1.0);
    const [targetRepeats, setTargetRepeats] = useState(3);
    const [listenThenRepeat, setListenThenRepeat] = useState(false);
    const [showSpeed, setShowSpeed] = useState(false);
    const [showRepeats, setShowRepeats] = useState(false);
    const [iteration, setIteration] = useState(0);
    const [pauseRemaining, setPauseRemaining] = useState(0);
    const [pauseTotal, setPauseTotal] = useState(0);

    const runIdRef = useRef(0);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const rateRef = useRef(rate);
    const repeatsRef = useRef(targetRepeats);
    const ltrRef = useRef(listenThenRepeat);
    const skipPauseResolverRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        rateRef.current = rate;
        if (audioRef.current) audioRef.current.playbackRate = rate;
    }, [rate]);
    useEffect(() => {
        repeatsRef.current = targetRepeats;
    }, [targetRepeats]);
    useEffect(() => {
        ltrRef.current = listenThenRepeat;
    }, [listenThenRepeat]);

    const stopPlayback = useCallback(() => {
        runIdRef.current += 1;
        skipPauseResolverRef.current?.();
        skipPauseResolverRef.current = null;
        if (audioRef.current) {
            try {
                audioRef.current.pause();
                audioRef.current.src = '';
            } catch {
                // ignore
            }
            audioRef.current = null;
        }
        setPlaying(false);
        setPauseRemaining(0);
        setPauseTotal(0);
        onActiveWordKey(null);
    }, [onActiveWordKey]);

    useEffect(() => () => stopPlayback(), [stopPlayback]);

    const playSingleUrl = (url: string, myRun: number): Promise<boolean> =>
        new Promise(resolve => {
            if (myRun !== runIdRef.current) {
                resolve(false);
                return;
            }
            const el = new Audio(url);
            el.playbackRate = rateRef.current;
            el.preload = 'auto';
            audioRef.current = el;

            let done = false;
            const finish = (ok: boolean) => {
                if (done) return;
                done = true;
                resolve(ok);
            };
            const timer = window.setTimeout(() => finish(false), 12_000);
            el.onended = () => {
                window.clearTimeout(timer);
                finish(true);
            };
            el.onerror = () => {
                window.clearTimeout(timer);
                finish(false);
            };
            void el.play().catch(() => {
                window.clearTimeout(timer);
                finish(false);
            });
        });

    const waitRepeatPause = (durationSec: number, myRun: number): Promise<void> =>
        new Promise(resolve => {
            if (myRun !== runIdRef.current) {
                resolve();
                return;
            }
            const total = Math.max(2, Math.min(12, Math.ceil(durationSec)));
            setPauseTotal(total);
            setPauseRemaining(total);
            const start = performance.now();

            let finished = false;
            const finish = () => {
                if (finished) return;
                finished = true;
                window.clearInterval(iv);
                skipPauseResolverRef.current = null;
                setPauseRemaining(0);
                setPauseTotal(0);
                resolve();
            };

            skipPauseResolverRef.current = finish;
            const iv = window.setInterval(() => {
                if (myRun !== runIdRef.current) {
                    finish();
                    return;
                }
                const elapsed = (performance.now() - start) / 1000;
                const rem = Math.max(0, total - elapsed);
                setPauseRemaining(rem);
                if (rem <= 0.05) finish();
            }, 100);
        });

    const startLoop = useCallback(async () => {
        stopPlayback();
        const myRun = runIdRef.current;
        setPlaying(true);
        setIteration(0);

        const verseKey = `${range.surah}:${range.ayah}`;
        const wordPositions: number[] = [];
        for (let p = range.first; p <= range.last; p++) wordPositions.push(p);

        let tour = 0;
        while (myRun === runIdRef.current) {
            tour += 1;
            setIteration(tour);
            const t0 = performance.now();

            let anyPlayed = false;
            for (const pos of wordPositions) {
                if (myRun !== runIdRef.current) break;
                onActiveWordKey(`${verseKey}:${pos}`);
                const wUrl = quranWordAudioUrl(verseKey, pos);
                if (wUrl) {
                    const ok = await playSingleUrl(wUrl, myRun);
                    if (ok) anyPlayed = true;
                }
            }

            // Fallback to full verse audio if WBW audio failed offline
            if (!anyPlayed && myRun === runIdRef.current) {
                const ch = CHAPTERS[range.surah - 1];
                if (ch) {
                    onActiveWordKey(`${verseKey}:${range.first}`);
                    await playSingleUrl(getAudioUrl(reciterId, ch.offset + range.ayah), myRun);
                }
            }

            if (myRun !== runIdRef.current) break;
            onActiveWordKey(null);

            const loopSec = Math.max(2, (performance.now() - t0) / 1000);
            const target = repeatsRef.current;
            const hasMore = target === 0 || tour < target;

            if (ltrRef.current && myRun === runIdRef.current) {
                await waitRepeatPause(loopSec * 1.15, myRun);
            } else if (hasMore && myRun === runIdRef.current) {
                await new Promise(r => window.setTimeout(r, 420));
            }

            if (!hasMore) break;
        }

        if (myRun === runIdRef.current) {
            setPlaying(false);
            onActiveWordKey(null);
        }
    }, [range, reciterId, onActiveWordKey, stopPlayback]);

    // Auto-start playback right when the dock opens!
    useEffect(() => {
        void startLoop();
    }, [startLoop]);

    const surahName = CHAPTERS[range.surah - 1]?.latin ?? `Sourate ${range.surah}`;
    const wordSummary =
        range.first === range.last
            ? `${surahName} ${range.surah}:${range.ayah} · Mot ${range.first}`
            : `${surahName} ${range.surah}:${range.ayah} · Mots ${range.first} → ${range.last}`;

    return (
        <section className="word-loop-dock" aria-label="Boucle mot-à-mot">
            <div className="word-loop-head">
                <Repeat size={17} style={{ color: playing ? '#178a47' : '#1a73e8', flexShrink: 0 }} />
                <div className="word-loop-title">
                    <strong>{wordSummary}</strong>
                    <small>
                        {formatSpeed(rate)} · {formatRepeats(targetRepeats)}
                        {listenThenRepeat ? ' · Écoute → Répète' : ''}
                    </small>
                </div>
                {playing && iteration > 0 && (
                    <span className="word-loop-iter">
                        {targetRepeats > 0 ? `${iteration}/${targetRepeats}` : `Tour ${iteration} · ∞`}
                    </span>
                )}
                <button
                    type="button"
                    className="word-loop-close"
                    onClick={() => {
                        stopPlayback();
                        onClose();
                    }}
                    aria-label="Fermer la boucle mot-à-mot"
                >
                    <X size={14} />
                </button>
            </div>

            {pauseRemaining > 0 && (
                <div className="word-loop-pause-box" role="status">
                    <Mic size={14} style={{ flexShrink: 0 }} />
                    <div className="word-loop-pause-info">
                        <div className="word-loop-pause-row">
                            <span>À toi de répéter…</span>
                            <span>{Math.ceil(pauseRemaining)} s</span>
                        </div>
                        <div className="word-loop-pause-track">
                            <div
                                className="word-loop-pause-fill"
                                style={{ width: `${pauseTotal > 0 ? (pauseRemaining / pauseTotal) * 100 : 0}%` }}
                            />
                        </div>
                    </div>
                    <button
                        type="button"
                        className="word-loop-chip"
                        onClick={() => skipPauseResolverRef.current?.()}
                    >
                        Suivant
                    </button>
                </div>
            )}

            {showSpeed && (
                <div className="word-loop-speed-drawer">
                    <div className="word-loop-slider-row">
                        <span>0,5×</span>
                        <input
                            type="range"
                            min={0.5}
                            max={1.5}
                            step={0.05}
                            value={rate}
                            onChange={e => setRate(Number(e.target.value))}
                            aria-label="Vitesse de lecture"
                        />
                        <span>1,5×</span>
                    </div>
                    <div className="word-loop-chips-scroll">
                        {SPEED_PRESETS.map(sp => (
                            <button
                                key={sp}
                                type="button"
                                className={`word-loop-chip${Math.abs(rate - sp) < 0.03 ? ' is-active' : ''}`}
                                onClick={() => setRate(sp)}
                            >
                                {formatSpeed(sp)}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {showRepeats && (
                <div className="word-loop-chips-scroll">
                    {REPEAT_PRESETS.map(n => (
                        <button
                            key={n}
                            type="button"
                            className={`word-loop-chip${targetRepeats === n ? ' is-active' : ''}`}
                            onClick={() => {
                                setTargetRepeats(n);
                                setShowRepeats(false);
                            }}
                        >
                            {n === 0 ? 'Infini (∞)' : `${n} fois`}
                        </button>
                    ))}
                </div>
            )}

            <div className="word-loop-controls">
                <button
                    type="button"
                    className="word-loop-btn is-play"
                    onClick={() => {
                        if (playing) stopPlayback();
                        else void startLoop();
                    }}
                >
                    {playing ? <Pause size={14} /> : <Play size={14} />}
                    <span>{playing ? 'Pause' : 'Écouter'}</span>
                </button>

                <button
                    type="button"
                    className={`word-loop-btn is-speed${showSpeed ? ' is-active' : ''}`}
                    onClick={() => {
                        setShowSpeed(v => !v);
                        setShowRepeats(false);
                    }}
                >
                    <Gauge size={13} />
                    <span>{formatSpeed(rate)}</span>
                </button>

                <button
                    type="button"
                    className="word-loop-btn is-repeat"
                    onClick={() => {
                        setShowRepeats(v => !v);
                        setShowSpeed(false);
                    }}
                >
                    <Repeat size={13} />
                    <span>{formatRepeats(targetRepeats)}</span>
                </button>

                <button
                    type="button"
                    className={`word-loop-btn is-ltr${listenThenRepeat ? ' is-active' : ''}`}
                    onClick={() => setListenThenRepeat(v => !v)}
                >
                    <Mic size={13} />
                    <span>Répéter</span>
                </button>
            </div>
        </section>
    );
}
