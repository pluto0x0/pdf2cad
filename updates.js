'use strict';
// Keep the release host and filenames local. Never open arbitrary API-provided URLs.
const releaseBase='https://github.com/pluto0x0/pdf2cad/releases/';
function releaseLink(version,file=''){
 if(!/^\d+\.\d+\.\d+$/.test(version))return releaseBase+'latest';
 return releaseBase+(file?'download/v'+version+'/'+file:'tag/v'+version)
}
function installPanel(job){
 const action=(id,label,style='')=>'<button class="btn '+style+'" id="'+id+'">'+label+'</button>';
 const cancel=action('cancelUpdate','取消下载');
 const note=job.error?'<p role="alert" class="releaseError">'+esc(job.error)+'</p>':'';
 if(job.phase==='installing')return '<p role="status">正在替换程序并重启…</p>';
 if(job.phase==='ready')return note+'<p>下载完成，已通过 SHA-256 校验。请先保存工程，重启后将关闭当前图纸。</p>'+
  '<div class="releaseActions">'+action('installUpdate','重启并更新','blue')+action('laterUpdate','稍后重启')+'</div>';
 if(job.phase==='downloading')return '<div class="releaseProgress" role="status">'+
  '<progress max="100" value="'+job.percent+'" aria-label="下载进度"></progress>'+
  (job.percent===100?'正在校验…':job.percent+'%')+'</div><div class="releaseActions">'+cancel+
  '<span>关闭面板后继续下载</span></div>';
 return note+'<div class="releaseActions">'+action('downloadUpdate',job.error?'重新下载':'下载更新','blue')+
  '<span>在应用内下载，确认重启后替换原 EXE。</span></div>'
}
function updatePanel(state,pending,error,job=null){
 const text=error?'检查未完成，请稍后重试或查看 GitHub 发布页。':
  pending?'正在检查更新…':state.available?'可更新到 v'+state.latest:
  !state.checked?'检查 GitHub 上的最新稳定版。':!state.latest?'暂未发布稳定版。':
  state.version===state.latest?'当前已是最新稳定版。':'当前版本高于最新稳定版。';
 const link=(href,label,css='link')=>'<a target="_blank" rel="noopener noreferrer" class="'+css+'" href="'+esc(href)+'">'+label+'</a>';
 const latest=job?.version||(state.available?state.latest:null);
 const active=job&&['downloading','ready','installing'].includes(job.phase);
 const disabled=pending||active?'disabled':'';
 const downloads=latest&&job&&!pending?installPanel(job):latest&&!job?'<div class="releaseActions">'+
   link(releaseLink(latest,'CADFlow.exe'),'下载新版 EXE','btn blue')+
   link(releaseLink(latest,'CADFlow-Windows-x64.zip'),'便携 ZIP','btn')+
   '</div><p>通过系统浏览器下载。请先保存工程并退出旧版，再运行新版。便携版请解压到新目录。</p>':'';
 return '<div class="releaseBox"><b>CADFlow '+(state.version?'v'+esc(state.version):'')+'</b>'+
  '<p role="status">'+esc(active?'更新到 v'+latest:text)+'</p>'+downloads+
  '<div class="releaseActions"><button class="btn" id="checkRelease" '+disabled+'>检查更新</button>'+
  link(releaseLink(latest),'查看发布说明 ↗')+'</div>'+
  (state.desktop?'<label class="option"><input id="autoRelease" type="checkbox" '+(state.auto?'checked ':'')+disabled+'>启动时自动检查，每天最多一次</label>':'')+
  '<p>检查仅访问 GitHub 公开版本信息，不上传图纸。确认前不会安装或重启。</p></div>'
}

async function initUpdates(){
 const badge=$('updateBadge');
 let state={},pending=false,error=false;
 const bridge=globalThis.cadflowUpdater&&globalThis.chrome?.webview;
 let job=bridge?{phase:'idle'}:null;
 function send(command,phase){
  const version=job.version||state.latest;
  job={version,phase,percent:0};paint();
  try{bridge.postMessage('update:'+command+':'+version)}
  catch{job={phase:'error',error:'更新服务不可用，请重启应用。'};paint()}
 }
 function install(){
  if(busy||quickJob||aiTask){
   job.error='请等待当前任务完成或停止处理后再更新。';paint();return
  }
  if((D||docFile||Object.values(states).some(s=>s.dirty))&&
     !confirm('重启将关闭当前图纸，未保存的编辑会丢失。已保存所需文件并继续更新吗？'))return;
  send('install','installing')
 }
 function paint(){
  badge.textContent=state.available?'新版 v'+state.latest:state.version?'v'+state.version+' · 检查更新':'检查更新';
  badge.classList.toggle('available',!!state.available);
  if(job?.phase==='downloading')badge.textContent='下载更新 '+job.percent+'%';
  if(job?.phase==='ready')badge.textContent='重启并更新';
  if(job?.phase==='error')badge.textContent='更新失败 · 重试';
  if(!$('releasePanel')||!$('dialog').open)return;
  $('releasePanel').innerHTML=updatePanel(state,pending,error,job);
  if($('downloadUpdate'))$('downloadUpdate').onclick=()=>send('download','downloading');
  if($('cancelUpdate'))$('cancelUpdate').onclick=()=>bridge.postMessage('update:cancel');
  if($('installUpdate'))$('installUpdate').onclick=install;
  if($('laterUpdate'))$('laterUpdate').onclick=()=>$('dialog').close();
  $('checkRelease').onclick=()=>run('check');
  if($('autoRelease'))$('autoRelease').onchange=e=>run('auto',e.target.checked)
 }
 async function run(action,enabled){
  if(pending||['downloading','ready','installing'].includes(job?.phase))return;
  if(job)job={phase:'idle'};
  pending=true;error=false;paint();
  try{
   state=await (await req('/updates',JSON.stringify({action,enabled}))).json()
  }catch{error=true}
  finally{pending=false;paint()}
 }
 badge.onclick=()=>{
  modal('版本更新','<div id="releasePanel"></div>');
  paint();
  if(!state.available)run('check')
 };
 if(bridge)bridge.addEventListener('message',({data})=>{
  if(data?.type!=='update')return;
  if(data.phase==='downloading'&&job?.phase==='downloading'&&$('releasePanel')&&$('dialog').open&&data.percent<100){
   const bar=$('releasePanel').querySelector?.('progress');
   if(bar){
    job=data;bar.value=data.percent;bar.nextSibling.textContent=data.percent+'%';
    badge.textContent='下载更新 '+data.percent+'%';return
   }
  }
  job=data;paint()
 });
 await run('status');
 if(globalThis.cadflowDesktop)globalThis.chrome?.webview?.postMessage('cadflow:ready');
 if(state.auto)await run('startup')
}
initUpdates();
