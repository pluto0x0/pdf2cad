'use strict';
const $=id=>document.getElementById(id),$$=s=>[...document.querySelectorAll(s)];
const ic=(n,c='')=>'<svg class="ic '+c+'" viewBox="0 0 24 24" aria-hidden="true">'+(icons[n]||icons.info)+'</svg>';
$$('[data-i]').forEach(e=>e.outerHTML=ic(e.dataset.i));
const esc=t=>String(t).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'),fmt=(n,d=4)=>Number(n.toFixed(d)),num=n=>n.toLocaleString('en-US'),dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2],surf=$('surface'),cnv=$('canvas');
const colors=['#58e3d3','#a99dff','#d1ddf7','#f7b556','#90add1','#71b8ff','#ec9dae','#ffc370','#7accc6','#d4aef5','#9cb1d9','#fa9879','#9ce2ad'];
const chip=(s,c='')=>'<span class="chip '+c+'">'+s+'</span>',stat=(n,v)=>'<div class="stat"><small>'+n+'</small><b>'+v+'</b></div>',lab=(n,v)=>'<div class="lab"><span>'+n+'</span><span>'+v+'</span></div>',note=(s,c='')=>'<div class="note '+c+'">'+s+'</div>';
const stages=[['file-input','矢量导入'],['layers','图元分类'],['scan-line','轮廓修复'],['ruler','尺寸匹配'],['sparkles','AI 审查'],['sliders-horizontal','约束求解'],['badge-check','标注与导出']];
let D=null,docFile=null,states={},st,step=0,view=0,activeTool=0,slider=.5,cam={},drag,points=[],timeout,selG=-1,selM=-1,sel=-1,search='',W,H,work,busy=false,measureMode='',pick1=-1,space=false;
const path=(d,c,w=1,f='none',a='')=>'<path d="'+d+'" class="geo" fill="'+f+'" stroke="'+c+'" stroke-width="'+w+'" '+a+'/>';
const line=(a,b,c,w,extra='')=>path('M'+a.slice(0,2)+'L'+b.slice(0,2),c,w,'none',extra);
const circle=(a,r,c,w=1.5,f='none',attr='')=>'<circle cx="'+a[0]+'" cy="'+a[1]+'" r="'+r+'" stroke="'+c+'" stroke-width="'+w+'" class="geo" fill="'+f+'" '+attr+'/>';
function toast(s){clearTimeout(timeout);$('message').textContent=s;$('message').hidden=false;timeout=setTimeout(()=>$('message').hidden=true,3400)}
function initExportActions(){
 const bridge=window.cadflowDesktop&&window.chrome?.webview;
 if(!bridge)return;
 const card=$('savedExport'),name=$('savedName');
 $('dismissExport').onclick=()=>card.hidden=true;
 bridge.addEventListener('message',({data})=>{
  if(data?.type!=='export')return;
  if(data.error){
   if(!data.id)card.hidden=true;
   toast(data.error);return
  }
  if(!data.id||!data.name)return;
  name.textContent=name.title=data.name;
  $('openExport').onclick=()=>bridge.postMessage('export:open:'+data.id);
  $('showExport').onclick=()=>bridge.postMessage('export:folder:'+data.id);
  card.hidden=false
 })
}
function modal(t,h){$('dlgTitle').textContent=t;$('dlg').innerHTML=h;if(!$('dialog').open)$('dialog').showModal()}
function fail(t){modal('操作未完成',note(esc(t),'warning'))}
function lock(t){busy=!!t;$('busy').hidden=!busy;$('busytext').textContent=t}
async function req(u,b){
 let r;try{r=await fetch(u,{method:'POST',headers:{'X-CADFlow':'1'},body:b})}catch(e){throw Error('连接不到本地服务，请重新运行启动脚本。')}
 if(!r.ok)throw Error((await r.json()).error||'请求失败');return r
}
async function sample(){
 try{
  const res=await fetch('/sample.pdf');
  if(!res.ok)throw Error();
  await openPDF(new File([await res.blob()],'三孔板.pdf',{type:'application/pdf'}))
 }catch{fail('示例加载失败，请检查本机服务。')}
}
function upload(){if(!busy)$('pdf').click()}
$('pdf').onchange=e=>{if(e.target.files[0])openPDF(e.target.files[0]);e.target.value=''};
window.ondragover=e=>{e.preventDefault();if(!busy&&e.dataTransfer.types.includes('Files'))$('dropmask').hidden=false};
window.ondragleave=e=>{if(e.relatedTarget==null)$('dropmask').hidden=true};
window.ondrop=e=>{e.preventDefault();$('dropmask').hidden=true;if(!busy&&e.dataTransfer.files[0])openPDF(e.dataTransfer.files[0])};
async function openPDF(file,page=0,record=null,reselect=false){
 if(!file||busy)return;
 if(/\.json$/i.test(file.name))return loadSketch(file,record);
 if(file.size>60*1024**2)return fail('单个文件上限为 60 MB。');
 lock('正在读取图纸第 '+(page+1)+' 页…');
 try{
  const switching=file!==docFile;
  let data;
  try{data=await (await req('/parse?page='+page,file)).json()}
  catch(e){
   if(!(record||preferences.auto&&preferences.design&&preferences.ai&&aiEnabled())||!/\.pdf$/i.test(file.name))throw e;
   data=await (await req('/parse?image=1&page='+page,file)).json()
  }
  const saved=switching?record?.state?.states[page]:states[page];
  const pending=switching?record?.state?.drafts.some(([p])=>p===page):areaDrafts.has(page);
  const resume=saved&&!reselect&&!pending;
  if(resume){
   // Refresh pre-2.2.1 thread previews with the same local solver used on export.
   const cached=saved.solution;
   if(cached?.model?.kind==='design'&&cached.output?.threads?.some(t=>!t.drill&&!t.inner_source)){
    saved.solution=await askSolver({model:cached.model,values:cached.values})
   }
   data=areaFilter(data,saved.areas);
   data.image=await areaImage(data,saved.areas)
  }
  if(switching){
   if(!await leaveProject())return;
   await attachProject(file,record)
  }else{cancelQuick();stopReview()}
  $('savedExport').hidden=true;
  docFile=file;$('app').classList.remove('project');
  $('app').classList.remove('start');$('welcome').hidden=true;
  $('page').innerHTML=Array.from({length:Math.min(5000,data.n)},(_,i)=>'<option value="'+i+'">第 '+(i+1)+' / '+data.n+' 页</option>').join('');
  $('page').value=page;$('page').hidden=data.n===1;
  if(resume)enterPage(data,saved,saved.areas,record?.state?.step);
  else startPicking(data)
 }catch(e){if(D)$('page').value=D.page;fail(e.message)}
 finally{lock('')}
}
$('page').onchange=e=>openPDF(docFile,+e.target.value);
function pageState(areas){
 return {areas,fitCircles:true,enabled:D.layers.map(()=>true),scale:1,eps:.1,repair:false,fill:true,text:false,region:null,min:0,edits:{},dims:[],dirty:false}
}
function enterPage(data,saved,areas,resumeStep=0){
 findRoundPaths(data);
 const first=!saved;
 endPicking();
 D=data;work=null;st=states[D.page]=saved||pageState(areas);
 sel=-1;selG=-1;selM=-1;search='';measureMode='';cam={};mode(0);rebuild();
 if(first&&D.owners.objects.size){st.repair=true;st.tangent=true;rebuild()}
 if(first&&work.scaleCount>=3&&work.scaleCount>=work.pairs*.7&&Math.abs(work.suggestion-1)>.001){st.scale=work.suggestion;st.eps=Math.max(.1,.069*st.scale);st.fromDims=true;rebuild()}
 showSimple(first?preferences.auto:isSimple());go(isSimple()?6:resumeStep);
 if(first&&preferences.auto){
  if(preferences.design&&preferences.ai&&aiEnabled())launchDesign();else launchQuick()
 }
 if(!quickJob&&!work.lines.length&&!work.ids.length)toast('未发现矢量几何，可在原图上量取距离。')
}
// Offer a reversible fit for circular outlines from mixed strokes. The PDF
// remains the source of truth until the user opts in.
// Classify the imported selection once. An advanced crop can cut off an arrow, but
// must not turn the surviving part of an extension line into a model edge.
function classifyPaper(data){
 const marks=new Map(),{w,h,lines}=data;
 const pts=e=>[e.slice(0,2),e.slice(2,4)];
 const pk=p=>p.map(x=>Math.round(x*1000)).join(',');
 const ek=e=>pts(e).map(pk).sort().join('|');
 const triangles=[],tips=new Map(),weights=new Set();
 for(let i=2;i<lines.length;i++){
  const s=lines.slice(i-2,i+1),width=s[0][7],l=s[0][5];
  if(!width||s.some(e=>e[4]||e[5]!==l||e[6]||e[7]!==width))continue;
  if(s.some((e,j)=>dist(e.slice(2,4),s[(j+1)%3])>.002))continue;
  const [p,q,r]=s.map(e=>e.slice(0,2));
  const [a,b,t]=[[p,q,r],[q,r,p],[r,p,q]].sort((x,y)=>dist(x[0],x[1])-dist(y[0],y[1]))[0];
  const base=dist(a,b),root=mid(a,b),len=dist(t,root);
  if(base<.03||len<2*base||len>8*base||Math.abs(dist(t,a)-dist(t,b))>.12*base)continue;
  const v={t,len,l,width,s,dx:(t[0]-root[0])/len,dy:(t[1]-root[1])/len};
  triangles.push(v);tips.set(pk(t),v)
 }
 if(triangles.length<6)return marks;
 // Require multiple dimension shafts bounded by opposite triangles of the
 // same physical width, plus an independent, heavier connected outline.
 const paired=new Set(),axes=[];
 for(const e of lines){
  if(e[6]||e[4])continue;
  const [p,q]=pts(e),a=tips.get(pk(p)),b=tips.get(pk(q)),len=dist(p,q);
  if(!a||!b||paired.has(a)||paired.has(b)||a.l!==b.l||e[5]!==a.l||a.width!==b.width||a.width!==e[7])continue;
  if(a.dx*b.dx+a.dy*b.dy>-.995||Math.abs((p[0]-q[0])*a.dx+(p[1]-q[1])*a.dy)<.995*len)continue;
  paired.add(a);paired.add(b);axes.push(a.len,b.len);weights.add(a.width)
 }
 if(paired.size<6||weights.size!==1)return marks;
 const [thin]=weights,typ=axes.sort((a,b)=>a-b)[axes.length>>1];
 const arrows=triangles.filter(a=>a.width===thin&&a.len>=typ*.75&&a.len<=typ*1.3);
 if(arrows.length>2000||arrows.length*lines.length>8e6)return marks;
 const heavy=new Map(),model=new Set();
 for(const e of lines)if(!e[6]&&e[7]>=thin*1.6){
  const [p,q]=pts(e);
  for(let [a,b] of [[p,q],[q,p]]){
   const k=pk(a);if(!heavy.has(k))heavy.set(k,[]);
   heavy.get(k).push(pk(b))
  }
 }
 // Stop if no separate non-frame closed chain can be proved.
 let proved=false;
 for(const k of heavy.keys()){
  if(model.has(k))continue;
  let pending=[k],closed=true,x0=w,y0=h,x1=0,y1=0;
  for(let a of pending){
   if(model.has(a))continue;
   model.add(a);const ns=heavy.get(a);
   if(ns.length!==2)closed=false;
   const [x,y]=a.split(',').map(v=>v/1000);
   x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
   pending.push(...ns.filter(b=>!model.has(b)))
  }
  if(closed&&Math.min(x1-x0,y1-y0)>typ&&x1-x0<.8*w&&y1-y0<.8*h){proved=true;break}
 }
 if(!proved)return marks;
 const triangleEdges=new Set();
 for(const a of arrows)for(const e of a.s)triangleEdges.add(ek(e));
 const anchors=arrows.filter(a=>paired.has(a));
 for(const e of lines){
  if(e[4])continue;
  if((e[6]||e[7]===thin)&&triangleEdges.has(ek(e))){marks.set(e,'arrow');continue}
  if(e[6]||e[7]!==thin)continue;
  const [p,q]=pts(e),len=dist(p,q),dx=(q[0]-p[0])/len,dy=(q[1]-p[1])/len;
  for(const a of arrows){
   if(a.l!==e[5])continue;
   const near=Math.min(dist(a.t,p),dist(a.t,q)),dot=Math.abs(dx*a.dx+dy*a.dy);
   if(near<.01&&dot>.99){marks.set(e,'dimension');break}
   if(!paired.has(a)||near>1.6*a.len||dot>.015)continue;
   const x=a.t[0]-p[0],y=a.t[1]-p[1],d=x*dx+y*dy;
   if(Math.abs(x*dy-y*dx)<.025&&d>.08&&d<len-.08){marks.set(e,'dimension');break}
  }
 }
 // Centre crosses and their short, collinear ticks. Never remove an edge
 // just because its pen weight matches an annotation.
 const short=lines.filter(e=>!marks.has(e)&&!e[6]&&!e[4]&&e[7]===thin&&dist(...pts(e))<typ*1.8);
 const rays=new Map();
 for(const e of short)for(const p of pts(e)){
  const k=pk(p);if(!rays.has(k))rays.set(k,[]);rays.get(k).push(e)
 }
 for(const [k,arms] of rays){
  if(arms.length!==4)continue;
  const [x,y]=k.split(',').map(v=>v/1000);
  const ends=arms.map(e=>pts(e).find(p=>pk(p)!==k));
  if(ends.some(p=>!p))continue;
  const span=ends.map(p=>dist(p,[x,y]));
  if(Math.max(...span)-Math.min(...span)>.03||Math.min(...span)<.4*typ)continue;
  if(![[1,0],[-1,0],[0,1],[0,-1]].every(([u,v])=>ends.some(([a,b])=>u*(a-x)+v*(b-y)>.999*span[0])))continue;
  let ticks=short.filter(e=>{
   const [[a,b],[c,d]]=pts(e),r=dist([x,y],mid([a,b],[c,d]));
   return r>1.6*span[0]&&r<3.2*span[0]&&(Math.max(Math.abs(x-a),Math.abs(x-c))<.025||Math.max(Math.abs(y-b),Math.abs(y-d))<.025)
  });
  if(ticks.length===4)for(const e of [...arms,...ticks])marks.set(e,'center')
 }
 // A page border must span all four margins. Require a ruled title block
 // before hiding the strokes and filled lettering in that strip.
 const borders=lines.filter(e=>!e[4]&&!e[6]&&(
   (Math.abs(e[0]-e[2])>.8*w&&Math.abs(e[1]-e[3])<.02)||
   (Math.abs(e[1]-e[3])>.8*h&&Math.abs(e[0]-e[2])<.02)));
 const yy=borders.filter(e=>Math.abs(e[1]-e[3])<.02).map(e=>e[1]);
 const xx=borders.filter(e=>Math.abs(e[0]-e[2])<.02).map(e=>e[0]);
 if(Math.min(...xx)<.12*w&&Math.max(...xx)>.88*w&&Math.min(...yy)<.1*h&&Math.max(...yy)>.9*h){
  const bottom=Math.min(...yy.filter(y=>y>.78*h)),top=Math.max(...yy.filter(y=>y<.1*h)),base=Math.max(...yy);
  const ruled=lines.filter(e=>!e[6]&&Math.abs(e[0]-e[2])<.02&&Math.abs(Math.min(e[1],e[3])-bottom)<.08&&Math.max(e[1],e[3])>base-.06*h);
  const beyond=lines.some(e=>e[7]>thin&&!e[6]&&Math.max(e[1],e[3])>bottom+.1&&Math.min(e[1],e[3])>=bottom-.06&&
    (e[4]||Math.min(Math.abs(e[0]-e[2]),Math.abs(e[1]-e[3]))>.02||Math.min(e[1],e[3])>bottom+.1&&Math.max(e[1],e[3])<base-.06*h));
  if(!beyond&&ruled.length>=5&&anchors.every(a=>a.t[1]<bottom)){
   for(const e of borders)if(Math.abs(e[0]-e[2])<.02?(e[0]<.12*w||e[0]>.88*w):(e[1]<.1*h||e[1]>=bottom))marks.set(e,'border');
   for(const e of lines){
    if(Math.min(e[1],e[3])>=bottom-.06&&Math.max(e[1],e[3])<=h+.01&&Math.min(e[0],e[2])>=0&&Math.max(e[0],e[2])<=w)marks.set(e,'border');
    if(Math.max(e[1],e[3])<=top+.02&&Math.abs(e[0]-w/2)<.01*w&&Math.abs(e[0]-e[2])<.01)marks.set(e,'border')
   }
  }
 }
 return marks
}


// Stable ids are indices into the unmodified PDF page. A shared witness may
// belong to two or more dimensions. Geometry and PDF evidence never share a list.
function dimKey(pair){return pair.slice(0,2).map(p=>p.join('/')).sort().join('|')}
// Sample for containment only. Keep the original analytic arcs for CAD.
function loopPoints(v){
 const pts=[];
 for(let i=0;i<v.length;i++){
  const [x,y,t]=v[i],[u,w]=v[(i+1)%v.length];
  pts.push([x,y]);if(!t)continue;
  const f=(1-t*t)/(4*t),a=(x+u)/2-(w-y)*f,b=(y+w)/2+(u-x)*f;
  const angle=4*Math.atan(t),n=Math.ceil(Math.abs(angle)/.05);
  for(let j=1;j<n;j++){
   const c=Math.cos(angle*j/n),s=Math.sin(angle*j/n);
   pts.push([a+(x-a)*c-(y-b)*s,b+(x-a)*s+(y-b)*c])
  }
 }
 return pts
}
function encloses(poly,[x,y],radius=0){
 let inside=false;
 for(let i=0,j=poly.length-1;i<poly.length;j=i++){
  const [a,b]=poly[j],[c,d]=poly[i],dx=c-a,dy=d-b;
  if((b>y)!==(d>y)&&x<a+dx*(y-b)/dy)inside=!inside;
  if(radius){
   const t=Math.max(0,Math.min(1,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1)));
   if(Math.hypot(x-a-t*dx,y-b-t*dy)<radius)return false
  }
 }
 return inside
}
function restoreInterior(ev,roles,claims,circles,h){
 // Trace potential hosts independently of paper strokes, with the same
 // mutual-nearest joins as the repair stage. Never claim a witness or leader.
 const cfg={repair:true,tangent:true,scale:1,eps:.069};
 const host=ev.filter(e=>!e[4]&&!roles.has(D.lines[e.id])&&!D.fitSkip.has(D.lines[e.id])&&/^(DRAW|PART|PROFILE|零件|轮廓)$/i.test(D.layers[e[3]]));
 const outlines=traceLoops(host,cfg).shapes.filter(([,closed,v])=>closed&&v.length>=3&&v.length<=3000)
  .map(([,_,v])=>loopPoints(v)).filter(v=>v.length<12000&&Math.abs(v.reduce((a,[x,y],i)=>a+x*v[(i+1)%v.length][1]-y*v[(i+1)%v.length][0],0))>64*h*h);
 if(!outlines.length)return [];
 const eligible=l=>!/^(DIM|BORDER|FRAME|CENTER|CENTRE|HIDDEN|TEXT|NOTE|标注|尺寸|图框|标题栏|中心线|虚线|文字)/i.test(D.layers[l]);
 let round=0,inner=0,budget=8e6;
 for(let i of circles){
  const p=D.circles[i],r=p[2]/2;
  if(!eligible(p[3])||r<.75*h)continue;
  if(outlines.some(poly=>(budget-=poly.length)>0&&encloses(poly,p,r))){
   circles.delete(i);round++
  }
 }
 // An isolated open angle line or dashed centre arc cannot qualify as
 // a slot. Require two round ends on a closed chain within one outline.
 const arcs=ev.filter(e=>e[2]&&!e[4]&&eligible(e[3])&&roles.get(D.lines[e.id])==='review'&&!claims.has(e.id)&&!D.fitSkip.has(D.lines[e.id]));
 const paths=traceLoops(arcs,cfg,true);
 paths.shapes.forEach(([,closed,v],i)=>{
  if(!closed||v.length!==4||!v.every(p=>p[2]))return;
  const caps=v.flatMap((p,j)=>Math.abs(Math.abs(p[2])-1)<.002?[j]:[]);
  if(caps.length!==2||caps[1]-caps[0]!==2)return;
  const widths=caps.map(j=>dist(v[j],v[(j+1)%4]));
  if(widths[0]<h||Math.abs(widths[0]-widths[1])>.02*widths[0])return;
  const pts=loopPoints(v);
  if(!outlines.some(poly=>(budget-=poly.length*pts.length)>0&&pts.every(p=>encloses(poly,p))))return;
  for(const id of paths.members[i])roles.delete(D.lines[id]);
  inner++
 });
 return [round&&round+' 个整圆',inner&&inner+' 条弧形槽'].filter(Boolean)
}

// A diameter callout may consist of independent, rotated text runs. A
// radial leader must actually hit this circle and point along its radius.
function readBoreLabels(leaders,diameters,circles,ev,h){
 if(!work.suggestion||!leaders.length)return;
 const tokens=D.texts,marks=tokens.filter(t=>/^[ØøΦ∅⌀]$/.test(t[2]));
 if(marks.length*(tokens.length+leaders.length*D.circles.length)>3e6)return;
 for(const m of marks){
  const H=m[3],a=m[4]*Math.PI/180,dx=Math.cos(a),dy=Math.sin(a);
  const local=(p,q)=>[((p[0]-q[0])*dx+(p[1]-q[1])*dy)/H,((p[1]-q[1])*dx-(p[0]-q[0])*dy)/H];
  const same=t=>Math.abs(t[4]-m[4])<5&&dist(t,m)<H*5;
  const row=tokens.filter(same);
  const vals=row.filter(t=>{
   const [x,y]=local(t,m);
   return x>.18&&x<1.2&&Math.abs(y)<.15&&t[3]>.75*H&&/^[0-9]+([.,][0-9]+)?$/.test(t[2])
  });
  if(vals.length!==1)continue;
  const val=vals[0],pos=val.slice(5,7),target=Number(val[2].replace(',','.'));
  const options=[];
  for(let o of leaders){
   const p=o.pair[0],[x,y]=local(pos,p);
   if(Math.abs(y)>1.2||Math.abs(x)>6)continue;
   D.circles.forEach((c,i)=>{
    const r=dist(c,p);
    if(circles.has(i)||!r||Math.abs(r-c[2]/2)>.08||Math.abs(c[2]*work.suggestion-target)>Math.max(.09,.003*target))return;
    if(Math.abs((p[0]-c[0])*dx+(p[1]-c[1])*dy)<.995*r)return;
    if(![...o.axis].some(id=>{
     const [a,b]=ev[id],len=dist(a,b);
     return Math.abs((a[0]-b[0])*dx+(a[1]-b[1])*dy)>.99*len&&dist(pos,mid(a,b))<len/2+H
    }))return;
    options.push({i,owner:o})
   })
  }
  if(options.length!==1||diameters.some(d=>d.i===options[0].i))continue;
  // Two signed offsets in parallel rows, read in the rotated text frame.
  const small=row.filter(t=>t[3]>.35*H&&t[3]<.72*H);
  const rows=[];
  for(let sign of small.filter(t=>/^[+−-]$/.test(t[2]))){
   const [x,y]=local(sign,pos);
   if(x<.3||x>2||Math.abs(y)>.8)continue;
   const nums=small.filter(t=>{
    const [u,v]=local(t,sign);
    return u>.15&&u<.9&&Math.abs(v)<.13&&/^0[.,]\d{1,5}$/.test(t[2])
   });
   if(nums.length===1)rows.push({x,y,text:sign[2].replace('−','-')+nums[0][2].replace(',','.')})
  }
  rows.sort((a,b)=>a.y-b.y);
  const tol=rows.length===2&&rows[1].y-rows[0].y>.3&&Math.abs(rows[0].x-rows[1].x)<.18&&+rows[0].text>+rows[1].text?rows.map(t=>t.text):null;
  diameters.push({...options[0],target,label:'Ø'+target,pos,tol,rim:true,source:'孔缘引线 · PDF 文字'})
 }
}

function pageOwnership(){
 if(D.owners||D.project)return;
 const save={st,work},old=D.paper;
 try{
  st={};work={evidence:D.lines.map(([x,y,u,v,t,l,f],i)=>Object.assign([[x,y],[u,v],t,l,f],{id:i})),texts:D.texts};
  work.textVals=dimensionTexts();matchDims();
  const ev=work.evidence,claims=new Map(),roles=new Map(old),all=[],objects=new Map(),allTips=work.tips;
  let lengths=work.arrowPairs.map(p=>p[3]).sort((a,b)=>a-b);
  const h=lengths[lengths.length>>1]||Math.min(D.w,D.h)/90,eps=Math.min(.11,Math.max(.028,h*.02));
  const key=p=>p.map(x=>Math.round(1000*x)).join('/'),unit=(p,q)=>{const d=dist(p,q)||1;return [(p[0]-q[0])/d,(p[1]-q[1])/d]},dot=(a,b)=>a[0]*b[0]+a[1]*b[1],sub=(a,b)=>[a[0]-b[0],a[1]-b[1]],cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
  const ends=new Map(),triangles=new Map(),point=(map,p,v)=>{let k=key(p);if(!map.has(k))map.set(k,[]);map.get(k).push(v)};
  for(let e of ev)for(let p of e.slice(0,2))point(ends,p,e);
  for(let i=0;i<ev.length-2;i++){
   const s=ev.slice(i,i+3);
   if(s.some((e,n)=>e[2]||e[3]!==s[0][3]||e[4]!==s[0][4]||dist(e[1],s[(n+1)%3][0])>.002))continue;
   let [b,c,t]=s.map((e,j)=>[e[0],e[1],s[(j+2)%3][0]]).sort((x,y)=>dist(x[0],x[1])-dist(y[0],y[1]))[0];
   let r=mid(b,c),z=dist(t,r),w=dist(b,c);
   if(w>.02&&z>1.3*w&&z<8*w&&Math.abs(dist(t,b)-dist(t,c))<w*.22)point(triangles,t,{r,s})
  }
  const claim=(o,e,k)=>{
   if(!e)return;
   o[k].add(e.id);
   if(!claims.has(e.id))claims.set(e.id,[]);
   claims.get(e.id).push(o.id);roles.set(D.lines[e.id],k==='arrows'?'arrow':'dimension')
  };
  function object(pair){
   const o={id:all.length+1,pair,arrows:new Set(),axis:new Set(),witness:new Set(),glyphs:new Set(),refs:[],features:[]};
   all.push(o);return o
  }
  function arrow(o,t,r){
   let tri=(triangles.get(key(t))||[]).filter(q=>dist(q.r,r)<eps);
   for(let q of tri)for(let e of q.s)claim(o,e,'arrows');
   for(let e of ends.get(key(t))||[])if(e[4]&&dist(e[0],e[1])<1.3*dist(t,r)&&Math.abs(dot(unit(...e),unit(t,r)))>.92)claim(o,e,'arrows')
  }
  const paired=new Set(),straight=ev.filter(e=>!e[2]&&!e[4]);
  for(const m of work.matches){
   const pair=m.pair||m.pending;if(!pair)continue;
   const rec=work.pairIndex.get(dimKey(pair));if(!rec)continue;
   let [a,b,u,z,external,i,j,shaft]=rec;
   const o=object(pair);objects.set(dimKey(pair),o);
   o.len=z;o.label=m.label;
   for(let v of [i,j]){paired.add(v);arrow(o,...allTips[v])}
   if(shaft)claim(o,shaft,'axis');
   for(let id of m.glyphs||[])claim(o,ev[id],'glyphs');
   if(rec.dash){
    for(const e of rec.dash.axis)claim(o,e,'axis');
    o.segmented=true;
    o.refs=rec.dash.witnesses.map((rows,k)=>{
     const t=pair[k];let ref=t;
     for(const e of rows){
      claim(o,e,'witness');
      for(const p of e.slice(0,2))if(dist(p,t)>dist(ref,t))ref=p
     }
     return ref
    });
    continue
   }
   const L=dist(a,b),normal=[-u[1],u[0]],tol=Math.min(.16,Math.max(eps,z*.016));
   for(let t of pair){
    let candidates=[];
    for(let e of straight){
     let [p,q]=e,v=unit(p,q),d=dist(p,q),along=dot(sub(t,q),v);
     if(Math.abs(dot(v,u))>.02||Math.abs(cross(sub(t,q),v))>tol||along< -tol||along>d+tol)continue;
     let near=Math.min(along,d-along),far=Math.max(along,d-along);
     if(near>1.6*z||far<.45*z)continue;
     let end=along>d-along?q:p;
     // A line terminating on the dimension may also be a boundary.
     if(near<tol&&!(roles.has(D.lines[e.id])||/^(DIM|标注)/i.test(D.layers[e[3]])))continue;
     candidates.push({e,end,far})
    }
    candidates.sort((a,b)=>b.far-a.far);
    let ref=candidates[0]?.end||t;
    for(const c of candidates)if(dist(c.end,ref)<.12*z)claim(o,c.e,'witness');
    o.refs.push([t[0]+normal[0]*dot(sub(ref,t),normal),t[1]+normal[1]*dot(sub(ref,t),normal)]);
   }
   for(let e of straight){
    const [p,q]=e;
    if(Math.abs(cross(sub(p,b),u))>tol||Math.abs(cross(sub(q,b),u))>tol)continue;
    let [x,y]=[p,q].map(t=>dot(sub(t,b),u)).sort((a,b)=>a-b);
    if(x>=-tol&&y<=L+tol&&(!external||shaft))claim(o,e,'axis');
    if(external&&Math.min(dist(p,a),dist(p,b),dist(q,a),dist(q,b),...[i,j].flatMap(k=>[dist(p,allTips[k][1]),dist(q,allTips[k][1])]))<tol&&dist(p,q)<z*6)claim(o,e,'axis')
   }
  }
  // Leaders can start at a hole centre, an arc, or a witness. A naked
  // triangle, including a glyph on a title block, is not evidence of a leader.
  const leaders=[];
  for(let i=0;i<allTips.length&&i<3000;i++){
   if(paired.has(i))continue;
   let [t,r]=allTips[i],z=dist(t,r),axis=unit(t,r);
   if(z<h*.36||z>h*2.7)continue;
   const edges=(straight.length*allTips.length<8e6?straight.filter(e=>Math.min(dist(t,e[0]),dist(t,e[1]),dist(r,e[0]),dist(r,e[1]))<eps):[...(ends.get(key(t))||[]),...(ends.get(key(r))||[])]).filter(e=>!e[2]&&!e[4]&&dist(...e)>.7*z&&Math.abs(dot(unit(...e),axis))>.98);
   if(!edges.length)continue;
   let o=object([t]);o.len=z;arrow(o,t,r);
   for(let e of edges){
    claim(o,e,'axis');let far=dist(e[0],t)>dist(e[1],t)?e[0]:e[1];
    if(dot(sub(far,t),axis)>0)continue;
    for(let tail of ends.get(key(far))||[])if(tail!==e&&!tail[2]&&!tail[4]&&Math.abs(tail[0][1]-tail[1][1])<eps&&dist(...tail)<z*12)claim(o,tail,'axis')
   }
   leaders.push(o)
  }
  const named=D.layers.some(n=>/^(DRAW|PART|PROFILE|零件|轮廓)$/i.test(n))&&objects.size>=2;
  const mixed=!old.size&&objects.size>=2;
  const frame=e=>(Math.abs(e[0]-e[2])>.76*D.w&&Math.abs(e[1]-e[3])<eps&&Math.min(e[1],D.h-e[1])<.105*D.h)||(Math.abs(e[1]-e[3])>.76*D.h&&Math.abs(e[0]-e[2])<eps&&Math.min(e[0],D.w-e[0])<.105*D.w);
  const framed=D.lines.filter(frame).length>=4;
  for(let [i,e] of D.lines.entries()){
   const layer=D.layers[e[5]];
   if(roles.has(e))continue;
   if(/^(CENTER|CENTRE|中心线)/i.test(layer))roles.set(e,'center');
   else if(/^(DIM(ENSION)?S?$|标注|尺寸)/i.test(layer))roles.set(e,'dimension');
   else if(/^(BORDER|FRAME|图框|标题栏)/i.test(layer)||framed&&frame(e))roles.set(e,'border');
   else if(mixed&&(/^(HIDDEN|虚线)/i.test(layer)||e[6]))roles.set(e,'review');
   else if(named&&!/^(DRAW|PART|PROFILE|零件|轮廓)$/i.test(layer))roles.set(e,'review');
  }
  // Outlined labels may share the part's ink. Require a run of distinct
  // glyph paths on the same baseline with multiple recognised numerals.
  const segmented=all.some(o=>o.segmented),labels=new Map();
  if(segmented&&D.linePaths){
   const paths=new Map(),seen=new Set();
   for(const e of straight){
    if(roles.has(D.lines[e.id]))continue;
    const id=D.linePaths[e.id],k=[e[3],D.lineInk[e.id],...e.slice(0,2).map(String).sort()].join('|');
    if(seen.has(k)){roles.set(D.lines[e.id],'review');continue}
    seen.add(k);
    if(!paths.has(id))paths.set(id,{l:e[3],ink:String(D.lineInk[e.id]),x:Infinity,y:Infinity,X:-Infinity,Y:-Infinity,edges:[]});
    const p=paths.get(id);p.edges.push(e);
    for(let [x,y] of e.slice(0,2)){p.x=Math.min(p.x,x);p.y=Math.min(p.y,y);p.X=Math.max(p.X,x);p.Y=Math.max(p.Y,y)}
   }
   const small=[...paths.values()].filter(p=>p.X-p.x<h&&p.Y-p.y<h&&p.edges.length<=32).sort((a,b)=>a.x-b.x);
   const seeds=small.filter(p=>p.edges.length>=6&&p.Y-p.y>h*.12&&/\d/.test(signatureForStroke(p.edges,p.x,p.y,(p.Y-p.y)/6,.22)||''));
   const digits=new Set(seeds);
   if(seeds.length*small.length<4e6)for(let s of seeds){
    if(labels.has(s.edges[0].id))continue;
    const H=s.Y-s.y;
    const near=small.filter(p=>p.l===s.l&&p.ink===s.ink&&p.y>=s.y-.08*H&&p.Y<=s.Y+.08*H&&p.X-p.x<1.1*H);
    let i=near.indexOf(s);if(i<0)continue;
    let j=i;
    while(i>0&&near[i].x-near[i-1].X<2.7*H)i--;
    while(j<near.length-1&&near[j+1].x-near[j].X<2.7*H)j++;
    const row=near.slice(i,j+1);
    if(row.length<5||row.at(-1).X-row[0].x<2*H||row.filter(p=>digits.has(p)&&Math.abs(p.Y-p.y-H)<.08*H).length<2)continue;
    const group=new Set(row.flatMap(p=>p.edges));
    if([...group].some(e=>e.slice(0,2).some(p=>ends.get(key(p)).some(t=>!group.has(t)))))continue;
    for(const e of group){roles.set(D.lines[e.id],'review');labels.set(e.id,s.edges[0].id)}
   }
  }
  // Collinear groups of dashes are auxiliary evidence, not single edges.
  let buckets=new Map();
  for(let e of straight){
   let [p,q]=e,j=+(Math.abs(p[1]-q[1])>Math.abs(p[0]-q[0]));
   if(roles.has(D.lines[e.id])||Math.abs(p[1-j]-q[1-j])>.006)continue;
   let k=j+'/'+Math.round(p[1-j]*100);
   if(!buckets.has(k))buckets.set(k,[]);
   buckets.get(k).push({e,a:Math.min(p[j],q[j]),b:Math.max(p[j],q[j])})
  }
  if(mixed)for(let rows of buckets.values()){
   rows.sort((a,b)=>a.a-b.a);let group=[];
   const flush=()=>{if(group.length>=4)for(let r of group)roles.set(D.lines[r.e.id],'center');group=[]};
   for(let row of rows){
    let g=group.at(-1),gap=g?row.a-g.b:0;
    if(g&&(gap<eps||gap>h*1.6))flush();
    if(row.b-row.a<h*4.5)group.push(row);else flush()
   }
   flush();
   // Remove coincident parts of shorter strokes on top of an outline.
   if(rows.length<=400)for(let a of rows)if(rows.some(b=>a!==b&&a.a>=b.a-eps&&a.b<=b.b+eps&&b.b-b.a>a.b-a.a+eps&&!roles.has(D.lines[b.e.id])))roles.set(D.lines[a.e.id],'review')
  }
  const circles=new Set(),views=[];
  if(mixed&&framed&&!named){
   // Find closed model loops before admitting ungrouped detail. Keep side
   // views, not just the largest loop. Frame lettering is outside the views.
   let pool=ev.filter(e=>!roles.has(D.lines[e.id])&&!D.fitSkip.has(D.lines[e.id])),nodes=new Map(),done=new Set();
   for(let e of pool)for(let t of e.slice(0,2))point(nodes,t,e);
   for(let start of pool){
    if(done.has(start))continue;
    let stack=[start],closed=true,x=D.w,y=D.h,X=0,Y=0;
    for(let e of stack){
     if(done.has(e))continue;
     done.add(e);
     for(let p of e.slice(0,2)){
      x=Math.min(p[0],x);y=Math.min(p[1],y);X=Math.max(p[0],X);Y=Math.max(p[1],Y);
      let ns=nodes.get(key(p));if(ns.length!==2)closed=false;
      for(let z of ns)if(!done.has(z))stack.push(z)
     }
    }
    if(closed&&Math.min(X-x,Y-y)>h*1.4&&Math.max(X-x,Y-y)>h*4.2&&X-x<D.w*.9&&Y-y<D.h*.9)views.push([x,y,X,Y])
   }
   if(views.length&&views.length<=80){
    const supported=views.filter(([x,y,X,Y])=>[...objects.values()].some(o=>o.refs.some(([a,b])=>a>=x-h&&a<=X+h&&b>=y-h&&b<=Y+h))&&!(y>.8*D.h&&X>.8*D.w));
    if(supported.length)views.splice(0,views.length,...supported);
    const inside=([x,y,X,Y],p)=>p[0]>=x-eps&&p[0]<=X+eps&&p[1]>=y-eps&&p[1]<=Y+eps;
    for(let e of ev){
     let raw=D.lines[e.id];
     if(roles.has(raw)&&roles.get(raw)!=='review')continue;
     if(!views.some(v=>inside(v,e[0])&&inside(v,e[1])))roles.set(raw,Math.min(e[0][1],e[1][1])>.84*D.h||Math.max(e[0][1],e[1][1])<.09*D.h?'border':'review')
    }
    D.circles.forEach((c,i)=>{if(!views.some(v=>inside(v,c)))circles.add(i)})
   }
  }
  if(named){
   let layers=new Set([...claims.keys()].map(i=>D.lines[i][5]).filter(l=>!/^(DRAW|PART|PROFILE|零件|轮廓)$/i.test(D.layers[l])));
   D.circles.forEach((c,i)=>{if(layers.has(c[3])||/^(BORDER|FRAME|0|DIM)$/i.test(D.layers[c[3]]))circles.add(i)});
   for(let e of straight){
    if(roles.has(D.lines[e.id])||dist(...e)>h)continue;
    // A tiny isolated stroke ending at a degenerate filled tick is a
    // possible annotation. Keep it available in the review overlay.
    const incident=e.slice(0,2).map(p=>ends.get(key(p))||[]);
    const tick=incident.some(a=>a.some(z=>z[4]&&dist(...z)<.1*h));
    if((tick&&incident.every(a=>a.every(z=>z===e||z[4])))||(dist(...e)<.09*h&&incident.every(a=>a.every(z=>dist(...z)<.09*h))))roles.set(D.lines[e.id],'review')
   }
  }
   // A slash across an eight-segment circular glyph identifies Ø. Accept
 // the following digits only if their six-unit font grid matches exactly.
 const diameterLabels=[];
 if(mixed&&D.fitted&&straight.length<30000){
  const slashes=straight.filter(([a,b])=>Math.abs(Math.abs((a[0]-b[0])/(a[1]-b[1]))-.5)<.015&&Math.abs(a[1]-b[1])>h*.38&&Math.abs(a[1]-b[1])<h*1.6);
  if(slashes.length*straight.length<4e6)for(let e of slashes){
   let [a,b]=e,H=Math.abs(a[1]-b[1]),top=Math.min(a[1],b[1]),cx=(a[0]+b[0])/2,u=H/6;
   let row=straight.filter(([p,q])=>Math.min(p[1],q[1])>=top-.04*H&&Math.max(p[1],q[1])<=top+H*1.04&&Math.min(p[0],q[0])>=cx-2.1*u&&Math.max(p[0],q[0])<=cx+6*H);
   const glyph=(arr,x)=>signatureForStroke(arr,x,top,u);
   const symbol=row.filter(f=>f!==e&&Math.max(f[0][0],f[1][0])<cx+2.1*u);
   if(glyph(symbol,cx-2*u)!=='Ø')continue;
   let digits='',members=[e,...symbol],end=cx+2*u;
   while(digits.length<7){
    let remain=row.filter(f=>Math.min(f[0][0],f[1][0])>end+.5*u);
    let x=Math.min(...remain.map(f=>Math.min(f[0][0],f[1][0])));
    if(x-end>2.3*u)break;
    let token=remain.filter(f=>Math.max(f[0][0],f[1][0])<=x+4.2*u);
    const dot=token.filter(f=>Math.max(f[0][0],f[1][0])<=x+.1*u);
    if(glyph(dot,x)==='.')token=dot;
    let ch=glyph(token,x);
    if(!ch||!/[0-9.]/.test(ch))break;
    members.push(...token);digits+=ch;end=Math.max(...token.flatMap(f=>[f[0][0],f[1][0]]))
   }
   if(/^\d+(\.\d+)?$/.test(digits)&&Number(digits)>0)diameterLabels.push({pos:[cx,top+H/2],target:+digits,members})
  }
 }
 const diameters=[];
 for(let o of leaders){
  const c=o.pair[0],end=[...o.axis].flatMap(i=>ev[i].slice(0,2)).sort((a,b)=>dist(b,c)-dist(a,c))[0];
  const holes=D.circles.map((q,i)=>[q,i]).filter(([q])=>dist(c,q)<.03*h);
  for(let label of diameterLabels){
   const options=holes.filter(([q])=>Math.abs(q[2]*work.suggestion-label.target)<Math.max(.09,label.target*.003));
   if(options.length!==1||dist(label.pos,end)>6*h||diameters.some(d=>d.i===options[0][1]))continue;
   let i=options[0][1];
   for(let e of label.members)claim(o,e,'glyphs');
   diameters.push({i,label:'Ø'+label.target,target:label.target,pos:label.pos,source:'孔引线 · 矢量笔画',owner:o})
  }
 }


 // A plotted layer may contain dimensions and cut geometry together.
 const nested=named?restoreInterior(ev,roles,claims,circles,h):null;
 readBoreLabels(leaders,diameters,circles,ev,h);
 // Drafting marks: a chain of three adjacent equilateral triangles (finish).
 if(mixed&&views.length){
  const marks=[];
  for(let i=0;i+2<ev.length;i++){
   let s=ev.slice(i,i+3),ds=s.map(e=>dist(...e));
   if(ds[0]<.25*h||ds[0]>1.7*h||Math.max(...ds)>1.03*Math.min(...ds)||s.some((e,j)=>e[2]||e[4]||dist(e[1],s[(j+1)%3][0])>eps))continue;
   marks.push(s);i+=2
  }
  if(marks.length<500)for(let s of marks)if(marks.filter(r=>s.some(e=>r.some(t=>dist(e[0],t[0])<eps))).length>=2)for(let e of s)if(!roles.has(D.lines[e.id]))roles.set(D.lines[e.id],'review')
  // Dashes of hidden drill holes, including their disconnected end strokes.
  const nearDashed=new Set(),continuous=new Set();
  // Connected strokes longer than a few short dashes include open thread
  // arcs, fillets and polygon corners. Do not trim their end segments.
  for(let e of straight){
   if(continuous.has(e.id))continue;
   let seen=new Set([e.id]),q=[e];
   for(let a of q){
    if(seen.size>=5)break;
    for(let p of a.slice(0,2))for(let b of ends.get(key(p))||[])if(!b[4]&&!seen.has(b.id)){seen.add(b.id);q.push(b)}
   }
   if(seen.size>=5)for(let i of seen)continuous.add(i)
  }
  for(let e of straight)if(roles.get(D.lines[e.id])==='center')for(let p of e.slice(0,2))nearDashed.add(key(p));
  for(let e of straight)if(!continuous.has(e.id)&&!roles.has(D.lines[e.id])&&dist(...e)<.45*h&&!D.fitSkip.has(D.lines[e.id])&&e.slice(0,2).some(p=>nearDashed.has(key(p))))roles.set(D.lines[e.id],'review')
 {
  const dashes=straight.filter(e=>roles.get(D.lines[e.id])==='center');
  const close=new Set();
  for(let e of dashes)for(let p of e.slice(0,2))close.add(Math.floor(p[0]/h)+'/'+Math.floor(p[1]/h));
  for(let e of straight){
   if(continuous.has(e.id)||roles.has(D.lines[e.id])||D.fitSkip.has(D.lines[e.id])||dist(...e)>.38*h)continue;
   if(e.slice(0,2).some(p=>close.has(Math.floor(p[0]/h)+'/'+Math.floor(p[1]/h)))&&
    e.slice(0,2).every(p=>(ends.get(key(p))||[]).every(s=>dist(...s)<.45*h))&&
    e.slice(0,2).some(p=>(ends.get(key(p))||[]).length===1))roles.set(D.lines[e.id],'review')
  }
 }
 }
 // Put stray strokes near an arrow on their own review card. Never
 // auto-hide them on proximity alone. Leave connected corners in the part.
 const localGroups=new Map(),loose=new Map();
 if(D.lineInk&&allTips.length*straight.length<4e6)for(const e of straight){
  if(roles.has(D.lines[e.id])||dist(...e)>1.2*h||e.slice(0,2).some(p=>ends.get(key(p)).length!==1))continue;
  let id=-1,best=4*h;
  for(let i=0;i<allTips.length;i++){
   const [a,b]=allTips[i],u=unit(a,b),v=unit(...e),s=sub(mid(...e),a);
   const d=Math.hypot(...s);
   if(d>=best||Math.min(Math.abs(dot(v,u)),Math.abs(cross(v,u)))>.02||
      Math.min(Math.abs(dot(s,u)),Math.abs(cross(s,u)))>.14*h)continue;
   id=i;best=d
  }
  if(id<0)continue;
  const tag=id+'/'+D.lineInk[e.id];
  if(!loose.has(tag))loose.set(tag,[]);
  loose.get(tag).push(e.id)
 }
 for(const [tag,ids] of loose)if(ids.length>=2)for(const i of ids)localGroups.set(i,tag);
 // Distinguish isolated axes of a secondary ink from the part. A
 // long stroke is eligible for automatic exclusion only with an independent
 // collinear chain of center dashes and no welded/closed membership.
 const axisEvidence=new Set();
 if(D.lineInk){
  const inks=new Map(),counts=new Map();
  const axisKey=e=>{
   const j=+(Math.abs(e[0][1]-e[1][1])>Math.abs(e[0][0]-e[1][0]));
   if(Math.abs(e[0][1-j]-e[1][1-j])>.01)return;
   return [j,Math.round(e[0][1-j]*50),D.lineInk[e.id]].join('/')
  };
  for(const e of straight){
   const r=roles.get(D.lines[e.id]),ink=String(D.lineInk[e.id]);
   if(!r)counts.set(ink,(counts.get(ink)||0)+1);
   if(r!=='center')continue;
   const k=axisKey(e);if(k)inks.set(k,(inks.get(k)||0)+1)
  }
  const dominant=[...counts].sort((a,b)=>b[1]-a[1])[0]?.[0],secondary=new Map();
  for(const e of straight){
   const ink=String(D.lineInk[e.id]);
   if(ink===dominant||roles.has(D.lines[e.id])||!axisKey(e)||e.slice(0,2).some(p=>ends.get(key(p)).some(t=>t!==e&&!roles.has(D.lines[t.id])))||dist(...e)>h*8)continue;
   if(!secondary.has(ink))secondary.set(ink,[]);
   secondary.get(ink).push(e)
  }
  for(const [ink,rows] of secondary){
   const corroborated=rows.filter(e=>inks.get(axisKey(e))>=5);
   if(!corroborated.length)continue;
   for(const e of rows){
    const same=corroborated.some(t=>[0,1].some(j=>Math.abs(e[0][j]-t[0][j])<.01&&Math.abs(e[1][j]-t[1][j])<.01&&Math.abs(e[1][j]-e[0][j])>h));
    if(same){localGroups.set(e.id,'axis/'+ink);axisEvidence.add(e.id)}
   }
  }
 }
 D.paper=roles;D.owners={axisEvidence,segmented,localGroups,diameters,objects,all,claims,leaders,views,circles,h,nested};
 }finally{work=save.work;st=save.st}
}
function dimensionTexts(){
 return work.texts.map((t,i)=>[t[2].replace(/\s+/g,''),i]).filter(([v])=>/^(?:[RrØΦ∅⌀])?[0-9]+(?:[.,][0-9]+)?(?:±[0-9]+(?:[.,][0-9]+)?)?(?:°|t)?$/.test(v))
}




function recoveredShapes(){
 // Compress only demonstrably circular, ordered chord runs. Never close a gap
 // by snapping two disconnected paths, never smooth a corner across a long edge.
 work.arcFits=[];
 function run(v,shape,first){
  if(v.length<5)return null;
  let a=v[0],b=v.at(-1),p=v[v.length>>1],x=p[0]-a[0],y=p[1]-a[1],u=b[0]-a[0],w=b[1]-a[1],det=2*(x*w-y*u);
  if(Math.abs(det)<.0001)return null;
  let c=[a[0]+((x*x+y*y)*w-(u*u+w*w)*y)/det,a[1]+((u*u+w*w)*x-(x*x+y*y)*u)/det],r=dist(a,c);
  // Opposite tangent ends locate a semicircle more reliably than a
  // rounded midpoint on a quantised chord chain.
  if(Math.abs(dist(a,b)-2*r)<.012*r&&v.every(z=>Math.abs(dist(mid(a,b),z)-dist(a,b)/2)<.045)){
   c=mid(a,b);r=dist(a,b)/2
  }
  let angle=0,max=0,sq=0,stepMax=0;
  for(let i=1;i<v.length;i++){
   let m=v[i-1],n=v[i];
   const error=Math.abs(dist(n,c)-r);max=Math.max(max,error);sq+=error*error;
   const step=Math.atan2((m[0]-c[0])*(n[1]-c[1])-(m[1]-c[1])*(n[0]-c[0]),(m[0]-c[0])*(n[0]-c[0])+(m[1]-c[1])*(n[1]-c[1]));
   if(angle*step<0||Math.abs(step)>.42)return null;stepMax=Math.max(stepMax,Math.abs(step));
   angle+=step
  }
  if(Math.abs(angle)<.38||Math.abs(angle)>5.8||max>Math.max(.055,Math.min(.09,.006*r)))return null;
  const strict=v.length>=8&&Math.abs(angle)>=.6&&stepMax<=.32&&max<=Math.max(.041,Math.min(.055,r*.004));
  const [l,closed,vs]=work.shapes[shape],n=vs.length,ids=work.members[shape];
  const source=v.slice(1).map((_,j)=>ids[(first+j)%ids.length]);
  const key='fit/'+source[0]+'/'+source.at(-1)+'/'+source.length;
  const tilt=(p,q)=>Math.asin(Math.min(1,Math.abs((p[0]-c[0])*(q[0]-p[0])+(p[1]-c[1])*(q[1]-p[1]))/(r*dist(p,q)||1)))*180/Math.PI;
  const tangents=closed?[tilt(a,vs[(first+n-1)%n]),tilt(b,vs[(first+v.length)%n])]:[];
  const proposed=[a[0],a[1],Math.tan(angle/4)],safe=max<=Math.min(.055,.005*r)&&stepMax<=.36&&v.length>=6;
  const active=st.arcDecisions?.[key]==='lines'?false:strict||safe&&st.arcDecisions?.[key]==='arc';
  work.arcFits.push({key,source,shape,points:v,proposed,active,safe,strict,r,angle,max,rms:Math.sqrt(sq/v.length),tangents});
  return active?proposed:null
 }
 return work.shapes.map(([l,closed,v],shape)=>{
  if(v.length<5||v.length>3000||v.some(p=>p[2]))return [l,closed,v];
  if(!closed){let a=run(v,shape,0);return [l,false,a?[a,v.at(-1)]:v]}
  const n=v.length,ds=v.map((p,i)=>dist(p,v[(i+n-1)%n])),limit=ds.slice().sort((a,b)=>a-b)[n>>1]*2.6;
  let cuts=ds.map((d,i)=>d>limit?i:-1).filter(i=>i>=0);
  if(cuts.length<2)return [l,true,v];
  let z=[];
  for(let i=0;i<cuts.length;i++){
   let a=cuts[i],b=cuts[i+1]??cuts[0]+n,s=b<=n?v.slice(a,b):v.slice(a).concat(v.slice(0,b-n)),t=run(s,shape,a);
   if(t)z.push(t,s.at(-1));else z.push(...s)
  }
  return [l,true,z]
 })
}
function buildNative(){
 work.matches=work.matches.filter(m=>!m.leaderOnly);for(let m of work.matches){delete m.spec;delete m.binding}work.bindings=[];work.native=[];work.exportShapes=recoveredShapes();work.sourceText=work.texts;
 if(!D.owners||(!work.ids.length&&!work.lines.length))return;
 const scale=st.scale,h=D.owners.h,ignored=new Set(),used=new Set();
 for(let m of work.matches){
  const p=m.pair||m.pending;
  if(!p)continue;
  const o=D.owners.objects.get(dimKey(p));if(!o)continue;
  m.owner=o;
  if(!m.pair||!o.axis.size||!o.pair.every(p=>inBox(...p)))continue;
  const [a,b]=p,j=+(Math.abs(a[1]-b[1])>Math.abs(a[0]-b[0])),axis=1-j;
  const error=Math.abs(m.target-dist(...p)*scale);
  if(error>Math.max(.16*scale,.025*m.target)){m.blocked=true;continue}
  const kind=Math.abs(a[axis]-b[axis])<.03?(j?'Y':'X'):'A';
  const refs=o.refs.map((q,n)=>{
   let point=q.slice(),best=Infinity,hit=null;
   if(kind==='A')return point;
   for(let i of work.ids){
    const c=D.circles[i],d=dist(c,q);
    if(Math.abs(c[j]-q[j])>.04*h||d>h*4.5||d>=best)continue;
    hit=i;best=d
   }
   if(hit!=null&&best>h*2.1&&work.lines.some(e=>e.slice(0,2).some(p=>dist(p,q)<h*.65)))hit=null;
   if(hit!=null){
    let c=st.edits[hit]||D.circles[hit];
    point=c.slice(0,2);o.features[n]={circle:hit};return point
   }
   let id;best=Infinity;
   for(let e of work.lines){
    if(e[4])continue;
    for(let v of e.slice(0,2)){
     if(Math.abs(v[j]-q[j])>Math.min(.08,h*.02))continue;
     let d=dist(v,q);
     if(d<best&&d<h*1.5){best=d;point=v.slice();id=e.id}
    }
   }
   o.features[n]=id==null?null:{edge:id};
   return point
  });
  if(kind!=='A'&&Math.abs(refs[0][j]-refs[1][j])<.001)continue;
  const off=mid(a,b)[axis];
  if(work.dim.some(([t,i,k])=>t===kind&&[[i,k],[k,i]].some(([l,r])=>Math.abs(point(l)[j]-refs[0][j])<.03&&Math.abs(point(r)[j]-refs[1][j])<.03)))continue;
  const spec=[kind==='A'?'AUTO_A':'AUTO_'+kind,...refs,kind==='A'?mid(a,b):off,m.label];
  m.spec=spec;work.native.push({m,spec});
  ignored.add(m.label)
 }
 // For diameter leaders a verified symbol and a unique matching circle are
 // required. One leader may identify two diameters of a counterbore.
 for(let d of D.owners.diameters){
  if(!work.ids.includes(d.i)||!inBox(...d.pos)||work.dim.some(v=>v[0]==='D'&&v[1]===d.i))continue;
  let q=point(d.i);
  if(Math.abs(q[2]*scale-d.target)>Math.max(.09,.003*d.target)&&!st.edits[d.i])continue;
  const pos=d.pos.slice();
  // Leave a lane between the outside diameter callout and overall size.
  for(let row of work.native)if(row.spec[0]==='AUTO_X'&&Math.abs(pos[1]-row.spec[3])<h*1.7&&pos[0]>Math.min(row.spec[1][0],row.spec[2][0])&&pos[0]<Math.max(row.spec[1][0],row.spec[2][0]))pos[1]=row.spec[3]+Math.sign(q[1]-row.spec[3])*h*1.85;
  const tol=d.tol&&!st.edits[d.i]&&Math.abs(q[2]*scale-d.target)<1e-6?d.tol:null;
  const spec=['AUTO_D',d.i,pos,...(tol?[tol]:[]),d.label.slice(1)];
  let m={...d,tol,owner:{...d.owner,id:d.owner.id+'D'+d.i,features:[{circle:d.i}]},spec,leaderOnly:true};work.native.push({m,spec});work.matches.push(m)
 }
 const rad=work.texts.filter(t=>/^R\d+([.]\d+)?$/i.test(t[2]));
 if(rad.length)for(let [i,[l,closed,v]] of work.exportShapes.entries())for(let [k,a] of v.entries()){
  let b=v[(k+1)%v.length],t=a[2];if(!t||!closed&&k===v.length-1)continue;
  let u=(1-t*t)/(4*t),c=[(a[0]+b[0])/2-(b[1]-a[1])*u,(a[1]+b[1])/2+(b[0]-a[0])*u],r=dist(c,a);
  let candidates=rad.filter(p=>!used.has(p)&&Math.abs(+p[2].slice(1)-r*scale)<Math.max(.13,.002*r*scale));
  let opts=[];
  for(let o of D.owners.leaders){
   let p=o.pair[0];if(Math.abs(dist(c,p)-r)>Math.max(.08,.012*h))continue;
   let angle=Math.atan2((a[0]-c[0])*(p[1]-c[1])-(a[1]-c[1])*(p[0]-c[0]),(a[0]-c[0])*(p[0]-c[0])+(a[1]-c[1])*(p[1]-c[1]))*Math.sign(t);
   if(angle<-.04)angle+=Math.PI*2;
   if(angle>4*Math.atan(Math.abs(t))+.04)continue;
   for(let q of candidates)if(dist(p,q)<h*8)opts.push({o,q,score:dist(q,p)})
  }
  if(!opts.length)continue;
  const {o,q}=opts.sort((a,b)=>a.score-b.score)[0];used.add(q);
  const pos=q.slice(5,7),spec=['AUTO_R',i,k,pos,q[2].slice(1)];
  let m=work.matches.find(m=>!m.spec&&!m.pair&&m.label===q[2]&&dist(m.pos,pos)<.1)||{pos,label:q[2],source:'半径引线'};
  m.owner=o;m.spec=spec;m.arc=[a,b,t];m.target=+q[2].slice(1);work.native.push({m,spec});if(!work.matches.includes(m)){m.leaderOnly=true;work.matches.push(m)}
 }
 work.native=work.native.filter(({m})=>!st.omitDim?.[m.owner.id]);
 work.sourceText=work.texts.filter(t=>!ignored.has(t[2])&&!/^[\s+\-±.0-9RrØøΦ∅⌀°]+$/.test(t[2])&&!used.has(t))
}
function nativeSpecs(){
 const s=st.scale,v=p=>p.map(x=>x*s);
 return work.native.map(({spec:[k,a,b,c,t]})=>k==='AUTO_D'?[k,a,v(b),c,...(t!=null?[t]:[])]:k==='AUTO_R'?[k,a,b,v(c),t]:[k,v(a),v(b),k==='AUTO_A'?v(c):c*s,t])
}
function nativeGraphic(){
 let g='',z=sizeMM()/st.scale,y='#ff00ff',ar='marker-start="url(#arr)" marker-end="url(#arr)"';
 for(let {m,spec:[k,p,q,o]} of work.native){
  let title=m.label+(m.tol?'  '+m.tol.join(' / '):'');
  if(k==='AUTO_R'||k==='AUTO_D'){
   let a=k==='AUTO_D'?point(p):m.owner.pair[0],b=k==='AUTO_D'?q:o;
   if(k==='AUTO_D'&&m.rim){
    a=m.owner.pair[0];title='Ø'+fmt(point(p)[2]*st.scale,3)+(m.tol?'  '+m.tol.join(' / '):'')
   }
   g+=line(a,b,y,1)+textSVG(b[0],b[1]-.3*z,title,y,z);continue
  }
  const j=+(k==='AUTO_Y'),a=j?[o,p[1]]:[p[0],o],b=j?[o,q[1]]:[q[0],o];
  if(k==='AUTO_A'){g+=line(...m.pair,y,1.2,ar)+textSVG(...m.pos,title,y,z);continue}
  let midpt=mid(a,b);midpt[1-j]-=.32*z;
  g+=line(p,a,y,.82)+line(q,b,y,.82)+line(a,b,y,1.2,ar)+textSVG(...midpt,title,y,z,j?-90:0)
 }
 return g
}
function sourceOverlay(m){
 const ids=new Set(),groups={arrow:'',dimension:'',border:'',center:'',review:''};
 const o=m?.owner;
 if(o)for(let k of ['arrows','axis','witness','glyphs'])for(let i of o[k])ids.add(i);
 let d='',g='';
 for(let [i,e] of D.lines.entries()){
  if(!inBox(e[0],e[1])||!inBox(e[2],e[3]))continue;
  let k=D.paper.get(e);if(!k)continue;
  let a='M'+e.slice(0,2)+seg(e.slice(0,2),e.slice(2,4),e[4]);
  if(o){if(ids.has(i))d+=a}else groups[k]+=a
 }
 if(o){
  for(let f of o.features){
   if(f?.edge!=null){let e=D.lines[f.edge];g+=path('M'+e.slice(0,2)+seg(e.slice(0,2),e.slice(2,4),e[4]),'#56fbc2',3)}
   if(f?.circle!=null){let p=point(f.circle);g+=circle(p,p[2]/2,'#56fbc2',3)}
  }
  return g+path(d,'#c79aff',2.5)
 }
 return path(groups.border,'#788ca4',.65)+path(groups.review,'#ff7d78',.85)+path(groups.center,'#6da9ff',.9)+path(groups.arrow+groups.dimension,'#c39afa',1.3)
}
function semanticInfo(m){
 const o=m.owner;if(!o)return '';
 return '<div class="ownDetails"><b>来源组 '+o.id+' · '+(m.spec?st.omitDim?.[o.id]?'已隐藏':'DIMENSION':m.blocked?'请校准倍率':'待确认')+'</b><br>箭头边 '+o.arrows.size+' · 尺寸线及引线 '+o.axis.size+'<br>尺寸界线 '+o.witness.size+' · 数字笔画 '+o.glyphs.size+'<br>紫色为原始图元，绿色为匹配到的几何。</div>'+(m.spec?'<label class="option"><input type="checkbox" '+(!st.omitDim?.[o.id]?'checked':'')+' onchange="st.omitDim??={};st.omitDim[&quot;'+o.id+'&quot;]=!this.checked;st.dirty=true;rebuild();panel();draw()">导出这组标注</label>':'')
}


function findRoundPaths(data){
 data.paper=classifyPaper(data);
 data.fittedSources=[];
 const lines=data.lines,found=[],skip=new Set();
 for(let i=0;i<lines.length;){
  let start=i,[x,y,,, ,l,f]=lines[i++],end=lines[start];
  if(f)continue;
  const pts=[];
  for(;;){
   const [a,b,c,d,t]=end;
   pts.push([a,b]);
   if(t)pts.push([(a+c+(d-b)*t)/2,(b+d-(c-a)*t)/2]);
   const next=lines[i];
   if(Math.hypot(c-x,d-y)<.0001||!next||next[5]!==l||next[6]||c!==next[0]||d!==next[1])break;
   end=lines[i++]
  }
  if(pts.length<16||pts.length>1800||Math.hypot(x-end[2],y-end[3])>.0001)continue;
  let cx=0,cy=0;
  for(let [u,v] of pts){cx+=u;cy+=v}
  cx/=pts.length;cy/=pts.length;
  let xx=0,xy=0,yy=0,xz=0,yz=0;
  for(let [u,v] of pts){u-=cx;v-=cy;let z=(u*u+v*v)/2;xx+=u*u;xy+=u*v;yy+=v*v;xz+=u*z;yz+=v*z}
  const det=xx*yy-xy*xy;
  if(det<1e-12)continue;
  const o=[cx+(xz*yy-yz*xy)/det,cy+(yz*xx-xz*xy)/det];
  const r=pts.reduce((s,p)=>s+dist(o,p),0)/pts.length;
  if(r<.25||!Number.isFinite(r)||pts.some(p=>Math.abs(dist(o,p)-r)>Math.min(.06,.005*r)))continue;
  let sum=0,sign=0,valid=true;
  for(let j=start;j<i;j++){
   let [a,b,c,d,t]=lines[j],angle=Math.atan2((a-o[0])*(d-o[1])-(b-o[1])*(c-o[0]),(a-o[0])*(c-o[0])+(b-o[1])*(d-o[1]));
   if(sign*angle<0||(!t&&Math.abs(angle)>.205)||Math.abs(angle-4*Math.atan(t))>.21){valid=false;break}
   sum+=angle;sign=Math.sign(angle)
  }
  if(!valid||Math.abs(Math.abs(sum)-2*Math.PI)>.0001)continue;
  data.fittedSources.push(Array.from({length:i-start},(_,k)=>start+k));found.push([...o,2*r,l]);for(let j=start;j<i;j++)skip.add(lines[j])
 }
 data.originalCount=data.circles.length;data.fitSkip=skip;data.fitted=found.length;
 data.circles=data.circles.concat(found)
}

function inBox(x,y){let a=st.region;return !a||x>=a[0]&&y>=a[1]&&x<=a[2]&&y<=a[3]}
function point(i){
 if(st.edits[i])return st.edits[i];
 const c=D.circles[i];
 if(!c||st.measuredOnly||!D.owners?.diameters?.length)return c;
 const options=D.owners.diameters.filter(d=>{const edit=st.associations?.[d.owner.id+'D'+d.i];return (!edit||edit.id==='C'+(d.i+1))&&(!d.rim||d.i===i)&&inBox(...d.pos)&&Math.abs(D.circles[d.i][2]-c[2])*st.scale<.03&&Math.abs(c[2]*st.scale-d.target)<Math.max(.09,.003*d.target)});
 if(!options.length||new Set(options.map(d=>d.target)).size!==1)return c;
 return [c[0],c[1],options[0].target/st.scale,c[3]]
}
function seg(a,b,t){let len=dist(a,b);if(!t||!len)return 'L'+b.slice(0,2);let r=len*(1+t*t)/(4*Math.abs(t));return 'A'+r+' '+r+' 0 '+(Math.abs(t)>1?1:0)+' '+(t>0?1:0)+' '+b.slice(0,2)}
function chain(v,close){let d='M'+v[0].slice(0,2);for(let i=1;i<v.length+(close?1:0);i++)d+=seg(v[i-1],v[i%v.length],v[i-1][2]);return d+(close?'Z':'')}
function rebuild(){
 pageOwnership();
 const evidence=[],bins=new Map(),paperCounts={arrow:0,dimension:0,center:0,border:0,review:0};let outside=0;
 const ids=[],lines=[],counts=D.layers.map(()=>0),groups=D.layers.map(()=>''),rawCount=D.layers.map(()=>0);
 for(let i=0;i<(st.fitCircles?D.circles.length:D.originalCount??D.circles.length);i++){let [x,y,d,l]=D.circles[i];if(!inBox(x,y)||D.owners?.circles.has(i))continue;counts[l]++;if(st.enabled[l])ids.push(i)}
 for(let [idx,edge] of D.lines.entries()){
  if(st.fitCircles&&D.fitSkip?.has(edge))continue;
  let [x,y,X,Y,b,l,f]=edge;
  if(!inBox(x,y)||!inBox(X,Y))continue;
  counts[l]++;if(!st.enabled[l]||(f&&!st.fill)||Math.hypot(X-x,Y-y)*st.scale<st.min)continue;
  let a=[x,y],z=[X,Y],v=Object.assign([a,z,b,l,f],{id:idx});
  if(!b&&(Math.max(x,X)<-.01||Math.max(y,Y)<-.01||Math.min(x,X)>D.w+.01||Math.min(y,Y)>D.h+.01)){
   outside++;if(st.keepOutside!==true)continue
  }
  evidence.push(v);
  const role=D.paper.get(edge);
  if(role){
   paperCounts[role]++;
   if(role!=='review'||!st.recover?.[idx])continue
  }
  const local=D.owners?.localGroups?.get(idx),width=edge[7]||0,key=[l,f,width].join('/')+'@'+(st.region||'page')+(local?'#'+local:'');
  if(!bins.has(key))bins.set(key,{key,l,f,width,local,edges:[]});
  bins.get(key).edges.push(v);
  if(st.hidden?.[key])continue;
  lines.push(v);rawCount[l]++;groups[l]+='M'+a+seg(a,z,b)
 }
 work={evidence,bins,paperCounts,outside,ids,lines,counts,groups,rawCount,texts:D.texts.filter(t=>inBox(t[0],t[1]))};
 if(!ids.includes(sel))sel=ids[0]??-1;
 if(pick1>=0&&!ids.includes(pick1)){measureMode='';pick1=-1}
 work.dim=st.dims.filter(d=>ids.includes(d[1])&&(d[0]==='D'||ids.includes(d[2])));
 work.textVals=work.texts.map((t,i)=>[t[2].replace(/\s+/g,''),i]).filter(([v])=>/^(?:[RrØΦ∅⌀])?[0-9]+(?:[.,][0-9]+)?(?:±[0-9]+(?:[.,][0-9]+)?)?(?:°|t)?$/.test(v));
 matchDims();topology();buildNative();associateDimensions();
}
// Signed radii in PDF coordinates. Intersect offset lines/circles locally at
// the old centre. Never jump to a remote solution or invent a nominal radius.
function tangentLoop(raw,tol){
 if(raw.length<3||raw.length>8000||!tol)return;
 const dot=(a,b)=>a[0]*b[0]+a[1]*b[1],sub=(a,b)=>[a[0]-b[0],a[1]-b[1]],move=(p,v,t)=>[p[0]+t*v[0],p[1]+t*v[1]],rot=v=>[-v[1],v[0]],unit=v=>v.map(x=>x/Math.hypot(...v));
 function primitive([p,q,t]){
  const v=sub(q,p),n=rot(unit(v)),o=t?move(mid(p,q),rot(v),(1-t*t)/(4*t)):null;
  return {p,q,n,o,r:o?Math.sign(t)*dist(p,o):0,w:4*Math.atan(t)}
 }
 function normal(e,p){return e.o?unit(sub(e.o,p)).map(x=>Math.sign(e.r)*x):e.n}
 function same(a,b){
  const eps=Math.min(.0005,Math.abs(a.r)*.0005);
  return a.o&&b.o&&a.r*b.r>0&&dist(a.q,b.p)<1e-6&&dist(a.o,b.o)<eps&&Math.abs(a.r-b.r)<eps&&Math.abs(a.w+b.w)<5.5
 }
 let parts=[];
 for(let row of raw){
  const b=primitive(row),a=parts.at(-1);
  if(a&&same(a,b)){a.q=b.q;a.w+=b.w}
  else parts.push(b)
 }
 if(parts.length>=2&&same(parts.at(-1),parts[0])){
  let a=parts.pop();a.q=parts[0].q;a.w+=parts[0].w;parts[0]=a
 }
 const N=parts.length,E=i=>parts[(i+N)%N],join=parts.map((a,i)=>mid(a.p,E(i-1).q));
 if(N<3)return;
 let count=0,locked=new Set(),faces=[];
 function residual(e,p,r){return e.o?Math.sign(e.r)*(Math.abs(e.r)-dist(e.o,p))-r:dot(e.n,sub(p,e.p))-r}
 function solve(a,b,p,r){
  for(let k=0;k<10;k++){
   const x=residual(a,p,r),y=residual(b,p,r);
   if(Math.max(Math.abs(x),Math.abs(y))<1e-10)return p;
   let [i,j]=normal(a,p),[u,v]=normal(b,p),det=i*v-j*u;
   if(Math.abs(det)<1e-5)return;
   p=[p[0]+(j*y-v*x)/det,p[1]+(u*x-i*y)/det]
  }
 }
 // Keep genuine sharp corners at the intersection of the original supports.
 for(let i=0;i<N;i++){
  let a=E(i-1),b=E(i);
  if(dist(a.q,b.p)<1e-8)continue;
  if(Math.abs(dot(normal(a,a.q),normal(b,b.p)))<.98){
   let m=solve(a,b,join[i],0);
   if(m&&dist(m,a.q)<=tol&&dist(m,b.p)<=tol)join[i]=m
  }
 }
 for(let i=0;i<N;i++){
  const a=E(i-1),f=E(i),b=E(i+1),r=f.r,j=(i+1)%N;
  if(!r||Math.abs(f.w)<.15||Math.abs(f.w)>Math.PI+.003||locked.has(i)||locked.has(j))continue;
  if([a,b].some(e=>e.r&&Math.abs(e.r)<1.5*Math.abs(r)))continue;
  if(dot(normal(a,a.q),normal(f,f.p))<.999||dot(normal(b,b.p),normal(f,f.q))<.999)continue;
  let center;
  if(Math.abs(Math.abs(f.w)-Math.PI)<.003&&a.o&&b.o&&a.r*b.r<0&&dist(a.o,b.o)<.001){
   // Semicircular end of a concentric slot. The two contacts lie on a common radial.
   let u=unit(sub(f.o,mid(a.o,b.o)));
   join[i]=move(a.o,u,Math.abs(a.r));join[j]=move(b.o,u,Math.abs(b.r));
   center=mid(join[i],join[j]);f.r=Math.sign(r)*dist(join[i],center)
  }else{
   center=solve(a,b,f.o,r);
   if(!center)continue;
   join[i]=move(center,normal(a,center),-r);
   join[j]=move(center,normal(b,center),-r)
  }
  f.o=center;locked.add(i);locked.add(j);count++;faces.push(i)
 }
 if(!count)return;
 let vs=[];
 for(let i=0;i<N;i++){
  let e=E(i),p=join[i],q=join[(i+1)%N],w=0;
  if(dist(p,e.p)>tol||dist(q,e.q)>tol||dist(p,q)<.5*dist(e.p,e.q))return;
  if(e.o){
   const u=sub(p,e.o),v=sub(q,e.o);
   w=Math.atan2(dot(rot(u),v),dot(u,v));
   if(w*e.w<0)w+=Math.sign(e.w)*Math.PI*2;
   if(Math.abs(w-e.w)>.22)return
  }
  if(!Number.isFinite(w+p[0]+p[1]))return;
  vs.push([...p,Math.tan(w/4)])
 }
 // Recompute from the exported bulges, including the adjacent primitives.
 let check=vs.map(([x,y,t],i)=>primitive([[x,y],join[(i+1)%N],t]));
 for(let i of locked){
  let a=check[(i+N-1)%N],b=check[i];
  if(!(dot(normal(a,a.q),normal(b,b.p))>1-1e-9))return
 }
 return {vs,count,faces:faces.map(i=>({p:join[i],q:join[(i+1)%N],r:Math.abs(check[i].r)}))}
}


function topology(){Object.assign(work,traceLoops(work.lines,st))}
function traceLoops(edges,cfg,track=false){
 let fillets=[],links=[],all=[],paired=new Map(),buckets=new Map(),members=[];
 const threshold=Math.max(cfg.eps,0.5)/cfg.scale,hash=(x,y)=>x+':'+y;
 // An exact junction with more than two endpoints is a branch; never weld it.
 let exact=new Map();
 edges.forEach(([a,b,t,l,f],i)=>{if(!f)for(let z=0;z<2;z++){let j=i*2+z,p=z?b:a,key=l+':'+p;if(!exact.has(key))exact.set(key,[]);exact.get(key).push(j)}});
 const pt=j=>edges[j>>1][j&1], layer=j=>edges[j>>1][3];
 let branch=0;
 for(let a of exact.values()){
  if(a.length===2){paired.set(a[0],a[1]);paired.set(a[1],a[0])}
  else if(a.length>2)branch++;
  else all.push(a[0])
 }
 // Repeated one-grid-step gaps at plotter joins can flank a short bevel.
 // Only relax the short-edge veto for repeated axial offsets on this page.
 const grid=new Map();
 if(D.owners?.segmented&&all.length<=1500)for(const j of all)for(const k of all){
  if(k<=j||layer(j)!==layer(k)||(j>>1)===(k>>1))continue;
  const a=pt(j),b=pt(k),d=dist(a,b);
  if(d>.0005&&d<=threshold&&Math.min(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]))<.0002){
   const tick=Math.round(d*1000);grid.set(tick,(grid.get(tick)||0)+1)
  }
 }
 const repeated=d=>grid.get(Math.round(d*1000))>=5;
 let best=new Map();
 for(let j of all){
  let p=pt(j),x=Math.floor(p[0]/threshold),y=Math.floor(p[1]/threshold);
  for(let u=x-1;u<=x+1;u++)for(let v=y-1;v<=y+1;v++){
   for(let k of buckets.get(hash(u,v))||[]){
    if((j>>1)===(k>>1)||layer(j)!==layer(k))continue;
    let d=dist(p,pt(k));if(d>threshold||d*(repeated(d)?1.1:2)>=Math.min(dist(p,pt(j^1)),dist(pt(k),pt(k^1))))continue;
    if(!best.has(j)||best.get(j)[1]>d)best.set(j,[k,d]);
    if(!best.has(k)||best.get(k)[1]>d)best.set(k,[j,d])
   }
  }
  let key=hash(x,y);if(!buckets.has(key))buckets.set(key,[]);if(buckets.get(key).length<120)buckets.get(key).push(j)
 }
 for(let [j,[k,d]] of best){
  if(j<k&&best.get(k)?.[0]===j&&(cfg.weldLayer==null||cfg.weldLayer===layer(j))){
   let ok=d*cfg.scale<=cfg.eps;links.push({j,k,layer:layer(j),arc:!!(edges[j>>1][2]||edges[k>>1][2]),a:pt(j),b:pt(k),len:d*cfg.scale,ok});
   if(ok&&cfg.repair){paired.set(j,k);paired.set(k,j)}
  }
 }
 let seen=new Set(),forms=[],cycles=0,open=0,shapes=[],paths=D.layers.map(()=>'');
 function walk(j){
  if(seen.has(j>>1))return;
  let ids=[],start=j,l=layer(j),v=[],raw=[],moved=false,loop=false;
  while(!seen.has(j>>1)){
   ids.push(edges[j>>1].id);
   seen.add(j>>1);let q=pt(j),c=paired.get(j);
   const joined=c==null?q:repeated(dist(q,pt(c)))&&Math.max(dist(q,pt(j^1)),dist(pt(c),pt(c^1)))>5*dist(q,pt(c))?
     (dist(q,pt(j^1))>dist(pt(c),pt(c^1))?q:pt(c)):mid(q,pt(c));
   v.push([...joined,edges[j>>1][2]*(j%2?-1:1)]);
   if(cfg.repair&&cfg.tangent){
    raw.push([q,pt(j^1),v.at(-1)[2]]);
    if(c!=null&&dist(q,pt(c))>0)moved=true
   }
   let z=j^1; j=paired.get(z);
   if(j==null){v.push([...pt(z),0]);break}
   if(j===start){loop=true;break}
  }
  if(loop)cycles++;else if(!edges[start>>1][4])open++;
  if(loop&&moved){
   const result=tangentLoop(raw,cfg.eps/cfg.scale);
   if(result){v=result.vs;fillets.push(...result.faces.map(f=>({...f,l})))}
  }
  shapes.push([l,loop,v]);members.push(ids);if(!track)paths[l]+=chain(v,loop)
 }
 for(let i=0;i<edges.length*2;i++)if(!paired.has(i))walk(i);
 for(let i=0;i<edges.length;i++)walk(i*2);
 return {members,fillets,links:links.sort((a,b)=>b.len-a.len),branch,cycles,open,shapes,paths}
}
// Recover single-stroke CAD numerals without inserting duplicate text into CAD.
// Each path is a chain of xy vertices on a six-unit cap-height grid.
let signatureForStroke;
function strokeReader(lines){
 const dict=new Map(),edge=(a,b)=>a<b?a+b:b+a,signature=s=>[...new Set(s)].sort().join(':');
 for(let [ch,paths] of Object.entries({
 'Ø':'15 04 02 11 31 42 44 35 15','0':'16 05 01 10 20 31 35 26 16','1':'01 10 16/06 26',
 '2':'01 10 30 41 42 33 13 04 06 46','3':'01 10 30 41 42 33 23/33 44 45 36 16 05',
 '4':'44 04 30 36','5':'05 16 36 45 43 32 02 00 40',
 '6':'30 20 02 05 16 36 45 44 33 03','7':'00 40 16',
 '8':'16 05 04 13 33 42 41 30 10 01 02 13/33 44 45 36 16',
 '9':'16 26 44 41 30 10 01 02 13 43','±':'05 45/24 20/02 42','.':'05 06'
 })){
  const entries=[];
  for(let path of paths.split('/')){
   let v=path.split(' ');
   for(let j=1;j<v.length;j++)entries.push(edge(v[j-1],v[j]))
  }
  dict.set(signature(entries),ch)
 }
 signatureForStroke=(arr,x,y,u,tol=.10)=>{
  function vertex(p){
   const a=(p[0]-x)/u,b=(p[1]-y)/u;
   if(Math.abs(a-Math.round(a))>tol||Math.abs(b-Math.round(b))>tol)return 'x';
   return ''+Math.round(a)+Math.round(b)
  }
  return dict.get(signature(arr.map(e=>edge(vertex(e[0]),vertex(e[1])))))
 };
 const segments=lines.filter(([a,b,t,l,f])=>!t&&!f);
 return pair=>{
  const [a,b,u,h]=pair;
  if(!h)return null;
  const m=mid(a,b),dir=(Math.abs(u[0])>=Math.abs(u[1])?u[0]<0:u[1]>0)?[-u[0],-u[1]]:u;
  const [dx,dy]=dir;
  function local(p){let x=(p[0]-m[0])/h,y=(p[1]-m[1])/h;return [dx*x+dy*y,-dy*x+dx*y]}
  let pool=[];
  for(let source of segments){let [p,q]=source;
   if(pair.dash&&String(D.lineInk[source.id])!==pair.dash.ink)continue;
   if(Math.abs(p[0]-m[0])>7*h||Math.abs(p[1]-m[1])>7*h)continue;
   const [x,y]=local(p),[X,Y]=local(q);
   if(Math.max(Math.abs(x),Math.abs(X))>5.5||Math.max(Math.abs(y),Math.abs(Y))>3.6||Math.hypot(x-X,y-Y)>1.4)continue;
   if(Math.min(Math.abs(y),Math.abs(Y))<.06||y*Y<0)continue;
   pool.push([Math.min(x,X),Math.max(x,X),Math.min(y,Y),Math.max(y,Y),x,y,X,Y,source.id])
  }
  if(pool.length>650)return null;
  let results=[];
  for(let sign of [-1,1]){
   let cols=[];
   for(let e of pool.filter(e=>e[2]*sign>0).sort((a,b)=>a[0]-b[0])){
    let c=cols.at(-1);
    if(!c||e[0]>c.hi+.04){c={lo:e[0],hi:e[1],top:e[2],bot:e[3],edges:[]};cols.push(c)}
    c.edges.push(e);c.hi=Math.max(c.hi,e[1]);c.top=Math.min(c.top,e[2]);c.bot=Math.max(c.bot,e[3])
   }
   for(let seed of cols){
    const H=seed.bot-seed.top;
    if(H<.46||H>1.4)continue;
    let tokens=[];
    for(let c of cols){
     if(c.top<seed.top-.05*H||c.bot>seed.bot+.05*H||c.hi-c.lo>H)continue;
     const vertex=(x,y)=>{
      let s=(x-c.lo)*6/H,t=(y-seed.top)*6/H;
      if(Math.max(Math.abs(s-Math.round(s)),Math.abs(t-Math.round(t)))>.105)return 'x';
      return String(Math.round(s))+Math.round(t)
     };
     let key=signature(c.edges.map(([,,,,x,y,X,Y])=>edge(vertex(x,y),vertex(X,Y))));
     let ch=dict.get(key);if(ch)tokens.push({...c,ch})
    }
    for(let i=0;i<tokens.length;){
     let j=i;
     while(j+1<tokens.length&&tokens[j+1].lo-tokens[j].hi<.53*H)j++;
     let label=tokens.slice(i,j+1).map(o=>o.ch).join(''),x=(tokens[i].lo+tokens[j].hi)*.5,y=(seed.top+seed.bot)*.5;
     if(/^\d+(\.\d+)?(±\d+(\.\d+)?)?$/.test(label)&&parseFloat(label)>0&&Math.abs(x)<(pair.dash&&pair[4]?4.8:.95)&&Math.abs(y)<3.25){
      results.push({label,glyphs:tokens.slice(i,j+1).flatMap(k=>k.edges.map(e=>e[8])),pos:[m[0]+h*(x*dx-y*dy),m[1]+h*(x*dy+y*dx)],score:Math.abs(x)+.35*Math.abs(y)})
     }
     i=j+1
    }
   }
  }
  return results.sort((a,b)=>a.score-b.score)[0]
 }
}
function matchDims(){
 const normalize=([x,y])=>[x/Math.hypot(x,y),y/Math.hypot(x,y)],sub=(p,q)=>[p[0]-q[0],p[1]-q[1]],dot=(p,q)=>p[0]*q[0]+p[1]*q[1];
 let ar=D.arrows.filter(([p])=>inBox(...p)),matches=[],pairs=[],texts=work.texts,lines=work.evidence;
 // Closed stroked triangles can form the other end of a filled arrow.
 for(let i=2;i<lines.length;i++){
  const [p,q,t,l,f]=lines[i-2],[c,r,v,L,g]=lines[i-1],[d,e,w,M,k]=lines[i];
  if(f||g||k||t||v||w||l!==L||l!==M||dist(q,c)>.002||dist(r,d)>.002||dist(e,p)>.002)continue;
  let [a,b,tip]=[[p,q,r],[q,r,p],[r,p,q]].sort((s,t)=>dist(s[0],s[1])-dist(t[0],t[1]))[0];
  let root=mid(a,b),len=dist(tip,root),width=dist(a,b);
  if(width>.03&&len>1.3*width&&len<8*width&&Math.abs(dist(tip,a)-dist(tip,b))<.12*width)ar.push([tip,root])
 }
 let lookup=new Map(),used=new Set(),tails=new Set();
 const key=p=>p.map(z=>Math.round(z*5)).join(':');
 for(let [i,[a,b]] of ar.entries())for(let q of [a,b]){
  let k=key(q);if(!lookup.has(k))lookup.set(k,[]);lookup.get(k).push(i)
 }
 const near=p=>(lookup.get(key(p))||[]).slice(0,8);
 function add(i,j,external=false,shaft=null){
  if(i===j||used.has(i)||used.has(j))return false;
  let [a,b]=ar[i],[c,d]=ar[j],u=normalize(sub(a,c)),v=normalize(sub(a,b)),w=normalize(sub(c,d)),h=dist(a,b),z=dist(c,d);
  if(!Number.isFinite(u[0])||Math.abs(dot(u,v))<.99||dot(v,w)>-.98||Math.min(h,z)<.5*Math.max(h,z))return false;
  if(external&&(dot(u,v)>-.999||dist(a,c)>4*Math.max(h,z)))return false;
  pairs.push([a,c,u,(h+z)/2,external,i,j,shaft]);used.add(i);used.add(j);return true
 }
 for(let e of lines){let [p,q,t,l,f]=e;
  if(f||t)continue;
  let left=near(p),right=near(q);
  for(let i of left)for(let j of right)add(i,j,false,e);
  for(let [idx,x,y] of [[left,p,q],[right,q,p]])for(let i of idx){
   let [a,b]=ar[i];
   if(dist(b,x)<.12&&dot(normalize(sub(y,x)),normalize(sub(b,a)))>.999)tails.add(i)
  }
 }
 // Very short dimensions have both arrows outside, each with a short tail.
 if(tails.size<1000)for(let i of tails)if(!used.has(i)){
  let [a]=ar[i];
  for(let j of [...tails].filter(j=>!used.has(j)&&i!==j).sort((x,y)=>dist(ar[x][0],a)-dist(ar[y][0],a)))if(add(i,j,true))break
 }
 // Some plotters expand dashed dimensions into unrelated PDF paths.
 // Reassemble only short runs supported by collinear opposing arrowheads.
 if(D.lineInk&&ar.length*lines.length<8e6&&ar.length<1500){
  const inkAt=new Map();
  for(const e of lines)if(e[4])for(const p of e.slice(0,2))inkAt.set(String(p),String(D.lineInk[e.id]));
  const trace=(a,u,h,ink,lo,hi,anchor)=>{
   const rows=[],tol=Math.max(.012,.009*h);
   for(const e of lines){
    if(e[2]||e[4]||String(D.lineInk[e.id])!==ink)continue;
    const p=sub(e[0],a),q=sub(e[1],a);
    if(Math.max(...[p,q].map(v=>Math.abs(v[0]*u[1]-v[1]*u[0])))>tol)continue;
    let x=dot(p,u),y=dot(q,u);if(x>y)[x,y]=[y,x];
    if(x>=lo-tol&&y<=hi+tol&&y-x<h*.52)rows.push({x,y,e})
   }
   rows.sort((a,b)=>a.x-b.x);
   let runs=[];
   for(const r of rows){
    let last=runs.at(-1)?.at(-1);
    if(!last||r.x-last.y>h*.2||r.x-last.y<tol*.2)runs.push([]);
    runs.at(-1).push(r)
   }
   return runs.find(g=>g.length>=3&&g[0].x<=anchor+h*.14&&g.at(-1).y>=anchor-h*.14)||[]
  };
  function track(i,j,external){
   const [a,b]=ar[i],[c,d]=ar[j],h=dist(a,b),L=dist(a,c),u=normalize(sub(c,a)),ink=inkAt.get(String(a));
   if(!ink||ink!==inkAt.get(String(c))||Math.abs(dist(c,d)/h-1)>.18||!L)return;
   const sign=external?-1:1;
   if(sign*dot(normalize(sub(b,a)),u)<.99995||sign*dot(normalize(sub(c,d)),u)<.99995)return;
   let lo=external?0:h,hi=external?L:L-dist(c,d);
   const run=trace(a,u,h,ink,lo,hi,lo);
   if(!run.length||hi-run.at(-1).y>h*.14||run.reduce((s,r)=>s+r.y-r.x,0)<.36*(hi-lo))return;
   const axis=run.map(r=>r.e),n=[-u[1],u[0]];
   if(external)for(const [t,r] of [ar[i],ar[j]])axis.push(...trace(r,normalize(sub(r,t)),h,ink,0,9*h,0).map(s=>s.e));
   const witnesses=[a,c].map(t=>trace(t,n,h,ink,-14*h,14*h,0).map(r=>r.e));
   return {ink,axis,witnesses}
  }
  for(const pair of pairs)if(pair[4]&&!pair[7])pair.dash=track(pair[5],pair[6],true);
  for(let i=0;i<ar.length;i++)if(!used.has(i)){
   const [a,b]=ar[i],v=normalize(sub(b,a));
   const near=ar.map(([c],j)=>({j,L:dist(a,c)})).filter(({j})=>j!==i&&!used.has(j)&&Math.abs(dot(normalize(sub(ar[j][0],a)),v))>.99995).sort((a,b)=>a.L-b.L);
   for(const {j} of near.slice(0,4)){
    const outside=dot(sub(ar[j][0],a),v)<0,run=track(i,j,outside);
    if(run&&add(i,j,outside)){pairs.at(-1).dash=run;break}
   }
  }
 }
 const claimed=new Set(),choices=[],scales=[],seen=new Set();
 for(let [label,i] of work.textVals){
  let [, , ,size,ang,x,y]=texts[i],t=ang*Math.PI/180,u=[Math.cos(t),Math.sin(t)],v=[-u[1],u[0]],pos=[x,y],target=parseFloat(label.replace(/^[^0-9]/,'').replace(',','.'));
  let id=label+'@'+key(pos);if(seen.has(id))continue;seen.add(id);
  let m={label,pos,target,pair:null,ratio:0,source:'PDF 文字'};matches.push(m);
  if(/^[0-9.,]+(?:±[0-9.,]+)?$/.test(label)&&target>0&&pairs.length*work.textVals.length<1500000){
   for(let p of pairs){
    let [a,b,w]=p;
    if(Math.abs(dot(u,w))<.98)continue;
    let s=sub(mid(a,b),pos),score=Math.abs(dot(s,v))+.65*Math.abs(dot(s,u));
    if(score<Math.max(4,size*3))choices.push({score,m,p})
   }
  }
 }
 const assign=(m,p)=>{
  m.pair=p.slice(0,2);m.ratio=m.target/dist(...m.pair);m.external=p[4];claimed.add(p);
  if(m.ratio>0&&m.ratio<10000)scales.push(m.ratio)
 };
 for(let {m,p} of choices.sort((a,b)=>a.score-b.score))if(!claimed.has(p)&&!m.pair)assign(m,p);
 const reader=strokeReader(lines),unread=[];
 function id(p){return p.slice(0,2).map(v=>v.join('/')).sort().join('|')}
 for(let p of pairs)if(st.manual?.[id(p)]){
  const value=st.manual[id(p)],old=matches.find(v=>v.pair&&v.pair[0]===p[0]&&v.pair[1]===p[1]);
  if(old){matches.splice(matches.indexOf(old),1);let idx=scales.indexOf(old.ratio);if(idx>=0)scales.splice(idx,1)}
  let m={label:value,pos:mid(...p),target:parseFloat(value),source:st.aiLabels?.[id(p)]===value?'AI 复核':'手动复核'};
  assign(m,p);matches.push(m)
 }
 for(let p of pairs){
  if(claimed.has(p))continue;
  const o=lines.length*pairs.length<4500000?reader(p):null;
  if(!o){unread.push({label:'待录入',pos:mid(...p),target:0,ratio:0,source:'未读到数值',pending:p.slice(0,2)});continue}
  let m={label:o.label,glyphs:o.glyphs,pos:o.pos,target:parseFloat(o.label),source:'矢量笔画'};
  assign(m,p);matches.push(m)
 }
 scales.sort((a,b)=>a-b);let med=scales[Math.floor(scales.length/2)];
 let inliers=scales.filter(z=>Math.abs(z/med-1)<.025);
 work.suggestion=inliers.length>=2?fmt(inliers[Math.floor(inliers.length/2)],5):null;
 work.scaleCount=inliers.length;
 work.matches=[...matches.filter(m=>m.pair),...unread,...matches.filter(m=>!m.pair)];
 work.pairs=pairs.length;work.unread=unread;work.arrowPairs=pairs;work.tips=ar;work.pairIndex=new Map(pairs.map(p=>[dimKey(p),p]))
}

function fit(){
 if(!D)return;
 const sheet=D.areaBox||[0,0,D.w,D.h];
 let [x,y,u,v]=view===1&&isSimple()?sheet:step>=5&&activeSketch()?solutionBounds():st.region||sheet;
 if(!st.region&&!st.overlay&&view===0&&step!==3&&step!==4&&!(step>=5&&activeSketch())&&D.owners?.objects.size&&work.lines.length){
  x=D.w;y=D.h;u=v=0;
  function include(p){x=Math.min(x,p[0]);y=Math.min(y,p[1]);u=Math.max(u,p[0]);v=Math.max(v,p[1])}
  for(let e of work.lines){include(e[0]);include(e[1])}
  for(let i of work.ids){let [a,b,d]=point(i);include([a-d/2,b-d/2]);include([a+d/2,b+d/2])}
  if(!st.noNative)for(let {m} of work.native){include(m.pos);m.owner.pair.forEach(include)}
  let pad=3*sizeMM()/st.scale;x-=pad;y-=pad;u+=pad;v+=pad;
 }
 cam={x:(x+u)/2,y:(y+v)/2,s:Math.max(.001,Math.min((W-42)/(u-x),(H-133)/(v-y))),z:1};draw()
}
function transform(){
 const m=cam.s*cam.z,u=W/2-m*cam.x,v=H/2-m*cam.y;
 if(isSimple()&&activeSketch()&&st.solution.output)cnv.style.setProperty('--preview-text',Math.max(skSize(),Math.min(11,Math.max(9,W/120))*st.skScale/m)+'px');
 for(let el of $$('.world'))el.setAttribute('transform','translate('+u+' '+v+') scale('+m+')');
 $('cut')?.setAttribute('width',W*slider);$('compare').style.left=slider*100+'%';
 $('percent').textContent=Math.round(cam.z*100)+'%';
 const unit=step>=5&&activeSketch()?st.skScale:st.scale;
 let grid=m*10/unit;while(grid<15)grid*=2;while(grid>34)grid/=2;
 for(let [k,val] of Object.entries({grid,major:grid*5,gx:u,gy:v}))cnv.style.setProperty('--'+k,val+'px');
 let length=grid*3;
 $('scale').innerHTML=fmt(length/m*unit,5)+' mm<div style="width:'+length+'px"></div>'
}
function world(x,y){let m=cam.s*cam.z;return [cam.x+(x-W/2)/m,cam.y+(y-H/2)/m]}
function zoom(rate,x=W/2,y=H/2){
 if(!D||!cam.s)return;let p=world(x,y);cam.z=Math.max(.1,Math.min(2500,cam.z*rate));let q=world(x,y);
 cam.x+=p[0]-q[0];cam.y+=p[1]-q[1];transform()
}
function locate(p,span){cam.x=p[0];cam.y=p[1];cam.z=Math.max(1,Math.min(2500,Math.min(W-90,H-148)/span/cam.s));draw()}
function tool(i){mode(i)}
function wide(){$('app').classList.toggle('wide');$('wide').innerHTML=ic($('app').classList.contains('wide')?'minimize':'maximize')}
function mode(i){
 if(i>1&&D?.project)return;
 activeTool=i;points=[];measureMode='';pick1=-1;
 surf.classList.toggle('pan',i===1);
 ['pointer','hand','crop'].forEach((n,j)=>$(n).classList.toggle('active',j===i));
 if(i===2)toast('点击区域的两个对角点，仅保留区域内的图元');
 if(i===3)toast('在图中依次点选已知距离的两端');
 if(D)draw()
}
function dimGraphic(d,i){
 let [k,a,b,o]=d,p=point(a),q=point(b),v=dimension(d),c='#ff00ff',sz=Math.max(sizeMM()/st.scale,10/(cam.s*cam.z)),t=(k==='D'?'Ø':'')+fmt(v,3);
 if(k==='D'){let r=p[2]/2*.707107,A=[p[0]+r,p[1]-r],B=[A[0]+sz*3,A[1]-sz*3];return line(A,B,c,1.4)+textSVG(B[0],B[1]-sz*.25,t,c,sz)}
 let x=k==='X',u=x?[p[0],o]:[o,p[1]],w=x?[q[0],o]:[o,q[1]],m=mid(u,w);
 return line(p,u,c,.9)+line(q,w,c,.9)+line(u,w,c,1.35,'marker-start="url(#arr)" marker-end="url(#arr)"')+textSVG(m[0]-(x?0:.35*sz),m[1]-(x?.35*sz:0),t,c,sz,x?0:-90)
}
function textSVG(x,y,t,c,size,rot=0){return '<text transform="translate('+x+' '+y+') rotate('+rot+')" fill="'+c+'" font-size="'+size+'" text-anchor="middle" font-family="Segoe UI,Microsoft YaHei,sans-serif">'+esc(t)+'</text>'}
function draw(){
 if(picking){if(cam.s)transform();return}
 if(!D||!work||!cam.s)return;
 let g='',m=cam.s*cam.z,src='<image href="data:image/png;base64,'+D.image+'" width="'+D.w+'" height="'+D.h+'"/>',blue='#62e6d4',amber='#ffbf4e';
 if(view!==1&&step>=5&&activeSketch())g=solvedGraphic(m);
 else if(view!==1){
  if(step===3||step===4)g+='<g style="filter:invert(1);opacity:.72">'+src+'</g>';
  if(step!==3&&step!==4)for(let d of work.paths)if(d)g+=path(d,blue,1.3);
  if(step!==3&&step!==4&&st.overlay&&!isSimple())g+=sourceOverlay();
  if(step===3&&selM>=0&&work.matches[selM]?.owner)g+=sourceOverlay(work.matches[selM])+bindingOverlay(work.matches[selM].binding,m);
  if(st.text&&step!==3&&step!==4)for(let [x,y,t,s,r] of work.sourceText)g+='<text transform="translate('+x+' '+y+') rotate('+r+')" font-size="'+s+'" fill="#d4e4f8">'+esc(t)+'</text>';
  for(let i of work.ids){
   let p=point(i),active=(sel===i&&step>=5)||pick1===i;
   g+=circle(p,p[2]/2,active?amber:blue,active?2.5:1.6,active?'#ffbe4426':'none');
   if(step>=5&&!isSimple())g+=circle(p,Math.max(6/m,p[2]/2),'transparent',5,'transparent','classx="hit" data-hole="'+i+'" style="cursor:pointer"')
  }
  if(step===2)work.fillets.forEach(f=>{g+=circle(f.p,3.2/m,'#132840',1,'#57f0b0')+circle(f.q,3.2/m,'#132840',1,'#57f0b0')});
  if(step===2)work.links.slice(0,1600).forEach((o,i)=>{
   if(st.tangent&&st.repair&&o.ok&&i!==selG&&work.fillets.length)return;
   let c=o.ok&&st.repair?'#49db98':'#ff775f',p=mid(o.a,o.b);
   g+=line(o.a,o.b,c,1.6)+circle(p,4.5/m,i===selG?amber:'#23324c',1.3,c,'data-gap="'+i+'" style="cursor:pointer"');
   if(i===selG)g+=circle(p,11/m+o.len/st.scale/2,amber,2)
  });
  if(step===3)work.matches.slice(0,4000).forEach((d,i)=>{
   let c=selM===i?amber:d.pair?blue:d.pending?'#ff865b':'#8aa9ff';
   g+=circle(d.pos,(i===selM?15:8)/m,c,1.4,c+'22','data-match="'+i+'" style="cursor:pointer"');
   let span=d.pair||d.pending;if(selM===i&&span&&!d.owner)g+=line(...span,c,2)+span.map(a=>circle(a,4/m,c,1,c)).join('')
  });
  if(step===4)g+=reviewOverlay(m);
  if(step!==3&&step!==4&&!st.noNative)g+=nativeGraphic()+work.dim.map(dimGraphic).join('')
 }
 const mark=step>=5&&activeSketch()&&st.solution.output?skSize()*.72:sizeMM()/st.scale;
 let defs='<defs><clipPath id="split"><rect id="cut" width="'+W*slider+'" height="'+H+'"/></clipPath><marker id="arr" markerUnits="userSpaceOnUse" markerWidth="'+mark+'" markerHeight="'+mark*.68+'" refX="8" refY="3" viewBox="0 0 8 6" orient="auto-start-reverse"><path d="M0 0 8 3 0 6Z" fill="#ff00ff"/></marker></defs>';
 let fg=points.map(p=>circle(p,4/m,'white',1,amber)).join('');
 if(st.region&&!(step>=5&&activeSketch())){let [a,b,c,d]=st.region;fg+=path('M'+a+' '+b+'H'+c+'V'+d+'H'+a+'Z',amber,1,'none','stroke-dasharray="6 4"')}
 surf.innerHTML=defs+'<g class="world">'+(view===1?src:g)+'</g>'+(view===2?'<g clip-path="url(#split)"><g class="world">'+src+'</g></g>':'')+'<g class="world" pointer-events="none">'+fg+'<path id="guide" stroke="#ffb84e" fill="#ffb84e12" class="geo" stroke-dasharray="5 3"/></g>';
 $('compare').hidden=view!==2;transform()
}
function sizeMM(){return st.size||(D.owners?.objects.size?Math.max(.2,D.owners.h*st.scale*.62):0)||Math.max(.05,Math.min(15,Math.max(D.w,D.h)*st.scale/88))}
function dimension([k,a,b]){return (k==='D'?point(a)[2]:Math.abs(point(a)[k==='X'?0:1]-point(b)[k==='X'?0:1]))*st.scale}
function setView(i){const refit=view===1||i===1;view=i;$('views').innerHTML=[isSimple()?'转换结果':'矢量图','原图','对比'].map((s,j)=>'<button class="'+(j===view?'active':'')+'" onclick="setView('+j+')">'+s+'</button>').join('');if(refit&&isSimple())fit();else draw()}
function go(i){
 if(!D)return;
 if(D.project&&i<5)return toast('工程文件只包含参数化草图');
 step=i;search='';mode(0);view=D.project||i>=5&&activeSketch()?0:(!i&&!D.paper.size)||(!D.lines.length&&!D.circles.length)?1:0;
 setView(view);panel();fit();$('panel').scrollTop=0;if(i===4&&aiModels.length===1)refreshModels()
}
function resetPage(){
 if(!confirm('清除当前页的设置、编辑和标注，恢复导入时的保留区域？'))return;
 stopReview();st=states[D.page]=pageState(st.areas);
 sel=-1;selG=-1;selM=-1;rebuild();go(0)
}
function refresh(refit=false){
 if(st.weldLayer!=null&&!st.enabled[st.weldLayer]){st.weldLayer=null;st.repair=false;st.tangent=false;toast('修复图层已隐藏，已暂停合并')}
 selG=-1;selM=-1;
 rebuild();panel();if(refit)fit();else draw()
}
function update(k,v){
 if(k==='scale'&&(!Number.isFinite(v)||v<.0001||v>10000)){panel();return toast('比例须在 0.0001 至 10000 之间')}
 if(k==='tangent'&&v&&!st.repair){st.repair=true;toast('已同时启用端点合并')}
 if(k==='repair'&&!v)st.tangent=false;
 if(k==='scale')st.fromDims=false;st[k]=v;st.dirty=true;

 refresh(k==='region')
}
function nav(){
 let tip=[D.paths+' 条原始路径',D.layers.length+' 个图层分组',work.links.length+' 处邻近端点',work.matches.filter(v=>v.pair).length+' 组双箭头匹配',reviewTip(),activeSketch()?st.solution.loops.length+' 个闭合轮廓':'libslvs · 二维草图',(activeSketch()?st.solution.dims.length:(st.noNative?0:work.dim.length+work.native.length))+' 个新建尺寸'];
 $('steps').innerHTML=stages.map(([s,n],j)=>'<button class="step '+(step===j?'sel':'')+'" aria-label="'+n+'" title="'+n+'" onclick="go('+j+')"><span class="sicon">'+ic(s)+'</span><span><strong>'+n+'</strong><small>'+tip[j]+'</small></span>'+ic(j<step?'check':'chevron-right','end')+'</button>').join('');
 $('play').innerHTML=ic('arrow-right')+'<span>'+(step===6?'回到开始':'下一步')+'</span>';
 $('layers').innerHTML='<div class="title"><h3>当前选区</h3>'+chip(st.region?'局部':st.areas?.length?st.areas.length+' 个区域':'整页','b')+'</div>'+lab('矢量段',num(work.lines.length))+lab('圆',num(work.ids.length))+lab('文字',num(st.text?work.texts.length:0))+'<button class="btn fill" onclick="mode(2)">'+ic('crop')+'框选保留区域</button>'+(st.region?'<button class="link" style="margin-top:10px" onclick="update(\'region\',null)">清除选区</button>':'');
 $('status').textContent='第 '+(D.page+1)+' / '+D.n+' 页　·　比例倍率 '+fmt(step>=5&&activeSketch()?st.skScale:st.scale,6);
}
function head(t,s=''){return '<div class="panelHead"><h2>'+t+'</h2>'+(s?'<p>'+s+'</p>':'')+'</div>'}
const input=(v,fn,label,extra='')=>'<input type="number" class="edit" aria-label="'+label+'" value="'+v+'" step="any" onchange="'+fn+'" '+extra+'>';
const toggle=(k,t)=>'<label class="option"><input type="checkbox" '+(st[k]?'checked':'')+' onchange="update(\''+k+'\',this.checked)">'+t+'</label>';
const next=()=>'<div class="next"><button class="btn blue fill" onclick="'+(step<6?'go('+(step+1)+')':'downloads()')+'">'+(step<6?stages[step+1][1]:'导出文件')+ic('arrow-right')+'</button></div>';
function roundSwitch(){
 return D.fitted?toggle('fitCircles','将分段圆拟合为可编辑圆（'+D.fitted+'）')+'<div class="small">整页候选可能含图框符号。启用会替换对应路径，同心圆仍独立。</div>':''
}
function panel(){
 scheduleProjectSave();
 if(picking)return areaBar();
 nav();
 if(isSimple()){renderQuick();return}
 let h='',end=next(),y=work;
 if(step===0){
  h=head('图纸概览','第 '+(D.page+1)+' 页 · 纸面 '+fmt(D.w,2)+' × '+fmt(D.h,2)+' mm')+
  '<div class="pad stack"><div class="stats">'+stat('矢量路径',num(D.paths))+stat('可读文字',num(D.texts.length))+'</div>'+
  '<button class="btn fill" onclick="reselectAreas()">'+ic('crop')+'重新选择保留区域</button>'+
  '<button class="btn blue fill" onclick="go(5)">'+ic('sliders-horizontal')+'进入约束求解</button>'+
  (D.dropped||D.trimmed?'<div class="small">页面与裁剪区域 · 排除 '+D.dropped+' 段或圆 · 截短 '+D.trimmed+' 段</div>':'')+
  paperPanel()+ '<div class="box"><h3>模型比例</h3>'+lab('纸面 → 实际',input(fmt(st.scale,7),"update(\'scale\',this.valueAsNumber)",'比例倍率'))+
  '<div class="small">'+(st.fromDims?'已自动采用一致的双箭头倍率，请核对。':'按 PDF 纸面毫米换算。比例 1∶2 时填 2。')+'</div><button class="btn fill" style="margin-top:10px" onclick="mode(3)">'+ic('ruler')+'两点校准</button></div>'+
  (y.suggestion?note('依据 '+y.scaleCount+' 组箭头间距及文字估计倍率 <b>'+y.suggestion+'</b>。不同视图可能使用不同比例。<br><button class="link" onclick="update(\'scale\','+y.suggestion+')">采用建议倍率</button>'):note('未得到一致的比例建议，请用长尺寸校准。'))+
  (!D.lines.length&&!D.circles.length?note('本页没有可用的矢量路径，支持预览和量距。扫描图不会自动转成线条。','warning'):'')+
  '<div class="row"><button class="btn fill" onclick="mode(2)">'+ic('crop')+'框选区域</button>'+(st.region?'<button class="btn" onclick="update(\'region\',null)">清除</button>':'')+'</div>'+
  (D.n>1?'<div class="row spread"><button class="btn" '+(!D.page?'disabled':'')+' onclick="openPDF(docFile,D.page-1)">上一页</button><span>第 '+(D.page+1)+' 页</span><button class="btn" '+(D.page===D.n-1?'disabled':'')+' onclick="openPDF(docFile,D.page+1)">下一页</button></div>':'')+
  '<button class="link" onclick="resetPage()">还原当前页</button></div>'
 }else if(step===1){
  h=head('图层与图元','下方为 PDF 来源分组。孔与轮廓写入 GEOMETRY，螺纹外弧写入 THREAD，洋红色标注写入 DIMENSIONS。编辑版当前保留 '+y.lines.length+' 段、'+y.ids.length+' 个圆。')+
  '<div class="pad">'+paperPanel()+hiddenPanel()+roundSwitch()+toggle('text','另附未匹配的文字注释')+toggle('fill','保留填充路径的边线')+
  lab('最短弦长 mm',input(st.min,"update(\'min\',Math.max(0,+this.value))",'过滤短段'))+
  '<div class="row spread"><button class="link" onclick="allLayers(true)">全选</button><button class="link" onclick="allLayers(false)">清空</button><button class="link" onclick="mode(2)">框选视图</button></div></div><div class="list" style="padding:0 15px">'+D.layers.map((t,i)=>'<div class="row"><label class="option" style="flex:1;min-width:0"><input type="checkbox" '+(st.enabled[i]?'checked':'')+' onchange="layer('+i+',this.checked)"><i class="sw" style="--sw:'+colors[i%colors.length]+'"></i><span class="txtcut" title="'+esc(t)+'">'+esc(t)+'</span></label><span class="mono mini">'+y.counts[i]+'</span><button class="link" onclick="only('+i+')">单看</button></div>').join('')+'</div><div class="pad">'+note('选区只保留端点都在框内的线段、圆心在框内的圆和起点在框内的文字。隐藏的图元不写入编辑版。')+'</div>'
 }else if(step===2){
  const showLayer=st.weldLayer??-1,unfixed=y.links.filter(o=>o.arc&&(!st.repair||!o.ok)),maxGap=Math.max(0,...y.links.filter(o=>o.arc).slice(0,1).map(o=>o.len));
  h=head('轮廓修复','同层自由端点互为最近邻时才连接。排除填充和分支。')+
  '<div class="pad stack"><div class="box"><label class="option">修复范围<select style="flex:1;max-width:165px" aria-label="修复范围" onchange="update(\'weldLayer\',+this.value<0?null:+this.value)"><option value="-1">全部可见层</option>'+D.layers.map((t,i)=>st.enabled[i]?'<option value="'+i+'" '+(showLayer===i?'selected':'')+'>'+esc(t)+'</option>':'').join('')+'</select></label>'+
  toggle('repair','应用端点合并')+lab('容差 ε · mm',input(st.eps,"epsSet(this.value)",'端点容差'))+
  '<input class="range" aria-label="容差滑块" type="range" min="0" max="'+Math.max(1,st.eps)+'" step=".01" value="'+st.eps+'" oninput="this.nextElementSibling.textContent=this.value+\' mm\'" onchange="epsSet(this.value)"><div class="small">拖动后松开以重算</div>'+
  toggle('tangent','尝试重建相切圆角')+'<div class="small">将启用端点合并。仅对闭合轮廓按拟合半径求切点，不创建驱动约束。</div></div>'+
  '<div class="stats">'+stat('已合并端点对',st.repair?y.links.filter(o=>o.ok).length:0)+stat('相切圆角',y.fillets.length)+'</div>'+
  '<div class="small">开放链 '+y.open+' 条 · 闭合链 '+y.cycles+' 条 · 分支 '+y.branch+' 个</div>'+
  (unfixed.length?note('当前搜索范围内有 '+unfixed.length+' 处涉及圆弧的未合并候选，最大 '+fmt(maxGap,5)+' mm。请核对图层和容差。','warning'):'')+
  (y.fillets.length?'<details><summary style="cursor:pointer">检查圆角切点与半径</summary>'+y.fillets.slice(0,250).map((f,i)=>'<button class="measure" onclick="showFillet('+i+')"><span>#'+(i+1)+'</span><span class="txtcut">'+esc(D.layers[f.l])+'</span><span>R'+fmt(f.r*st.scale,4)+'</span></button>').join('')+'</details>':'')+
  '<div class="small">原始间隙 ≤ '+Math.max(st.eps,.5)+' mm · 点击放大</div></div><div class="list">'+y.links.slice(0,500).map((g,i)=>'<button class="measure '+(i===selG?'hot':'')+'" title="'+esc(D.layers[g.layer])+'" onclick="gap('+i+')"><span>'+(g.arc?'含弧':'直线')+'</span><span class="mono">'+fmt(g.len,5)+'</span><span>'+(g.ok?(st.repair?'已合并':'可连接'):'超限')+'</span></button>').join('')+(!y.links.length?'<div class="empty">当前阈值内无候选</div>':'')+'</div>'
 }else if(step===3){
  let r=y.matches[selM];
  const count=y.matches.filter(v=>v.pair).length,stroke=y.matches.filter(v=>v.source==='矢量笔画').length;
  h=head('尺寸匹配',(D.paper.size?'此处显示原图作为依据。编辑版的实际线条见图元分类。':'')+'点击读数查看原标注、关联几何及导出开关。线性标注支持对称公差。')+
  '<div class="pad stack">'+(r?'<div class="box"><div class="row spread"><h3>'+esc(r.label)+'</h3><button class="link" onclick="selM=-1;panel();fit()">返回概览</button></div>'+lab('识别来源',r.source)+semanticInfo(r)+bindingControls(r)+(r.pair||r.pending?lab('箭头间距',fmt(dist(...(r.pair||r.pending))*st.scale)+' mm')+
  (r.pair?lab('箭头间距与读数差',fmt(dist(...r.pair)*st.scale-r.target)+' mm')+'<button class="link" onclick="scaleByDim()">按此尺寸校准整页</button><br>'+(work.ids.length>1?'<button class="link" onclick="bind()">匹配两圆并添加孔距</button><br>':''):'')+
  '<button class="link" onclick="reviewLabel()">手动复核标注</button>':r.spec?'':note('请核对该值的图形归属。可在约束求解页的手动编辑区手动添加尺寸。'))+'</div>':
  '<div class="stats">'+stat('找到箭头对',y.pairs)+stat('已匹配尺寸',count)+'</div><div class="small">PDF 文字 '+y.matches.filter(v=>v.source==='PDF 文字'&&v.pair).length+' · 矢量笔画 '+stroke+' · 手动 '+y.matches.filter(v=>v.source==='手动复核').length+' · AI '+y.matches.filter(v=>v.source==='AI 复核').length+' · 待录入 '+y.unread.length+'</div>'+roundSwitch())+'</div>';
  h+='<div class="pad"><button class="btn fill" onclick="batch()">'+ic('clipboard-list')+'批量复核孔距</button></div>'+searchBox('查找尺寸值')+'<div id="list" class="list"></div>'
 }else if(step===4){
  h=reviewPanel();end='<div class="next"><button class="btn fill" onclick="go(5)">'+(st.ai?'进入约束求解':'跳过审查，进入求解')+ic('arrow-right')+'</button></div>'
 }else if(step===5){
  let k=sel,p=k>=0?point(k):null;
  h=head('手动编辑圆','选圆可编辑坐标和直径。坐标原点为页面左下角。点击“孔距”后依次选两个圆。')+
  '<div class="detail">'+(p?'<div class="title"><h3>圆 C'+(k+1)+'</h3><button class="link" onclick="undoHole()">还原此圆</button></div>'+
  ['圆心 X','圆心 Y','直径 Ø'].map((t,i)=>lab(t+' mm',input(fmt((i===1?D.h-p[i]:p[i])*st.scale,6),'editHole('+i+',this.valueAsNumber)',t))).join('')+
  '<div class="row"><button class="mutebtn" onclick="addD()">标注 Ø</button><button class="mutebtn" onclick="beginDim(\'X\')">水平孔距</button><button class="mutebtn" onclick="beginDim(\'Y\')">垂直孔距</button></div>':note('选区中没有识别到完整圆。可在图层页重新选择。'))+
  '</div><div class="pad"><button class="link" onclick="allDiam()">标注选区全部圆径</button></div>'+searchBox('查找圆编号或直径')+'<div class="list" id="list"></div>'
 }else{
  h=head('标注与导出','修改单个孔距会移动第二个圆，其他标注随几何变化。批量孔距可在尺寸匹配页统一校正。')+
  '<div class="pad stack"><div class="stats">'+stat('保留几何',y.shapes.length+y.ids.length)+stat('新建尺寸',(st.noNative?0:y.dim.length+y.native.length))+'</div>'+lab('字高 mm',input(fmt(sizeMM()),"update(\'size\',Math.max(.05,Math.min(500,+this.value)))",'标注字高'))+
  paperPanel()+hiddenPanel()+note('开放链 '+y.open+' 条，闭合链 '+y.cycles+' 条，圆 '+y.ids.length+' 个。'+(D.flat?'已对 '+D.flat+' 段非圆曲线做折线近似。':'')+'导出前请核查选区、单位与尺寸。','warning')+'</div><div class="list">'+(y.dim.map(([k,a,b,o],i)=>'<div class="row spread" style="padding:5px 16px"><button class="link" onclick="focusDim('+i+')">'+(k==='D'?'Ø C'+(a+1):k+' C'+(a+1)+'–C'+(b+1))+'</button>'+input(fmt(dimension(y.dim[i]),6),'editDim('+i+',this.valueAsNumber)','标注值')+'<button class="icon" title="移除标注" onclick="removeDim('+i+')">'+ic('x')+'</button></div>').join('')||'<div class="empty">未添加尺寸<br><button class="link" onclick="go(5)">编辑圆与标注</button></div>')+'</div>'
 }
 if(step===5)h=solverPane(h);
 if(step===6&&activeSketch())h=solvedExportPane();
 $('panel').innerHTML=(step===6?versionPanel():'')+h+end;if($('list'))listRows()
}

function searchBox(s){return '<label class="search">'+ic('search')+'<input type="search" placeholder="'+s+'" value="'+esc(search)+'" oninput="search=this.value;listRows()"></label>'}
function listRows(){
 let rows=step===3?work.matches.map((m,i)=>[i,m.label,m.pair?(m.external?'外置箭头':m.source==='矢量笔画'?'笔画匹配':'双箭头'):m.spec?'原生尺寸':m.pending?'双箭头':'待核对']):work.ids.map(i=>[i,'C'+(i+1),'Ø'+fmt(point(i)[2]*st.scale,3)]);
 let k=step===3?selM:sel;
 rows=rows.filter(r=>r.slice(1).join(' ').toLowerCase().includes(search.toLowerCase()));
 $('list').innerHTML=rows.slice(0,1500).map(([i,t,v])=>'<button class="measure '+(k===i?'hot':'')+'" onclick="'+(step===3?'matchPick':'holePick')+'('+i+')"><small>'+(i+1)+'</small><span class="txtcut">'+esc(t)+'</span><span class="mono">'+v+'</span></button>').join('')+(rows.length>1500?note('仅列出前 1500 项，请搜索定位。'):'')+(!rows.length?'<div class="empty">没有匹配的项目</div>':'')
}
function epsSet(v){selG=-1;st.eps=Math.min(100,Math.max(0,+v||0));st.dirty=true;rebuild();panel();draw()}
function layer(i,on){st.enabled[i]=on;st.dirty=true;setView(0);refresh()}
function allLayers(v){st.enabled.fill(v);st.dirty=true;setView(0);refresh()}
function only(i){st.enabled.fill(false);layer(i,true)}
function showFillet(i){let f=work.fillets[i];selG=-1;setView(0);locate(mid(f.p,f.q),f.r*4);toast('圆角 R'+fmt(f.r*st.scale,6)+' mm · 绿色为切点')}
function gap(i){selG=i;let g=work.links[i];setView(0);locate(mid(g.a,g.b),Math.max(.15,10*g.len/st.scale));toast('间距 '+fmt(g.len,6)+' mm')}
function reviewLabel(){
 const r=work.matches[selM],pair=r.pair||r.pending,key=pair.map(v=>v.join('/')).sort().join('|');
 modal('核对尺寸',note('按原图录入公称值，可附加对称公差，如 52±0.2。将重新匹配标注。已求解模型需要重新识别。')+
 '<label class="lab">标注值 mm<input id="reviewValue" class="edit" maxlength="32" value="'+(r.pair?esc(r.label):'')+'"></label><p class="small" id="reviewError"></p><div class="row">'+(st.manual?.[key]?'<button id="reviewReset" class="btn">恢复识别值</button>':'')+'<button class="btn blue fill" id="reviewOk">保存复核</button></div>');
 function save(v){
  if(st.aiLabels)delete st.aiLabels[key];st.manual??={};if(v)st.manual[key]=v;else delete st.manual[key];
  st.dirty=true;rebuild();selM=work.matches.findIndex(m=>(m.pair||m.pending)?.map(a=>a.join('/')).sort().join('|')===key);
  $('dialog').close();panel();draw()
 }
 $('reviewOk').onclick=()=>{
  let v=$('reviewValue').value.trim().replace(/\s+/g,'').replaceAll(',','.').replace('+/-','±');
  if(!/^\d+(?:\.\d+)?(?:±\d+(?:\.\d+)?)?$/.test(v)||!(parseFloat(v)>0&&parseFloat(v)<1e8)){$('reviewError').textContent='请输入有效的正数及可选的 ± 公差。';return}
  save(v)
 };
 if($('reviewReset'))$('reviewReset').onclick=()=>save('');
 $('reviewValue').focus()
}
function matchPick(i){selM=i;let r=work.matches[i];setView(0);panel();
 let pts=[r.pos,...(r.binding?.pick?.fs.map(f=>f.p)||[]),...(r.owner?.pair||[]),...(r.owner?.refs||[])],xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
 locate([(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2],Math.max(D.w*.13,(Math.max(...xs)-Math.min(...xs))*1.2,(Math.max(...ys)-Math.min(...ys))*1.2));$('list').querySelector('.hot')?.scrollIntoView({block:'nearest'})}
function scaleByDim(){let r=work.matches[selM];if(!r?.ratio)return;confirmScale(r.ratio)}
function confirmScale(s){
 if(!Number.isFinite(s)||s<.0001||s>10000){fail('校准倍率超出范围');return}
 st.fromDims=false;st.scale=fmt(s,8);st.dirty=true;refresh();$('dialog').close();toast('当前页倍率 '+st.scale)
}
function batch(){
 const rows=[],keys=new Set(),centers=work.ids;
 if(centers.length*work.matches.length>3000000)return toast('请先框选一个视图，缩小匹配范围');
 for(let r of work.matches){
  if(!r.pair||r.target<=0)continue;
  let [p,q]=r.pair,j=+(Math.abs(q[1]-p[1])>Math.abs(q[0]-p[0]));
  if(Math.abs(q[1-j]-p[1-j])>.02*dist(p,q))continue;
  let nearest=x=>centers.filter(i=>Math.abs(D.circles[i][j]-x[j])*st.scale<.35).sort((a,b)=>dist(D.circles[a],x)-dist(D.circles[b],x))[0];
  let a=nearest(p),b=nearest(q);
  if(a==null||b==null||a===b)continue;
  if(D.circles[a][2]<D.circles[b][2]) [a,b]=[b,a];
  let sig=j+'-'+Math.min(a,b)+'-'+Math.max(a,b);
  if(keys.has(sig))continue;
  keys.add(sig);
  let spec=[j?'Y':'X',a,b,mid(p,q)[1-j]],init=Math.abs(D.circles[a][j]-D.circles[b][j])*st.scale;
  if(Math.abs(init-r.target)>Math.max(.5,r.target*.008))continue;
  rows.push({spec,j,target:r.target,label:r.label})
 }
 if(!rows.length)return modal('孔距复核',note('未找到匹配当前倍率的孔距。请先校准比例，并确认圆和尺寸线没有被筛除。也可以到约束求解页的手动编辑区手动选圆。','warning'));
 modal('孔距复核 · '+rows.length+' 组',note('按原始圆心投影、箭头与当前倍率匹配。请核对圆编号和标注值。默认只添加标注，不移动孔。校正仅移动选中的圆，不联动其他同心圆。')+'<label class="option"><input id="correct" type="checkbox">按所选标注值校正圆心，保留各组基准</label><label class="option" title="仅用于本次圆心调整，不增加额外驱动约束"><input id="align" type="checkbox" disabled>推断同行或同列（原偏差 ≤ 0.05 mm）</label><label class="option"><input type="checkbox" id="every" checked>全选</label><div class="row spread small"><span>方向 · 基准与目标</span><span>实测 → 标注（mm）</span></div>'+rows.map(({spec:d,target,label},i)=>'<label class="option"><input type="checkbox" name="batch" checked>'+d[0]+'　C'+(d[1]+1)+' / C'+(d[2]+1)+'<span class="sp"></span><span class="mono">'+fmt(dimension(d),3)+' → '+esc(label)+'</span></label>').join('')+'<button id="batchOk" class="btn blue fill">应用选中项</button>');
 $('correct').onchange=e=>$('align').disabled=!e.target.checked;
 $('every').onchange=e=>$$('[name=batch]').forEach(b=>b.checked=e.target.checked);
 $('batchOk').onclick=()=>{
  let chosen=rows.filter((r,i)=>$$('[name=batch]')[i].checked);
  if(!chosen.length)return $('batchOk').textContent='请先勾选孔距';
  if(chosen.length+st.dims.length>200)return fail('单页最多建立 200 条尺寸，先减少所选项。');
  const out={};
  if($('correct').checked)for(let ax of [0,1]){
   const graph=new Map();
   function edge(a,b,d){if(!graph.has(a))graph.set(a,[]);graph.get(a).push([b,d])}
   for(let {spec:[,a,b],j,target} of chosen)if(ax===j){
    let delta=Math.sign(D.circles[b][ax]-D.circles[a][ax])*target/st.scale;
    edge(a,b,delta);edge(b,a,-delta)
   }
   if($('align').checked)for(let {spec:[,a,b],j} of chosen){
    if(ax!==j&&Math.abs(D.circles[a][ax]-D.circles[b][ax])*st.scale<=.05){edge(a,b,0);edge(b,a,0)}
   }
   const solved=new Map();
   for(let root of [...graph.keys()].sort((a,b)=>graph.get(b).length-graph.get(a).length||point(b)[2]-point(a)[2])){
    if(solved.has(root))continue;
    solved.set(root,point(root)[ax]);let queue=[root];
    for(let i of queue)for(let [j,d] of graph.get(i)){
     let value=solved.get(i)+d;
     if(solved.has(j)){
      if(Math.abs(solved.get(j)-value)*st.scale>.00001)return fail('存在互相冲突的尺寸链，未写入。请减少所选项再试。');
     }else{solved.set(j,value);queue.push(j)}
    }
   }
   for(let [i,v] of solved){out[i]??=point(i).slice();out[i][ax]=v}
  }
  st.dirty=true;Object.assign(st.edits,out);
  for(let {spec} of chosen)addSpec(spec,true);
  $('dialog').close();go(6);toast('已处理 '+chosen.length+' 组孔距')
 }
}
function bind(){
 const r=work.matches[selM],[p,q]=r.pair;
 let j=Math.abs(q[1]-p[1])>Math.abs(q[0]-p[0])?1:0;
 if(Math.abs(q[1-j]-p[1-j])>.04*dist(p,q))return toast('斜向尺寸不能绑定为水平或垂直孔距');
 const nearest=x=>work.ids.filter(i=>Math.abs(point(i)[j]-x[j])*st.scale<.35).sort((a,b)=>dist(point(a),x)-dist(point(b),x))[0];
 let a=nearest(p),b=nearest(q);
 if(a==null||b==null||a===b)return toast('未找到两个对应圆心，请先校准或手动选择');
 if(point(a)[2]<point(b)[2])[a,b]=[b,a];let spec=[j?'Y':'X',a,b,mid(p,q)[1-j]];
 modal('确认孔距',lab('匹配结果','C'+(a+1)+' → C'+(b+1))+lab('当前距离',fmt(dimension(spec))+' mm')+lab('原图数字',r.label)+note('将按当前圆心创建尺寸。可在标注与导出页调整第二个圆的位置。')+'<br><button id="accept" class="btn blue fill">确认添加</button>');
 $('accept').onclick=()=>{$('dialog').close();addSpec(spec);go(6)}
}
function editHole(i,val){
 if(sel<0||!Number.isFinite(val)||(i===2&&val<=0)||Math.abs(val)>1e7){panel();return toast('请输入有效尺寸')}
 let p=point(sel).slice();p[i]=i===1?D.h-val/st.scale:val/st.scale;
 st.edits[sel]=p;st.dirty=true;refresh();setView(0)
}
function undoHole(){delete st.edits[sel];refresh()}
function beginDim(k){
 setView(0);mode(0);measureMode=k;pick1=-1;toast('请选择第一个圆，再选第二个圆')
}
function holePick(i,fromCanvas=false){
 if(measureMode){
  if(pick1===-1){pick1=i;sel=i;draw();toast('已选 C'+(i+1)+'，请选择第二个圆');return}
  let k=measureMode,a=pick1,p=point(a),q=point(i),off=k==='X'?Math.max(p[1],q[1])+sizeMM()*6/st.scale:Math.max(p[0],q[0])+sizeMM()*6/st.scale;
  if(a===i||dimension([k,a,i])<1e-6)return toast('请选择该方向上有间距的其他圆');
  measureMode='';pick1=-1;addSpec([k,a,i,off])
 }
 sel=i;setView(0);panel();
 if(!fromCanvas){let p=point(i);locate(p,Math.max(p[2]*4,D.w*.23))}
 $('list')?.querySelector('.hot')?.scrollIntoView({block:'nearest'})
}
function addSpec(d,silent=false){
 const [k,a,b]=d;
 if(st.dims.some(([f,u,v])=>k===f&&((a===u&&b===v)||(a===v&&b===u)))){if(!silent)toast('该标注已存在');return}
 if(st.dims.length>=200)return toast('最多添加 200 个标注');
 st.dims.push(d);st.dirty=true;work.dim.push(d);if(!silent){buildNative();associateDimensions()}
 if(!silent){panel();draw();toast('已添加尺寸，在标注与导出页可编辑')}
}
function addD(){addSpec(['D',sel,sel,0])}
function allDiam(){for(let i of work.ids)addSpec(['D',i,i,0],true);buildNative();associateDimensions();panel();draw();toast('已标注 '+work.dim.filter(v=>v[0]==='D').length+' 个圆径')}
function removeDim(i){st.dims.splice(st.dims.indexOf(work.dim[i]),1);refresh()}
function editDim(i,v){
 if(!(v>0&&v<=1e7)){panel();return toast('尺寸必须是正数')}
 let [k,a,b]=work.dim[i],j=k==='X'?0:1,p=point(a),q=point(b).slice();
 if(k==='D')q[2]=v/st.scale;else q[j]=p[j]+(q[j]>=p[j]?1:-1)*v/st.scale;
 st.edits[b]=q;sel=b;st.dirty=true;refresh()
}
function focusDim(i){
 let [k,a,b,o]=work.dim[i],p=point(a),q=point(b);sel=b;setView(0);locate(mid(p,q),Math.max(D.w*.2,dist(p,q)*1.5,p[2]*3))
}
function payload(dwg,drive,forSolver=false){
 let scale=st.scale;
 return {dwg,drive,height:D.h*scale,layers:D.layers,size:sizeMM(),shapes:(forSolver?work.shapes:work.exportShapes).map(([l,c,v])=>[l,c,v.map(([x,y,b])=>[x*scale,y*scale,b])]),circles:work.ids.map(i=>{let [x,y,r,l]=point(i);return [i,x*scale,y*scale,r*scale,l]}),texts:st.text?work.sourceText.map(([x,y,t,r,a])=>[x*scale,y*scale,t,r*scale,a]):[],dims:st.noNative&&!forSolver?[]:[...work.dim.map(([k,a,b,c])=>[k,a,b,c*scale]),...forSolver?[]:nativeSpecs()]}
}
function reviewGaps(){$('dialog').close();go(2)}
function paperPreview(){
 const n=work.native.length+work.dim.length;
 return '<div class="paperPreview"><strong>GEOMETRY · '+work.exportShapes.reduce((sum,[,closed,v])=>sum+v.length-(closed?0:1),0)+' 段 / '+work.ids.length+' 圆</strong><br>DIMENSIONS · '+(st.noNative?0:n)+' 项原生标注<br>倍率 '+fmt(st.scale,6)+' · '+(work.unread.length+work.matches.filter(m=>m.blocked).length)+' 组未采用的双箭头</div>'
}
function paperPanel(){
 const c=work.paperCounts,a=work.native.length,lines=c.dimension+c.arrow;
 if(!D.owners||!(lines||c.border||a||c.review||c.center))return '';
 return '<div class="paperPreview"><div class="row spread"><strong>几何与标注</strong>'+chip(a+' 项原生尺寸','b')+'</div>'+
 '<div class="semLegend"><i></i>零件几何　<i></i>标准标注</div>'+
 '<label class="option"><input type="checkbox" '+(!st.noNative?'checked':'')+' onchange="st.noNative=!this.checked;setView(0);panel();fit()">显示并导出标准标注</label>'+
 '<label class="option"><input type="checkbox" '+(st.overlay?'checked':'')+' onchange="st.overlay=this.checked;setView(0);panel();fit()">叠加已排除的原图</label>'+
 (st.overlay?'<div class="semLegend aux"><i></i>原标注　<i></i>辅助线　<i></i>待复核　<i></i>图框</div>':'')+
 (D.owners.diameters.some(d=>work.ids.includes(d.i))?'<label class="option"><input type="checkbox" '+(!st.measuredOnly?'checked':'')+' onchange="update(&quot;measuredOnly&quot;,!this.checked)">按引线校正同径孔</label><div class="small">'+D.owners.diameters.filter(d=>work.ids.includes(d.i)).map(d=>esc(d.label)+(d.tol?' ('+d.tol.join(' / ')+')':'')).join(' · ')+'，请复核同径孔分组。</div>':'')+
 (D.owners.nested?.length?'<div class="small">整页跨层识别到 '+D.owners.nested.join('、')+'。请核对内轮廓。</div>':'')+
 '<div class="small">已移除标注 '+num(lines)+' 段，辅助线 '+num(c.center)+' 段，图框 '+num(c.border)+' 段。'+(c.review?'另有 '+num(c.review)+' 段待复核，默认隐藏。':'')+'</div>'+
 (work.unread.length||work.matches.some(m=>m.blocked)?'<div class="small" style="color:#a24913">部分尺寸未读出或比例不符，已暂缓写入。</div>':'')+
 '<div class="row spread"><button class="link" onclick="go(3)">检查尺寸来源</button>'+(c.review?'<button class="link" onclick="reviewArea()">复核区域</button>':'')+'</div></div>'
}
function reviewArea(){
 let items=D.lines.map((e,i)=>[i,e]).filter(([i,e])=>D.paper.get(e)==='review'&&inBox(...e)&&inBox(e[2],e[3])&&st.enabled[e[5]]);
 if(!st.region&&items.length>150)return toast('请先框选需要复核的区域，避免一次恢复整页杂线。');
 if(items.length>400)return toast('待复核图元过多，请缩小选区。');
 if(!items.length)return toast('此区域没有待复核线段');
 modal('复核区域 · '+items.length+' 段',note('只恢复你确认属于零件的线段。紫色原标注不会恢复。清除框选后仍保留复核结果。')+
 '<label class="option"><input type="checkbox" onchange="document.querySelectorAll(&quot;[data-recover]&quot;).forEach(e=>e.checked=this.checked)">选择当前列表全部线段</label><div style="max-height:38vh;overflow:auto">'+items.map(([i,e])=>'<label class="option"><input type="checkbox" data-recover="'+i+'" '+(st.recover?.[i]?'checked':'')+'>#'+i+'　'+e.slice(0,4).map(x=>fmt(x,2)).join(' · ')+'</label>').join('')+'</div><button class="btn blue fill" id="restoreEdges">按所选恢复至零件层</button>');
 $('restoreEdges').onclick=()=>{st.recover??={};for(let el of $$('[data-recover]')){if(el.checked)st.recover[el.dataset.recover]=true;else delete st.recover[el.dataset.recover]}$('dialog').close();st.dirty=true;st.overlay=false;refresh()}
}
function downloads(){
 if(!D)return upload();
 const empty=!(work.shapes.length||work.ids.length||(st.text&&work.sourceText.length));
 let solved=activeSketch();
 const format='<span data-cad-label>'+preferences.cadVersion+'</span>';
 let files=[['dxf','DXF · '+format,solved?'导出当前求解结果':'导出当前选区几何及已重建尺寸',!solved&&empty],
 ['dwg','DWG · '+format,'ACadSharp 写入并回读，校验通过后下载',!D.dwg||(!solved&&empty)]];
 if(solved)files.push(['json','参数工程 · JSON','保存求解模型与尺寸，可在独立版重新打开',false]);
 if(work.matches.length)files.push(['csv','尺寸候选 CSV','分层视图的数值、测量和来源',false]);
 const msg=solved&&st.solution.report?'<b>全图求解结果</b><br>'+solutionSummary()+' · '+st.solution.report.filter(r=>r.status==='reference').length+' 项仅参考。导出当前保留的视图。':solved?'<b>'+esc(st.solution.model.name)+'</b><br>'+solutionSummary()+(' · '+st.solution.dims.length+' 项可选标注')+'<br>只导出已求解的轮廓和孔。原图其他视图、手动标注和 PDF 背景不随工程导出。':paperPreview()+omissionText()+'当前导出未求解的分层视图。要用公称值驱动图形，请先按关联求解全图。'+(st.solution?'当前未启用求解结果。':'');
 modal('导出 · '+(solved?'参数化草图':'分层视图'),note(msg)+versionPanel()+(solved&&st.skError?note('最近一次修改未通过，将导出上次有效几何。','warning'):'')+(solved&&!D.project?'<button class="link" onclick="$(&quot;dialog&quot;).close();toggleSolve(false);go(1);downloads()">改为导出分层视图（含其他视图）</button>':'')+outputOptions()+files.map(([k,t,desc,off])=>'<button class="dl" '+(off?'disabled':'')+' data-out="'+k+'">'+ic(k==='csv'||k==='json'?'file-text':'box')+'<span>'+t+'<small>'+desc+'</small></span>'+ic('download')+'</button>').join('')+note('DXF 和 DWG 保存几何与普通标注。参数联动保存在 JSON 工程中。'+(D.dwg?'':'本机未检测到 DWG 组件，可运行 Install-DWG.cmd 启用。'),'warning'));
 $$('[data-out]').forEach(b=>b.onclick=()=>output(b.dataset.out))
}
async function output(k){
 $('dialog').close();lock(k==='csv'?'整理候选…':k==='dwg'?'正在写入并回读 DWG…':'正在生成文件…');
 try{
  let blob;
  if(k==='csv'){
   let rows=['标注,配对,当前测量mm,倍率,页码,公称值mm,对称公差mm,来源,方向,箭头1Xmm,箭头1Ymm,箭头2Xmm,箭头2Ymm,标注组,箭头边ID,尺寸线及引线ID,界线ID,数字笔画ID,分层标注状态',...work.matches.map(v=>{
    const pair=v.pair||v.pending,axis=pair?(Math.abs(pair[0][1]-pair[1][1])<.02*dist(...pair)?'X':Math.abs(pair[0][0]-pair[1][0])<.02*dist(...pair)?'Y':'斜向'):'';
    const safe=text=>'"'+(/^\s*[=+@-]/.test(text)?"'":"")+String(text).replaceAll('"','""')+'"';
    return [safe(v.label),v.pair?(v.external?'外置双箭头':'双箭头'):pair?'待录入':'待核对',pair?fmt(dist(...pair)*st.scale,6):'',st.scale,D.page+1,v.pair?v.target:'',v.label.split('±')[1]?.replace(',','.')||'',safe(v.source),axis,...(pair?pair.flatMap(([x,y])=>[fmt(x*st.scale,6),fmt((D.h-y)*st.scale,6)]):['','','','']),v.owner?.id||'',...['arrows','axis','witness','glyphs'].map(k=>[...(v.owner?.[k]||[])].join(' ')),v.spec?st.noNative||st.omitDim?.[v.owner.id]?'隐藏':'DIMENSION':'待核对'].join(',')
   })];
   blob=new Blob(['\ufeff'+rows.join('\r\n')],{type:'text/csv;charset=utf-8'})
  }else{
   if(k==='json')blob=new Blob([JSON.stringify(projectData(),null,2)],{type:'application/json'});
   else{
    let x=activeSketch()?{sketch:projectData(),annotate:!st.noDims,geometryOnly:false,size:st.skSize||null}:payload(false,false);
    blob=await (await cadExport(x,!!st.poly,k)).blob()
   }
  }
  let a=document.createElement('a');a.download=docFile.name.replace(/\.(pdf|png|jpe?g|json)$/i,'')+'-P'+(D.page+1)+(activeSketch()?'-solved':'-selection')+'.'+(k==='json'?'cadflow.json':k);a.href=URL.createObjectURL(blob);document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),8000);if(!window.cadflowDesktop)toast('文件已生成，请查看浏览器下载')
 }catch(e){fail(e.message)}finally{lock('')}
}
function picked(p,hit){
 if(isSimple())return;
 if(activeTool===2||activeTool===3){
  if(!points.length){points.push(p);draw();return}
  let a=points[0],op=activeTool;mode(0);
  if(dist(p,a)<.0001)return;
  if(op===2){let r=[Math.max(0,Math.min(a[0],p[0])),Math.max(0,Math.min(a[1],p[1])),Math.min(D.w,Math.max(a[0],p[0])),Math.min(D.h,Math.max(a[1],p[1]))];if(r[2]-r[0]<.01||r[3]-r[1]<.01)return toast('请在页面内选择区域');update('region',r);setView(0)}
  else {
   let z=dist(a,p);modal('两点校准',lab('纸面距离',fmt(z,5)+' mm')+lab('当前测量',fmt(z*st.scale,5)+' mm')+'<label class="lab">实际长度 mm<input id="real" type="number" class="edit" min=".00001" value="'+fmt(z*st.scale,5)+'"></label><br><button class="btn blue fill" id="ok">校准当前页</button>');
   $('ok').onclick=()=>confirmScale($('real').valueAsNumber/z)
  }
 }else if(hit){
  if(hit.hole!=null)holePick(+hit.hole,true);
  if(hit.ai!=null)focusReview(+hit.ai);
  if(hit.match!=null)matchPick(+hit.match);
  if(hit.gap!=null)gap(+hit.gap)
 }
}
function cursor(e){let r=cnv.getBoundingClientRect();return world(e.clientX-r.left,e.clientY-r.top)}
surf.onpointerdown=e=>{
 if(picking)return areaDown(e);
 if(!D||e.button>1)return;surf.setPointerCapture(e.pointerId);
 drag={x:e.clientX,y:e.clientY,cx:cam.x,cy:cam.y,p:cursor(e),hit:e.target.dataset,pan:space||e.button===1||activeTool===1}
};
surf.onpointermove=e=>{
 if(picking)return areaMove(e);
 if(!D||!cam.s)return;let p=cursor(e);
 if(step>=5&&view!==1&&activeSketch()&&!st.solution.output){
  const pts=st.solution.loops.flat();
  $('pos').textContent='X '+fmt(p[0]*st.skScale-Math.min(...pts.map(q=>q[0])),2)+'　 Y '+fmt(Math.max(...pts.map(q=>q[1]))-p[1]*st.skScale,2);
 }else{
  const unit=step>=5&&activeSketch()?st.skScale:st.scale;
  $('pos').textContent='X '+fmt(p[0]*unit,2)+'　 Y '+fmt((D.h-p[1])*unit,2)
 }
 if(drag){
  let dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(Math.hypot(dx,dy)>4)drag.moved=true;
  if(drag.pan||activeTool===0){cam.x=drag.cx-dx/cam.s/cam.z;cam.y=drag.cy-dy/cam.s/cam.z;transform();return}
 }
 let a=points[0]||drag?.p;
 if(a&&activeTool>=2)$('guide').setAttribute('d','M'+a+(activeTool===2?'H'+p[0]+'V'+p[1]+'H'+a[0]+'Z':'L'+p))
};
surf.onpointerup=e=>{if(picking)return areaMove(e,true);let z=drag;drag=null;if(!z||z.pan)return;if(z.moved&&activeTool<2)return;if(z.moved&&!points.length)points.push(z.p);picked(cursor(e),z.hit)};
surf.onpointercancel=()=>{if(picking)cancelAreaStroke();else drag=null};
surf.addEventListener('wheel',e=>{if(!D)return;e.preventDefault();if(picking&&drag)return;let r=cnv.getBoundingClientRect();zoom(Math.exp(-Math.max(-145,Math.min(145,e.deltaY))*.002),e.clientX-r.left,e.clientY-r.top)},{passive:false});
surf.ondblclick=()=>{if(!picking&&!activeTool)fit()};
$('compare').onpointerdown=e=>e.currentTarget.setPointerCapture(e.pointerId);
$('compare').onpointermove=e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))return;slider=Math.max(.025,Math.min(.975,(e.clientX-cnv.getBoundingClientRect().left)/W));transform()};
window.onkeydown=e=>{
 if(railOverlay)return;
 if(picking&&!busy&&!$('dialog').open&&!['INPUT','SELECT'].includes(e.target.tagName))return areaKey(e);
 if(e.key==='Enter'&&e.target.matches('.skRow input')){e.preventDefault();e.target.blur();return}
 if(!D||busy||$('dialog').open||['INPUT','SELECT'].includes(e.target.tagName)||e.ctrlKey||e.metaKey)return;
 if(e.key==='Escape'){mode(0);if($('app').classList.contains('wide'))wide()}
 if(e.key==='0')fit();if(e.key.toLowerCase()==='f')wide();
 if(isSimple())return;
 if(e.key==='ArrowLeft'&&step>0)go(step-1);if(e.key==='ArrowRight'&&step<6)go(step+1);
 if(e.code==='Space'&&e.target===document.body){space=true;e.preventDefault()}
};
window.onkeyup=e=>{if(e.code==='Space')space=false};
$('dialog').onclick=e=>{if(e.target===$('dialog'))$('dialog').close()};
function help(){
 if(isSimple())return quickHelp();
 modal('CADFlow · 独立参数化工作台','<h3>1　准备主视图</h3><p>上传矢量 PDF。在图元分类中检查保留的轮廓。用两点校准倍率，或在约束求解时使用一致的尺寸候选。遇到不同视图的比例不一致，请仅框选主视图和标注。按 0 复位，F 放大画布。</p><h3>2　检查依据</h3><p>在图元分类页可独立开关标准标注，或叠加已排除的原始笔画。点击尺寸匹配中的读数可检查箭头、界线、数字来源及单项开关。无需先求解即可导出分层视图。原始标注不会因关闭新尺寸而重新出现。自动模式使用已选择的 AI 账户，可在转换设置中关闭。手动模式下点击审查才发送原图及候选。扫描件不支持矢量重建。</p><h3>3　求解</h3><p>在尺寸匹配中核对图元编号，可手动改选或仅作参考。AI 审查可逐项或批量核对尺寸与图元，自动模式会采纳通过校验的修改。使用「按关联求解全图」更新几何并查看复测报告。请检查仅参考的尺寸。另一种方式是识别主视图模板。支持居中孔槽圆角板、矩形孔阵列和部分带相切圆角的复合曲线。检查推定值和视图取舍。修改参数后按回车或移开焦点重新求解，失败时保留上次有效值。可切回原图编辑圆。</p><h3>4　保存</h3><p>DXF 和 DWG 为普通图元与尺寸，参数工程可重新打开。图元近似、孔的用途和公差须人工核对。原图数据随页面刷新清除。</p>')
}
$('app').classList.add('start');
$('welcome').innerHTML='<svg id="blueprint" viewBox="0 0 1400 760" preserveAspectRatio="xMidYMid slice"><defs><pattern id="stripe" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(40)"><path stroke="currentColor" stroke-width="1" d="M0 0V12"/></pattern><g id="mech" fill="none" stroke="currentColor"><g stroke-dasharray="16 5 3 5"><circle r="215"/><path d="M-337 0H337M0 -337V337"/></g><path d="M-115 -266A290 290 0 0 1 245 -155L198 -125A235 235 0 0 0 -94 -215Z" fill="url(#stripe)"/><circle r="128"/><circle r="108"/><circle r="72"/><path d="M-132 -252A284 284 0 0 0 -264 106L-149 66Q-119 56 -101 78M29 125L55 271A280 280 0 0 0 272 -72L126 -34M-284 0V-345M284 0V-345M-284 -330H284"/><g fill="currentColor"><path d="M-284 -330l14 3v-6ZM284 -330l-14 3v-6Z"/></g><g id="bolt"><circle cx="215" r="16"/><circle cx="215" r="10"/><path d="M215 -25V25"/></g><use href="#bolt" transform="rotate(45)"/><use href="#bolt" transform="rotate(90)"/><use href="#bolt" transform="rotate(180)"/><use href="#bolt" transform="rotate(225)"/></g></defs><use href="#mech" transform="translate(45 536) rotate(18)"/><use href="#mech" transform="translate(1370 188) rotate(-138)"/></svg><div class="wcard"></div>';
initExportActions();initProjects();initQuick();initAccount();
new ResizeObserver(()=>{W=cnv.clientWidth;H=cnv.clientHeight;fit()}).observe(cnv);
W=cnv.clientWidth;H=cnv.clientHeight;
