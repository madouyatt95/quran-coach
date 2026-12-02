import { useCallback, useEffect, useRef, useState } from 'react';
import { createTilawa, prepareMicrophone } from '@tilawa/hifdh-v2/web';
import type { EngineEvent, Microphone, Tilawa, TilawaSession } from '@tilawa/hifdh-v2';
import type { PreparedMicrophone } from '@tilawa/hifdh-v2/web';
import { useAudioPlayerStore } from '../../stores/audioPlayerStore';

import { RecallTake } from './recallTake';

interface Capture {
    abort: AbortController;
    engine?: Tilawa;
    session?: TilawaSession;
    prepared?: PreparedMicrophone;
    mic?: Microphone;
}
async function release(run: Capture) {
    run.abort.abort();
    try {
        if (run.mic) await run.mic.stop();
    } finally {
        run.prepared?.release();
        run.session?.dispose();
        await run.engine?.dispose();
    }
}

export function useRecallListener(onEvent: (event: EngineEvent) => void) {
    const current = useRef<Capture | null>(null);
    const handler = useRef(onEvent);
    const take = useRef<RecallTake | null>(null);
    useEffect(() => { handler.current = onEvent; }, [onEvent]);
    const [status, setStatus] = useState<'idle' | 'loading' | 'listening' | 'finishing'>('idle');
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');
    const cancel = useCallback(() => {
        const run = current.current;
        current.current = null;
        if (run) void release(run).catch(() => {});
        setStatus('idle');
        setMessage('');
    }, []);
    useEffect(() => {
        const suspend = () => { if (document.hidden) cancel(); };
        document.addEventListener('visibilitychange', suspend);
        return () => { document.removeEventListener('visibilitychange', suspend); cancel(); };
    }, [cancel]);

    async function start(surah: number, fromAyah: number, toAyah: number, retain = false) {
        if (current.current) return;
        const run: Capture = { abort: new AbortController() };
        current.current = run;
        take.current = retain ? new RecallTake() : null;
        setStatus('loading');
        setMessage('Ouverture du micro…');
        setError('');
        try {
            const player = useAudioPlayerStore.getState();
            if (player.isPlaying) player.togglePlay();
            window.dispatchEvent(new Event('quran-stop-playback'));
            run.prepared = prepareMicrophone();
            await run.prepared.stream;
            if (current.current !== run) return;
            const engine = await createTilawa({
                tier: 'lite', threads: 1, signal: run.abort.signal,
                assetBase: new URL('/tilawa/v2/', location.href).href,
                wasmPaths: new URL('/tilawa/v2/runtime/1.24.2/', location.href).href,
                onProgress: p => {
                    if (current.current !== run) return;
                    setMessage(p.stage === 'model' ? 'Modèle vocal · ' + Math.round(p.fraction * 100) + ' %' : 'Préparation de la récitation…');
                },
            });
            if (current.current !== run) { await engine.dispose(); return; }
            run.engine = engine;
            const session = engine.startMemorization({ surah, fromAyah, toAyah });
            run.session = session;
            const capture = take.current;
            if (capture) session.onAudio((samples, ms) => capture.append(samples, ms));
            session.subscribe(event => {
                if (current.current !== run) return;
                if (event.type === 'checker') capture?.mark(event.id, event.timeMs);
                handler.current(event);
            });
            const mic = await engine.listen(session, { prepared: run.prepared, onError: () => {
                if (current.current !== run) return;
                setError('Le suivi vocal a été interrompu. Vous pouvez reprendre au verset affiché.');
                cancel();
            } });
            if (current.current !== run) { await mic.stop(); return; }
            run.mic = mic;
            setStatus('listening');
            setMessage('Le micro vous écoute');
        } catch (e) {
            if (current.current !== run) return;
            cancel();
            setError(e instanceof Error && (e.name === 'NotAllowedError' || ('reason' in e && e.reason === 'denied'))
                ? 'Micro refusé. Autorisez-le dans les réglages ou récitez sans micro.'
                : 'Le suivi vocal est indisponible. Vérifiez le micro et la connexion lors de la première utilisation.');
        }
    }

    async function finish() {
        const run = current.current;
        if (!run?.mic) { cancel(); return; }
        setStatus('finishing');
        try { await run.mic.stop(); } // Recevoir les derniers signalements avant le bilan.
        catch { if (current.current === run) setError('Les derniers mots demandent une vérification manuelle.'); }
        finally { if (current.current === run) cancel(); }
    }
    function markHint(key: string) {
        const session = current.current?.session;
        if (session) take.current?.mark('hint:' + key, session.now());
    }
    return { start, cancel, finish, status, message, error, take, markHint };
}
