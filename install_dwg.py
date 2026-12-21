"""Install the official LibreDWG 0.15 Windows build for this copy of CADFlow."""
import hashlib,io,os,sys,urllib.request,zipfile
from pathlib import Path
URL="https://github.com/LibreDWG/libredwg/releases/download/0.15/libredwg-0.15-win64.zip"
SHA256="d1470a554df855d6adc6423e6e6dc564ff1ac64506d552c34816ce6b454e23da"
FILES=("dwg2dxf.exe","dxf2dwg.exe","libredwg-0.dll","libiconv-2.dll","libpcre2-16-0.dll")
def install(archive=None):
    if archive:
        data=Path(archive).read_bytes()
    else:
        print("Downloading", URL)
        with urllib.request.urlopen(URL,timeout=90) as res:
            data=res.read(32*1024*1024)
    if hashlib.sha256(data).hexdigest()!=SHA256:
        raise ValueError("Unexpected SHA-256. No files installed.")
    dest=Path(__file__).resolve().parent/"tools"/"libredwg"
    dest.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for name in FILES:
            contents=z.read(name)
            target=dest/name
            if target.exists() and target.read_bytes()==contents:continue
            tmp=target.with_suffix(target.suffix+".part")
            tmp.write_bytes(contents)
            os.replace(tmp,target)
    print("Verified LibreDWG 0.15 in",dest)
if __name__=="__main__":install(sys.argv[1] if len(sys.argv)>1 else None)
