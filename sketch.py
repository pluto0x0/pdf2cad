"""Independent 2D reconstruction. Client coordinates are millimetres, +Y down.
Run as a short lived worker: libslvs has one process-global sketch.
"""
import json,sys,math,re
from math import hypot, atan2, pi, tan, sin, cos
import slvs as s

def require(ok,msg='图形不满足求解条件，请检查标注和选区。'):
    if not ok: raise ValueError(msg)
def number(x):
    require(type(x) in (int,float) and math.isfinite(x) and abs(x)<1e7,'坐标或参数无效。')
    return float(x)
def sub(a,b):return a[0]-b[0],a[1]-b[1]
def dist(a,b):return hypot(*sub(a,b))
def mid(a,b):return ((a[0]+b[0])/2,(a[1]+b[1])/2)
def dot(a,b):return a[0]*b[0]+a[1]*b[1]
def cross(a,b):return a[0]*b[1]-a[1]*b[0]
def unit(a):return (a[0]/hypot(*a),a[1]/hypot(*a))
def bounds(v):return [min(p[0] for p in v),min(p[1] for p in v),max(p[0] for p in v),max(p[1] for p in v)]
def center(a,b,t):
    x,y=mid(a,b);u,v=sub(b,a);k=(1-t*t)/(4*t)
    return x-v*k,y+u*k
def bulge(p,q,c,sign):
    a,b=sub(p,c),sub(q,c);z=atan2(cross(a,b),dot(a,b))
    if z*sign<0:z+=math.copysign(2*pi,sign)
    return tan(z/4)
def resultpt(p):
    return [s.get_param_value(h) for h in p['param'][:2]]
class System:
    def __init__(self):
        s.clear_sketch()
        self.w=s.add_base_2d(1)
        self.n=s.add_normal_3d(1,1.,0.,0.,0.)
        self.count=0
    def pt(self,p,fixed=False):
        return s.add_point_2d(1 if fixed else 2,*p[:2],self.w)
    def line(self,a,b,fixed=False):return s.add_line_2d(1 if fixed else 2,a,b,self.w)
    def axis(self,p,j,z):
        self.align(p,j,self.pt((z,z),True))
    def align(self,p,j,q):
        (s.horizontal if j else s.vertical)(2,p,self.w,q);self.count+=1
    def radius(self,a,r):
        s.diameter(2,a,2*r);self.count+=1
    def arc(self,o,a,b,t):
        return s.add_arc(2,self.n,o,a if t>0 else b,b if t>0 else a,self.w)
    def tangent(self,a,l,end):
        s.add_constraint(2,s.ConstraintType.ARC_LINE_TANGENT.value,self.w,0.,entityA=a,entityB=l,other=int(end));self.count+=1
    def on(self,p,e):
        s.coincident(2,p,e,self.w);self.count+=1
    def solve(self):
        status,bad=s.solve_sketch(2,True)
        require(status['result']==0,'libslvs 求解失败或约束冲突，请检查尺寸。状态 '+str(status['result']))
        require(status['dof']==0,'有未约束的自由度，请检查草图。')
        return self.count
def solve_loop(loop,slot=False):
    # Shared point handles close every junction. The coordinate parameters
    # locate the support lines, the solver locates the arc contact points.
    sys=System();n=len(loop)
    ps=[sys.pt(p) for p in loop];ls={};arcs={};centers={}
    for i,p in enumerate(loop):
        j=(i+1)%n;q=loop[j];t=p[2]
        if t:
            c=center(p,q,t);o=sys.pt(c);a=sys.arc(o,ps[i],ps[j],t)
            centers[i]=o;arcs[i]=a
            if slot:sys.axis(o,1,c[1])
            else:sys.radius(a,dist(c,p))
        else:
            ls[i]=sys.line(ps[i],ps[j])
            if abs(p[0]-q[0])<1e-8 or abs(p[1]-q[1])<1e-8:
                axis=int(abs(p[1]-q[1])<1e-8)
                sys.axis(ps[i],axis,p[axis]);sys.align(ps[j],axis,ps[i])
            else:
                # Chamfer endpoints: the other coordinate is set by the adjoining edge.
                for k,z,m in [(i,p,loop[i-1]),(j,q,loop[(j+1)%n])]:
                    sys.axis(ps[k],int(abs(m[0]-z[0])<1e-8),z[int(abs(m[0]-z[0])<1e-8)])
    for i,a in arcs.items():
        sys.tangent(a,ls[i-1 if i else n-1],loop[i][2]<0)
        sys.tangent(a,ls[(i+1)%n],loop[i][2]>0)
    count=sys.solve()
    out=[[*resultpt(p),0.] for p in ps]
    for i,o in centers.items():
        out[i][2]=bulge(out[i],out[(i+1)%n],resultpt(o),loop[i][2])
    require(max(dist(p,q) for p,q in zip(loop,out))<1e-5,'轮廓求解偏离给定基准。')
    return out,count

def detect_runs(v):
    # For polylines composed of many short chords, section by chord length.
    # Validate against a circle with both chord endpoints and all interior vertices.
    if any(p[2] for p in v) or len(v)<14:return []
    n=len(v);ch=[dist(v[i-1],v[i]) for i in range(n)]
    typical=sorted(ch)[n//2];cuts=[i for i,d in enumerate(ch) if d>2.6*typical]
    if not 2<=len(cuts)<=12:return []
    runs=[]
    for a,b in zip(cuts,cuts[1:]+[cuts[0]+n]):
        vs=[v[i%n] for i in range(a,b)]
        if len(vs)<7:continue
        p,m,q=vs[0],vs[len(vs)//2],vs[-1];u,z=sub(m,p),sub(q,p);det=2*cross(u,z)
        if abs(det)<.00001:continue
        c=(p[0]+(dot(u,u)*z[1]-dot(z,z)*u[1])/det,p[1]+(dot(z,z)*u[0]-dot(u,u)*z[0])/det)
        r=dist(c,p)
        err=max(abs(dist(x,c)-r) for x in vs)
        angle=sum(atan2(cross(sub(x,c),sub(y,c)),dot(sub(x,c),sub(y,c))) for x,y in zip(vs,vs[1:]))
        if err<=max(.055,r*.004) and min(abs(abs(angle)-pi/2),abs(abs(angle)-pi))<.10:
            runs.append((r,mid(p,q),abs(angle),err))
    return runs

def perimeter(v):
    # Containment must include the extrema of reflex arcs. The chord
    # polygon is used only for tests, never for exported coordinates.
    for i,a in enumerate(v):
        yield a[:2]
        if not a[2]:continue
        c=center(a,v[(i+1)%len(v)],a[2])
        dx,dy=sub(a,c);sweep=4*math.atan(a[2]);n=math.ceil(abs(sweep)/.05)
        for j in range(1,n):
            t=sweep*j/n
            yield c[0]+dx*cos(t)-dy*sin(t),c[1]+dx*sin(t)+dy*cos(t)

def within(poly,p,r=0):
    x,y=p[:2];inside=False
    for i,(a,b) in enumerate(poly):
        c,d=poly[i-1];dx=c-a;dy=d-b
        if (b>y)!=(d>y) and x<a+(y-b)*dx/dy:inside=not inside
        if r:
            t=max(0,min(1,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy or 1)))
            if hypot(x-a-t*dx,y-b-t*dy)<r:return False
    return inside

def infer(data):
    shapes=data['shapes'];require(len(shapes)<2500)
    loops=[]
    for i,(layer,closed,v) in enumerate(shapes):
        if not closed or not 3<=len(v)<=3000:continue
        for p in v:require(len(p)==3);list(map(number,p))
        x,y,u,z=bounds(v)
        if min(u-x,z-y)<.5:continue
        loops.append(((u-x)*(z-y),i,v))
    loops.sort(reverse=True)
    matches=[]
    for text,pair in data.get('matches',[])[:1000]:
        m=re.match(r'^([0-9]+(?:[.,][0-9]+)?)',text)
        if not m:continue
        val=float(m[1].replace(',','.'));p,q=pair;j=int(abs(p[1]-q[1])>abs(p[0]-q[0]))
        if abs(dist(p,q)-val)<max(.15,.002*val) and abs(p[1-j]-q[1-j])<.05:
            matches.append((j,sorted((p[j],q[j])),val,text))
    def label(j,a,b):
        candidates=[(abs(l-min(a,b))+abs(h-max(a,b)),v,t) for k,(l,h),v,t in matches if k==j]
        if candidates:
            e,v,t=min(candidates)
            if e<.20:return (v,'标注 '+t)
        return (round(abs(b-a),4),'几何实测')
    def nominal(z):
        v=round(z,1)
        return (v,'拟合推定') if abs(v-z)<.035 and v>0 else (round(z,4),'几何实测')
    radii=[float(t[1:]) for _,_,t in data.get('radius',[]) if re.fullmatch(r'[Rr][0-9]+(?:\.[0-9]+)?',t)]
    def radius(z):
        if radii and abs((r:=min(radii,key=lambda x:abs(x-z)))-z)<max(.115,z*.001):return r,'半径候选 R'+str(r)
        return round(z,5),'拟合半径'
    circles=data.get('circles',[])
    for _,idx,v in loops[:40]:
        x,y,u,z=bounds(v);w,h=u-x,z-y;midX=(x+u)/2
        inside=lambda p:x<=p[0]<=u and y<=p[1]<=z
        kids=[q for _,i,q in loops if idx!=i and all(inside(p) for p in q)]
        holes=[c for c in circles if inside(c[1:3]) and c[3]<.4*min(w,h)]
        params=[];features=[];dims=[]
        def add(key,name,pair):
            value,src=pair
            params.append([key,name,value,src])
        def length(k,name,j,a,b):
            val,src=label(j,a,b)
            add(k,name,nominal(val) if src=='几何实测' else (val,src))
        runs=detect_runs(v)
        if len(runs)==4 and all(abs(a-pi/2)<.1 for _,_,a,_ in runs) and len(kids)==2 and not holes:
            slot=next((q for q in kids if len(detect_runs(q))==2),None)
            rect=next((q for q in kids if len(q)==4 and all(not p[2] for p in q)),None)
            if not slot or not rect:continue
            xl,yt,xr,yb=bounds(slot);a,b,c,d=bounds(rect)
            if max(abs((xl+xr)/2-midX),abs((a+c)/2-midX))>.08:continue
            if not (yt<yb<b<d and yb-yt>xr-xl and all(abs(t-pi)<.1 for _,_,t,_ in detect_runs(slot))):continue
            notch=[p for p in v if abs(p[1]-z)<.001 and abs(p[0]-midX)<w*.29]
            if len(notch)!=2:continue
            nx,nu=sorted(p[0] for p in notch)
            inner=[p[1] for p in v if (abs(p[0]-nx)<.01 or abs(p[0]-nu)<.01) and p[1]<z-.01]
            if len(inner)!=2 or abs(inner[0]-inner[1])>.02 or abs((nx+nu)/2-midX)>.05:continue
            ny=sum(inner)/2
            top=sorted(runs,key=lambda r:r[1][1])
            if max(abs(top[i][0]-top[i+1][0]) for i in (0,2))>.13:continue
            if any(abs(p[1]-b)>.01 and abs(p[1]-d)>.01 for p in rect):continue
            if not all(abs(p[0]-a)<.01 or abs(p[0]-c)<.01 for p in rect):continue
            length('W','总宽',0,x,u);length('H','总高',1,y,z)
            add('RT','上圆角 R',radius((top[0][0]+top[1][0])/2))
            add('RB','下圆角 R',radius((top[2][0]+top[3][0])/2))
            length('SW','长圆孔宽',0,xl,xr);length('SH','长圆孔高',1,yt,yb)
            length('SY','槽中心距底边',1,(yt+yb)/2,z)
            length('PW','矩形孔宽',0,a,c);length('PH','矩形孔高',1,b,d)
            length('G','孔底至缺口顶',1,d,ny)
            length('NW','底部缺口宽',0,nx,nu);length('NH','底部缺口深',1,ny,z)
            return dict(kind='plate',name='圆角板 · 居中孔槽',params=params,desc='识别到 6 段圆弧。左右圆角等半径，孔槽与缺口按宽度中线对称。仅重建该主视图。',ref=[v,slot,rect],origin=[x,y])
        if len(v) in (4,8) and not any(p[2] for p in v) and holes and not any((bounds(t)[2]-bounds(t)[0])*(bounds(t)[3]-bounds(t)[1])>.005*w*h for t in kids):
            diag=[p for i,p in enumerate(v) if min(abs(p[j]-v[i-1][j]) for j in (0,1))>.03]
            if len(diag)!=(4 if len(v)==8 else 0):continue
            cham=[min(abs(p[0]-x),abs(p[0]-u))+min(abs(p[1]-y),abs(p[1]-z)) for p in v]
            if max(cham)>.25*min(w,h):continue
            cx=[min(abs(p[0]-x),abs(p[0]-u)) for p in v if min(abs(p[1]-y),abs(p[1]-z))<.05]
            cy=[min(abs(p[1]-y),abs(p[1]-z)) for p in v if min(abs(p[0]-x),abs(p[0]-u))<.05]
            if len(cx)!=4 or len(cy)!=4 or max(cx)-min(cx)>.08 or max(cy)-min(cy)>.08:continue
            if len(v)==8 and min(cham)<.05:continue
            length('W','总宽',0,x,u);length('H','总高',1,y,z)
            if diag:
                add('C','四角倒角 C' if abs(cx[0]-cy[0])<.08 else '倒角水平长',nominal(sum(cx)/4))
                if abs(cx[0]-cy[0])>=.08:add('CY','倒角垂直长',nominal(sum(cy)/4))
            grid=[];remaining=holes[:]
            while remaining:
                seed=remaining.pop(0)
                group=[q for q in remaining if abs(q[3]-seed[3])<.03]+[seed]
                remaining=[q for q in remaining if q not in group]
                def levels(j):
                    a=[]
                    for p in sorted(q[j] for q in group):
                        if not a or p-a[-1]>.06:a.append(p)
                    return a
                xs,ys=levels(1),levels(2)
                if len(xs)*len(ys)!=len(group) or any(not any(dist(q[1:3],(i,j))<.08 for q in group) for i in xs for j in ys):break
                if any(len(a)>2 and max(abs((p-a[0])-k*(a[-1]-a[0])/(len(a)-1)) for k,p in enumerate(a))>.06 for a in [xs,ys]):break
                existing=next((a for a in grid if len(xs)==a['nx'] and len(ys)==a['ny'] and dist([xs[0],ys[0]],a['pt'])<.04),None)
                if existing is None:
                    k='P'+str(len(grid)+1);title='孔组 '+str(len(grid)+1)+' · '
                    existing=dict(key=k,nx=len(xs),ny=len(ys),pt=[xs[0],ys[0]],ds=[])
                    grid.append(existing)
                    if abs((xs[0]+xs[-1])/2-midX)>.06:add(k+'X',title+'首列 X',(round(xs[0]-x,4),'几何实测'))
                    length(k+'Y',title+'首排距顶',1,y,ys[0])
                    if len(xs)>1:length(k+'U',title+'列距',0,xs[0],xs[1])
                    if len(ys)>1:length(k+'V',title+'行距',1,ys[0],ys[1])
                key=existing['key']+'D'+str(len(existing['ds'])+1)
                measured=round(sum(q[3] for q in group)/len(group),3)
                readings={number(val) for ident,val in data.get('diameters',[]) if any(q[0]==ident for q in group) and abs(measured-number(val))<max(.09,measured*.003)}
                dia=(readings.pop(),'标注 Ø · 孔引线') if len(readings)==1 else (measured,'拟合直径')
                add(key,'孔组 '+existing['key'][1:]+' · 直径 '+key[-1],dia)
                existing['ds'].append(key)
            else:
                if len(params)<=70 and len(holes)<=80:
                    return dict(kind='grid',name='矩形板 · 孔阵列',params=params,grid=grid,desc='同心孔共用圆心。等距阵列按对称性或首列位置定位。保留主轮廓和整圆，未包含侧视、螺纹及隐藏线。',ref=[v],origin=[x,y])
        if any(p[2] for p in v) and 3<=len(v)<=120:
            editable=fillet_ids(v)
            if not editable:continue
            for i in editable:
                r=dist(center(v[i],v[(i+1)%len(v)],v[i][2]),v[i])
                add('F'+str(i),'切向圆角 '+str(i+1),radius(r))
            poly=list(perimeter(v))
            keep=[q[1:4] for q in circles if within(poly,q[1:3],q[3]/2)]
            inner=[]
            for _,i,q in loops:
                if i==idx or len(q)>120:continue
                if all(within(poly,p) for p in perimeter(q)):inner.append(q)
            require(len(inner)<=80 and len(keep)<=200,'内轮廓过多，请框选单个视图。')
            return dict(kind='blend',name='复合轮廓 · 相切圆角',params=params,ref=[v,*inner],holes=keep,checkInterior=True,origin=[x,y],desc='调整外轮廓的相切圆角，保留内部整圆和闭合孔槽的位置与形状。请核对孔槽和辅助圆。')
    raise ValueError('没有找到受支持的闭合主轮廓。请保留完整主视图，检查轮廓修复、图层和比例。原图仍可导出 DXF。')

def fillet_ids(v):
    selected=[];n=len(v)
    def normal(i,p):
        a,b=v[i],v[(i+1)%n]
        return unit(sub(p,center(a,b,a[2]))) if a[2] else unit((b[1]-a[1],a[0]-b[0]))
    for i,p in enumerate(v):
        q=v[(i+1)%n];t=p[2]
        if not .03<abs(t)<.995:continue
        r=dist(center(p,q,t),p)
        good=True
        for k,z in [((i-1)%n,p),((i+1)%n,q)]:
            a,b=v[k],v[(k+1)%n]
            if a[2] and dist(a,center(a,b,a[2]))<1.45*r:good=False
            if abs(dot(normal(i,z),normal(k,z)))<1-1e-7:good=False
        if good:selected.append(i)
    return selected

def blends(v,d,forced=None,editable=None,support=None):
    v=[row.copy() for row in v];n=len(v)
    centers={i:center(a,v[(i+1)%n],a[2]) for i,a in enumerate(v) if a[2]}
    counts=0
    if support:
        for k in forced:centers[k]=support[k]
    for i in (fillet_ids(v) if editable is None else editable):
        r=d['F'+str(i)];j=(i+1)%n;o=centers[i]
        sys=System();p=sys.pt(v[i]);q=sys.pt(v[j]);c=sys.pt(o);arc=sys.arc(c,p,q,v[i][2]);sys.radius(arc,r)
        for k,pt,z,is_end in [((i-1)%n,p,v[i],v[i][2]<0),(j,q,v[j],v[i][2]>0)]:
            if k in centers:
                base=sys.pt(centers[k],True)
                s.distance(2,pt,base,(forced or {}).get(k,dist(centers[k],z)),sys.w);sys.count+=1
                sys.on(pt,sys.line(c,base))
            else:
                line=sys.line(sys.pt(v[k],True),sys.pt(v[(k+1)%n],True),True)
                sys.on(pt,line);sys.tangent(arc,line,is_end)
        counts+=sys.solve()
        a,b=resultpt(p),resultpt(q)
        require(max(dist(a,v[i]),dist(b,v[j]))<.45*min(dist(v[i-1],v[i]),dist(v[j],v[(j+1)%n])),'半径变化超过相邻边的安全范围。')
        centers[i]=resultpt(c)
        v[i][:2]=a;v[j][:2]=b
        for k in ((i-1)%n,i,j):
            if k in centers:v[k][2]=bulge(v[k],v[(k+1)%n],centers[k],v[k][2])
    return v,counts

def plate(d):
    W,H,T,B,N,J,A,L,Y,P,Q,G=[d[k] for k in 'W H RT RB NW NH SW SH SY PW PH G'.split()]
    X=W/2;cy=H-Y;dy=H-J-G;top=cy-L/2;bot=cy+L/2
    require(2*T<W and 2*B+N<W and T+B<H and L>A and A<W and P<W and 0<top<bot<dy-Q<dy<H-J and J<H,'圆角、长圆孔、矩形孔或缺口越界或相交。')
    # Slot's upper circular cap, and the rectangle, must clear rounded corners.
    def clearance(x,y,r):
        u,v=max(0,r-x),max(0,r-y)
        return u*u+v*v<r*r
    require(clearance((W-P)/2,dy-Q,T) and clearance((W-P)/2,H-dy,B),'矩形孔碰到圆角。')
    # The plate is symmetric and convex above the notch. Compare the two
    # extreme cap centres to its rounded box inset by the cap radius.
    for y in (top+A/2,bot-A/2):
        for h,r in [(y,T),(H-y,B)]:
            if r>A/2:
                require(clearance(X-A/2,h-A/2,r-A/2),'长圆孔碰到圆角。')
    a=tan(pi/8)
    outer=[[T,0,0],[W-T,0,a],[W,T,0],[W,H-B,a],[W-B,H,0],[X+N/2,H,0],[X+N/2,H-J,0],[X-N/2,H-J,0],[X-N/2,H,0],[B,H,a],[0,H-B,0],[0,T,a]]
    slot=[[X+A/2,top+A/2,0],[X+A/2,bot-A/2,1],[X-A/2,bot-A/2,0],[X-A/2,top+A/2,1]]
    rect=[[X-P/2,dy-Q,0],[X+P/2,dy-Q,0],[X+P/2,dy,0],[X-P/2,dy,0]]
    loops=[];count=0
    for i,v in enumerate([outer,slot,rect]):
        v,c=solve_loop(v,i==1);loops.append(v);count+=c
    dims=[['X',[0,T],[W,T],-14],['Y',[T,0],[B,H],-16],['R',0,1],['R',0,3],
          ['X',slot[0][:2],slot[3][:2],-6],['Y',[X,top],[X,bot],X+A/2+5],
          ['Y',[X,cy],[B,H],-7],['X',rect[0][:2],rect[1][:2],dy-Q-4],
          ['Y',rect[0][:2],rect[3][:2],X-P/2-5],['Y',rect[2][:2],outer[6][:2],W+6],
          ['X',outer[5][:2],outer[8][:2],H+7],['Y',outer[5][:2],outer[6][:2],W+13]]
    return loops,[],dims,count

def grid(d,groups):
    w,h=d['W'],d['H'];c=d.get('C',0)
    e=d.get('CY',c)
    require(2*c<w and 2*e<h,'倒角超出边长。')
    v=[[0,0,0],[w,0,0],[w,h,0],[0,h,0]] if not c else [[c,0,0],[w-c,0,0],[w,e,0],[w,h-e,0],[w-c,h,0],[c,h,0],[0,h-e,0],[0,e,0]]
    outer,count=solve_loop(v)
    positions=[];holes=[];dims=[['X',[0,e],[w,e],-max(14,h*.21)],['Y',[c,0],[c,h],-max(6,h*.085)*(len(groups)+1.4)]]
    if c:dims.append(['X',[0,e],[c,0],-max(4,h*.055)])
    if e!=c:dims.append(['Y',[0,e],[c,0],-max(4,w*.045)])
    require(0<len(groups)<=24)
    for j,g in enumerate(groups):
        k=g['key'];nx,ny=g['nx'],g['ny'];require(type(nx)==type(ny)==int and 1<=nx*ny<=80 and min(nx,ny)>0)
        dx,dy=d.get(k+'U',0),d.get(k+'V',0)
        x0=d.get(k+'X',(w-dx*(nx-1))/2);y0=d[k+'Y']
        ds=[d[k] for k in g['ds']];require(1<=len(ds)<=6 and len(set(ds))==len(ds),'同心孔径不能相同。')
        require(len(holes)+nx*ny*len(ds)<=150)
        sys=System();ps={};items=[]
        for row in range(ny):
            for col in range(nx):
                x,y=x0+dx*col,y0+dy*row
                require(min(x,y,w-x,h-y)>max(ds)/2 and min(x,w-x)+min(y,h-y)>max(c,e)+max(ds)*.70711,'孔阵列超出板边或倒角。')
                require(all(dist((x,y),pos)>.0001 for pos in positions),'不同阵列孔心发生重合。')
                positions.append((x,y))
                p=sys.pt((x+.0002,y-.0002));ps[col,row]=p
                if col and row:sys.align(p,0,ps[col,0])
                if not col:sys.axis(p,0,x0)
                if not row:sys.axis(p,1,y0)
                elif col:sys.align(p,1,ps[0,row])
                if col and not row:s.distance(2,p,ps[col-1,row],dx,sys.w);sys.count+=1
                if row and not col:s.distance(2,p,ps[0,row-1],dy,sys.w);sys.count+=1
                for dia in ds:
                    radius=s.add_distance(2,dia*.5,sys.w)
                    circle=s.add_circle(2,sys.n,p,radius,sys.w)
                    sys.radius(circle,dia/2)
                    items.append((p,radius,dia,x,y))
        count+=sys.solve()
        for i,(p,r,dia,x,y) in enumerate(items):
            pt=resultpt(p);D=s.get_param_value(r['param'][0])*2
            require(dist(pt,(x,y))<1e-5 and abs(D-dia)<1e-6,'孔距校验失败。')
            n=i%len(ds)
            col=0 if n%2==0 else nx-1
            if i//len(ds)==(ny-1)*nx+col:dims.append(['D',len(holes),n])
            holes.append([*pt,D])
        offset=max(6,h*.085)*(j+1)
        right=x0+dx*(nx-1)
        dims.append(['Y',[right,0],[right,y0],w+offset])
        if k+'X' in d:dims.append(['X',[0,y0],[x0,y0],h+offset+5])
        for i in range(nx-1):dims.append(['X',resultpt(ps[i,ny-1]),resultpt(ps[i+1,ny-1]),h+offset])
        for i in range(ny-1):dims.append(['Y',resultpt(ps[0,i]),resultpt(ps[0,i+1]),-offset])
    for i,hole in enumerate(holes):
        for other in holes[:i]:
            sep=dist(hole,other);require(sep<1e-7 and abs(hole[2]-other[2])>1e-5 or sep>(hole[2]+other[2])/2,'孔阵列发生干涉。')
    return [outer],holes,dims,count

def arc_check(v):
    err=0.;tangent=0
    for i,p in enumerate(v):
        q=v[(i+1)%len(v)];require(dist(p,q)>1e-6,'检测到退化边。')
        if not p[2]:continue
        if i not in fillet_ids(v) and abs(abs(p[2])-1)>.00001:continue
        for z,k in [(p,i-1),(q,(i+1)%len(v))]:
            a=v[k];b=v[(k+1)%len(v)]
            norm=unit(sub(z,center(a,b,a[2]))) if a[2] else unit((b[1]-a[1],a[0]-b[0]))
            err=max(err,abs(cross(norm,unit(sub(z,center(p,q,p[2]))))))
            tangent+=1
    require(err<1e-5,'相切残差超限。')
    return tangent,err
def run(req):
    if req.get('model',{}).get('kind')=='design':
        if req.get('audit') is True and 'program' in req['model']['plan']:
            from cad_audit import solve_audited
            return solve_audited(req)
        from designsolve import solve_design
        return solve_design(req)
    if req.get('graph') or req.get('model',{}).get('kind')=='graph':
        from graphsolve import solve_graph
        return solve_graph(req,(require,number,center,dist,System,resultpt,fillet_ids,blends,within,perimeter))
    m=req.get('model') or infer(req['input'])
    kind=m['kind'];params=m['params'];require(0<len(params)<=120)
    require(all(type(t)==str and len(t)<600 for t in [m['name'],m['desc']]))
    for k,title,val,src in params:
        require(isinstance(k,str) and re.fullmatch('[A-Z][A-Z0-9]{0,15}',k) and isinstance(src,str) and isinstance(title,str))
        require(number(val)>0)
    require(len({p[0] for p in params})==len(params))
    require(len(m['origin'])==2);list(map(number,m['origin']))
    d={k:number(req.get('values',{}).get(k,value)) for k,name,value,source in params}
    require(all(.0001<x<1e5 for x in d.values()),'参数超出有效范围。')
    if kind=='plate':v,holes,dims,count=plate(d)
    elif kind=='grid':v,holes,dims,count=grid(d,m['grid'])
    elif kind=='blend':
        require(1<=len(m['ref'])<=81 and all(3<=len(q)<=120 for q in m['ref']) and len(m['holes'])<=200)
        for p in [p for q in m['ref'] for p in q]+m['holes']:
            require(isinstance(p,list) and len(p)==3)
            list(map(number,p))
        require(all(q[2]>0 for q in m['holes']))
        require(set(d)=={'F'+str(i) for i in fillet_ids(m['ref'][0])})
        loop,count=blends(m['ref'][0],d);v=[loop,*m['ref'][1:]];holes=m['holes']
        if len(v)>1 or m.get('checkInterior'):
            poly=list(perimeter(loop))
            require(all(within(poly,p,p[2]/2) for p in holes) and
                    all(within(poly,p) for q in v[1:] for p in perimeter(q)),
                    '修改后外轮廓与孔槽相交，请减小圆角改变量。')
        dims=[['R',0,int(k[1:])] for k in d]+[['D',i,0]for i in range(len(holes))]
    else:raise ValueError('未识别的草图类型。')
    if kind!='blend':
        x,y=m['origin']
        for loop in v:
            for p in loop:p[0]+=x;p[1]+=y
        for p in holes:p[0]+=x;p[1]+=y
        for dim in dims:
            if dim[0] in ('X','Y'):
                for j in (1,2):dim[j]=[dim[j][0]+x,dim[j][1]+y]
                dim[3]+=y if dim[0]=='X' else x
    checks=[arc_check(loop) for loop in v]
    return dict(model=m,values=d,loops=v,holes=holes,dims=dims,count=count,dof=0,
                arcs=sum(p[2]!=0 for loop in v for p in loop),contacts=sum(t for t,e in checks),residual=max(e for t,e in checks))
if __name__=='__main__':
    try:out=run(json.loads(sys.stdin.buffer.read()))
    except (ValueError,KeyError,TypeError,IndexError,ZeroDivisionError,OverflowError) as err:
        out={'error':str(err)[:140] if isinstance(err,ValueError) else '参数或轮廓数据不完整，请重新识别。'}
    print(json.dumps(out,allow_nan=False))
