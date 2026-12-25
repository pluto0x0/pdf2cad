"""Offline checks for generated CAD source, parameter edits, and review patches."""
import base64
import io
import json
import unittest
from unittest.mock import Mock, patch

import ezdxf
import designer
import engine
import sketch
from cad_dsl import expand
from designsolve import ARITY


def draw(program, **kwargs):
    plan = dict(title='DSL',scale=1,program=program,warnings=[])
    model = dict(kind='design',plan=plan,frame=[0,0,300,300],height=300,drafts={})
    return sketch.run(dict(model=model,**kwargs))


class DslTest(unittest.TestCase):
    def test_feature_and_parameter_replay(self):
        original = draw('''W=dim(100,"宽","100±0.1")
N=dim(3,"列数")
D=dim(5,"直径")
view(20,20)
plate=box(0,0,W,60,3)
for i in range(N):
    x=10+i*(W-20)/(N-1)
    hole=circle(x,15,D)
    if i==0:
        dimX(plate.left,hole.center,70)
''')
        self.assertEqual([h[0] for h in original['holes']],[70,110,150])
        model=json.loads(json.dumps(original['model']))
        self.assertEqual(len(model['params']),3)
        model['plan']['ops'] = []  # Ignore stale display data on replay.
        edited = sketch.run(dict(model=model,values=dict(W=110,N=4,D=6)))
        self.assertEqual([h[0] for h in edited['holes']],[70,100,130,160])
        self.assertTrue(all(h[2]==6 for h in edited['holes']))
        raw=engine.create_dxf(dict(solution=edited,cadVersion='R2007'))
        doc=ezdxf.read(io.StringIO(raw.decode('utf8')))
        self.assertFalse(doc.audit().has_errors)
        self.assertEqual(len(doc.modelspace().query('CIRCLE')),4)
        self.assertIn(10,[x.get_measurement() for x in doc.modelspace().query('DIMENSION')])

    def test_mixed_anchor_and_coordinates(self):
        sol=draw('''view(20,20)
s=slot(20,10,8,12)
dimY(s.center,0,50,-4.5)
dimX(0,50,s.center,65)
''')
        self.assertEqual([d[-1] for d in sol['dims']][-2:],['40','20'])
        with self.assertRaises(ValueError):
            draw('view(20,20)\ns=circle(10,10,4)\ndimX(0,s.center,10,50)')

    def test_thread_pattern(self):
        sol=draw('''M=dim(5,"螺纹")
B=dim(4.2,"钻孔")
P=dim(0.8,"螺距")
view(50,50)
def mount(x,y):
    threadHole(x,y,M,P,B)
for s in (-1,1):
    for x,y in [(10,10),(30,30)]:
        mount(x*s,y)
''')
        self.assertEqual(len(sol['output']['threads']),4)
        self.assertEqual(sol['dims'][0][-1],'4-M5×0.8')
        changed=sketch.run(dict(model=sol['model'],values=dict(M=6)))
        self.assertEqual(changed['dims'][0][-1],'4-M6')
        self.assertEqual(changed['holes'][0][2],4.917)
        self.assertIn('停用原底孔',changed['model']['desc'])

    def test_staggered_array(self):
        result=draw('''D=dim(4,"通孔")
view(50,50)
for i in range(120):
    a=i*3
    if i%2==0:
        r=54.5
    else:
        r=59.5
    circle(r*cos(a),r*sin(a),D)
''')
        self.assertEqual(len(result['holes']),120)
        self.assertEqual(result['holes'][0],[204.5,150,4])
        self.assertEqual(result['holes'][30],[150,204.5,4])

    def test_replay_draft_in_other_branch(self):
        model=dict(kind='design',frame=[0,0,300,300],height=300,
                   drafts=dict(L1=[[10,10,0],[60,10,0],[60,50,0]],L2=[[10,10,0],[70,10,0],[70,50,0]]),
                   plan=dict(title='Choice',scale=1,warnings=[],program='''K=dim(1,"选择")
if K==1:
    reuse("L1")
else:
    reuse("L2")'''))
        first=sketch.run(dict(model=model))
        second=sketch.run(dict(model=first['model'],values=dict(K=2)))
        self.assertEqual(second['loops'][0][1][0],70)

    def test_reference_and_paths(self):
        sol=draw('''view(10,10)
loop((0,0),(60,0),(60,60),(0,60))
a=line(5,5,20,5)
dimX(a.start,a.end,0)
for i in range(4):
    if i not in (1,3):
        circle(10+i*10,20,5)
''')
        self.assertEqual(len(sol['holes']),2)
        self.assertEqual(sol['dims'][0][-1],'15')
        self.assertRaises(ValueError,draw,'view(10,10)\na=circle(0,0,5)\nview(20,20)\ndimX(a.left,a.right,0)')

    def test_reject_unsafe_or_excessive_input(self):
        for program in ['import os','open("x")','if 1==2:\n    eval("0")',
                        'x=().__class__','exec("1")','while 1:\n    circle(1,2,3)',
                        'x=[i for i in range(10)]','x="L1"*5000','x=1e100','x=2**99',
                        'def f():\n    f()\nf()','for i in range(301):\n    x=i',
                        'for i in range(300):\n    for j in range(300):\n        x=j',
                        'for i in range(300):\n    circle(i,0,1)\n    circle(i,1,1)',
                        'x=1/0','x=sqrt(-1)','x=dim(5,"x")','W=dim(2,"W")\nW=3',
                        'line=0','threadHole(0,0)','x=1\n'*6500]:
            with self.subTest(program=program[:60]):
                with self.assertRaisesRegex(ValueError,'DSL|指令文本'):
                    expand(dict(program=program),{},ARITY)

    def test_patch_is_atomic(self):
        plan=dict(program='abc\ndef\nabc')
        self.assertEqual(designer.revise(plan,[dict(old='bc\nd',new='X'),dict(old='ef',new='Y')])['program'],
                         'aXY\nabc')
        for edits in [[],[dict(old='abc',new='x')],[dict(old='xyz',new='x')],
                      [dict(old='de',new='x'),dict(old='ef',new='y')]]:
            self.assertRaises(ValueError,designer.revise,plan,edits)
        self.assertEqual(plan['program'],'abc\ndef\nabc')

    def test_schema_and_review(self):
        accounts=Mock()
        accounts.check.return_value='local'
        url='data:image/png;base64,'+base64.b64encode(b'\x89PNG\r\n\x1a\n'+bytes(24)).decode()
        body=dict(model='test',phase='plan',images=[url],dsl=True)
        plan=dict(title='Plate',scale=1,warnings=[],program='view(10,10)\ncircle(0,0,5)')
        with patch.object(designer.reviewer,'models',return_value=['test']),patch.object(designer.reviewer,'call') as invoke:
            def reply(obj):
                invoke.return_value=dict(choices=[dict(message=dict(content=json.dumps(obj)))])
                result=designer.request_plan(body,accounts,'session')
                return result,invoke.call_args.args[1]['response_format']['json_schema']['schema']
            self.assertEqual(reply(plan),(plan,designer.PROGRAM))
            with self.assertRaises(designer.InvalidProgram):
                reply(dict(program=None))
            body.update(phase='repair',previous=plan)
            with self.assertRaises(designer.InvalidProgram):
                reply(dict(edits=[]))
            invoke.side_effect=ValueError('offline')
            with self.assertRaisesRegex(ValueError,'offline'):
                designer.request_plan(body,accounts,'session')
            invoke.side_effect=None
            body.update(phase='check',previous=plan,images=[url,url])
            checked,schema=reply(dict(verdict='revise',findings=[],edits=[dict(old=',5)',new=',6)')]))
            self.assertEqual(schema,designer.PATCH)
            self.assertEqual(draw(checked['replacement']['program'])['holes'][0][2],6)
            body.update(dsl=False)
            self.assertEqual(reply(dict(verdict='pass',findings=[],replacement=None))[1],designer.CHECK)
