"""Relecture locale du Tafsir, sans serveur.

    python3 scripts/review_safha_local.py bilan
    python3 scripts/review_safha_local.py lire --sourate 2 --verset 3
    python3 scripts/review_safha_local.py enregistrer EMPREINTE texte-relu.txt --relu-sur-arabe
    python3 scripts/review_safha_local.py exporter --sourate 2 --verset 3

« lire » affiche le prochain segment à relire ainsi que son empreinte. Pour
reprendre un segment précis, ajouter --partie N à la sourate et au verset.
Les corrections et les passages exportés restent à côté de la base de travail.
"""
import argparse
from collections import Counter
from contextlib import closing
from dataclasses import dataclass
import json
import os
from pathlib import Path
import sqlite3

from draft_safha_local import ROOT, digest, sections
from audit_safha_local import VERSION as AUDIT_VERSION

DEFAULT_DB = ROOT.parent.parent / 'outputs/tafsir/atelier-fr.sqlite'
STATE_ID = 0x53414652


@dataclass(frozen=True)
class Segment:
    surah: int
    start: int
    end: int
    part: int
    arabic: str

    @property
    def key(self):
        return digest(f'{self.surah}:{self.start}-{self.end}:{self.part}:{self.arabic}')

    @property
    def label(self):
        return f'{self.surah}:{self.start}-{self.end} · partie {self.part}'


def current_segments(surah=None, verse=None):
    integrated = {tuple(r) for r in json.loads((ROOT / 'src/lib/safhaFrenchPassages.json').read_text())}
    for s in ([surah] if surah else range(1, 115)):
        chapter = json.loads((ROOT / f'public/tafsirs/safha/{s}.ar.json').read_text())
        for block in chapter['blocks']:
            first, last = block['start'], block['end']
            if verse and not first <= verse <= last:
                continue
            filename = f'{s}.{first}' + (f'-{last}' if first != last else '') + '.md'
            if (s, first, last) in integrated or (ROOT / 'scripts/tafsir-fr' / filename).exists():
                continue
            for i, ar in enumerate(sections(block['text']), 1):
                yield Segment(s, first, last, i, ar)


def read_db(path):
    conn = sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def state_db(path, writing):
    if not writing and not path.exists():
        return sqlite3.connect(':memory:')
    db = sqlite3.connect(path) if writing else read_db(path)
    try:
        # Only initialise a new/empty file. A file inadvertently supplied by
        # another application must never have a table added to it.
        if writing:
            db.execute('BEGIN IMMEDIATE')
        app_id = db.execute('PRAGMA application_id').fetchone()[0]
        if app_id != STATE_ID:
            if app_id or db.execute('SELECT 1 FROM sqlite_master LIMIT 1').fetchone():
                raise ValueError(f'Fichier de relecture non reconnu : {path}')
            if not writing:
                # A rolled-back first save may have left an empty SQLite file.
                return db
            db.execute(f'PRAGMA application_id = {STATE_ID}')
            db.execute('''CREATE TABLE revisions (
                            version INTEGER PRIMARY KEY,
                            segment TEXT NOT NULL, french TEXT NOT NULL,
                            reviewed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)''')
            db.execute('CREATE INDEX by_segment ON revisions(segment,version)')
        return db
    except Exception:
        db.close()
        raise


def reviewed(db):
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='revisions'").fetchone():
        return {}
    return {key: (version, french) for key, version, french in db.execute(
        'SELECT segment,version,french FROM revisions ORDER BY version'
    )}


def candidate(source, segment, with_audit):
    fields = 's.ar,s.draft,s.draft_stop,s.comparison,s.review_stop'
    if with_audit:
        query = ('SELECT ' + fields + ',a.french,a.status,a.history FROM segments s '
                 'LEFT JOIN machine_audits a ON a.id=s.id AND a.basis=s.comparison AND a.version=? WHERE s.id=?')
        row = source.execute(query, (AUDIT_VERSION, segment.key)).fetchone()
    else:
        row = source.execute('SELECT ' + fields + ',NULL AS french,NULL AS status,NULL AS history '
                             'FROM segments s WHERE s.id=?', (segment.key,)).fetchone()
    if row and row['ar'] != segment.arabic:
        raise ValueError('Le texte du segment diffère de la source arabe du lecteur.')
    return row


def stage(row):
    if not row:
        return 'en préparation'
    if any(row[key] and row[key] != 'stop' for key in ('draft_stop', 'review_stop')):
        return 'sortie automatique incomplète'
    if row['status'] == 'flagged':
        return 'à corriger après contrôle'
    if row['status'] == 'checked':
        return 'contrôle automatique passé'
    if row['draft_stop'] == row['review_stop'] == 'stop' and row['draft'] and row['comparison']:
        return 'à relire'
    return 'en préparation'


def ticket(seg, row, latest):
    signature = digest(json.dumps([seg.key, list(row) if row else None, latest[0] if latest else 0]))
    return f'{seg.surah}:{seg.start}:{seg.part}:{signature}'


def show(seg, row, latest):
    print(seg.label, '\nEmpreinte', ticket(seg, row, latest))
    print('\nARABE\n' + seg.arabic)
    for title, field in [('BROUILLON', 'draft'), ('COMPARAISON AUTOMATIQUE', 'comparison')]:
        print(f'\n{title}\n' + ((row[field] if row else None) or 'En préparation.'))
    if row and row['status']:
        print('\nTEXTE APRÈS CONTRÔLE AUTOMATIQUE\n' + row['french'])
        for i, issues in enumerate(json.loads(row['history']), 1):
            print(f'Contrôle {i} :', ' '.join(issues) or 'aucune anomalie signalée.')
    if latest:
        print('\nDERNIER TEXTE RELU\n' + latest[1])
    print('\nÉtat des propositions automatiques :', stage(row))


def handle(args, source, state, folder):
    history = reviewed(state)
    with_audit = source.execute("SELECT 1 FROM sqlite_master WHERE name='machine_audits'").fetchone() is not None
    if args.cmd == 'enregistrer':
        try:
            s, a, i, _ = args.empreinte.split(':')
            s, a, i = int(s), int(a), int(i)
        except ValueError:
            raise ValueError('Empreinte invalide.')
        if not 1 <= s <= 114 or a < 1 or i < 1:
            raise ValueError('Coordonnées de segment invalides.')
        seg = next((seg for seg in current_segments(s, a) if seg.part == i), None)
        if not seg or ticket(seg, candidate(source, seg, with_audit), history.get(seg.key)) != args.empreinte:
            raise ValueError('Le segment a changé ou est déjà intégré. Rouvrir la fiche avant d’enregistrer.')
        french = args.texte.read_text(encoding='utf-8').strip()
        if not french or not any(c.isascii() and c.isalpha() for c in french):
            raise ValueError('Le fichier doit contenir la traduction française relue de ce segment.')
        state.execute('INSERT INTO revisions(segment,french) VALUES(?,?)', (seg.key, french))
        state.commit()
        print('Relecture enregistrée pour', seg.label)
        return

    segments = current_segments(args.sourate, args.verset)
    if args.cmd == 'exporter':
        items = list(segments)
        if not items:
            raise ValueError('Ce passage est déjà intégré ou le verset est absent.')
        if any(seg.key not in history for seg in items):
            raise ValueError('Une décision explicite de relecture est requise pour chaque segment du passage.')
        first = items[0]
        body = '\n\n'.join(history[seg.key][1] for seg in items) + '\n'
        export = folder / 'passages-relus'
        if export.resolve().is_relative_to(ROOT):
            raise ValueError('Les exports doivent rester hors du dépôt.')
        export.mkdir(exist_ok=True)
        dest = export / f'{first.surah}.{first.start}-{first.end}.{digest(body)[:16]}.md'
        # Publish a complete file exclusively, including on concurrent exports.
        from tempfile import NamedTemporaryFile
        tmp = NamedTemporaryFile(dir=export, delete=False)
        try:
            with tmp:
                tmp.write(body.encode('utf-8'))
            try:
                os.link(tmp.name, dest)
            except FileExistsError:
                if dest.read_bytes() != body.encode('utf-8'):
                    raise ValueError('Fichier d’export différent déjà présent.')
        finally:
            Path(tmp.name).unlink(missing_ok=True)
        print(dest)
        return

    totals = Counter()
    for seg in segments:
        latest = history.get(seg.key)
        row = candidate(source, seg, with_audit)
        status = 'relu' if latest else stage(row)
        totals[status] += 1
        if args.cmd == 'lire' and (seg.part == args.partie or (not args.partie and status in ('à relire', 'à corriger après contrôle', 'contrôle automatique passé'))):
            show(seg, row, latest)
            return
    if args.cmd == 'lire':
        print('Aucun segment correspondant. Le bilan distingue les passages en préparation et les segments à relire.')
    else:
        print('Segments des passages restant à intégrer')
        for label in ('en préparation', 'sortie automatique incomplète', 'à relire', 'à corriger après contrôle', 'contrôle automatique passé', 'relu'):
            print(f'  {totals[label]:6}  {label}')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--base', default=DEFAULT_DB, type=Path)
    sub = parser.add_subparsers(dest='cmd', required=True)
    for name in ('bilan', 'lire', 'exporter'):
        cmd = sub.add_parser(name)
        cmd.add_argument('--sourate', type=int, required=name == 'exporter')
        cmd.add_argument('--verset', type=int, required=name == 'exporter')
        if name == 'lire':
            cmd.add_argument('--partie', type=int)
    mark = sub.add_parser('enregistrer')
    mark.add_argument('empreinte')
    mark.add_argument('texte', type=Path)
    mark.add_argument('--relu-sur-arabe', action='store_true', required=True,
                      help='Confirmer la confrontation du texte français à la source arabe affichée.')
    args = parser.parse_args()
    s, v, part = (getattr(args, key, None) for key in ('sourate', 'verset', 'partie'))
    if s is not None and not 1 <= s <= 114 or v is not None and (not s or v < 1):
        parser.error('Le verset doit être associé à une sourate comprise entre 1 et 114.')
    if part is not None and (not v or part < 1):
        parser.error('Une partie positive nécessite une sourate et un verset.')
    db_path = args.base.resolve()
    folder = db_path.parent
    state_path = folder / 'relecture-fr.sqlite'
    if folder.is_relative_to(ROOT) or state_path.resolve().is_relative_to(ROOT) or state_path.resolve() == db_path:
        parser.error('La base de production et le suivi doivent être distincts et hors du dépôt.')
    try:
        with closing(read_db(db_path)) as source, closing(state_db(state_path, args.cmd == 'enregistrer')) as state:
            handle(args, source, state, folder)
    except (ValueError, sqlite3.Error, OSError) as exc:
        parser.exit(1, f'{exc}\n')


if __name__ == '__main__':
    main()
