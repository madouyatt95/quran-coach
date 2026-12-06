"""Exercise the MLX worker offline with a synthetic corpus and mocked inference."""
from argparse import Namespace
from contextlib import closing, redirect_stdout
from io import StringIO
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import draft_safha_local as worker


class Tokenizer:
    bos_token = '<s>'

    def __init__(self):
        self.add_eos_token = Mock()

    def apply_chat_template(self, messages, **options):
        if messages[0]['role'] == 'system':
            assert options['enable_thinking'] is False
            return messages[-1]['content']
        return self.bos_token + messages[0]['content'][0]['text']

    def encode(self, text, *, add_special_tokens):
        assert add_special_tokens == (not text.startswith(self.bos_token))
        return list(text.encode())


class WorkerTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.root = self.base / 'source'
        (self.root / 'scripts/tafsir-fr').mkdir(parents=True)
        self.texts = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta']
        self.cfg = Namespace(translate_model=self.base / 'translate', review_model=self.base / 'review', batch_size=2)
        self.tokenizer = Tokenizer()
        self.batch = Mock(side_effect=self.decode)
        self.single = Mock(side_effect=self.stream)
        self.load = Mock(side_effect=lambda path: (Path(path).name, self.tokenizer))
        self.audit = Mock()
        self.has_audit = Mock(return_value=False)
        self.mx = SimpleNamespace(clear_cache=Mock())
        modules = {
            'mlx': SimpleNamespace(core=self.mx), 'mlx.core': self.mx,
            'mlx_lm': SimpleNamespace(load=self.load, batch_generate=self.batch, stream_generate=self.single),
            'mlx_lm.sample_utils': SimpleNamespace(make_sampler=lambda temp: 'greedy'),
            'audit_safha_local': SimpleNamespace(audit_pending=self.audit, has_audit_work=self.has_audit,
                                               has_backtranslation_work=lambda db: False,
                                               backtranslate_pending=lambda *args, **kwargs: None),
        }
        for context in (patch.dict(sys.modules, modules), patch.object(worker, 'ROOT', self.root),
                        patch.object(worker, 'source_queue', self.seed_queue)):
            context.start()
            self.addCleanup(context.stop)

    def seed_queue(self, db):
        db.execute('CREATE TEMP TABLE pending(id TEXT PRIMARY KEY)')
        for i, text in enumerate(self.texts, 1):
            db.execute('INSERT OR IGNORE INTO segments(id,surah,start,end,part,ar) VALUES(?,1,?,?,1,?)',
                       (str(i), i, i, text))
            db.execute('INSERT INTO pending VALUES(?)', (str(i),))
        db.commit()

    def run_worker(self):
        with closing(sqlite3.connect(self.base / 'queue.sqlite')) as db, redirect_stdout(StringIO()):
            worker.prepare_drafts(db, self.cfg)

    def stored(self):
        with closing(sqlite3.connect(self.base / 'queue.sqlite')) as db:
            return db.execute('SELECT draft,draft_stop,comparison,review_stop FROM segments ORDER BY start').fetchall()

    def decode(self, model, tokenizer, prompts, **options):
        self.assertEqual(options, {'max_tokens': 1700, 'sampler': 'greedy', 'return_token_ids': True,
                                   'completion_batch_size': len(prompts), 'prefill_batch_size': 1,
                                   'prefill_step_size': 256})
        return SimpleNamespace(texts=[f'{model} {bytes(p).decode()}' for p in prompts],
                               token_ids=[[10, 20] for p in prompts])

    def stream(self, model, tokenizer, prompt, **options):
        return [SimpleNamespace(text=f'{model} {bytes(prompt).decode()}', finish_reason='stop')]

    def test_batched_stages_order_eos_and_reviewer_context(self):
        self.cfg.batch_size = 3
        self.run_worker()
        stored = self.stored()
        self.assertEqual(len(stored), len(self.texts))
        for (draft, stop, review, review_stop), source in zip(stored, self.texts):
            self.assertEqual((draft, stop, review_stop), (f'translate <s>{source}', 'stop', 'stop'))
            self.assertEqual(review, f'review <ar>{source}</ar>\n<brouillon>{draft}</brouillon>')
        self.assertEqual([len(c.args[2]) for c in self.batch.call_args_list], [3, 3, 3, 3])
        self.single.assert_not_called()
        self.assertEqual(self.tokenizer.add_eos_token.call_count, 2)

    def test_only_truncated_segment_is_split_and_empty_output_stays_visible(self):
        self.texts = [' '.join(f'word{i}' for i in range(40)), 'short']

        def truncated(model, tokenizer, prompts, **options):
            self.assertEqual(model, 'translate')
            return SimpleNamespace(texts=['discard this prefix', ''], token_ids=[[1] * 1700, []])

        self.batch.side_effect = truncated
        self.run_worker()
        left, right = [' '.join(self.texts[0].split()[i:i+20]) for i in (0, 20)]
        draft = f'translate <s>{left}\n\ntranslate <s>{right}'
        self.assertEqual(self.stored()[0], (draft, 'stop',
                         f'review <ar>{self.texts[0]}</ar>\n<brouillon>{draft}</brouillon>', 'stop'))
        self.assertEqual(self.stored()[1], ('', 'empty', None, None))
        self.assertEqual(self.single.call_count, 3)

    def test_batch_failure_checkpoints_and_retry_keeps_completed_draft(self):
        self.batch.side_effect = MemoryError('synthetic')

        def interrupted(model, tokenizer, prompt, **kwargs):
            if bytes(prompt).decode() == '<s>beta':
                raise RuntimeError('interrupted')
            return self.stream(model, tokenizer, prompt, **kwargs)

        self.single.side_effect = interrupted
        with self.assertRaisesRegex(RuntimeError, 'interrupted'):
            self.run_worker()
        self.assertEqual(self.stored()[0], ('translate <s>alpha', 'stop', None, None))
        self.assertTrue(all(row == (None,) * 4 for row in self.stored()[1:]))
        self.single.reset_mock()
        self.batch.reset_mock()
        self.single.side_effect = self.stream
        self.run_worker()
        self.assertEqual(self.batch.call_count, 2)  # one failed attempt per model
        completed = self.stored()
        self.assertTrue(all(row[1] == row[3] == 'stop' for row in completed))
        self.assertEqual(len([c for c in self.single.call_args_list if c.args[0] == 'translate']), len(completed) - 1)

    def test_completed_markdown_and_audit_only_tail(self):
        self.texts = ['alpha', 'beta']
        def completed(model, tokenizer, prompts, **options):
            (self.root / 'scripts/tafsir-fr/1.1.md').touch()
            return self.decode(model, tokenizer, prompts, **options)

        self.batch.side_effect = completed
        self.has_audit.side_effect = [True, True, False]
        self.run_worker()
        self.assertEqual(self.stored()[0], (None,) * 4)
        self.assertEqual(self.stored()[1][3], 'stop')
        self.assertEqual(self.audit.call_count, 3)
        self.assertTrue(all(call.args[1] == 'review' and call.kwargs == {'limit': 4}
                            for call in self.audit.call_args_list))


if __name__ == '__main__':
    unittest.main()
