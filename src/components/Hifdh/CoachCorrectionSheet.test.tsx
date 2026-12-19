// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CoachCorrectionSheet } from './CoachCorrectionSheet';
import { MEMORY_COPY } from './memorizationI18n';
import { describeFinding } from './pronunciationFeedback';
import { pronunciationSites } from './pronunciationLive';
import { webCoachDirector } from '../../lib/webCoachVoiceDirector';

vi.mock('../../lib/interactiveMushaf/french', () => ({ loadFrenchWords: async () => ({ '1:1:1': 'sens' }) }));
vi.mock('../../lib/interactiveMushaf/service', () => ({ cachedMushafWord: async () => ({ transliteration: 'phonetic' }) }));

const finding = describeFinding({ kind:'haraka', check:'vowel_sub', word:1, unit:3, expected:33, heard:32, experimental:false },
    pronunciationSites([22,31,22,33,24], 1), id => ({22:'ق', 32:'i', 33:'u'} as Record<number,string>)[id] ?? null);
const props = {
    lang:'fr', dir:'ltr', copy:MEMORY_COPY.fr, ayah:1, first:1, last:1, attempt:1, wordKey:'1:1:1',
    finding, words:['قَقُلْ','بَ'], phase:'repeat', userClipUrl:'ephemeral',
    onCompare: vi.fn(), onLearner: vi.fn(), onReplay: vi.fn(), onRetry: vi.fn(), onSkip: vi.fn(), onStop: vi.fn(),
} as const;
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    root = createRoot(host);
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    webCoachDirector.stop();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

it('magnifies the second consonant with its own vowel, gives access to the three independent previews and the contextual card', async () => {
    await act(async () => { root.render(<CoachCorrectionSheet {...props} />); });
    expect(host.querySelector('.ql-letter-lahn')?.textContent).toBe('قُ');
    expect(host.querySelector('.ql-gloss')?.textContent).toBe('phonetic · sens');
    expect(host.querySelector('.ql-lens-tip')).toBeTruthy();
    expect(host.querySelector('.ql-diag-compare')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('.ql-word-lens')!.click());
    expect(host.querySelector('.is-heard b')?.textContent).toBe('قِ');
    expect(host.querySelector('.is-correct b')?.textContent).toBe('قُ');
    const buttons = host.querySelectorAll<HTMLButtonElement>('.ql-lens-audio button');
    for (const [pos, callback] of [props.onLearner, props.onReplay, props.onCompare].entries()) {
        buttons[pos].click();
        expect(callback).toHaveBeenCalledOnce();
    }
});

it('never guesses the glyph or heard sound during an uncertain attempt and never replays over a live model', async () => {
    await act(async () => root.render(<CoachCorrectionSheet {...props} uncertain phase="model" />));
    expect(host.querySelector('.ql-letter-lahn')).toBeNull();
    expect(host.querySelector('.ql-lens-tip')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('.ql-lens-audio button')!.disabled).toBe(true);
    await act(async () => root.render(<CoachCorrectionSheet {...props} words={['قُلْ']} userClipUrl={undefined} />));
    expect(host.querySelector('.ql-letter-lahn')).toBeNull();
    expect(host.querySelector('.ql-lens-audio')?.textContent).not.toContain('Ma voix');
});

it('plays only the target at reduced speed on the third turn, even on a multiword verse', async () => {
    const plays: { url: string; rate: number }[] = [];
    vi.stubGlobal('Audio', class {
        src = '';
        playbackRate = 1;
        onended?: () => void;
        pause() {}
        play() {
            plays.push({ url:this.src, rate:this.playbackRate });
            queueMicrotask(() => this.onended?.());
            return Promise.resolve();
        }
    });
    const ok = await webCoachDirector.guideCorrection({
        finding, surah:112, ayah:1, wordPosition:2, wordText:'هُوَ', lang:'fr',
        attempt:2, isRetry:true, speakExplanation:false, userClipUrl:'ephemeral',
    });
    expect(ok).toBe(true);
    expect(plays).toEqual([{ url:expect.stringMatching(/112_001_002\.mp3$/), rate:0.68 }]);
});
