"""Feature constraints in model millimetres, Y down. Unbound strokes stay in place."""
from copy import deepcopy
from math import pi, sin, cos, atan, atan2, tan, copysign
import re
import slvs as sl

def solve_graph(req, api):
    require,number,center,dist,System,resultpt,fillets,blends,within,perimeter=api
    model=req.get('graph') or req['model']
    data=deepcopy(model['data']);rows=deepcopy(model['rows'])
    require(model.get('kind')=='graph' and isinstance(data,dict) and isinstance(rows,list))
    require(isinstance(data['dims'],list) and len(data['dims'])<=250 and all(z[0] in ('X','Y','D') for z in data['dims']))
    require(number(data['height'])>0 and number(data['size'])>0)
    shapes=data['shapes'];circles=data['circles']
    require(0<len(rows)<=180 and len(circles)<=500 and sum(len(z[2]) for z in shapes)<18000,'请框选单个视图，当前图元或标注过多。')
    for _,closed,v in shapes:
        require(len(v)>1 and type(closed)==bool)
        for p in v:require(len(p)==3);list(map(number,p))
    for i,x,y,d,l in circles:
        require(type(i)==int and 0<=i<200000 and number(d)>0)
        number(x);number(y)
    ids={c[0] for c in circles}
    require(len(ids)==len(circles))
    for dim in data['dims']:
        require(len(dim)==4 and all(type(i)==int and i in ids for i in dim[1:3]))
        number(dim[3])
    def xy(p):
        require(isinstance(p,list) and len(p)==2)
        number(p[0]);number(p[1])
    original=deepcopy(shapes)
    def locations():
        pts={'C'+str(i+1):[x,y] for i,x,y,d,l in circles}
        radii={'C'+str(i+1):d/2 for i,x,y,d,l in circles}
        for i,(_,closed,v) in enumerate(shapes):
            for k,p in enumerate(v):
                tag=f'{i+1}_{k+1}';pts['V'+tag]=p[:2]
                if not p[2] or (not closed and k==len(v)-1):continue
                c=center(p,v[(k+1)%len(v)],p[2]);r=dist(p,c)
                radii['A'+tag]=r;pts['A'+tag]=list(c)
                for name,dx,dy in [('T',0,-1),('B',0,1),('L',-1,0),('R',1,0)]:
                    pts[name+tag]=[c[0]+dx*r,c[1]+dy*r]
            if closed and len(v)==4:
                caps=[pts[f'A{i+1}_{k+1}'] for k,p in enumerate(v) if abs(abs(p[2])-1)<.005]
                if len(caps)==2:pts[f'M{i+1}']=[(a+b)/2 for a,b in zip(*caps)]
            for k,p in enumerate(v):
                if not p[2] and (closed or k<len(v)-1):
                    q=v[(k+1)%len(v)];pts[f'E{i+1}_{k+1}']=[(a+b)/2 for a,b in zip(p[:2],q)]
        return pts,radii
    pts,radii=locations()
    def actual(row):
        ans=[]
        for j,ref in enumerate(row['refs']):
            if ref[0]=='E':
                i,k=map(int,ref[1:].split('_'));v=shapes[i-1][2];t=number(row['feet'][j])
                require(0<=t<=1)
                ans.append([a+(b-a)*t for a,b in zip(v[k-1][:2],v[k%len(v)])])
            else:ans.append(pts[ref])
        return ans
    def measure(row):
        k=row['kind'];refs=row['refs']
        if not refs:return None
        if k in ('D','R'):return radii[refs[0]]*(2 if k=='D' else 1)
        a,b=actual(row)
        return dist(a,b) if k=='A' else abs(a[int(k=='Y')]-b[int(k=='Y')])
    values=req.get('values',{});seen=set();count=0;contacts=0
    for n,row in enumerate(rows):
        k=row['kind'];refs=row['refs'];key='M'+row['key']
        require(re.fullmatch('M[0-9]{1,6}(?:D[0-9]+)?',key) and key not in seen)
        seen.add(key)
        require(k in ('X','Y','A','D','R') and row['spec'][0]=='AUTO_'+k)
        spec=row['spec']
        require(isinstance(spec,list) and len(spec) in ((4,5) if k=='D' else (5,)))
        require(isinstance(spec[-1],str) and re.fullmatch(r'\d+(?:[.,]\d+)?(?:±\d+(?:[.,]\d+)?)?',spec[-1]))
        require(isinstance(row['source'],str) and len(row['source'])<80)
        if k=='D':
            require(type(spec[1])==int and spec[1] in ids)
            xy(spec[2])
            if len(spec)==5:
                require(isinstance(spec[3],list) and len(spec[3])==2 and all(isinstance(x,str) and re.fullmatch(r'[+-]0[.]\d{1,5}',x) for x in spec[3]))
        elif k=='R':
            require(all(type(t)==int and t>=0 for t in spec[1:3]) and f'A{spec[1]+1}_{spec[2]+1}' in radii)
            xy(spec[3])
        else:
            xy(spec[1]);xy(spec[2])
            if k=='A':xy(spec[3])
            else:number(spec[3])
        require(isinstance(row['label'],str) and len(row['label'])<60)
        require(len(refs) in (0,1 if k in ('R','D') else 2) and all(i in pts for i in refs),'引用的图元不存在，请重新绑定。')
        if refs and k in ('R','D'):require(refs[0].startswith('A' if k=='R' else 'C'))
        target=number(row['target']);z=number(values.get(key,target))
        require(0<z<1e5 and target>0 and abs(float(row['label'].lstrip('ØRr').replace(',','.').split('±')[0])-target)<1e-6)
        row.update(param=key,value=z,before=measure(row),status='reference',reason='没有可靠引用，仅保留原标注')
        if refs:
            require(abs(row['before']-target)<max(.8,.03*target),key+' 引用与原始尺寸偏差过大，请检查图元及倍率。')
            row.update(reason='固定几何，仅核验')
    # Normalize repeated drill centres within PDF quantization, separately
    # from the less precise per-dimension association tolerance.
    for k,c in enumerate(circles):
        for q in circles[:k]:
            if dist(c[1:],q[1:])<.012:
                c[1:3]=q[1:3];break
    def driver(row,why='尺寸约束'):
        row.update(status='drive',reason=why)
    def verify(row,why):
        row.update(status='check',reason=why)
    # Solve measured diameter groups, including concentric holes with distinct sizes.
    dmap={};rmap={}
    for row in rows:
        if not row['refs']:continue
        tag=row['refs'][0]
        if row['kind']=='D':
            require(tag not in dmap or abs(dmap[tag]['value']-row['value'])<1e-6,'同一孔有冲突的直径。')
            dmap[tag]=row
        if row['kind']=='R':
            require(tag not in rmap or abs(rmap[tag]['value']-row['value'])<1e-6,'同一圆弧有冲突的半径。')
            rmap[tag]=row
    # Array topology is proposed with existing circle IDs only. Validate the
    # complete lattice on every solve, including JSON project reloads.
    patterns=model.get('patterns',[])
    require(isinstance(patterns,list) and len(patterns)<=166)
    groups=[];occupied=set();byid={c[0]:c for c in circles}
    for pattern in patterns:
        require(isinstance(pattern,dict) and pattern.get('kind') in ('linear','grid'))
        nx,ny,order=(pattern.get(k) for k in ('nx','ny','ids'))
        require(type(nx)==type(ny)==int and nx>0 and ny>0 and isinstance(order,list) and 3<=len(order)==nx*ny<=500)
        require(all(type(i)==int and i in byid for i in order) and len(set(order))==len(order) and not occupied.intersection(order),'阵列引用重复或缺失。')
        occupied.update(order)
        members=[byid[i] for i in order];tags=['C'+str(i+1) for i in order]
        diam=members[0][3]
        require(all(abs(c[3]-diam)<=min(.055,diam*.005) for c in members),'阵列孔径不一致。')
        for j,n in enumerate((nx,ny)):
            start=members[0][j+1];step=(members[-1][j+1]-start)/(n-1) if n>1 else 0
            require(n==1 or step>diam,'阵列间距无效。')
            for k,c in enumerate(members):
                pos=start+step*(k//nx if j else k%nx)
                require(abs(c[j+1]-pos)<min(.12,diam*.04),'阵列几何偏差过大。')
        groups.append((nx,ny,tags))
    # Quantized witnesses at different rows may differ by a few microns.
    # Normalize each common coordinate and carry concentric counterbores.
    for nx,ny,tags in groups:
        members=[byid[int(t[1:])-1] for t in tags]
        org=[p[1:3] for p in members]
        for k,c in enumerate(members):
            q=[org[k%nx][0],org[(k//nx)*nx][1]]
            for other in circles:
                if other[1:3]==org[k]:other[1:3]=q
    if groups:pts,radii=locations()
    if dmap:
        sys=System();rr=[]
        for i,x,y,d,l in circles:
            key='C'+str(i+1);ref=dmap.get(key)
            if not ref:continue
            p=sys.pt([x,y],True);r=sl.add_distance(2,d/2,sys.w)
            sys.radius(sl.add_circle(2,sys.n,p,r,sys.w),ref['value']/2)
            rr.append((ref,r));driver(ref,'直径')
        count+=sys.solve()
        for row,r in rr:
            for c in circles:
                if 'C'+str(c[0]+1)==row['refs'][0]:c[3]=2*sl.get_param_value(r['param'][0])
    for nx,ny,tags in groups:
        dd=[dmap[t]['value'] for t in tags if t in dmap]
        if dd:
            require(max(dd)-min(dd)<1e-6,'同一阵列存在不同直径标注。')
            for t in tags:byid[int(t[1:])-1][3]=dd[0]
    # Recover circular end caps and axis-aligned quarter rounds before translation.
    # A common displacement for both ends preserves the angle and tangents.
    def axis(p,q):
        dx,dy=abs(p[0]-q[0]),abs(p[1]-q[1])
        return int(dx>dy) if min(dx,dy)<min(.03,.005*max(dx,dy)) else None
    rigid=set();arc_contacts=[]
    for i,(_,closed,v) in enumerate(shapes):
        n=len(v);prefix=str(i+1)+'_';key=lambda k:'A'+prefix+str(k+1)
        arcs=[k for k,p in enumerate(v) if p[2] and (closed or k<n-1)]
        if not arcs:continue
        if not closed or n<3 or n>500:rigid.add(i);continue
        caps=[k for k in arcs if abs(abs(v[k][2])-1)<.005]
        # Annular slot. Keep its pitch radius and sweep, change both caps together.
        if n==4 and len(caps)==2 and len(arcs)==4 and caps[1]-caps[0]==2:
            a,b=[pts[key((k+1)%4)] for k in caps]
            selected=[rmap[key(k)] for k in caps if key(k) in rmap]
            if dist(a,b)<.02 and selected:
                c=[(x+y)/2 for x,y in zip(a,b)];r=selected[0]['value']
                require(all(abs(q['value']-r)<1e-6 for q in selected),'弧形槽两端半径冲突。')
                pitch=sum(radii[key((k+1)%4)] for k in caps)/2
                require(r<pitch)
                for k in caps:
                    u=pts[key(k)];ang=atan2(u[1]-c[1],u[0]-c[0])
                    sign=1 if dist(v[k],c)>pitch else -1
                    for j,rad in [(k,pitch+sign*r),((k+1)%4,pitch-sign*r)]:
                        v[j][:2]=[c[0]+rad*cos(ang),c[1]+rad*sin(ang)]
                    v[k][2]=copysign(1,v[k][2])
                for k in set(arcs)-set(caps):
                    p,q=v[k],v[(k+1)%4]
                    a1=atan2(p[1]-c[1],p[0]-c[0]);a2=atan2(q[1]-c[1],q[0]-c[0])
                    v[k][2]=copysign(tan(((a2-a1)*copysign(1,p[2])%(2*pi))/4),p[2])
                driver(selected[0],'弧形槽等半径端部');contacts+=4
            rigid.add(i);continue
        regular=True
        for k in arcs:
            a,b,p,q=v[k-1],v[(k+2)%n],v[k],v[(k+1)%n]
            if a[2] or q[2] or None in (axis(a,p),axis(q,b)) or min(abs(abs(4*atan(p[2]))-t) for t in (pi/2,pi))>.07:
                regular=False;break
        if regular:
            for k in arcs:
                p,q=v[k],v[(k+1)%n];a,b=v[k-1],v[(k+2)%n]
                j=axis(a,p);m=1-j
                row=rmap.get(key(k))
                if k in caps:
                    width=[r for r in rows if r['kind']=='XY'[j] and set(r['refs'])=={'V'+prefix+str(k+1),'V'+prefix+str((k+1)%n+1)}]
                    if not width and len(caps)==2:
                        width=[r for r in rows if r['kind']=='XY'[j] and len(r['refs'])==2 and all(f.startswith('V'+prefix) for f in r['refs']) and abs(r['before']-dist(p,q))<.05]
                    rad=row['value'] if row else width[0]['value']/2 if width else dist(p,q)/2
                    if width:driver(width[0],'长圆孔宽度')
                    mid=(p[j]+q[j])/2;delta=copysign(rad,p[j]-q[j]);p[j],q[j]=mid+delta,mid-delta
                    p[m]=q[m]=(p[m]+q[m])/2;p[2]=copysign(1,p[2])
                else:
                    require(axis(q,b)==m)
                    rad=row['value'] if row else (abs(p[0]-q[0])+abs(p[1]-q[1]))/2
                    p[m]=q[m]+copysign(rad,a[m]-q[m]);q[j]=p[j]+copysign(rad,b[j]-p[j])
                    p[2]=copysign(2**.5-1,p[2])
                if row:driver(row,'相切圆弧')
                arc_contacts.append((i,k));contacts+=2
            continue
        rigid.add(i)
        choices=fillets(v)
        forced={}
        # An arc with fillets at both ends can change radius while its
        # contacts are re-solved against the same supporting centre.
        for k in arcs:
            if key(k) in rmap and (k-1)%n in choices and (k+1)%n in choices:
                row=rmap[key(k)];forced[k]=row['value'];driver(row,'两端重求切点的母圆')
        for k in caps:
            left,right=(k-1)%n,(k+1)%n
            if left not in arcs or right not in arcs or (k-2)%n not in choices or (k+2)%n not in choices:continue
            o,b=pts[key(left)],pts[key(right)]
            if dist(o,b)>.015:continue
            for row in rows:
                if row['kind'] not in ('X','Y') or len(row['refs'])!=2:continue
                j=int(row['kind']=='Y')
                for tip,datum in (row['refs'],row['refs'][::-1]):
                    if tip[0] not in 'TBLR' or tip[1:]!=key(k)[1:] or dist(pts[datum],o)>.015:continue
                    c=pts[datum];mid=pts[key(k)];m=1-j
                    if abs(mid[j]-c[j])>.015:continue
                    pitch=abs(mid[m]-c[m]);radius=row['value']
                    require(radius<pitch/2,'槽口过大。')
                    for adj,idx in [(left,k),(right,(k+1)%n)]:
                        rad=pitch+copysign(radius,radii[key(adj)]-pitch)
                        forced[adj]=rad
                        v[idx][j]=c[j];v[idx][m]=c[m]+copysign(rad,mid[m]-c[m])
                    v[k][2]=copysign(1,v[k][2])
                    driver(row,'同心圆弧槽口')
        if forced or any(key(k) in rmap for k in choices):
            vals={'F'+str(k):rmap[key(k)]['value'] if key(k) in rmap else radii[key(k)] for k in choices}
            shapes[i][2],ncon=blends(v,vals,forced,choices,{k:pts[key(k)] for k in arcs});count+=ncon;contacts+=2*len(choices)
            for k in choices:
                if key(k) in rmap:driver(rmap[key(k)],'相切圆角')
    pts,radii=locations()
    # A component groups coordinates whose *displacement* must be identical.
    # Separate components for X and Y enable chains, common datums and hole grids.
    moves={};anchors=[];inferred=0;free={}
    for axis_index in (0,1):
        j=axis_index;parent={}
        def root(a):
            b=parent.setdefault(a,a)
            while parent[b]!=b:b=parent[b]
            while parent[a]!=a:
                old=a;a=parent[a];parent[old]=b
            return b
        def link(a,b):
            a,b=root(a),root(b)
            if a!=b:parent[b]=a
        # Work with actual coordinates on common horizontal / vertical lines.
        junctions={}
        for i,(_,closed,v) in enumerate(shapes):
            def vid(k):return f'V{i+1}_{k%len(v)+1}'
            supports={}
            for k,p in enumerate(v):
                u=vid(k);v2=vid(k+1);q=v[(k+1)%len(v)]
                pk=tuple(round(a,5) for a in original[i][2][k][:2])
                if pk in junctions:link(u,junctions[pk])
                else:junctions[pk]=u
                if not closed and k==len(v)-1:break
                if i in rigid or p[2]:link(u,v2)
                elif axis(p,q)==j:
                    link(u,v2)
                    link(u,'E'+u[1:])
                    if closed:
                        tag=round(p[j],5)
                        if tag in supports:link(u,supports[tag])
                        else:supports[tag]=u
                elif axis(p,q)==None and not closed:link(u,v2)
                if p[2]:
                    for f in 'ATBLR':link(u,f+u[1:])
            if not closed and len(v)==2 and not v[0][2] and axis(*v)==1-j:
                # Continue open detail up to the supporting edges of the host.
                for k,p in enumerate(v):
                    for li,(_,isclosed,loop) in enumerate(shapes):
                        if not isclosed:continue
                        for ki,a in enumerate(loop):
                            b=loop[(ki+1)%len(loop)]
                            if not a[2] and axis(a,b)==j and abs(p[j]-a[j])<.002 and min(a[1-j],b[1-j])<=p[1-j]<=max(a[1-j],b[1-j]):
                                link(vid(k),f'V{li+1}_{ki+1}')
            if f'M{i+1}' in pts:
                caps=[k for k,p in enumerate(v) if abs(abs(p[2])-1)<.005]
                if len(caps)==2:link(f'M{i+1}',vid(caps[0]))
        for i,x,y,d,l in circles:
            u='C'+str(i+1)
            for h,a,b,z,g in circles:
                if h>=i:continue
                if dist([a,b],[x,y])<.012 or (abs(z-d)<.02 and abs((x-a,y-b)[j])<.003):
                    link(u,'C'+str(h+1))
            for k,p in pts.items():
                if k.startswith('A') and dist(p,[x,y])<.025:link(u,k)
        # Snap same-row/column offsets to a common origin. Propagate a
        # documented pitch, never a fresh dimension inferred from an image.
        repeats=[]
        for nx,ny,tags in groups:
            n=(nx,ny)[j]
            lines=[tags[k*nx:(k+1)*nx] for k in range(ny)] if j==0 else [tags[k::nx] for k in range(nx)]
            for col in zip(*lines):
                for tag in col[1:]:
                    link(col[0],tag)
            indices={t:k for line in lines for k,t in enumerate(line)}
            drivers=[]
            for row in rows:
                if row['kind']!='XY'[j] or len(row['refs'])!=2:continue
                a,b=row['refs']
                if a not in indices or b not in indices:continue
                gap=abs(indices[a]-indices[b])
                if gap:drivers.append((row,gap))
            if not drivers:continue
            source,gap=min(drivers,key=lambda p:p[1])
            pitch=source['value']/gap
            require(all(abs(row['value']/g-pitch)<1e-6 for row,g in drivers),'同组阵列间距标注冲突。')
            for a,b in zip(lines[0],lines[0][1:]):repeats.append((a,b,pitch,source))
        # Independent signed distances form a spanning forest. Check every
        # redundant equation, including loops, before submitting to libslvs.
        graph={};fixed=set()
        for i in rigid:
            if shapes[i][1]:fixed.add(root(f'V{i+1}_1'))
        for row in rows:
            if row['kind']!='XY'[j] or not row['refs']:continue
            a,b=row['refs'];u,v=root(a),root(b);span=pts[b][j]-pts[a][j]
            delta=copysign(row['value'],span)-span
            if u==v:
                if abs(delta)<1e-6:
                    if row['status']!='drive':verify(row,'共享几何已满足')
                elif row['param'] in values and abs(row['value']-row['target'])>1e-7:raise ValueError(row['param']+' 与固定几何冲突。')
                else:row['reason']='固定支撑或圆弧极点，未移动'
                continue
            if a.startswith('M') or b.startswith('M'):
                # The cap centres are translated by the length constraint.
                # Offset in the long direction is handled after solving.
                continue
            graph.setdefault(u,[]).append((v,delta,row));graph.setdefault(v,[]).append((u,-delta,row))
        for a,b,pitch,source in repeats:
            u,v=root(a),root(b)
            require(u!=v,'阵列间距与共线关系矛盾。')
            delta=pitch-(pts[b][j]-pts[a][j])
            graph.setdefault(u,[]).append((v,delta,source));graph.setdefault(v,[]).append((u,-delta,source))
        shifts={};tree=[];roots=[]
        def priority(x):
            r=max([radii.get(k,0) for k in radii if k.startswith('C') and root(k)==x] or [0])
            return (x in fixed,len(graph[x]),r,x.startswith('V'),-pts[x][j])
        for start in sorted(graph,key=priority,reverse=True):
            if start in shifts:continue
            shifts[start]=0.;queue=[start];roots.append(start)
            for u in queue:
                for v,z,row in graph[u]:
                    if v in shifts:
                        if abs(shifts[v]-shifts[u]-z)>1e-6:
                            raise ValueError(row['param']+' 与同组尺寸闭环冲突，差 '+str(round(abs(shifts[v]-shifts[u]-z),5))+' mm。请改选引用或仅作参考。')
                        if row['status']!='drive':verify(row,'冗余尺寸一致')
                        continue
                    shifts[v]=shifts[u]+z
                    require(v not in fixed or abs(shifts[v])<1e-6,row['param']+' 会移动固定轮廓，请检查关联。')
                    queue.append(v);tree.append((u,v,z));driver(row)
        if tree:
            # Solve a scalar support coordinate per component on an auxiliary
            # axis. Rebase each coordinate near its original position.
            require(len(shifts)<360,'约束过多，请框选。')
            sys=System();nodes={};bases={}
            for k in shifts:
                base=pts[k][j];bases[k]=base;nodes[k]=sys.pt([base,0],k in roots)
                if k not in roots:sys.axis(nodes[k],1,0)
            for u,v,z in tree:
                length=abs(bases[v]-bases[u]+z)
                if length<1e-8:sys.align(nodes[u],0,nodes[v])
                else:sl.distance(2,nodes[u],nodes[v],length,sys.w);sys.count+=1
            count+=sys.solve()
            for k in shifts:
                value=resultpt(nodes[k])[0]-bases[k]
                require(abs(value-shifts[k])<1e-6,'约束方向反转，请检查基准或缩小改变量。')
                shifts[k]=value
            anchors.extend('XY'[j]+' · '+t for t in roots)
        free[j]={t:root(t) for t in pts if root(t) not in graph and root(t) not in fixed}
        moves[j]={t:shifts.get(root(t),0) for t in pts};inferred+=len(parent)-len(set(root(t) for t in list(parent)))
    # Aligned measurements can use one remaining translation on a
    # non-rigid feature. Never displace an already constrained support.
    for row in rows:
        if row['kind']!='A' or len(row['refs'])!=2:continue
        a,b=row['refs'];choices=[]
        for j in (0,1):
            for f,g in [(a,b),(b,a)]:
                if f in free[j] and free[j][f]!=free[j].get(g) and f.startswith(('C','V')):
                    choices.append((abs(pts[f][j]-pts[g][j]),j,f,g))
        if not choices:continue
        _,j,f,g=max(choices)
        loc=lambda f:[pts[f][k]+moves[k][f] for k in (0,1)]
        p,q=loc(f),loc(g)
        sys=System();a=sys.pt(p);b=sys.pt(q,True);sys.axis(a,1-j,p[1-j])
        sl.distance(2,a,b,row['value'],sys.w);sys.count+=1;count+=sys.solve()
        delta=resultpt(a)[j]-p[j]
        require((p[j]-q[j])*(p[j]+delta-q[j])>0,'斜向尺寸导致图元翻转。')
        for k,t in list(free[j].items()):
            if t==free[j].get(f):moves[j][k]+=delta
        used={free[j].get(f),free[j].get(g)}
        free[j]={k:v for k,v in free[j].items() if v not in used}
        driver(row,'对齐距离')
    for i,(_,closed,v) in enumerate(shapes):
        for k,p in enumerate(v):
            for j in (0,1):p[j]+=moves[j][f'V{i+1}_{k+1}']
    for c in circles:
        for j in (0,1):c[j+1]+=moves[j]['C'+str(c[0]+1)]
    pts,radii=locations()
    for row in rows:
        if row['kind'] not in ('X','Y') or not row['refs']:continue
        for a,b in (row['refs'],row['refs'][::-1]):
            if not a.startswith('M') or b.startswith('M'):continue
            j=int(row['kind']=='Y');v=shapes[int(a[1:])-1][2]
            shift=pts[b][j]+copysign(row['value'],pts[a][j]-pts[b][j])-pts[a][j]
            for p in v:p[j]+=shift
            driver(row,'长圆孔中心定位')
    pts,radii=locations()
    for nx,ny,tags in groups:
        for j,n in enumerate((nx,ny)):
            indices={tag:(k//nx if j else k%nx) for k,tag in enumerate(tags)}
            for row in rows:
                if row['kind']!='XY'[j] or len(row['refs'])!=2:continue
                a,b=row['refs']
                if a not in indices or b not in indices or indices[a]==indices[b]:continue
                step=row['value']/abs(indices[b]-indices[a])
                for t,k in indices.items():
                    require(abs(pts[t][j]-pts[tags[0]][j]-k*step)<.062,'阵列复测未通过。')
    for i,(_,closed,v) in enumerate(shapes):
        old=original[i][2]
        for k,p in enumerate(v if closed else v[:-1]):
            q=v[(k+1)%len(v)];a,b=old[k],old[(k+1)%len(v)]
            require(dist(p,q)>1e-6 and sum((p[j]-q[j])*(a[j]-b[j]) for j in (0,1))>0,'轮廓翻转或出现退化边。')
    for i,k in arc_contacts:
        v=shapes[i][2];c=pts[f'A{i+1}_{k+1}']
        for a,b in ((v[k],v[k-1]),(v[(k+1)%len(v)],v[(k+2)%len(v)])):
            require(abs(sum((a[j]-c[j])*(a[j]-b[j]) for j in (0,1)))/dist(a,b)<.002,'圆角相切检查失败。')
    for k,c in enumerate(circles):
        for qi,q in enumerate(circles[:k]):
            src=model['data']['circles']
            if dist(src[k][1:],src[qi][1:])<.015:continue
            if dist(src[k][1:],src[qi][1:])>=(src[k][3]+src[qi][3])/2:
                require(dist(c[1:],q[1:])>=(c[3]+q[3])/2-1e-6,'修改使孔发生干涉。')
    for i,(_,closed,v) in enumerate(shapes):
        if not closed or len(v)>500 or not circles:continue
        oldpoly=list(perimeter(original[i][2]));poly=list(perimeter(v))
        for a,b in zip(model['data']['circles'],circles):
            if within(oldpoly,a[1:],a[3]/2):
                require(within(poly,b[1:],b[3]/2),'孔超出原有闭合边界，请检查尺寸或绑定。')
    # Keep cuts inside their parent, including concave contours. Test
    # analytic points for the solver and sampled curves for containment.
    cuts=[i for i,(_,c,v) in enumerate(shapes) if c and 3<=len(v)<=150]
    if len(cuts)<=30:
        before={i:list(perimeter(original[i][2])) for i in cuts}
        after={i:list(perimeter(shapes[i][2])) for i in cuts}
        for i in cuts:
            for k in cuts:
                if i!=k and all(within(before[i],p) for p in before[k]):
                    require(all(within(after[i],p) for p in after[k]),'内部孔槽越过外轮廓，已阻止更新。')
    params=[];residual=0;report=[]
    for row in rows:
        refs=row['refs'];k=row['kind'];val=row['value'];out=measure(row);spec=row['spec'];label=row['label']
        if not refs and k=='D' and len(spec)==5:
            spec.pop(3)
        if refs:
            if k in 'XYA':spec[1:3]=actual(row)
            elif k=='D':
                spec[1]=int(refs[0][1:])-1
                if abs(out-row['target'])>1e-6 and len(spec)==5:spec.pop(3)
            else:spec[1:3]=[int(t)-1 for t in refs[0][1:].split('_')]
            err=abs(out-val)
            if row['status']!='reference':
                require(err<1e-5,row['param']+' 复测不一致，已停止导出。');residual=max(residual,err)
            elif err<1e-6:verify(row,'几何复测一致')
            if row['status']=='drive':
                params.append([row['param'],row['param']+' · '+k+' '+' / '.join(refs),row['target'],'标注 '+label+' · '+row['source']])
            if abs(val-row['target'])>1e-8:
                require(err<1e-5,'非驱动尺寸不可修改。')
                spec[-1]=f'{val:.8f}'.rstrip('0').rstrip('.')+('±'+label.split('±')[1] if '±' in label else '')
        data['dims'].append(spec)
        report.append({**row,'after':out,'delta':None if out is None else out-val})
    require(len(data['dims'])<=250,'标注总数超过 250 项，请缩小范围。')
    require(params,'未找到可驱动的可靠约束，请复核图元对应关系。')
    require(set(values)<=set(z[0] for z in params),'参数与引用不一致，请重新求解。')
    model.update(name='全图尺寸关联',desc='固定未标注自由度，按引用求解。未绑定和固定几何的标注请复核。',params=params)
    return dict(model=model,values={k:values.get(k,v) for k,_,v,_ in params},output=data,
                loops=[v for _,closed,v in shapes if closed],holes=[q[1:4] for q in circles],dims=data['dims'],
                arcs=sum(bool(p[2]) for _,_,v in shapes for p in v),contacts=contacts,count=count,dof=0,residual=residual,
                report=report,anchors=anchors,inferred=inferred)
