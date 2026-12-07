import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gauge, Mic, Pause, Play, Repeat, UserRound, X } from 'lucide-react';
import { CHAPTERS } from '../../lib/interactiveMushaf/model';
import { MUSHAF_RECITERS, getAudioUrl, mushafReciter } from '../../lib/quranApi';
import { excerpt, mushafWordCount, playClip, type RecallClip } from './recallPlayback';
import './WordLoopDock.css';

export interface WordRef {
    surah: number;
    ayah: number;
    word: number;
}

export interface WordLoopSelection {
    start: WordRef;
    end?: WordRef;
}

const SPEED_PRESETS = [0.5, 0.75, 0.85, 1.0, 1.2, 1.5];
const REPEAT_PRESETS = [1, 3, 5, 7, 10, 20, 0]; // 0 = infinity

export function compareWordRef(a: WordRef, b: WordRef): number {
    if (a.surah !== b.surah) return a.surah - b.surah;
    if (a.ayah !== b.ayah) return a.ayah - b.ayah;
    return a.word - b.word;
}

export function isWordInsideLoopSelection(sel: WordLoopSelection | null, surah: number, ayah: number, word: number): boolean {
    if (!sel) return false;
    const target: WordRef = { surah, ayah, word };
    if (!sel.end) {
        return compareWordRef(target, sel.start) === 0;
    }
    const [lo, hi] = compareWordRef(sel.start, sel.end) <= 0 ? [sel.start, sel.end] : [sel.end, sel.start];
    return compareWordRef(target, lo) >= 0 && compareWordRef(target, hi) <= 0;
}

function formatSpeed(rate: number) {
    return `${rate.toFixed(rate % 1 === 0 ? 0 : 2).replace('.', ',')}×`;
}

function formatRepeats(n: number) {
    return n === 0 ? '∞' : `${n}×`;
}

const SILENT_WAV = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export function WordLoopDock({
    selection,
    defaultReciterId,
    onActiveWordKey,
    onClose,
}: {
    selection: WordLoopSelection;
    defaultReciterId: string;
    onActiveWordKey: (key: string | null) => void;
    onClose: () => void;
}) {
    const [reciterId, setReciterId] = useState<string>(() => mushafReciter(defaultReciterId).id);
    useEffect(() => {
        setReciterId(mushafReciter(defaultReciterId).id);
    }, [defaultReciterId]);
    const [playing, setPlaying] = useState(false);
    const [loading, setLoading] = useState(false);
    const [errorText, setErrorText] = useState('');
    const [rate, setRate] = useState(1.0);
    const [targetRepeats, setTargetRepeats] = useState(3);
    const [listenThenRepeat, setListenThenRepeat] = useState(false);
    const [showSpeed, setShowSpeed] = useState(false);
    const [showRepeats, setShowRepeats] = useState(false);
    const [showReciters, setShowReciters] = useState(false);
    const [iteration, setIteration] = useState(0);
    const [pauseRemaining, setPauseRemaining] = useState(0);
    const [pauseTotal, setPauseTotal] = useState(0);

    const normalizedRange = useMemo(() => {
        const end = selection.end ?? selection.start;
        const [lo, hi] = compareWordRef(selection.start, end) <= 0 ? [selection.start, end] : [end, selection.start];
        return { lo, hi, hasEnd: !!selection.end };
    }, [selection]);

    const audioRef = useRef<HTMLAudioElement | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    const runIdRef = useRef(0);
    const rateRef = useRef(rate);
    const repeatsRef = useRef(targetRepeats);
    const ltrRef = useRef(listenThenRepeat);
    const skipPauseResolverRef = useRef<(() => void) | null>(null);

    const ensureAudio = () => {
        if (!audioRef.current) {
            const el = new Audio();
            el.preload = 'auto';
            (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
            audioRef.current = el;
        }
        return audioRef.current;
    };

    const primeAudio = () => {
        const el = ensureAudio();
        try {
            el.muted = true;
            el.src = SILENT_WAV;
            void el.play().then(() => {
                el.pause();
                el.muted = false;
            }).catch(() => {
                el.muted = false;
            });
        } catch {
            el.muted = false;
        }
    };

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
        abortRef.current?.abort();
        abortRef.current = null;
        skipPauseResolverRef.current?.();
        skipPauseResolverRef.current = null;
        if (audioRef.current) {
            try {
                audioRef.current.pause();
            } catch {
                // ignore
            }
        }
        setPlaying(false);
        setLoading(false);
        setPauseRemaining(0);
        setPauseTotal(0);
        onActiveWordKey(null);
    }, [onActiveWordKey]);

    useEffect(() => () => stopPlayback(), [stopPlayback]);

    const waitRepeatPause = (durationSec: number, myRun: number): Promise<void> =>
        new Promise(resolve => {
            if (myRun !== runIdRef.current) {
                resolve();
                return;
            }
            const total = Math.max(2, Math.min(14, Math.ceil(durationSec)));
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
        primeAudio();
        const myRun = runIdRef.current;
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        setErrorText('');
        setLoading(true);
        setPlaying(true);
        setIteration(0);

        const { lo, hi } = normalizedRange;
        const chosenReciter = mushafReciter(reciterId);
        const quranComId = chosenReciter.quranComId;

        // Build continuous sliced Qari recitation clips across 1 or multiple verses using the user's chosen reciter!
        const clips: RecallClip[] = [];
        try {
            if (lo.surah === hi.surah) {
                for (let a = lo.ayah; a <= hi.ayah; a++) {
                    if (myRun !== runIdRef.current) return;
                    const count = Math.max(1, mushafWordCount(lo.surah, a));
                    const firstW = a === lo.ayah ? Math.min(lo.word, count) : 1;
                    const lastW = a === hi.ayah ? Math.min(hi.word, count) : count;
                    try {
                        const clip = await excerpt(lo.surah, a, count, firstW, lastW, quranComId);
                        clips.push(clip);
                    } catch {
                        // Fallback to full verse recitation of the user's chosen reciter (never choppy individual words!)
                        const ch = CHAPTERS[lo.surah - 1];
                        if (ch) {
                            clips.push({
                                url: getAudioUrl(chosenReciter.id, ch.offset + a),
                                from: 0,
                                label: `${ch.latin} ${lo.surah}:${a}`,
                                verseKey: `${lo.surah}:${a}`,
                            });
                        }
                    }
                }
            }
        } catch {
            // handled below
        }

        if (myRun !== runIdRef.current) return;
        setLoading(false);

        if (!clips.length) {
            setPlaying(false);
            setErrorText('Audio de récitation indisponible pour cet extrait.');
            return;
        }

        const audio = ensureAudio();
        let tour = 0;

        while (myRun === runIdRef.current && !ctrl.signal.aborted) {
            tour += 1;
            setIteration(tour);
            const t0 = performance.now();

            for (const clip of clips) {
                if (myRun !== runIdRef.current || ctrl.signal.aborted) break;
                try {
                    await playClip(audio, clip, ctrl.signal, rateRef.current, key => {
                        if (myRun === runIdRef.current) onActiveWordKey(key);
                    });
                } catch (err) {
                    if (err instanceof DOMException && err.name === 'AbortError') break;
                    if (myRun === runIdRef.current) {
                        setErrorText('Touche « Écouter » pour lancer la récitation.');
                        setPlaying(false);
                    }
                    return;
                }
            }

            if (myRun !== runIdRef.current || ctrl.signal.aborted) break;
            onActiveWordKey(null);

            const loopSec = Math.max(2, (performance.now() - t0) / 1000);
            const target = repeatsRef.current;
            const hasMore = target === 0 || tour < target;

            if (ltrRef.current && myRun === runIdRef.current) {
                await waitRepeatPause(loopSec * 1.15, myRun);
            } else if (hasMore && myRun === runIdRef.current) {
                await new Promise(r => window.setTimeout(r, 380));
            }

            if (!hasMore) break;
        }

        if (myRun === runIdRef.current) {
            setPlaying(false);
            onActiveWordKey(null);
        }
    }, [normalizedRange, reciterId, onActiveWordKey, stopPlayback]);

    // Auto-start fluid sliced recitation as soon as the user taps the end word on the Mushaf!
    useEffect(() => {
        if (normalizedRange.hasEnd) {
            void startLoop();
        } else {
            stopPlayback();
        }
    }, [normalizedRange.lo.surah, normalizedRange.lo.ayah, normalizedRange.lo.word, normalizedRange.hi.surah, normalizedRange.hi.ayah, normalizedRange.hi.word, normalizedRange.hasEnd, reciterId]);

    const { lo, hi, hasEnd } = normalizedRange;
    const surahName = CHAPTERS[lo.surah - 1]?.latin ?? `Sourate ${lo.surah}`;
    const chosenReciter = mushafReciter(reciterId);

    const summaryTitle = !hasEnd
        ? `Début : ${surahName} ${lo.ayah} (mot ${lo.word}) — touche le mot de fin sur le Mushaf`
        : lo.ayah === hi.ayah
            ? `${surahName} ${lo.surah}:${lo.ayah} · Mots ${lo.word} → ${hi.word}`
            : `${surahName} ${lo.ayah}:${lo.word} → ${hi.ayah}:${hi.word}`;

    return (
        <section className="word-loop-dock" aria-label="Boucle de récitation mot-à-mot">
            <div className="word-loop-head">
                <Repeat size={17} style={{ color: playing ? '#178a47' : '#1a73e8', flexShrink: 0 }} />
                <div className="word-loop-title">
                    <strong>{summaryTitle}</strong>
                    <small style={errorText ? { color: '#c92d2d', opacity: 1 } : undefined}>
                        {errorText
                            ? errorText
                            : `${chosenReciter.name} · ${formatSpeed(rate)} · ${formatRepeats(targetRepeats)}${listenThenRepeat ? ' · Écoute → Répète' : ''}`}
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
                            aria-label="Vitesse de récitation"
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

            {showReciters && (
                <div className="word-loop-chips-scroll">
                    {MUSHAF_RECITERS.map(q => (
                        <button
                            key={q.id}
                            type="button"
                            className={`word-loop-chip${reciterId === q.id ? ' is-active' : ''}`}
                            onClick={() => {
                                setReciterId(q.id);
                                setShowReciters(false);
                            }}
                        >
                            {q.name}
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
                    <span>{loading ? 'Chargement…' : playing ? 'Pause' : 'Écouter'}</span>
                </button>

                <button
                    type="button"
                    className={`word-loop-btn is-speed${showSpeed ? ' is-active' : ''}`}
                    onClick={() => {
                        setShowSpeed(v => !v);
                        setShowRepeats(false);
                        setShowReciters(false);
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
                        setShowReciters(false);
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

                <button
                    type="button"
                    className={`word-loop-btn is-speed${showReciters ? ' is-active' : ''}`}
                    onClick={() => {
                        setShowReciters(v => !v);
                        setShowSpeed(false);
                        setShowRepeats(false);
                    }}
                >
                    <UserRound size={13} />
                    <span>{chosenReciter.name}</span>
                </button>
            </div>
        </section>
    );
}
