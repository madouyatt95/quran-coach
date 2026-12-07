import type { PracticeFinding } from '../components/Hifdh/pronunciationFeedback';
import type { MemoryLang } from '../components/Hifdh/memorizationI18n';
import { quranWordAudioUrl } from './interactiveMushaf/model';
import { getAudioUrl } from './quranApi';
import chapters from './interactiveMushaf/chapters.json';

export type WebCoachStyle = 'sheikh' | 'classic';
export type CoachClipKey =
    | 'greet'
    | 'letter'
    | 'haraka'
    | 'madd_short'
    | 'madd_long'
    | 'qalqala'
    | 'shadda'
    | 'word_omit'
    | 'prompt_try'
    | 'retry'
    | 'praise'
    | 'farewell';

const CLIP_VARIANTS: Record<CoachClipKey, number> = {
    greet: 2,
    letter: 2,
    haraka: 2,
    madd_short: 2,
    madd_long: 1,
    qalqala: 2,
    shadda: 1,
    word_omit: 2,
    prompt_try: 3,
    retry: 3,
    praise: 2,
    farewell: 1,
};

const COACH_STYLE_KEY = 'qc_web_coach_style';

export function readStoredCoachStyle(): WebCoachStyle {
    try {
        const raw = localStorage.getItem(COACH_STYLE_KEY);
        return raw === 'classic' ? 'classic' : 'sheikh';
    } catch {
        return 'sheikh';
    }
}

export function saveStoredCoachStyle(style: WebCoachStyle) {
    try {
        localStorage.setItem(COACH_STYLE_KEY, style);
    } catch {
        // ignore storage quota errors
    }
}

export function clipKeyForFinding(finding: PracticeFinding): CoachClipKey {
    if (finding.kind === 'word') return 'word_omit';
    if (finding.kind === 'letter') return 'letter';
    if (finding.kind === 'haraka') return 'haraka';
    if (finding.kind === 'qalqalah') return 'qalqala';
    if (finding.kind === 'shadda') return 'shadda';
    if (finding.kind === 'madd') {
        const expected = finding.counts?.[0] ?? 4;
        const heard = finding.heard ?? 0;
        if (finding.check === 'short_to_long' || heard > expected) return 'madd_long';
        return 'madd_short';
    }
    return 'letter';
}

export function detailedFindingExplanation(finding: PracticeFinding, wordText: string, lang: MemoryLang): string {
    if (finding.kind === 'word') {
        if (lang === 'en') return `Skipped word « ${wordText} » — listen and repeat it.`;
        if (lang === 'ar') return `كلمة ناقصة « ${wordText} » — استمع ثم كررها.`;
        return `Mot omis « ${wordText} » — écoute puis répète-le.`;
    }
    if (finding.kind === 'letter') {
        const exp = finding.targetGlyph || finding.letter || finding.target;
        const obs = finding.observedGlyph || finding.observed;
        if (finding.check === 'cons_del') {
            if (lang === 'en') return `Missing letter « ${exp} » in ${wordText}.`;
            if (lang === 'ar') return `حرف ناقص « ${exp} » في ${wordText}.`;
            return `Lettre « ${exp} » manquante dans ${wordText}.`;
        }
        if (obs && exp && obs !== exp) {
            if (lang === 'en') return `Letter error: heard « ${obs} » instead of « ${exp} ».`;
            if (lang === 'ar') return `خطأ في الحرف: قرأت « ${obs} » بدل « ${exp} ».`;
            return `Lettre incorrecte : tu as lu « ${obs} » au lieu de « ${exp} ».`;
        }
        if (lang === 'en') return `Articulate letter « ${exp} » clearly.`;
        if (lang === 'ar') return `أخرج حرف « ${exp} » بوضوح.`;
        return `Articule bien la lettre « ${exp} » dans ${wordText}.`;
    }
    if (finding.kind === 'haraka') {
        const exp = finding.targetGlyph || finding.target;
        const obs = finding.observedGlyph || finding.observed;
        if (finding.check === 'vowel_del') {
            if (lang === 'en') return `Missing vowel « ${exp} » — pronounce it clearly.`;
            if (lang === 'ar') return `حركة ناقصة « ${exp} » — أتمّها بوضوح.`;
            return `Voyelle manquante (${exp}) — marque bien la haraka.`;
        }
        if (obs && exp && obs !== exp) {
            if (lang === 'en') return `Vowel error: heard « ${obs} » instead of « ${exp} ».`;
            if (lang === 'ar') return `خطأ في الحركة: قرأت « ${obs} » بدل « ${exp} ».`;
            return `Voyelle incorrecte : tu as lu « ${obs} » au lieu de « ${exp} ».`;
        }
        if (lang === 'en') return `Watch the vowel (${exp}) on this word.`;
        if (lang === 'ar') return `انتبه للحركة (${exp}) في هذه الكلمة.`;
        return `Attention à la voyelle (${exp}) sur ce mot.`;
    }
    if (finding.kind === 'madd') {
        const exp = finding.counts?.[0] ?? 4;
        const heard = finding.heard ?? 0;
        if (finding.check === 'short_to_long' || heard > exp) {
            if (lang === 'en') return `Vowel too long — keep this vowel short.`;
            if (lang === 'ar') return `مدّ زائد — قصّر هذه الحركة.`;
            return `Voyelle trop longue — raccourcis cette voyelle.`;
        }
        if (lang === 'en') return `Madd too short (${heard}/${exp} counts) — hold the vowel longer.`;
        if (lang === 'ar') return `المدّ قصير (${heard}/${exp} حركات) — أطِل المدّ.`;
        return `Madd trop court (${heard} sur ${exp} temps) — allonge bien la voyelle.`;
    }
    if (finding.kind === 'qalqalah') {
        const exp = finding.targetGlyph || finding.letter || '';
        if (lang === 'en') return `Qalqala not heard on « ${exp} » — bounce the letter slightly.`;
        if (lang === 'ar') return `القلقلة غير واضحة على « ${exp} » — أقلقل الحرف.`;
        return `Qalqala peu audible sur « ${exp} » — fais rebondir la lettre.`;
    }
    if (finding.kind === 'shadda') {
        if (lang === 'en') return `Shadda too light — hold the doubled consonant.`;
        if (lang === 'ar') return `الشدّة خفيفة — شدّد الحرف المضعّف.`;
        return `Chadda trop légère — appuie bien sur la lettre doublée.`;
    }
    return lang === 'en' ? 'Listen carefully and repeat.' : lang === 'ar' ? 'استمع جيداً ثم كرر.' : 'Écoute attentivement puis répète.';
}

export interface SheikhDirectorSnapshot {
    speaking: boolean;
    mouthOpenness: number; // 0..1 live lip-sync level
    subtitle: string;
}

type Listener = (snap: SheikhDirectorSnapshot) => void;

const SILENT_WAV_DATA_URI =
    'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

class WebCoachVoiceDirector {
    private sharedAudio: HTMLAudioElement | null = null;
    private primed = false;
    private raf = 0;
    private runId = 0;
    private listeners = new Set<Listener>();
    private state: SheikhDirectorSnapshot = { speaking: false, mouthOpenness: 0, subtitle: '' };

    private ensureAudio(): HTMLAudioElement {
        if (!this.sharedAudio) {
            const el = new Audio();
            el.preload = 'auto';
            (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
            this.sharedAudio = el;
        }
        return this.sharedAudio;
    }

    /**
     * Must be called synchronously inside a user tap ("Commencer", mode button, etc.)
     * so mobile Safari / Chrome PWA unlocks the single reusable HTMLAudioElement for automatic
     * Sheikh explanations & reciter word pronunciations without ever requiring a speaker tap!
     */
    prime() {
        const el = this.ensureAudio();
        if (this.primed && !el.error) return;
        try {
            el.muted = true;
            el.src = SILENT_WAV_DATA_URI;
            const p = el.play();
            if (p && typeof p.then === 'function') {
                void p
                    .then(() => {
                        el.pause();
                        el.muted = false;
                        this.primed = true;
                    })
                    .catch(() => {
                        el.muted = false;
                    });
            } else {
                el.muted = false;
                this.primed = true;
            }
        } catch {
            el.muted = false;
        }
    }

    subscribe(fn: Listener) {
        this.listeners.add(fn);
        fn(this.state);
        return () => {
            this.listeners.delete(fn);
        };
    }

    private emit(patch: Partial<SheikhDirectorSnapshot>) {
        this.state = { ...this.state, ...patch };
        for (const fn of this.listeners) fn(this.state);
    }

    setSubtitle(subtitle: string) {
        this.emit({ subtitle });
    }

    stop() {
        this.runId += 1;
        if (this.raf) {
            cancelAnimationFrame(this.raf);
            this.raf = 0;
        }
        if (this.sharedAudio) {
            try {
                this.sharedAudio.onended = null;
                this.sharedAudio.onerror = null;
                this.sharedAudio.pause();
            } catch {
                // ignore
            }
        }
        this.emit({ speaking: false, mouthOpenness: 0 });
    }

    private playAudioUrl(url: string, myRun: number, animateMouth: boolean): Promise<boolean> {
        return new Promise(resolve => {
            if (myRun !== this.runId) {
                resolve(false);
                return;
            }
            const el = this.ensureAudio();
            try {
                el.onended = null;
                el.onerror = null;
                el.pause();
                el.muted = false;
                el.volume = 1;
                el.src = url;
                el.currentTime = 0;
            } catch {
                // ignore seek errors before metadata
            }

            let settled = false;
            const done = (ok: boolean) => {
                if (settled) return;
                settled = true;
                el.onended = null;
                el.onerror = null;
                if (this.raf) {
                    cancelAnimationFrame(this.raf);
                    this.raf = 0;
                }
                if (myRun === this.runId) {
                    this.emit({ speaking: false, mouthOpenness: 0 });
                }
                resolve(ok);
            };

            const timeout = window.setTimeout(() => done(false), 12_000);
            el.onended = () => {
                window.clearTimeout(timeout);
                done(true);
            };
            el.onerror = () => {
                window.clearTimeout(timeout);
                done(false);
            };

            const startMouthLoop = () => {
                if (!animateMouth) return;
                const t0 = performance.now();
                const tick = (now: number) => {
                    if (settled || myRun !== this.runId || el.paused) return;
                    const sec = (now - t0) / 1000;
                    const syll = 0.50 + 0.32 * Math.sin(sec * 24.5) + 0.18 * Math.sin(sec * 41.0 + 1.1);
                    const open = Math.max(0.08, Math.min(1, syll));
                    this.emit({ speaking: true, mouthOpenness: open });
                    this.raf = requestAnimationFrame(tick);
                };
                this.emit({ speaking: true, mouthOpenness: 0.45 });
                this.raf = requestAnimationFrame(tick);
            };

            void el
                .play()
                .then(() => {
                    this.primed = true;
                    if (myRun !== this.runId) {
                        el.pause();
                        done(false);
                        return;
                    }
                    startMouthLoop();
                })
                .catch(() => {
                    window.clearTimeout(timeout);
                    done(false);
                });
        });
    }

    async speakClip(key: CoachClipKey, lang: MemoryLang, subtitle?: string): Promise<boolean> {
        this.stop();
        const myRun = this.runId;
        if (subtitle !== undefined) this.emit({ subtitle });
        const maxVar = CLIP_VARIANTS[key] ?? 1;
        const pick = 1 + Math.floor(Math.random() * maxVar);
        const url = `/coach-audio/${lang}/${key}_${pick}.m4a`;
        return this.playAudioUrl(url, myRun, true);
    }

    /**
     * Full Virtual Sheikh correction turn:
     * 1. Speaks the exact explanation of WHAT went wrong (or retry prompt) with live lip-sync,
     * 2. Systematically plays the reciter pronunciation of the target word (with automatic verse fallback!),
     * 3. Never leaves the user without hearing the correct pronunciation!
     */
    async guideCorrection({
        finding,
        surah,
        ayah,
        wordPosition,
        wordText,
        reciterId,
        lang,
        isRetry,
        speakExplanation,
    }: {
        finding: PracticeFinding;
        surah: number;
        ayah: number;
        wordPosition: number;
        wordText: string;
        reciterId: string;
        lang: MemoryLang;
        isRetry: boolean;
        speakExplanation: boolean;
    }): Promise<boolean> {
        this.stop();
        const myRun = this.runId;
        const explanation = detailedFindingExplanation(finding, wordText, lang);
        this.emit({ subtitle: explanation });

        // 1. Sheikh explains clearly what went wrong (in FR / EN / AR)
        if (speakExplanation) {
            const clipKey: CoachClipKey = isRetry ? 'retry' : clipKeyForFinding(finding);
            const maxVar = CLIP_VARIANTS[clipKey] ?? 1;
            const pick = 1 + Math.floor(Math.random() * maxVar);
            await this.playAudioUrl(`/coach-audio/${lang}/${clipKey}_${pick}.m4a`, myRun, true);
            if (myRun !== this.runId) return false;
            await new Promise(r => window.setTimeout(r, 140));
            if (myRun !== this.runId) return false;
        }

        // 2. Systematically pronounce the target word via Quran.com WBW CDN, with EveryAyah fallback!
        const verseKey = `${surah}:${ayah}`;
        const wordUrl = quranWordAudioUrl(verseKey, wordPosition);
        let playedModel = false;
        if (wordUrl) {
            playedModel = await this.playAudioUrl(wordUrl, myRun, speakExplanation);
        }
        if (!playedModel && myRun === this.runId) {
            const ch = chapters[surah - 1];
            if (ch) {
                const verseUrl = getAudioUrl(reciterId, ch.offset + ayah);
                playedModel = await this.playAudioUrl(verseUrl, myRun, speakExplanation);
            }
        }
        return playedModel;
    }

    async greet(lang: MemoryLang) {
        const sub =
            lang === 'ar'
                ? 'بسم الله، ابدأ التلاوة...'
                : lang === 'en'
                    ? 'Bismillah, begin reciting whenever you are ready…'
                    : 'Bismillah, commence à réciter quand tu es prêt…';
        await this.speakClip('greet', lang, sub);
    }

    async praise(lang: MemoryLang) {
        const sub =
            lang === 'ar'
                ? 'ما شاء الله، أحسنت!'
                : lang === 'en'
                    ? 'MashaAllah, well done! Keep going…'
                    : 'Mâ shâ’ Allah, très bien ! Continue…';
        await this.speakClip('praise', lang, sub);
    }
}

export const webCoachDirector = new WebCoachVoiceDirector();
