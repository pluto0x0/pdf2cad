"""Optional regression suite for the embedded demo and the three original PDFs."""
from pathlib import Path
import io,json,subprocess,sys,tempfile,ezdxf,math
from engine import analyze,create_dxf,has_dwg
from test_dwg import check_dwg
from server import solve
ROOT=Path(__file__).resolve().parent
# read / pairs, loops, lines, arcs, circles, dimensions, edit
CASES={
 'sample':(2,2,1,8,0,3,8,dict(W=170)),
 'test':(20,22,2,5,19,11,19,dict(F1=3.5)),
 'test2':(16,16,1,8,0,16,13,dict(P1U=85,P2V=70)),
 'test3':(11,11,3,14,6,0,12,dict(W=54,H=57,RT=10,RB=3,SW=9,SH=13))
}
def check(name,pdf,folder):
    data=analyze(pdf.read_bytes(),0)
    if name=='test3':assert data['dropped']>=15
    data.pop('image')
    f=folder/name
    f.with_suffix('.json').write_text(json.dumps(data),encoding='utf8')
    subprocess.run(['node','test_prepare.js',str(f)],cwd=ROOT,check=True)
    from test_graph import check_graph
    check_graph(name,folder)
    layered=json.loads((folder/(name+'-layered.json')).read_bytes())
    cad=ezdxf.read(io.StringIO(create_dxf(layered).decode('utf8')))
    assert not cad.audit().has_errors
    space=cad.modelspace()
    assert all(e.dxf.layer==('DIMENSIONS' if e.dxftype()=='DIMENSION' else 'GEOMETRY') for e in space)
    assert all(e.dxftype() in ('LINE','ARC','CIRCLE','DIMENSION') for e in space)
    native=space.query('DIMENSION')
    assert len(native)==dict(sample=2,test=27,test2=19,test3=13)[name]
    if name=='test':
        assert (len(space.query('LINE')),len(space.query('ARC')),len(space.query('CIRCLE')))==(10,19,11)
        bore,=[e for e in space.query('CIRCLE') if abs(e.dxf.radius-69.5)<1e-6]
        dim,=[e for e in native if e.dimtype==3]
        assert abs(dim.get_measurement()-139)<1e-6
        assert [dim.override().get(k) for k in ('dimtol','dimtp','dimtm','dimtdec')]==[1,.4,-.3,2]
        assert any(e.dimtype==4 and abs(e.get_measurement()-10)<.05 for e in native)
        bands=[e for e in space.query('ARC') if math.dist(e.dxf.center,bore.dxf.center)<.01]
        assert all(any(abs(e.dxf.radius-r)<.12 for e in bands) for r in (93,97.25,117.25))
        slot,=[v for _,closed,v in layered['shapes'] if closed and len(v)==4 and all(p[2] for p in v)]
        assert sum(abs(abs(p[2])-1)<1e-6 for p in slot)==2
    if name=='test2':
        assert (len(space.query('LINE')),len(space.query('ARC')),len(space.query('CIRCLE')))==(20,4,16)
        assert sum(bool(e.override().get('dimtol')) for e in native)==8
        assert sorted(round(e.get_measurement(),3) for e in native if e.dimtype==3)==[6.8,8.9,14.]
        assert sum(abs(e.get_measurement()-204)<.01 for e in native)==1
        assert all(e.dxf.start.y<layered['height']-85 and e.dxf.end.y<layered['height']-85 for e in space.query('LINE'))
    if name=='test3':
        assert len(space.query('ARC'))>=6 and sum(e.dimtype==4 for e in native)==2
    check_dwg(layered)
    payload=json.loads((folder/(name+'-in.json')).read_bytes())
    n,total,loops,lines,arcs,holes,dims,delta=CASES[name]
    assert (payload['read'],payload['pairs'])==(n,total)
    sol=solve(payload)
    if name=='test2':assert [sol['values'][k] for k in ['P1D1','P1D2','P2D1']]==[8.9,14,6.8]
    assert sol['dof']==0 and sol['arcs']==arcs and len(sol['loops'])==loops
    assert len(sol['holes'])==holes and len(sol['dims'])==dims
    proj=dict(model=sol['model'],values=sol['values'])
    assert solve(proj)['loops']==sol['loops']
    edit=solve(dict(proj,values={**sol['values'],**delta}))
    if name=='test':
        assert sol['loops'][1]==slot==edit['loops'][1] and sol['holes']==edit['holes']
        assert sum(round(c[2],4)==139 for c in sol['holes'])==1
    assert edit['dof']==0 and edit['residual']<1e-5
    assert all(edit['values'][k]==v for k,v in delta.items())
    assert (edit['loops'],edit['holes'])!=(sol['loops'],sol['holes'])
    if name=='test3':
        assert sol['contacts']==12
        assert sol['values']==dict(W=40,H=50,RT=8,RB=2,SW=8,SH=12,SY=40,PW=10,PH=5,G=17.2,NW=10,NH=3)
        for changes in [dict(RT=60),dict(PW=39.99,PH=12,G=1,RB=8)]:
            try:solve(dict(proj,values=changes))
            except ValueError:pass
            else:raise AssertionError('Invalid corner accepted')
    for poly in (False,True):
        args=dict(solution=sol,poly=poly,annotate=not poly)
        doc=ezdxf.read(io.StringIO(create_dxf(args).decode('utf8')))
        assert not doc.audit().has_errors
        m=doc.modelspace()
        assert len(m.query('CIRCLE'))==holes
        if poly:
            assert len(m.query('LWPOLYLINE'))==loops and all(p.closed for p in m.query('LWPOLYLINE'))
            assert sum(abs(pt[4])>0 for p in m.query('LWPOLYLINE') for pt in p)==arcs
        else:
            assert (len(m.query('ARC')),len(m.query('LINE')),len(m.query('DIMENSION')))==(arcs,lines,dims)
            points=[]
            for e in m.query('LINE ARC'):
                points.extend([e.start_point,e.end_point] if e.dxftype()=='ARC' else [e.dxf.start,e.dxf.end])
            gap=max(min(math.dist(a,b) for j,b in enumerate(points) if j!=i) for i,a in enumerate(points))
            assert gap<1e-6
        check_dwg(args)
    print(f'{name} OK, read {n}/{total}, DXF max gap = {gap:.3g} mm, DWG {"OK" if has_dwg() else "skipped"}',flush=True)
def check_segmented(pdf,folder):
    data=analyze(pdf.read_bytes(),0)
    data.pop('image')
    src=folder/'test5'
    src.with_suffix('.json').write_text(json.dumps(data),encoding='utf8')
    subprocess.run(['node','test_prepare.js',str(src)],cwd=ROOT,check=True)
    graph=json.loads((folder/'test5-graph.json').read_bytes())
    sol=solve(graph)
    assert len(sol['report'])==9 and all(r['status']=='drive' for r in sol['report'])
    assert sol['residual']<1e-6
    expected=[35,260,280,300,380,500,600,700,1000]
    for annotate in [True,False]:
        doc=ezdxf.read(io.StringIO(create_dxf(dict(solution=sol,annotate=annotate)).decode()))
        assert not doc.audit().has_errors
        space=doc.modelspace()
        assert len(space)==168+9*annotate
        assert all(e.dxf.layer==('DIMENSIONS' if e.dxftype()=='DIMENSION' else 'GEOMETRY') for e in space)
        assert sorted(round(e.get_measurement(),6) for e in space.query('DIMENSION'))==(expected if annotate else [])
        assert len(space.query('LINE'))==168
        check_dwg(dict(solution=sol,annotate=annotate))
    print('test5 OK, 4 closed profiles, 9 native dimensions and 9 drivers')

if __name__=='__main__':
    if not __debug__:raise SystemExit('Run without -O')
    subprocess.run(['node','test_vision.js'],cwd=ROOT,check=True)
    subprocess.run(['node','test_selection.js'],cwd=ROOT,check=True)
    subprocess.run(['node','test_quick.js'],cwd=ROOT,check=True)
    subprocess.run(['node','test_account.js'],cwd=ROOT,check=True)
    with tempfile.TemporaryDirectory() as tmp:
        check('sample',ROOT/'sample.pdf',Path(tmp))
        if len(sys.argv)>1:
            for name in ['test','test2','test3']:
                check(name,Path(sys.argv[1])/(name+('.PDF' if name=='test3' else '.pdf')),Path(tmp))
            pdf=Path(sys.argv[1])/'test5.pdf'
            if pdf.exists():check_segmented(pdf,Path(tmp))
