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
 // Single-file desktop bridge: only a version may leave the UI.
 const sent=[];
 let receive;
 const desktop={...context,cadflowUpdater:true,cadflowDesktop:true,
  chrome:{webview:{postMessage:v=>sent.push(v),addEventListener:(type,fn)=>{assert.equal(type,'message');receive=fn}}},
  states:{},D:null,docFile:null,busy:false,aiTask:null,quickJob:null,
  confirm:()=>false};
 const send=(phase,extra={})=>receive({data:{type:'update',phase,version:state.latest,...extra}});
 state.auto=true;
 ui.dialog.open=false;
 for(const id of ['downloadUpdate','cancelUpdate','installUpdate','laterUpdate'])ui[id]={};
 vm.createContext(desktop);
 vm.runInContext(fs.readFileSync('updates.js','utf8'),desktop);
 await idle();
 ui.updateBadge.onclick();
 assert.match(ui.releasePanel.innerHTML,/下载更新/);
 assert(!ui.releasePanel.innerHTML.includes('/download/'));
 ui.downloadUpdate.onclick();
 assert.deepEqual(sent,['cadflow:ready','update:download:1.10.0']);
 send('downloading',{percent:68});
 assert.match(ui.releasePanel.innerHTML,/68%/);
 ui.cancelUpdate.onclick();
 assert.equal(sent.at(-1),'update:cancel');
 send('idle',{version:''});
 ui.downloadUpdate.onclick();
 send('error',{error:'文件校验失败'});
 assert.match(ui.releasePanel.innerHTML,/文件校验失败/);
 ui.downloadUpdate.onclick();
 ui.dialog.open=false;
 send('ready');
 assert.equal(ui.dialog.open,false);
 assert.equal(ui.updateBadge.textContent,'重启并更新');
 ui.updateBadge.onclick();
 desktop.quickJob={};
 ui.installUpdate.onclick();
 assert.match(ui.releasePanel.innerHTML,/等待当前任务完成/);
 desktop.quickJob=null;
 desktop.D={};
 ui.installUpdate.onclick();
 assert.equal(sent.at(-1),'update:download:1.10.0');
 desktop.confirm=()=>true;
 ui.installUpdate.onclick();
 assert.equal(sent.at(-1),'update:install:1.10.0');
 assert.match(ui.releasePanel.innerHTML,/正在替换/);
 console.log('Update UI OK');
})().catch(e=>{console.error(e);process.exitCode=1});
