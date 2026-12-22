import tempfile
import unittest
from pathlib import Path
from projects import Projects


class HistoryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name) / 'projects.sqlite3'
        self.store = Projects(self.db)
        self.first = self.store.run(dict(action='create', name='同名.pdf'), b'first')

    def test_separate_projects_and_restart(self):
        second = self.store.run(dict(action='create', name='同名.pdf'), b'second')
        self.assertEqual(second['name'], '同名 (2).pdf')
        self.assertEqual(second['filename'], '同名.pdf')
        state = dict(version=1, page=1, states={'0': {'scale': 2}}, drafts=[[1, []]])
        saved = self.store.run(dict(self.first, action='save', state=state, stage='选区中'))
        other = Projects(self.db)
        self.assertEqual(other.run(dict(saved, action='open'))['state'], state)
        self.assertEqual(other.run(dict(saved, action='file')), b'first')
        self.assertEqual(other.run(dict(second, action='file')), b'second')
        self.assertEqual(len(other.run(dict(action='list'))), 2)

    def test_rename_and_delete(self):
        row = self.store.run(dict(self.first, action='rename', name='新名称'))
        self.assertEqual(row['name'], '新名称')
        self.assertEqual(row['filename'], '同名.pdf')
        self.store.run(dict(row, action='delete'))
        self.assertEqual(self.store.run(dict(action='list')), [])
        for action in ('open', 'file', 'rename'):
            with self.assertRaises(ValueError):
                self.store.run(dict(row, action=action))

    def test_stale_window_cannot_overwrite_or_delete(self):
        self.store.run(dict(self.first, action='rename', name='修订'))
        for action in ('delete', 'rename', 'save'):
            with self.assertRaises(ValueError):
                self.store.run(dict(self.first, action=action, state=dict(version=1,page=0,states={})))

    def test_invalid_state(self):
        with self.assertRaises(ValueError):
            self.store.run(dict(self.first, action='save', state=dict(version=1,page=-1,states={})))
        self.assertEqual(self.store.run(dict(action='list')), [self.first])
