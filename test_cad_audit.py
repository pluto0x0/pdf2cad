"""Model-free regression tests for the prompts, transformations and edit checks."""
import json
import unittest

import designer
import sketch
from cad_audit import equivalent
from test_dsl import draw


class AuditTest(unittest.TestCase):
    def test_plate_example(self):
        first = draw(designer.PLATE_EXAMPLE, audit=True)
        self.assertFalse(first['audit']['risks'])
        self.assertEqual(len(first['audit']['probes']),4)
        self.assertEqual(len(first['holes']),12)
        revised = sketch.run(dict(model=first['model'],values=dict(W=200,H=110,PX=65,PY=44,C=4,Z=12)))
        self.assertEqual(revised['holes'],[[x,y,d] for x in (80,145,210) for y in (93,137) for d in (8,14)])
        self.assertTrue(any({'suffix':' DEPTH 12'} in d for d in revised['dims']))
        self.assertEqual(revised['dims'][2][-1],'4')
        self.assertNotIn('audit',revised)

    def test_ring_example(self):
        sol = draw(designer.RING_EXAMPLE, audit=True)
        self.assertFalse(sol['audit']['risks'])
        edited = sketch.run(dict(model=sol['model'],values=dict(PCD=118,N=6,M=6)))
        self.assertEqual(len(edited['holes']),7)
        self.assertEqual(edited['holes'][1],[150,91,4.917])
        self.assertEqual(edited['dims'][-1][-1],'6-M6')

    def test_explicit_pitch_and_drill(self):
        source = '''M=dim(8)
P=dim(1.25)
B=dim(6.8)
view(30,30)
p=box(100,80)
pts=grid(center=p.center,size=(2,2),pitch=(60,40))
thread_hole(pts,M,pitch=P,drill_d=B)
dimX(p.bl,pts.bl)
dimY(p.tr,pts.tr)
'''
        sol = draw(source,audit=True)
        self.assertEqual(sol['dims'][-2][-1],'4-M8×1.25')
        self.assertEqual(sol['holes'][0],[110,110,6.8])
        self.assertEqual([d[-1] for d in sol['dims'][-4:-2]],['20','20'])
        self.assertRaises(ValueError,draw,source.replace('pts,M,','pts,"M8x1.25",'))
        self.assertRaises(ValueError,draw,source.replace('pitch=P','pitch=P+0'))
        self.assertEqual(len(draw('view(50,50)\nhole(polar((0,0),100,6),5)')['holes']),6)

    def test_rewrite_and_parameter_replay(self):
        program = '''W=dim(100)
H=dim(70)
PX=dim(25)
view(10,10)
p=box(W,H)
s=slot(W/2,H-15,12,6)
grid(10,10,3,2,PX,20,5)
grid(10,10,3,2,PX,20,9)
dimY(s.center,p.bm)
'''
        original = draw(program)
        revised = draw(program,audit=True)
        self.assertEqual(len(revised['audit']['rewrites']),2)
        self.assertIn('同心双圆',revised['audit']['hints'][0])
        plan = revised['model']['plan']
        self.assertIn('p.bm.up(15)',plan['program'])
        self.assertEqual(plan['program'].count('grid('),1)
        self.assertNotIn('counterbore',plan['program'])
        self.assertTrue(equivalent(original,revised))
        for values in (dict(W=125,H=90,PX=30),dict(W=110,H=60,PX=19)):
            a,b = [sketch.run(dict(model=json.loads(json.dumps(s['model'])),values=values))
                   for s in (original,revised)]
            self.assertTrue(equivalent(a,b))
            self.assertEqual(b['dims'][-1][-1],'15')
        # The ordinary project loader never rewrites a saved program.
        self.assertEqual(sketch.run(dict(model=original['model']))['model']['plan']['program'],program)

    def test_no_numeric_guess(self):
        sol = draw('''W=dim(100)
H=dim(60)
view(20,20)
p=box(W,H)
circle(50,30,5)
grid(20,10,2,1,60,0,4)
grid(20,10,2,1,W-40,0,8)
''',audit=True)
        self.assertEqual(sol['audit']['rewrites'],[])
        self.assertIn('同心圆分离',sol['audit']['risks'][0])
        self.assertIn('居中',sol['audit']['risks'][1])
        self.assertEqual(sol['values'],dict(W=100,H=60))

    def test_lost_witness_and_pitch(self):
        sol = draw('''W=dim(100)
view(10,10)
p=box(W,60)
hole(p.center,5)
dimX(p.tl,(50,30))
''',audit=True)
        self.assertIn('标注端点偏离',sol['audit']['risks'][0])
        sol = draw('''PCD=dim(100)
view(50,50)
pitch(0,0,PCD)
hole([(50,0),(-50,0),(0,50),(0,-50)],4)
''',audit=True)
        self.assertIn('偏离原分度圆',sol['audit']['risks'][0])

    def test_failed_probe_keeps_primary_geometry(self):
        sol = draw('R=dim(9.9)\nview(20,20)\np=box(20,20)\nfillet(p.corners,r=R)',audit=True)
        self.assertIn('试改求解失败',sol['audit']['risks'][0])
        self.assertEqual(len(sol['loops']),1)
        self.assertEqual(sol['contacts'],8)

    def test_annotation_only_parameter(self):
        sol = draw('SS=dim(55)\nview(10,10)\nbox(90,60)\ndimX((0,0),(SS,0))',audit=True)
        self.assertIn('SS',sol['audit']['hints'][0])
        self.assertNotIn('SS',sol['audit']['probes'])

    def test_same_coordinates_in_another_view(self):
        sol = draw('''W=dim(100)
view(20,20)
p=box(W,60)
circle(p.center,8)
view(20,20)
circle(50,30,5)
''',audit=True)
        self.assertFalse(sol['audit']['risks'])
        self.assertFalse(sol['audit']['rewrites'])
