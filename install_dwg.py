"""Install a pinned ACadSharp writer for Windows x64 (.NET Framework 4.8)."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent
DEST = ROOT / 'tools' / 'acadsharp'
PACKAGES = {
    'ACadSharp': ('3.8.67', 'c4d64485ed78044338c0a92766735719fbdd13b345c7e4b4c5fe302d593653bd'),
    'System.Memory': ('4.6.3', '26078aeb758c9ae985e8bf851f973026061da6a5eb4837204d0c2d2204c72955'),
    'System.Buffers': ('4.6.1', 'b00451e91d016fbec091ad1e361f3a7015e1d91d4047f7e48a74455b2a673d79'),
    'System.Numerics.Vectors': ('4.6.1', '2bc500a86dcb02f2032d6d877f9e2d6e9e4a79080e57239b4198679d4031f2c7'),
    'System.Runtime.CompilerServices.Unsafe': ('6.1.2', '5f6a7f53af3465f92beb6da873ebe0e496206c313313b98badee4355a6b25937'),
}
FILES = ['WriteDwg.exe', 'WriteDwg.exe.config', 'DWG-LICENSE.txt', *(name+'.dll' for name in PACKAGES)]


def install(offline=None):
    cache = Path(offline) if offline else ROOT / 'build' / 'dwg-packages'
    if not offline:
        cache.mkdir(parents=True, exist_ok=True)
    compiler = Path(os.environ['WINDIR']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    if not compiler.is_file():
        raise RuntimeError('Install .NET Framework 4.8 on Windows x64.')
    DEST.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=DEST) as folder:
        stage = Path(folder)
        for name, (version, digest) in PACKAGES.items():
            package = cache / f'{name.lower()}.{version}.nupkg'
            if not package.exists() and not offline:
                url = f'https://api.nuget.org/v3-flatcontainer/{name.lower()}/{version}/{package.name}'
                print('Downloading', url, flush=True)
                with urllib.request.urlopen(url, timeout=90) as response:
                    data = response.read(16*1024*1024)
                if hashlib.sha256(data).hexdigest() != digest:
                    raise ValueError(f'Unexpected SHA-256 for {package.name}')
                package.write_bytes(data)
            if hashlib.sha256(package.read_bytes()).hexdigest() != digest:
                raise ValueError(f'Unexpected SHA-256 for {package.name}')
            target = 'net48' if name == 'ACadSharp' else 'net462'
            with zipfile.ZipFile(package) as archive:
                (stage / (name+'.dll')).write_bytes(archive.read(f'lib/{target}/{name}.dll'))
        subprocess.run([compiler, '/nologo', '/optimize+', '/platform:x64', '/codepage:65001',
                        '/r:ACadSharp.dll', '/out:WriteDwg.exe', ROOT/'WriteDwg.cs'], cwd=stage, check=True)
        for filename in ['DWG-LICENSE.txt', 'WriteDwg.exe.config']:
            (stage/filename).write_bytes((ROOT/filename).read_bytes())
        for filename in FILES:
            os.replace(stage/filename, DEST/filename)
    print('Verified ACadSharp writer in', DEST)


if __name__ == '__main__':
    install(sys.argv[1] if len(sys.argv) > 1 else None)
