'use strict';
// The simple and advanced views share the same per-page editing state.
const preferences={auto:true,ai:true,design:true,dsl:true,draft:true,check:true,cadVersion:'R2007'};
const cadVersions=['R2007','R2010','R2013'];
function cadVersionSelector(settings=false){
 const attrs=settings?'id="prefCadVersion"':'data-cad-version onchange="setCadVersion(this.value)"';
 return '<label class="cadVersion">DXF / DWG 格式<select '+attrs+'>'+
  cadVersions.map(v=>'<option value="'+v+'"'+(v===preferences.cadVersion?' selected':'')+'>AutoCAD '+v.slice(1)+'</option>').join('')+
  '</select></label>'
}
function setCadVersion(version){
 if(!cadVersions.includes(version))return;
 preferences.cadVersion=version;
 for(const el of $$('[data-cad-version]'))el.value=version;
 for(const el of $$('[data-cad-label]'))el.textContent=version
}
function cadExport(data,poly,kind){
 return req('/export',JSON.stringify({...data,poly,dwg:kind==='dwg',cadVersion:preferences.cadVersion}))
}
let quickJob=null;
function isSimple(){return $('app').classList.contains('simple')}
function showSimple(on){
 const app=$('app');
 if(app.classList.contains('wide'))wide();
 app.classList.toggle('simple',on);
 $('advanced').innerHTML=on?ic('sliders-horizontal')+(D?'进阶面板':'进阶设置'):ic('chevron-left')+'返回预览';
 syncHistoryLayout();
 if(!on)$('quickBar').replaceChildren();
 if(on)$('panel').replaceChildren()
}
function switchMode(i){
 if(!D||picking)return quickSettings();
 if(isSimple()){
  if(quickJob)toast('已停止自动处理，保留当前结果。');
  cancelQuick();showSimple(false);
  go(D.project?5:i??(activeSketch()?5:0))
 }else{
  if(aiTask)return toast('手动审查尚未结束，可先停止审查。');
  showSimple(true);go(6);
  if(!D.project&&!activeSketch()&&!st.suspend&&canSolve()&&st.stamp!==sketchStamp())launchQuick(false)
 }
}
function quickHelp(){
 modal('使用说明','<h3>上传与下载</h3><p>选择或拖入 PDF、PNG 或 JPEG，也可在起始页按 Ctrl + V 粘贴截图或文件。项目自动保存在本机，点击「新建会话」返回起始页，左侧历史项目可继续编辑、重命名或删除。开启 AI 后默认由视觉模型根据图像生成参数草图，矢量仅供参考。扫描件和图片需要启用 AI。拖动矩形或自由路径，可多次添加区域。仅保留完全在选区并集内的图元，请一并选中所需标注。也可直接保留整页。确认后工作台按页提取几何和标注，自动校准比例、复核尺寸并求解。处理完成后下载 DXF 或 DWG。可用滚轮缩放、拖动画布，或对比原图。</p><h3>自动审查</h3><p>默认将选定范围内的图像、局部图和候选信息发给所选审查服务。自动采纳通过校验的修改。可疑尺寸保留原关联或仅供参考，使用前请核对。可在进阶设置中关闭 AI。</p><h3>进阶面板</h3><p>打开原有七步工作台，可核对或撤销审查建议、裁切、校准、重算约束。在「标注与导出」中可选择 DXF / DWG 格式，默认兼容 AutoCAD 2007。要保留参数联动，请另存工程 JSON。</p><br><button class="btn fill" onclick="quickSettings()">转换设置</button>')
}
function quickSettings(){
 modal('进阶设置','<div class="qsettings"><h3>打开新图纸时</h3><label class="option"><input type="checkbox" id="autoStart" '+(preferences.auto?'checked':'')+'>确认范围后自动处理并显示预览</label><p>关闭后确认范围即可进入七步工作台，可先裁剪、设置比例和选择模型，再手动审查、求解。</p><label class="option"><input type="checkbox" id="autoAI" '+(preferences.ai?'checked':'')+'>使用 AI 处理图纸</label><p>将选定范围内的图像（含隐藏图层）、局部图和候选信息发送至所选服务。关闭后使用本地几何算法与 libslvs。</p><label class="option"><input type="checkbox" id="useDesign" '+(preferences.design?'checked':'')+'>由视觉模型重建参数草图</label><p>关闭后使用 1.x 矢量修复与 AI 审查。扫描件与图片需要视觉重建。</p><label class="option"><input type="checkbox" id="useDsl" '+(preferences.dsl?'checked':'')+'>使用 Python 风格绘图 DSL（默认）</label><p>支持锚点定位、圆角与倒角、孔阵列、路径和约束求解。DSL 无法解析或修复后仍无法求解时，本页会自动改用 JSON 重建，可能增加模型调用。关闭此项可直接使用 JSON。</p><label class="option"><input type="checkbox" id="useDraft" '+(preferences.draft?'checked':'')+'>提供矢量测量值与可选轮廓</label><label class="option"><input type="checkbox" id="useCheck" '+(preferences.check?'checked':'')+'>求解后发送重建图，自动复核并尝试修订</label><p>以上设置在确认新选区或打开新页时生效。</p><p><button class="link" onclick="accountMenu()">审查账户 · '+esc(aiDestination())+' ›</button></p>'+cadVersionSelector(true)+'<p>适用于当前和后续图纸。重新启动后默认为 AutoCAD 2007。</p><button class="btn blue fill" id="prefSave">完成</button></div>');
 const sync=()=>{
  $('autoAI').disabled=!$('autoStart').checked;
  $('useDesign').disabled=$('autoAI').disabled||!$('autoAI').checked;
  $('useDsl').disabled=$('useDraft').disabled=$('useCheck').disabled=$('useDesign').disabled||!$('useDesign').checked
 };
 for(const id of ['autoStart','autoAI','useDesign'])$(id).onchange=sync;sync();
 $('prefSave').onclick=()=>{
  preferences.dsl=$('useDsl').checked;preferences.design=$('useDesign').checked;preferences.draft=$('useDraft').checked;preferences.check=$('useCheck').checked;
  preferences.auto=$('autoStart').checked;preferences.ai=$('autoAI').checked;setCadVersion($('prefCadVersion').value);$('dialog').close();
  if(!D)welcomeCaption();else panel()
 }
}
function welcomeCaption(){
 $('autoCaption').textContent=preferences.auto?(preferences.ai&&aiEnabled()?(preferences.design?(preferences.dsl?'视觉重建 DSL · ':'视觉重建 · '):'矢量修复 · ')+'确认后选区图像将发送至 '+aiDestination():'仅本机处理 · 矢量 PDF 可用，图片需开启 AI'):'手动模式 · 确认范围后进入进阶面板';
 $('status').textContent=preferences.auto?'自动转换':'手动处理'
}
function initQuick(){
 showSimple(true);
 $('welcome').querySelector('.wcard').innerHTML='<div class="heroTitle"><h2>图纸转 CAD</h2><p>选择图纸区域，重建可编辑的参数草图，导出 DXF 或 DWG</p></div>'+
 '<div class="drop" onclick="upload()"><span class="fileIcon">'+ic('cloud-upload')+'</span><b>拖放图纸到这里，或按 <kbd>Ctrl</kbd> + <kbd>V</kbd> 粘贴</b><small>多页 PDF、PNG 或 JPEG · 最大 60 MB</small><button class="btn blue" onclick="event.stopPropagation();upload()">'+ic('upload')+'选择图纸</button></div>'+
 '<div class="startLinks"><button onclick="sample()">'+ic('play')+'试用示例</button><i></i><button onclick="upload()">'+ic('folder-open')+'打开参数工程</button></div><button class="caption" onclick="quickSettings()">'+ic('sparkles')+'<span id="autoCaption"></span>'+ic('chevron-right')+'</button>';
 welcomeCaption()
}
function hasGeometry(){return activeSketch()||!!(work.exportShapes.length||work.ids.length)}
function renderQuick(){
 if(!isSimple()||!D)return;
 const q=st.quick||{},job=quickJob?.page===st?quickJob:null,sol=activeSketch()?st.solution:null,valid=hasGeometry();
 const count=sol?(st.noDims?0:sol.dims.length):(st.noNative?0:work.native.length+work.dim.length);
 const report=sol?.report||[],refs=report.filter(z=>z.status==='reference').length;
 const ai=st.ai&&!staleAI()?st.ai:null;
 const pending=ai?.rows.filter(x=>!x.obsolete&&x.state==='pending').length||0;
 const design=sol?.model.kind==='design',review=design&&sol.model.review;
 const edited=design&&sol.model.params.some(([k,,v])=>sol.values[k]!==v);
 const list=[design?'视觉重建 · '+(edited?'已改值，待核实':review?.state||'待核实'):sol?(sol.output?'全图已求解':'参数草图已求解'):'分层视图',count+' 项标注',preferences.cadVersion];
 if(report.length)list.push(report.filter(z=>z.status==='drive').length+' 项驱动');
 if(refs)list.push(refs+' 项参考');
 if(ai){
  const n=ai.rows.filter(r=>r.state==='yes'&&!r.obsolete).length;
  const audit=ai.rows.find(r=>r.survey);
  if(audit?.spots)list.push(audit.state==='same'?'整图已比对':'整图待复核');
  list.push(n?'AI 采纳 '+n+' 项':'AI 已审查')
 }
 if(st.skError)list.push('改值失败，保留上次结果');
 if(pending)list.push(pending+' 项待核实');
 if(q.message&&!D.project)list.push(q.message);
 if(!D.project&&staleAI())list.push('原审查已过期');
 if(D.project&&report.some(z=>z.review==='待核实'))list.push('工程中含待核实关联');
 if(!sol&&q.error)list.push(q.error);
 const warn=design||!valid||!sol||refs||pending||q.warning||st.skError||staleAI()||report.some(z=>z.review==='待核实');
 const title=job?job.title:design?'参数草图 · 加工前请核对':!valid?'暂无可导出的图形':!sol?'分层图纸可下载':D.project?'工程已载入':'转换完成';
 const sub=job?job.detail:!valid?q.message||'请启用 AI 视觉重建，或检查选区。':list.join(' · ');
 const inner='<div class="quickInfo" role="status"><span class="qIcon '+(job?'running':warn?'caution':'')+'">'+(job?'<i class="spinner"></i>':ic(warn?'triangle-alert':'check'))+'</span><div><strong>'+esc(title)+'</strong><p>'+esc(sub)+'</p></div></div>';
 const act=job?(job.canSkip?'<button class="btn" onclick="skipQuick()">跳过 AI</button>':''):
 (valid?'<button class="btn qdwg" onclick="output(\'dwg\')" '+(!D.dwg?'disabled title="请先运行 Install-DWG.cmd"':'')+'>'+ic('download')+'下载 DWG</button><button class="btn blue" onclick="output(\'dxf\')">'+ic('download')+'下载 DXF</button>':'<button class="btn blue" onclick="upload()">选择其他图纸</button>');
 $('quickBar').innerHTML=inner+'<div class="qActions">'+(!job&&!D.project?'<button class="link" id="reselectAreas" onclick="reselectAreas()">'+ic('crop')+'重选区域</button>':'')+(!job&&pending?'<button class="link" onclick="switchMode(4)">查看审查</button>':'')+(!job&&design?'<button class="link" onclick="switchMode(5)">参数与复核</button>':!job&&!D.project&&preferences.design&&preferences.ai?'<button class="link" onclick="restartDesign()">'+(aiEnabled()?'视觉重建':'启用 AI')+'</button>':'')+act+'</div>';
 if(!job&&valid)$('status').textContent='第 '+(D.page+1)+' / '+D.n+' 页 · '+(sol?fmt(st.skScale,6):fmt(st.scale,6))+' 倍 · 加工前请复核'
}
function cancelQuick(){
 const job=quickJob;if(!job)return;
 job.controller.abort();quickJob=null;
 job.page.quick={message:'自动流程已中止',warning:true}
}
function skipQuick(){
 if(!quickJob?.canSkip)return;
 cancelQuick();st.quick.message='已跳过 AI，保留本地结果';renderQuick()
}
function quickStatus(job,title,detail){
 if(quickJob!==job)return;
 Object.assign(job,{title,detail});renderQuick()
}
function installGraph(solution){
 Object.assign(st,{solution,stamp:sketchStamp(),skScale:st.scale,suspend:false,past:[],skError:'',skSize:null,noDims:!!st.noNative})
}
// Staged edits exist only inside synchronous callbacks. Switching pages,
// cancelling or losing the API connection never commits a half-reviewed draft.
function inDraft(draft,fn){
 const original={st,work,sel,selM,selG,pick1};
 try{
  st=draft;rebuild();return fn()
 }finally{({st,work,sel,selM,selG,pick1}=original)}
}
function safeRead(r,scale){
 const value=parseFloat(r.value);
 if(!r.change||r.risk||!Number.isFinite(value)||value<=0||r.source==='手动复核')return false;
 const measured=dist(...r.pair)*scale;
 const err=Math.abs(measured-value),old=parseFloat(r.old);
 if(err>Math.max(.08,.0025*value))return false;
 if(r.old.includes('±')&&r.old.split('±')[1]!==r.value.split('±')[1])return false;
 if(!r.old)return true;
 if(Math.abs(old-value)<1e-7)return !r.old.includes('±')&&r.value.includes('±');
 return err+.005<Math.abs(measured-old)
}
function safeGroup(g){
 // Never automatically remove a group that includes an arc, a connected
 // corner, or an edge shared with a rebuilt contour.
 if(!g||!g.edges.length||g.edges.length>=work.lines.length||!D.owners?.h)return false;
 const key=p=>p.slice(0,2).map(v=>Math.round(v*1000)).join('/');
 const ids=new Set(g.edges.map(e=>e.id)),seen=new Set();
 if(g.local){
  const traced=traceLoops(work.lines,st,true);
  if(g.local.startsWith('axis/')&&g.edges.some(e=>!D.owners.axisEvidence.has(e.id)))return false;
  if(traced.members.some((group,i)=>(traced.shapes[i][1]||group.length>1)&&group.some(id=>ids.has(id))))return false
 }
 for(const [a,b,t] of g.edges){
  if(t||!g.local?.startsWith('axis/')&&dist(a,b)>D.owners.h*1.2)return false;
  for(const p of [a,b]){const k=key(p);if(seen.has(k))return false;seen.add(k)}
 }
 return !work.lines.some(e=>!ids.has(e.id)&&(seen.has(key(e[0]))||seen.has(key(e[1]))))
}
function safeBinding(r,b){
 if(!b||b.stamp!==r.stamp||st.associations?.[b.key])return false;
 const old=b.pick;
 if(r.action==='detach')return !!old&&(!old.ok||Math.abs(old.value-b.target)>Math.max(.09,b.target*.0025));
 const alt=b.opts.find(o=>o.id===r.value);
 if(!alt?.ok||r.action!=='bind')return false;
 if(!old)return true;
 const error=v=>Math.abs(v.value-b.target);
 if(error(alt)>error(old)+.002)return false;
 // Equal projected distances often refer to different, unrelated elements.
 // Prefer a supported centre over a coincident contour endpoint.
 const centres=o=>o.fs.filter(f=>f.i!=null||f.slot).length;
 return alt.score<old.score-.01||error(alt)+.005<error(old)||
  (centres(alt)>centres(old)&&alt.score<=old.score+.25)
}
function applyProposals(rows){
 let changed=false;
 for(const r of rows){
  if(r.state!=='pending'||r.action==='check')continue;
  if(r.feature){
   if((!['array','arc'].includes(r.effect)&&!r.projected)||!vApply(r))continue
  }else if(r.bind){
   const b=work.bindings.find(t=>t.key===r.key);
   if(!safeBinding(r,b)){r.autoNote='现有几何证据不足以支持改选或解绑，保留原引用。';continue}
   r.before=st.associations?.[r.key]||null;
   st.associations??={};
   st.associations[r.key]={stamp:b.stamp,id:r.action==='bind'?r.value:null,source:'AI 自动采纳'}
  }else if(r.action==='read'){
   if(!safeRead(r,st.scale)){r.autoNote='读数与实测值、公差或原图信息不一致，未自动修改。';continue}
   st.manual??={};st.aiLabels??={};r.before=[st.manual[r.key],st.aiLabels[r.key]];
   st.manual[r.key]=r.value;st.aiLabels[r.key]=r.value
  }else if(r.action==='exclude'){
   if(!safeGroup(work.bins.get(r.key))){r.autoNote='该线组可能含零件轮廓，保留待核实。';continue}
   st.hidden??={};st.hidden[r.key]=true
  }else continue;
  r.state='yes';r.autoNote='已自动采纳，可撤销。';changed=true
 }
 if(changed)rebuild();
 return changed
}
function canSolve(){return work.bindings.some(r=>r.pick)}
function checkImprovement(original,result){
 const driven=new Set(result?.report.filter(r=>r.status==='drive').map(r=>r.key));
 if(!result||original?.report.some(r=>r.status==='drive'&&!driven.has(r.key)))throw Error('建议会丢失已有驱动尺寸')
}

async function automaticReview(job,src,items,stage){
 return vSchedule(job,src,items,job.model,()=>quickJob===job,(done,total)=>quickStatus(job,stage,'已审查 '+done+' / '+total+' 项 · 可缩放预览或跳过 AI'))
}
async function launchQuick(withAI=preferences.ai&&aiEnabled()){
 cancelQuick();
 const page=st,job=quickJob={page,controller:new AbortController(),canSkip:false};
 const valid=()=>quickJob===job&&page===st;
 let base=null;
 st.quick={};quickStatus(job,'正在重建图纸','校准比例、建立尺寸关联并求解');
 try{
  if(!hasGeometry()){setView(1);fit();return}
  if(canSolve()){
   try{
    base=await askSolver({graph:graphInput()});
    if(!valid())return;
    installGraph(base);fit()
   }catch(e){if(!valid())return;st.quick.error='约束未通过，保留分层结果';st.quick.reason=e.message}
  }else st.quick.error='缺少可驱动的尺寸';
  if(withAI&&job.accountChanged){st.quick.message='审查账户已切换，保留本地结果';return}
  if(!withAI){st.quick.message=preferences.ai&&aiEnabled()?'按当前编辑重算':'AI 已关闭';return}
  const {rows,groups}=candidates(),features=vModel().features;
  if(!features.length&&!rows.length&&!groups.length&&!work.bindings.length){st.quick.message='没有 AI 候选';return}
  job.canSkip=true;st.reviewError='';
  quickStatus(job,'正在连接审查服务','已生成本地预览，可跳过 AI 审查');
  const res=await fetch('/models',{headers:accountHeaders(),signal:job.controller.signal}),models=await res.json();
  if(!valid())return;
  if(!res.ok||!models.models?.length)throw Error(models.error||'没有可用的审查模型');
  modelNames=models.names||{};aiModels=models.models;job.model=aiModel=aiModels.includes(aiModel)?aiModel:aiModels[0];
  const src=await sourceImage();if(!valid())return;
  const first=[...features,...rows,...groups],draft={...st,ai:null};
  for(const k of ['manual','aiLabels','associations','hidden','arcDecisions','arrayDecisions'])if(st[k])draft[k]={...st[k]};
  const [review,survey]=await Promise.all([
   automaticReview(job,src,first,'AI 正在审查视图、几何和尺寸'),
   D.image?surveyReview(src,job.model,job.controller.signal,base).catch(e=>({error:e.message})):null
  ]);
  if(!valid())return;
  if(survey){
   const record=survey.error?{id:'S1',name:'整图查漏未完成',survey:true,missing:[],action:'check',state:'pending',reason:survey.error,model:job.model}:
    reconcileSurvey(survey.data,survey.box,review.results.filter(r=>r.pair),job.model);
   record.cached=!!survey.data?.cached;review.results.unshift(record);review.summaries.unshift(record.reason)
  }
  if(!valid())return;
  if(features.length)vProjectionReview(review.results);
  const next=inDraft(draft,()=>{applyProposals(review.results);return associationRows()});
  const assoc=await automaticReview(job,src,next,'AI 正在核对尺寸与图元');
  if(!valid())return;
  const all=[...assoc.results,...review.results];
  const combined={model:job.model,scope:'automatic',page:D.page+1,region:st.region,filter:'all',time:new Date().toISOString(),selected:0,rows:all,summary:[...assoc.summaries,...review.summaries].join(' ')};
  let proposal=inDraft(draft,()=>{
   applyProposals(assoc.results);
   draft.ai=combined;combined.stamp=reviewStamp();
   return canSolve()?graphInput():null
  });
  const partial=all.some(r=>r.reason?.includes("此批审查未完成")||r.name==="整图查漏未完成");
  let accepted=all.filter(r=>r.state==='yes');
  let solved=base;
  if(accepted.length){
   quickStatus(job,'正在验证 AI 修改','检查图元引用、约束冲突和尺寸偏差');
   try{
    const result=proposal?await askSolver({graph:proposal}):null;
    if(!valid())return;
    if(base||result)checkImprovement(base,result);
    else if(accepted.some(r=>r.effect!=='arc'))throw Error('缺少可复测的驱动尺寸');
    solved=result;
    job.commit=true
   }catch(e){
    if(!valid())return;
    for(const r of accepted){r.state='pending';r.autoNote='本批建议未通过求解，已回退。'+e.message}
    for(const r of assoc.results){
     if(!work.bindings.some(b=>b.key===r.key&&b.stamp===r.stamp)){
      r.state='pending';r.obsolete=true;r.action='check';r.autoNote='引用已回退，请重新审查。'
     }
    }
   }
  }
  if(solved&&solved!==base&&D.image){
   quickStatus(job,'正在复查求解结果','对照原图、重建轮廓与尺寸');
   try{
    const final=await surveyReview(src,job.model,job.controller.signal,solved);
    if(!valid())return;
    const check=inDraft(draft,()=>reconcileSurvey(final.data,final.box,candidates().rows,job.model));
    check.name='求解后轮廓复查';check.cached=final.data.cached;
    const n=combined.rows.findIndex(r=>r.survey);
    if(n>=0)combined.rows[n]=check;else combined.rows.push(check);
    combined.summary+=' '+check.reason
   }catch(e){
    if(!valid())return;
    const r=combined.rows.find(r=>r.survey);if(r){r.state='pending';r.reason+=' 求解后复查未完成。'+e.message}
   }
  }
  if(job.commit){
   Object.assign(st,{arcDecisions:draft.arcDecisions,arrayDecisions:draft.arrayDecisions,manual:draft.manual,aiLabels:draft.aiLabels,hidden:draft.hidden,associations:draft.associations});rebuild()
  }
  combined.rows.sort((a,b)=>Number(b.state==='pending')-Number(a.state==='pending'));
  combined.selected=Math.max(0,all.findIndex(r=>!r.obsolete));combined.stamp=reviewStamp();st.ai=combined;st.aiScope='bindings';
  if(solved)installGraph(solved);
  st.quick.message=partial?'部分审查未完成，可在进阶面板重试':'';
  st.quick.warning=partial;
  fit()
 }catch(e){
  if(!valid())return;
  job.controller.abort();
  st.quick.message='AI 未完成，已保留本地结果';st.quick.warning=true;
  st.reviewError=e.message
 }finally{
  if(valid()){
   quickJob=null;panel();draw()
  }
 }
}
function versionPanel(){
 const ready=activeSketch(),orig=!D.project&&!!(work.exportShapes.length||work.ids.length);
 const versions=[
  ['current',ready?'求解版 · 含标注':'分层版 · 含标注',ready||orig],
  ['geometry','纯几何 · 无标注',ready||orig],
  ['polyline','多段线 · 含圆弧段',ready||orig],
  ['layered','分层版 · 求解前',orig&&ready],
  ['raw','分层纯几何 · 求解前',orig&&ready]
 ];
 return '<div class="versions"><div class="title"><b>下载不同版本</b>'+(!D.project?'<button class="link" onclick="quickSettings()">进阶设置</button>':'')+'</div>'+cadVersionSelector()+
 versions.filter(v=>v[2]).map(([key,title])=>'<div class="vrow"><span>'+title+'</span>'+['dxf','dwg'].filter(k=>k==='dxf'||D.dwg).map(k=>'<button class="link" aria-label="'+title+' '+k.toUpperCase()+'" onclick="versionDownload(\''+key+'\',\''+k+'\')">'+k.toUpperCase()+'</button>').join('')+'</div>').join('')+
 (ready?'<button class="link" onclick="output(\'json\')">'+ic('file-down')+'参数工程 JSON</button>':'')+
 (st.reviewError||st.quick?.reason?note(esc(st.reviewError||st.quick.reason),'warning'):'')+
 '<div class="small">以上选项共用所选文件格式。自定义字高、标注和多段线后，可用顶部「导出文件」下载当前设置。</div></div>'
}
async function versionDownload(key,kind){
 if(busy)return;
 const solved=activeSketch()&&!['layered','raw'].includes(key),annotate=!['geometry','raw'].includes(key);
 let data;
 if(solved)data={sketch:projectData(),annotate,size:st.skSize||null};
 else{
  data=payload(false,false);
  data.dims=annotate?[...work.dim.map(([k,a,b,c])=>[k,a,b,c*st.scale]),...nativeSpecs()]:[];
  if(!annotate)data.texts=[]
 }
 $('dialog').close();lock('正在导出 '+kind.toUpperCase()+'…');
 try{
  const out=await cadExport(data,key==='polyline',kind);
  const a=document.createElement('a');
  a.href=URL.createObjectURL(await out.blob());
  a.download=docFile.name.replace(/(\.cadflow)?\.(pdf|png|jpe?g|json)$/i,'')+'-P'+(D.page+1)+(solved?'-solved':'-layered')+(annotate?'':'-geometry')+(key==='polyline'?'-polyline':'')+'.'+kind;
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),8000);if(!window.cadflowDesktop)toast('文件已生成，请查看浏览器下载')
 }catch(e){fail(e.message)}finally{lock('')}
}
