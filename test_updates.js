'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const ui={updateBadge:{classList:{toggle(){}}},dialog:{open:false}};
const state={version:'1.0.0',available:false,desktop:true,auto:true};
const calls=[];
const context={
 $:key=>ui[key],esc:String,
 modal:()=>{ui.dialog.open=true;ui.releasePanel={};ui.checkRelease={};ui.autoRelease={}},
 req:async (url,body)=>{
  assert.equal(url,'/updates');
  const {action,enabled}=JSON.parse(body);calls.push(action);
  if(action==='auto')state.auto=enabled;
  if(action==='startup')Object.assign(state,{available:true,latest:'1.10.0',checked:123});
  if(action==='check')throw Error('offline');
  return {json:async()=>({...state})}
 }
};
vm.createContext(context);
vm.runInContext(fs.readFileSync('updates.js','utf8'),context);
const idle=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 await idle();
 assert.deepEqual(calls,['status','startup']);
 assert.match(ui.updateBadge.textContent,/1\.10\.0/);
 ui.updateBadge.onclick();
 const html=ui.releasePanel.innerHTML;
 assert(html.includes('https://github.com/pluto0x0/pdf2cad/releases/download/v1.10.0/CADFlow.exe'));
 assert(html.includes('/v1.10.0/CADFlow-Windows-x64.zip'));
 assert(html.includes('/tag/v1.10.0'));
 assert.equal(context.releaseLink('bad/../url'),'https://github.com/pluto0x0/pdf2cad/releases/latest');
 await ui.autoRelease.onchange({target:{checked:false}});
 assert.equal(state.auto,false);
 await ui.checkRelease.onclick();
 assert.match(ui.releasePanel.innerHTML,/检查未完成/);
 assert.match(context.updatePanel({...state,available:false,latest:state.version},false,false),/已是最新/);
 console.log('Update UI OK');
})().catch(e=>{console.error(e);process.exitCode=1});
