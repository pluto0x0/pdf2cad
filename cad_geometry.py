"""Exact local constructions for the CAD interpreter. Positive angles turn down."""
import math

from sketch import require, number, dist, unit, sub, dot, cross, center
from cad_dsl import scalar, numeric, Feature


class Point(tuple):
    def __new__(cls, xy, view, owner=None, key=None, unknown=None):
        p = super().__new__(cls,xy)
        p.view,p.owner,p.key,p.unknown = view,owner,key,unknown
        return p


def xy(p):
    require(isinstance(p,tuple) and len(p)==2,'需要二维点。')
    return tuple(map(numeric,p))


def vec(angle):
    a=math.radians(angle)
    return math.cos(a),math.sin(a)


def offset(p,direction,length):
    return tuple(number(a+b*length) for a,b in zip(p,direction))


def corner(prev,p,next_,fillet,d,e):
    """Return ordered tangent/cut points, sweep, and optional center."""
    u,v=unit(sub(prev,p)),unit(sub(next_,p))
    angle=math.atan2(cross(v,u),-dot(u,v))
    require(.000001<abs(angle)<math.pi-.000001 and min(d,e)>0,'拐角退化或切距无效。')
    a,b=(d*math.tan(abs(angle)/2),)*2 if fillet else (d,e)
    require(a<dist(prev,p)-1e-6 and b<dist(p,next_)-1e-6,'圆角或倒角超出相邻边。')
    start,end=offset(p,u,a),offset(p,v,b)
    sweep=math.degrees(angle) if fillet else 0
    c=center(start,end,math.tan(angle/4)) if fillet else None
    return start,end,sweep,c


def trimmed(vertices,cuts):
    result=[]
    for i,p in enumerate(vertices):
        if i in cuts:
            a,b,s,_=cuts[i]
            result.extend([(*a,s),(*b,0)])
        else:
            result.append((*p,0))
        j=(i+1)%len(vertices)
        end=cuts[j][0] if j in cuts else vertices[j]
        require(dot(sub(end,result[-1]),sub(vertices[j],p))>1e-7,'相邻圆角或倒角相交。')
    return result


def arc_slot(origin,r,w,start,sweep):
    require(r>w/2>0 and 0<abs(sweep)<359,'弧槽半径、宽或扫角无效。')
    require(abs(sweep)<=180 or 2*r*math.sin(math.radians(abs(sweep)/2))>w,'弧槽端部重叠。')
    a,b=vec(start),vec(start+sweep)
    t=math.copysign(180,sweep)
    return [(*offset(origin,a,r+w/2),sweep),(*offset(origin,b,r+w/2),t),
            (*offset(origin,b,r-w/2),-sweep),(*offset(origin,a,r-w/2),t)]


def rectangle_boolean(a,b,kind):
    """Exact rectangular cells, cancelling opposing shared edges. No tessellation."""
    x0,y0,w,h=a
    x1,y1,u,v=b
    require(min(w,h,u,v)>0,'布尔运算需要非退化矩形。')
    xs=sorted(set([x0,x0+w,x1,x1+u]))
    ys=sorted(set([y0,y0+h,y1,y1+v]))
    edges=set()
    for left,right in zip(xs,xs[1:]):
        for top,bottom in zip(ys,ys[1:]):
            x,y=(left+right)/2,(top+bottom)/2
            one=x0<x<x0+w and y0<y<y0+h
            two=x1<x<x1+u and y1<y<y1+v
            if not {'union':one or two,'subtract':one and not two,'intersect':one and two}[kind]:
                continue
            cell=[(left,top),(right,top),(right,bottom),(left,bottom)]
            for p,q in zip(cell,cell[1:]+cell[:1]):
                if (q,p) in edges:
                    edges.remove((q,p))
                else:
                    edges.add((p,q))
    outgoing=dict(edges)
    require(edges and len(outgoing)==len(edges),'结果为空或轮廓只在角点相邻。')
    loops=[]
    while outgoing:
        p=min(outgoing)
        loop=[]
        while not loop or p!=loop[0]:
            loop.append(p)
            p=outgoing.pop(p)
        loops.append([q for i,q in enumerate(loop)
                      if cross(sub(q,loop[i-1]),sub(loop[(i+1)%len(loop)],q))!=0])
    return loops


class Path:
    def __init__(self,start):
        self.v=[(*xy(start),0)]
        self.heading=0
        self.closed=False

    def append(self,p,angle=0):
        require(not self.closed and len(self.v)<300 and dist(p,self.v[-1])>1e-6,'路径已闭合、过长或存在零长度段。')
        dx,dy=sub(p,self.v[-1])
        self.heading=math.degrees(math.atan2(dy,dx))+angle/2
        self.v[-1]=(*self.v[-1][:2],angle)
        self.v.append((*p,0))

    def segment(self,name,args,kw):
        if name=='close':
            require(not args and not self.closed,'close() 无参数且只能调用一次。')
            if dist(self.v[-1],self.v[0])<1e-6:
                self.v.pop()
            require(len(self.v)>=2,'路径过短。')
            self.closed=True
            return
        if name=='to':
            self.append(xy(args[0] if len(args)==1 else tuple(args)))
            return
        if name in ('horizontal_to','vertical_to'):
            require(len(args)==1,'只需一个目标点。')
            i=int(name=='vertical_to')
            p=list(self.v[-1][:2])
            p[i]=xy(args[0])[i]
            self.append(p)
            return
        if name=='turn' and 'r' in kw:
            require(len(args)==1,'转角参数错误。')
            args.append(kw['r'])
        require(len(args)==(2 if name=='turn' else 1),'路径参数数量错误。')
        value=numeric(args[0])
        if name=='turn':
            r=numeric(args[1])
            require(0<abs(value)<359 and r>0,'转角或半径无效。')
            chord=2*r*math.sin(math.radians(abs(value)/2))
            self.append(offset(self.v[-1],vec(self.heading+value/2),chord),value)
        else:
            heading=dict(right=0,left=180,down=90,up=-90,forward=self.heading)[name]
            self.append(offset(self.v[-1],vec(heading),value))


def make_points(view,op,args,kind):
    """Anchors are regenerated from the source on every solve."""
    feature=Feature(view,{},op)
    pts=feature.points
    a=list(map(numeric,args))
    def pt(x,y,key=None):
        return Point((scalar(x,*args),scalar(y,*args)),view,feature,key)
    if kind in ('loop','chain'):
        vertices=[pt(x,y,i) for i,(x,y) in enumerate(zip(a[::3],a[1::3]))]
        pts.update(start=vertices[0],end=vertices[-1],vertices=tuple(vertices))
        return feature
    if kind=='line':
        x,y,u,v=a
        pts.update(start=pt(x,y),end=pt(u,v),mid=pt((x+u)/2,(y+v)/2))
        return feature
    if kind=='arc':
        x,y,r,start,sweep=a
        def at(angle):
            return pt(*offset((x,y),vec(angle),r))
        pts.update(center=pt(x,y),start=at(start),mid=at(start+sweep/2),end=at(start+sweep),radius=args[2])
        return feature
    if kind not in ('box','slot','circle','threadHole','pitch'):
        return feature
    x,y,w=a[:3]
    h=a[3] if kind in ('box','slot') else w
    if kind=='box':
        x,y=x+w/2,y+h/2
    else:
        pts['diameter']=args[2]
    pts.update(center=pt(x,y),left=pt(x-w/2,y),right=pt(x+w/2,y),
               top=pt(x,y-h/2),bottom=pt(x,y+h/2))
    if kind=='slot':
        t=(w-h)/2
        pts.update(c1=pt(x-max(t,0),y+min(t,0)),c2=pt(x+max(t,0),y-min(t,0)))
    if kind=='box':
        pts.update(tm=pts['top'],bm=pts['bottom'],ml=pts['left'],mr=pts['right'])
        corners=tuple(pt(x+i*w/2,y+j*h/2,k) for k,(i,j) in enumerate([(-1,-1),(1,-1),(1,1),(-1,1)]))
        pts.update(zip(('tl','tr','br','bl'),corners))
        pts.update(corners=corners,top_corners=corners[:2],bottom_corners=corners[2:])
        feature.data=dict(vertices=[xy(p) for p in corners],cuts={},args=args)
    return feature
