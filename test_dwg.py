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


def native_check(executable, raw, dxf, *, is_dxf=False):
    """Check a throwaway copy. Never repair or write to an open drawing."""
    with tempfile.TemporaryDirectory(prefix='cadflow_audit_') as folder:
        root = Path(folder)
        drawing = root/('drawing.dxf' if is_dxf else 'drawing.dwg')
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
        if not is_dxf:
            for space in ('*Model_Space','*Paper_Space'):
                assert actual.blocks.get(space).block_record.dxf.explode, space
        expected = ezdxf.read(io.StringIO(dxf.decode('utf8'), newline=None))
        assert actual.units == expected.units == 4
        before, after = signature(expected), signature(actual)
        assert before == after, ((before-after).most_common(2), (after-before).most_common(2))
        print(f'  {expected.dxfversion} {drawing.suffix} AutoCAD AUDIT clean, {sum(after.values())} entities match', flush=True)


def check_dwg(data):
    code = {'R2007':'AC1021', 'R2010':'AC1024', 'R2013':'AC1027'}[data.get('cadVersion','R2007')]
    dxf = create_dxf(data)
    doc = ezdxf.read(io.StringIO(dxf.decode('utf8'), newline=None))
    assert doc.dxfversion == code and doc.units == 4
    core = os.environ.get('CADFLOW_ACCORE')
    if core:
        native_check(core, dxf, dxf, is_dxf=True)
    if not has_dwg():
        if core:
            raise RuntimeError('Install DWG support before running native tests')
        return
    output = dwg_from_dxf(dxf)
    assert output[:6] == code.encode('ascii')
    if core:
        native_check(core, output, dxf)


class VersionTest(unittest.TestCase):
    def test_unsupported_versions(self):
        for version in ['R12','R2018','AC1021',None,{},2007]:
            with self.subTest(version=version), self.assertRaises(ValueError):
                create_dxf(dict(cadVersion=version))

    def test_version_survives_graph_output(self):
        output = dict(height=50, shapes=[], circles=[[0,10,10,8,0]], size=2.5,
                      dims=[['AUTO_D',0,[25,2],['+0.40','+0.30'],'8']])
        for version in ['R2007','R2010','R2013']:
            with self.subTest(version=version):
                check_dwg(dict(solution=dict(output=output),cadVersion=version))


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
