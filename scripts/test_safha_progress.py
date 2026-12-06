import json
from html.parser import HTMLParser
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

from assemble_safha_local import segment_keys
from audit_safha_local import COUNTER_VERSION, VERSION, ensure_table
from safha_progress import ProgressReport


class ProgressReportTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / 'edition'
        self.corpus = self.root / 'public/tafsirs/safha'
        self.corpus.mkdir(parents=True)
        metadata = self.root / 'src/lib/interactiveMushaf'
        metadata.mkdir(parents=True)
        (metadata / 'chapters.json').write_text(json.dumps([{'id': 1, 'count': 3}, {'id': 2, 'count': 4}]))
        self.manifest = metadata.parent / 'safhaFrenchPassages.json'
        self.manifest.write_text('[[1,1,1],[1,2,3]]')
        self.ar = ('عربي ' * 100).strip()
        self.blocks(1, 'ar', [self.block(1, 1, self.ar), self.block(2, 3, self.ar)])
        self.blocks(1, 'fr', [self.block(1, 1, 'Édition'), self.block(2, 3, 'Machine', review='local-models')])
        # Four independently addressable parts for one range of three verses.
        multi = '\n\n'.join([self.ar] * 4)
        self.blocks(2, 'ar', [self.block(1, 3, multi), self.block(4, 4, self.ar)])
        self.blocks(2, 'fr', [])
        self.keys = segment_keys(2, 1, 3, multi)
        self.other = segment_keys(2, 4, 4, self.ar)[0]
        self.output = Path(tmp.name) / 'progression-fr.json'
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.execute('CREATE TABLE segments(id PRIMARY KEY, draft, draft_stop, comparison, review_stop)')
        self.report = ProgressReport(self.root)

    def blocks(self, surah, lang, blocks):
        (self.corpus / f'{surah}.{lang}.json').write_text(json.dumps({'blocks': blocks}, ensure_ascii=False))

    @staticmethod
    def block(start, end, text, **fields):
        return {'start': start, 'end': end, 'text': text, **fields}

    def segment(self, key, draft='brouillon privé', draft_stop='stop', comparison='comparaison privée', review_stop='stop'):
        self.db.execute('INSERT INTO segments VALUES(?,?,?,?,?)', (key, draft, draft_stop, comparison, review_stop))

    def audit(self, key, status, basis='comparaison privée', version=VERSION):
        self.db.execute('INSERT INTO machine_audits VALUES(?,?,?,?,?,?)', (key, version, basis, 'français privé', status, '[]'))

    def counter(self, key, attempt, stage, origin='français privé', protocol=COUNTER_VERSION):
        self.db.execute('INSERT INTO counter_audits(id,protocol,version,basis,origin,attempt,french,stage) VALUES(?,?,?,?,?,?,?,?)',
                        (key, protocol, VERSION, 'comparaison privée', origin, attempt, 'français de contre-lecture', stage))

    def test_empty_queue_does_not_make_a_complete_edition(self):
        self.db.execute('CREATE TEMP TABLE pending(id PRIMARY KEY)')
        snap = self.report.write(self.db, self.output, queue_finished=True)
        self.assertEqual(json.loads(self.output.read_text()), snap)
        self.assertEqual(snap['sourates_entierement_integrees'], 1)
        self.assertEqual(snap['totaux']['passages_integres_par_controle_automatique'], 1)
        self.assertEqual(snap['totaux']['versets_source'], 7)
        self.assertEqual(snap['totaux']['versets_integres'], 3)
        self.assertEqual(snap['totaux']['segments_source'], 7)
        self.assertEqual(snap['sourates'][1]['restant_a_integrer'], [
            {'versets': [1, 3], 'parties': {'a_traduire': '1-4'}}, {'versets': [4, 4], 'parties': {'a_traduire': '1'}}])
        self.assertIn('1/2 sourates', snap['resume'])
        self.assertNotIn('validé', snap['resume'])

    def test_current_receipts_counter_attempts_and_private_text(self):
        ensure_table(self.db)
        for key in self.keys + [self.other, 'clé d’une ancienne source']:
            self.segment(key)
        self.audit(self.keys[0], 'checked')
        self.audit(self.keys[1], 'flagged')
        self.counter(self.keys[1], 1, 'superseded')
        self.counter(self.keys[1], 2, 'needs_editor')
        self.counter(self.keys[1], 3, 'checked', origin='autre version')
        self.audit(self.keys[2], 'checked', basis='ancienne base')
        self.audit(self.keys[3], 'checked', version='ancien protocole')
        self.audit(self.other, 'checked')
        self.audit('clé d’une ancienne source', 'flagged')
        snap = self.report.write(self.db, self.output, queue_finished=True)
        counts = snap['totaux']
        self.assertEqual(counts['passages_brouillon_complet_hors_edition'], 2)
        self.assertEqual(counts['passages_controles_hors_edition'], 1)
        self.assertEqual(counts['segments_controles_hors_edition'], 2)
        self.assertEqual(counts['segments_signales_hors_edition'], 1)
        self.assertEqual(snap['sourates'][1]['restant_a_integrer'], [
            {'versets': [1, 3], 'parties': {'controle': '1', 'a_corriger': '2', 'a_controler': '3-4'}},
            {'versets': [4, 4], 'parties': {'controle': '1'}}])
        raw = self.output.read_text()
        for private in (self.ar, 'français privé', 'brouillon privé', 'comparaison privée', 'ancienne source', self.other):
            self.assertNotIn(private, raw)

    def test_incomplete_outputs_and_first_drafts(self):
        self.segment(self.keys[0], draft='', draft_stop='empty', comparison=None, review_stop=None)
        self.segment(self.keys[1], comparison=None, review_stop=None)
        self.segment(self.keys[2], review_stop='incomplete')
        self.segment(self.keys[3], comparison=None, review_stop=None)
        snap = self.report.snapshot(self.db)
        self.assertIsNone(snap['file_terminee'])
        self.assertEqual(snap['totaux']['segments_avec_brouillon_hors_edition'], 3)
        self.assertEqual(snap['totaux']['segments_sortie_incomplete_hors_edition'], 2)
        self.assertEqual(snap['totaux']['passages_brouillon_complet_hors_edition'], 0)
        self.assertEqual(snap['sourates'][1]['restant_a_integrer'][0]['parties'],
                         {'brouillon_incomplet': '1', 'brouillon': '2,4', 'comparaison_incomplete': '3'})

    def test_reader_requires_nonempty_text_and_manifest_and_refreshes(self):
        self.report.snapshot(self.db)
        self.blocks(2, 'fr', [self.block(1, 3, 'En attente d’indexation'), self.block(4, 4, '  ')])
        self.assertEqual(self.report.snapshot(self.db)['totaux']['passages_integres'], 2)
        self.manifest.write_text('[[1,1,1],[1,2,3],[2,1,3],[2,4,4]]')
        self.assertEqual(self.report.snapshot(self.db)['totaux']['passages_integres'], 3)
        self.blocks(2, 'fr', [self.block(1, 3, 'Édition française'), self.block(4, 4, 'Édition française')])
        self.assertEqual(self.report.snapshot(self.db)['sourates_entierement_integrees'], 2)

    def test_incomplete_arabic_never_replaces_previous_report(self):
        self.report.write(self.db, self.output)
        before = self.output.read_bytes()
        self.blocks(2, 'ar', [self.block(1, 3, self.ar)])
        with self.assertRaisesRegex(ValueError, 'incomplète'):
            self.report.write(self.db, self.output, queue_finished=True)
        self.assertEqual(self.output.read_bytes(), before)

    def test_html_uses_same_snapshot_links_existing_passages_and_stays_offline(self):
        class Reader(HTMLParser):
            def __init__(self):
                super().__init__()
                self.links = []
                self.rows = 0

            def handle_starttag(self, tag, attrs):
                attrs = dict(attrs)
                if tag == 'a':
                    self.links.append(attrs['href'])
                if tag == 'tr':
                    self.rows += 1
                if tag == 'script' or (tag == 'meta' and 'http-equiv' in attrs):
                    raise AssertionError('La vue doit rester statique.')

        # A custom output directory has a different relative path to the working files.
        with sqlite3.connect(self.output.parent / 'atelier.sqlite') as disk:
            self.db.backup(disk)
            work = self.output.parent / 'passages-de-travail'
            work.mkdir()
            for name in ('2.1-3.html', '1.1.html', '2.7-9.html'):
                (work / name).write_text('Texte de travail privé')
            custom = self.output.parent / 'mes rapports'
            custom.mkdir()
            path = custom / 'mes données.json'
            report = self.report.write(disk, path, True)
            page = path.with_suffix('.html').read_text()
        reader = Reader()
        reader.feed(page)
        self.assertIn(report['resume'], page)
        self.assertEqual(reader.rows, 3)  # two chapters and one header
        self.assertEqual(set(reader.links), {'mes%20donn%C3%A9es.json', '../passages-de-travail/1.1.html',
                                            '../passages-de-travail/2.1-3.html'})
        self.assertEqual(report['sourates'][1]['passages_de_travail'], [[1, 3]])
        self.assertNotIn('Texte de travail privé', page)


if __name__ == '__main__':
    unittest.main()
