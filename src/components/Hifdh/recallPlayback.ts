import { fetchWithCache } from '../../lib/apiCache';
import { fetchVerseRecitation } from '../../lib/verseRecitation';

export interface RecallClip { url: string; from: number; to?: number; label: string }
type Segment = {position: number; timestampFrom: number; timestampTo: number};

export function clipBounds(words: Segment[], count: number, first: number, last: number) {
    if (first < 1 || last < first || last > count || words.length !== count) return null;
    const valid = words.every((word, i) => word.position === i + 1 && Number.isFinite(word.timestampFrom)
        && Number.isFinite(word.timestampTo) && word.timestampFrom >= 0 && word.timestampTo > word.timestampFrom
        && (!i || word.timestampFrom >= words[i - 1].timestampFrom));
    return valid ? { from: words[first - 1].timestampFrom / 1000, to: words[last - 1].timestampTo / 1000 } : null;
}

export async function excerpt(surah: number, ayah: number, count: number, first: number, last: number): Promise<RecallClip> {
    const key = surah + ':' + ayah;
    const label = 'Récitateur · ' + key;
    const source = await fetchVerseRecitation(key, 7).catch(() => null);
    const bounds = source && clipBounds(source.timings.words, count, first, last);
    if (source && bounds) return { url: source.url, label, ...bounds };
    // These absolute timings belong to the full chapter recording.
    const { audio_file: file } = await fetchWithCache<{audio_file: {audio_url: string; timestamps: {verse_key: string; segments: number[][]}[]}}>(
        'https://api.quran.com/api/v4/chapter_recitations/7/' + surah + '?segments=true');
    const row = file?.timestamps?.find(v => v.verse_key === key);
    const range = clipBounds((row?.segments || []).map(([position, timestampFrom, timestampTo]) => ({position, timestampFrom, timestampTo})), count, first, last);
    if (!range || !file?.audio_url) throw Error('Les repères de cet extrait sont indisponibles. Réessayez.');
    return { url: file.audio_url, label, ...range };
}

export function playClip(audio: HTMLAudioElement, clip: RecallClip, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        signal.throwIfAborted();
        let timer: ReturnType<typeof setTimeout>;
        const clean = () => {
            clearTimeout(timer);
            audio.removeEventListener('loadedmetadata', ready);
            audio.removeEventListener('timeupdate', check);
            audio.removeEventListener('playing', tick);
            audio.removeEventListener('ended', done);
            audio.removeEventListener('error', fail);
            signal.removeEventListener('abort', abort);
            audio.pause();
        };
        const done = () => { clean(); resolve(); };
        const fail = () => { clean(); reject(Error('Lecture indisponible. Vérifiez la connexion puis réessayez.')); };
        const abort = () => { clean(); reject(new DOMException('Lecture arrêtée', 'AbortError')); };
        const check = () => { if (clip.to !== undefined && audio.currentTime >= clip.to) done(); };
        const tick = () => {
            clearTimeout(timer);
            if (clip.to === undefined) return;
            if (audio.currentTime >= clip.to) done();
            else timer = setTimeout(tick, Math.min(120, Math.max(20, (clip.to - audio.currentTime) * 1000)));
        };
        const ready = () => {
            if (clip.from >= audio.duration || (clip.to !== undefined && clip.to > audio.duration + .3)) { fail(); return; }
            audio.currentTime = clip.from;
            void audio.play().catch(() => { if (!signal.aborted) fail(); });
        };
        signal.addEventListener('abort', abort, {once:true});
        audio.addEventListener('loadedmetadata', ready, {once:true});
        audio.addEventListener('timeupdate', check);
        audio.addEventListener('playing', tick);
        audio.addEventListener('ended', done);
        audio.addEventListener('error', fail);
        audio.src = clip.url;
        audio.load();
    });
}
