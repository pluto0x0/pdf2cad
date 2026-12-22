"""Whitelisted feature operations. Only data from the drawing may reach the sketch."""
import ast
import math
import re

from cad_dsl import Drawing, Feature, Scalar, scalar, numeric, literal
from cad_geometry import Point, Path, xy, corner, trimmed, vec, offset, arc_slot, make_points, rectangle_boolean
from sketch import number, require, dist, System, resultpt, s

CALLS=set('union subtract intersect hole thread_hole counterbore countersink fillet chamfer arc_slot ref vertex offset midpoint mirror rotate origin symmetry polar_pattern path unknown coincident concentric distance horizontal vertical tangent check_count check_closed check_width check_height check_diameter'.split())
PATH=set('right left up down forward turn to horizontal_to vertical_to close'.split())
METHODS=PATH | {'inset','count','closed','width','height','diameter'}
ATTRS=METHODS | set('center top bottom start end mid tl tr bl br ml mr tm bm corners top_corners bottom_corners c1 c2 radius points vertices'.split())
KEYWORDS={'circle':{'d','r','center'},'hole':{'d','depth','center'},'thread_hole':{'pitch','drill_d','depth','drill_depth'},
          'box':{'width','height','bottom_center','center'},'slot':{'width','height','center'},
          'grid':{'origin','center','size','pitch'},'polar':{'center','pcd','count','start'},
          'fillet':{'r'},'chamfer':{'d','d1','d2','angle'},'turn':{'r'},
          'counterbore':{'d','cb_d','depth','cb_depth'},'countersink':{'d','cs_d','angle'},
          'arc_slot':{'center','radius','width','start','end','sweep'},'origin':{'angle'},'symmetry':{'x','y'},'polar_pattern':{'count','start'}}


def bind(args,kw,names,defaults=()):
    keys=names.split()
    require(len(args)<=len(keys) and not set(keys[:len(args)]) & kw.keys()
            and set(kw)<=set(keys),'参数重复或无效，预期 '+names)
    rest=keys[len(args):]
    require(all(k in kw for k in rest if keys.index(k)<len(keys)-len(defaults)),'缺少参数，预期 '+names)
    default=dict(zip(keys[len(keys)-len(defaults):],defaults))
    return [*args,*(kw.get(k,default.get(k)) for k in rest)]


class Features(Drawing):
    builtins=CALLS
    def __init__(self,overrides,arity,model,plan,replay=None):
        super().__init__(overrides,arity)
        self.model=model
        self.scale=number(plan.get('scale',1))
        self.refs=model.get('references',{})
        require(isinstance(self.refs,dict) and len(self.refs)<=600,'参考数据过多。')
        self.history=[]
        self.checks=[]
        self.pending=[]
        self.unknowns=[]
        self.solutions=[]
        self.replay=replay
        self.paths=[]
        self.origins=[]
        self.scope=0
        self.base=None
        self.auto_layers={}
        self.construction=[]
        self.tol={}

    def reserve(self,name):
        require(name!='check','保留名称 '+name)
        super().reserve(name)

    def parameter(self,name,call):
        super().parameter(name,call)
        row=self.params[-1]
        if row['source']=='printed' and '分度圆' in row['name'] and '孔径' not in row['name']:
            self.construction.append(self.globals[name])
        match=re.fullmatch(r'(?:D\d+ · |两段|左右各)?[ØΦφ]?([0-9]+(?:\.[0-9]+)?)\s*±\s*(\d+(?:\.\d{1,8})?)',row['evidence'])
        if (match and row['source']=='printed' and float(match[1])==row['value']
                and self.globals[name].value==row['value'] and 0<float(match[2])<1e5):
            self.tol[name]=match[2]

    def dimension_ref(self,args):
        key=args[0]
        require(re.fullmatch(r'D[0-9]{1,3}',key) and key in self.refs,'未找到标注 '+key[:16])
        value,label=self.refs[key][:2]
        require(isinstance(label,str) and len(label)<=100,'图纸标注格式错误。')
        return [number(value),args[1],key+' · '+label]

    def point(self,p):
        xy(p)
        require(not isinstance(p,Point) or p.view==self.view,'不可跨视图引用点。')
        return p if isinstance(p,Point) else Point(p,self.view)

    def shift(self,a,b,sign=1):
        a,b=self.point(a),self.point(b)
        return self.point(tuple(scalar(x.value+sign*y.value,x,y) for x,y in zip(a,b)))

    def read(self,node,env):
        v=super().read(node,env)
        if isinstance(v,(Point,Feature)):
            require(v.view==self.view,'不可跨视图引用。')
        return v

    def reference(self,key):
        require(not self.origins,'原图坐标引用须在外部视图中完成。')
        require(isinstance(key,str) and key in self.refs and key[0] in 'CAE' and self.base is not None,
                '图元引用需要 view 和有效的 C、A、E 编号。')
        a=[number(v) for v in self.refs[key]]
        kind={'C':'circle','A':'arc','E':'line'}[key[0]]
        require(len(a)==self.arity[kind],'参考图元无效。')
        for i in range(4 if kind=='line' else 3):
            a[i]=(a[i]-(self.base[i%2] if i<2 or kind=='line' else 0))*self.scale
        return make_points(self.view,None,list(map(scalar,a)),kind)

    def expression_call(self,node,env):
        name=node.func.id if isinstance(node.func,ast.Name) else node.func.attr
        require(name in ('ref','offset','midpoint','mirror','rotate','vertex','inset','up','down','left','right')
                or (name in ('grid','polar') and (node.keywords or len(node.args)<=5)),
                '此处只能计算点或数值。')
        return self.command(node,env)

    def track(self,name,start):
        if len(self.ops)==start and name not in ('fillet','chamfer','ref'):
            return
        self.step_budget(1)
        self.history.append(dict(line=self.line,tool=name,view=self.scope or self.view,first=start+1,count=len(self.ops)-start))

    def bind(self,target,value,env):
        super().bind(target,value,env)
        if (isinstance(target,ast.Name) and isinstance(value,Feature) and self.history
                and self.history[-1]['line']==target.lineno):
            self.history[-1]['name']=target.id

    def command(self,node,env):
        args=[self.read(a,env) for a in node.args]
        kw={k.arg:self.read(k.value,env) for k in node.keywords}
        self.line=node.lineno
        if isinstance(node.func,ast.Attribute):
            name=node.func.attr
            if isinstance(node.func.value,ast.Name) and node.func.value.id=='check':
                return self.verify(name,args)
            obj=self.read(node.func.value,env)
            if isinstance(obj,Path):
                require(name in PATH and self.paths and self.paths[-1] is obj,'无效路径操作。')
                self.consume(args+list(kw.values()))
                return obj.segment(name,args,kw)
            if name=='inset':
                require(isinstance(obj,Feature) and obj.data and len(args)==1,'inset 用于矩形。')
                x,y,w,h,*_=obj.data['args']
                d=args[0]
                v=numeric(d)
                require(0<=2*v<min(w.value,h.value),'内缩量越界。')
                a=[scalar(x.value+v,x,d),scalar(y.value+v,y,d),scalar(w.value-2*v,w,d),scalar(h.value-2*v,h,d)]
                return make_points(self.view,None,a,'box')
            require(name in ('up','down','left','right') and len(args)==1,'不支持的点操作。')
            dx,dy=dict(up=(0,-1),down=(0,1),left=(-1,0),right=(1,0))[name]
            return self.shift(obj,tuple(scalar(i*numeric(args[0]),args[0]) for i in (dx,dy)))
        name=node.func.id
        start=len(self.ops)
        if name in self.functions:
            return self.invoke(name,args)
        result=self.dispatch(name,args,kw)
        self.line=node.lineno
        self.track(name,start)
        return result

    def consume(self,args):
        for a in args:
            if isinstance(a,Scalar):
                self.used.update(a.deps)
            elif isinstance(a,tuple):
                self.step_budget(len(a))
                self.consume(a)

    def emit(self,name,args):
        if name=='view':
            require(not self.origins and not self.paths,'局部坐标系内不能切换视图。')
            if len(args)==2:
                frame=self.model.get('frame',[0,0,0,0])
                self.base=[numeric(x)*number(size)/100 for x,size in zip(args,frame[2:])]
        if name=='line':
            args=[v for a in args for v in (self.point(a) if isinstance(a,tuple) else (a,))]
        elif name in ('box','slot','arc','threadHole','pitch','circle') and args and isinstance(args[0],tuple):
            args=[*self.point(args[0]),*args[1:]]
        original_point=None
        if name in ('circle','threadHole') and len(args)>=2:
            original_point=next((p for p in self.unknowns if p.view==self.view and p[0] is args[0] and p[1] is args[1]),None)
        super().emit(name,args)
        op=self.ops[-1]
        if self.tol:
            op['tol']={i:self.tol[k] for i,k in enumerate(op['args']) if k in self.tol}
        if name in ('dimX','dimY'):
            i=int(name=='dimY')
            k1,k2=op['args'][i],op['args'][i+2]
            if k1 in self.tol and k2 in ('0','-0'):
                op['tol'][-1]=self.tol[k1]
            elif k2 in self.tol and k1 in ('0','-0'):
                op['tol'][-1]=self.tol[k2]
        if self.origins:
            require(name not in ('reuse','profile'),'参考轮廓不能放入局部坐标系。')
            op['frame']=[list(t) for t in self.origins]
        if name=='box' and len(args)>=6 and (numeric(args[4])<0 or numeric(args[5])<0):
            x,y,w,h,top,bottom=map(numeric,args[:6])
            cuts=[]
            for i,j,r in ((0,0,top),(1,0,top),(1,1,bottom),(0,1,bottom)):
                if r<0:
                    cx,cy=x+i*w,y+j*h
                    cuts.append([[cx+(2*i-1)*r,cy],[cx,cy+(2*j-1)*r],[cx,cy]])
            op['chamfers']=cuts
        if name in ('box','slot','arc','threadHole','pitch','circle','line','loop','chain'):
            if name in ('chain','loop') and isinstance(args[0],tuple):
                args=[v for p in args for v in (*self.point(p[:2]),p[2] if len(p)==3 else scalar(0))]
            f=make_points(self.view,op,args,name)
            if original_point is not None:
                f.points['center']=original_point
            return f

    def dispatch(self,name,args,kw):
        if name in ('union','subtract','intersect'):
            require(len(args)==2 and args[0] is not args[1] and all(
                isinstance(f,Feature) and f.op and f.op['tool']=='box' and
                not any(numeric(k) for k in f.data['args'][4:]) for f in args),
                '布尔操作仅支持当前视图中两个未修剪的矩形。')
            loops=rectangle_boolean(*[[numeric(k) for k in f.data['args'][:4]] for f in args],name)
            for f in args:
                f.op['consumed']=True
                f.op=None
            shapes=[self.emit('loop',[scalar(n) for x,y in loop for n in (x,y,0)]) for loop in loops]
            require(len(shapes)==1 or not self.origins,'局部阵列不支持多轮廓布尔结果。')
            return shapes[0] if len(shapes)==1 else tuple(shapes)
        if name=='ref':
            return self.reference(*args)
        if name=='vertex':
            f,i=args
            require(isinstance(f,Feature) and 'vertices' in f.points and numeric(i).is_integer()
                    and 0<=i.value<len(f.points['vertices']),'顶点编号无效。')
            return f.points['vertices'][int(i.value)]
        if name=='offset':
            return self.shift(args[0],tuple(args[1:]))
        if name in ('midpoint','rotate','mirror'):
            require(len(args)==(3 if name=='rotate' else 2),'点变换参数错误。')
            a,b=[self.point(p) for p in args[:2]]
            x,y=xy(a)
            u,v=xy(b)
            if name=='midpoint':
                p=((x+u)/2,(y+v)/2)
            elif name=='mirror':
                p=(2*u-x,2*v-y)
            else:
                c,sn=vec(self.control(args[2]))
                p=(u+c*(x-u)-sn*(y-v),v+sn*(x-u)+c*(y-v))
            return self.point(tuple(scalar(z,*a,*b) for z in p))
        if name=='unknown':
            require(len(args)==1 and len(self.unknowns)<64 and not self.origins,'unknown 需要一个初始点。')
            i=len(self.unknowns)
            seed=xy(self.point(args[0]))
            require(self.replay is None or i<len(self.replay),'求解改变了程序分支。')
            p=Point(tuple(map(scalar,self.replay[i] if self.replay else seed)),self.view,unknown=i)
            self.unknowns.append(p)
            return p
        if name in ('coincident','concentric','horizontal','vertical','distance','tangent'):
            return self.constrain(name,args)
        if name.startswith('check_'):
            return self.verify(name[6:],args)
        if name=='box':
            anchor=kw.pop('center',None)
            bottom=kw.pop('bottom_center',None)
            require(anchor is None or bottom is None,'不能同时设置两个定位点。')
            if len(args)==2 or kw or anchor is not None or bottom is not None:
                w,h=bind(args,kw,'width height')
                p=anchor or bottom or (scalar(0),scalar(0))
                if anchor or bottom:
                    p=self.shift(p,(scalar(-numeric(w)/2,w),scalar(-numeric(h)/(1 if bottom else 2),h)))
                args=[*self.point(p),w,h]
        if name in ('fillet','chamfer'):
            return self.cut(name,args,kw)
        if name=='slot' and kw:
            args=bind(args,kw,'center width height')
        if name=='arc_slot':
            end=kw.pop('end',None)
            p,r,w,start,sweep=bind(args,kw,'center radius width start sweep',(None,))
            require((sweep is None)!=(end is None),'弧槽须指定 end 或 sweep。')
            self.consume([p,r,w,start,sweep,end])
            angle=numeric(sweep) if end is None else numeric(end)-numeric(start)
            v=arc_slot(xy(self.point(p)),numeric(r),numeric(w),numeric(start),angle)
            result=self.emit('loop',[scalar(n) for row in v for n in row])
            result.op['arcSlot']=True
            result.points.update(center=p,c1=self.point(tuple(map(scalar,offset(xy(p),vec(start.value),r.value)))),
                                 c2=self.point(tuple(map(scalar,offset(xy(p),vec(start.value+angle),r.value)))))
            return result
        if name in ('circle','hole') and not args and 'center' not in kw:
            kw['center']=self.dispatch('unknown',[(scalar(0),scalar(0))],{})
        if name=='circle' and 'r' in kw:
            require('d' not in kw,'重复的直径参数。')
            r=kw.pop('r')
            kw['d']=scalar(2*numeric(r),r)
        if name in ('hole','thread_hole','counterbore','countersink') or (name=='circle' and (kw or len(args)==2)):
            return self.holes(name,args,kw)
        if name in ('grid','polar') and (kw or (args and isinstance(args[0],tuple))):
            return self.pattern(name,args,kw)
        if name in ('dimX','dimY') and len(args)==4 and all(isinstance(a,Scalar) for a in args):
            # x1,y1,x2,z or x1,y1,y2,z
            args.insert(3 if name=='dimX' else 2,args[1 if name=='dimX' else 0])
        if name in ('dimX','dimY') and len(args)==2:
            p,q=map(self.point,args)
            i=int(name=='dimX')
            key=(self.view,i)
            k=self.auto_layers.get(key,0)
            self.auto_layers[key]=k+1
            args=[p,q,scalar(min(p[i].value,q[i].value)-self.spacing()*(4+3*k))]
        return self.invoke(name,args)

    def spacing(self):
        return max(.45,min(5,max(self.model.get('frame',[0,0,100,100])[2:])*self.scale/170))

    def cut(self,name,args,kw):
        fillet=name=='fillet'
        require(args,'需要角点。')
        targets=args.pop(0)
        if isinstance(targets,Feature):
            require(args and isinstance(args[0],Feature),'需要两条相接的直线。')
            lines=(targets,args.pop(0))
            require(all(f.op and f.op['tool']=='line' for f in lines),'目前只支持直线交接。')
            a,b=lines
            pairs=[(i,j) for i in ('start','end') for j in ('start','end')
                   if dist(xy(a.points[i]),xy(b.points[j]))<1e-6]
            require(len(pairs)==1,'两条线必须有唯一公共端点。')
            i,j=pairs[0]
            p=a.points[i]
            other=lambda k:'end' if k=='start' else 'start'
            base=(xy(a.points[other(i)]),xy(p),xy(b.points[other(j)]))
            targets=[p]
        else:
            lines=None
            targets=targets if isinstance(targets,tuple) and targets and isinstance(targets[0],tuple) else [targets]
        if fillet:
            d,=bind(args,kw,'r')
            e=d
        else:
            angle=kw.pop('angle',None)
            if 'd' in kw:
                require('d1' not in kw,'重复切距。')
                kw['d1']=kw.pop('d')
            d,e=bind(args,kw,'d1 d2',(None,))
            if angle is not None:
                require(e is None and 0<self.control(angle)<90,'倒角角度必须为锐角。')
                e=scalar(numeric(d)*math.tan(math.radians(angle.value)),d,angle)
            if e is None:
                e=d
        self.consume([d,e])
        results=[]
        for point in targets:
            self.step_budget(8)
            p=self.point(point)
            if not lines:
                f=p.owner
                require(f and f.op and f.data and p.key is not None and
                        not any(numeric(k) for k in f.data['args'][4:]),'请选择无缺口、无预设圆角的矩形角点。')
                v=f.data['vertices']
                k=p.key
                require(k not in f.data['cuts'],'同一角点已修剪。')
                base=(v[k-1],v[k],v[(k+1)%4])
            start,end,angle,c=corner(*base,fillet,numeric(d),numeric(e))
            def pt(pos):
                return self.point(tuple(scalar(t,d,e,*p) for t in pos))
            points=dict(start=pt(start),end=pt(end),mid=pt(tuple((x+y)/2 for x,y in zip(start,end))))
            if c:
                radial=tuple(x-y for x,y in zip(start,c))
                co,si=vec(angle/2)
                points.update(center=pt(c),radius=d,mid=pt((c[0]+co*radial[0]-si*radial[1],
                                                          c[1]+si*radial[0]+co*radial[1])))
            if lines:
                for obj,key,pos in ((a,i,start),(b,j,end)):
                    index=0 if key=='start' else 2
                    obj.op['args'][index:index+2]=[literal(scalar(z)) for z in pos]
                    obj.points[key]=pt(pos)
                    obj.points['mid']=self.point(tuple(scalar((x+y)/2) for x,y in zip(xy(obj.points['start']),xy(obj.points['end']))))
                obj=self.emit('chain',[scalar(x) for x in (*start,angle,*end,0)])
                obj.op['cut']=True
            else:
                cuts=f.data['cuts']
                cuts[k]=(start,end,angle,c)
                shape=trimmed(v,cuts)
                f.op.update(tool='loop',args=[literal(scalar(n)) for row in shape for n in row],
                            rectangle=[z.value for z in f.data['args'][:4]])
                obj=f
            if not fillet and not lines:
                obj.op.setdefault('chamfers',[]).append([list(start),list(end),list(base[1])])
            results.append(Feature(self.view,points,obj.op))
        return results[0] if len(results)==1 else tuple(results)

    def pattern(self,name,args,kw):
        if name=='grid':
            centered='center' in kw
            if 'size' in kw or len(args)==3:
                p,size,pitch=bind(args,kw,('center' if centered else 'origin')+' size pitch')
                nx,ny=self.point(size)
                dx,dy=self.point(pitch)
            else:
                p,nx,ny,dx,dy=bind(args,kw,('center' if centered else 'origin')+' nx ny dx dy')
            x,y=self.point(p)
            a,b=self.control(nx),self.control(ny)
            require(a.is_integer() and b.is_integer() and min(a,b)>=1 and a*b<=150 and
                    (a==1 or numeric(dx)>0) and (b==1 or numeric(dy)>0),'网格数量或孔距错误。')
            self.step_budget(int(a*b)*3)
            def item(q,i,n,step):
                return scalar(q.value+(i-((n.value-1)/2 if centered else 0))*numeric(step),q,n,step)
            pts=tuple(Point((item(x,i,nx,dx),item(y,j,ny,dy)),self.view)
                      for i in range(int(a)) for j in range(int(b)))
            if a>1:
                self.emit('dimX',[pts[0],pts[int(b)],scalar(pts[0][1].value-self.spacing()*6)])
                self.ops[-1]['gridSpan']=True
                if dx.key in self.tol:self.ops[-1]['tol']={-1:self.tol[dx.key]}
            if b>1:
                self.emit('dimY',[pts[0],pts[1],scalar(pts[0][0].value-self.spacing()*6)])
                self.ops[-1]['gridSpan']=True
                if dy.key in self.tol:self.ops[-1]['tol']={-1:self.tol[dy.key]}
        else:
            p,d,n,angle=bind(args,kw,'center pcd count start',(scalar(0),))
            x,y=self.point(p)
            count=self.control(n)
            require(count.is_integer() and 2<=count<=120 and numeric(d)>0,'环形数量或分度圆错误。')
            self.step_budget(int(count)*3)
            self.emit('pitch',[x,y,d])
            pts=tuple(Point(tuple(scalar(z,x,y,d,n,angle) for z in
                        offset(xy(p),vec(numeric(angle)+i*360/count),d.value/2)),self.view) for i in range(int(count)))
        anchors=dict(points=pts)
        if name=='grid':
            anchors.update(tl=pts[0],tr=pts[-int(b)],bl=pts[int(b)-1],br=pts[-1],
                           center=Point(tuple(scalar((u.value+v.value)/2,u,v)
                                              for u,v in zip(pts[0],pts[-1])),self.view))
        else:
            anchors['center']=self.point(p)
        return Feature(self.view,anchors,data={'pattern':name})

    def holes(self,name,args,kw):
        zero=scalar(0)
        attrs={}
        if name=='thread_hole':
            pitch=kw.pop('pitch',None)
            p,spec,drill,depth,drill_depth=bind(args,kw,'point spec drill_d depth drill_depth',(zero,zero,zero))
            if isinstance(spec,Scalar):
                d=spec
            else:
                require(isinstance(spec,str) and spec.startswith('M'),'请指定公称直径参数、M5 或 M8x1.25。')
                vals=[scalar(float(v)) for v in re.split('[×x]',spec[1:])]
                d=vals[0]
                if len(vals)>1:
                    require(pitch is None,'螺距重复。')
                    pitch=vals[1]
            if pitch is None:
                pitch=zero
            require(not numeric(drill) or drill.key,'底孔必须使用原图标注参数。')
            if self.control(drill_depth):
                require(numeric(drill)>0,'标注底孔深度时需要底孔直径。')
                require(numeric(drill_depth)>=numeric(depth),'底孔浅于攻丝深度。')
                attrs['drill_depth']=drill_depth.value
        elif name in ('counterbore','countersink'):
            if name=='counterbore':
                if 'cb_depth' in kw:
                    require('depth' not in kw,'沉孔深度重复。')
                    kw['depth']=kw.pop('cb_depth')
                p,d,outer,depth=bind(args,kw,'point d cb_d depth',(zero,))
            else:
                p,d,outer,angle=bind(args,kw,'point d cs_d angle')
                require(0<self.control(angle)<180,'沉孔角度无效。')
                attrs['angle']=angle.value
                depth=zero
            require(numeric(outer)>numeric(d)>0,'沉孔直径必须大于通孔直径。')
            attrs['outer']=outer.value
        else:
            p,d,depth=bind(args,kw,'center d depth',(zero,))
        require(0<=self.control(depth)<1e5,'深度必须非负。')
        if depth.value:
            attrs['depth']=depth.value
        if isinstance(p,Feature):
            require('points' in p.points,'需要锚点或阵列。')
            p=p.points['points']
        pts=p if isinstance(p,tuple) and p and isinstance(p[0],tuple) else (p,)
        require(1<=len(pts)<=300,'孔数越界。')
        result=[]
        for i,q in enumerate(pts):
            point=self.point(q)
            require(all(dist(xy(q),xy(z))>attrs.get('outer',numeric(d)) for z in pts[:i]),'阵列孔相交。')
            if name=='thread_hole':
                f=self.emit('threadHole',[*point,d,pitch,drill])
            else:
                f=self.emit('circle',[*point,d])
            if name in ('counterbore','countersink'):
                rim=self.emit('circle',[*point,outer])
            if attrs:
                target=rim if name in ('counterbore','countersink') else f
                target.op['detail']=dict(kind=name,**attrs)
            result.append(f)
        return result[0] if len(result)==1 else Feature(self.view,dict(points=pts,diameter=d))

    def context(self,node,env):
        require(len(node.items)==1,'每个 with 只能有一个绘图上下文。')
        item=node.items[0]
        call=item.context_expr
        require(isinstance(call,ast.Call) and isinstance(call.func,ast.Name) and call.func.id in ('path','origin','symmetry','polar_pattern'),
                '不支持此绘图上下文。')
        args=[self.read(a,env) for a in call.args]
        kw={k.arg:scalar(int(k.value.value)) if call.func.id=='symmetry' and isinstance(k.value,ast.Constant)
            and type(k.value.value)==bool else self.read(k.value,env) for k in call.keywords}
        self.consume(args+list(kw.values()))
        if call.func.id=='path':
            require(len(args)==1 and not self.paths and isinstance(item.optional_vars,ast.Name),'请使用 with path(点) as p。')
            path=Path(self.point(args[0]))
            self.bind(item.optional_vars,path,env)
            self.paths.append(path)
            self.block(node.body,env)
            self.paths.pop()
            require(len(path.v)>=2,'路径为空。')
            name='loop' if path.closed else 'chain'
            f=self.emit(name,[scalar(n) for row in path.v for n in row])
            f.op['path']=True
            self.line=node.lineno
            self.track(name,len(self.ops)-1)
            self.bind(item.optional_vars,f,env)
        else:
            require(not self.paths and item.optional_vars is None,'局部原点不能用于路径内部。')
            if call.func.id=='symmetry':
                x,y=bind(args,kw,'x y',(scalar(1),scalar(1)))
                require(numeric(x) in (0,1) and numeric(y) in (0,1),'镜像开关无效。')
                frames=[(0,0,0,i,j) for i in ((1,-1) if x.value else (1,)) for j in ((1,-1) if y.value else (1,))]
            elif call.func.id=='polar_pattern':
                p,n,start=bind(args,kw,'center count start',(scalar(0),))
                require(numeric(n).is_integer() and 1<=n.value<=120,'圆周阵列数量异常。')
                frames=[(*xy(self.point(p)),numeric(start)+i*360/n.value,1,1) for i in range(int(n.value))]
            else:
                p,angle=bind(args,kw,'p angle',(scalar(0),))
                frames=[(*xy(self.point(p)),numeric(angle),1,1)]
            previous=self.view
            if not self.origins:self.scope=previous
            for frame in frames:
                self.step_budget(5)
                self.view=-len(self.origins)-1
                self.origins.append(frame)
                self.block(node.body,dict(env))
                self.origins.pop()
                self.view=previous
            if not self.origins:self.scope=0

    def constrain(self,name,args):
        require(len(args)==(3 if name=='distance' else 2) and len(self.pending)<128,'约束参数错误或超限。')
        p,q=args[:2]
        value=0
        if name=='distance':
            value=self.control(args[2])
            require(value>0,'距离必须为正数。')
        if name=='tangent':
            require(all(isinstance(o,Feature) and 'diameter' in o.points for o in (p,q)),'仅支持两圆外切。')
            value=(self.control(p.points['diameter'])+self.control(q.points['diameter']))/2
            name='distance'
        def anchor(v):
            if isinstance(v,Feature):
                require('center' in v.points,'特征没有圆心。')
                v=v.points['center']
            v=self.point(v)
            self.consume([v])
            return v
        self.pending.append((name,anchor(p),anchor(q),value,self.line))

    def verify(self,name,args):
        require(name in ('count','width','height','diameter','closed') and len(args)==(1 if name=='closed' else 2),
                '检查名称或参数无效。')
        f=args[0]
        require(isinstance(f,Feature),'需要检查的特征。')
        if name=='count':
            require('points' in f.points,'count 要求阵列。')
            actual=len(f.points['points'])
        elif name=='closed':
            actual=f.op and f.op['tool'] in ('box','slot','loop','circle','threadHole')
        elif name=='diameter':
            require('diameter' in f.points,'缺少直径。')
            actual=numeric(f.points['diameter'])
        else:
            a,b=('left','right') if name=='width' else ('top','bottom')
            require(a in f.points,'无法检查该尺寸。')
            actual=dist(xy(f.points[a]),xy(f.points[b]))
        expected=True if name=='closed' else numeric(args[1])
        require(actual is not None and abs(actual-expected)<1e-5,'几何校验不通过 '+name)
        self.checks.append(dict(line=self.line,kind=name,value=actual))

    def recover_pitch(self):
        """Require a printed PCD, a concentric reference and a complete uniform row."""
        if not self.construction:
            return
        groups={}
        present=set()
        origins=set()
        view=-1
        for i,op in enumerate(self.ops):
            name=op['tool']
            if name=='view':
                view=i
            if name not in ('circle','pitch','polar','threadPolar','threadHole') or op.get('frame'):
                continue
            x,y,d=[self.globals[v].value if v in self.globals and isinstance(self.globals[v],Scalar)
                   else float(v) for v in op['args'][:3]]
            if abs(x)+abs(y)<1e-6:
                origins.add(view)
                present.add((view,round(d,5)))
            elif name in ('circle','threadHole'):
                key=(view,round(2*math.hypot(x,y),5),round(d,5))
                groups.setdefault(key,[]).append(math.atan2(y,x)%math.tau)
        added={}
        for (view,pcd,_),angles in groups.items():
            if view not in origins or (view,pcd) in present or not 4<=len(angles)<=120:
                continue
            match=[p for p in self.construction if round(p.value,5)==pcd and p.key in self.used]
            if len(match)!=1:
                continue
            ordered=sorted(angles)
            if any(abs((a-ordered[i-1])%math.tau-math.tau/len(angles))>1e-5 for i,a in enumerate(ordered)):
                continue
            added.setdefault(view,[]).append(dict(tool='pitch',args=['0','0',match[0].key]))
            present.add((view,pcd))
        for i in sorted(added,reverse=True):
            self.ops[i+1:i+1]=added[i]
            for entry in self.history:
                if entry.get('first',0)>i+1:
                    entry['first']+=len(added[i])
            self.checks.extend(dict(kind='pitch',value=a['args'][-1]) for a in added[i])

    def finish(self):
        self.recover_pitch()
        if any(op.get('consumed') for op in self.ops):
            self.ops=[op for op in self.ops if not op.get('consumed')]
            for entry in self.history:
                entry.pop('first',None)
                entry.pop('count',None)
        if not self.unknowns and not self.pending:
            return
        if self.replay is None and self.unknowns:
            sys=System()
            handles=[sys.pt(xy(p)) for p in self.unknowns]
            def handle(p):
                return handles[p.unknown] if p.unknown is not None else sys.pt(xy(p),True)
            for name,p,q,value,line in self.pending:
                self.line=line
                if p.unknown is None and q.unknown is None:
                    continue
                a,b=handle(p),handle(q)
                require(p.unknown is None or p.unknown!=q.unknown,'重复约束同一点。')
                if name in ('vertical','horizontal'):
                    sys.align(a,int(name=='horizontal'),b)
                elif name=='distance':
                    s.distance(2,a,b,value,sys.w)
                    sys.count+=1
                else:
                    sys.on(a,b)
            sys.solve()
            self.solutions=[resultpt(h) for h in handles]
            return
        require(len(self.unknowns)==len(self.replay or []),'求解改变了程序分支。')
        for name,p,q,value,line in self.pending:
            self.line=line
            a,b=xy(p),xy(q)
            error=abs(a[0]-b[0]) if name=='vertical' else abs(a[1]-b[1]) if name=='horizontal' else abs(dist(a,b)-value)
            require(error<1e-5,'几何约束不满足 '+name)
            self.checks.append(dict(line=line,kind=name,value=value))
