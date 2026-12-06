/** Import a French edition transcribed with standalone "Sourate N" and "Verset A à B" headings.
 * node scripts/process_tafsir.js input.txt output.json [--complet]
 */
import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

const counts = JSON.parse(readFileSync(new URL('../src/lib/interactiveMushaf/chapters.json', import.meta.url))).map(ch => ch.count);
function convert(input, complete) {
    const mapped = {};
    let surah, range, lines = [];
    function flush() {
        if (!range) return;
        const text = lines.join('\n').trim();
        if (!text) throw Error('Commentaire vide pour ' + surah + ':' + range[0]);
        for (let a = range[0]; a <= range[1]; a++) {
            const key = surah + ':' + a;
            if (Object.hasOwn(mapped, key)) throw Error('Passages superposés pour ' + key);
            mapped[key] = text;
        }
        range = undefined;
        lines = [];
    }
    for (const raw of input.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const line = raw.trim();
        const chapter = /^Sourate\s+(\d+)(?:\s*[:–—-]\s*.+)?$/iu.exec(line);
        const passage = /^Versets?\s+(\d+)(?:\s*(?:à|[-–—])\s*(\d+))?\s*:?$/iu.exec(line);
        if (chapter) {
            flush();
            surah = Number(chapter[1]);
            if (!counts[surah - 1]) throw Error('Sourate inconnue : ' + surah);
        } else if (passage) {
            flush();
            const from = Number(passage[1]), to = Number(passage[2] ?? passage[1]);
            if (!surah || from < 1 || to < from || to > counts[surah - 1]) throw Error('Plage invalide : ' + line);
            range = [from, to];
        } else if (range) lines.push(raw);
        else if (line) throw Error('Texte hors passage à rattacher avant import : ' + line.slice(0, 60));
    }
    flush();
    const actual = Object.keys(mapped).length, expected = counts.reduce((sum,n) => sum + n, 0);
    if (!actual || (complete && actual !== expected)) throw Error('Couverture : ' + actual + ' / ' + expected + ' versets');
    return mapped;
}

try {
    const [input, output = 'french_ibnkathir_local.json', flag] = process.argv.slice(2);
    if (!input || output.startsWith('--') || (flag && flag !== '--complet') || resolve(input) === resolve(output)) {
        throw Error('Usage : node scripts/process_tafsir.js input.txt output.json [--complet]');
    }
    const data = convert(readFileSync(input, 'utf8'), flag === '--complet');
    const tmp = output + '.' + randomUUID() + '.tmp';
    try {
        writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', {flag:'wx'});
        renameSync(tmp, output);
    } finally { try { unlinkSync(tmp); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
    console.log(Object.keys(data).length + ' versets indexés');
} catch (e) {
    console.error(e.message);
    process.exitCode = 1;
}
