import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import cues from '../data/coachGuidanceFr.json';
import { frenchGuidance } from './webCoachVoiceDirector';

const web = 'public/coach-audio/fr';
const ios = 'ios/App/App/TajwidData/CoachAudio/fr';
const files = (dir: string) => readdirSync(dir).filter(name => name.endsWith('.m4a')).sort();

it('ships the complete French voice with distinct AAC containers and matching native copies', () => {
    const variants = { greet: 2, farewell: 1, praise: 2, prompt_try: 3, retry: 3, letter: 2, haraka: 2,
        madd_short: 2, madd_long: 1, qalqala: 2, shadda: 1, word_omit: 2 };
    const expected = Object.entries(variants).flatMap(([name, count]) =>
        Array.from({ length: count }, (_, i) => name + '_' + (i + 1) + '.m4a'));
    for (const [name, lines] of Object.entries(cues)) {
        lines.forEach((_, i) => expected.push('guide_' + name + '_' + (i + 1) + '.m4a'));
    }
    expect(expected.length).toBeGreaterThanOrEqual(109);
    expect(files(web)).toEqual(expected.sort());
    const native = existsSync('ios/App');
    if (native) expect(files(ios)).toEqual(expected);
    const digest = (dir: string, name: string) => {
        const data = readFileSync(dir + '/' + name);
        expect(data.toString('ascii', 4, 8)).toBe('ftyp');
        expect(data.includes('mp4a')).toBe(true);
        return createHash('sha256').update(data).digest('hex');
    };
    const hashes = expected.map(name => digest(web, name));
    expect(new Set(hashes).size).toBe(expected.length);
    if (native) expect(expected.map(name => digest(ios, name))).toEqual(hashes);
});

it('matches the first and second French prompts to the target consonant', () => {
    const letters = { 'حَ':'ha_throat', 'ه':'ha_soft', 'ع':'ayn_throat', 'غ':'kha_ghayn',
        'ق':'qaf_kaf', 'ص':'sad_sin', 'ط':'ta_emph', 'ض':'dad_dal', 'ذ':'dhal_zay',
        'ظ':'zha_emph', 'ر':'ra_trill', 'أ':'hamza', 'ث':'tha', 'ب':'letter_missing' };
    for (const [letter, key] of Object.entries(letters)) {
        const finding = { kind:'letter', check:'cons_del', letter, unit:1, word:1,
            experimental:false, target:'Lettre', observed:'Absente' } as const;
        expect(frenchGuidance(finding).file).toBe('guide_' + key + '_1');
        expect(frenchGuidance(finding, true).file).toBe('guide_' + key + '_2');
    }
});
