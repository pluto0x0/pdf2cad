"""Build with Build-Windows.cmd. Staging uses allowlists and a clean directory per invocation."""
from pathlib import Path
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / 'desktop'
BUILD = ROOT / 'build'
DIST = ROOT / 'dist'
sys.path.insert(0, str(ROOT))
from install_dwg import FILES, install
from updates import VERSION as RELEASE, version_key
from PIL import Image, ImageDraw

VERSION = '1.0.4402.50'
WEB_SHA = 'ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b'
APP = """index.html projects.py projects.js projects.css design.js designer.py designsolve.py cad_dsl.py cad_audit.py cad_features.py cad_geometry.py metric_threads.py icons.js app.js account.js associations.js vision.js quick.js selection.js solver.js review.js
quick.css solver.css review.css chatgpt-logo-white.svg sample.pdf engine.py server.py reviewer.py
siwc.py diagnostics.py graphsolve.py sketch.py updates.js updates.py VERSION""".split()
DOCS = ['LICENSE','Lucide-LICENSE.txt','使用说明.md','README.md','config.example.json']
TOOLS = ['Build-Windows.cmd','requirements.txt','Start-CADFlow.cmd','Install-DWG.cmd','install_dwg.py',
         'WriteDwg.cs','WriteDwg.exe.config','DWG-LICENSE.txt','test_dwg.py',
         'regression.py','test_projects.py','test_diagnostics.py','test_design.py','test_dsl.py','test_features.py','test_cad_audit.py','test_design_audit.js','test_graph.py','test_siwc.py','test_prepare.js','test_vision.js','test_quick.js','test_selection.js','test_account.js','test_updates.js','test_updates.py','.gitignore','.github/workflows/windows.yml']
SHELL = ['app.manifest','CADFlow.cs','SavedExport.cs','Launcher.cs','UpdateLaunch.cs','Updater.cs','TestUpdater.cs','host.py','build.py','verify.py','桌面版说明.md']
CSC = Path(os.environ['WINDIR']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
PY = Path(sys.base_prefix)
SITE = Path(sys.prefix) / 'Lib/site-packages'
BUILD.mkdir(exist_ok=True)
DIST.mkdir(exist_ok=True)


def copy(src, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)


def tree(src, dest, skip=()):
    shutil.copytree(src, dest, ignore=shutil.ignore_patterns('__pycache__', '*.pyc','*.pyo',
                    'test','tests','.git',*skip), dirs_exist_ok=True)


def compile_cs(name, dest, *args):
    subprocess.run([str(CSC), '/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',
        '/win32manifest:'+str(HERE/'app.manifest'), '/win32icon:'+str(BUILD/'app.ico'), '/out:'+str(dest),
        '/r:System.Drawing.dll','/r:System.Windows.Forms.dll',str(BUILD/'AssemblyInfo.cs'),str(HERE/'UpdateLaunch.cs'),*args, str(HERE/name)],check=True)


def webview(folder):
    pkg = BUILD / 'webview2.zip'
    if not pkg.exists():
        urllib.request.urlretrieve('https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/'
                                   + VERSION + '/microsoft.web.webview2.' + VERSION + '.nupkg',pkg)
    if hashlib.sha256(pkg.read_bytes()).hexdigest() != WEB_SHA:
        raise ValueError('WebView2 SDK checksum mismatch')
    dlls = ['Microsoft.Web.WebView2.'+a+'.dll' for a in ('Core','WinForms')]
    with zipfile.ZipFile(pkg) as z:
        for name in dlls:
            (folder/name).write_bytes(z.read('lib/net462/'+name))
        (folder/'WebView2Loader.dll').write_bytes(z.read('runtimes/win-x64/native/WebView2Loader.dll'))
        for name in ('NOTICE.txt','LICENSE.txt'):
            (folder/('WebView2-'+name)).write_bytes(z.read(name))
    compile_cs('CADFlow.cs', folder/'CADFlow.Windows.exe', '/r:System.Web.Extensions.dll',
               str(HERE/'Updater.cs'), str(HERE/'SavedExport.cs'), *['/r:'+str(folder/d) for d in dlls])


def runtime(dest):
    if sys.version_info[:2] != (3,12) or sys.prefix == sys.base_prefix:
        raise RuntimeError('Use the isolated uv build environment')
    for name in ('python.exe','python312.dll','python3.dll','LICENSE.txt','vcruntime140_1.dll','vcruntime140.dll'):
        copy(PY/name,dest/name)
    tree(PY/'DLLs',dest/'DLLs',('_test*','_ctypes_test*','*tkinter*','tcl*.dll','tk*.dll'))
    tree(PY/'Lib',dest/'Lib',('venv','site-packages','ensurepip','idlelib','tkinter','turtledemo','lib2to3'))
    crt = sorted(path for env in ('ProgramFiles','ProgramFiles(x86)') for path in
                 Path(os.environ[env]).glob('Microsoft Visual Studio/*/*/VC/Redist/MSVC/*/x64/Microsoft.VC*.CRT/msvcp140.dll'))
    if not crt:
        raise RuntimeError('Visual C++ x64 redistributable files required on build machine')
    copy(crt[-1],dest/'msvcp140.dll')
    # Restricted module paths. Omit unused OCR, ML layout, development files and COM demos.
    (dest/'python312._pth').write_text('..\\app\nLib\nDLLs\n.\npackages\n',encoding='ascii')
    packages = dest/'packages'
    for name in ('numpy','numpy.libs','ezdxf','pymupdf','slvs','pyparsing','fontTools','jwt','cryptography','cffi','pycparser'):
        tree(SITE/name,packages/name,('mupdf-devel','*.h','*.lib','*.pxd',*(('layout',) if name=='pymupdf' else ())))
    for mod in ('typing_extensions.py','_cffi_backend*.pyd','win32/win32crypt.pyd','pywin32_system32/pywintypes312.dll'):
        f, = SITE.glob(mod)
        copy(f,packages/f.name)
    for name in ('numpy','ezdxf','pymupdf','slvs','pyparsing','fonttools','pyjwt','cryptography','cffi',
                 'pycparser','typing_extensions','pywin32'):
        d, = SITE.glob(name+'-*.dist-info')
        tree(d,packages/d.name,('RECORD','direct_url.json','REQUESTED','INSTALLER'))


def icon():
    image=Image.new('RGBA',(512,512))
    d=ImageDraw.Draw(image)
    d.rounded_rectangle((0,0,511,511),105,fill='#10233f')
    for points, color in [
        ([(256,46),(446,158),(256,270),(66,158)],'#468bff'),
        ([(66,189),(241,292),(241,472),(66,371)],'#2159dc'),
        ([(446,189),(271,292),(271,472),(446,371)],'#39c2ec'),
        ([(256,117),(328,158),(256,200),(184,158)],'#ffffff'),
        ([(128,261),(181,292),(181,359),(128,328)],'#ffffff')]:
        d.polygon(points,fill=color)
    image.save(BUILD/'app.ico',sizes=[(x,x) for x in (16,24,32,48,64,128,256)])


def package():
    version_key(RELEASE)
    (BUILD/'AssemblyInfo.cs').write_text(
        f'[assembly: System.Reflection.AssemblyVersion("{RELEASE}.0")]\n'
        f'[assembly: System.Reflection.AssemblyInformationalVersion("{RELEASE}")]\n', encoding='ascii')
    icon()
    folder = Path(tempfile.mkdtemp(dir=BUILD,prefix='windows-'))
    print('Staging',folder,flush=True)
    webview(folder)
    for f in APP:
        copy(ROOT/f,folder/'app'/f)
    copy(HERE/'host.py',folder/'app/host.py')
    for f in DOCS:
        copy(ROOT/f,folder/f)
    copy(HERE/'桌面版说明.md',folder/'桌面版说明.md')
    dwg = ROOT/'tools/acadsharp'
    install()
    for name in FILES:
        copy(dwg/name,folder/'app/tools/acadsharp'/name)
    runtime(folder/'runtime')
    py = folder/'runtime/python.exe'
    subprocess.run([py,'-B','-c','import engine,server,win32crypt,slvs,jwt,cad_dsl,cad_audit,cad_features; assert engine.has_dwg();'
                    'assert engine.analyze(open("sample.pdf","rb").read(),0)["dwg"];'
                    'dxf=engine.create_dxf(dict(shapes=[],circles=[[0,1,1,2,0]],height=2));'
                    'assert engine.dwg_from_dxf(dxf).startswith(b"AC1021");print("Portable Python OK")'],
                    cwd=folder/'app',check=True)
    source = DIST/'CADFlow-source.zip'
    with zipfile.ZipFile(source,'w',zipfile.ZIP_DEFLATED) as z:
        for name in APP+DOCS+TOOLS:
            z.write(ROOT/name,'pdf2cad/'+name)
        for name in SHELL:
            z.write(HERE/name,'pdf2cad/desktop/'+name)
    copy(source,folder/source.name)
    archive = DIST/'CADFlow-Windows-x64.zip'
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
        for f in sorted(folder.rglob('*')):
            if f.is_file():
                z.write(f,f.relative_to(folder))
    tag = hashlib.sha256(archive.read_bytes()).hexdigest()[:20]
    stamp = BUILD/'Version.cs'
    stamp.write_text('static class Build { public const string Version = "' + tag + '"; }',encoding='ascii')
    exe = DIST/'CADFlow.exe'
    compile_cs('Launcher.cs',exe,'/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll',
               '/resource:'+str(archive)+',cadflow.zip',str(stamp))
    print('Version', RELEASE, 'build', tag, flush=True)
    checks = []
    for f in (exe,archive,source):
        digest = hashlib.sha256(f.read_bytes()).hexdigest()
        checks.append(f'{digest}  {f.name}\n')
        print(f.name, f.stat().st_size, digest)
    (DIST/'SHA256SUMS.txt').write_bytes(''.join(checks).encode('ascii'))


if __name__=='__main__':
    package()
