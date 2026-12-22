"""Check the exact distribution, including release metadata and nested source archive."""
import hashlib
import os
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
SOURCE = 'CADFlow-source.zip'
PORTABLE = 'CADFlow-Windows-x64.zip'


def test_updater():
    csc = Path(os.environ['WINDIR']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    src = ROOT / 'desktop'
    args = [csc, '/nologo', '/codepage:65001', '/platform:x64']
    sources = [src/'UpdateLaunch.cs', src/'TestUpdater.cs']
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run([*args, '/define:FIXTURE', '/out:fixture.exe', *sources], cwd=tmp, check=True)
        subprocess.run([*args, '/r:System.Web.Extensions.dll', '/out:test.exe', *sources, src/'Updater.cs', src/'SavedExport.cs'], cwd=tmp, check=True)
        subprocess.run([Path(tmp)/'test.exe'], cwd=tmp, check=True, timeout=30)


def verify():
    test_updater()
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
            for file in ['VERSION','diagnostics.py','account.js','projects.py','projects.js','projects.css','updates.py','updates.js','selection.js','engine.py','design.js','designer.py','designsolve.py','cad_dsl.py','cad_audit.py','cad_features.py','cad_geometry.py','metric_threads.py']:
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
