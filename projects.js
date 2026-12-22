'use strict';
// Save the immutable input once. Only page state, never account or connection
// credentials, belongs in the editable snapshot.
let currentProject=null,projectRows=[],historyRead=0,saveTimer,saveQueue=Promise.resolve();
let railHidden=false,railOverlay=false;
const projectRequest=async(action,body={})=>(await req('/projects',JSON.stringify({...body,action}))).json();
const projectLabel=row=>row.name.replace(/(?:\.cadflow)?\.(pdf|json|png|jpe?g)$/i,'')||row.name;
function historyStatus(message,error=false){
 const el=$('historyStatus');
 el.innerHTML=ic(error?'triangle-alert':'check-circle')+'<span>'+esc(message)+'</span>';
 el.classList.toggle('error',error);
 $('toggleHistory').classList.toggle('error',error)
}
function syncHistoryLayout(){
 const app=$('app'),overlay=innerWidth<(isSimple()?950:1380);
 const open=overlay?railOverlay:!railHidden;
 app.classList.toggle('withHistory',open&&!overlay);
 app.classList.toggle('floatingHistory',open&&overlay);
 $('toggleHistory').setAttribute('aria-expanded',String(open));
 $('historyMask').hidden=!(open&&overlay);
 $('historyRail').hidden=!open
}
function closeRail(){railOverlay=false;syncHistoryLayout()}
function paintHistory(){
 const list=$('projectList'),q=$('historySearch').value.trim().toLowerCase();
 const rows=projectRows.filter(r=>(r.name+' '+r.filename).toLowerCase().includes(q));
 list.replaceChildren();
 if(!rows.length){
  list.innerHTML='<div class="historyEmpty">'+ic(q?'search':'files')+'<b>'+(q?'未找到项目':'暂无历史项目')+'</b>'+(q?'换个名称试试':'导入图纸后会自动保存在这里')+'</div>';
  return
 }
 const today=new Date();today.setHours(0,0,0,0);
 const yesterday=new Date(today);yesterday.setDate(today.getDate()-1);
 let prev;
 for(const row of rows){
  const time=new Date(row.modified),day=time>=today?'今天':time>=yesterday?'昨天':'更早';
  if(day!==prev){
   const heading=document.createElement('h3');heading.textContent=day;list.append(heading);prev=day
  }
  const date=time.toLocaleString('zh-CN',day==='更早'?{month:'numeric',day:'numeric',year:time.getFullYear()!==today.getFullYear()?'numeric':undefined}:{hour:'2-digit',minute:'2-digit',hour12:false});
  const item=document.createElement('div'),active=row.id===currentProject?.id;
  item.className='projectItem'+(active?' current':'');
  const json=/\.json$/i.test(row.filename),file=json?'工程':/\.pdf$/i.test(row.filename)?'PDF':'图片';
  item.innerHTML='<button class="projectOpen" aria-current="'+active+'"><b>'+esc(projectLabel(row))+'</b><small><span>'+file+'</span> · '+esc(row.stage)+' · '+esc(date)+'</small></button>'+
   '<button class="projectMore icon" aria-label="管理项目"><svg class="ic" viewBox="0 0 24 24"><path d="M5 12h.2m6.8 0h.2m6.8 0h.2" stroke-width="3.8"/></svg></button>';
  item.firstChild.title=row.name+' · 第 '+(row.page+1)+' 页';
  item.firstChild.onclick=()=>openHistory(row);
  item.lastChild.title='重命名或删除';
  item.lastChild.onclick=()=>manageProject(row);
  list.append(item)
 }
}
async function refreshHistory(){
 const read=++historyRead;
 try{
  const rows=await projectRequest('list');
  if(read!==historyRead)return;
  projectRows=rows;paintHistory();
  if(!currentProject)historyStatus('项目仅保存在本机')
 }catch(e){if(read===historyRead)historyStatus(e.message,true)}
}
function updateRow(row){
 historyRead++;
 projectRows=[row,...projectRows.filter(r=>r.id!==row.id)].sort((a,b)=>b.modified-a.modified);
 paintHistory()
}
function snapshot(){
 return JSON.stringify({version:1,page:D.page,states,drafts:[...areaDrafts],simple:isSimple(),step})
}
function saveProject(){
 clearTimeout(saveTimer);
 const project=currentProject;
 if(!project||!D)return Promise.resolve();
 const task=saveQueue.then(async()=>{
  if(project!==currentProject)return;
  const data=snapshot();
  if(data===project.saved){historyStatus('已保存到本机');return}
  const stage=picking?'选区中':activeSketch()?'参数草图':st.reviewError?'待复核':'已选区';
  historyStatus('正在保存…');
  const meta=JSON.stringify({action:'save',id:project.id,revision:project.revision,stage});
  // The snapshot can be large. Reuse its exact serialized bytes for the request.
  const row=await (await req('/projects',meta.slice(0,-1)+',"state":'+data+'}')).json();
  Object.assign(project,row,{saved:data});
  updateRow(row);historyStatus('已保存到本机')
 });
 saveQueue=task.catch(e=>{historyStatus('未保存 · '+e.message,true)});
 return task
}
function scheduleProjectSave(){
 clearTimeout(saveTimer);
 if(currentProject)saveTimer=setTimeout(()=>saveProject().catch(()=>{}),120)
}
async function leaveProject(){
 if(quickJob||aiTask){
  if(!confirm('当前处理尚未结束。停止处理并保留已有结果？'))return false;
  cancelQuick();stopReview();panel()
 }
 cancelModelRequest();
 try{await saveProject()}catch(e){
  if(!confirm(e.message+'\n当前更改未保存。确认放弃未保存的更改并继续吗？'))return false
 }
 return true
}
async function attachProject(file,record){
 const row=record||await (await req('/projects?action=create&name='+encodeURIComponent(file.name),file)).json();
 const {state,...meta}=row;
 currentProject={...meta,saved:state?JSON.stringify(state):null};
 states=state?.states||{};
 areaDrafts.clear();
 for(const [page,areas] of state?.drafts||[])areaDrafts.set(page,areas);
 $('historySearch').value='';closeRail();updateRow(meta);
 historyStatus(state?'已保存到本机':'正在保存…');
 $('filename').title=$('filename').textContent=row.name;
 document.title=row.name+' · CADFlow';
 $('message').hidden=true;slider=.5;step=0;view=0;points=[];drag=null;space=false;activeTool=0;
 if(state)showSimple(state.simple)
}
function resetWorkspace(){
 clearTimeout(saveTimer);currentProject=null;endPicking();areaDrafts.clear();
 D=docFile=work=st=null;states={};step=view=activeTool=0;points=[];cam={};slider=.5;
 $('app').classList.remove('project');$('app').classList.add('start');
 $('welcome').hidden=false;$('compare').hidden=$('savedExport').hidden=$('message').hidden=$('page').hidden=true;
 $('filename').title=$('filename').textContent='尚未打开图纸';
 for(const id of ['surface','views','quickBar','page','layers','steps'])$(id).replaceChildren();
 cnv.removeAttribute('style');document.title='CADFlow · 图纸转 CAD';
 showSimple(true);welcomeCaption();$('historySearch').value='';closeRail();paintHistory();historyStatus('项目仅保存在本机')
}
async function newSession(){
 if(busy)return;
 lock('正在保存当前项目…');
 try{if(await leaveProject())resetWorkspace()}catch(e){fail(e.message)}finally{lock('')}
}
async function openHistory(row){
 if(busy)return;
 if(currentProject?.id===row.id){closeRail();return}
 lock('正在打开本机项目…');
 try{
  const record=await projectRequest('open',{id:row.id});
  if(record.state&&record.state.version!==1)throw Error('请使用兼容版本的 CADFlow 打开项目。');
  const source=await (await req('/projects',JSON.stringify({action:'file',id:row.id}))).blob();
  const file=new File([source],record.filename);
  lock('');
  await openPDF(file,record.page,record)
 }catch(e){fail(e.message);refreshHistory()}finally{lock('')}
}
function manageProject(row){
 if(busy)return;
 modal('管理项目','<form id="projectForm"><label>项目名称<input id="projectName" required maxlength="255" autocomplete="off"></label>'+
  '<p>原文件 · '+esc(row.filename)+'</p><div class="row"><button class="link" type="button" id="deleteProject">删除项目</button><div class="sp"></div><button type="button" class="btn" id="cancelProject">取消</button><button class="btn blue">保存</button></div></form>');
 const field=$('projectName');field.value=row.name;field.select();
 $('cancelProject').onclick=()=>$('dialog').close();
 async function change(action){
  const active=row.id===currentProject?.id;
  const name=field.value.trim();
  if(action==='rename'&&!name){field.focus();return}
  if(action==='delete'&&!confirm('删除「'+row.name+'」的本机副本和全部编辑记录？此操作不可撤销，原文件和已导出的文件不受影响。'))return;
  $('dialog').close();lock('正在更新历史项目…');
  try{
   if(active){
    if(action==='delete'){cancelQuick();stopReview();cancelModelRequest()}
    await saveProject()
   }
   const revision=active?currentProject.revision:row.revision;
   const updated=await projectRequest(action,{id:row.id,revision,name});
   if(action==='delete'){
    projectRows=projectRows.filter(r=>r.id!==row.id);
    if(active)resetWorkspace();else paintHistory()
   }else{
    if(active){
     Object.assign(currentProject,updated);
     $('filename').title=$('filename').textContent=name;document.title=name+' · CADFlow'
    }
    updateRow(updated)
   }
  }catch(e){fail(e.message)}finally{lock('');refreshHistory()}
 }
 $('projectForm').onsubmit=e=>{e.preventDefault();change('rename')};
 $('deleteProject').onclick=()=>change('delete')
}
function pasteProject(e){
 if(D||busy||$('dialog').open||e.target.isContentEditable||e.target.closest?.('input,textarea,select'))return;
 const files=[...(e.clipboardData?.files||[])];
 if(!files.length)for(const item of e.clipboardData?.items||[]){
  const file=item.kind==='file'&&item.getAsFile();if(file)files.push(file)
 }
 if(!files.length)return toast('请复制 PDF、PNG、JPEG、参数工程文件或截图。');
 e.preventDefault();
 if(files.length!==1)return toast('每次请粘贴一份图纸。');
 let file=files[0];
 if(!file.name&&file.type==='application/pdf')file=new File([file],'粘贴图纸.pdf',{type:file.type});
 if(/^image\.(png|jpe?g)$/i.test(file.name)||!file.name&&/^image\/(png|jpeg)$/.test(file.type)){
  const stamp=new Date().toLocaleTimeString('zh-CN',{hour12:false}).replaceAll(':','-');
  file=new File([file],'粘贴图纸 '+stamp+(file.type==='image/jpeg'?'.jpg':'.png'),{type:file.type})
 }
 if(!/\.(pdf|png|jpe?g|json)$/i.test(file.name))return toast('请粘贴 PDF、PNG、JPEG 或参数工程文件。');
 openPDF(file)
}
async function saveBeforeClose(){
 // Let a focused numeric field dispatch change, then wait for the local solver.
 document.activeElement?.blur();
 while(busy)await new Promise(resolve=>setTimeout(resolve,50));
 lock('正在保存当前项目…');
 try{
  cancelQuick();stopReview();
  await saveProject();
  window.chrome.webview.postMessage('projects:saved')
 }catch{
  lock('');window.chrome.webview.postMessage('projects:failed')
 }
}
function initProjects(){
 $('toggleHistory').onclick=()=>{
  if(innerWidth<(isSimple()?950:1380))railOverlay=!railOverlay;
  else railHidden=!railHidden;
  syncHistoryLayout()
 };
 $('refreshHistory').onclick=refreshHistory;
 $('historyMask').onclick=closeRail;
 $('historySearch').oninput=paintHistory;
 window.addEventListener('resize',syncHistoryLayout);
 window.addEventListener('paste',pasteProject);
 window.addEventListener('keydown',e=>{if(e.key==='Escape'&&railOverlay)closeRail()});
 document.addEventListener('change',scheduleProjectSave);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)saveProject().catch(()=>{})});
 syncHistoryLayout();refreshHistory()
}
