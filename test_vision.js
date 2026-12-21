'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const st={scale:1},points=[];
const env={st,console,point:i=>points[i],mid:(a,b)=>a.map((x,i)=>(x+b[i])/2),dist:(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),
 requestData:(_,rows)=>({rows}),assess:(r,a)=>({...r,...a})};
vm.createContext(env);vm.runInContext(fs.readFileSync('vision.js','utf8'),env);
const {vPatterns,vLocal,vIndex,vSchedule,vReviewBatch,vAssess}=env;
for(let j=0;j<25;j++)for(let i=0;i<40;i++)points.push([i*10,j*9,6]);
const members=points.map((p,circle)=>({circle,box:[...p.slice(0,2),...p.slice(0,2)]}));
const groups=vPatterns(members);
assert.equal(groups.length,1);assert.equal(groups[0].kind,'grid');
assert.equal(groups[0].nx,40);assert.equal(groups[0].ny,25);
assert.equal(vPatterns(members.slice(1)).length,0);
assert.equal(vPatterns(members.slice(0,10))[0].kind,'linear');
assert.equal(vIndex(members)([10,9,30,18]).length,6);
const polar=Array.from({length:8},(_,j)=>({circle:points.push([50*Math.cos(Math.PI*j/4),50*Math.sin(Math.PI*j/4),8])-1}));
assert.equal(vPatterns(polar)[0].kind,'polar');
const r={id:'B874',key:'12',bind:true,points:{C876:[0,1],V37_123:[3,4]},geometry:{C876:{},V37_123:{}},selected:'C876~V37_123',candidates:[{id:'C876~V37_123'}]};
const short=vLocal(r,0);
assert.equal(short.local.selected,'C1~V1');assert.equal(short.map.V1,'V37_123');
const controller=new AbortController();
(async()=>{
 let calls=0;
 env.vFetch=async body=>{calls++;return {items:body.rows.map(r=>({id:r.id,action:'bind',value:'C1~V1'}))}};
 const rows=Array.from({length:241},(_,i)=>({...r,id:'B'+(i+1)}));
 const report=await vSchedule({controller},{},rows,'demo',()=>true,()=>{});
 assert.equal(calls,41);assert.equal(report.results.length,241);
 assert.ok(report.results.every((r,i)=>r.id==='B'+(i+1)&&r.value==='C876~V37_123'));
 env.vFetch=async()=>({items:[{id:'B1',action:'bind',value:'C3~V1'}]});
 assert.equal((await vReviewBatch({},[r],'demo',controller.signal)).items[0].action,'check');
 const arc={feature:'A',id:'A90',active:false,safe:true,facts:{tangentErrorDeg:[1,1]}};
 env.vNearby=()=>[];
 env.vEvidence=(src,rows,model,tool)=>({tool});
 env.vFetch=async body=>({items:[body.tool?{id:'A1',action:'classify',value:'fillet'}:{id:'A1',action:'inspect',value:'neighbors'}]});
 const result=(await vReviewBatch({},[arc],'demo',controller.signal)).items[0];
 assert.equal(result.tool,'neighbors');assert.equal(result.effect,'arc');
 assert.ok(!vAssess({...arc,safe:false},{action:'classify',value:'arc'},'demo').effect);
 console.log('Vision OK: 1000 holes, 241 reviews in 41 batches, short ID mapping, bounded query and fit guard')
})().catch(e=>{console.error(e);process.exitCode=1})
