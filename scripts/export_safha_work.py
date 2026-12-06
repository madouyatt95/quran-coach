"""Write a private bilingual working passage once all of its segments have a second translation."""
import argparse
from html import escape
import json
from pathlib import Path
import sqlite3
from tempfile import NamedTemporaryFile

from audit_safha_local import VERSION
from draft_safha_local import ROOT, digest, sections


def export_passage(db, folder, surah, start, end, block=None):
    if block is None:
        chapter = json.loads((ROOT / f'public/tafsirs/safha/{surah}.ar.json').read_text())
        block = next(b for b in chapter['blocks'] if (b['start'], b['end']) == (start, end))
    audited = db.execute("SELECT 1 FROM sqlite_master WHERE name='machine_audits'").fetchone()
    items = []
    for part, ar in enumerate(sections(block['text']), 1):
        key = digest(f'{surah}:{start}-{end}:{part}:{ar}')
        row = db.execute("SELECT comparison FROM segments WHERE id=? AND draft_stop='stop' AND review_stop='stop'",
                         (key,)).fetchone()
        if not row or not row[0]:
            return
        review = (db.execute('SELECT french,status,history FROM machine_audits WHERE id=? AND basis=? AND version=?',
                             (key, row[0], VERSION)).fetchone() if audited else None)
        status = {'checked': 'Contrôle automatique passé', 'flagged': 'Point à corriger'}.get(
            review[1] if review else None, 'Contrôle approfondi en attente')
        french = review[0] if review else row[0]
        issues = json.loads(review[2])[-1] if review else []
        items.append((ar, french, status, issues))
    if not items:
        return
    title = f'Tafsir d’Ibn Kathîr · {surah}:{start}' + (f'–{end}' if end != start else '')
    cards = []
    for part, (ar, fr, status, issues) in enumerate(items, 1):
        notes = '<ul>' + ''.join('<li>' + escape(issue) + '</li>' for issue in issues) + '</ul>' if issues else ''
        cards.append(f'<section><h2>Passage {part} · {status}</h2><div class="columns"><p>{escape(fr)}</p>'
                     f'<p lang="ar" dir="rtl">{escape(ar)}</p></div>{notes}</section>')
    html = '''<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>''' + title + '''</title>
<style>body{margin:2rem auto;max-width:76rem;padding:0 1rem;color:#242422;background:#f8f6f1;font:1rem/1.6 system-ui}h1{font:2rem Georgia}h2{font-size:.95rem}section{border-top:1px solid #c9c4b8;padding:1rem 0}.columns{display:grid;grid-template-columns:1fr 1fr;gap:2rem}.columns p{margin:0;white-space:pre-line}.columns [lang=ar]{font:1.35rem/1.8 serif}li{color:#7a3d20}@media(max-width:46rem){.columns{grid-template-columns:1fr;gap:1rem}}</style><main><h1>''' + title + '''</h1>
<p>Traduction de travail produite et comparée à l’arabe sur ce Mac. La validation éditoriale de ce passage reste à faire.</p>''' + ''.join(cards) + '''<footer>Ibn Kathîr, Tafsîr al-Qur’ân al-‘Azîm. Source arabe de l’édition Safha, Yvette Z, CC BY 4.0.</footer></main></html>'''
    output = folder / 'passages-de-travail'
    if output.resolve().is_relative_to(ROOT):
        raise ValueError('Conserver la traduction de travail hors du dépôt.')
    output.mkdir(exist_ok=True)
    file = output / (f'{surah}.{start}' + (f'-{end}' if start != end else '') + '.html')
    with NamedTemporaryFile(mode='w', encoding='utf8', dir=output, delete=False) as tmp:
        tmp.write(html)
    Path(tmp.name).replace(file)
    return file


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', type=Path)
    parser.add_argument('sourate', type=int)
    args = parser.parse_args()
    base = args.base.resolve()
    with sqlite3.connect(base.as_uri() + '?mode=ro', uri=True) as db:
        chapter = json.loads((ROOT / f'public/tafsirs/safha/{args.sourate}.ar.json').read_text())
        for b in chapter['blocks']:
            path = export_passage(db, base.parent, args.sourate, b['start'], b['end'], b)
            if path:
                print(path.name)
