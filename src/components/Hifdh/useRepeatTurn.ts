import { useCallback, useEffect, useRef, useState } from 'react';

/** Count only audible wall time. Buffering and pauses do not lengthen the learner's turn. */
export function useRepeatTurn() {
    const clock = useRef({ elapsed: 0, since: null as number | null });
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [waiting, setWaiting] = useState(false);
    const playing = useCallback(() => { clock.current.since ??= performance.now(); }, []);
    const pause = useCallback(() => {
        if (clock.current.since !== null) clock.current.elapsed += performance.now() - clock.current.since;
        clock.current.since = null;
    }, []);
    const clear = useCallback(() => {
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = null;
        clock.current = { elapsed: 0, since: null };
        setWaiting(false);
    }, []);
    const complete = useCallback((alternate: boolean, resume: () => void) => {
        if (timer.current !== null) return;
        pause();
        const delay = clock.current.elapsed;
        clock.current.elapsed = 0;
        if (!alternate || delay < 1) { resume(); return; }
        setWaiting(true);
        timer.current = setTimeout(() => { timer.current = null; setWaiting(false); resume(); }, delay);
    }, [pause]);
    useEffect(() => clear, [clear]);
    return { waiting, clear, playing, pause, complete };
}
