import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {expect, it, vi} from 'vitest';
import chapters from './interactiveMushaf/chapters.json';
import frenchPassages from './safhaFrenchPassages.json';

type Block={start:number;end:number;text:string;review?: string};
function blocks(s:number,lang:string):Block[] {
    return JSON.parse(readFileSync(resolve('public/tafsirs/safha',s+'.'+lang+'.json'),'utf8')).blocks;
}
it('relie chaque verset à un unique commentaire arabe et anglais, avec des bornes identiques',()=>{
    for (const chapter of chapters) {
        const ar=blocks(chapter.id,'ar'),en=blocks(chapter.id,'en');
        expect(ar.map(b=>[b.start,b.end])).toEqual(en.map(b=>[b.start,b.end]));
        let expected=1;
        for (const block of ar) {
            expect(block.start).toBe(expected);
            expect(block.end).toBeGreaterThanOrEqual(expected);
            expect(/[ء-ي]/u.test(block.text)).toBe(true);
            expected=block.end+1;
        }
        expect(expected).toBe(chapter.count+1);
    }
}, 30_000);

it('conserve intégralement et dans l’ordre les textes de la révision Safha retenue', () => {
    // SHA-256 of all source Markdown passage bodies in reading order, joined
    // with blank lines. Moving a block boundary must not alter either text.
    const sourceHashes = {
        ar: 'dd37a2fc1e66f03e86473ab7c4ee69ddb2c831effee805348a668573789f84c4',
        en: 'f348c9d1ba8f88c2616b86aa15de4db32fb98fb3ce26477418f7b3bf16514843'
    };
    for (const [language, expected] of Object.entries(sourceHashes)) {
        const digest = createHash('sha256');
        for (const chapter of chapters) {
            if (chapter.id > 1) digest.update('\n\n');
            digest.update(blocks(chapter.id, language).map(b => b.text).join('\n\n'));
        }
        expect(digest.digest('hex')).toBe(expected);
    }
}, 30_000);
it('réserve la disponibilité française aux passages livrés en entier',()=>{
    const available:number[][]=[];
    for (const chapter of chapters) {
        const ar=blocks(chapter.id,'ar');
        for (const b of blocks(chapter.id,'fr')) {
            expect(ar.some(a=>a.start===b.start&&a.end===b.end)).toBe(true);
            const fileName = chapter.id + '.' + b.start + (b.end > b.start ? '-' + b.end : '');
            const frenchDir = resolve('scripts/tafsir-fr');
            const source = b.review === 'local-models'
                ? JSON.parse(readFileSync(resolve(frenchDir, 'automatique', fileName + '.json'), 'utf8')).text
                : readFileSync(resolve(frenchDir, fileName + '.md'), 'utf8').trim();
            expect(b.text).toBe(source);
            available.push([chapter.id,b.start,b.end]);
        }
    }
    expect(frenchPassages).toEqual(available);
});

it('ouvre le même commentaire depuis chaque verset du passage et respecte les changements de passage', async () => {
    const {fetchTafsir} = await import('./tafsirApi');
    const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
        const path = String(input);
        if (!/^\/tafsirs\/safha\/\d+\.fr\.json$/.test(path)) {
            throw new Error('Ressource inattendue : ' + path);
        }
        return new Response(readFileSync(resolve('public', path.slice(1)), 'utf8'));
    });
    try {
        for (const [surah, start, end] of frenchPassages) {
            const expected = blocks(surah, 'fr').find(block => block.start === start)!;
            for (let ayah = start; ayah <= end; ayah++) {
                const entry = await fetchTafsir('safha_fr', surah, ayah);
                expect(entry?.verse_key).toBe(surah + ':' + ayah);
                expect(entry?.text).toBe(expected.text);
                expect(entry?.passage).toMatchObject({start, end});
            }
        }
        for (const chapter of chapters) {
            const translated = blocks(chapter.id, 'fr');
            const missing = Array.from({length: chapter.count}, (_, i) => i+1)
                .find(ayah => !translated.some(b => b.start <= ayah && ayah <= b.end));
            if (missing) expect(await fetchTafsir('safha_fr', chapter.id, missing)).toBeNull();
        }
    } finally {
        request.mockRestore();
    }
});

it('termine Al-Fâtiha sur « âmîn » et ouvre Al-Baqara avec sa basmala puis son titre', () => {
    for (const [lang, ending, basmala, title] of [
        ['ar', 'إِنَّكَ لم تقل: آمين" .', '[بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ] ', 'تَفْسِيرُ سُورَةِ الْبَقَرَةِ'],
        ['en', `Because you did not say amin.'"`, 'In the name of God, the Most Gracious, the Most Merciful', 'Tafsir of Surat al-Baqarah'],
        ['fr', '“Parce que tu n’as pas dit âmîn.” »', '[Au nom d’Allah, le Tout Miséricordieux, le Très Miséricordieux.]', '# La sourate Al-Baqara']
    ]) {
        const last = blocks(1, lang).at(-1)!;
        expect(last.start).toBe(7);
        expect(last.text.endsWith(ending)).toBe(true);
        expect(blocks(2, lang)[0].text.startsWith(basmala + '\n\n' + title + '\n\n')).toBe(true);
    }
});

it.each([
    [29, 'ar', 'تَفْسِيرُ سورة العنكبوت', '[وَاللَّهُ أَعْلَمُ. آخِرُ تَفْسِيرِ سُورَةِ "الْقَصَصِ"]', 'بسم الله الرحمن الرحيم'],
    [29, 'en', 'Tafsir of Surat al-Ankabut', 'End of the tafsir of Surat al-Qasas.', 'In the name of Allah'],
    [36, 'ar', 'تَفْسِيرُ سُورَةِ يس', 'آخَرُ تَفْسِيرِ سُورَةِ "فَاطِرٍ" ولله الحمد والمنة.', '[وَهِيَ] مَكِّيَّةٌ.'],
    [36, 'en', 'Tafsir of Surat Ya-Sin', 'to Allah belongs praise and grace.', '[It is] Meccan.'],
    [67, 'ar', 'تَفْسِيرُ سُورَةِ الْمُلْكِ', '﴿ثَيِّبَاتٍ وَأَبْكَارًا﴾', 'وَهِيَ مَكِّيَّةٌ.'],
    [67, 'en', 'Commentary on Surat al-Mulk', '{Previously married and virgins}.', 'It is Meccan.']
] as const)('place le titre et l’introduction dans la sourate %i (%s)', (surah, lang, title, ending, intro) => {
    const last = blocks(surah - 1, lang).at(-1)!;
    expect(last.text.trimEnd().endsWith(ending)).toBe(true);
    expect(blocks(surah, lang)[0].text.startsWith(title + '\n\n' + intro)).toBe(true);
});
