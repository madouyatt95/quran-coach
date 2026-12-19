import type { PracticeFinding } from '../components/Hifdh/pronunciationFeedback';
import type { MemoryLang } from '../components/Hifdh/memorizationI18n';
import { quranWordAudioUrl } from './interactiveMushaf/model';
import frenchCues from '../data/coachGuidanceFr.json';

type GuidanceKey = keyof typeof frenchCues;

export function makhrajGuidanceKey(glyph?: string | null): GuidanceKey {
    const base = glyph ? [...glyph].find(ch => /[\u0621-\u064A\u0671]/.test(ch)) ?? glyph : '';
    switch (base) {
        case 'ء':
        case 'أ':
        case 'إ':
        case 'ؤ':
        case 'ئ':
        case 'ٱ': return 'hamza';
        case 'ث': return 'tha';
        case 'ح': return 'ha_throat';
        case 'ه': return 'ha_soft';
        case 'ع': return 'ayn_throat';
        case 'خ':
        case 'غ': return 'kha_ghayn';
        case 'ق': return 'qaf_kaf';
        case 'ص': return 'sad_sin';
        case 'ط': return 'ta_emph';
        case 'ض': return 'dad_dal';
        case 'ذ': return 'dhal_zay';
        case 'ظ': return 'zha_emph';
        case 'ر': return 'ra_trill';
        default: return 'letter';
    }
}

export function frenchGuidance(finding: PracticeFinding, retry = false, unclear = false) {
    function category(): keyof typeof frenchCues {
        if (finding.kind === 'word' && finding.incomplete) return 'unclear_onset';
        if (unclear) {
            const vowel = finding.kind === 'word' ? undefined : finding.referenceVowelForRetry;
            return ({31:'fatha',32:'kasra',33:'damma'} as const)[vowel as 31|32|33] ?? 'unclear';
        }
        if (finding.kind === 'word') return finding.incomplete ? 'incomplete' : 'omitted';
        if (finding.kind === 'qalqalah') return 'qalqala';
        if (finding.kind === 'shadda') return 'shadda';
        const rule: string = finding.check;
        if (rule === 'ghunnah' || rule === 'tafkhim' || rule === 'tarqiq') return rule;
        if (finding.kind === 'letter') {
            const key = makhrajGuidanceKey(finding.targetGlyph ?? finding.letter);
            return finding.check === 'cons_del' && key === 'letter' ? 'letter_missing' : key;
        }
        if (finding.kind === 'haraka') {
            if (finding.correctedLetter) return 'letter_fixed';
            if (finding.check === 'vowel_ins') return 'extra_vowel';
            const vowels: Record<number, string> = {31:'a',32:'i',33:'ou'};
            const target = vowels[finding.expected ?? -1];
            const heard = vowels[finding.heard ?? -1];
            const cue = finding.check === 'vowel_del' ? 'missing_' + target
                : finding.check === 'vowel_sub' ? heard + '_' + target : '';
            if (Object.hasOwn(frenchCues, cue)) return cue as keyof typeof frenchCues;
            return ({31:'fatha',32:'kasra',33:'damma'} as const)[finding.expected as 31|32|33] ?? 'vowel';
        }
        if (finding.correctedVowel) return 'vowel_now_long';
        if (finding.check === 'short_to_long' || (finding.counts?.length && finding.heard !== undefined && finding.heard > Math.max(...finding.counts))) return 'madd_long';
        return finding.counts?.length === 1 && finding.counts[0] === 2 ? 'madd_two' : 'madd_short';
    }
    const key = category();
    const index = Number(retry && !(unclear && key !== 'unclear'));
    return { file: `guide_${key}_${index + 1}`, text: frenchCues[key][index] };
}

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
        if (finding.check === 'short_to_long' || (finding.counts?.length && finding.heard !== undefined && finding.heard > Math.max(...finding.counts))) return 'madd_long';
        return 'madd_short';
    }
    return 'letter';
}

export function detailedFindingExplanation(finding: PracticeFinding, wordText: string, lang: MemoryLang): string {
    if (finding.kind === 'word') {
        if (finding.incomplete) return lang === 'fr' ? 'Son incomplet. Redis le mot en entier.' :
            lang === 'en' ? 'Incomplete sound. Say the entire word again.' : 'أعد الكلمة كاملة.';
        if (lang === 'en') return `Skipped word « ${wordText} » — listen and repeat it.`;
        if (lang === 'ar') return `كلمة ناقصة « ${wordText} » — استمع ثم كررها.`;
        return `Mot omis « ${wordText} » — écoute puis répète-le.`;
    }
    if (finding.kind === 'letter') {
        const exp = finding.targetGlyph || finding.letter || finding.target;
        const obs = finding.observedGlyph;
        if (finding.check === 'cons_del') {
            if (lang === 'en') return `Missing letter « ${exp} » in ${wordText}.`;
            if (lang === 'ar') return `حرف ناقص « ${exp} » في ${wordText}.`;
            return `Lettre « ${exp} » manquante dans ${wordText}.`;
        }
        if (obs && finding.targetGlyph && obs !== exp) {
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
        const obs = finding.observedGlyph;
        if (finding.check === 'vowel_ins') {
            if (lang === 'en') return 'Connect the consonants without adding a vowel.';
            if (lang === 'ar') return 'صِل الحرفين من غير إضافة حركة.';
            return 'Enchaîne sans ajouter de voyelle' + (finding.letter ? ' après « ' + finding.letter + ' ».' : '.');
        }
        if (lang === 'fr') {
            const names: Record<number,string> = {31:'a',32:'i',33:'ou'};
            const target = names[finding.expected ?? -1], heard = names[finding.heard ?? -1];
            const letter = finding.letter ? 'Sur « ' + finding.letter + ' », ' : '';
            if (target && finding.check === 'vowel_del') return letter + 'fais entendre le « ' + target + ' » bref qui manque.';
            if (target && heard && heard !== target) return letter + 'remplace le « ' + heard + ' » par un « ' + target + ' » bref.';
        }
        if (finding.check === 'vowel_del') {
            if (lang === 'en') return `Missing vowel « ${exp} » — pronounce it clearly.`;
            if (lang === 'ar') return `حركة ناقصة « ${exp} » — أتمّها بوضوح.`;
            return `Voyelle manquante (${exp}) — marque bien la haraka.`;
        }
        if (obs && finding.targetGlyph && obs !== exp) {
            if (lang === 'en') return `Vowel error: heard « ${obs} » instead of « ${exp} ».`;
            if (lang === 'ar') return `خطأ في الحركة: قرأت « ${obs} » بدل « ${exp} ».`;
            return `Voyelle incorrecte : tu as lu « ${obs} » au lieu de « ${exp} ».`;
        }
        if (lang === 'en') return `Watch the vowel (${exp}) on this word.`;
        if (lang === 'ar') return `انتبه للحركة (${exp}) في هذه الكلمة.`;
        return `Attention à la voyelle (${exp}) sur ce mot.`;
    }
    if (finding.kind === 'madd') {
        // short_to_long and long_to_short carry phoneme IDs, not time counts.
        const counts = finding.check === 'madd' ? finding.counts : undefined;
        const heard = finding.heard;
        if (counts?.length && heard !== undefined && lang === 'fr') {
            const where = finding.letter ? ' sur « ' + finding.letter + ' »' : '';
            return heard + ' temps estimés' + where + '. Vise ' + counts.join(' ou ') + ' temps.';
        }
        if (finding.check === 'short_to_long' || (counts?.length && heard !== undefined && heard > Math.max(...counts))) {
            if (lang === 'en') return `Vowel too long — keep this vowel short.`;
            if (lang === 'ar') return `مدّ زائد — قصّر هذه الحركة.`;
            return `Voyelle trop longue — raccourcis cette voyelle.`;
        }
        if (lang === 'en') return 'Hold the vowel longer.';
        if (lang === 'ar') return 'أطِل المدّ.';
        return 'Prolonge la voyelle' + (finding.letter ? ' sur « ' + finding.letter + ' ».' : '.');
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

    private cancelPlayback?: () => void;

    /** Preview playback is always routed through the same audio element as
     * automatic corrections. Never animate the teacher for the learner's take. */
    async previewWord(url: string, learner: boolean): Promise<boolean> {
        this.stop();
        return this.playAudioUrl(url, this.runId, !learner);
    }

    stop() {
        this.cancelPlayback?.();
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

    private playAudioUrl(url: string, myRun: number, animateMouth: boolean, rate = 1.0): Promise<boolean> {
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
                el.playbackRate = Math.max(0.5, Math.min(1.5, rate));
                el.currentTime = 0;
            } catch {
                // ignore seek errors before metadata
            }

            let settled = false;
            const done = (ok: boolean) => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timeout);
                this.cancelPlayback = undefined;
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

            const timeout = window.setTimeout(() => {
                el.pause();
                done(false);
            }, 12_000);
            this.cancelPlayback = () => done(false);
            el.onended = () => done(true);
            el.onerror = () => done(false);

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
                    if (settled || myRun !== this.runId) {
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
     * Full Virtual Sheikh correction turn with 3-tier pedagogical escalation:
     * - Attempt 0: exact Makhraj/Tajwid explanation (FR/AR/EN) + model word at 1.0×
     * - Attempt 1: concise retry cue + Auto-A/B (user's voice → 280ms → slowed model 0.78×)
     * - Attempt 2+: slow the same target further. Never speak its neighbour.
     */
    async guideCorrection({
        finding,
        surah,
        ayah,
        wordPosition,
        wordText,
        lang,
        isRetry,
        attempt,
        unclear,
        userClipUrl,
        speakExplanation,
    }: {
        finding: PracticeFinding;
        surah: number;
        ayah: number;
        wordPosition: number;
        wordText: string;
        lang: MemoryLang;
        isRetry: boolean;
        attempt?: number;
        unclear?: boolean;
        userClipUrl?: string;
        speakExplanation: boolean;
    }): Promise<boolean> {
        this.stop();
        const myRun = this.runId;
        const effectiveAttempt = attempt ?? (isRetry ? 1 : 0);
        const cue = lang === 'fr' && speakExplanation ? frenchGuidance(finding, isRetry || effectiveAttempt > 0, unclear) : undefined;
        const explanation = cue?.text ?? (unclear
            ? {fr:'Redis le mot en entier.',en:'Say the whole word again.',ar:'أعد الكلمة كاملة.'}[lang]
            : detailedFindingExplanation(finding, wordText, lang));
        this.emit({ subtitle: explanation });

        // 1. Sheikh explains clearly what went wrong (in FR / AR / EN)
        if (speakExplanation) {
            const clipKey: CoachClipKey = isRetry || unclear ? 'retry' : clipKeyForFinding(finding);
            const maxVar = CLIP_VARIANTS[clipKey] ?? 1;
            const pick = 1 + Math.floor(Math.random() * maxVar);
            const file = cue?.file ?? `${clipKey}_${pick}`;
            await this.playAudioUrl(`/coach-audio/${lang}/${file}.m4a`, myRun, true, 1.0);
            if (myRun !== this.runId) return false;
            await new Promise(r => window.setTimeout(r, 140));
            if (myRun !== this.runId) return false;
        }

        const verseKey = surah + ':' + ayah;
        const wordUrl = quranWordAudioUrl(verseKey, wordPosition);
        if (!wordUrl) return false;

        // Tier 2 (Attempt 1): Auto-A/B ("Ta voix" → 280ms → Slowed model 0.78×)
        if (effectiveAttempt === 1 && !unclear && finding.kind !== 'word' && userClipUrl) {
            this.emit({
                subtitle: lang === 'ar'
                    ? 'استمع للفرق: صوتك ثم القارئ ببطء…'
                    : lang === 'en'
                        ? 'Listen to the difference: your voice, then slow model…'
                        : 'Écoute la différence : ta voix, puis le modèle ralenti…',
            });
            await this.playAudioUrl(userClipUrl, myRun, false, 1.0);
            if (myRun !== this.runId) return false;
            await new Promise(r => window.setTimeout(r, 280));
            if (myRun !== this.runId) return false;
            return this.playAudioUrl(wordUrl, myRun, speakExplanation, 0.78);
        }

        // A fresh word is checked after each model. Do not feed a
        // neighbouring word into a one-word exercise or escalate on noise.
        const rate = unclear ? 1 : effectiveAttempt >= 2 ? 0.68 : effectiveAttempt === 1 ? 0.78 : 1;
        return this.playAudioUrl(wordUrl, myRun, speakExplanation, rate);
    }

    async compareWord(clipUrl: string, wordUrl: string): Promise<boolean> {
        this.stop();
        const run = this.runId;
        if (!await this.playAudioUrl(clipUrl, run, false) || run !== this.runId) return false;
        return this.playAudioUrl(wordUrl, run, true);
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
