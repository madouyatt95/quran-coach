"""Regression tests for the offline editorial queue; all writes use a temporary corpus."""
from argparse import Namespace
from contextlib import closing, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import review_safha_local as editor


class ReviewQueueTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.root = self.folder / 'source'
        for directory in ('src/lib', 'public/tafsirs/safha', 'scripts/tafsir-fr'):
            (self.root / directory).mkdir(parents=True)
        self.index = self.root / 'src/lib/safhaFrenchPassages.json'
        self.index.write_text('[]')
        chapter = self.root / 'public/tafsirs/safha/2.ar.json'
        chapter.write_text(json.dumps({'blocks': [{'start': 2, 'end': 3, 'text': 'كلمة ' * 210}]}))
        substitute = patch.object(editor, 'ROOT', self.root)
        substitute.start()
        self.addCleanup(substitute.stop)
        self.segments = list(editor.current_segments(2))
        self.base = self.folder / 'atelier.sqlite'
        with closing(sqlite3.connect(self.base)) as con:
            con.execute('CREATE TABLE segments(id PRIMARY KEY, ar, draft, draft_stop, comparison, review_stop)')
            con.executemany('INSERT INTO segments VALUES(?,?,?,?,?,?)', [
                (s.key, s.arabic, 'Premier jet.', 'stop', 'Deuxième jet.', 'stop') for s in self.segments
            ])
            con.commit()
        self.state = self.folder / 'relecture-fr.sqlite'

    def command(self, cmd, **kwargs):
        args = Namespace(cmd=cmd, sourate=2, verset=3, partie=None)
        for key, value in kwargs.items():
            setattr(args, key, value)
        with closing(editor.read_db(self.base)) as source, closing(editor.state_db(self.state, cmd == 'enregistrer')) as state:
            out = StringIO()
            with redirect_stdout(out):
                editor.handle(args, source, state, self.folder)
            return out.getvalue()

    def ticket(self):
        return self.command('lire').split('Empreinte ', 1)[1].splitlines()[0]

    def save(self, token, body):
        file = self.folder / 'correction.txt'
        file.write_text(body)
        self.command('enregistrer', empreinte=token, texte=file)

    def test_explicit_revision_resume_export_and_stale_ticket(self):
        self.assertEqual(len(self.segments), 2)
        original = self.base.read_bytes()
        first = self.ticket()
        self.assertFalse(self.state.exists())
        with self.assertRaisesRegex(ValueError, 'chaque segment'):
            self.command('exporter')
        self.save(first, 'Premier passage relu.')
        with self.assertRaisesRegex(ValueError, 'Rouvrir'):
            self.save(first, 'Ancienne fiche.')
        second = self.ticket()
        self.assertTrue(second.startswith('2:2:2:'))
        self.save(second, 'Deuxième passage relu.')
        self.assertIn('Aucun segment', self.command('lire'))
        self.assertIn('Premier passage relu.', self.command('lire', partie=1))
        export = Path(self.command('exporter').strip())
        self.assertEqual(export.read_text(), 'Premier passage relu.\n\nDeuxième passage relu.\n')
        self.assertEqual(self.command('exporter').strip(), str(export))
        self.assertEqual(self.base.read_bytes(), original)
        self.assertEqual(list((self.root / 'scripts/tafsir-fr').iterdir()), [])

    def test_changed_draft_and_existing_translations_are_protected(self):
        first = self.ticket()
        with closing(sqlite3.connect(self.base)) as con:
            con.execute('UPDATE segments SET comparison=?', ('Comparaison modifiée.',))
            con.commit()
        with self.assertRaisesRegex(ValueError, 'Rouvrir'):
            self.save(first, 'Texte relu.')
        current = self.ticket()
        (self.root / 'scripts/tafsir-fr/2.2-3.md').write_text('Texte existant')
        with self.assertRaisesRegex(ValueError, 'déjà intégré'):
            self.save(current, 'Texte relu.')
        self.assertIn('Aucun segment', self.command('lire'))
        (self.root / 'scripts/tafsir-fr/2.2-3.md').unlink()
        self.index.write_text('[[2,2,3]]')
        with self.assertRaisesRegex(ValueError, 'déjà intégré'):
            self.command('exporter')

    def test_unrelated_state_file_is_left_untouched(self):
        with closing(sqlite3.connect(self.state)) as db:
            db.execute('CREATE TABLE autre (id)')
            db.commit()
        original = self.state.read_bytes()
        with self.assertRaisesRegex(ValueError, 'non reconnu'):
            editor.state_db(self.state, True)
        self.assertEqual(self.state.read_bytes(), original)


if __name__ == '__main__':
    unittest.main()
