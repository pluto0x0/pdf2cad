"""Local vector extraction and CAD export. Coordinates in paper mm, Y down."""
import math, os, re, io, base64, tempfile, subprocess, shutil, threading
from pathlib import Path
from math import hypot, atan2, pi
import pymupdf as fitz
import ezdxf
K=25.4/72
DWGBIN=Path(__file__).resolve().parent/'tools'/'acadsharp'
def has_dwg():
 return all((DWGBIN/p).is_file() for p in ('WriteDwg.exe','ACadSharp.dll','System.Memory.dll','System.Buffers.dll',
    'System.Numerics.Vectors.dll','System.Runtime.CompilerServices.Unsafe.dll','WriteDwg.exe.config'))
PDF_LOCK=threading.Lock()
def pt(z):return [round(i,6) for i in z]
def dist(p,q):return math.dist(p[:2],q[:2])
def circlefit(a,b,c):
 x,y=b[0]-a[0],b[1]-a[1];u,v=c[0]-a[0],c[1]-a[1]
 det=2*(x*v-y*u)
 if abs(det)<1e-10:return None
 r=x*x+y*y;t=u*u+v*v
 o=[a[0]+(v*r-y*t)/det,a[1]+(x*t-u*r)/det]
 return o,dist(o,a)
def cubic(q,t):
 a=1-t
 return [q[0][i]*a**3+3*q[1][i]*t*a*a+3*q[2][i]*a*t*t+q[3][i]*t**3 for i in range(2)]
def as_arc(q):
 a,b=q[0],q[3];c=cubic(q,.5)
 fit=circlefit(a,c,b)
 if fit:
  o,r=fit
  if .002<r<1e5 and all(abs(dist(cubic(q,t),o)-r)<max(.001,r*.00038) for t in (.125,.25,.375,.625,.75,.875)):
   start,mid,end=[atan2(pt[1]-o[1],pt[0]-o[0]) for pt in (a,c,b)]
   theta=(end-start)%(2*pi)
   if (mid-start)%(2*pi)>theta:theta-=2*pi
   if .00001<abs(theta)<pi*1.25:return math.tan(theta/4)
 return None
def flatten(q,level=0):
 a,b,c,d=q
 if level>=10 or dist(a,b)+dist(b,c)+dist(c,d)-dist(a,d)<.0005:return [d]
 avg=lambda u,v:[(u[i]+v[i])/2 for i in range(2)]
 e,f,g=avg(a,b),avg(b,c),avg(c,d);h,i=avg(e,f),avg(f,g);j=avg(h,i)
 return flatten([a,e,h,j],level+1)+flatten([j,i,g,d],level+1)
def analyze(raw,page,image_only=False):
 kind='png' if raw.startswith(b'\x89PNG\r\n\x1a\n') else 'jpeg' if raw.startswith(b'\xff\xd8\xff') else 'pdf'
 if kind=='pdf' and b'%PDF-' not in raw[:1024]:raise ValueError('请选择 PDF、PNG 或 JPEG 图纸。')
 if kind!='pdf':
  try:
   image=fitz.mupdf.fz_new_image_from_buffer(fitz.mupdf.fz_new_buffer_from_copied_data(raw))
   if image.w()*image.h()>50000000:raise ValueError('图片超过 5000 万像素。')
  except (RuntimeError,TypeError):raise ValueError('图片无效。')
 with PDF_LOCK,fitz.open(stream=raw,filetype=kind) as doc:
  if doc.needs_pass:raise ValueError('请先解除 PDF 打开密码。')
  if not 0<=page<len(doc):raise ValueError('页码超出范围。')
  p=doc[page];matrix=p.rotation_matrix
  def xy(a):
   b=fitz.Point(a)*matrix
   return pt([b.x*K,b.y*K])
  width,height=p.rect.width*K,p.rect.height*K
  if min(width,height)<.1 or max(width,height)>50000:raise ValueError('页面尺寸异常。')
  pix=p.get_pixmap(matrix=fitz.Matrix(*([min(5,2600/max(p.rect.width,p.rect.height))]*2)),alpha=False)
  data=dict(n=len(doc),page=page,w=width,h=height,image=base64.b64encode(pix.tobytes('png')).decode(),dwg=has_dwg(),solver="libslvs 3.3",rotation=p.rotation)
  if kind!='pdf' or image_only:
   return dict(**data,raster=True,dropped=0,trimmed=0,layers=[],lines=[],circlePaths=[],linePaths=[],lineInk=[],circles=[],texts=[],textBoxes=[],arrows=[],arrowPaths=[],flat=0,paths=0)
  paths=[];clipStack=[]
  for z in p.get_drawings(extended=True):
   level=z.get('level',0)
   while clipStack and clipStack[-1][0]>=level:clipStack.pop()
   if z['type']=='clip':
    r=z.get('scissor')
    if r is not None:clipStack.append((level,fitz.Rect(r)*matrix))
    continue
   if z['type']=='group':continue
   clip=fitz.Rect(p.rect)
   for _,area in clipStack:clip &= area
   z['_limits']=[v*K for v in clip]
   paths.append(z)
  dropped=trimmed=0
  layers=[];lines=[];circlePaths=[];linePaths=[];lineInk=[];circles=[];texts=[];textBoxes=[];arrows=[];arrowPaths=[];flat=0
  def layer(n):
   if n not in layers:layers.append(n)
   return layers.index(n)
  if sum(len(z['items']) for z in paths)>180000:raise ValueError('当前页超过 18 万个矢量段，请拆分页或裁剪视图。')
  for path_id,z in enumerate(paths):
   ink=tuple(round(c,4) for c in (z.get('color') or z.get('fill') or ()))
   items=z['items']
   if not items:continue
   left,top,right,bottom=z['_limits']
   filled=z['type']!='s'
   name=z['layer'] or ('填充路径' if filled else '未分层')
   l=layer(name[:120]);seq=[]
   for item in items:
    mode=item[0]
    if mode in ('re','qu'):
     rect=fitz.Quad(item[1]) if mode=="qu" else item[1];poly=[xy(a) for a in ((rect.ul,rect.ur,rect.lr,rect.ll,rect.ul) if mode=="qu" else (rect.tl,rect.tr,rect.br,rect.bl,rect.tl))]
     seq.extend([[a,b] for a,b in zip(poly,poly[1:])])
    elif mode in ('l','c'):seq.append([xy(v) for v in item[1:]])
   if not seq:continue
   if len(seq)==4 and all(len(q)==4 for q in seq) and all(dist(q[-1],seq[(i+1)%4][0])<.002 for i,q in enumerate(seq)):
    fit=circlefit(*(q[0] for q in seq[:3]))
    if fit:
     o,r=fit
     if r>.001 and all(abs(dist(cubic(q,t),o)-r)<max(.0001,min(.025,.00065*r)) for q in seq for t in (0,.2,.5,.8)):
      if not (left-.002<=o[0]-r and o[0]+r<=right+.002 and top-.002<=o[1]-r and o[1]+r<=bottom+.002):
       dropped+=1;continue
      circlePaths.append(path_id);circles.append([*pt(o),round(2*r,6),l]);continue
   if filled and 2<=len(seq)<=3 and all(len(q)==2 for q in seq):
    a,b,c=seq[0][0],seq[0][1],seq[1][1]
    a,b,c=min([(a,b,c),(b,c,a),(c,a,b)],key=lambda t:dist(t[0],t[1]))
    root=[(a[i]+b[i])/2 for i in (0,1)]
    if left<=c[0]<=right and top<=c[1]<=bottom and .03<dist(a,b)<10 and 1.3<dist(root,c)/dist(a,b)<8:
     arrows.append([c,root]);arrowPaths.append(path_id)
   def add(a,b,bulge=0):
    nonlocal dropped,trimmed
    if right<=left or bottom<=top:
     dropped+=1;return
    if bulge:
     x,y=a;u,v=b;t=bulge;ox=(x+u)/2-(v-y)*(1-t*t)/(4*t);oy=(y+v)/2+(u-x)*(1-t*t)/(4*t)
     radius=hypot(x-ox,y-oy);start=atan2(y-oy,x-ox)
     sweep=4*math.atan(t)
     extremes=[a,b]+[[ox+radius*math.cos(z),oy+radius*math.sin(z)] for z in (0,pi/2,pi,3*pi/2) if ((z-start)*math.copysign(1,t))%(2*pi)<=abs(sweep)]
     if not all(left-.002<=x<=right+.002 and top-.002<=y<=bottom+.002 for x,y in extremes):
      dropped+=1;return
    elif not all(left<=x<=right and top<=y<=bottom for x,y in [a,b]):
     x,y=a;dx,dy=b[0]-x,b[1]-y;lo,hi=0.,1.
     for t,h in [(-dx,x-left),(dx,right-x),(-dy,y-top),(dy,bottom-y)]:
      if t==0:
       if h<0:dropped+=1;return
      elif t<0:lo=max(lo,h/t)
      else:hi=min(hi,h/t)
     if lo>=hi:dropped+=1;return
     a=[x+dx*lo,y+dy*lo];b=[x+dx*hi,y+dy*hi];trimmed+=1
    if dist(a,b)>1e-6:
     lines.append([*pt(a),*pt(b),round(bulge,10),l,int(filled),round((z.get('width') or 0)*K,3)])
     linePaths.append(path_id);lineInk.append(ink)
     if len(lines)>180000:raise ValueError('曲线过多，请拆分页或裁剪视图。')
   start=prev=seq[0][0]
   for q in seq:
    if dist(prev,q[0])>1e-5:start=q[0]
    if len(q)==2:add(*q)
    else:
     bulge=as_arc(q)
     if bulge is not None:add(q[0],q[-1],bulge)
     else:
      flat+=1;last=q[0]
      for nextp in flatten(q):add(last,nextp);last=nextp
    prev=q[-1]
   if (z['closePath'] or filled) and dist(prev,start)>1e-5:add(prev,start)
  for rec in p.get_texttrace():
   chars=rec['chars']
   if not chars or rec['type']==3:continue
   # Some CAD exporters put several distant dimensions into one text run.
   angle=(math.degrees(atan2(*rec['dir'][::-1]))+p.rotation+180)%360-180
   pieces=[[]];ux,uy=rec['dir'];em=max(.1,rec['size'])
   for c in chars:
    if pieces[-1]:
     a,b=pieces[-1][-1][2];dx,dy=c[2][0]-a,c[2][1]-b
     if abs(dx*uy-dy*ux)>.45*em or not -.25*em<=dx*ux+dy*uy<=1.75*em:pieces.append([])
    pieces[-1].append(c)
   for piece in pieces:
    msg=''.join(chr(c[0]) for c in piece if 31<c[0]<0x110000 and not 0xd800<=c[0]<=0xdfff).strip()
    if not msg:continue
    x,y=xy(piece[0][2]);r=fitz.Rect(piece[0][3])
    for c in piece[1:]:r|=fitz.Rect(c[3])
    if 0<=x<=width and 0<=y<=height:
     texts.append([x,y,msg[:1500],round(rec['size']*K,4),round(angle,3),*xy((r.tl+r.br)*.5)])
     a,b=xy(r.tl),xy(r.br)
     textBoxes.append([min(a[0],b[0]),min(a[1],b[1]),max(a[0],b[0]),max(a[1],b[1])])
  data.update(raster=not (lines or circles),dropped=dropped,trimmed=trimmed,layers=layers,lines=lines,circlePaths=circlePaths,linePaths=linePaths,lineInk=lineInk,circles=circles,texts=texts,textBoxes=textBoxes,arrows=arrows,arrowPaths=arrowPaths,flat=flat,paths=len(paths))
  return data

def number(z):
 if type(z) not in (float,int) or not math.isfinite(z) or abs(z)>1e8:raise ValueError('坐标或尺寸不在可用范围内。')
 return float(z)

def arc_data(p,q,t):
 x,y=p;u,v=q;k=(1-t*t)/(4*t)
 c=((x+u)/2-(v-y)*k,(y+v)/2+(u-x)*k)
 a=math.degrees(math.atan2(y-c[1],x-c[0]))
 b=math.degrees(math.atan2(v-c[1],u-c[0]))
 if t<0:a,b=b,a
 return c,math.dist(p,c),a%360,b%360

CAD_VERSIONS={'R2007':'AC1021','R2010':'AC1024','R2013':'AC1027'}

def create_dxf(data):
 version=data.get('cadVersion','R2007')
 if not isinstance(version,str) or version not in CAD_VERSIONS:
  raise ValueError('不支持的 CAD 文件版本，请选择 R2007、R2010 或 R2013。')
 sketch=data.get('solution')
 if sketch and sketch.get('output'):
  out=sketch['output']
  data={**out,'poly':data.get('poly',False),
        'geometryOnly':data.get('geometryOnly',not data.get('annotate',True)),
        'size':data.get('size') or out['size'],'dims':out['dims'] if data.get('annotate',True) else []}
  sketch=None
 poly=data.get('poly',False)
 threads=data.get('threads',[])
 if not isinstance(threads,list) or len(threads)>300:raise ValueError('螺纹孔数量超限。')
 threaded={t['id']:t for t in threads}
 d=ezdxf.new(version,units=4)
 d.header['$MEASUREMENT']=1
 m=d.modelspace()
 def layer(name,color):
  if name not in d.layers:d.layers.add(name,color=color)
  return {'layer':name}
 if sketch:
  shapes=[(0,True,v) for v in sketch['loops']]
  circles=[[i,*p,0] for i,p in enumerate(sketch['holes'])]
  minx=min(p[0] for _,_,v in shapes for p in v)
  h=max(p[1] for _,_,v in shapes for p in v)
  span=max(h-min(p[1] for _,_,v in shapes for p in v),max(p[0] for _,_,v in shapes for p in v)-minx)
  size=max(.45,min(4.,span/32)) if not data.get('size') else number(data['size'])
  dims=sketch['dims'] if data.get('annotate',True) else []
 else:
  shapes=data['shapes'];circles=data['circles'];minx=0;h=number(data['height'])
  size=number(data.get('size',2.5));dims=data.get('dims',[])
 if len(dims)>250 or len(shapes)+len(circles)>220000 or not 0<size<=1000:raise ValueError('图元数量或字高超限。')
 def lay(i):
  return layer('GEOMETRY',7)
 def to(p):return number(p[0])-minx,h-number(p[1])
 arcs={}
 for j,(l,closed,vs) in enumerate(shapes):
  pts=[(*to(v),-number(v[2])) for v in vs]
  if len(pts)<2:continue
  attrib=lay(l)
  if poly:m.add_lwpolyline(pts,format='xyb',close=bool(closed),dxfattribs=attrib)
  for i,(x,y,t) in enumerate(pts if closed else pts[:-1]):
   p=(x,y);q=pts[(i+1)%len(pts)][:2]
   if math.dist(p,q)<1e-8:continue
   if t:
    c,r,a,b=arc_data(p,q,t)
    arcs[j,i]=(c,r,(a+(b-a)%360/2)%360)
    if not poly:m.add_arc(c,r,a,b,dxfattribs=attrib)
   elif not poly:m.add_line(p,q,dxfattribs=attrib)
 centers={}
 for i,x,y,dia,l in circles:
  if type(i)!=int or number(dia)<=0:raise ValueError('圆直径必须为正数。')
  p=to((x,y));centers[i]=(p,dia/2)
  if l=='CONSTRUCTION':
   if not dims:continue
   if 'CENTER' not in d.linetypes:d.linetypes.add('CENTER',pattern=[10.,6.,-1.5,1.,-1.5])
   attrib=dict(**layer('CONSTRUCTION',5),linetype='CENTER')
  else:attrib=lay(l)
  if i in threaded:
   major=number(threaded[i]['major'])
   if not dia<major<=300:raise ValueError('螺纹尺寸无效。')
   attrib=dict(**attrib,lineweight=50)
   if not data.get('geometryOnly',False):
    # CAD angles run CCW with +Y up. Leave a gap in the upper-right quadrant.
    m.add_arc(p,major/2,98,8,dxfattribs=dict(**layer('THREAD',7),lineweight=25))
  m.add_circle(p,dia/2,dxfattribs=attrib)
 if not sketch:
  for x,y,t,r,a in data.get('texts',[]):
   t=''.join(c for c in str(t)[:1500] if c.isprintable())
   if t:m.add_text(t,height=max(.001,number(r)),rotation=-number(a),dxfattribs=layer('NOTES',7)).set_placement(to((x,y)))
 if not len(m):raise ValueError('没有可导出的几何。')
 if dims:
  attr=layer('DIMENSIONS',6)
  d.dimstyles.new('FLOW_MM',dxfattribs={'dimclrd':6,'dimclre':6,'dimclrt':6,'dimtxt':size,'dimasz':size*.72,'dimdsep':46,'dimdec':4,'dimzin':8,'dimtad':1,'dimgap':size*.23,'dimexe':size*.4,'dimexo':size*.28,'dimlfac':1,'dimscale':1})
  for spec in dims:
   k=spec[0]
   label=None
   if k=='AUTO_M':
    i,loc,major,text=spec[1:]
    if i not in threaded or number(major)!=threaded[i]['major'] or not re.fullmatch(
       r'(?:[1-9][0-9]{0,2}-)?M[0-9]{1,3}(?:[.][0-9]{1,6})?(?:×[0-9](?:[.][0-9]{1,6})?)?(?: DEPTH [0-9]{1,6}(?:[.][0-9]{1,7})?)?',text):
     raise ValueError('公制螺纹标注无效。')
    # Dimension the nominal diameter, not the smaller physical circle.
    dim=m.add_diameter_dim(center=centers[i][0],radius=major/2,location=to(loc),
                           text=text,dimstyle='FLOW_MM',dxfattribs=attr)
    dim['dimtmove']=1
    dim['dimtofl']=0
    dim['dimcen']=0
    dim.render()
    continue
   if k.startswith('AUTO_'):
    k=k[5:];label=str(spec[-1])
    if not re.fullmatch(r'[0-9]{1,9}(?:[.,][0-9]{1,10})?(?:±[0-9]{1,9}(?:[.,][0-9]{1,10})?)?',label):raise ValueError('标注读数无效。')
   if k=='R':
    c,r,a=arcs[spec[1],spec[2]]
    # Extend a radial leader beyond the arc, with the value derived from its geometry.
    if sketch and sketch['model']['kind']=='plate' and spec[2]==1:a=23
    angle=math.radians(a);loc=(c[0]+(r+size*3.6)*math.cos(angle),c[1]+(r+size*3.6)*math.sin(angle))
    if label:loc=to(spec[3])
    dim=m.add_radius_dim(center=c,radius=r,location=loc,dimstyle='FLOW_MM',dxfattribs=attr)
   elif k=='D':
    p,r=centers[spec[1]]
    ang=(48 if spec[2]%2==0 else 136) if sketch else 45
    if sketch and sketch['model']['kind']=='blend':
     ang=30 if spec[1]%2 else 145
    a=math.radians(ang);loc=(p[0]+(r+size*4.5)*math.cos(a),p[1]+(r+size*4.5)*math.sin(a))
    if label:loc=to(spec[2])
    dim=m.add_diameter_dim(center=p,radius=r,location=loc,dimstyle='FLOW_MM',dxfattribs=attr)
    if spec[1] in threaded:
     dim['dimtofl']=0
     dim['dimcen']=0
   elif k in ('X','Y'):
    if sketch or label:p,q=to(spec[1]),to(spec[2])
    else:p,q=centers[spec[1]][0],centers[spec[2]][0]
    j=int(k=='Y')
    if abs(p[j]-q[j])<1e-7:raise ValueError('标注两端距离为零。')
    z=number(spec[3]);base=((p[0]+q[0])/2,h-z) if not j else (z-minx,(p[1]+q[1])/2)
    # ezdxf offsets the text to the left of the directed dimension line.
    # Keep it outside the measured feature even when the PDF arrows occur
    # in reverse order (including external arrows for narrow dimensions).
    forward=(base[0]<min(p[0],q[0]) if j else base[1]>max(p[1],q[1]))
    if label and (p[j]<q[j])!=forward:p,q=q,p
    dim=m.add_linear_dim(base=base,p1=p,p2=q,angle=90*j,dimstyle='FLOW_MM',dxfattribs=attr)
   elif k=='A' and label:
    p,q,base=map(to,spec[1:4])
    u=math.atan2(q[1]-p[1],q[0]-p[0])
    dim=m.add_aligned_dim(p1=p,p2=q,distance=(base[1]-p[1])*math.cos(u)-(base[0]-p[0])*math.sin(u),dimstyle='FLOW_MM',dxfattribs=attr)
   else:raise ValueError('未知尺寸类型。')
   if k in ('R','D'):dim['dimtmove']=1
   if label:
    # Use the true measurement. Only adjust precision when rounding
    # reproduces the read value. Never force a mismatching text override.
    vals=label.replace(',','.').split('±')
    places=min(8,len(vals[0].partition('.')[2]))
    measure=abs(float(dim.dimension.get_measurement()))
    if abs(round(measure,places)-float(vals[0]))<1e-8:dim['dimdec']=places
    if len(vals)==2:
     dim.set_tolerance(upper=number(float(vals[1])),dec=min(8,len(vals[1].partition('.')[2])),hfactor=.78,leading_zeros=True)
    if isinstance(spec[-2],dict):
     prefix=spec[-2].get('prefix','')
     suffix=spec[-2].get('suffix','')
     if not (re.fullmatch(r'(?:(?:[1-4]-)?C)?',prefix) and re.fullmatch(r'(?: DEPTH [0-9.]{1,14}|×[0-9.]{1,14}°)?',suffix)):
      raise ValueError('尺寸前后缀无效。')
     dim.dimension.dxf.text=prefix+'<>'+suffix
    elif k=='D' and len(spec)==5:
     offsets=spec[3]
     if not isinstance(offsets,list) or len(offsets)!=2 or not all(isinstance(x,str) and re.fullmatch(r'[+-]0[.]\d{1,5}',x) for x in offsets):
      raise ValueError('孔径上下偏差格式有误。')
     upper,lower=map(float,offsets)
     if upper<=lower or abs(measure-float(vals[0]))>1e-6:raise ValueError('孔径与偏差基准不符。')
     # DIMTM stores the amount subtracted from nominal, even for a
     # positive lower deviation. Keep the two printed signs independent.
     dim.set_tolerance(upper=upper,lower=-lower,dec=max(len(x)-3 for x in offsets),hfactor=.72,leading_zeros=True,trailing_zeros=True)
   dim.render()
 from ezdxf import bbox
 if len(m)<40000:
  box=bbox.extents(m,fast=True)
  if box.has_data:
   m.dxf.extmin=box.extmin;m.dxf.extmax=box.extmax
   d.set_modelspace_vport(height=max(box.size.y,box.size.x*.75,1)*1.2,center=box.center)
 if d.audit().has_errors:raise ValueError('DXF 审计失败。')
 stream=io.StringIO();d.write(stream)
 return stream.getvalue().encode(d.output_encoding,'dxfreplace')

def signature(doc):
 from collections import Counter
 # Normalize DXF decimal serialization noise before rounding half-way values.
 def vec(p):return (round(round(p[0],10),5),round(round(p[1],10),5))
 def sig(e):
  k=e.dxftype();a=e.dxf
  if k in ('LINE','CIRCLE','ARC','LWPOLYLINE') and a.layer!='GEOMETRY' and (k,a.layer) not in (('CIRCLE','CONSTRUCTION'),('ARC','THREAD')):raise ValueError('几何图层不一致。')
  if k=='LINE':return k,*sorted([vec(a.start),vec(a.end)])
  if k=='CIRCLE':return k,a.layer,vec(a.center),round(a.radius,5)
  if k=='ARC':return k,a.layer,vec(a.center),round(a.radius,5),round(a.start_angle%360,5)%360,round(a.end_angle%360,5)%360
  if k=='DIMENSION':
   v=e.get_measurement()
   if not a.get('geometry') or a.geometry not in doc.blocks or not len(doc.blocks[a.geometry]):raise ValueError('DWG 回读时标注图块缺失。')
   overrides=tuple(sorted((key,round(val,10) if isinstance(val,float) else val)
                          for key,val in e.override().dimstyle_attribs.items()))
   return k,e.dimtype,round(float(v),5),a.layer,doc.layers.get(a.layer).color,a.get('text') or '<>',a.dimstyle,overrides,vec(a.defpoint),vec(a.text_midpoint)
  if k=='LWPOLYLINE':return k,e.closed,tuple((vec(p),round(p[4],6)) for p in e)
  if k=='TEXT':return k,a.text,vec(a.insert)
  return k
 return Counter(sig(e) for e in doc.modelspace())

def dwg_from_dxf(buf):
 if not has_dwg():raise ValueError('未找到 DWG 组件。可先导出 DXF 或运行 Install-DWG.cmd。')
 with tempfile.TemporaryDirectory(prefix='cadflow_') as folder:
  root=Path(folder)
  (root/'in.dxf').write_bytes(buf)
  p=subprocess.run([str(DWGBIN/'WriteDwg.exe')],cwd=folder,stdin=subprocess.DEVNULL,
    stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),timeout=45)
  if p.returncode:raise ValueError('DWG 转换或回读失败，请导出 DXF。')
  raw=(root/'out.dwg').read_bytes()
  source=ezdxf.readfile(root/'in.dxf')
  if source.dxfversion not in CAD_VERSIONS.values() or raw[:6]!=source.dxfversion.encode('ascii'):
   raise ValueError('DWG 版本不匹配。源码版请重新运行 Install-DWG.cmd 更新写入器。')
  try:
   result=ezdxf.readfile(root/'check.dxf')
   explodable=all(result.blocks.get(name).block_record.dxf.explode for name in ('*Model_Space','*Paper_Space'))
   if result.dxfversion!=source.dxfversion or source.units!=result.units or signature(source)!=signature(result):
    raise ValueError()
  except Exception as e:raise ValueError('DWG 回读与源几何或尺寸不一致，已拦截。请导出 DXF。') from e
  if not explodable:raise ValueError('DWG 插入为块后将无法分解，已拦截。源码版请重新运行 Install-DWG.cmd。')
  return raw
