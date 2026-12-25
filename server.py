"""Run one private loopback workspace. History is stored locally."""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
import json,sys,webbrowser,urllib.request,subprocess,threading
import sqlite3
from projects import Projects
from diagnostics import diagnose
from updates import Updates, VERSION
from reviewer import models, review
from designer import InvalidProgram, request_plan
from siwc import Accounts
import secrets,time
from engine import analyze,create_dxf,dwg_from_dxf,has_dwg
ROOT=Path(__file__).resolve().parent
PORT=8732
URL=f'http://127.0.0.1:{PORT}'
accounts=Accounts(URL+'/auth/callback')
redirects={}
updates=Updates()
slots=threading.BoundedSemaphore(3)
review_slots=threading.BoundedSemaphore(3)
diagnostic_slot=threading.BoundedSemaphore(1)
def solve(payload):
 if not isinstance(payload,dict):raise ValueError('无效草图。')
 raw=json.dumps(payload,allow_nan=False).encode()
 if len(raw)>8*1024**2:raise ValueError('草图过大，请框选主视图。')
 p=subprocess.run([sys.executable,'-B',str(ROOT/'sketch.py')],input=raw,cwd=ROOT,capture_output=True,timeout=18,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
 if p.returncode:raise ValueError('求解器拒绝该配置，请撤销或检查输入。')
 r=json.loads(p.stdout)
 if 'error' in r:raise ValueError(r['error'])
 return r

class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):
  pass  # Authorization codes and query parameters must never go into logs.
 def redirect(self,target):
  self.send_response(303)
  self.send_header('Location',target)
  self.send_header('Cache-Control','no-store')
  self.send_header('Referrer-Policy','no-referrer')
  self.end_headers()
 def account(self,raw):
  try:
   body=json.loads(raw)
   action,key=body.get('action'),body.get('key')
   revoked=True
   if action=='login':
    with accounts.lock:
     target=accounts.begin(key)
     ticket=secrets.token_urlsafe(24)
     redirects.clear()
     redirects[ticket]=(time.monotonic()+60,target)
     return self.reply(json.dumps(dict(url=URL+'/auth/start?ticket='+ticket)).encode())
   if action=='logout':revoked=accounts.sign_out(key)
   elif action=='select':accounts.select(key)
   elif action!='status':return self.msg('无效的账户操作。')
   return self.reply(json.dumps(dict(accounts.status(),revoked=revoked)).encode())
  except ValueError as e:return self.msg(str(e)[:120] if '请' in str(e) else '无法读取账户信息。')
  except Exception:return self.msg('无法访问 Windows 本机账户存储，请检查当前用户权限。',503)
 def reply(self,b,status=200,typ='application/json; charset=utf-8'):
  self.send_response(status)
  self.send_header('Content-Type',typ);self.send_header('Content-Length',str(len(b)))
  self.send_header('Cache-Control','no-store')
  self.send_header('X-Content-Type-Options','nosniff')
  self.send_header('X-Frame-Options','DENY')
  self.send_header('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'")
  self.end_headers();self.wfile.write(b)
 def msg(self,msg,status=400):self.reply(json.dumps({'error':msg}).encode(),status)
 def valid(self):return self.headers.get('Host') in (f'127.0.0.1:{PORT}',f'localhost:{PORT}')
 def do_GET(self):
  if not self.valid():return self.msg('Invalid host',403)
  route=urlsplit(self.path).path
  if route=='/status':return self.reply(json.dumps(dict(version='CADFlow-SLVS-1',appVersion=VERSION)).encode())
  if route=='/auth/start':
   ticket=parse_qs(urlsplit(self.path).query).get('ticket',[''])[0]
   with accounts.lock:
    expiry,target=redirects.pop(ticket,(0,None))
   if not target or time.monotonic()>expiry:return self.redirect('/?siwc=failed')
   return self.redirect(target)
  if route=='/auth/callback':
   try:result=accounts.finish(urlsplit(self.path).query)
   except Exception:result='failed'
   return self.redirect('/?siwc='+result)
  if route=='/models':
   try:
    session=self.headers.get('X-CADFlow-Session')
    catalog={} if accounts.check(session)=='local' else accounts.models(session)
    return self.reply(json.dumps(dict(models=list(catalog) or models(),names=catalog)).encode())
   except ValueError as e:return self.msg(str(e),503)
   except Exception:return self.msg('读取模型列表失败。',503)
  if route=='/favicon.ico':return self.reply(b'',204)
  if route=='/chatgpt-logo-white.svg':return self.reply((ROOT/'chatgpt-logo-white.svg').read_bytes(),200,'image/svg+xml')
  if route=='/sample.pdf':return self.reply((ROOT/'sample.pdf').read_bytes(),200,'application/pdf')
  if route not in ['/','/projects.js','/projects.css','/app.js','/design.js','/updates.js','/account.js','/associations.js','/icons.js','/review.js','/review.css','/solver.css','/solver.js','/vision.js','/quick.js','/selection.js','/quick.css']:return self.msg('Not found',404)
  name={'/':'index.html'}.get(route,route[1:])
  self.reply((ROOT/name).read_bytes(),200,'text/html; charset=utf-8' if name.endswith('.html') else 'text/css; charset=utf-8' if name.endswith('.css') else 'text/javascript; charset=utf-8')
 def do_POST(self):
  if not self.valid() or self.headers.get('Origin')!='http://'+self.headers['Host'] or self.headers.get('X-CADFlow')!='1':return self.msg('请从本机工作台发起操作。',403)
  route=urlsplit(self.path).path
  pool=diagnostic_slot if route=='/diagnostics' else review_slots if route in ('/design','/review') else slots
  if not pool.acquire(timeout=30 if pool is review_slots else 3):return self.msg('任务繁忙，请稍后重试。',429)
  try:
   self.connection.settimeout(120)
   url=urlsplit(self.path);page=int(parse_qs(url.query).get('page',['0'])[0])
   size=int(self.headers.get('Content-Length','0'))
   if not 0<size<=60*1024**2:return self.msg('文件为空或超过 60 MB。')
   if url.path in ('/design','/review') and size>20*1024**2:return self.msg('图片过大，请先框选一个视图。')
   if route=='/diagnostics' and size>1024:return self.msg('测试参数过长。')
   raw=self.rfile.read(size)
   if len(raw)!=size:raise ValueError('文件未完整接收。')
   if url.path=='/projects':
    try:
     query=parse_qs(url.query)
     if query.get('action')==['create']:
      result=Projects().run(dict(action='create',name=query.get('name',[''])[0]),raw)
     else:
      result=Projects().run(json.loads(raw))
     if isinstance(result,bytes):return self.reply(result,typ='application/octet-stream')
     return self.reply(json.dumps(result,ensure_ascii=False).encode())
    except (OSError,sqlite3.Error):
     return self.msg('无法读写本机项目，请检查磁盘空间和目录权限。',503)
   if url.path=='/updates':
    try:
     body=json.loads(raw)
     state=updates.run(body.get('action'),body.get('enabled'))
    except (OSError,ValueError,TypeError,KeyError,AttributeError):
     return self.msg('无法检查更新。请检查网络或稍后重试。',503)
    return self.reply(json.dumps(state).encode())
   if url.path=='/diagnostics':
    body=json.loads(raw)
    if not isinstance(body,dict) or not isinstance(body.get('model'),str):return self.msg('测试参数无效。')
    result=diagnose(accounts,self.headers.get('X-CADFlow-Session'),body['model'])
    return self.reply(json.dumps(result).encode())
   if url.path=='/account':return self.account(raw)
   if url.path=='/design':
    return self.reply(json.dumps(request_plan(json.loads(raw),accounts,self.headers.get('X-CADFlow-Session'))).encode())
   if url.path=='/review':
    return self.reply(json.dumps(review(json.loads(raw),accounts,self.headers.get('X-CADFlow-Session'))).encode())
   if url.path=='/parse':
    data=analyze(raw,page,image_only=parse_qs(url.query).get('image')==['1'])
    return self.reply(json.dumps(data,separators=(',',':'),allow_nan=False).encode())
   elif url.path=='/solve':
    result=solve(json.loads(raw));result['dwg']=has_dwg()
    return self.reply(json.dumps(result,allow_nan=False).encode())
   elif url.path=='/export':
    payload=json.loads(raw)
    if not isinstance(payload,dict):raise ValueError('导出参数无效。')
    payload.pop('solution',None)
    if payload.get('sketch'):payload['solution']=solve(payload['sketch'])
    if payload.get('dwg') and not has_dwg():raise ValueError('请先运行 Install-DWG.cmd，或导出 DXF。')
    buf=create_dxf(payload)
    if payload.get('dwg'):buf=dwg_from_dxf(buf)
   else:return self.msg('Not found',404)
   self.reply(buf,typ='application/octet-stream')
  except subprocess.TimeoutExpired:self.msg('处理超时，请缩小范围或先导出 DXF。')
  except InvalidProgram as e:self.msg(str(e),422)
  except ValueError as e:self.msg(str(e)[:200] if any('\u4e00'<=c<='\u9fff' for c in str(e)) else '文件或数值格式错误，请检查后重试。')
  except (ConnectionError,TimeoutError):pass
  except Exception as e:
   print(type(e).__name__,flush=True)
   self.msg('图纸解析或导出失败，请检查文件、视图范围和标注。')
  finally:pool.release()
if __name__=='__main__':
 try:srv=ThreadingHTTPServer(('127.0.0.1',PORT),Handler)
 except OSError:
  if b'CADFlow-SLVS-1' in urllib.request.urlopen(URL+'/status',timeout=2).read():
   webbrowser.open(URL);sys.exit()
  raise
 print('CADFlow SLVS   '+URL+'   Ctrl+C to stop',flush=True)
 if '--open' in sys.argv:webbrowser.open(URL)
 srv.serve_forever()
