"""DWG round trips. CADFLOW_ACCORE enables independent AutoCAD AUDIT and DXF export."""
import io
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

import ezdxf
from engine import create_dxf, dwg_from_dxf, has_dwg, signature


def native_check(executable, raw, dxf):
    """Check a throwaway copy. Never repair or write to an open drawing."""
    with tempfile.TemporaryDirectory(prefix='cadflow_audit_') as folder:
        root = Path(folder)
        drawing = root/'drawing.dwg'
        drawing.write_bytes(raw)
        script = root/'audit.scr'
        script.write_text('_.AUDIT\n_N\n(command "_.SAVEAS" "_DXF" "16" "native.dxf")\n'
                          '_.QUIT\n_Y\n', encoding='ascii')
        result = subprocess.run([executable, '/i', drawing, '/s', script], cwd=root,
                                capture_output=True, timeout=60)
        log = result.stdout.decode('utf-16le', errors='replace').replace('\r', '')
        if result.returncode or not re.search(r'共发现\s*0\s*个错误|\bTotal errors found\s*:?\s*0\b', log, re.I):
            raise AssertionError(f'AutoCAD AUDIT failed ({result.returncode}): {log[-1400:]}')
        actual = ezdxf.readfile(root/'native.dxf')
        expected = ezdxf.read(io.StringIO(dxf.decode('utf8')))
        assert actual.units == expected.units == 4
        before, after = signature(expected), signature(actual)
        assert before == after, ((before-after).most_common(2), (after-before).most_common(2))
        print(f'  AutoCAD AUDIT clean, {sum(after.values())} entities match', flush=True)


def check_dwg(data):
    if not has_dwg():
        if os.environ.get('CADFLOW_ACCORE'):
            raise RuntimeError('Install DWG support before running native tests')
        return
    dxf = create_dxf(dict(data, dwg=True))
    output = dwg_from_dxf(dxf)
    assert output.startswith(b'AC1027')
    if os.environ.get('CADFLOW_ACCORE'):
        native_check(os.environ['CADFLOW_ACCORE'], output, dxf)


@unittest.skipUnless(has_dwg(), 'Install-DWG.cmd required')
class ExportTest(unittest.TestCase):
    def test_single_line(self):
        check_dwg(dict(height=30, shapes=[[0, False, [[0,0,0],[10,15,0]]]], circles=[]))

    def test_unicode_note(self):
        check_dwg(dict(height=10, circles=[[0,10,5,1.0,0]], shapes=[],
                       texts=[[3,2,'中文 ±0.2 Ø5',2,15]]))

    def test_tolerances_and_vertical_dimensions(self):
        data = dict(height=60, shapes=[], circles=[[0,10,10,8,0],[1,12,35,4,0]],
                    dims=[['AUTO_D',0,[25,2],['+0.40','+0.30'],'8'],
                          ['AUTO_Y',[10,10],[12,35],3,'25±0.1']])
        check_dwg(data)
        original = ezdxf.read(io.StringIO(create_dxf(data).decode('utf8')))
        first, second = original.modelspace().query('DIMENSION')
        self.assertEqual(second.dxf.angle, 90)
        before = signature(original)
        first.discard_xdata('ACAD')
        self.assertNotEqual(signature(original), before)


if __name__ == '__main__':
    unittest.main()
