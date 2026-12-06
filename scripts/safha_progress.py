"""Bilan local du corpus français et des segments de travail, sans inférence.

    python3 scripts/safha_progress.py --base /chemin/atelier-fr.sqlite

Le JSON et le bilan HTML placés à côté de la base ne contiennent que des
compteurs, coordonnées et liens locaux vers les passages de travail.
"""
import argparse
from collections import Counter, defaultdict
from contextlib import closing
from datetime import datetime, timezone
from html import escape
from itertools import groupby
import json
import os
from pathlib import Path
import sqlite3
from urllib.parse import quote

from assemble_safha_local import filename, segment_keys, write_atomic
from audit_safha_local import COUNTER_VERSION, VERSION
from draft_safha_local import ROOT

STAGES = {
    'a_traduire': 'Aucun premier brouillon disponible.',
    'brouillon_incomplet': 'Première traduction vide ou interrompue.',
    'brouillon': 'Premier brouillon terminé, seconde traduction en attente.',
    'comparaison_incomplete': 'Seconde traduction vide ou interrompue.',
    'a_controler': 'Seconde traduction terminée, contrôle automatique en attente.',
    'controle': 'Contrôle automatique passé pour la traduction actuelle.',
    'signale': 'Point signalé par le contrôle automatique.',
    'retrotraduction': 'Point signalé, rétrotraduction en attente.',
    'contrelecture': 'Point signalé, comparaison de la rétrotraduction en attente.',
    'a_corriger': 'Point toujours signalé après la contre-lecture, correction éditoriale requise.',
}
FLAGS = {'signale', 'retrotraduction', 'contrelecture', 'a_corriger'}
LABELS = {'a_traduire': 'À traduire', 'brouillon_incomplet': 'Brouillon incomplet', 'brouillon': 'Brouillon',
          'comparaison_incomplete': 'Comparaison incomplète', 'a_controler': 'À contrôler', 'controle': 'Contrôlé',
          'signale': 'Signalé', 'retrotraduction': 'Rétrotraduction en attente',
          'contrelecture': 'Contre-lecture en attente', 'a_corriger': 'À corriger'}
COUNTS = ('versets_source', 'passages_source', 'segments_source', 'versets_integres', 'passages_integres',
          'segments_integres', 'passages_integres_par_controle_automatique', 'passages_brouillon_complet_hors_edition',
          'segments_avec_brouillon_hors_edition', 'passages_controles_hors_edition', 'segments_controles_hors_edition',
          'passages_signales_hors_edition', 'segments_signales_hors_edition', 'segments_sortie_incomplete_hors_edition')


def read_states(db):
    # Only current, non-empty translations can pass. Project small flags in SQLite so
    # neither the full texts nor the potentially much larger audit histories leave it.
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    audit, counter, joins = 'NULL', 'NULL', ''
    if 'machine_audits' in tables:
        joins = ''' LEFT JOIN machine_audits a ON a.id=s.id AND a.version=:version AND a.basis=s.comparison'''
        audit = "CASE WHEN a.status='flagged' OR length(trim(a.french))>0 THEN a.status END"
        if 'counter_audits' in tables:
            counter = """CASE WHEN a.status='flagged' THEN (SELECT c.stage FROM counter_audits c
                WHERE c.id=a.id AND c.protocol=:protocol AND c.version=a.version AND c.basis=a.basis
                AND c.origin=a.french ORDER BY c.attempt DESC LIMIT 1) END"""
    rows = db.execute(f'''SELECT s.id,s.draft_stop,s.review_stop,
        length(trim(s.draft))>0,length(trim(s.comparison))>0,{audit},{counter}
        FROM segments s {joins} WHERE s.draft IS NOT NULL OR s.draft_stop IS NOT NULL
          OR s.comparison IS NOT NULL OR s.review_stop IS NOT NULL''', {'version': VERSION, 'protocol': COUNTER_VERSION})
    states = {}
    for key, draft_stop, review_stop, draft, comparison, audit_status, counter_stage in rows:
        if draft_stop != 'stop' or not draft:
            stage = 'brouillon_incomplet'
        elif review_stop is None and comparison is None:
            stage = 'brouillon'
        elif review_stop != 'stop' or not comparison:
            stage = 'comparaison_incomplete'
        elif audit_status == 'checked':
            stage = 'controle'
        elif audit_status == 'flagged':
            stage = {'needs_editor': 'a_corriger', 'awaiting_reverse': 'retrotraduction',
                     'awaiting_comparison': 'contrelecture'}.get(counter_stage, 'signale')
        else:
            stage = 'a_controler'
        states[key] = stage
    return states


def part_ranges(parts):
    spans = []
    for _, group in groupby(enumerate(parts), key=lambda pair: pair[1] - pair[0]):
        values = [part for _, part in group]
        spans.append(str(values[0]) if len(values) == 1 else f'{values[0]}-{values[-1]}')
    return ','.join(spans)


def work_directory(db):
    database = next(row[2] for row in db.execute('PRAGMA database_list') if row[1] == 'main')
    return Path(database).parent if database else None


def html_view(report, json_path, folder):
    def number(n):
        return f'{n:,}'.replace(',', ' ')

    def card(value, label):
        return f'<div><strong>{value}</strong><span>{label}</span></div>'

    def span(first, last):
        return str(first) if first == last else f'{first}–{last}'

    counts = report['totaux']
    cards = ''.join([
        card(f"{report['sourates_entierement_integrees']} / {report['sourates_source']}", 'sourates entièrement intégrées'),
        card(f"{number(counts['versets_integres'])} / {number(counts['versets_source'])}", 'versets couverts en français'),
        card(number(counts['segments_avec_brouillon_hors_edition']), 'segments avec brouillon hors édition'),
        card(number(counts['segments_controles_hors_edition']), 'segments contrôlés hors édition'),
        card(number(counts['segments_signales_hors_edition']), 'segments signalés hors édition'),
    ])
    rows = []
    for chapter in report['sourates']:
        surah = chapter['sourate']
        pending = []
        for item in chapter['restant_a_integrer']:
            parts = ' · '.join(f'{LABELS[stage]} ({nums})' for stage, nums in item['parties'].items())
            pending.append(f'<li><b>{span(*item["versets"])}</b> {parts}</li>')
        details = (f'<details><summary>Passages à intégrer ({len(pending)})</summary><ul>{"".join(pending)}</ul></details>'
                   if pending else 'Intégration complète')
        links = []
        for first, last in chapter['passages_de_travail']:
            file = folder / 'passages-de-travail' / (filename(surah, first, last) + '.html')
            href = quote(os.path.relpath(file, json_path.parent))
            links.append(f'<a href="{href}">{surah}:{span(first, last)}</a>')
        if links:
            details += '<div class="links">Fiches de travail ' + ' · '.join(links) + '</div>'
        rows.append(f'<tr><th scope="row">{surah}. {escape(chapter["nom"])}</th>'
                    f'<td>{chapter["passages_source"]}</td><td>{chapter["passages_brouillon_complet_hors_edition"]}</td>'
                    f'<td>{chapter["passages_controles_hors_edition"]}</td><td>{chapter["passages_integres"]}</td>'
                    f'<td>{details}</td></tr>')
    legend = ''.join(f'<li><b>{LABELS[stage]}</b> — {escape(text)}</li>'
                     for stage, text in STAGES.items())
    return f'''<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tafsir d’Ibn Kathîr · Avancement de l’édition française</title>
<style>
*{{box-sizing:border-box}}html{{color-scheme:light dark}}body{{margin:2rem auto;max-width:76rem;padding:0 1rem;
font:1rem/1.5 system-ui;color:#242b28;background:#faf9f5}}h1{{font:2.1rem Georgia,serif;line-height:1.15}}
a{{color:#075b4c}}.stats{{display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:1rem;
margin:1.5rem 0}}.stats div{{border-top:2px solid #6c857b;padding:.6rem 0}}.stats strong,.stats span{{display:block}}
.stats strong{{font-size:1.5rem}}table{{border-collapse:collapse;width:100%;margin-bottom:1.5rem}}td,th{{padding:.5rem;
text-align:left;vertical-align:top;border-bottom:1px solid #b7c1bc}}td:nth-child(n+2):nth-child(-n+5){{text-align:right}}
.scroll{{overflow-x:auto}}caption{{text-align:left;font-weight:bold;margin:1rem 0}}summary{{cursor:pointer}}
.links{{margin-top:.25rem}}ul{{padding-inline-start:1.2rem}}@media(prefers-color-scheme:dark){{body{{background:#171c1a;
color:#edf0ec}}a{{color:#9edbca}}td,th{{border-color:#516059}}}}
</style></head><body><main><h1>Tafsir d’Ibn Kathîr · Édition française</h1>
<p>{escape(report['resume'])}</p><p>Relevé UTC du <time>{report['date_utc'][:10]} à {report['date_utc'][11:19]}</time>.
<a href="{quote(json_path.name)}">Données JSON</a></p><div class="stats">{cards}</div>
<p>Chaque ligne compte des passages entiers. Les colonnes « Brouillon » et « Contrôlé » portent sur les passages
hors édition. Un passage contrôlé a aussi un brouillon complet. Le contrôle automatique indique le résultat des modèles locaux.
Les fiches donnent accès aux textes de travail disponibles sur ce Mac.</p>
<div class="scroll"><table><caption>Avancement par sourate</caption><thead><tr><th>Sourate</th><th>Source</th>
<th>Brouillon</th><th>Contrôlé</th><th>Intégré</th><th>Versets et parties</th></tr></thead><tbody>{''.join(rows)}</tbody>
</table></div><details><summary>Étapes des parties de chaque passage</summary><ul>{legend}</ul></details></main></body></html>'''


class ProgressReport:
    def __init__(self, root=ROOT):
        self.root = Path(root)
        self.corpus = self.root / 'public/tafsirs/safha'
        self.chapters = json.loads((self.root / 'src/lib/interactiveMushaf/chapters.json').read_text())
        self.cache = {}

    def chapter(self, surah, language):
        path = self.corpus / f'{surah}.{language}.json'
        stat = path.stat()
        fingerprint = (stat.st_ino, stat.st_mtime_ns, stat.st_size)
        if path not in self.cache or self.cache[path][0] != fingerprint:
            blocks = json.loads(path.read_text(encoding='utf-8'))['blocks']
            if language == 'ar':
                index = {(b['start'], b['end']): segment_keys(surah, b['start'], b['end'], b['text']) for b in blocks}
                if len(index) != len(blocks) or not all(index.values()):
                    raise ValueError(f'Passage arabe sans segments ou en double dans la sourate {surah}.')
            else:
                index = {(b['start'], b['end']): b.get('review') for b in blocks if b['text'].strip()}
            self.cache[path] = fingerprint, index
        return self.cache[path][1]

    def snapshot(self, db, queue_finished=None, folder=None):
        manifest = self.root / 'src/lib/safhaFrenchPassages.json'
        integrated = {tuple(ref) for ref in json.loads(manifest.read_text())}
        folder = folder or work_directory(db)
        work_files = {p.name for p in (folder / 'passages-de-travail').glob('*.html') if p.is_file()} if folder else set()
        states = read_states(db)
        chapters = []
        totals = Counter(dict.fromkeys(COUNTS, 0))
        completed = 0
        for chapter in self.chapters:
            surah = chapter['id']
            source, french = self.chapter(surah, 'ar'), self.chapter(surah, 'fr')
            counts = Counter(dict.fromkeys(COUNTS, 0))
            remaining = []
            work_passages = []
            for (first, last), keys in source.items():
                if first != counts['versets_source'] + 1 or last < first:
                    raise ValueError(f'Bornes du commentaire arabe incohérentes en {surah}:{first}-{last}.')
                verses = last - first + 1
                counts.update(versets_source=verses, passages_source=1, segments_source=len(keys))
                if filename(surah, first, last) + '.html' in work_files:
                    work_passages.append([first, last])
                if (surah, first, last) in integrated and (first, last) in french:
                    counts.update(versets_integres=verses, passages_integres=1, segments_integres=len(keys))
                    counts['passages_integres_par_controle_automatique'] += french[first, last] == 'local-models'
                    continue
                parts = defaultdict(list)
                for part, key in enumerate(keys, 1):
                    parts[states.get(key, 'a_traduire')].append(part)
                incomplete = len(parts.get('brouillon_incomplet', ()))
                drafts = len(keys) - len(parts.get('a_traduire', ())) - incomplete
                checked = len(parts.get('controle', ()))
                flags = sum(len(parts.get(stage, ())) for stage in FLAGS)
                counts.update(passages_brouillon_complet_hors_edition=drafts == len(keys),
                              segments_avec_brouillon_hors_edition=drafts,
                              passages_controles_hors_edition=checked == len(keys), segments_controles_hors_edition=checked,
                              passages_signales_hors_edition=bool(flags), segments_signales_hors_edition=flags,
                              segments_sortie_incomplete_hors_edition=incomplete + len(parts.get('comparaison_incomplete', ())))
                remaining.append({'versets': [first, last], 'parties': {s: part_ranges(nums) for s, nums in parts.items()}})
            if not counts['passages_source'] or counts['versets_source'] != chapter['count']:
                raise ValueError(f'Couverture du commentaire arabe incomplète dans la sourate {surah}.')
            completed += not remaining
            totals.update(counts)
            chapters.append({'sourate': surah, 'nom': chapter.get('latin', ''), **counts,
                             'restant_a_integrer': remaining, 'passages_de_travail': work_passages})
        prefix = 'File locale terminée. ' if queue_finished else ''
        summary = (f"{prefix}{completed}/{len(chapters)} sourates entièrement intégrées en français. "
                   f"{totals['passages_integres']}/{totals['passages_source']} passages intégrés. "
                   f"Hors édition, {totals['segments_signales_hors_edition']} segments signalés et "
                   f"{totals['segments_sortie_incomplete_hors_edition']} sorties incomplètes.")
        return {'date_utc': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'file_terminee': queue_finished,
                'resume': summary, 'sourates_source': len(chapters), 'sourates_entierement_integrees': completed,
                'totaux': dict(totals), 'etapes_des_parties': STAGES, 'sourates': chapters}

    def write(self, db, path, queue_finished=None):
        path = Path(path).resolve()
        if path.is_relative_to(self.root.resolve()) or path.suffix != '.json':
            raise ValueError('Choisir un fichier de bilan JSON hors du dépôt.')
        folder = work_directory(db) or path.parent
        report = self.snapshot(db, queue_finished, folder)
        html = html_view(report, path, folder)
        write_atomic(path, json.dumps(report, ensure_ascii=False, indent=2) + '\n')
        write_atomic(path.with_suffix('.html'), html)
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--base', required=True, type=Path)
    parser.add_argument('--sortie', type=Path)
    args = parser.parse_args()
    base = args.base.resolve()
    output = args.sortie or base.with_name('progression-fr.json')
    if output.resolve() == base:
        parser.error('La base et le bilan doivent être deux fichiers différents.')
    with closing(sqlite3.connect(base.as_uri() + '?mode=ro', uri=True)) as db:
        report = ProgressReport().write(db, output)
    print(report['resume'])
    print(output.resolve())
    print(output.resolve().with_suffix('.html'))


if __name__ == '__main__':
    main()
