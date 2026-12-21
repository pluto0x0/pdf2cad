"""Stable release discovery. Only the fixed public GitHub API receives a request."""
import json
import os
from pathlib import Path
import re
import threading
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

REPO = 'pluto0x0/pdf2cad'
LATEST = f'https://api.github.com/repos/{REPO}/releases/latest'
VERSION = Path(__file__).with_name('VERSION').read_text(encoding='ascii').strip()


def version_key(version):
    if not isinstance(version, str) or not re.fullmatch(r'(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}', version):
        raise ValueError('Invalid stable version')
    key = tuple(map(int, version.split('.')))
    if max(key) > 65534:
        raise ValueError('Version out of range')
    return key


def parse_release(data):
    tag = data.get('tag_name')
    if data.get('draft') or data.get('prerelease') or not isinstance(tag, str) or not tag.startswith('v'):
        raise ValueError('No stable release')
    latest = tag[1:]
    version_key(latest)
    assets = {a.get('name') for a in data['assets'] if a.get('state') == 'uploaded' and a.get('size', 0) > 0}
    if not {'CADFlow.exe', 'CADFlow-Windows-x64.zip', 'SHA256SUMS.txt'} <= assets:
        raise ValueError('Release assets incomplete')
    return latest


def latest_release():
    request = Request(LATEST, headers={'User-Agent': 'CADFlow-Update', 'Accept': 'application/vnd.github+json'})
    try:
        with urlopen(request, timeout=8) as response:
            return parse_release(json.loads(response.read(512 * 1024)))
    except HTTPError as error:
        if error.code == 404:
            return None
        raise


class Updates:
    def __init__(self, home=None):
        self.home = Path(home) if home else None
        self.lock = threading.Lock()
        self.latest = None
        self.checked = 0
        self.auto = bool(home)
        if self.home:
            self.path = self.home / 'update-check.json'
            try:
                saved = json.loads(self.path.read_bytes())
                self.auto = saved.get('auto', True) is True
                if saved.get('latest') is not None:
                    version_key(saved['latest'])
                self.latest = saved.get('latest')
                if type(saved.get('checked')) is int:
                    self.checked = saved['checked']
            except (OSError, ValueError, AttributeError, TypeError):
                pass

    def save(self):
        if self.home:
            self.home.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix('.tmp')
            tmp.write_text(json.dumps(dict(auto=self.auto, latest=self.latest, checked=self.checked)), encoding='ascii')
            os.replace(tmp, self.path)

    def run(self, action, enabled=None):
        with self.lock:
            if action == 'auto' and self.home and type(enabled) is bool:
                self.auto = enabled
                self.save()
            elif action == 'check' or (action == 'startup' and self.auto and not 0 <= time.time()-self.checked < 86400):
                self.latest = latest_release()
                self.checked = int(time.time())
                self.save()
            elif action not in ('startup', 'status'):
                raise ValueError('Unknown update action')
            newer = bool(self.latest and version_key(self.latest) > version_key(VERSION))
            return dict(version=VERSION, latest=self.latest, available=newer, checked=self.checked,
                        auto=self.auto, desktop=bool(self.home))
