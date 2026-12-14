import { fetchWithCache } from '../../lib/apiCache';
import { fetchVerseRecitation } from '../../lib/verseRecitation';
import { getCurrentWordIndex } from '../../lib/wordTimings';
import { PAGE_MANIFEST, pageForVerse } from '../../lib/interactiveMushaf/model';
import type { CoachSpeech } from './coachSpeech';

export interface RecallClip {
    url: string;
    from: number;
    to?: number;
    label: string;
    ayah?: number;
    verseKey?: string;
    words?: Segment[];
    speech?: CoachSpeech;
    analyzeSpeech?: (signal: AbortSignal) => Promise<CoachSpeech>;
}
type Segment = {position: number; timestampFrom: number; timestampTo: number};

export function mushafWordCount(surah: number, ayah: number) {
    const key = surah + ':' + ayah;
    let page = pageForVerse(surah, ayah);
    if (!page) return 0;
    while (PAGE_MANIFEST[page + 1]?.verseKeys.includes(key)) page++;
    const end = Object.values(PAGE_MANIFEST[page].lines).flat().reverse().find(word => word.startsWith(key + ':'));
    return end ? Number(end.split(':')[2]) - 1 : 0;
}

export function clipBounds(words: Segment[], count: number, first: number, last: number) {
    if (first < 1 || last < first || last > count || words.length !== count) return null;
    const valid = words.every((word, i) => word.position === i + 1 && Number.isFinite(word.timestampFrom)
        && Number.isFinite(word.timestampTo) && word.timestampFrom >= 0 && word.timestampTo > word.timestampFrom
        && (!i || word.timestampFrom >= words[i - 1].timestampFrom));
    return valid ? { from: words[first - 1].timestampFrom / 1000, to: words[last - 1].timestampTo / 1000 } : null;
}

export async function excerpt(surah: number, ayah: number, count: number, first: number, last: number, reciter = 7): Promise<RecallClip> {
    const key = surah + ':' + ayah;
    const label = 'Récitateur · ' + key;
    const source = await fetchVerseRecitation(key, reciter).catch(() => null);
    const bounds = source && clipBounds(source.timings.words, count, first, last);
    if (source && bounds) return { url: source.url, label, verseKey:key, words:source.timings.words.slice(first-1,last), ...bounds };
    // These absolute timings belong to the full chapter recording.
    const { audio_file: file } = await fetchWithCache<{audio_file: {audio_url: string; timestamps: {verse_key: string; segments: number[][]}[]}}>(
        'https://api.quran.com/api/v4/chapter_recitations/' + reciter + '/' + surah + '?segments=true');
    const row = file?.timestamps?.find(v => v.verse_key === key);
    const words = (row?.segments || []).map(([position, timestampFrom, timestampTo]) => ({position, timestampFrom, timestampTo}));
    const range = clipBounds(words, count, first, last);
    if (!range || !file?.audio_url) throw Error('Les repères de cet extrait sont indisponibles. Réessayez.');
    return { url: file.audio_url, label, verseKey:key, words:words.slice(first-1,last), ...range };
}

export function playClip(audio: HTMLAudioElement, clip: RecallClip, signal: AbortSignal, rate = 1, onWord?: (key: string | null) => void) {
    return new Promise<void>((resolve, reject) => {
        signal.throwIfAborted();
        let timer: ReturnType<typeof setTimeout> | undefined;
        let frame = 0;
        let settled = false;
        let spoken: string | null = null;
        function follow() {
            if (!clip.verseKey || !clip.words?.length || !onWord) return;
            const index = getCurrentWordIndex(audio.currentTime * 1000, clip.words);
            const next = index < 0 ? null : clip.verseKey + ':' + clip.words[index].position;
            if (next !== spoken) { spoken = next; onWord(next); }
        }
        function followFrame() {
            if (audio.paused || signal.aborted) return;
            follow();
            frame = requestAnimationFrame(followFrame);
        }
        const clean = () => {
            if (settled) return false;
            settled = true;
            clearTimeout(timer);
            if (frame) cancelAnimationFrame(frame);
            onWord?.(null);
            audio.removeEventListener('loadedmetadata', ready);
            audio.removeEventListener('timeupdate', check);
            audio.removeEventListener('playing', playing);
            audio.removeEventListener('seeked', tick);
            audio.removeEventListener('ratechange', tick);
            audio.removeEventListener('pause', pauseTimer);
            audio.removeEventListener('ended', ended);
            audio.removeEventListener('error', fail);
            signal.removeEventListener('abort', abort);
            audio.pause();
            return true;
        };
        const done = () => { if (clean()) resolve(); };
        // WebKit can deliver the previous clip's queued events after src has
        // been replaced on the same player. Never finish the new clip on them.
        const ended = (event: Event) => {
            if (event.isTrusted && !audio.ended) return;
            done();
        };
        const fail = () => { if (clean()) reject(Error('Lecture indisponible. Vérifiez la connexion puis réessayez.')); };
        const abort = () => { if (clean()) reject(new DOMException('Lecture arrêtée', 'AbortError')); };
        const check = () => {
            if (clip.to !== undefined && audio.currentTime >= clip.to && !audio.seeking && !audio.paused) done();
            else follow();
        };
        const pauseTimer = () => {
            clearTimeout(timer);
            if (frame) cancelAnimationFrame(frame);
            frame = 0;
        };
        const playing = () => {
            if (clip.words?.length && onWord && typeof requestAnimationFrame==='function') {
                if (frame) cancelAnimationFrame(frame);
                followFrame();
            } else follow();
            tick();
        };
        const tick = () => {
            clearTimeout(timer);
            if (clip.to === undefined || audio.paused || audio.seeking || settled) return;
            const remaining = (clip.to - audio.currentTime) / audio.playbackRate;
            if (remaining <= 0) done();
            else timer = setTimeout(tick, Math.min(120, Math.max(15, remaining * 1000)));
        };
        const ready = () => {
            if (clip.from >= audio.duration || (clip.to !== undefined && clip.to > audio.duration + .3)) { fail(); return; }
            audio.currentTime = clip.from;
            void audio.play().catch(() => { if (!signal.aborted) fail(); });
        };
        signal.addEventListener('abort', abort, {once:true});
        if (clip.from > 0 || clip.to !== undefined) audio.addEventListener('loadedmetadata', ready, {once:true});
        audio.addEventListener('timeupdate', check);
        audio.addEventListener('playing', playing);
        audio.addEventListener('seeked', tick);
        audio.addEventListener('ratechange', tick);
        audio.addEventListener('pause', pauseTimer);
        audio.addEventListener('ended', ended);
        audio.addEventListener('error', fail);
        audio.defaultPlaybackRate = rate;
        audio.src = clip.url;
        audio.playbackRate = rate;
        if (clip.from > 0 || clip.to !== undefined) audio.load();
        else void audio.play().catch(() => { if (!signal.aborted) fail(); });
    });
}
