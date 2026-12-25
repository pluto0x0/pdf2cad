'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const app={esc:s=>s.replaceAll('<','&lt;')};
vm.createContext(app);
vm.runInContext(fs.readFileSync('design.js','utf8'),app);
const sol=()=>({
 audit:{probes:['W'],risks:[],rewrites:[],hints:[]},
 holes:[[0,0,5],[0,0,10]],loops:[],dims:[],
 model:{plan:{params:[],ops:[{tool:'circle'},{tool:'circle',detail:{kind:'counterbore',depth:7,outer:10}}]}}
});
const draft=sol(),after=sol();
assert(app.retainDesign(draft,after));
after.audit.risks.push('W 试算异常 <test>');
assert(!app.retainDesign(draft,after));
assert(app.auditReport(after.audit).includes('&lt;test>'));
assert(app.auditReport(after.audit).includes('<details open>'));
assert.equal(app.auditReport({risks:4}),'');
after.audit.risks=[];
delete after.model.plan.ops[1].detail;
assert(!app.retainDesign(draft,after));
delete draft.audit;
delete after.audit;
assert(app.retainDesign(draft,after));

// Exercise the page controller without calling a model or changing a real project.
async function convert(mode){
 const calls=[],st={},ctx={
  st,D:{},picking:false,quickJob:null,AbortController,aiModel:'m',aiModels:[],modelNames:{},
  preferences:{dsl:mode!=='manual',draft:true,check:true},
  aiEnabled:()=>true,activeSketch:()=>false,aiDestination:()=>'',accountHeaders:()=>({}),
  sourceImage:async()=>({x:1,y:2,w:100,h:60}),designImage:()=>'original',designPreview:()=>'preview',
  quickStatus(){},installGraph(s){st.solution=s},setView(){},fit(){},panel(){},draw(){},hasGeometry:()=>false,
  designDraft:(src,dsl)=>({hints:{dsl},drafts:{},references:dsl?{D1:[1,'1']}:{} }),
  fetch:async(url,options)=>{
   if(url==='/models')return {ok:true,json:async()=>({models:['m']})};
   const b=JSON.parse(options.body);
   assert.equal(b.images[0],'original');
   assert.equal(b.hints.dsl,b.dsl);
   calls.push((b.dsl?'dsl/':'json/')+b.phase);
   if(b.phase==='plan')assert.equal(b.previous,undefined);
   if(mode==='offline'&&b.phase==='repair')throw Error('offline');
   if(mode==='invalid'&&b.dsl)return {ok:false,status:422,json:async()=>({error:'invalid'})};
   if(b.phase==='check')assert.equal(!!b.previous.program,b.dsl);
   return {ok:true,json:async()=>b.phase==='check'?{verdict:'pass',findings:[]}:b.dsl?{program:'test'}:{ops:[]}}
  },
  askSolver:async({audit,model})=>{
   assert.equal(!!model.references.D1,audit);
   if(mode==='cancel')ctx.quickJob=null;
   if(mode==='fail'||(audit&&mode!=='success'))throw Error('solver failed');
   return {model,holes:[]}
  }
 };
 vm.createContext(ctx);
 const mocks={designImage:ctx.designImage,designPreview:ctx.designPreview,designDraft:ctx.designDraft};
 vm.runInContext(fs.readFileSync('design.js','utf8'),ctx);
 Object.assign(ctx,mocks);
 await ctx.launchDesign();
 assert.equal(ctx.preferences.dsl,mode!=='manual');
 return {st,calls}
}
(async()=>{
 const fallback=await convert('fallback');
 assert.deepEqual(fallback.calls,['dsl/plan','dsl/repair','json/plan','json/check']);
 assert.match(fallback.st.solution.model.review.findings[0],/回退到 JSON/);
 assert.deepEqual((await convert('success')).calls,['dsl/plan','dsl/check']);
 assert.deepEqual((await convert('manual')).calls,['json/plan','json/check']);
 assert.deepEqual((await convert('invalid')).calls,['dsl/plan','json/plan','json/check']);
 assert.deepEqual((await convert('offline')).calls,['dsl/plan','dsl/repair']);
 assert.deepEqual((await convert('cancel')).calls,['dsl/plan']);
 assert.deepEqual((await convert('fail')).calls,['dsl/plan','dsl/repair','json/plan','json/repair']);
 console.log('DSL review, fallback, manual JSON, network failure and cancellation OK')
})().catch(e=>{console.error(e);process.exitCode=1});
