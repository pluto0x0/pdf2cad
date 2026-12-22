"""Bounded, declarative 2D drawing interpreter for the isolated libslvs worker."""
import ast
import math
import re

from metric_threads import metric_thread
from sketch import System, solve_loop, number, require, dist, center, resultpt, s

SOURCES = {'printed':'标注', 'derived':'推导', 'estimate':'估计', 'vector':'矢量实测'}
ARITY = dict(view=2, circle=3, pitch=3, polar=6, grid=7, box=8, slot=4,
             line=4, arc=5, reuse=1, profile=3, dimX=5, dimY=5,
             threadHole=5, threadGrid=9, threadPolar=8)
THREAD_TOOLS = {'threadHole':'circle', 'threadGrid':'grid', 'threadPolar':'polar'}


def expression(text, values, used):
    require(isinstance(text,str) and re.fullmatch(r'[A-Z0-9.+*/() -]{1,100}',text),'只可使用参数和四则运算。')
    try:
        tree = ast.parse(text.strip(),mode='eval')
    except SyntaxError:
        raise ValueError('无效表达式 '+text)
    def read(node):
        if isinstance(node,ast.Constant):
            return number(node.value)
        if isinstance(node,ast.Name):
            require(node.id in values,'未定义参数 '+node.id)
            used.add(node.id)
            return values[node.id]
        if isinstance(node,ast.UnaryOp) and isinstance(node.op,(ast.UAdd,ast.USub)):
            return read(node.operand)*(-1 if isinstance(node.op,ast.USub) else 1)
        if isinstance(node,ast.BinOp):
            a,b=read(node.left),read(node.right)
            if isinstance(node.op,ast.Add):return number(a+b)
            if isinstance(node.op,ast.Sub):return number(a-b)
            if isinstance(node.op,ast.Mult):return number(a*b)
            if isinstance(node.op,ast.Div) and b:return number(a/b)
        raise ValueError('无效运算或除零 '+text)
    return read(tree.body)


def box_vertices(x,y,w,h,rt,rb,n,j):
    a,b=abs(rt),abs(rb)
    require(w>2*a and w>2*b+n and h>a+b and 0<=j<h and n>=0 and bool(n)==bool(j),'圆角、倒角或缺口越界。')
    t=math.tan(math.pi/8)
    u,v=x+w,y+h
    pts=[[x+a,y,0],[u-a,y,t if rt>0 else 0]]
    if a:pts.append([u,y+a,0])
    if b:pts.append([u,v-b,t if rb>0 else 0])
    pts.append([u-b,v,0])
    if n:
        l=x+(w-n)/2
        pts.extend([[l+n,v,0],[l+n,v-j,0],[l,v-j,0],[l,v,0]])
    if b:pts.append([x+b,v,t if rb>0 else 0])
    pts.append([x,v-b,0])
    if a:pts.append([x,y+a,t if rt>0 else 0])
    return pts


def stretch(v,w,h):
    # Move opposite ends rigidly. A cut may only cross long axial straight edges.
    require(all(not p[2] for p in v),'含圆弧的草稿请使用 reuse。')
    corners=[]
    for j,target in enumerate((w,h)):
        lo=min(p[j] for p in v)
        hi=max(p[j] for p in v)
        mid=(lo+hi)/2
        require(hi>lo and .8<target/(hi-lo)<1.2,'草稿与目标尺寸不符，请检查倍率。')
        for i,p in enumerate(v):
            q=v[i-1]
            if (p[j]>mid)!=(q[j]>mid):
                require(abs(p[1-j]-q[1-j])<.001 and abs(p[j]-q[j])+target>hi-lo,'伸缩会破坏端部形状。')
        for p in v:
            if p[j]>mid:p[j]+=target-(hi-lo)
        corners.append(lo)
    return corners


def solve_design(req, trace=None):
    model=req['model']
    plan=model['plan']
    used=set()
    dsl='program' in plan
    if dsl:
        from cad_dsl import expand
        plan,used,refs=expand(plan,req.get('values',{}),ARITY,model)
    scale=number(plan['scale'])
    fx,fy,fw,fh=[number(v)*scale for v in model['frame']]
    height=number(model['height'])*scale
    require(0<scale<=10000 and min(fw,fh)>0 and 0<height<1e7 and min(fx,fy)>=0 and fy+fh<=height+.001,'倍率或选区异常。')
    require(isinstance(plan['title'],str) and len(plan['title'])<=160)
    require(len(plan['params'])<=80 and 1<=len(plan['ops'])<=(500 if dsl else 140),'绘图指令数量超限。')
    require(isinstance(plan['warnings'],list) and all(isinstance(x,str) for x in plan['warnings']))
    values={};fields=[]
    for row in plan['params']:
        k=row['key']
        require(isinstance(k,str) and re.fullmatch('[A-Z][A-Z0-9]{0,15}',k) and k not in values,'参数名重复或无效。')
        require(isinstance(row['name'],str) and isinstance(row['evidence'],str) and row['source'] in SOURCES)
        val=number(row['value'])
        values[k]=number(req.get('values',{}).get(k,val))
        require(0<min(val,values[k]) and max(val,values[k])<1e5,'尺寸必须为有效正数。')
        fields.append([k,row['name'],val,SOURCES[row['source']]+' · '+row['evidence']])
    size=max(.45,min(5,max(fw,fh)/170))
    count=contacts=edges=0
    shapes=[];circles=[];dims=[];annotated=set();drafts={};seen=set()
    threads=[];thread_groups={};view_id=0
    original={k:v for k,_,v,_ in fields}
    printed={p['key'] for p in plan['params'] if p['source']=='printed'}
    notes=list(plan['warnings'])
    ox=oy=None
    def inside(x,y):
        require(fx-.01<=number(x)<=fx+fw+.01 and fy-.01<=number(y)<=fy+fh+.01,'图形超出选区，请检查倍率和视图原点。')
    def label(v):
        require(.00001<v<1e7,'标注尺寸超出范围。')
        return ('%.7f'%v).rstrip('0').rstrip('.')
    frames=[]
    grid_spans=set()
    def world(x,y):
        if not frames:
            return [x,y]
        u,v=x-ox,y-oy
        for tx,ty,angle,mx,my in reversed(frames):
            u,v=u*mx,v*my
            co,si=math.cos(math.radians(angle)),math.sin(math.radians(angle))
            u,v=tx+u*co-v*si,ty+u*si+v*co
        return [ox+u,oy+v]
    def reading(value,index):
        tol=op.get('tol',{}).get(index) if dsl else None
        return label(value)+('±'+tol if tol else '')
    def linear(axis,p,q,z,index=-1):
        a=int(axis=='Y')
        val=abs(q[a]-p[a])
        if val<.00001:return
        if frames:
            if any(t[2]%360 for t in frames):
                # Project onto the dimension axis before rotating the witnesses.
                q=q[:]
                q[1-a]=p[1-a]
                loc=p[:]
                loc[1-a]=z
                p,q,loc=world(*p),world(*q),world(*loc)
                inside(*p);inside(*q)
                require(abs(loc[0]-fx)<fw*1.25 and abs(loc[1]-fy)<fh*1.25,'标注位置超限。')
                dims.append(['AUTO_A',p,q,loc,reading(val,index)])
                return
            loc=p[:]
            loc[1-a]=z
            p,q,z=world(*p),world(*q),world(*loc)[1-a]
        inside(*p);inside(*q)
        if trace is not None and tool in ('dimX','dimY') and not op.get('gridSpan'):
            trace.append((view_id,tool,*p,*q))
        require(abs(z-(fy if a==0 else fx))<1.25*(fh if a==0 else fw),'标注位置超限。')
        span_key=(view_id,axis,*sorted((round(p[a],6),round(q[a],6))))
        if dsl and (tool in ('grid','threadGrid') or op.get('gridSpan')):
            grid_spans.add(span_key)
        elif dsl and tool in ('dimX','dimY') and span_key in grid_spans:
            return
        token=(axis,*sorted((tuple(p),tuple(q))))
        if token not in annotated:
            dims.append(['AUTO_'+axis,p,q,z,reading(val,index)])
            annotated.add(token)
    def span(x,y,w,h):
        i=1 if op['tool']=='profile' else 2
        linear('X',[x,y],[x+w,y],y-4*size,i)
        linear('Y',[x,y],[x,y+h],x-4*size,i+1)
    def add_shape(v,closed=True,method=None):
        nonlocal count,contacts,edges
        if frames:
            sign=math.prod(t[3]*t[4] for t in frames)
            v=[[*world(x,y),t*sign] for x,y,t in v]
        n=len(v) if closed else len(v)-1
        edges+=n
        require(1<=n and edges<=4000 and (not closed or n>=3 or any(p[2] for p in v)),'轮廓段数异常。')
        for i,p in enumerate(v):
            inside(*p[:2])
            if i>=n:continue
            q=v[(i+1)%len(v)]
            require(dist(p,q)>.00001 and abs(p[2])<120,'轮廓存在退化边或非法圆弧。')
            key=tuple(round(a,6) for a in (*p[:2],*q[:2],p[2]))
            back=(*key[2:4],*key[:2],-key[4])
            require(key not in seen and back not in seen,'发现重叠的重复边。')
            seen.add(key)
            if p[2]:
                c=center(p,q,p[2]);r=dist(c,p)
                start=math.atan2(p[1]-c[1],p[0]-c[0])
                sweep=4*math.atan(p[2])
                for a in (0,math.pi/2,math.pi,math.pi*1.5):
                    if ((a-start)*(1 if sweep>0 else -1))%math.tau<=abs(sweep):
                        inside(c[0]+r*math.cos(a),c[1]+r*math.sin(a))
        if method in ('box','slot') and not frames:
            v,num=solve_loop(v,method=='slot')
            count+=num
            contacts+=2*sum(bool(p[2]) for p in v)
        else:
            # Explicit coordinate formulae drive general paths. Use bounded
            # independent groups so large reference contours don't exhaust slvs.
            for i in range(0,len(v),60):
                sys=System()
                points=[]
                for p in v[i:i+60]:
                    a=sys.pt(p)
                    sys.axis(a,0,p[0]);sys.axis(a,1,p[1])
                    points.append((a,p))
                count+=sys.solve()
                require(all(dist(resultpt(a),p)<1e-6 for a,p in points),'坐标校验失败。')
        if method in ('box','arc'):
            for i,p in enumerate(v):
                if not p[2]:continue
                q=v[(i+1)%len(v)]
                c=center(p,q,p[2]);r=dist(c,p)
                token=('R',len(shapes),label(r))
                if token in annotated:continue
                annotated.add(token)
                a=math.atan2(p[1]-c[1],p[0]-c[0])+2*math.atan(p[2])
                loc=[c[0]+(r+size*4)*math.cos(a),c[1]+(r+size*4)*math.sin(a)]
                dims.append(['AUTO_R',len(shapes),i,loc,label(r)])
        shapes.append([0,closed,v])
    def ring(x,y,d,pitch=False,thread=None):
        nonlocal count
        x,y=world(x,y)
        if trace is not None:
            trace.append((view_id,'pitch' if pitch else 'thread' if thread else
                          op.get('detail',{}).get('kind','circle'),x,y,d,d))
        require(d>.0001 and len(circles)<300,'圆数量或直径异常。')
        if thread:
            # The larger radius bounds the full symbol, including its open quadrant.
            inside(x-d/2,y-d/2);inside(x+d/2,y+d/2)
            require(not any(not c[4] and dist(c[1:3],[x,y])<1e-5 and abs(c[3]-d)<1e-5 for c in circles),
                    '螺纹公称直径不能再绘制为整圆。')
            d=thread['drill'] or thread['minor']
        elif not pitch:
            require(not any(dist(circles[t['id']][1:3],[x,y])<1e-5 and abs(t['major']-d)<1e-5 for t in threads),
                    '螺纹公称直径不能再绘制为整圆。')
        inside(x-d/2,y-d/2);inside(x+d/2,y+d/2)
        require(not any(dist(c[1:3],[x,y])<1e-5 and abs(c[3]-d)<1e-5 for c in circles),'重复圆或分度圆与实体重合。')
        sys=System();p=sys.pt([x,y]);sys.axis(p,0,x);sys.axis(p,1,y)
        radius=s.add_distance(2,d/2,sys.w)
        sys.radius(s.add_circle(2,sys.n,p,radius,sys.w),d/2)
        count+=sys.solve()
        require(dist(resultpt(p),[x,y])<1e-6 and abs(2*s.get_param_value(radius['param'][0])-d)<1e-6,'圆校验失败。')
        detail=op.get('detail',{}) if dsl else {}
        suffix=''
        if detail.get('depth'):
            suffix=' DEPTH '+label(detail['depth'])
        if detail.get('angle'):
            suffix='×'+label(detail['angle'])+'°'
        token=('D',label(d),pitch,suffix)
        if thread:
            item=dict(thread,id=len(circles))
            threads.append(item)
            if suffix:item['suffix']=suffix
            if detail.get('drill_depth'):item['drill_depth']=detail['drill_depth']
            key=(view_id,thread['designation'],thread['drill'],suffix,detail.get('drill_depth'))
            thread_groups.setdefault(key,[]).append(item)
        elif token not in annotated:
            a=math.radians([-35,-145,32,146,-65,65][sum(t[0]=='D' for t in annotated)%6])
            if suffix:a=math.radians(35)
            reach=d/2+size*(5+len(suffix)*.35)
            loc=[x+reach*math.cos(a),y+reach*math.sin(a)]
            idx=2 if pitch or tool=='circle' else 3 if tool=='polar' else 6
            dims.append(['AUTO_D',len(circles),loc,*([{'suffix':suffix}] if suffix else []),reading(d,idx)])
            annotated.add(token)
        circles.append([len(circles),x,y,d,'CONSTRUCTION' if pitch else 0])
    def sweep(angle):
        require(abs(angle)<359,'整圆请使用 circle。')
        return math.tan(math.radians(angle)/4)
    for op in plan['ops']:
        tool,args=op['tool'],op['args']
        frames=op.get('frame',[]) if dsl else []
        require(isinstance(args,list) and (6<=len(args)<=900 and len(args)%3==0 if tool in ('chain','loop') else len(args)==ARITY.get(tool,-1)),'未知工具或参数数量错误 '+str(tool)[:40])
        reuse=tool in ('reuse','profile')
        dependencies=set()
        a=[expression(v,values,dependencies) for v in args[int(reuse):]]
        if tool not in ('dimX','dimY'):used.update(dependencies)
        if reuse:
            key=args[0]
            require(isinstance(key,str) and re.fullmatch('L[0-9]{1,3}',key) and key in model['drafts'] and key not in drafts,'草稿不存在或重复。')
            raw=drafts[key]=model['drafts'][key]
            require(2<=len(raw)<=500)
            v=[[number(x)*scale,number(y)*scale,number(t)] for x,y,t in raw]
            if tool=='profile':span(*stretch(v,*a),*a)
            add_shape(v)
            continue
        if tool=='view':
            view_id+=1
            require(all(0<=v<=100 for v in a),'视图原点应为百分数。')
            ox,oy=fx+a[0]*fw/100,fy+a[1]*fh/100
            continue
        require(ox is not None,'缺少 view 原点。')
        x,y=ox+a[0],oy+a[1]
        if trace is not None and not frames:
            rect=op.get('rectangle') if tool=='loop' else a[:4] if tool=='box' else None
            if rect:
                rx,ry,w,h=rect
                trace.append((view_id,'box',ox+rx+w/2,oy+ry+h/2,w,h))
            elif tool=='slot':
                trace.append((view_id,'slot',x,y,a[2],a[3]))
        thread=None
        if tool in THREAD_TOOLS:
            tool=THREAD_TOOLS[tool]
            idx={'circle':2,'grid':6,'polar':3}[tool]
            major=a[idx]
            thread_pitch,drill=a[-2:]
            a=a[:-2]
            # A printed drill belongs to the original spec. Editing M must not
            # silently carry the old drill or an explicit old pitch to a new size.
            def previous(index):
                return expression(args[index],original,set())
            if major!=previous(idx) and thread_pitch==previous(-2):
                if thread_pitch:notes.append('公称直径已修改，原螺距已停用，当前按粗牙查表。')
                thread_pitch=0
            if drill and args[-1] not in printed:
                drill=0
                notes.append('底孔缺少原图标注参数，内圈按基本小径绘制。')
            if (major!=previous(idx) or thread_pitch!=previous(-2)) and drill and drill==previous(-1):
                drill=0
                notes.append('螺纹规格已修改，已停用原底孔标注，内圈按新规格基本小径绘制。')
            thread=metric_thread(major,thread_pitch,drill)
        if tool in ('circle','pitch'):ring(x,y,a[2],tool=='pitch',thread)
        elif tool=='polar':
            pitch,d,n,start=a[2:]
            require(n.is_integer() and 2<=n<=120 and pitch*math.sin(math.pi/n)>d,'环形孔数量或孔距错误。')
            ring(x,y,pitch,True)
            for i in range(int(n)):
                angle=math.radians(start+360*i/n)
                ring(x+pitch/2*math.cos(angle),y+pitch/2*math.sin(angle),d,thread=thread)
        elif tool=='grid':
            nx,ny,dx,dy,d=a[2:]
            require(nx.is_integer() and ny.is_integer() and min(nx,ny)>=1 and nx*ny<=150 and (nx==1 or dx>d) and (ny==1 or dy>d),'阵列数量或孔距错误。')
            for i in range(int(nx)):
                for j in range(int(ny)):ring(x+i*dx,y+j*dy,d,thread=thread)
            if nx>1:linear('X',[x,y],[x+dx,y],y-6*size,4)
            if ny>1:linear('Y',[x,y],[x,y+dy],x-6*size,5)
        elif tool=='box':
            w,h,rt,rb,n,j=a[2:]
            add_shape(box_vertices(x,y,w,h,rt,rb,n,j),method='box')
            span(x,y,w,h)
            if n:
                l=x+(w-n)/2
                linear('X',[l,y+h],[l+n,y+h],y+h+4*size)
                linear('Y',[l+n,y+h-j],[l+n,y+h],x+w+5*size)
        elif tool=='slot':
            w,h=a[2:]
            require(min(w,h)>0 and abs(w-h)>.0001,'长圆孔宽高无效。')
            r=min(w,h)/2;u=max(w,h)/2-r
            v=[[r,-u,0],[r,u,1],[-r,u,0],[-r,-u,1]]
            if w>h:
                # Solve in the vertical frame, then rotate the complete slot.
                v,num=solve_loop(v,True);count+=num;contacts+=4
                add_shape([[x-b,y+c,t] for c,b,t in v])
            else:add_shape([[x+c,y+b,t] for c,b,t in v],method='slot')
            span(x-w/2,y-h/2,w,h)
        elif tool=='line':add_shape([[x,y,0],[ox+a[2],oy+a[3],0]],False)
        elif tool=='arc':
            r,start,angle=a[2:]
            require(r>0 and angle!=0)
            add_shape([[x+r*math.cos(b),y+r*math.sin(b),t] for b,t in
                       [(math.radians(start),sweep(angle)),(math.radians(start+angle),0)]],False,'arc')
        elif tool in ('loop','chain'):
            v=[[ox+a[i],oy+a[i+1],sweep(a[i+2])] for i in range(0,len(a),3)]
            if tool=='chain':v[-1][2]=0
            rect=op.get('rectangle') if dsl else None
            kind='box' if rect else ('arc' if dsl and (op.get('cut') or op.get('path') or op.get('arcSlot')) else None)
            add_shape(v,tool=='loop',kind)
            if rect:
                rx,ry,rw,rh=rect
                require(min(rw,rh)>0,'矩形尺寸无效。')
                span(ox+rx,oy+ry,rw,rh)
        else:linear(tool[-1],[x,y],[ox+a[2],oy+a[3]],a[4]+(oy if tool=='dimX' else ox))
        if dsl and op.get("chamfers"):
            rect=op["rectangle"] if tool=="loop" else a[:4]
            cuts=op.get('chamfers',[])
            groups={}
            for a1,b1,vertex in cuts:
                w1,h1=abs(a1[0]-b1[0]),abs(a1[1]-b1[1])
                groups.setdefault((label(w1),label(h1)),[]).append((a1,b1,vertex))
            for (w1,h1),group in groups.items():
                a1,b1,vertex=group[0]
                pos=[ox+vertex[0],oy+vertex[1]]
                for axis in ('X',) if w1==h1 else ('X','Y'):
                    j=int(axis=='Y')
                    t=a1 if abs(a1[j]-vertex[j])>1e-6 else b1
                    z=pos[1-j]+(-7 if vertex[1-j]==rect[1-j] else 7)*size
                    before=len(dims)
                    linear(axis,pos,[ox+t[0],oy+t[1]],z)
                    if len(dims)>before and w1==h1:
                        dims[-1].insert(-1,{'prefix':(str(len(group))+'-' if len(group)>1 else '')+'C'})
    frames=[]
    for group in thread_groups.values():
        first=group[0]
        i=first['id']
        _,x,y,d,_=circles[i]
        text=(str(len(group))+'-' if len(group)>1 else '')+first['designation']+first.get('suffix','')
        def leader(deg):
            a=math.radians(deg)
            distance=first['major']/2+size*(5+len(text)*.35)
            return [x+distance*math.cos(a),y+distance*math.sin(a)]
        # The 90° gap is at upper right. Both arrows terminate on visible edges.
        dims.append(['AUTO_M',i,leader(30),first['major'],text])
        if first['drill']:
            suffix=' DEPTH '+label(first['drill_depth']) if first.get('drill_depth') else ''
            dims.append(['AUTO_D',i,leader(105),*([{'suffix':suffix}] if suffix else []),label(d)])
    holes=[p[1:4] for p in circles if not p[4]]
    require(shapes or holes,'没有可用的零件几何。')
    require(all(values[k]==v for k,_,v,_ in fields if k not in used),'参考尺寸不能单独修改。')
    require(len(dims)<=250,'标注数量过多。')
    # Transfer a signed bore tolerance only with a unique nominal and
    # position match. Never apply the original tolerance to an edited size.
    tolerances=model.get('tolerances',[])
    require(isinstance(tolerances,list) and len(tolerances)<=300)
    for spec in dims:
        if spec[0]!='AUTO_D' or len(spec)>4 or '±' in spec[-1]:continue
        _,x,y,d,layer=circles[spec[1]]
        if layer:continue
        matches=[tol for u,v,nom,tol in tolerances if abs(number(nom)-d)<1e-6
                 and dist((number(u)*scale,number(v)*scale),(x,y))<max(.15,.004*d)]
        if len(matches)==1 and isinstance(matches[0],list) and len(matches[0])==2:
            tol=matches[0]
            if all(isinstance(t,str) and re.fullmatch(r'[+-]0[.]\d{1,5}',t) for t in tol) and float(tol[0])>float(tol[1]):
                spec.insert(3,tol)
    if dsl:
        for key in refs:
            if key in model['drafts']:
                drafts[key]=model['drafts'][key]
    if drafts:notes.append('草稿细节为矢量实测，未按标注逐段约束。')
    unused=[p[1] for p in fields if p[0] not in used]
    if unused:notes.append('未驱动几何的参考参数：'+'、'.join(unused))
    fields=[p for p in fields if p[0] in used]
    review=model.get('review')
    if review is not None:
        require(isinstance(review,dict) and isinstance(review.get('findings'),list) and
                all(isinstance(x,str) for x in review['findings']),'复核记录格式错误。')
    result=dict(kind='design',plan=plan,frame=model['frame'],height=model['height'],drafts=drafts,tolerances=tolerances,
                name=plan['title'],params=fields,desc=' '.join(dict.fromkeys(notes)),review=review)
    if dsl:
        result['references']=model.get('references',{})
    return dict(model=result,values=values,loops=[v for _,closed,v in shapes if closed],
                holes=holes,dims=dims,count=count,dof=0,arcs=sum(bool(p[2]) for _,_,v in shapes for p in v),
                contacts=contacts,residual=0,output=dict(shapes=shapes,circles=circles,threads=threads,dims=dims,height=height,size=size))
