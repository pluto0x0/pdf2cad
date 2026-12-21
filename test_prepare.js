const fs=require('fs'),assert=require('node:assert/strict'),app=fs.readFileSync('./app.js','utf8'),solver=fs.readFileSync('./solver.js','utf8');
const fmt=(n,d=4)=>+n.toFixed(d),dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
let sel=-1,selM=-1,selG=-1,pick1=-1,work,measureMode='';
for(const name of process.argv.slice(2)){
 const D=JSON.parse(fs.readFileSync(name+'.json'));let st={enabled:D.layers.map(()=>true),scale:1,eps:.1,repair:false,fill:true,text:false,region:null,min:0,edits:{},dims:[],dirty:false};
 const program=app.slice(app.indexOf('function classifyPaper'),app.indexOf('function fit()'))+app.slice(app.indexOf('function sizeMM'),app.indexOf('function setView'))+app.slice(app.indexOf('function payload'),app.indexOf('function reviewGaps'));
 eval(program+fs.readFileSync('./vision.js','utf8')+fs.readFileSync('./associations.js','utf8')+solver+String.raw`
 findRoundPaths(D);st.fitCircles=true;rebuild();
 if(D.owners.objects.size){st.repair=true;st.tangent=true;rebuild()}
 if(work.scaleCount>=3&&work.scaleCount>=work.pairs*.7&&Math.abs(work.suggestion-1)>.001){
  st.scale=work.suggestion;st.eps=Math.max(.1,.069*st.scale);rebuild()
 }
 const scale=st.scale;
 const aiKey=p=>JSON.stringify(p);
 const model=vModel();
 assert.equal(new Set(model.items.map(t=>t.uid)).size,model.items.length);
 if(/(?:^|[\\/])test5$/.test(name)){
  assert.equal(model.totals.V,4);assert.equal(model.totals.P,0);
  assert.ok(model.features.filter(r=>r.feature==='A').every(r=>!r.active&&!r.safe));
 }
 if(/(?:^|[\\/])test2$/.test(name)){
  const groups=model.features.filter(r=>r.feature==='P');
  assert.equal(model.totals.V,2);assert.equal(groups.length,3);
  assert.ok(model.features.filter(r=>r.feature==='A').every(r=>r.active&&r.strokes.length===70));
  assert.deepEqual(groups.map(g=>g.ids.length).sort(),[4,6,6]);
  for(const g of groups)assert.ok(vApply({...g,effect:'array'}));
  const axes=[...work.bins.values()].find(g=>g.local?.startsWith('axis/'));
  assert.equal(axes.edges.length,2);
  st.hidden={[axes.key]:true};rebuild();
  fs.writeFileSync(name+'-patterns.json',JSON.stringify({graph:graphInput()}));
  delete st.arrayDecisions;delete st.hidden;rebuild()
 }

 fs.writeFileSync(name+'-graph.json',JSON.stringify({graph:graphInput(),scale}));
 const layered=payload(false,false);
 if(/(?:^|[\\/])test$/.test(name)){
  const d=D.owners.diameters.find(d=>d.rim&&d.target===139);
  assert.ok(d&&work.ids.includes(d.i));
  assert.ok(work.ids.every(i=>D.circles[i][2]<2||i===d.i),'Title block circle leaked into the part');
  assert.equal(point(d.i)[2]*scale,139);
  assert.deepEqual(d.tol,['+0.40','+0.30']);
  const holeKey=String(d.owner.id)+'D'+d.i;
  changeBinding(holeKey,null);
  assert.ok(Math.abs(point(d.i)[2]*scale-138.7935)<.001);
  assert.deepEqual(graphInput().rows.find(r=>r.key===holeKey).refs,[]);
  changeBinding(holeKey,'');
  const b17=work.bindings.find(r=>r.label==='37.72');
  changeBinding(b17.key,'C5~V2_9');
  assert.deepEqual(graphInput().rows.find(r=>r.key===b17.key).refs,['C5','V2_9']);
  changeBinding(b17.key,'C5~C11','AI 复核后采纳');
  assert.deepEqual(graphInput().rows.find(r=>r.key===b17.key).refs,['C5','C11']);
  changeBinding(b17.key,'');
  st.measuredOnly=true;rebuild();
  assert.ok(Math.abs(point(d.i)[2]*scale-138.7935)<.001);
  assert.equal(payload(false,false).dims.find(z=>z[0]==='AUTO_D').length,4);
  delete st.measuredOnly;rebuild();
  assert.deepEqual(payload(false,false),layered);
 }
 const kept=new Set(work.lines.map(e=>e.id));
 for(let id of D.owners.claims.keys())assert.ok(!kept.has(id),'An annotation edge leaked into GEOMETRY: '+id);
 if(/(?:^|[\\/])test5$/.test(name)){
  assert.equal(work.cycles,4);assert.equal(work.open,0);
  assert.equal(work.pairs,9);assert.equal(work.native.length,9);
  assert.equal(work.lines.length,168);
  // Independent ground truth from the sample's original PDF path order.
  const ids=D.linePaths.map((p,i)=>p<42||p>=492&&p<=505?i:-1).filter(i=>i>=0);
  const undirected=i=>[D.lines[i].slice(0,2).join(','),D.lines[i].slice(2,4).join(',')].sort().join('|');
  assert.deepEqual(new Set([...kept].map(undirected)),new Set(ids.map(undirected)));
  for(const {m} of work.native){
   assert.equal(m.owner.arrows.size,6);
   assert.ok(m.owner.axis.size>3&&m.owner.glyphs.size&&m.owner.witness.size>=6)
  }
 }
 const example=work.native.find(z=>z.m.label==='204');
 if(example){
  const d=example.m.owner;
  assert.deepEqual([d.arrows.size,d.axis.size,d.witness.size,d.glyphs.size],[6,1,2,20]);
  st.omitDim={[d.id]:true};rebuild();
  assert.equal(work.native.length,18);assert.deepEqual(payload(false,false).shapes,layered.shapes);
  delete st.omitDim;rebuild()
 }
 st.noNative=true;const bare=payload(false,false);delete st.noNative;
 assert.equal(bare.dims.length,0);assert.deepEqual(bare.shapes,layered.shapes);
 assert.deepEqual(bare.circles,layered.circles);
 fs.writeFileSync(name+'-layered.json',JSON.stringify(layered));
 const sources=work.native.map(({m})=>{const o=m.owner;return {label:m.label,id:o.id,arrows:[...o.arrows],lines:[...o.axis],witness:[...o.witness],glyphs:[...o.glyphs],features:o.features}});
 fs.writeFileSync(name+'-sources.json',JSON.stringify(sources,null,2));
 let input=prepareInput(scale);
 fs.writeFileSync(name+'-in.json',JSON.stringify({scale,input,pairs:work.pairs,read:work.pairs-work.unread.length}));
 console.log('layered',work.native.length,'dimensions,',work.ids.length,'circles');
 `)
}
