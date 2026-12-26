"""Offline replay tests for the 2.0 drawing language and raster input."""
import io
import unittest

import ezdxf
import pymupdf
import engine
import sketch
from designsolve import expression


def project(ops,**params):
    plan=dict(title='Test',scale=1,warnings=[],
              params=[dict(key=k,name=k,value=v,source='printed',evidence='Test') for k,v in params.items()],
              ops=[dict(tool=t,args=list(map(str,a))) for t,*a in ops])
    return dict(kind='design',plan=plan,height=300,frame=[0,0,300,300],drafts={})


class DrawingTest(unittest.TestCase):
    def test_default_thread_bores(self):
        sizes=[(3,2.5),(4,3.5),(5,4.3),(6,5.2),(8,6.9),
               (10,8.7),(12,10.4),(14,12.2),(16,14.1),(20,17.8)]
        positions=[(25*i-110,0,d) for i,(d,_) in enumerate(sizes)]
        model=project([('view',50,50)]+[('threadHole',x,y,d,0,0) for x,y,d in positions])
        code='view(50,50)\n'+''.join(f'thread_hole(({x},{y}),"m{d}")\n' for x,y,d in positions)
        for plan in (model['plan'],dict(title='DSL',program=code,warnings=[],scale=1)):
            sol=sketch.run(dict(model=dict(model,plan=plan)))
            self.assertEqual([h[2] for h in sol['holes']],[b for _,b in sizes])
            self.assertEqual([s[-1] for s in sol['dims']],['M'+str(d) for d,_ in sizes])
            self.assertTrue(all(t['inner_source']=='table' and not t['drill'] for t in sol['output']['threads']))
            raw=engine.create_dxf(dict(solution=sol))
            m=ezdxf.read(io.StringIO(raw.decode())).modelspace()
            self.assertEqual([2*c.dxf.radius for c in m.query('CIRCLE[layer=="GEOMETRY"]')],[b for _,b in sizes])
            self.assertEqual([2*c.dxf.radius for c in m.query('ARC[layer=="THREAD"]')],[d for d,_ in sizes])
            self.assertEqual(len(m.query('DIMENSION')),10)
        from test_dwg import check_dwg
        check_dwg(dict(solution=sol))

    def test_thread_bore_priority_and_pitch(self):
        from test_dsl import draw
        sol=draw('''B=dim(4.2)
view(50,50)
thread_hole((0,0),"m5X0.8",drill_d=B)
thread_hole((20,0),"M5×0.8")
thread_hole((40,0),"M5x0.5")
thread_hole((60,0),"M7")
''')
        self.assertEqual([h[2] for h in sol['holes']],[4.2,4.3,4.459,5.917])
        self.assertEqual([t['inner_source'] for t in sol['output']['threads']],['drill','table','minor','minor'])
        self.assertEqual([s[-1] for s in sol['dims'] if s[0]=='AUTO_D'],['4.2'])
        self.assertEqual([s[-1] for s in sol['dims'] if s[0]=='AUTO_M'],['M5×0.8','M5×0.8','M5×0.5','M7'])

    def test_metric_thread(self):
        model=project([('view',50,50),('threadHole',0,0,'M',0,0),
                       ('circle',20,0,5)],M=5)
        sol=sketch.run(dict(model=model))
        self.assertEqual(sol['holes'],[[150,150,4.3],[170,150,5]])
        self.assertEqual(sol['output']['threads'][0]['pitch'],.8)
        self.assertEqual([s[-1] for s in sol['dims']],['5','M5'])
        changed=sketch.run(dict(model=sol['model'],values={'M':6}))
        self.assertEqual(changed['holes'][0][2],5.2)
        self.assertEqual(changed['dims'][-1][-1],'M6')
        for poly in (True,False):
            raw=engine.create_dxf(dict(solution=sol,poly=poly))
            doc=ezdxf.read(io.StringIO(raw.decode('utf8')))
            space=doc.modelspace()
            self.assertEqual(doc.layers.get('DIMENSIONS').color,6)
            self.assertEqual(len(space.query('CIRCLE[layer=="GEOMETRY"]')),2)
            outer,=space.query('ARC[layer=="THREAD"]')
            self.assertEqual(outer.dxf.radius,2.5)
            self.assertEqual((outer.dxf.end_angle-outer.dxf.start_angle)%360,270)
            self.assertEqual(outer.dxf.lineweight,25)
            self.assertEqual(space.query('CIRCLE')[0].dxf.lineweight,50)
            m5,=space.query('DIMENSION[text=="M5"]')
            self.assertAlmostEqual(m5.get_measurement(),5)
            self.assertEqual(m5.dimtype,3)
            for dim in space.query('DIMENSION'):
                self.assertEqual(dim.dxf.layer,'DIMENSIONS')
                for entity in dim.virtual_entities():
                    if entity.dxftype()!='POINT':self.assertEqual(entity.dxf.color,6)
            self.assertEqual([t.dxf.text for t in m5.virtual_entities() if t.dxftype()=='MTEXT'],['M5'])
        raw=engine.create_dxf(dict(solution=sol,annotate=False))
        doc=ezdxf.read(io.StringIO(raw.decode('utf8')))
        self.assertEqual([e.dxftype() for e in doc.modelspace()],['CIRCLE','CIRCLE'])

    def test_thread_drill_requires_printed_source(self):
        m=project([('view',50,50),('threadHole',0,0,5,0,'B')],B=4.2)
        m['plan']['params'][0]['source']='estimate'
        r=sketch.run(dict(model=m))
        self.assertEqual(r['holes'][0][2],4.3)
        self.assertEqual([s[-1] for s in r['dims']],['M5'])
        raw=engine.create_dxf(dict(solution=r,annotate=False,geometryOnly=False))
        space=ezdxf.read(io.StringIO(raw.decode('utf8'))).modelspace()
        self.assertEqual(len(space.query('ARC[layer=="THREAD"]')),1)
        self.assertFalse(space.query('DIMENSION'))

    def test_thread_arrays(self):
        model=project([('view',50,50),('threadGrid',0,0,2,2,15,16,'D','P','B'),
                       ('threadPolar',0,0,100,5,6,-90,.5,0)],D=8,P=1.25,B=6.8)
        sol=sketch.run(dict(model=model))
        self.assertEqual(len(sol['holes']),10)
        self.assertEqual(len(sol['output']['threads']),10)
        self.assertEqual(sol['holes'][0],[150,150,6.8])
        self.assertEqual(sol['holes'][4],[150,100,4.459])
        self.assertEqual([s[-1] for s in sol['dims'] if s[0]=='AUTO_M'],['4-M8×1.25','6-M5×0.5'])
        self.assertEqual([s[-1] for s in sol['dims'] if s[0]=='AUTO_D'],['100','6.8'])
        changed=sketch.run(dict(model=sol['model'],values={'D':10}))
        self.assertEqual(changed['holes'][0][2],8.7)
        self.assertNotIn('6.8',[s[-1] for s in changed['dims']])
        from test_dwg import check_dwg
        check_dwg(dict(solution=sol))

    def test_bad_threads(self):
        bad=project([('view',50,50),('threadHole',0,0,5,0,'B')],B=5)
        with self.assertRaises(ValueError):sketch.run(dict(model=bad))
        for op in [('threadHole',0,0,5,2,0),
                   ('threadHole',0,0,13,0,0),('threadGrid',0,0,2,1,4.5,0,5,0,0),
                   ('threadHole',147.7,0,5,0,0)]:
            with self.assertRaises(ValueError):sketch.run(dict(model=project([('view',50,50),op])))
        for ops in [[('threadHole',0,0,5,0,0),('circle',0,0,5)],
                    [('circle',0,0,5),('threadHole',0,0,5,0,0)]]:
            with self.assertRaises(ValueError):sketch.run(dict(model=project([('view',50,50),*ops])))

    def test_polar_and_tolerance(self):
        model=project([('view',50,50),('circle',0,0,'D'),('polar',0,0,'PC','H','N',-90)],
                      D=70,PC=100,H=5,N=4)
        model['tolerances']=[[150,150,70,['+0.40','+0.30']]]
        sol=sketch.run(dict(model=model))
        self.assertEqual(len(sol['holes']),5)
        self.assertEqual(sol['dims'][0][-2],['+0.40','+0.30'])
        self.assertEqual(sol['holes'][1],[150,100,5])
        for show in (True,False):
            raw=engine.create_dxf(dict(solution=sol,annotate=show))
            doc=ezdxf.read(io.StringIO(raw.decode('utf8')))
            space=doc.modelspace()
            self.assertEqual(len(space.query('CIRCLE[layer=="CONSTRUCTION"]')),int(show))
            self.assertEqual(len(space.query('CIRCLE[layer=="GEOMETRY"]')),5)
            self.assertEqual(len(space.query('DIMENSION')),3 if show else 0)
        changed=sketch.run(dict(model=sol['model'],values=dict(PC=110,D=69,N=6)))
        self.assertEqual(len(changed['holes']),7)
        self.assertEqual(changed['holes'][1],[150,95,5])
        self.assertEqual(len(changed['dims'][0]),4)
        for n in (1,4.5,99,100000):
            with self.assertRaises(ValueError):sketch.run(dict(model=model,values=dict(N=n)))

    def test_features(self):
        m=project([('view',10,10),('box',0,0,'W',70,'R',2,10,3),
                   ('slot','W/2',15,8,12),('slot','W/2',40,18,10),
                   ('dimY',0,0,0,'B',-12)],W=50,R=8,B=40)
        sol=sketch.run(dict(model=m,values=dict(W=60)))
        self.assertEqual(sol['arcs'],8)
        self.assertEqual(sol['contacts'],16)
        self.assertEqual(len(sol['model']['params']),2)
        self.assertAlmostEqual(sol['loops'][1][0][0],64)
        with self.assertRaises(ValueError):sketch.run(dict(model=m,values=dict(W=12)))

    def test_profile(self):
        m=project([('profile','L1','W','H')],W=80,H=40)
        m['drafts']['L1']=[[10,10,0],[89,10,0],[89,49,0],[10,49,0]]
        sol=sketch.run(dict(model=m))
        self.assertEqual(sol['loops'][0][2],[90,50,0])
        self.assertEqual([d[-1] for d in sol['dims']],['80','40'])

    def test_invalid_commands(self):
        for text in ('1/0','2**15','(1).__class__','F()','1e9','D[1]','MISSING','A'*110):
            with self.assertRaises(ValueError):expression(text,{},set())
        for op in [('arc',0,0,160,0,180),('circle',0,0,400),('grid',0,0,300,200,1,1,1),
                   ('line',1,1,1,1),('loop',1,1,0,2),('reuse','L1'),('run',0,0)]:
            with self.assertRaises(ValueError):sketch.run(dict(model=project([('view',50,50),op])))

    def test_images(self):
        with pymupdf.open() as doc:
            p=doc.new_page(width=70,height=50)
            p.draw_circle((20,20),10)
            pix=p.get_pixmap()
            self.assertFalse(engine.analyze(doc.tobytes(),0)['raster'])
            self.assertTrue(engine.analyze(doc.tobytes(),0,image_only=True)['raster'])
            for fmt in ('png','jpeg'):
                result=engine.analyze(pix.tobytes(fmt),0)
                self.assertTrue(result['image'] and result['raster'])
                self.assertEqual(result['lines'],[])
            with pymupdf.open() as scan:
                page=scan.new_page()
                page.insert_image(page.rect,stream=pix.tobytes())
                self.assertTrue(engine.analyze(scan.tobytes(),0)['raster'])
