"""Geometry + review regression tests. Invoked by regression.py. No network."""
from copy import deepcopy
from pathlib import Path
import io,json,math
import ezdxf
from server import solve
from engine import create_dxf,has_dwg,dwg_from_dxf
from reviewer import validate

def check_graph(name,folder):
    payload=json.loads((folder/(name+'-graph.json')).read_bytes())
    sol=solve(payload)
    drivers={r['param']:r for r in sol['report'] if r['status']=='drive'}
    print('  graph:',len(drivers),'drivers,',len(sol['report'])-len(drivers),'other')
    assert sol['residual']<1e-6
    assert solve(dict(model=sol['model'],values=sol['values']))['output']==sol['output']
    cad=ezdxf.read(io.StringIO(create_dxf(dict(solution=sol)).decode()))
    assert not cad.audit().has_errors
    assert cad.dimstyles.get('FLOW_MM').dxf.dimdsep==46
    m=cad.modelspace()
    dims=list(m.query('DIMENSION'))
    assert len(dims)==len(sol['report'])
    for e,r in zip(dims,sol['report']):
        if r['status']=='reference':continue
        assert abs(e.get_measurement()-r['value'])<1e-5,(e.get_measurement(),r)
        assert e.dxf.text in ('<>','')
    assert not ezdxf.read(io.StringIO(create_dxf(dict(solution=sol,annotate=False)).decode())).modelspace().query('DIMENSION')
    assert all(e.dxf.layer==('DIMENSIONS' if e.dxftype()=='DIMENSION' else 'GEOMETRY') for e in m)
    if name=='test':
        assert len(drivers)==26 and len(m.query('CIRCLE'))==11
        assert len(m.query('ARC'))==19
        assert drivers['M18']['refs']==['C7','C11']
        assert drivers['M7']['refs']==['C8','C11']
        assert drivers['M17']['refs']==['C5','C11']
        centers=[e.dxf.center for e in m.query('CIRCLE')]
        for i,j,v in [(6,0,70.8),(4,0,37.72),(7,1,315.09),(7,0,3.36),(8,0,44.7),(2,0,195)]:
            assert abs(abs(centers[i][j]-centers[10][j])-v)<1e-6
        assert [dims[20].override().get(k) for k in ['dimtp','dimtm']]==[.4,-.3]
        edited=solve(dict(model=sol['model'],values={**sol['values'],'M18':73.2}))
        assert abs(abs(edited['holes'][6][0]-edited['holes'][10][0])-73.2)<1e-6
        assert edited['holes'][10]==sol['holes'][10]
        bad=deepcopy(payload)
        d=deepcopy(bad['graph']['rows'][17]);d.update(key='666',label='70.7',target=70.7)
        bad['graph']['rows'].append(d)
        try:solve(bad)
        except ValueError as err:assert '冲突' in str(err)
        else:raise AssertionError('conflicting dimensions silently accepted')
        for v,expected in [('C5~C11','bind'),('C5~C27','check')]:
            item=dict(id='B17',action='bind',value=v,reason='关联验证')
            assert validate(dict(summary='',items=[item]),['B17'],{'B17':['C5~C11']})['items'][0]['action']==expected
    elif name=='test2':
        grid=json.loads((folder/'test2-patterns.json').read_bytes())
        solution=solve(grid)
        assert sum(r['status']=='drive' for r in solution['report'])>=15
        assert len(solution['output']['circles'])==16
        test=deepcopy(grid)
        # Remove a duplicated pitch annotation and let the sole remaining
        # adjacent pitch drive all three columns, including the counterbores.
        test['graph']['rows']=[r for r in test['graph']['rows'] if r['key']!='5']
        result=solve(dict(**test,values={'M4':85,'M18D2':8.7}))
        pos={i:(x,y,d) for i,x,y,d,_ in result['output']['circles']}
        for group in test['graph']['patterns']:
            if group['nx']!=3:continue
            for j in [0,3]:
                x=[pos[i][0] for i in group['ids'][j:j+3]]
                assert max(abs(b-a-85) for a,b in zip(x,x[1:]))<1e-6
        for a,b in zip([13,11,9,7,4,2],[14,12,10,8,5,3]):
            assert abs(pos[a][2]-8.7)<1e-6 and abs(pos[b][2]-14)<1e-6
            assert math.dist(pos[a][:2],pos[b][:2])<1e-6
        bad=deepcopy(grid);bad['graph']['patterns'][0]['ids'][0]=999
        try:solve(bad)
        except ValueError:pass
        else:raise AssertionError('unknown hole accepted')
        for kind,value,expected in [('A','fillet','classify'),('P','grid','classify'),('P','delete','check'),('G','center','check')]:
            i=kind+'1'
            assert validate(dict(summary='',items=[dict(id=i,action='classify',value=value,reason='')]),[i])['items'][0]['action']==expected
        print('  arrays: shared pitch, equal diameter, concentricity and invalid IDs OK')

        assert len(drivers)>=15 and abs(drivers['M10']['after']-204)<1e-6
        assert all(r['after'] is None and r['delta'] is None for r in sol['report'] if not r['refs'])
        assert sum(bool(e.override().get('dimtol')) for e in dims)==8
    elif name=='test3':
        assert len(drivers)==13 and abs(drivers['M10']['after']-40)<1e-6
        assert len(m.query('ARC'))==7
    if has_dwg():assert dwg_from_dxf(create_dxf(dict(solution=sol,dwg=True))).startswith(b'AC1015')
