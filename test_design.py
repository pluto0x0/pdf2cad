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
