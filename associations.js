'use strict';
// Coordinates in the UI are paper mm. Exchange only model mm with the solver.
function assocFeatures(){
 const features=[];
 for(const i of work.ids){
  const p=point(i);
  features.push({id:'C'+(i+1),name:'圆心 C'+(i+1),p:p.slice(0,2),r:p[2]/2,i})
 }
 for(const [l,[,closed,v]] of work.exportShapes.entries()){
  if(v.length>3500)continue;
  const caps=[];
  for(let k=0;k<v.length;k++){
   const p=v[k],q=v[(k+1)%v.length],tag=(l+1)+'_'+(k+1);
   features.push({id:'V'+tag,name:'端点 V'+tag,p:p.slice(0,2),l,k,closed});
   if((!closed&&k===v.length-1)||!p[2])continue;
   const t=p[2],f=(1-t*t)/(4*t),o=[(p[0]+q[0])/2-(q[1]-p[1])*f,(p[1]+q[1])/2+(q[0]-p[0])*f];
   const arc={id:'A'+tag,name:'弧心 A'+tag,p:o,l,k,closed,r:dist(o,p),arc:[p,q,t]};
   features.push(arc);if(Math.abs(Math.abs(t)-1)<.005)caps.push(arc);
   for(let j=0;j<2;j++)for(let sign of [-1,1]){
    const a=Math.atan2(p[1]-o[1],p[0]-o[0]),b=j?sign*Math.PI/2:sign===1?0:Math.PI;
    const w=((b-a)*Math.sign(t)+Math.PI*2)%(2*Math.PI);
    if(w<.015||w>Math.abs(4*Math.atan(t))-.015)continue;
    const z=o.slice();z[j]+=sign*arc.r;
    const id=(j?(sign>0?'B':'T'):(sign>0?'R':'L'))+tag;
    features.push({id,name:'弧极点 '+id,p:z,l,k,closed,j,arc:arc.arc})
   }
  }
  if(closed&&v.length===4&&caps.length===2&&v.filter(p=>p[2]).length===2){
   const id='M'+(l+1);features.push({id,name:'长圆孔中心 '+id,l,closed,p:mid(caps[0].p,caps[1].p),slot:true})
  }
 }
 return features
}
function associateDimensions(){
 work.bindings=[];if(!D.owners||!work.native.length)return;
 const features=assocFeatures(),s=st.scale,h=D.owners.h,eps=Math.max(.035,Math.min(.35,.055*h*s))/s;
 const frequency=new Map();
 const nearKey=(v,j)=>j+'/'+Math.round(v/eps);
 for(const {m,spec} of work.native){
  if(!/^AUTO_[XY]$/.test(spec[0]))continue;
  let j=+(spec[0]==='AUTO_Y');
  for(const p of m.owner.refs){let k=nearKey(p[j],j);frequency.set(k,1+(frequency.get(k)||0))}
 }
 const round=features.filter(f=>f.r);
 const axes=[0,1].map(j=>features.slice().sort((a,b)=>a.p[j]-b.p[j]));
 function choices(p,j,kind){
  const axis=axes[j],near=kind==='A',tol=near?h*4:eps*1.8;
  let lo=0,hi=axis.length;
  while(lo<hi){let m=(lo+hi)>>1;if(axis[m].p[j]<p[j]-tol)lo=m+1;else hi=m}
  let arr=[];
  if(!near)for(let l=0;l<work.exportShapes.length;l++){
   const [,closed,v]=work.exportShapes[l];if(!closed)continue;
   for(let n=0;n<v.length;n++){
    const a=v[n],b=v[(n+1)%v.length],k=1-j;
    if(a[2]||Math.abs(a[j]-b[j])*s>.003||Math.abs(a[j]-p[j])>eps||p[k]<=Math.min(a[k],b[k])||p[k]>=Math.max(a[k],b[k]))continue;
    const t=(p[k]-a[k])/(b[k]-a[k]),z=a.slice(0,2);z[k]=p[k];
    const id='E'+(l+1)+'_'+(n+1);arr.push({f:{id,name:'边 '+id,l,k:n,p:z,t},score:.15+Math.abs(a[j]-p[j])/eps*.35,ok:true})
   }
  }
  for(let i=lo;i<Math.min(axis.length,lo+600)&&axis[i].p[j]<=p[j]+tol;i++){
   let f=axis[i],d=dist(f.p,p),gap=Math.abs(f.p[j]-p[j]),isC=f.i!=null;
   if(f.j!=null&&f.j!==j)continue;
   const datum=!near&&isC&&f.r>h*1.5&&frequency.get(nearKey(p[j],j))>=2&&gap<=eps;
   if(!datum&&d>h*(near?3:f.slot?6:5)+eps)continue;
   let score=gap/eps*.35+Math.min(d/h,6)*.23+(isC?0:f.r?.57:f.j!=null?.1:.25)+(f.closed===false?.3:0);
   if(datum)score=Math.min(score,.28+gap/eps*.08);
   arr.push({f,score,datum,d,ok:datum||gap<=eps&&d<=h*(f.slot?6:isC?4.8:3.2)})
  }
  return arr.sort((a,b)=>a.score-b.score).slice(0,6)
 }
 for(let {m,spec} of work.native){
  const kind=spec[0].slice(5),o=m.owner,key=String(o.id),j=+(kind==='Y'),target=m.target;
  const opts=[];
  function put(fs,score,ok,value){
   const ids=fs.map(f=>f.id),id=ids.join('~');
   if(!Number.isFinite(value)||!value||opts.some(z=>z.id===id))return;
   const error=Math.abs(value-target);
   opts.push({id,fs,score:score+Math.min(3,error/(eps*s))*.24,ok:ok&&error<=Math.max(.09,eps*s*1.65,target*.0025),value})
  }
  if(kind==='D'||kind==='R'){
   const original=kind==='D'?'C'+(spec[1]+1):'A'+(spec[1]+1)+'_'+(spec[2]+1),p=o.pair[0];
   for(const f of round){
    if((kind==='D')!==(f.i!=null))continue;
    const r=f.r*(kind==='D'?2:1)*s,delta=Math.abs(r-target);
    const d=kind==='D'&&!m.rim?dist(f.p,p):Math.abs(dist(f.p,p)-f.r);
    if(f.id!==original&&(d>h*.8||delta>Math.max(.2,.02*target)))continue;
    put([f],f.id===original?0:1+d/h,true,r)
   }
  }else{
   const [a,b]=o.refs.map(p=>choices(p,j,kind));
   for(const x of a)for(const y of b){
    const p=x.f.p,q=y.f.p;
    if(kind!=='A'&&(p[j]-q[j])*(o.refs[0][j]-o.refs[1][j])<=0)continue;
    const v=(kind==='A'?dist(p,q):Math.abs(p[j]-q[j]))*s;
    if(Math.abs(v-target)>Math.max(.5,eps*s*3,.01*target))continue;
    put([x.f,y.f],x.score+y.score,x.ok&&y.ok,v)
   }
  }
  opts.sort((a,b)=>a.score-b.score);opts.splice(5);
  const proposed=opts[0],auto=proposed?.ok?proposed:null;
  const stamp=JSON.stringify([m.label,st.scale,...opts.map(z=>[z.id,...z.fs.map(f=>f.p.map(n=>fmt(n,5)))])]);
  const saved=st.associations?.[key],stale=saved&&saved.stamp!==stamp;
  const pick=saved?(!stale&&opts.find(z=>z.id===saved.id)||null):auto;
  const rec={key,kind,target,opts,stamp,pick,auto,stale,source:stale?'需重审':saved?.source||'几何匹配',label:m.label,m};
  m.binding=rec;work.bindings.push(rec);
  if(!pick){
   o.features=[];
   if(kind==='X'||kind==='Y'||kind==='A'){
    spec[1]=o.refs[0].slice();spec[2]=o.refs[1].slice();o.features=[]
   }
   continue
  }
  const refs=pick.fs;
  if(kind==='D'){spec[1]=refs[0].i;if(saved&&pick.id!==auto?.id&&spec.length===5)spec.splice(3,1)}
  else if(kind==='R'){spec[1]=refs[0].l;spec[2]=refs[0].k;m.arc=refs[0].arc}
  else{spec[1]=refs[0].p;spec[2]=refs[1].p}
  o.features=refs.map(f=>f.i!=null?{circle:f.i,id:f.id}:{id:f.id,point:f.p})
 }
}
function bindingReviewState(key){
 if(!st.ai||staleAI())return '';
 const r=st.ai.rows.find(v=>v.bind&&v.key===key);
 if(!r||r.obsolete)return '';
 return r.state==='pending'?'待核实':r.state==='yes'?'已采纳':r.state==='no'?'已拒绝':'一致'
}
function pendingNotice(rows){
 const pending=rows.filter(z=>z.review==='待核实');
 if(!pending.length)return '';
 return '<div class="refWarn">AI 待核实　'+pending.map(z=>esc(z.label)).join('、')+'<br>尚未处理的建议不会改变当前图元引用。'+
 (!D.project?'<br><button class="link" onclick="go(4)">查看 AI 审查</button>':'')+'</div>'
}
function graphInput(){
 const data=payload(false,false);
 const rows=work.bindings.map(r=>({
  feet:r.pick?.fs.map(f=>f.t??null)||[],key:r.key,kind:r.kind,target:r.target,label:r.label,refs:r.pick?.fs.map(f=>f.id)||[],source:r.source,review:bindingReviewState(r.key),
  spec:nativeSpecsForRow(r),before:r.pick?.value??null,
  witnesses:r.m.owner.refs.map(p=>p.map(x=>x*st.scale))
 }));
 const patterns=Object.values(st.arrayDecisions||{}).filter(p=>p.ids.every(i=>work.ids.includes(i)));
 return {kind:'graph',...(patterns.length?{patterns}:{}),data:{...data,dims:data.dims.filter(z=>!z[0].startsWith('AUTO_'))},rows}
}
function nativeSpecsForRow(r){
 const [k,a,b,c,t]=r.m.spec,s=st.scale,mm=p=>p.map(x=>x*s);
 return k==='AUTO_D'?[k,a,mm(b),c,...(t==null?[]:[t])]:k==='AUTO_R'?[k,a,b,mm(c),t]:[k,mm(a),mm(b),k==='AUTO_A'?mm(c):c*s,t]
}
function changeBinding(key,id,source='人工确认'){
 const r=work.bindings.find(v=>v.key===key);
 if(!r||id&&!r.opts.some(z=>z.id===id))return;
 st.associations??={};
 if(id==='')delete st.associations[key];
 else st.associations[key]={stamp:r.stamp,id,source};
 st.dirty=true;rebuild()
}
function bindingControls(m){
 const r=m.binding;if(!r)return '';
 const current=st.associations?.[r.key];
 return '<div class="bindCard"><b>图元关联 · '+r.kind+'</b><div class="small">'+esc(r.source)+'　'+(r.pick?esc(r.pick.fs.map(f=>f.name).join(' → ')):'未绑定，仅作参考')+'</div>'+
 (r.pick?'<div>实测 '+fmt(r.pick.value,5)+'　差 '+fmt(r.pick.value-r.target,5)+' mm</div>':'')+
 '<select aria-label="尺寸对应图元" onchange="chooseFeature(this.value)"><option value="">自动匹配</option>'+
 r.opts.map(z=>'<option value="'+z.id+'" '+(!r.stale&&current?.id===z.id?'selected':'')+'>'+z.id.replace('~',' → ')+'　'+fmt(z.value,4)+'</option>').join('')+
 '<option value="ref" '+(current&&!r.pick?'selected':'')+'>仅参考，取消驱动</option></select>'+
 '<button class="link" onclick="reviewOneBinding()">AI 复核这组关联</button></div>'
}
function chooseFeature(v){
 const r=work.matches[selM].binding;
 changeBinding(r.key,v==='ref'?null:v);selM=work.matches.findIndex(m=>m.binding?.key===r.key);panel();draw()
}
function bindingOverlay(r,m,pick=r?.pick){
 if(!pick)return '';
 let g='';
 pick.fs.forEach((f,i)=>{
  const col=i?'#ffd067':'#4cfccc',p=f.p;
  if(f.t!=null){let v=work.exportShapes[f.l][2];g+=line(v[f.k],v[(f.k+1)%v.length],col,2.5)}
  if(f.i!=null)g+=circle(p,f.r,col,2.2);
  if(f.arc)g+=path('M'+f.arc[0].slice(0,2)+seg(...f.arc),col,2.5);
  const q=r.m.owner.pair[i];
  if(q)g+=line(p,q,col,1.2,'stroke-dasharray="4 3"');
  g+=circle(p,5/m,col,1.4,col)+textSVG(p[0],p[1]-10/m,f.id,col,13/m)
 });
 return g
}

// A crop for a binding includes both dimension and measured objects, with
// candidate point labels. It never samples outside the user's selected region.
function associationRows(){
 return work.bindings.map((b,n)=>{
  let points={},pair=b.m.owner.pair.map(p=>p.slice()),geometry={};
  const witnesses=b.m.owner.refs.map(p=>p.slice(0,2));
  for(let opt of b.opts)for(let f of opt.fs){
   points[f.id]=f.p;
   const v=work.exportShapes[f.l]?.[2],mm=x=>fmt(x*st.scale,5);
   if(f.i!=null){
    const raw=D.circles[f.i];
    geometry[f.id]={rawDiameterMM:mm(raw[2]),diameterMM:mm(2*f.r),radiusPaper:f.r};
    if(b.kind==='D')geometry[f.id].concentricRawDiametersMM=work.ids.filter(i=>dist(D.circles[i],raw)*st.scale<.015).slice(0,12).map(i=>mm(D.circles[i][2]))
   }else if(f.arc){
    geometry[f.id]={arcEnds:f.arc.slice(0,2).map(q=>q.slice(0,2)),bulge:f.arc[2]}
   }else if(f.id.startsWith('V')){
    const prev=v[(f.k+v.length-1)%v.length],next=v[(f.k+1)%v.length];
    geometry[f.id]={adjacentEnds:[...(f.closed||f.k?[prev.slice(0,2)]:[]),...(f.closed||f.k+1<v.length?[next.slice(0,2)]:[])]}
   }
  }
  const uid='P'+(D.page+1)+'/dimension/'+b.m.owner.id;
  const origins={};
  for(const opt of b.opts)for(const f of opt.fs){
   const ids=work.members[f.l];
   if(f.i!=null)origins[f.id]='P'+(D.page+1)+'/circle/'+f.i;
   else if(ids)origins[f.id]='P'+(D.page+1)+'/profile/'+ids.reduce((a,i)=>Math.min(a,i),Infinity)
  }
  return {id:'B'+(n+1),uid,origins,key:b.key,bind:true,old:b.label,pair,kind:b.kind,pos:b.m.pos,points,geometry,witnesses,
   selected:b.pick?.id||'',candidates:b.opts.map(o=>({id:o.id,mm:fmt(o.value,5)})),stamp:b.stamp}
 })
}
function bindEvidence(ctx,src,r,tw,th){
 const pts=[...r.pair,r.pos,...r.witnesses,...Object.values(r.points)],xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
 const x=(Math.min(...xs)+Math.max(...xs))/2,y=(Math.min(...ys)+Math.max(...ys))/2;
 const z=Math.min((tw-92)/(Math.max(...xs)-Math.min(...xs)+D.owners.h*2),(th-107)/(Math.max(...ys)-Math.min(...ys)+D.owners.h*2));
 const coord=([a,b])=>[(a-x)*z,(b-y)*z];
 ctx.drawImage(src.c,(src.x-x)*z,(src.y-y)*z,src.w*z,src.h*z);
 ctx.strokeStyle='#086df5';ctx.lineWidth=2;
 for(let p of r.pair){ctx.beginPath();ctx.arc(...coord(p),6,0,Math.PI*2);ctx.stroke()}
 // Keep the original strokes visible under the candidate outline.
 ctx.lineWidth=2;ctx.strokeStyle='rgba(0,145,95,.78)';
 for(const [id,g] of Object.entries(r.geometry)){
  if(g.radiusPaper&&r.kind==='D'){
   ctx.beginPath();ctx.arc(...coord(r.points[id]),g.radiusPaper*z,0,Math.PI*2);ctx.stroke()
  }
  if(g.arcEnds){
   const [a,b]=g.arcEnds.map(coord);ctx.stroke(new Path2D('M'+a+seg(a,b,g.bulge)))
  }
 }
 let labels=[];ctx.font='bold 14px Arial';
 for(let [id,p] of Object.entries(r.points)){
  numberedPin(ctx,coord(p),id,labels,tw,th,'#b33a10')
 }
}
function bindingFocus(r){
 const pts=[...r.pair,r.pos,...r.witnesses,...Object.values(r.points)],xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
 locate([(Math.max(...xs)+Math.min(...xs))/2,(Math.max(...ys)+Math.min(...ys))/2],Math.max(D.owners.h*10,(Math.max(...xs)-Math.min(...xs))*1.3,(Math.max(...ys)-Math.min(...ys))*1.3))
}
function reviewOneBinding(){
 const b=work.matches[selM]?.binding;if(!b)return;
 st.aiScope='bindings';go(4);runReview(-1,b.key)
}
function bindingReviewInfo(r){
 const b=work.bindings.find(t=>t.key===r.key);
 return '<div class="small">审查前引用　'+esc(r.selected||'未绑定')+'<br>当前引用　'+esc(b?.pick?.id||'未绑定')+'<br>候选　'+esc(r.candidates.map(z=>z.id+' ('+z.mm+')').join('、')||'无')+'</div>'+
 '<button class="link" onclick="openBindingDetail()">核对图元并手动改选</button>'
}
function openBindingDetail(){
 const r=st.ai.rows[st.ai.selected],idx=work.matches.findIndex(m=>m.binding?.key===r.key);
 if(idx>=0){go(3);matchPick(idx)}
}
function bindingDecision(r,action){
 const b=work.bindings.find(e=>e.key===r.key);
 if(!b||b.stamp!==r.stamp)return toast('候选已改变，请重新审查');
 if(action==='yes'&&r.state==='pending'&&['bind','detach'].includes(r.action)){
  if(r.action==='bind'&&!b.opts.some(t=>t.id===r.value))return toast('编号已失效，请重新审查');
  r.before=st.associations?.[r.key]||null;
  changeBinding(r.key,r.action==='bind'?r.value:null,'AI 复核后采纳');r.state='yes'
 }else if(action==='no')r.state='no';
 else if(action==='undo'){
  if(r.state==='yes'){
   if(r.before)st.associations[r.key]=r.before;else delete st.associations[r.key];
   rebuild()
  }
  r.state='pending'
 }
 r.autoNote='';st.dirty=true;st.ai.stamp=reviewStamp();
 if(st.ai.filter==='pending'&&r.state!=='pending'){
  const next=st.ai.rows.findIndex(t=>!t.obsolete&&t.state==='pending');
  if(next>=0)return focusReview(next);
  st.ai.filter='all'
 }
 panel();draw()
}

// The graph is a separate, reversible solution of the whole selected drawing.
async function startGraph(){
 if(busy||D.project)return;
 if(!work.bindings.some(r=>r.pick))return toast('没有可用的图元关联，请先核对比例、尺寸和图元。');
 const graph=graphInput(),stamp=sketchStamp();
 lock('正在建立尺寸约束并逐项复测…');
 try{
  const solution=await askSolver({graph});
  if(stamp!==sketchStamp())throw Error('选区已改变，请重新求解。');
  Object.assign(st,{solution,stamp,skScale:st.scale,suspend:false,dirty:true,past:[],skError:'',skSize:null,noDims:!!st.noNative});
  go(5)
 }catch(e){fail(e.message)}finally{lock('')}
}
function graphIntro(){
 const n=work.bindings.length,q=work.bindings.filter(r=>r.pick).length;
 if(!n)return '';
 return '<div class="solveIntro graphIntro"><b>全图尺寸关联</b><p>已关联 '+q+' / '+n+' 项标准标注。保留当前视图，按公称值调整可驱动的孔位与轮廓。未绑定的尺寸仅供复核。</p>'+pendingNotice(work.bindings.map(b=>({label:b.label,review:bindingReviewState(b.key)})))+
 '<button class="btn fill blue" onclick="startGraph()" '+(!q?'disabled':'')+'>按关联求解全图</button>'+
 '<div class="row spread"><button class="link" onclick="go(3)">核对引用</button><button class="link" onclick="st.aiScope=&quot;bindings&quot;;go(4)">AI 审查关联</button></div></div>'
}
function graphReport(r){
 if(!r.report)return '';
 const report=D.project?r.report:r.report.map(z=>({...z,review:bindingReviewState(z.key)})),bad=report.filter(x=>x.status==='reference'),ok=report.filter(x=>x.status==='drive').length;
 return '<div class="bindCard"><b>尺寸复测 · mm</b><div class="small">'+ok+' 驱动　'+(report.length-ok-bad.length)+' 核验　'+bad.length+' 参考<br>驱动与核验项最大偏差 '+fmt(r.residual,7)+'<br>固定基准 '+r.anchors.length+' 个 · 几何关系 '+r.inferred+' 条</div>'+
 pendingNotice(report)+(bad.length?'<div class="refWarn">仅供参考　'+bad.map(z=>esc(z.label)).join('、')+'</div>':'')+
 '<details><summary>查看引用与求解前后差值</summary><div class="graphTable">'+report.map(z=>'<div><b>'+esc(z.param)+' · '+esc(z.label)+'　'+esc(z.refs.join(' → ')||'未绑定')+'</b><br>'+
 (z.before==null?'未绑定，不计入复测':fmt(z.before,5)+' → '+fmt(z.after,5)+'　差 '+fmt(z.delta,6))+'<br>'+esc(z.reason)+(z.review?' · AI '+esc(z.review):'')+'</div>').join('')+'</div></details>'+
 '<button class="link" onclick="saveGraphReport()">下载复测报告</button></div>'
}
function saveGraphReport(){
 const {anchors,inferred,residual}=st.solution,a=document.createElement('a');
 const report=D.project?st.solution.report:st.solution.report.map(z=>({...z,review:bindingReviewState(z.key)}));
 a.href=URL.createObjectURL(new Blob([JSON.stringify({units:'mm',report,anchors,inferred,residual},null,2)],{type:'application/json'}));
 a.download=docFile.name.split('.')[0]+'-constraints.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000)
}
function graphBounds(){
 const s=st.skScale,g=st.solution.output;
 let x=Infinity,y=Infinity,X=-Infinity,Y=-Infinity;
 function add([a,b],r=0){x=Math.min(x,a-r);X=Math.max(X,a+r);y=Math.min(y,b-r);Y=Math.max(Y,b+r)}
 for(let [,c,v] of g.shapes)for(let p of v)add(p);
 for(let [,a,b,r] of g.circles)add([a,b],r/2);
 for(const {id,major} of g.threads||[])add(g.circles[id].slice(1,3),major/2);
 if(!st.noDims)for(let [k,a,b,d] of g.dims){
  if(k==='AUTO_X')add([a[0],d]);if(k==='AUTO_Y')add([d,a[1]]);
  if(k==='AUTO_R'||k==='AUTO_A')add(d);if(k==='AUTO_D'||k==='AUTO_M')add(b)
 }
 const z=4*skSize();return [x-z,y-z,X+z,Y+z].map(i=>i/s)
}
function graphGraphic(){
 const r=st.solution,g=r.output,z=skSize(),s=st.skScale,y='#ff00ff';let out='';
 for(const [,closed,v] of g.shapes)out+=path(chain(v,closed),'#62e6d4',1.4);
 const holes=new Map();
 const threads=new Map((g.threads||[]).map(t=>[t.id,t]));
 for(let [i,x,b,d,l] of g.circles){
  holes.set(i,[x,b,d]);
  const thread=threads.get(i);
  out+=l==='CONSTRUCTION'?circle([x,b],d/2,'#7195b8',1,'none','stroke-dasharray="9 4 2 4"'):circle([x,b],d/2,'#88c0ff',thread?2:1.6);
  if(thread)out+=path(threadPath(x,b,thread.major),'#88c0ff',1)
 }
 const label=(p,t,ang=0)=>textSVG(...p,t,y,z,ang),dv=v=>fmt(v,4);
 function threadLeader(edge,q,text){
  const dx=q[0]-edge[0],dy=q[1]-edge[1],length=Math.hypot(dx,dy);
  const ux=dx/length,uy=dy/length,side=ux<0?-1:1;
  const angle=Math.atan2(side*uy,side*ux)*180/Math.PI;
  const end=[q[0]+ux*z*text.length*.36,q[1]+uy*z*text.length*.36];
  const pos=[q[0]+side*uy*z*.3,q[1]-side*ux*z*.3];
  return line(edge,end,y,1,'marker-start="url(#arr)"')+label(pos,text,angle)
 }
 if(!st.noDims)for(const spec of g.dims){
  let [k,a,b,d]=spec;
  if(k==='AUTO_M'){
   const [x,cy]=holes.get(a),scale=d/(2*dist(b,[x,cy]));
   const edge=[x+(b[0]-x)*scale,cy+(b[1]-cy)*scale];
   out+=threadLeader(edge,b,spec[4]);continue
  }
  const raw=k.startsWith('AUTO_')?spec.at(-1).replace(',','.').split('±'):[];
  const measured=v=>{
   const places=Math.min(8,(raw[0]?.split('.')[1]||'').length);
   const t=v.toFixed(places);
   const tol=raw[1]?' ±'+raw[1]:Array.isArray(d)&&k==='D'?' '+d.join(' / '):'';
   const extra=spec.at(-2);
   return (extra?.prefix||'')+(Number(t)===Number(raw[0])?t:dv(v))+tol+(extra?.suffix||'')
  };
  k=k.replace('AUTO_','');
  if(k==='D'||k==='R'){
   let p,q,val;
   if(k==='D'){
    const [x,b0,diam]=holes.get(a);val=diam;
    q=Array.isArray(b)?b:[x+diam/2+z*3,b0-diam/2-z*3];
    const u=diam/(2*(dist(q,[x,b0])||1));p=[x+(q[0]-x)*u,b0+(q[1]-b0)*u]
   }else{
    const v=g.shapes[a][2],p0=v[b],p1=v[(b+1)%v.length],t=p0[2];
    val=dist(p0,p1)*(1+t*t)/(4*Math.abs(t));
    p=[(p0[0]+p1[0]+(p1[1]-p0[1])*t)/2,(p0[1]+p1[1]-(p1[0]-p0[0])*t)/2];q=d
   }
   const text=(k==='D'?'Ø':'R')+measured(val);
   out+=k==='D'&&threads.has(a)?threadLeader(p,q,text):line(p,q,y,1)+label([q[0],q[1]-.25*z],text);
   continue
  }
  if(k==='A'){out+=line(a,b,y,1)+label(d,measured(dist(a,b)));continue}
  if(typeof a==='number'){a=holes.get(a);b=holes.get(b)}
  const j=+(k==='Y'),p=j?[d,a[1]]:[a[0],d],q=j?[d,b[1]]:[b[0],d],t=mid(p,q);t[1-j]-=.32*z;
  out+=line(a,p,y,.9)+line(b,q,y,.9)+line(p,q,y,1.1)+label(t,measured(Math.abs(a[j]-b[j])),j?-90:0)
 }
 return '<g class="graphDrawing" transform="scale('+1/s+')">'+out+'</g>'
}
