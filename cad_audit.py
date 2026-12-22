"""Bounded, non-destructive checks on newly generated CAD programs."""
import ast
import math
import re
from collections import Counter, defaultdict

from designsolve import solve_design

TRIAL_ERRORS = (ValueError, ArithmeticError, TypeError, KeyError, IndexError)

# The primary solve has already validated the syntax, AST size and call vocabulary.
def rewrite(source):
    """Fold only exact, top-level patterns. Never infer machining from diameters."""
    tree = ast.parse(source)
    lines = source.replace('\r\n','\n').replace('\r','\n').split('\n')
    names = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
    names.update(n.name for n in tree.body if isinstance(n,ast.FunctionDef))
    edits = []
    plate = None
    previous = None
    for stmt in tree.body:
        pair = previous
        previous = None
        if not isinstance(stmt, (ast.Assign, ast.Expr)):
            plate = None
            continue
        value = stmt.value
        dest = stmt.targets[0] if isinstance(stmt, ast.Assign) else None
        if dest and (not isinstance(dest, ast.Name) or (plate and dest.id in plate)):
            plate = None
        if not isinstance(value, ast.Call) or not isinstance(value.func, ast.Name):
            continue
        name = value.func.id
        args = value.args
        if name in ('view','subtract','union','intersect'):
            plate = None
        if value.keywords or stmt.lineno != stmt.end_lineno:
            continue
        text = lines[stmt.lineno-1]
        if stmt.col_offset or len(text.rstrip().encode('utf8'))!=stmt.end_col_offset:
            continue
        if name == 'box' and isinstance(dest, ast.Name):
            wh = args if len(args)==2 else args[2:4] if all(
                isinstance(a, ast.Constant) and a.value==0 for a in args[:2]) else []
            if len(wh)==2 and all(isinstance(a,ast.Name) and a.id!=dest.id for a in wh):
                plate = (dest.id, wh[0].id, wh[1].id)
        if name=='grid' and len(args)==7 and not dest:
            # Share a point set, keeping bore type, order and the two independent diameters.
            key = [ast.dump(a) for a in args[:6]]
            if not pair or pair[0]!=key:
                previous = (key,stmt)
                continue
            if any(not isinstance(a,(ast.Name,ast.Constant,ast.BinOp,ast.UnaryOp)) for a in args):
                continue
            var = next((f'pts{i}' for i in range(1,81) if f'pts{i}' not in names), None)
            if not var:
                continue
            names.add(var)
            x,y,n,m,u,v,d = map(ast.unparse,args)
            first = pair[1]
            lines[first.lineno-1] = (f'{var}=grid(origin=({x},{y}),size=({n},{m}),pitch=({u},{v}))\n'
                                      f'hole({var},{ast.unparse(first.value.args[6])})')
            lines[stmt.lineno-1] = f'hole({var},{d})'
            edits.append(f'第 {first.lineno}、{stmt.lineno} 行共用孔阵列')
        if not plate or name not in ('circle','threadHole','slot','pitch') or len(args)<3:
            continue
        obj,w,h = plate
        if any(isinstance(a,ast.Call) and a is not value for a in ast.walk(value)):
            continue
        x,y = map(ast.unparse,args[:2])
        point = None
        if x==w+' / 2':
            if y==h+' / 2':
                point = obj+'.center'
            elif isinstance(args[1],ast.BinOp) and isinstance(args[1].op,ast.Sub) and ast.unparse(args[1].left)==h:
                point = obj+'.bm.up('+ast.unparse(args[1].right)+')'
            else:
                point = obj+'.tm.down('+y+')'
        elif y==h+' / 2':
            point = obj+'.ml.right('+x+')'
        if point:
            value.args[:2] = [ast.parse(point,mode='eval').body]
            lines[stmt.lineno-1] = ast.unparse(stmt)
            edits.append(f'第 {stmt.lineno} 行引用 {obj} 的定位锚点')
    return '\n'.join(lines), edits


def equivalent(a,b):
    """Accept a different ordering of annotations, never a different binding."""
    def canonical(value):
        if isinstance(value,list):
            return tuple(map(canonical,value))
        if isinstance(value,dict):
            return tuple(sorted((k,canonical(v)) for k,v in value.items()))
        return round(value,9) if isinstance(value,float) else value
    def signature(result):
        out = result['output']
        return (result['model']['params'],canonical(out['shapes']),canonical(out['circles']),
                out['threads'],Counter(map(canonical,out['dims'])))
    return signature(a)==signature(b)


def observations(rows, model):
    """Evidence for review only. Concentric rings might also be flanges or steps."""
    notes = []
    plan = model['plan']
    driven = {row[0] for row in model['params']}
    unused = [p['key'] for p in plan['params'] if p['source']=='printed' and p['key'] not in driven]
    if unused:
        notes.append('未驱动几何的印刷尺寸 '+', '.join(unused[:12])+'。核对是否仅作参考或遗漏了定位关系。')
    centers = Counter((view,round(x,5),round(y,5)) for view,kind,x,y,_,_ in rows
                      if kind=='circle')
    groups = Counter(view for (view,x,y),n in centers.items() if n==2)
    for view,count in groups.items():
        if count>=2:
            notes.append(f'视图 {view} 有 {count} 组独立同心双圆，请按引线核对沉孔类型和深度。')
    recovered = [c['value'] for c in plan['checks'] if c['kind']=='pitch']
    if recovered:
        notes.append('已由本机恢复分度圆 '+', '.join(dict.fromkeys(recovered))+'，请核对均布孔数和起角。')
    return notes[:5]


def changed_relation(before, after):
    """Look for lost coincidences and symmetry within a single projection."""
    if [(r[0],r[1]) for r in before] != [(r[0],r[1]) for r in after]:
        return '视图内特征数量或类型变化'
    groups = defaultdict(list)
    centers = {}
    anchors = defaultdict(list)
    for i,(view,kind,x,y,w,h) in enumerate(before):
        if kind.startswith('dim'):
            continue
        if kind!='pitch':
            anchors[view,round(x,5),round(y,5)].append(after[i][2:4])
        if kind not in ('box','slot'):
            key = (view,round(x,6),round(y,6))
            j = centers.setdefault(key,i)
            if math.dist(after[i][2:4],after[j][2:4])>1e-5:
                return f'视图 {view} 的同心圆分离'
        if kind!='pitch':
            groups[view,kind,round(w,6),round(h,6)].append(i)
    for i,(view,kind,x,y,w,h) in enumerate(before):
        if kind.startswith('dim'):
            axis = int(kind=='dimY')
            for k,(u,v) in ((2,(x,y)),(4,(w,h))):
                targets = anchors.get((view,round(u,5),round(v,5)))
                if targets and all(abs(p[axis]-after[i][k+axis])>1e-5 for p in targets):
                    return f'视图 {view} 的 {kind} 标注端点偏离原特征中心'
        if kind=='pitch':
            ring = [j for j,r in enumerate(before) if r[0]==view and r[1] in ('circle','thread')
                    and abs(math.dist((x,y),r[2:4])-w/2)<1e-5]
            if len(ring)>=3 and any(abs(math.dist(after[i][2:4],after[j][2:4])-after[i][4]/2)>1e-5 for j in ring):
                return f'视图 {view} 的孔心偏离原分度圆'
    for j,(view,kind,cx,cy,w,h) in enumerate(before):
        if kind!='box' or before[j][4:]==after[j][4:]:
            continue
        for (v,part,sw,sh),indices in groups.items():
            if v!=view or sw>=w or sh>=h:
                continue
            selected = [i for i in indices if abs(before[i][2]-cx)+sw/2<w/2+1e-6
                        and abs(before[i][3]-cy)+sh/2<h/2+1e-6]
            if not selected:
                continue
            for axis,label in ((2,'水平'),(3,'竖直')):
                def centered(rows):
                    coords = sorted(rows[i][axis]-rows[j][axis] for i in selected)
                    return all(abs(a+b)<1e-5 for a,b in zip(coords,reversed(coords)))
                if centered(before) and not centered(after):
                    return f'视图 {view} 内 {len(selected)} 个特征原有的{label}居中关系改变'
    return None


def probe_keys(model):
    candidates = defaultdict(list)
    for key,name,_,_ in model['params']:
        for rank,(ident,label) in enumerate((
            ('W','总宽|板宽|总长|^宽$'), ('H','板高|总高|总厚|^高$'), ('PX|PY|PCD','孔距|列距|行距|分度圆|节圆'),
            ('R|RT|RB|C','圆角|倒角'), ('','总跨|跨度'), ('OD|ID','外径|内径'))):
            if re.search(label,name) or (re.fullmatch(ident,key) and name==key):
                candidates[rank].append(key)
                break
    ranked = sorted((i,r,k) for r,keys in candidates.items() for i,k in enumerate(keys))
    return [k for _,_,k in ranked[:4]]


def solve_audited(req):
    rows = []
    result = solve_design(req,rows)
    report = result['audit'] = dict(rewrites=[], hints=[], probes=[], risks=[])
    plan = result['model']['plan']
    candidate = None
    # Only optimize newly created programs, never persisted projects or user edits.
    if not req.get('values'):
        source,edits = rewrite(plan['program'])
        if edits:
            trial = dict(req,model=dict(req['model'],plan=dict(req['model']['plan'],program=source)))
            try:
                revised = solve_design(trial)
            except TRIAL_ERRORS:
                revised = None
            if revised and equivalent(revised,result):
                candidate = revised
    report['hints'] = observations(rows,result['model'])
    for key in probe_keys(result['model']):
        values = {**result['values'],key:result['values'][key]*1.02}
        changed = []
        try:
            other = solve_design(dict(model=result['model'],values=values),changed)
            risk = changed_relation(rows,changed)
            if len(result['loops'])!=len(other['loops']) or result['contacts']!=other['contacts']:
                risk = '闭环或相切数量变化'
            if result['output']['shapes']==other['output']['shapes'] and result['output']['circles']==other['output']['circles']:
                risk = '未观察到轮廓或孔位变化'
        except TRIAL_ERRORS as exc:
            candidate = None
            risk = '试改求解失败，'+str(exc)[:70]
        if candidate:
            try:
                if not equivalent(other,solve_design(dict(model=candidate['model'],values=values))):
                    candidate = None
            except TRIAL_ERRORS:
                candidate = None
        report['probes'].append(key)
        if risk:
            report['risks'].append(f'{key} 增加 2% 后{risk}，请核对设计意图和可调范围。')
    if candidate:
        report['rewrites'] = edits[:6]
        candidate['audit'] = report
        return candidate
    return result
