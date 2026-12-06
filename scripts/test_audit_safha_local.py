import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

import audit_safha_local as audit
import draft_safha_local
from audit_safha_local import VERSION, assess, has_audit_work, judgement, structural_finding


class LocalBilingualTests(unittest.TestCase):
    def test_numeric_reference(self):
        self.assertFalse(structural_finding('راجع ٢:٢٥٥', 'Voir 2:255.'))
        self.assertTrue(structural_finding('راجع ٢:٢٥٥', 'Voir 2:256.'))

    def test_revision_is_checked_again(self):
        yes = json.dumps({'correct': True, 'motif': ''})
        no = json.dumps({'correct': False, 'motif': 'Attribution inversée.'})
        responses = iter([no, yes, 'Parole du maître.', yes, yes])
        result, status, history = assess('قول المعلم', "Parole de l’élève.", lambda *args: (next(responses), 'stop'))
        self.assertEqual((result, status), ('Parole du maître.', 'checked'))
        self.assertEqual(history, [['Attribution inversée.'], []])

    def test_invalid_verdict_or_truncated_repair_stays_flagged(self):
        for verdict in ['{}', 'null', '{"correct":"true","motif":""}', 'oui', '{"correct":true,"motif":"incertain"}']:
            self.assertTrue(judgement(lambda *args: (verdict, 'stop'), '', '', ''))
        texts = iter([('oui', 'stop'), ('', 'length'), ('Correction tronquée', 'length')])
        text, status, _ = assess('قال', 'Il a dit.', lambda *args: next(texts))
        self.assertEqual((text, status), ('Il a dit.', 'flagged'))

    def test_valid_results_are_resumable_and_changed_input_reopens(self):
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.execute('CREATE TABLE segments(id,surah,start,part,ar,draft_stop,review_stop,comparison)')
        db.execute('CREATE TABLE pending(id)')
        db.execute("INSERT INTO segments VALUES('k',2,3,1,'', 'stop','stop','texte')")
        db.execute("INSERT INTO pending VALUES('k')")
        self.assertTrue(has_audit_work(db))
        db.execute("INSERT INTO machine_audits VALUES('k',?, 'texte','texte','flagged','[]')", (VERSION,))
        self.assertFalse(has_audit_work(db))
        db.execute("UPDATE segments SET comparison='correction'")
        self.assertTrue(has_audit_work(db))


class CounterReviewTests(unittest.TestCase):
    source = 'وَصَلَ قِطَارٌ أَزْرَقُ.'
    origin = 'Un train rouge est arrivé.'
    corrected = 'Un train bleu est arrivé.'
    wrong_back = 'وصل قطار أحمر.'
    corrected_back = 'وصل قطار أزرق.'
    objection = 'La couleur du train est-elle conservée ?'

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        project = patch.object(draft_safha_local, 'ROOT', root)
        project.start()
        self.addCleanup(project.stop)
        self.path = root / 'synthetic.sqlite'
        self.connect()
        self.db.executescript('CREATE TABLE segments(id PRIMARY KEY,surah,start,end,part,ar,'
                              'draft_stop,review_stop,comparison); CREATE TABLE pending(id PRIMARY KEY);')
        audit.ensure_table(self.db)
        self.db.execute("INSERT INTO segments VALUES('train',1,1,1,1,?,'stop','stop',?)", (self.source, self.origin))
        self.db.execute("INSERT INTO pending VALUES('train')")
        self.db.execute("INSERT INTO machine_audits VALUES('train',?,?,?,'flagged',?)",
                        (VERSION, self.origin, self.origin, json.dumps([[self.objection, audit.UNREADABLE],
                                                                       [self.objection]])))
        self.db.commit()

    def connect(self):
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)

    def stages(self):
        return self.db.execute('SELECT attempt,stage FROM counter_audits ORDER BY attempt').fetchall()

    def machine(self):
        return self.db.execute('SELECT french,status FROM machine_audits').fetchone()

    def reverse(self, french, back, stop='stop'):
        # Exercise the production wrapper while replacing only the tokenizer and the model.
        tokenizer = Mock()
        tokenizer.apply_chat_template.return_value = [17, 91]
        with patch.object(audit, 'generate_text', return_value=(back, stop)) as generate:
            audit.backtranslate_pending(self.db, 'model', tokenizer, 'sampler')
        tokenizer.apply_chat_template.assert_called_once_with([{'role': 'user', 'content': [{
            'type': 'text', 'source_lang_code': 'fr', 'target_lang_code': 'ar', 'text': french,
        }]}], tokenize=True, add_generation_prompt=True, return_dict=False)
        generate.assert_called_once_with('model', tokenizer, [17, 91], 'sampler', draft_safha_local.MAX_TOKENS)

    def proof(self, target, verdict='accord', source='أَزْرَقُ'):
        reason = 'La couleur est conservée.' if verdict == 'accord' else 'La couleur diffère entre les textes.'
        return json.dumps(dict(decision=verdict, source=source, cible=target, raison=reason)), 'stop'

    def test_flagged_candidate_then_repair_resumes_with_exact_texts(self):
        self.assertTrue(audit.has_backtranslation_work(self.db))
        self.assertFalse(audit.has_audit_work(self.db))
        self.reverse(self.origin, self.wrong_back)
        self.db.close()
        self.connect()
        self.assertTrue(audit.has_audit_work(self.db))
        self.assertFalse(audit.has_backtranslation_work(self.db))

        review = Mock(side_effect=[self.proof('أحمر', 'ecart'), self.proof('rouge', 'ecart'),
                                   self.proof('rouge', 'ecart'), (self.corrected, 'stop')])
        self.assertEqual(audit.review_backtranslations(self.db, review, 1), set())
        payloads = [json.loads(call.args[1]) for call in review.call_args_list]
        self.assertEqual(payloads[0], {'premier': self.source, 'second': self.wrong_back})
        self.assertEqual(payloads[1], {'premier': self.source, 'second': self.origin})
        self.assertEqual(payloads[2], {**payloads[1], 'observation à vérifier': self.objection})
        self.assertEqual((payloads[3]['arabe'], payloads[3]['français à revoir']), (self.source, self.origin))
        self.assertEqual(self.stages(), [(1, 'superseded'), (2, 'awaiting_reverse')])
        self.assertEqual(self.machine(), (self.origin, 'flagged'))
        self.db.close()
        self.connect()
        self.assertTrue(audit.has_backtranslation_work(self.db))
        self.reverse(self.corrected, self.corrected_back)
        review = Mock(side_effect=[self.proof('أزرق'), self.proof('bleu'), self.proof('bleu')])
        self.assertEqual(audit.review_backtranslations(self.db, review, 1), {(1, 1, 1)})
        self.assertEqual([json.loads(call.args[1])['second'] for call in review.call_args_list],
                         [self.corrected_back, self.corrected, self.corrected])
        self.assertEqual(self.machine(), (self.corrected, 'checked'))
        self.assertEqual(self.stages(), [(1, 'superseded'), (2, 'checked')])
        self.assertFalse(audit.has_backtranslation_work(self.db))
        self.assertFalse(audit.has_audit_work(self.db))

    def test_changed_french_basis_invalidates_pending_comparison(self):
        self.reverse(self.origin, self.wrong_back)
        self.db.execute("UPDATE segments SET comparison='Autre phrase.'")
        self.db.commit()
        audit.review_backtranslations(self.db, self.fail, 1)
        self.assertEqual(self.machine(), (self.origin, 'flagged'))
        self.assertTrue(audit.has_audit_work(self.db))
        self.assertFalse(audit.has_backtranslation_work(self.db))

    def test_only_uncertainty_or_unverifiable_words_cannot_trigger_rewrite(self):
        self.reverse(self.origin, self.wrong_back)
        review = Mock(side_effect=[self.proof('أحمر', 'incertain'), self.proof('rouge', source='أزرق'),
                                   self.proof('imaginaire'), self.proof('rouge', 'accord')])
        audit.review_backtranslations(self.db, review, 1)
        self.assertEqual(review.call_count, 4)
        self.assertNotEqual(review.call_args_list[1].args[0], review.call_args_list[2].args[0])
        self.assertEqual(self.stages(), [(1, 'needs_editor')])
        self.assertEqual(self.machine(), (self.origin, 'flagged'))
        self.assertFalse(audit.has_audit_work(self.db))
        self.assertFalse(audit.has_backtranslation_work(self.db))

    def test_format_retry_can_recover_but_needs_evidence_in_both_languages(self):
        self.reverse(self.origin, self.wrong_back)
        review = Mock(side_effect=[('unreadable', 'length'), self.proof('أحمر'),
                                   self.proof('rouge'), self.proof('rouge')])
        audit.review_backtranslations(self.db, review, 1)
        self.assertEqual(self.machine(), (self.origin, 'checked'))
        evidence = json.loads(self.db.execute('SELECT evidence FROM counter_audits').fetchone()[0])['contrôles']
        self.assertEqual(evidence[0]['première réponse']['fin'], 'length')
        self.assertEqual(evidence[0]['décision'], 'accord')

    def test_discrepancy_exclusive_to_reverse_cannot_trigger_french_rewrite(self):
        self.reverse(self.origin, self.wrong_back)
        review = Mock(side_effect=[self.proof('أحمر', 'ecart'), self.proof('rouge'), self.proof('rouge')])
        audit.review_backtranslations(self.db, review, 1)
        self.assertEqual(self.stages(), [(1, 'needs_editor')])
        self.assertEqual(self.machine(), (self.origin, 'flagged'))

    def test_truncated_reverse_remains_flagged_without_comparison(self):
        self.reverse(self.origin, self.wrong_back, stop='length')
        audit.review_backtranslations(self.db, self.fail, 1)
        self.assertEqual(self.stages(), [(1, 'needs_editor')])
        self.assertEqual(self.machine(), (self.origin, 'flagged'))


if __name__ == '__main__':
    unittest.main()
