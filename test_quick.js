'use strict';
// Offline checks for the automatic page controller, including partial failures.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync('quick.js','utf8');
const st={scale:1};
const feature={id:'C1',fs:[{i:0}],ok:true,value:20,score:.1};
const ref={key:'1',target:20,pick:feature,opts:[feature],stamp:'stable'};
const fake={aiEnabled:()=>true,accountHeaders:()=>({}),modelNames:{},assert,AbortController,console,st,work:{bindings:[ref],exportShapes:[1],ids:[1]},D:{page:0},sel:-1,selM:-1,selG:-1,pick1:-1,aiModel:'gpt-6-sol',aiModels:[],
 askSolver:async()=>({report:[{key:'1',status:'drive'}]}),sketchStamp:()=>'a',reviewStamp:()=>'a',fit(){},panel(){},draw(){},rebuild(){},
 activeSketch:()=>!!st.solution,candidates:()=>({rows:[{id:'D1',key:'x'}],groups:[]}),
 associationRows:()=>[{id:'B1',key:'1',bind:true,points:{C1:[0,0]},geometry:{C1:{}},selected:'C1',candidates:[{id:'C1'}]}],sourceImage:async()=>({}),
 requestData:(_,batch)=>({id:batch[0].id}),graphInput:()=>({}),assess:(r,v)=>({...r,...v}),
 fetch:async(url,opts)=>({ok:true,json:async()=>url==='/models'?{models:['gpt-6-sol']}:{summary:'ok',items:[JSON.parse(opts.body).id==='D1'?
 {id:'D1',action:'read',value:'3',old:'',pair:[[0,0],[0,3.01]],change:true,state:'pending'}:
 {id:'B1',action:'keep',state:'same'}]}}),dist:(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])};
vm.createContext(fake);
assert.equal(vm.runInNewContext(src+'\npreferences.dsl'),true);
vm.runInContext(fs.readFileSync('vision.js','utf8')+'\nvModel=()=>({features:[]});\n'+src+'\nrenderQuick=()=>{};',fake);
(async()=>{
 const {safeBinding,safeRead,checkImprovement,launchQuick}=fake;
 const sent=[],selector={},label={};
 fake.req=(path,data)=>{assert.equal(path,'/export');sent.push(JSON.parse(data))};
 fake.$$=sel=>[sel==='[data-cad-label]'?label:selector];
 fake.cadExport({shapes:[]},false,'dxf');
 assert.equal(sent[0].cadVersion,'R2007');
 for(const v of ['R2010','R2013','R2007']){
  fake.setCadVersion(v);
  assert.equal(selector.value,v);assert.equal(label.textContent,v);
  assert(fake.cadVersionSelector().includes('value="'+v+'" selected'));
  fake.cadExport({sketch:{}},true,'dwg');
  assert.deepEqual(sent.at(-1),{sketch:{},poly:true,dwg:true,cadVersion:v});
 }
 fake.setCadVersion('R2018');
 assert.equal(selector.value,'R2007');
 delete fake.$$;delete fake.req;
 assert.equal(safeRead({pair:[[0,0],[20,0]],old:'20±0.1',change:true,value:'20'},1),false);
 assert.equal(safeRead({pair:[[0,0],[20,0]],old:'',change:true,value:'200'},1),false);
 const row={key:'1',stamp:'stable',action:'bind',value:'C1'};
 assert(safeBinding(row,{...ref,pick:null}));
 assert(!safeBinding({...row,value:'C123'},ref));
 assert(!safeBinding({...row,action:'detach'},ref));
 assert(!safeBinding({...row,stamp:'outdated'},ref));
 assert.throws(()=>checkImprovement({report:[{key:'1',status:'drive'}]},{report:[]}));
 await launchQuick();
 assert.equal(st.manual.x,'3');
 assert.equal(st.ai.rows.find(r=>r.id==='D1').state,'yes');
 assert.equal(st.solution.report[0].key,'1');
 delete st.manual;delete st.ai;delete st.aiLabels;
 let calls=0;const valid=fake.askSolver;
 fake.askSolver=async()=>{if(calls++)throw Error('conflict');return valid()};
 await launchQuick();
 assert(!st.manual);assert.equal(st.ai.rows.find(r=>r.id==='D1').state,'pending');
 assert.equal(st.solution.report[0].key,'1');
 fake.askSolver=valid;fake.fetch=async()=>{throw Error('offline')};
 await launchQuick();assert(st.quick.warning&&st.solution);
 let release;fake.fetch=()=>new Promise(r=>{release=r});
 const task=launchQuick();await new Promise(setImmediate);fake.skipQuick();
 release({ok:true,json:async()=>({models:['test']})});await task;
 assert.match(st.quick.message,/已跳过/);
 assert.equal(st.solution.report[0].key,'1');
 // Account change during local solving must not send the drawing to another provider.
 let finishSolver;
 fake.askSolver=()=>new Promise(resolve=>{finishSolver=resolve});
 fake.fetch=()=>{throw Error('unexpected network request')};
 const solving=launchQuick();
 vm.runInContext('quickJob.accountChanged=true',fake);
 finishSolver({report:[{key:'local',status:'drive'}]});
 await solving;
 assert.equal(st.solution.report[0].key,'local');
 assert.match(st.quick.message,/账户已切换/);
 console.log('Quick mode OK: accept, invalid candidate, rollback, offline and cancel');
})().catch(e=>{console.error(e);process.exitCode=1});


// A survey may supplement a missing reading, never invent an unmatched object.
{
 const review=fs.readFileSync('review.js','utf8');
 const env={D:{owners:{h:2}},work:{suggestion:1},st:{scale:1},dist:fake.dist,mid:(a,b)=>a.map((v,i)=>(v+b[i])/2),fmt:n=>n};
 vm.createContext(env);vm.runInContext(review,env);
 const row={key:'a',id:'D1',old:'',pair:[[20,50],[40,50]],action:'check'};
 const survey={status:'clean',summary:'',spots:[{axis:'X',x:30,y:50,value:'20'}]};
 assert.equal(env.reconcileSurvey(survey,[0,0,100,100],[row],'test').state,'same');
 assert.equal(row.action,'read');assert.equal(row.value,'20');
 assert.equal(env.reconcileSurvey(survey,[0,0,100,100],[],'test').state,'pending');
 assert.equal(env.reconcileSurvey({...survey,spots:[]},[0,0,100,100],[row],'test').state,'pending');
 const conflict={...row,change:true,value:'21'};
 assert.equal(env.reconcileSurvey(survey,[0,0,100,100],[conflict],'test').state,'pending');
 assert.ok(conflict.risk);
}
