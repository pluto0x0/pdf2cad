'use strict';
// The review holds decisions on immutable source references, never CAD commands.
let aiModel='gpt-6.2-sol',aiModels=[aiModel],aiTask=null,modelRequest=null,aiNetwork='';
const aiKey=pair=>pair.map(v=>v.join('/')).sort().join('|');
function reviewStamp(){
 return JSON.stringify([st.arcDecisions,st.arrayDecisions,D.page,st.region,st.scale,st.enabled,st.fitCircles,st.min,st.fill,st.keepOutside,st.keepMarks,st.keepBorder,st.hidden,st.manual,st.aiLabels,st.associations,st.edits,st.eps,st.repair,st.tangent,st.measuredOnly,st.recover,st.omitDim,st.dims,st.weldLayer])
}
function staleAI(){return !!st.ai&&reviewStamp()!==st.ai.stamp}
function reviewTip(){
 return aiTask?'正在审查…':!st.ai?'可选 · 关联与读数':staleAI()?'范围已变更':st.ai.rows.filter(r=>r.state==='yes').length+' 项已采纳'
}
function groupName(g){
 return (g.local?.startsWith('axis/')?'独立横竖线 · ':g.local?'箭头附近独立笔画 · ':'')+D.layers[g.l]+' · '+(g.f?'填充':g.width?g.width+' mm':'细线')+' · '+g.edges.length+' 段'
}
function omissionText(){
 const n=[...work.bins.values()].filter(g=>st.hidden?.[g.key]).reduce((s,g)=>s+g.edges.length,0);
 return (n?'已隐藏 '+n+' 段分组线条。':Object.keys(st.hidden||{}).length?'其他范围的隐藏设置不作用于当前视图。':'')+(work.outside&&!st.keepOutside?'已排除 '+work.outside+' 段完全在页外的直线。':'')
}
function hiddenPanel(){
 const excluded=Object.keys(st.hidden||{}).map(k=>work.bins.get(k)).filter(Boolean);
 if(!excluded.length&&!work.outside&&!Object.keys(st.hidden||{}).length)return '';
 return '<div class="omissions">'+esc(omissionText())+(work.outside?'<label class="option"><input type="checkbox" onchange="update(&quot;keepOutside&quot;,this.checked)" '+(st.keepOutside?'checked':'')+'>保留页外直线（'+work.outside+'）</label>':'')+
 (Object.keys(st.hidden||{}).length?excluded.map(g=>'<div>'+esc(groupName(g))+'</div>').join('')+'<button class="link" onclick="st.hidden={};st.dirty=true;refresh()">恢复本页所有隐藏线组</button>':'')+'</div>'
}
function candidates(){
 let rows=[],groups=[];
 for(let r of work.matches){
  let pair=r.pair||r.pending;if(!pair||pair.some(([x,y])=>x<0||x>D.w||y<0||y>D.h))continue;
  rows.push({pair,key:aiKey(pair),old:r.pair?r.label:'',source:r.source,pos:r.pos,external:!!r.external,blocked:!!r.blocked})
 }
 rows.sort((a,b)=>Number(!!a.old)-Number(!!b.old)||a.pos[1]-b.pos[1]);
 rows.forEach((r,i)=>r.id='D'+(i+1));
 for(let g of work.bins.values())if(!st.hidden?.[g.key])groups.push({id:'G'+(groups.length+1),key:g.key,name:groupName(g),axisCandidate:!!g.local?.startsWith('axis/')});
 const model=vModel();
 for(const row of rows)row.uid=model.axes.get(row.key);
 return {rows,groups}
}
function makeCanvas(w,h){
 let c=document.createElement('canvas');c.width=w;c.height=h;return c
}
async function sourceImage(){
 const sheet=D,region=st.region;
 const img=new Image();img.src='data:image/png;base64,'+sheet.image;await img.decode();
 const [x,y,u,v]=region||sheet.areaBox||[0,0,sheet.w,sheet.h],sx=img.width/sheet.w,sy=img.height/sheet.h;
 // Clip the source before constructing any crops. No pixels beyond the selection.
 const a=Math.ceil(x*sx),b=Math.ceil(y*sy),w=Math.floor(u*sx)-a,h=Math.floor(v*sy)-b;
 if(w<2||h<2)throw Error('选区过小，请扩大范围。');
 const c=makeCanvas(w,h);c.getContext('2d').drawImage(img,-a,-b);
 return {c,x:a/sx,y:b/sy,w:w/sx,h:h/sy}
}
// An independent request with no candidate list or inferred measurements.
async function surveyReview(src,model,signal,solution=null,refresh=false){
 let x=Infinity,y=Infinity,X=-Infinity,Y=-Infinity;
 const include=(a,b)=>{x=Math.min(x,a);y=Math.min(y,b);X=Math.max(X,a);Y=Math.max(Y,b)};
 for(const [a,b,t] of work.evidence){
  include(...a);include(...b);
  if(t)include((a[0]+b[0]+(b[1]-a[1])*t)/2,(a[1]+b[1]-(b[0]-a[0])*t)/2)
 }
 for(const [a,b,d] of D.circles)if(inBox(a,b)){include(a-d/2,b-d/2);include(a+d/2,b+d/2)}
 for(const [a,b,,h,,u,v] of work.texts){include(a,b);include(2*u-a,2*v-b);include(a,b-h)}
 let pad=Math.max(2,D.owners.h*.8);
 x=Math.max(src.x,x-pad);y=Math.max(src.y,y-pad);X=Math.min(src.x+src.w,X+pad);Y=Math.min(src.y+src.h,Y+pad);
 if(!(X>x&&Y>y)){x=src.x;y=src.y;X=x+src.w;Y=y+src.h}
 const w=X-x,h=Y-y,k=2300/Math.max(w,h);
 const images=[];
 for(const original of [true,false]){
  const c=makeCanvas(Math.ceil(w*k),Math.ceil(h*k)),ctx=c.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.scale(k,k);ctx.translate(-x,-y);
  if(original)ctx.drawImage(src.c,src.x,src.y,src.w,src.h);
  else{
   ctx.lineWidth=1.4/k;ctx.strokeStyle='#111';
   const output=solution?.output;
   if(output){ctx.scale(1/st.scale,1/st.scale);ctx.lineWidth*=st.scale}
   for(const [,closed,v] of output?.shapes||work.exportShapes)ctx.stroke(new Path2D(chain(v,closed)));
   for(const [a,b,d] of output?output.circles.map(o=>o.slice(1)):work.ids.map(point)){ctx.beginPath();ctx.arc(a,b,d/2,0,Math.PI*2);ctx.stroke()}
  }
  images.push(c.toDataURL())
 }
 const response=await fetch('/review',{method:'POST',headers:accountHeaders(),signal,body:JSON.stringify({model,images,refresh,rows:[{id:'S1'}]})});
 const data=await response.json();if(!response.ok)throw Error(data.error||'整图审查失败');
 return {data,box:[x,y,w,h]}
}
function reconcileSurvey(data,box,rows,model){
 const [x,y,w,h]=box,used=new Set(),spots=[],missing=[];
 const H=D.owners.h;
 for(const s of data.spots){
  const pos=[x+w*s.x/100,y+h*s.y/100],j=+(s.axis==='Y');
  const options=[];
  for(const r of rows){
   if(used.has(r.key)||!r.pair||r.bind)continue;
   const [a,b]=r.pair,p=mid(a,b);
   if(Math.abs(a[1-j]-b[1-j])>.03)continue;
   const dx=Math.abs(p[0]-pos[0]),dy=Math.abs(p[1]-pos[1]);
   if(dx>Math.max(.04*w,H*1.3)||dy>Math.max(.04*h,H*1.3))continue;
   const err=Math.abs(dist(a,b)*st.scale-parseFloat(s.value));
   const agrees=!!s.value&&err<=Math.max(.08,.0025*parseFloat(s.value));
   options.push({r,score:dx/w+dy/h+(agrees?0:.03),agrees})
  }
  options.sort((a,b)=>a.score-b.score);
  const hit=options[0],r=hit?.r;
  const spot={...s,pos,id:r?.id||''};spots.push(spot);
  if(!r){missing.push(spot);continue}
  used.add(r.key);
  const value=r.action==='read'?r.value:r.old;
  if(r.blocked||!s.value){missing.push(spot);continue}
  if(hit.agrees&&!value&&r.action==='check'&&(!options[1]||options[1].score-hit.score>.015)){
   Object.assign(r,assess(r,{action:'read',value:s.value,reason:'整图独立补读，方向、位置和实测跨度吻合。'},model))
  }else if(s.value&&(!value||Math.abs(parseFloat(value)-parseFloat(s.value))>.00001)){
   missing.push(spot);
   if(r.action==='read'&&r.change){r.risk=true;r.autoNote='整图与局部读数不一致，需复核。'}
  }
 }
 const uncovered=rows.filter(r=>r.pair&&!used.has(r.key)&&Math.min(...[0,1].map(j=>Math.abs(r.pair[0][j]-r.pair[1][j])))<=.03);
 for(const r of uncovered)missing.push({id:r.id,axis:'候选',value:r.old,pos:mid(...r.pair)});
 const reason=data.summary+' 独立识别 '+spots.length+' 项线性尺寸，匹配 '+used.size+' 项。'+(missing.length?' 待核对 '+missing.map(s=>s.axis+' '+(s.value||'?')).join('、'):'');
 return {id:'S1',survey:true,name:'整图查漏与轮廓比对',model,reason,spots,missing,status:data.status,state:data.status==='clean'&&!missing.length?'same':'pending',action:'check'}
}

function evidenceImage(src,rows){
 const binding=rows.some(r=>r.bind),cols=Math.min(binding?2:4,Math.ceil(Math.sqrt(rows.length))),tw=binding?850:600,th=binding?610:344;
 const c=makeCanvas(cols*tw,Math.ceil(rows.length/cols)*th),ctx=c.getContext('2d');
 ctx.fillStyle='#e4ecf8';ctx.fillRect(0,0,c.width,c.height);
 rows.forEach((r,index)=>{
  ctx.save();ctx.translate((index%cols)*tw,Math.floor(index/cols)*th);
  ctx.fillStyle='#173865';ctx.font='bold 22px Arial';ctx.fillText(r.id,12,25);
  ctx.beginPath();ctx.rect(4,33,tw-8,th-37);ctx.clip();ctx.fillStyle='white';ctx.fillRect(0,0,tw,th);
  ctx.translate(tw/2,th/2+16);
  ctx.save();
  if(r.bind){bindEvidence(ctx,src,r,tw,th);ctx.restore()}
  else if(r.pair){
   let [p,q]=r.pair;if(p[0]>q[0]&&Math.abs(q[0]-p[0])>=Math.abs(q[1]-p[1])||p[1]<q[1]&&Math.abs(q[0]-p[0])<Math.abs(q[1]-p[1]))[p,q]=[q,p];
   const len=dist(p,q),[x,y]=mid(p,q),k=Math.min((tw-40)/Math.max(len*1.18,r.external?D.owners.h*10:0),src.c.width/src.w*3.1);
   ctx.rotate(-Math.atan2(q[1]-p[1],q[0]-p[0]));ctx.scale(k,k);ctx.translate(-x,-y);
   ctx.drawImage(src.c,src.x,src.y,src.w,src.h);ctx.restore();
   ctx.fillStyle='#0872f6';
   for(let i of [-1,1])for(let j of [-1,1])ctx.fillRect(i*len*k*.5-1.5,j*12,3,j*14);
  }else{
   const group=work.bins.get(r.key);
   let x=Infinity,y=Infinity,X=-Infinity,Y=-Infinity;
   for(const edge of group.edges)for(let [a,b] of edge.slice(0,2)){x=Math.min(x,a);X=Math.max(X,a);y=Math.min(y,b);Y=Math.max(Y,b)}
   const pad=Math.max(2,D.owners.h*(group.local?5:2)),k=Math.min((tw-12)/(X-x+2*pad),(th-40)/(Y-y+2*pad));
   ctx.scale(k,k);ctx.translate(-(X+x)/2,-(Y+y)/2);ctx.globalAlpha=.55;
   ctx.drawImage(src.c,src.x,src.y,src.w,src.h);ctx.globalAlpha=1;
   ctx.strokeStyle='#f02432';ctx.lineWidth=1.9/k;
   const d=group.edges.map(([a,b,t])=>'M'+a+seg(a,b,t)).join('');
   ctx.stroke(new Path2D(d));ctx.restore()
  }
  ctx.restore()
 });
 return c.toDataURL()
}
function requestData(src,rows,model){
 // D/G cards already contain the source pixels. B cards keep the context
 // map once per request and keep six legible, independently numbered crops per sheet.
 if(!rows[0].bind)return {model,rows:rows.map(r=>r.pair?{id:r.id,external:r.external}:{id:r.id,group:r.name,axisCandidate:r.axisCandidate}),
  images:[evidenceImage(src,rows)]};
 const images=[vOverview(src,rows,true).canvas.toDataURL()];
 for(let i=0;i<rows.length;i+=6)images.push(evidenceImage(src,rows.slice(i,i+6)));
 const pct=([x,y])=>[fmt(100*(x-src.x)/src.w,3),fmt(100*(y-src.y)/src.h,3)];
 const features=r=>Object.fromEntries(Object.entries(r.geometry).map(([id,g])=>{
  if(g.radiusPaper){const {radiusPaper,...dims}=g;return [id,dims]}
  return [id,g.arcEnds?{arcEndsPercent:g.arcEnds.map(pct),bulge:g.bulge}:{adjacentEndsPercent:g.adjacentEnds.map(pct)}]
 }));
 const meta=rows.map(r=>({id:r.id,kind:r.kind,reading:r.old,arrows:r.pair.map(pct),witnessEndsPercent:r.witnesses.map(pct),geometry:features(r),points:Object.fromEntries(Object.entries(r.points).map(([id,p])=>[id,pct(p)])),selected:r.selected,candidates:r.candidates}));
 return {model,rows:meta,images}
}
function cancelModelRequest(){
 const request=modelRequest;
 modelRequest=null;
 request?.abort()
}
async function refreshModels(){
 if(modelRequest)return;
 const request=modelRequest=new AbortController();
 aiNetwork='';if(step===4)panel();
 try{
  const res=await fetch('/models',{headers:accountHeaders(),signal:request.signal}),data=await res.json();
  // A switch can happen even after fetch resolves, while JSON is being read.
  if(modelRequest!==request)return;
  if(!res.ok||!data.models?.length)throw Error(data.error||'没有可用的审查模型');
  modelNames=data.names||{};aiModels=data.models;if(!aiModels.includes(aiModel))aiModel=aiModels[0]
 }catch(e){
  if(modelRequest===request)aiNetwork=e.message
 }finally{
  if(modelRequest===request){modelRequest=null;if(step===4)panel()}
 }
}
function stopReview(){
 if(!aiTask)return;
 aiTask.controller.abort();aiTask=null;
 if(step===4)panel()
}
function assess(row,result,model){
 const r={...row,...result,state:'pending',model};
 if(r.axisCandidate&&r.action==='classify'&&r.value==='center'){r.action='exclude';r.name+=' · 中心线'}
 if(r.bind){
  if(r.action==='keep'||r.action==='bind'&&r.value===r.selected||r.action==='detach'&&!r.selected)r.state='same';
  return r
 }
 if(r.action==='read'){
  const v=parseFloat(r.value);
  r.change=!r.old||r.old.replace(',','.')!==r.value;
  const ratio=work.suggestion||st.scale;
  r.residual=fmt(dist(...r.pair)*ratio-v,5);r.ratio=ratio;
  r.risk=Math.abs(r.residual)>Math.max(.12,.01*v)||!!r.old?.includes('±')&&!r.value.includes('±');
  if(!r.change)r.state='same'
 }else if(r.action==='keep')r.state='same';
 return r
}
async function runReview(index=-1,onlyKey=null){
 if(aiTask)return;
 const partial=index>=0;
 if(partial&&(staleAI()||st.ai.rows[index].state==='yes'))return;
 const {rows,groups}=candidates(), mode=st.aiScope||'bindings';
 let chosen=partial?[st.ai.rows[index]]:mode==='survey'?[{survey:true}]:['features','V','A','P'].includes(mode)?vModel().features.filter(r=>mode==='features'||r.feature===mode):mode==='bindings'?associationRows().filter(b=>!onlyKey||b.key===onlyKey):mode==='missing'?rows.filter(x=>!x.old):mode==='dims'?rows:mode==='groups'?groups:[...rows,...groups];
 if(!chosen.length)return toast('范围内没有待审查的候选，请切换范围或检查图层');
 const stamp=reviewStamp(),model=aiModel;
 const job=aiTask={controller:new AbortController(),progress:'准备原图…'};
 st.reviewError='';panel();
 try{
  const src=await sourceImage(),result=[],summaries=[];
  if(chosen[0].survey){
   const {data,box}=await surveyReview(src,model,job.controller.signal,activeSketch()?st.solution:null,partial);
   if(aiTask!==job||stamp!==reviewStamp())return;
   result.push(reconcileSurvey(data,box,rows,model));summaries.push(data.summary)
  }else{
   const live=()=>aiTask===job&&stamp===reviewStamp();
   const reviewed=await vSchedule(job,src,chosen,model,live,(n,total)=>{
    job.progress='已审查 '+n+' / '+total+' 项';if(step===4)panel()
   },partial);
   if(!live())return;
   result.push(...reviewed.results);summaries.push(...reviewed.summaries)
  }
  if(partial){
   st.ai.rows[index]=result[0];st.ai.selected=index;st.ai.summary=summaries[0]
  }else{
   result.sort((a,b)=>Number(a.state==='same')-Number(b.state==='same'));
   st.ai={stamp,model,scope:mode,region:st.region,page:D.page+1,rows:result,summary:summaries.join(' '),selected:0}
  }
  st.ai.time=new Date().toISOString();st.ai.filter='all';st.dirty=true;
  if(step!==4)toast('AI 审查完成，请查看建议')
 }catch(e){
  if(aiTask===job){st.reviewError=e.message==='Failed to fetch'?'无法连接工作台，请确认本机服务已启动。':e.message;toast('审查未完成，已保留原结果')}
 }finally{
  if(aiTask===job){aiTask=null;panel();draw();if(step===4&&!partial){
    $('panel').scrollTop=0;
    if(!st.reviewError&&st.ai?.rows[0]?.bind){setView(0);bindingFocus(st.ai.rows[0])}else if(!st.reviewError&&st.ai?.rows[0]?.pair){let z=st.ai.rows[0].pair;setView(0);locate(mid(...z),Math.max(D.w*.11,dist(...z)*1.45))}
   }}
 }
}

function reviewOverlay(m){
 const a=st.ai;if(!a||staleAI())return '';
 let g='';
 a.rows.forEach((r,i)=>{
  if(r.feature&&a.selected===i&&!r.obsolete)g+=vOverlay(r,m);
  if(r.survey&&a.selected===i)for(const t of r.missing)g+=circle(t.pos,14/m,'#ff835b',2);
  if(!r.pair)return;
  const chosen=a.selected===i,c=chosen?'#ffcb5b':r.state==='yes'?'#66f1c3':r.state==='pending'?'#ffa582':'#9db8df';
  if(r.bind&&chosen&&!r.obsolete){
   const b=work.bindings.find(x=>x.key===r.key);
   if(b)g+=bindingOverlay(b,m,r.action==='bind'&&r.state==='pending'?b.opts.find(x=>x.id===r.value):b.pick)
  }
  const p=r.pair.length===1?r.pair[0]:mid(...r.pair);
  if(chosen&&r.pair.length===2)g+=line(...r.pair,c,2)+r.pair.map(v=>circle(v,4/m,c,1,c)).join('');
  g+=circle(p,(chosen?13:8)/m,c,1.8,c+'22','data-ai="'+i+'" style="cursor:pointer"')
 });
 const r=a.rows[a.selected],bin=r&&!r.pair&&work.bins.get(r.key);
 if(bin)g+=path(bin.edges.map(([p,q,t])=>'M'+p+seg(p,q,t)).join(''),'#ff835b',2.25);
 return g
}
function focusReview(i){
 const a=st.ai;if(!a||staleAI())return;
 a.selected=i;const r=a.rows[i];if(a.filter==='pending'&&(r.obsolete||r.state!=='pending'))a.filter='all';
 panel();setView(0);
 if(r.feature)locate(r.pos,Math.max(vSpan(r.box)*1.6,D.owners.h*3));else if(r.survey&&r.missing.length)locate(r.missing[0].pos,D.owners.h*16);else if(r.bind)bindingFocus(r);else if(r.pair)locate(mid(...r.pair),Math.max(D.w*.11,dist(...r.pair)*1.45));else fit();
 $('aiDetail')?.scrollIntoView({block:'nearest'})
}
function decideReview(action){
 const a=st.ai;if(!a||aiTask||staleAI())return;
 const r=a.rows[a.selected];
 if(!r||r.obsolete||r.state==='same')return;
 if(r.bind)return bindingDecision(r,action);
 if(action==='yes'&&r.state==='pending'){
  if(r.feature){
   if(!vApply(r))return toast('候选已变化，请重新审查。')
  }else if(r.action==='read'){
   if((r.risk||r.source==='手动复核')&&!confirm('该值与倍率、已有公差或人工复核结果需要对照。确认已核实原图并采用 '+r.value+' mm？'))return;
   st.manual??={};st.aiLabels??={};
   r.before=[st.manual[r.key],st.aiLabels[r.key]];
   st.manual[r.key]=r.value;st.aiLabels[r.key]=r.value
  }else if(r.action==='exclude'){
   let g=work.bins.get(r.key);if(!g)return;
   if(g.edges.length>=work.lines.length&&!work.ids.length)return toast('该组包含全部剩余几何，不能整体排除');
   if(!confirm('将从当前范围的编辑版隐藏高亮的 '+g.edges.length+' 段线条。请核实其中没有零件轮廓。继续？'))return;
   st.hidden??={};st.hidden[r.key]=true
  }else return;
  r.state='yes'
 }else if(action==='no'&&r.state==='pending')r.state='no';
 else if(action==='undo'&&['yes','no'].includes(r.state)){
  if(r.state==='yes'){
   if(r.feature){if(!vApply(r,true))return toast('候选已变化，请重新审查。')}else if(r.pair){
    [st.manual,st.aiLabels].forEach((o,j)=>{if(r.before[j])o[r.key]=r.before[j];else delete o[r.key]})
   }else delete st.hidden[r.key]
  }
  r.state='pending'
 }else return;
 r.autoNote='';st.dirty=true;selM=-1;selG=-1;rebuild();
 // A changed reading can invalidate one specific association. Never replay
 // the suggestion against a different candidate set.
 for(const item of a.rows)if(item.bind){
  item.obsolete=!work.bindings.some(b=>b.key===item.key&&b.stamp===item.stamp)
 }
 a.stamp=reviewStamp();
 if(a.filter==='pending'&&r.state!=='pending'){
  let next=a.rows.findIndex(v=>!v.obsolete&&v.state==='pending');if(next>=0)return focusReview(next);
  a.filter='all'
 }
 panel();draw();
 toast(r.state==='yes'?(r.feature?'已更新几何关系，请重新求解':r.pair?'已更新匹配，请重新求解':'已从编辑版隐藏，原图证据仍可查看'):r.state==='no'?'已拒绝':'已撤销')
}
function saveReview(){
 const a=st.ai;
 const {stamp,...report}=a;
 const b=new Blob([JSON.stringify({...report,outdated:staleAI(),scaleAtDownload:st.scale},null,2)],{type:'application/json'});
 const el=document.createElement('a');el.download=docFile.name.replace(/\.pdf$/i,'')+'-P'+(D.page+1)+'-review.json';el.href=URL.createObjectURL(b);el.click();setTimeout(()=>URL.revokeObjectURL(el.href),4000)
}
function aiRowTitle(r){
 if(r.feature)return r.name+' · '+vStatus(r);
 if(r.bind)return r.old+' · '+(r.selected||'未绑定')+(r.action==='bind'&&r.value!==r.selected?' → '+r.value:'');
 return r.pair?(r.old||'待录入')+(r.action==='read'&&r.change?' → '+r.value:'')+' mm':r.name
}
function aiStatus(r){
 if(r.obsolete)return '已失效';
 return {same:'一致',no:'已拒绝',yes:'已采纳'}[r.state]||({classify:r.effect?'建议采纳':'待核实',bind:'建议改选',detach:'建议解绑',exclude:'建议排除',check:'待核实',read:r.risk?'有偏差':r.old?'建议修改':'补读'})[r.action]
}
function manualGroup(){
 const r=st.ai.rows[st.ai.selected];
 if(staleAI()||r.pair||r.action!=='check'||r.state!=='pending'||aiTask)return;
 r.action='exclude';decideReview('yes');r.action='check';panel()
}
function checkReading(){
 const r=st.ai.rows[st.ai.selected];
 const i=work.matches.findIndex(x=>(x.pair||x.pending)&&aiKey(x.pair||x.pending)===r.key);
 if(i<0)return toast('请先重新审查');
 go(3);matchPick(i);reviewLabel()
}
function aiDetail(r,i){
 if(!r)return '';
 let s='<div id="aiDetail" class="aiCard"><div class="row spread"><b>'+r.id+' · '+aiStatus(r)+'</b><button class="link" onclick="focusReview('+i+')">'+ic('scan')+'定位</button></div><strong>'+esc(aiRowTitle(r))+'</strong><p>'+esc(r.reason)+'</p>';
 if(r.obsolete)return s+note('本项引用已改变，请重新运行关联审查。','warning')+'</div>';
 if(r.bind&&r.localMap)s+='<div class="small">局部编号对应图元　'+esc(Object.entries(r.localMap).map(([a,b])=>a+' → '+b).join('，'))+'</div>';
 if(r.autoNote)s+=note(esc(r.autoNote),r.state==='pending'?'warning':'');
 if(r.survey)return s+'<div class="small">橙圈为待核对的估计位置。仅有模型判断时不改动几何。</div><button class="link" onclick="runReview('+i+')">重新比对</button></div>';
 if(r.feature){
  const n=vModel().features.findIndex(o=>o.uid===r.uid);
  s+='<div class="small">'+esc(r.uid)+' · 证据编号 '+esc(r.localId||r.id)+'</div>';
  if(n>=0)s+='<button class="link" onclick="vPreview('+n+','+i+')">查看原图和高亮证据</button>';
  if(r.feature==='A')s+='<div class="small">拟合半径 '+r.facts.radiusMM+' mm · 圆心角 '+r.facts.sweepDeg+'°'+(r.native?'':' · 最大误差 '+r.facts.maxErrorMM+' mm')+'</div>';
  if(r.feature==='P')s+='<div class="small">孔径 '+r.facts.diameterMM+' mm · '+(r.nx?r.nx+' 列 × '+r.ny+' 行':'圆周分布')+'</div>'
 }else if(r.bind)s+=bindingReviewInfo(r);else if(r.pair){
  s+='<div class="small">当前实测 '+fmt(dist(...r.pair)*st.scale,4)+' mm · '+esc(r.source)+'</div>';
  if(r.action==='read')s+='<div class="small">按倍率 '+r.ratio+' 复算，差值 '+r.residual+' mm</div>';
  if(r.risk)s+=note('偏差较大或公差信息缺失，请对照原图与比例。','warning')
 }else s+='<div class="small">橙红色为本组全部线条，请检查是否混有轮廓。</div>';
 if(!aiTask){
  s+='<div class="row aiActs">';
  if(r.state==='pending'){
   if(r.feature){if(r.effect)s+='<button class="btn blue" onclick="decideReview(&quot;yes&quot;)">'+(r.effect==='array'?'联动阵列':r.effect==='lines'?'保留折线':'恢复圆弧')+'</button>'}
   else if(r.action!=='check')s+='<button class="btn blue" onclick="decideReview(&quot;yes&quot;)">'+(r.bind?(r.action==='detach'?'仅作参考':'采纳关联'):r.pair?'采纳读数':'排除此组')+'</button>';
   else s+=r.bind?'':r.pair?'<button class="btn" onclick="checkReading()">手动录入</button>':'<button class="btn" onclick="manualGroup()">人工排除</button>';
   s+='<button class="btn" onclick="decideReview(&quot;no&quot;)">拒绝</button>'
  }
  if(['yes','no'].includes(r.state))s+='<button class="btn" onclick="decideReview(&quot;undo&quot;)">撤销</button>';
  if(r.state!=='yes')s+='<button class="link" onclick="runReview('+i+')">单项复审</button>';
  s+='</div>'
 }
 return s+'</div>'
}
function aiFilter(){
 const a=st.ai;a.filter=a.filter==='pending'?'all':'pending';
 if(a.filter==='pending'&&(a.rows[a.selected].obsolete||a.rows[a.selected].state!=='pending'))return focusReview(a.rows.findIndex(v=>!v.obsolete&&v.state==='pending'));
 panel()
}
function reviewPanel(){
 const a=st.ai,{rows,groups}=candidates(),n=rows.filter(r=>!r.old).length;
 const m=vModel();
 const scopes=[['features','视图、圆弧与阵列',m.features.length],['V','视图与分区',m.totals.V],['A','圆弧与圆角',m.totals.A],['P','孔阵列',m.totals.P],['survey','整图查漏与轮廓比对',1],['bindings','尺寸与图元关联',work.bindings.length],['all','尺寸与线组',rows.length+groups.length],['missing','仅缺失读数',n],['dims','全部箭头对',rows.length],['groups','仅线组',groups.length]];
 const count=scopes.find(([v])=>v===(st.aiScope||'bindings'))[2];
 let h=head(ic('sparkles')+'AI 审查',(st.region||D.areaBox?'选区':'整页')+' · '+rows.length+' 组双箭头，'+n+' 组缺读数，'+groups.length+' 个线组');
 h+='<div class="aiBody">'+vCards();
 if(D.paper.size)h+='<div class="small">审查画布显示原图。<button class="link" onclick="go(1)">查看筛选后的轮廓</button></div>';
 if(aiTask)h+='<div class="aiRunning" role="status">'+ic('sparkles')+esc(aiTask.progress)+'<button class="link" onclick="stopReview()">停止</button></div>';
 else{
  h+='<div class="aiControls"><div class="row"><select aria-label="审查模型" onchange="aiModel=this.value">'+aiModels.map(v=>'<option value="'+esc(v)+'" '+(v===aiModel?'selected':'')+'>'+esc(modelNames[v]||v)+'</option>').join('')+'</select><button class="link" onclick="refreshModels()" '+(modelRequest?'disabled':'')+'>'+(modelRequest?'查询中':'刷新模型')+'</button></div>'+
  '<select aria-label="审查范围" onchange="st.aiScope=this.value;panel()">'+scopes.map(([v,t,c])=>'<option value="'+v+'" '+(v===(st.aiScope||'bindings')?'selected':'')+'>'+t+'（'+c+'）</option>').join('')+'</select>'+
  '<button class="btn fill blue" onclick="runReview()" '+(!count||modelRequest?'disabled':'')+'>'+ic('sparkles')+(a?'重新审查':'运行审查')+' · '+count+' 项</button></div>'+
  '<div class="small"><button class="link" onclick="accountMenu()">'+esc(aiDestination())+' ›</button> '+(planAccount()?usageLink:'')+'</div>'+
  '<div class="small">运行时将'+(st.region||D.areaBox?'选区':'整页')+'原图（含隐藏图层）、局部图和候选信息发至所选服务。采纳前不改图。</div>';
  if(aiNetwork||st.reviewError)h+=note(esc(aiNetwork||st.reviewError),'warning')
 }
 if(!a){
  h+=hiddenPanel()+(count?'<div class="aiHint"><b>核对尺寸对应的几何对象</b><p>默认追踪引线和尺寸界线，核对圆心、端点与弧。可切换范围单独审查读数或线组。可用画布裁剪工具限定范围。</p><p>采纳后仍需确认孔距和标注。可随时跳过此步。</p></div>':note('没有该类型的候选。请切换审查范围、保留尺寸线或检查选区。'));
 }else{
  const pending=a.rows.filter(r=>!r.obsolete&&r.state==='pending').length;
  h+='<div class="row spread aiReport"><b>审查结果</b><button class="link" onclick="saveReview()">'+ic('download')+'JSON 报告</button></div>';
  if(staleAI())h+=note('范围、倍率或读数已变更，旧建议已锁定。请重新审查。','warning')+hiddenPanel();
  else{
   h+='<div class="small">'+esc(a.model)+' · '+a.rows.filter(v=>v.state==='yes').length+' 项采纳 · '+pending+' 项待处理 · '+a.rows.filter(v=>v.cached).length+' 项复用</div>'+
   '<details><summary>查看模型摘要</summary><p>'+esc(a.summary)+'</p></details>'+aiDetail(a.rows[a.selected],a.selected)+
   '<div class="row spread"><button class="link" onclick="fit()">查看全图</button>'+(pending?'<button class="link" onclick="aiFilter()">'+(a.filter==='pending'?'显示全部':'只看待处理')+'</button>':'')+'</div><div class="aiList">';
   a.rows.forEach((r,i)=>{
    if(a.filter==='pending'&&(r.obsolete||r.state!=='pending'))return;
    h+='<button class="aiRow '+(a.selected===i?'chosen':'')+'" onclick="focusReview('+i+')" title="'+esc(aiRowTitle(r))+'"><small>'+r.id+'</small><span class="txtcut">'+esc(aiRowTitle(r))+'</span><em class="'+r.state+'">'+aiStatus(r)+'</em></button>'
   });
   h+='</div>'+hiddenPanel()+roundSwitch()+'<div class="small">采纳后更新引用与预览。要按公称值移动图元，请运行全图约束求解。</div>';
   if(work.suggestion)h+='<button class="link" onclick="go(0)">核对建议倍率 '+work.suggestion+'</button>';
   h+='<button class="btn fill" onclick="'+(work.ids.length>1?'batch()':'go(3)')+'">'+(work.ids.length>1?'复核孔距并添加标注':'查看尺寸匹配')+'</button>'
  }
 }
 return h+'</div>'
}
