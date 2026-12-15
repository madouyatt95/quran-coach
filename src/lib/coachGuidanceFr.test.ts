import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import frenchCues from '../data/coachGuidanceFr.json';

it('provides a French prompt and retry for every web guidance recording', () => {
    const expected = Object.entries(frenchCues).flatMap(([key, prompts]) => {
        expect(prompts).toHaveLength(2);
        return prompts.map((text, index) => {
            expect(text.trim()).not.toBe('');
            return `guide_${key}_${index + 1}.m4a`;
        });
    });
    const clips = readdirSync('public/coach-audio/fr').filter(name => /^guide_.*\.m4a$/.test(name));
    expect(clips.sort()).toEqual(expected.sort());
});

// Vercel excludes the native project. Check parity when both platforms are present.
it.runIf(existsSync('ios/App'))('keeps the web and iOS French coach prompts in sync', () => {
    const native = readFileSync('ios/App/App/TajwidData/CoachAudio/guidance-fr.json', 'utf8');
    expect(frenchCues).toEqual(JSON.parse(native));
});
