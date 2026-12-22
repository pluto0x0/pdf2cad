"""End-to-end checks for the feature DSL against native solver and DXF entities."""
import io
import json
import unittest

import ezdxf
import designer
import engine
import sketch
from test_dsl import draw


def run(code):
    return draw('view(30,30)\n'+code)


def exported(sol):
    raw=engine.create_dxf(dict(solution=sol))
    doc=ezdxf.read(io.StringIO(raw.decode()))
    assert not doc.audit().has_errors
    return doc.modelspace()


class FeatureTest(unittest.TestCase):
    def test_rectangle_boolean(self):
        source='a=box(60,40)\nb=box(40,20,40,40)\n'
        for kind,size in [('union',8),('subtract',6),('intersect',4)]:
            sol=run(source+'out='+kind+'(a,b)\ncheck.closed(out)')
            self.assertEqual(len(sol['loops']),1)
            self.assertEqual(len(sol['loops'][0]),size)
        self.assertEqual(len(run('a=box(60,40)\nb=box(10,10,20,20)\nsubtract(a,b)')['loops']),2)
        self.assertRaises(ValueError,run,'a=box(60,40)\nb=circle(20,20,5)\nsubtract(a,b)')

    def test_corner_replay(self):
        sol=run('''W=dim(100)
R=dim(8)
plate=box(W,60)
c=fillet(plate.tr,r=R)
chamfer(plate.bottom_corners,d=2)
circle(c.center,d=5)
hole(plate.tl+(10,10),4)
dimX(plate.tl,c.start)
check.closed(plate)
check.width(plate,W)
''')
        self.assertEqual(sol['holes'],[[182,98,5],[100,100,4]])
        self.assertEqual(sol['contacts'],2)
        revised=sketch.run(dict(model=json.loads(json.dumps(sol['model'])),values={'W':120,'R':12}))
        self.assertEqual(revised['holes'][0],[198,102,5])
        self.assertEqual(revised['dims'][-1][-1],'108')
        m=exported(revised)
        self.assertEqual(len(m.query('ARC')),1)
        self.assertEqual(m.query('ARC')[0].dxf.radius,12)
        self.assertIn('2-C<>',[d.dxf.text for d in m.query('DIMENSION')])

    def test_path_and_tangent(self):
        sol=run('''with path((0,0)) as p:
    p.right(50)
    p.turn(90,r=5)
    p.forward(10)
    p.to(0,15)
    p.close()
check.closed(p)
a=line((0,40),(40,40))
b=line(a.end,(40,60))
c=fillet(a,b,5)
hole(c.center,2)
''')
        self.assertEqual(sol['arcs'],2)
        self.assertEqual(sol['holes'],[[125,135,2]])
        self.assertEqual(len(exported(sol).query('ARC')),2)

    def test_recover_printed_pitch(self):
        code='''P=dim(50,"孔分度圆","Ø50")
circle(0,0,80)
for i in range(6):
    circle(P/2*cos(i*60),P/2*sin(i*60),4)
'''
        self.assertEqual(len(run(code)['output']['circles']),8)
        for invalid in (code.replace('孔分度圆','投影高度'),code.replace('range(6)','range(5)')):
            self.assertFalse(any(c[-1] for c in run(invalid)['output']['circles']))
        self.assertEqual(len(run(code+'pitch(0,0,P)')['output']['circles']),8)

    def test_holes(self):
        sol=run('''B=dim(4.2)
plate=box(160,100)
thread_hole(plate.inset(10).corners,"M5",drill_d=B,depth=10,drill_depth=12)
pts=grid(center=plate.center,size=(3,2),pitch=(40,30))
mounts=counterbore(pts,d=8,cb_d=14,depth=11)
check.count(mounts,6)
countersink(plate.center,5,10,angle=90)
''')
        self.assertEqual(len(sol['holes']),18)
        self.assertEqual(len(sol['output']['threads']),4)
        m=exported(sol)
        self.assertEqual(len(m.query('ARC[layer=="THREAD"]')),4)
        strings=[e.dxf.text for d in m.query('DIMENSION') for e in d.virtual_entities() if e.dxftype()=='MTEXT']
        for label in ('4-M5 DEPTH 10','%%c4.2 DEPTH 12','%%c14 DEPTH 11','%%c10×90°'):
            self.assertIn(label,strings)

    def test_polar_and_rounded_slot(self):
        sol=run('''D=dim(5)
pts=polar((0,0),pcd=100,count=6,start=-90)
a=hole(pts,D)
check.count(pts,6)
check.diameter(a,D)
s=arc_slot((0,0),radius=30,width=10,start=-90,end=-5)
circle(s.c1,2)
''')
        self.assertEqual(len(sol['holes']),7)
        self.assertEqual(sol['holes'][-1],[90,60,2])
        m=exported(sol)
        self.assertEqual(sorted(round(e.dxf.radius,4) for e in m.query('ARC')),[5,5,25,35])
        self.assertEqual(len(m.query('CIRCLE[layer=="CONSTRUCTION"]')),1)

    def test_frames(self):
        sol=run('''with origin((20,20),angle=90):
    circle((10,0),4)
with symmetry(x=True,y=True):
    hole((30,20),5)
with polar_pattern((0,0),3):
    line((0,40),(5,40))
''')
        self.assertAlmostEqual(sol['holes'][0][1],120)
        self.assertEqual({tuple(row[:2]) for row in sol['holes'][1:]},{(60,70),(60,110),(120,70),(120,110)})
        self.assertEqual(len(sol['output']['shapes']),3)
        m=exported(run('with symmetry(x=True,y=False):\n    arc(20,0,10,0,90)'))
        self.assertEqual(sorted(round(e.dxf.center.x) for e in m.query('ARC')),[70,110])

    def test_solver(self):
        sol=run('''p=unknown((0,-6))
distance(p,(-3,0),5)
distance(p,(3,0),5)
c=circle(p,3)
plate=box(100,60)
h=hole(d=10)
coincident(h.center,plate.center)
''')
        self.assertAlmostEqual(sol['holes'][0][1],86)
        self.assertEqual(sol['holes'][1],[140,120,10])
        self.assertEqual(len(sol['model']['plan']['checks']),3)
        sol=run('''a=circle((-6,0),8)
b=circle((6,0),8)
p=unknown((0,-10))
c=circle(p,12)
tangent(c,a)
tangent(c,b)
''')
        self.assertAlmostEqual(sol['holes'][2][1],82,places=5)

    def test_reference_units_and_tolerance(self):
        plan=dict(title='Refs',program='''W=dim("D1","宽")
view(10,20)
plate=box(W,30)
hole(ref("C1").center,5)
line(ref("E2").start,ref("A1").end)
''',scale=2,warnings=[])
        model=dict(plan=plan,kind='design',frame=[20,10,100,100],height=130,drafts={},
                   references=dict(D1=[80,'80±0.2'],C1=[20,25,2.5],E2=[5,12,10,12],A1=[15,15,3,0,90]))
        sol=sketch.run(dict(model=model))
        self.assertEqual(sol['holes'],[[80,70,5]])
        self.assertEqual(sol['output']['shapes'][1][2],[[50,44,0],[70,56,0]])
        self.assertEqual(sol['dims'][0][-1],'80±0.2')
        first=exported(sol).query('DIMENSION')[0]
        self.assertEqual(first.override().get('dimtp'),.2)
        revised=sketch.run(dict(model=sol['model'],values={'W':100}))
        self.assertEqual(revised['dims'][0][-1],'100')

    def test_patch_name(self):
        plan=dict(program='W=dim(20)\nplate=box(W,40)')
        self.assertEqual(designer.revise(plan,[dict(old='@W',new='dim(25)')])['program'],'W=dim(25)\nplate=box(W,40)')
        self.assertRaises(ValueError,designer.revise,dict(program='x=1\nx=2'),[dict(old='@x',new='5')])

    def test_fail_closed(self):
        for code in ['p=box(10,10)\nfillet(p.corners,r=6)','p=box(100,60)\ncheck.width(p,120)',
                     'p=box(100,60)\np.inset(60)','with open("x") as f:\n    f.read()',
                     'with path((0,0)) as p:\n    p.close()', 'a=hole(d=10)',
                     'p=unknown((0,0))\nvertical(p,(0,5))\nhole(p,5)',
                     'a=circle((0,0),5)\nb=circle((10,0),5)\nconcentric(a,b)',
                     'arc_slot((0,0),20,5,0,359)','counterbore((0,0),9,6,4)',
                     'p=box(50,60)\nview(50,50)\nhole(p.tl,5)','hole(ref("C1").center,5)',
                     'p=box(60,50)\np.__class__()','circle((0,0),**args)',
                     'p=box(20,30)\nfillet(p.tl,r=10)\nchamfer(p.tl,3)']:
            with self.subTest(code=code),self.assertRaises(ValueError):
                run(code)
