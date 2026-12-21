'use strict';
// Keep the release host and filenames local. Never open arbitrary API-provided URLs.
const releaseBase='https://github.com/pluto0x0/pdf2cad/releases/';
function releaseLink(version,file=''){
 if(!/^\d+\.\d+\.\d+$/.test(version))return releaseBase+'latest';
 return releaseBase+(file?'download/v'+version+'/'+file:'tag/v'+version)
}
function updatePanel(state,pending,error){
 const text=error?'检查未完成，请稍后重试或查看 GitHub 发布页。':
  pending?'正在检查更新…':state.available?'可更新到 v'+state.latest:
  !state.checked?'检查 GitHub 上的最新稳定版。':!state.latest?'暂未发布稳定版。':
  state.version===state.latest?'当前已是最新稳定版。':'当前版本高于最新稳定版。';
 const link=(href,label,css='link')=>'<a target="_blank" rel="noopener noreferrer" class="'+css+'" href="'+esc(href)+'">'+label+'</a>';
 const latest=state.available?state.latest:null;
 const downloads=latest?'<div class="releaseActions">'+
   link(releaseLink(latest,'CADFlow.exe'),'下载新版 EXE','btn blue')+
   link(releaseLink(latest,'CADFlow-Windows-x64.zip'),'便携 ZIP','btn')+
   '</div><p>通过系统浏览器下载。请先保存工程并退出旧版，再运行新版。便携版请解压到新目录。</p>':'';
 return '<div class="releaseBox"><b>CADFlow '+(state.version?'v'+esc(state.version):'')+'</b>'+
  '<p role="status">'+esc(text)+'</p>'+downloads+
  '<div class="releaseActions"><button class="btn" id="checkRelease" '+(pending?'disabled':'')+'>检查更新</button>'+
  link(releaseLink(latest),'查看发布说明 ↗')+'</div>'+
  (state.desktop?'<label class="option"><input id="autoRelease" type="checkbox" '+(state.auto?'checked ':'')+(pending?'disabled':'')+'>启动时自动检查，每天最多一次</label>':'')+
  '<p>检查仅访问 GitHub 公开版本信息，不上传图纸。不会自动安装或重启。</p></div>'
}

async function initUpdates(){
 const badge=$('updateBadge');
 let state={},pending=false,error=false;
 function paint(){
  badge.textContent=state.available?'新版 v'+state.latest:state.version?'v'+state.version+' · 检查更新':'检查更新';
  badge.classList.toggle('available',!!state.available);
  if(!$('releasePanel')||!$('dialog').open)return;
  $('releasePanel').innerHTML=updatePanel(state,pending,error);
  $('checkRelease').onclick=()=>run('check');
  if($('autoRelease'))$('autoRelease').onchange=e=>run('auto',e.target.checked)
 }
 async function run(action,enabled){
  if(pending)return;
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
 await run('status');
 if(state.auto)await run('startup')
}
initUpdates();
