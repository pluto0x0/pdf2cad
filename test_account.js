'use strict';
// Simulate fetch implementations that finish even after cancellation.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const requests=[],listeners={},states={0:{},1:{}};
const env={
 window:{addEventListener:(event,fn)=>{listeners[event]=fn}},
 AbortController,quickJob:null,step:4,D:{},states,st:states[0],
 panel(){},ic:()=>'',esc:String,$:()=>({classList:{toggle(){}}}),
 fetch:(url,options)=>new Promise((resolve,reject)=>{
  requests.push({url,session:options.headers['X-CADFlow-Session'],signal:options.signal,
   finish:(data,ok=true)=>resolve({ok,json:async()=>data}),reject})
 })
};
vm.createContext(env);
const run=code=>vm.runInContext(code,env);
for(const file of ['review.js','account.js'])run(fs.readFileSync(file,'utf8'));
const account=(active,session)=>({active,session,accounts:[{id:'plan',plan:true}]});
const select=(active,session)=>env.updateAccount(account(active,session));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const models=slug=>({models:[slug],names:{[slug]:'Model '+slug}});

(async()=>{
 select('local','a');
 select('plan','b');
 assert.deepEqual(requests.map(r=>r.session),['a','b'],'new session should start its own request immediately');
 assert(requests[0].signal.aborted);
 requests[0].finish({error:'8317 unavailable'},false);
 await flush();
 assert.equal(run('aiNetwork'),'');
 env.refreshModels();
 assert.equal(requests.length,2,'stale finally must not unlock the current request');
 requests[1].finish(models('plan-model'));
 await flush();
 assert.equal(run('aiModel'),'plan-model');
 assert.equal(run('modelNames[aiModel]'),'Model plan-model');

 // Returning to the same account still creates a fresh session.
 select('local','c');
 select('plan','d');
 select('plan','e');
 assert.deepEqual(requests.slice(2).map(r=>r.session),['c','d','e']);
 requests[4].finish(models('current'));
 await flush();
 requests[3].finish(models('old-plan'));
 requests[2].reject(new Error('stale network failure'));
 await flush();
 assert.equal(run('aiModel'),'current');
 assert.equal(run('aiModels.join()'),'current');
 assert.equal(run('aiNetwork'),'');
 assert.equal(run('modelNames[aiModel]'),'Model current');

 // Current errors must be visible, and a retry must still work.
 env.refreshModels();
 requests[5].finish({error:'real error'},false);
 await flush();
 assert.equal(run('aiNetwork'),'real error');
 env.refreshModels();
 requests[6].finish(models('retry'));
 await flush();
 assert.equal(run('aiNetwork'),'');
 assert.equal(run('aiModel'),'retry');

 // Switching outside the review page must also invalidate outstanding work.
 env.refreshModels();
 env.step=2;
 states[0].reviewError='previous account';
 states[1].reviewError='previous account';
 states[1].quick={reason:'solver failed'};
 select('local','f');
 assert(requests[7].signal.aborted);
 assert.equal(requests.length,8);
 requests[7].finish(models('stale'));
 await flush();
 assert.equal(run('aiModel'),'gpt-6.2-sol');
 assert(!states[0].reviewError&&!states[1].reviewError);
 assert.equal(states[1].quick.reason,'solver failed');
 // A pending focus check must not undo a selection that finished meanwhile.
 const status=listeners.focus();
 assert.equal(requests[8].url,'/account');
 select('plan','g');
 requests[8].finish(account('local','f'));
 await status;
 assert.equal(run('accountState.session'),'g');
 assert.equal(run('aiDestination()'),'ChatGPT 套餐');

 // Change accounts after response headers but before the body is decoded.
 env.step=4;
 env.refreshModels();
 let body;
 requests[9].finish(new Promise(resolve=>{body=resolve}));
 await flush();
 select('local','h');
 requests[10].finish({error:'current failure'},false);
 await flush();
 body(models('stale'));
 await flush();
 assert.equal(run('aiNetwork'),'current failure');
 assert.equal(run('aiModel'),'gpt-6.2-sol');
 // Only the active session can publish a diagnostic report, even when the
 // previous check completes after the user has changed accounts.
 Object.assign(env,{setTimeout,clearTimeout,step:0});
 run('paintDiagnostic=()=>{}');
 select('plan','i');
 const testing=env.testGPT();
 assert.equal(requests[11].url,'/diagnostics');
 assert.equal(requests[11].session,'i');
 await env.testGPT();
 assert.equal(requests.length,12);
 select('local','j');
 requests[11].finish({ok:true,duration:100,summary:'ok',report:'previous account'});
 await testing;
 assert.equal(run('diagnosticResult'),null);
 const retry=env.testGPT();
 requests[12].finish({ok:false,duration:50,summary:'401',report:'local error'});
 await retry;
 assert.equal(run('diagnosticResult.report'),'local error');
 select('off','k');
 await env.testGPT();
 assert.equal(requests.length,13);
 assert.equal(run('diagnosticResult'),null);
 console.log('Account switch OK: stale errors, late success, retry and session refresh');
})().catch(e=>{console.error(e);process.exitCode=1});
