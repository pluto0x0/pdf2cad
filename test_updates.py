"""Offline tests for the public stable channel. No GitHub credentials or network."""
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import updates


class ReleaseTests(unittest.TestCase):
    def test_stable_assets(self):
        files = ['CADFlow.exe','CADFlow-Windows-x64.zip','SHA256SUMS.txt']
        release = dict(tag_name='v1.10.0', assets=[dict(name=f,state='uploaded',size=100) for f in files])
        self.assertEqual(updates.parse_release(release), '1.10.0')
        self.assertGreater(updates.version_key('1.10.0'), updates.version_key('1.9.9'))
        for change in [dict(assets=[]),dict(draft=True),dict(prerelease=True),
                       dict(tag_name='v1.1.0-beta'),dict(tag_name='v1.0.0/a'),
                       dict(tag_name='v01.0.0'),dict(tag_name='v1.0.65535')]:
            with self.assertRaises(ValueError):
                updates.parse_release({**release, **change})

    @patch.object(updates, 'VERSION', '1.0.0')
    @patch.object(updates, 'latest_release', return_value='1.1.0')
    def test_cached_check_and_opt_out(self, fetch):
        with tempfile.TemporaryDirectory() as home:
            self.assertTrue(updates.Updates(home).run('startup')['available'])
            again = updates.Updates(home)
            self.assertEqual(again.run('startup')['latest'], '1.1.0')
            self.assertEqual(fetch.call_count, 1)
            again.run('auto', False)
            self.assertFalse(updates.Updates(home).run('startup')['auto'])
            self.assertFalse(updates.Updates().run('startup')['available'])
            self.assertEqual(fetch.call_count, 1)
            fetch.return_value = '1.0.0'
            self.assertFalse(again.run('check')['available'])
            fetch.return_value = '0.9.9'
            self.assertFalse(again.run('check')['available'])
            with self.assertRaises(ValueError):
                again.run('auto','false')

    def test_offline_and_empty(self):
        cache = updates.Updates()
        with patch.object(updates, 'urlopen', side_effect=HTTPError(updates.LATEST,404,'',{},None)):
            self.assertFalse(cache.run('check')['available'])
        with patch.object(updates, 'urlopen', side_effect=TimeoutError):
            with self.assertRaises(TimeoutError):
                cache.run('check')
            self.assertEqual(cache.run('status')['version'], updates.VERSION)


if __name__ == '__main__':
    unittest.main()
