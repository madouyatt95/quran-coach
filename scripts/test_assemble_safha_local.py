import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from assemble_safha_local import add_checked_passages, ready_item, segment_keys


class AssemblingTests(unittest.TestCase):
    def setUp(self):
        self.ar = ('قول ' * 200).strip()
        self.block = dict(start=1, end=3, text=self.ar)
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.executescript('CREATE TABLE segments(id,draft_stop,review_stop,comparison);'
                              'CREATE TABLE machine_audits(id,french,basis,version,status);')
        for i, key in enumerate(segment_keys(1,1,3,self.ar)):
            self.db.execute("INSERT INTO segments VALUES(?,'stop','stop',?)", (key, str(i)))
            self.db.execute("INSERT INTO machine_audits VALUES(?,?,?,'v','checked')", (key, 'Texte '+str(i), str(i)))

    def test_partial_flagged_and_stale_blocks_excluded(self):
        self.assertIsNone(ready_item(self.db, 1, self.block, 'other'))
        self.db.execute("UPDATE machine_audits SET status='flagged' WHERE basis='0'")
        self.assertIsNone(ready_item(self.db,1,self.block,'v'))
        self.db.execute("UPDATE machine_audits SET status='checked', basis='old' WHERE basis='0'")
        self.assertIsNone(ready_item(self.db,1,self.block,'v'))
        self.db.execute("DELETE FROM machine_audits WHERE basis='old'")
        self.assertIsNone(ready_item(self.db,1,self.block,'v'))

    def test_integrates_only_with_exact_source_in_order(self):
        item = ready_item(self.db,1,self.block,'v')
        self.assertEqual(item['text'],'Texte 0\n\nTexte 1')
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'1.1-3.json'
            path.write_text(json.dumps(item))
            corpus={1:{'blocks':[dict(start=1,end=3,ar=self.ar)]}}
            add_checked_passages(corpus, path.parent)
            self.assertEqual(corpus[1]['blocks'][0]['review'],'local-models')
            corpus[1]['blocks'][0]['fr']='Version éditoriale.'
            add_checked_passages(corpus,path.parent)
            self.assertEqual(corpus[1]['blocks'][0]['fr'],'Version éditoriale.')
            item['segments'].reverse()
            path.write_text(json.dumps(item))
            del corpus[1]['blocks'][0]['fr']
            with self.assertRaises(ValueError):
                add_checked_passages(corpus,path.parent)
