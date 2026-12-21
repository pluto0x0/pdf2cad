"""Check the exact distribution, including release metadata and nested source archive."""
import hashlib
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
SOURCE = 'CADFlow-source.zip'
PORTABLE = 'CADFlow-Windows-x64.zip'


def verify():
    expected = {SOURCE, PORTABLE, 'CADFlow.exe'}
    for line in (DIST / 'SHA256SUMS.txt').read_text(encoding='ascii').splitlines():
        digest, name = line.split('  ')
        expected.remove(name)
        assert hashlib.sha256((DIST / name).read_bytes()).hexdigest() == digest
    assert not expected
    for name, prefix in ((SOURCE,'pdf2cad/'), (PORTABLE,'app/')):
        with ZipFile(DIST / name) as z:
            assert z.testzip() is None
            for item in z.namelist():
                assert not item.lower().endswith(('config.local.json','.dpapi','.key','.pem','.pfx','.dwg','.dxf'))
                if item.lower().endswith('.pdf'):
                    assert item == prefix+'sample.pdf'
            for file in ['VERSION','updates.py','updates.js','engine.py']:
                assert z.read(prefix+file) == (ROOT / file).read_bytes()
            if name == PORTABLE:
                assert z.read(SOURCE) == (DIST / SOURCE).read_bytes()
                assert 'app/tools/acadsharp/WriteDwg.exe' in z.namelist()
            else:
                for file in z.namelist():
                    assert z.read(file) == (ROOT / file.removeprefix(prefix)).read_bytes()
    print('Verified desktop packages and checksums')


if __name__ == '__main__':
    verify()
