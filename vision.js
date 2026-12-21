'use strict';
// Persistent identities refer to PDF geometry. Screen labels are local to a card.
function vBounds(points){
 let a=Infinity,b=a,c=-a,d=-a;
 for(const [x,y] of points){a=Math.min(x,a);b=Math.min(y,b);c=Math.max(x,c);d=Math.max(y,d)}
 return [a,b,c,d]
}
function vUnion(boxes){return vBounds(boxes.flatMap(b=>[b,b.slice(2)]))}
function vMid([x,y,X,Y]){return [(x+X)/2,(y+Y)/2]}
function vPad([x,y,X,Y],d){return [x-d,y-d,X+d,Y+d]}
function vSpan(b){return Math.max(b[2]-b[0],b[3]-b[1])}
function vHit(a,b){return a[0]<=b[2]&&b[0]<=a[2]&&a[1]<=b[3]&&b[1]<=a[3]}
function vArcPoints(a,b,t){
 const f=(1-t*t)/(4*t),x=(a[0]+b[0])/2-(b[1]-a[1])*f,y=(a[1]+b[1])/2+(b[0]-a[0])*f;
 const r=dist(a,[x,y]),start=Math.atan2(a[1]-y,a[0]-x);
 return Array.from({length:17},(_,i)=>[x+r*Math.cos(start+i*Math.atan(t)/4),y+r*Math.sin(start+i*Math.atan(t)/4)])
}
function vShapeBox([,closed,v]){
 const pts=v.slice();
 v.forEach((p,i)=>{if(p[2]&&(closed||i+1<v.length))pts.push(...vArcPoints(p,v[(i+1)%v.length],p[2]))});
 return vBounds(pts)
}
// A packed bounding-volume tree avoids a quadratic comparison of every stroke.
function vIndex(rows){
 function build(a){
  if(!a.length)return null;
  const box=vUnion(a.map(r=>r.box));
  if(a.length<=12)return {box,a};
  const j=+(box[3]-box[1]>box[2]-box[0]),n=a.length>>1;
  a.sort((p,q)=>p.box[j]+p.box[j+2]-q.box[j]-q.box[j+2]);
  return {box,left:build(a.slice(0,n)),right:build(a.slice(n))}
 }
 const root=build(rows.slice());
 return (box,limit=Infinity)=>{
  const out=[];
  function visit(node){
   if(!node||out.length>=limit||!vHit(node.box,box))return;
   if(node.a){for(const r of node.a)if(vHit(box,r.box)&&out.length<limit)out.push(r)}
   else{visit(node.left);visit(node.right)}
  }
  visit(root);return out
 }
}
function vModel(){
 if(work.vision)return work.vision;
 const prefix='P'+(D.page+1)+'/',h=D.owners.h,items=[],features=[],lookup=new Map();
 const add=o=>{o.uid=prefix+o.uid;lookup.set(o.uid,o);items.push(o);return o};

 const record=(type,o)=>{
  const r={...o,feature:type,id:type+(1+totals[type]++),pos:vMid(o.box)};
  features.push(r);return r
 };
 const totals={A:0,P:0,V:0};
 const profiles=work.shapes.map((s,i)=>{
  const strokes=work.members[i],first=strokes.reduce((a,b)=>Math.min(a,b),Infinity);
  return add({uid:'profile/'+first,kind:'profile',shape:i,closed:s[1],box:vShapeBox(s),strokes})
 });
 const circles=work.ids.map(i=>{
  const p=point(i),strokes=D.fittedSources?.[i-D.originalCount]||[];
  return add({uid:'circle/'+i,kind:'circle',circle:i,box:vPad([...p.slice(0,2),...p.slice(0,2)],p[2]/2),strokes,path:D.circlePaths?.[i]})
 });
 const dims=[],axes=new Map();
 for(const m of work.matches){
  const o=m.owner,p=m.pair||m.pending||o?.pair;
  if(!o||!p||!p.length)continue;
  const strokes=[...new Set(['arrows','axis','witness','glyphs'].flatMap(k=>[...(o[k]||[])]))];
  const box=vBounds([...p,m.pos||p[0],...o.refs]);
  const item=add({uid:'dimension/'+o.id,kind:'dimension',label:m.label,box,strokes,refs:m.binding?.pick?.id,points:p});
  dims.push(item);if(p.length===2)axes.set(aiKey(p),item.uid)
 }
 const parts=[...profiles,...circles],query=vIndex(items);
 const index=vIndex(parts),views=[];
 // Connected or overlapping component boxes form a view, without bridging
 // separate parts via a dimension line or a page frame.
 const pool=new Set(parts),order=parts.slice().sort((a,b)=>vSpan(b.box)-vSpan(a.box));
 for(const p of order){
  if(!pool.delete(p))continue;
  const group=[p];let box=p.box;
  for(const obj of group){
   const pad=Math.min(h*.38,vSpan(obj.box)*.12);
   for(const t of index(vPad(obj.box,pad))){
    if(!pool.delete(t))continue;
    group.push(t);box=vUnion([box,t.box])
   }
  }
  views.push({box,group})
 }
 views.sort((a,b)=>a.box[0]-b.box[0]||a.box[1]-b.box[1]);
 // Combine small, disconnected details into spatial tiles for overview review.
 const tiles=new Map(),major=[],tile=Math.max(h*6,Math.max(D.w,D.h)/18);
 for(const v of views){
  if(vSpan(v.box)>h*2.2||v.group.length>=4){major.push(v);continue}
  const key=vMid(v.box).map(x=>Math.floor(x/tile)).join('/');
  if(!tiles.has(key))tiles.set(key,[]);
  tiles.get(key).push(...v.group)
 }
 for(const group of tiles.values())major.push({group,box:vUnion(group.map(x=>x.box)),tile:true});
 for(const {box,group,tile} of major){
  const uid=prefix+'view/'+group[0].uid.slice(prefix.length);
  const ids=group.map(o=>o.uid);
  for(const o of group)o.view=uid;
  record('V',{uid,key:uid,name:'视图区 · '+group.length+' 个对象',box,members:ids,
   facts:{profiles:group.filter(o=>o.kind==='profile').length,holes:group.filter(o=>o.kind==='circle').length,spatialTile:!!tile}})
 }
 for(const d of dims){
  const score=r=>d.points.reduce((s,[x,y])=>s+Math.hypot(Math.max(0,r.box[0]-x,x-r.box[2]),Math.max(0,r.box[1]-y,y-r.box[3])),0);
  d.view=query(vPad(d.box,h*1.8),100).filter(o=>o.view&&o.kind!=='dimension').sort((a,b)=>score(a)-score(b))[0]?.view
 }
 const mm=x=>fmt(x*st.scale,5);
 for(const fit of work.arcFits||[]){
  const host=profiles[fit.shape],b=fit.points.at(-1);
  record('A',{key:fit.key,uid:prefix+fit.key,view:host.view,host:host.uid,box:vBounds(fit.points),name:'折线拟合 · R'+mm(fit.r),
   arc:[fit.proposed,b],strokes:fit.source,active:fit.active,safe:fit.safe,
   facts:{chords:fit.source.length,radiusMM:mm(fit.r),sweepDeg:fmt(Math.abs(fit.angle)*180/Math.PI),maxErrorMM:mm(fit.max),rmsMM:mm(fit.rms),tangentErrorDeg:fit.tangents.map(t=>fmt(t,3)),fitted:fit.active}})
 }
 // Native cubic/arc segments are reviewed for meaning, never flattened by a vote.
 for(const host of profiles){
  const [,closed,v]=work.shapes[host.shape];
  for(let k=0;k<v.length;k++){
   const p=v[k],q=v[(k+1)%v.length],t=p[2];
   if(!t||!closed&&k===v.length-1)continue;
   const r=dist(p,q)*(1+t*t)/(4*Math.abs(t)),key='curve/'+host.strokes[0]+'/'+k;
   record('A',{uid:prefix+key,key,host:host.uid,view:host.view,name:'原始弧段 · R'+mm(r),box:vBounds(vArcPoints(p,q,t)),arc:[p,q],native:true,active:true,
    strokes:host.strokes.length===v.length-Number(!closed)?[host.strokes[k]]:host.strokes,
    facts:{source:'arc',radiusMM:mm(r),sweepDeg:fmt(Math.abs(4*Math.atan(t))*180/Math.PI,3)}})
  }
 }
 for(const view of major)if(!view.tile){
  const list=view.group.filter(p=>p.kind==='circle');
  for(const a of vPatterns(list)){
   const ids=a.members.map(o=>o.circle),key='array/'+ids.join('-'),uid=prefix+key;
   const box=vUnion(a.members.map(o=>o.box)),name=({grid:'矩形',linear:'直线',polar:'圆周'})[a.kind]+'阵列 · '+ids.length+' 孔';
   const refs=new Set(ids.map(i=>'C'+(i+1)));
   const drivers=work.bindings.filter(b=>b.pick&&b.pick.fs.every(f=>refs.has(f.id))&&['D','X','Y'].includes(b.kind));
   record('P',{uid,key,view:list[0].view,box,name,members:a.members.map(o=>o.uid),kind:a.kind,ids,nx:a.nx,ny:a.ny,
    eligible:drivers.length>0&&a.kind!=='polar',facts:{layout:a.kind,count:ids.length,diameterMM:mm(point(ids[0])[2]),nx:a.nx,ny:a.ny,pitchMM:a.pitch.map(mm),maxErrorMM:mm(a.error),dimensions:drivers.slice(0,10).map(b=>b.kind+' '+b.label)}})
  }
 }
 return work.vision={prefix,items,profiles,circles,dims,features,lookup,query,axes,totals}
}
function vPatterns(circles){
 const groups=[],out=[],eps=.055/st.scale;
 for(const o of circles.slice().sort((a,b)=>point(a.circle)[2]-point(b.circle)[2])){
  const d=point(o.circle)[2];
  if(!groups.length||d-groups.at(-1).d>Math.min(eps,d*.005))groups.push({d,members:[]});
  groups.at(-1).members.push(o)
 }
 for(const {members,d} of groups){
  if(members.length<3)continue;
  const pts=members.map(o=>point(o.circle)),tol=Math.min(eps,d*.02);
  const cluster=j=>{
   const a=[];for(const t of pts.map(p=>p[j]).sort((a,b)=>a-b))if(!a.length||t-a.at(-1)>tol)a.push(t);
   const step=a.length>1?(a.at(-1)-a[0])/(a.length-1):0;
   return {a,step,idx:p=>step?Math.round((p[j]-a[0])/step):0}
  };
  const x=cluster(0),y=cluster(1),nx=x.a.length,ny=y.a.length;
  if(nx*ny===members.length){
   const grid=new Map();let error=0;
   pts.forEach((p,i)=>{
    const u=x.idx(p),v=y.idx(p);grid.set(v*nx+u,members[i]);
    error=Math.max(error,Math.abs(p[0]-x.a[0]-x.step*u),Math.abs(p[1]-y.a[0]-y.step*v))
   });
   if(grid.size===members.length&&error<=tol){
    out.push({members:Array.from({length:nx*ny},(_,i)=>grid.get(i)),kind:Math.min(nx,ny)===1?'linear':'grid',nx,ny,pitch:[x.step,y.step],error});continue
   }
  }
  if(members.length<4)continue;
  const c=[0,1].map(j=>pts.reduce((s,p)=>s+p[j],0)/pts.length),r=dist(c,pts[0]),step=2*Math.PI/pts.length;
  const angles=pts.map(p=>Math.atan2(p[1]-c[1],p[0]-c[0])).sort((a,b)=>a-b);
  let error=0;
  pts.forEach((p,i)=>{error=Math.max(error,Math.abs(dist(c,p)-r),r*Math.abs(angles[i]-angles[0]-i*step))});
  if(r>d/2&&error<=tol)out.push({members,kind:'polar',pitch:[r],error})
 }
 return out
}


function numberedPin(ctx,[x,y],text,labels,tw,th,color){
 const w=ctx.measureText(text).width+10,lim=tw/2-w-5;
 let best,score=Infinity;
 for(let gap=12;gap<th;gap+=20)for(const dx of [12,-w-12])for(const dy of [-gap,gap]){
  const a=Math.max(-tw/2+5,Math.min(lim,x+dx)),b=Math.max(-th/2+29,Math.min(th/2-32,y+dy));
  const hits=labels.filter(([u,v,z])=>a<u+z+2&&u<a+w+2&&Math.abs(b-v)<21).length;
  const s=hits*1e4+Math.hypot(a+w/2-x,b-y);
  if(s<score){best=[a,b,w];score=s}
 }
 const [a,b]=best;labels.push(best);ctx.save();ctx.strokeStyle=ctx.fillStyle=color;ctx.lineWidth=1.4;
 ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(a+w/2,b);ctx.stroke();ctx.fillRect(x-3,y-3,6,6);
 ctx.fillRect(a,b-10,w,20);ctx.fillStyle='white';ctx.fillText(text,a+5,b+5);ctx.restore()
}
function vPath(r,model=vModel()){
 if(r.arc)return 'M'+r.arc[0].slice(0,2)+seg(...r.arc,r.arc[0][2]);
 return (r.members||[r.uid]).map(uid=>{
  const o=model.lookup.get(uid);if(!o)return '';
  if(o.kind==='profile'){const [,closed,v]=work.shapes[o.shape];return chain(v,closed)}
  if(o.kind==='circle'){
   const [x,y,d]=point(o.circle),a=[x-d/2,y],b=[x+d/2,y];return 'M'+a+seg(a,b,1)+seg(b,a,1)
  }
  return o.strokes.map(i=>{const e=D.lines[i];return 'M'+e.slice(0,2)+seg(e,e.slice(2,4),e[4])}).join('')
 }).join('')
}
function vPicture(src,rows,mode,tool=''){
 const cols=Math.min(rows.length,rows.length<=4?2:3),tw=tool?1100:740,th=tool?760:414;
 const canvas=makeCanvas(cols*tw,Math.ceil(rows.length/cols)*th),ctx=canvas.getContext('2d');
 ctx.fillStyle='#e6edf6';ctx.fillRect(0,0,canvas.width,canvas.height);
 rows.forEach((r,i)=>{
  ctx.save();ctx.translate(tw*(i%cols),th*Math.floor(i/cols));
  ctx.fillStyle='#142f51';ctx.font='bold 20px Arial';ctx.fillText(r.id+'   '+mode,12,25);
  ctx.beginPath();ctx.rect(4,32,tw-8,th-36);ctx.clip();ctx.fillStyle='white';ctx.fillRect(0,0,tw,th);ctx.translate(tw/2,th/2+14);
  const host=r.host&&vModel().lookup.get(r.host),bb=tool==='component'&&host?host.box:tool==='overview'?[src.x,src.y,src.x+src.w,src.y+src.h]:r.box;
  const [x,y]=vMid(bb),s=vSpan(bb),pad=Math.max(.1,s*(tool==='crop'||tool==='dimensions'||tool==='neighbors' ? .82 : .19),Math.min(D.owners.h*.4,s*.45));
  const z=Math.min((tw-36)/(bb[2]-bb[0]+pad*2),(th-54)/(bb[3]-bb[1]+pad*2));
  ctx.save();ctx.scale(z,z);ctx.translate(-x,-y);
  ctx.beginPath();ctx.rect(src.x,src.y,src.w,src.h);ctx.clip();
  ctx.globalAlpha=mode==='PDF'?1:.42;ctx.drawImage(src.c,src.x,src.y,src.w,src.h);ctx.globalAlpha=1;
  if(mode!=='PDF'){
   ctx.lineWidth=2.7/z;ctx.strokeStyle=mode==='SOURCE'?'#d63332':'#00815f';
   let path=vPath(r);
   if(mode==='SOURCE'&&r.strokes?.length&&!r.native){
    path=r.strokes.map(i=>{const p=D.lines[i];return 'M'+p.slice(0,2)+seg(p,p.slice(2,4),p[4])}).join('');
    if(r.strokes.length<60)for(const i of r.strokes){const [a,b]=D.lines[i];ctx.fillStyle='#d63332';ctx.fillRect(a-2/z,b-2/z,4/z,4/z)}
   }
   ctx.stroke(new Path2D(path))
  }
  ctx.restore();
  if(mode!=='PDF'){
   const labels=[],coord=([a,b])=>[(a-x)*z,(b-y)*z];ctx.font='bold 15px Arial';
   const pin=r.arc?r.arc[0]:r.box;
   numberedPin(ctx,coord(pin),r.id,labels,tw,th,'#163e9e');
   if(r.feature==='P'){
    const reps=[...new Set([0,(r.nx||1)-1,r.ids.length-(r.nx||1),r.ids.length-1,Math.floor(r.ids.length/2)])];
    for(const j of reps)numberedPin(ctx,coord(point(r.ids[j])),'C'+(j+1),labels,tw,th,'#006a59')
   }
   if(tool==='neighbors'||tool==='dimensions'){
    for(const [n,o] of vNearby(r,tool).entries())numberedPin(ctx,coord(vMid(o.box)),'N'+(n+1),labels,tw,th,'#933385')
   }
  }
  ctx.restore()
 });
 return canvas.toDataURL()
}
function vNearby(r,tool){
 return vModel().query(vPad(r.box,Math.max(vSpan(r.box)*.7,D.owners.h*2)),80)
  .filter(o=>tool!=='dimensions'||o.kind==='dimension')
  .sort((a,b)=>dist(vMid(a.box),r.pos)-dist(vMid(b.box),r.pos)).slice(0,8)
}
function vEvidence(src,rows,model,tool=''){
 const k=Math.min(1,1500/Math.max(src.c.width,src.c.height)),c=makeCanvas(Math.ceil(src.c.width*k),Math.ceil(src.c.height*k));
 c.getContext('2d').drawImage(src.c,0,0,c.width,c.height);
 const meta=rows.map(r=>{
  const [x,y,X,Y]=r.box;
  const row={id:r.id,boxPercent:[(x-src.x)/src.w,(y-src.y)/src.h,(X-src.x)/src.w,(Y-src.y)/src.h].map(t=>fmt(t*100,3)),...r.facts,final:!!tool};
  if(tool){
   row.query=tool;
   row.nearby=vNearby(r,tool).map((o,i)=>({id:'N'+(i+1),type:o.kind,label:o.label,closed:o.closed,segments:o.strokes.length}));
   if(r.arc)row.endpointsPaperMM=r.arc.map(p=>p.slice(0,2));
   if(r.ids)row.sample=r.ids.slice(0,16).map((i,j)=>({id:'C'+(j+1),centerAndDiameterMM:point(i).slice(0,3).map(x=>fmt(x*st.scale,4))}))
  }
  return row
 });
 const images=[c.toDataURL(),vPicture(src,rows,'PDF',tool),vPicture(src,rows,'SOURCE',tool)];
 if(rows[0].feature==='A'||tool==='compare')images.push(vPicture(src,rows,'FIT',tool));
 return {model,rows:meta,images}
}
const vNames={arc:'圆弧',fillet:'相切圆角',polyline:'折线',spline:'非圆曲线',reject:'不成立',grid:'矩形阵列',linear:'直线阵列',polar:'圆周阵列',part:'独立零件',main:'主视图',side:'侧视图',isometric:'轴测图',detail:'局部放大',section:'剖面',frame:'图框',annotation:'注释'};
function vAssess(row,item,model){
 const r={...row,...item,state:'pending',model};
 if(item.action!=='classify'){r.action='check';return r}
 const value=item.value;
 if(r.feature==='V'){
  if(!['frame','annotation'].includes(value))r.state='same';
  else r.autoNote='视图区可能包含零件，请核对后再调整选区。'
 }else if(r.feature==='A'){
  const isArc=value==='arc'||value==='fillet';
  if(isArc===r.active){r.state='same';if(!isArc)r.autoNote='保留原始笔画，未替换为圆弧。'}
  if(value==='fillet'&&r.facts.tangentErrorDeg?.some(t=>t>3)){r.state='pending';r.autoNote='相邻直线未通过相切检查。'}
  if(isArc&&!r.active&&r.safe&&!r.autoNote)r.effect='arc';
  else if(r.active&&!r.native&&!isArc&&value!=='reject'){r.effect='lines';r.autoNote='保留原结果，可人工恢复折线。'}
  if(r.state==='pending'&&!r.effect&&!r.autoNote)r.autoNote='未通过拟合条件或与原始几何冲突，请检查。'
 }else if(value===r.kind){
  if(r.eligible&&!st.arrayDecisions?.[r.key])r.effect='array';
  else{r.state='same';r.autoNote=r.eligible?'已有联动关系。':'已识别分布，仅作分组，不推算缺失的驱动尺寸。'}
 }else r.autoNote='模型与孔位分布不一致，保留独立孔。';
 return r
}
function vApply(r,undo=false){
 const o=vModel().features.find(t=>t.uid===r.uid);
 if(!o||!r.effect)return false;
 const array=r.effect==='array';
 if(!undo&&(array&&(!o.eligible||o.kind!==r.kind)||r.effect==='arc'&&!o.safe))return false;
 const key=array?'arrayDecisions':'arcDecisions',map=st[key]??={};
 if(undo){if(r.before==null)delete map[r.key];else map[r.key]=r.before}
 else{
  r.before=map[r.key]??null;
  map[r.key]=array?{kind:o.kind,ids:o.ids,nx:o.nx,ny:o.ny}:r.effect
 }
 return true
}
function vLocal(r,index){
 const id=r.id[0]+(index+1),local={...r,id};
 if(!r.bind){
  const map={[id]:r.uid||r.key};
  if(r.feature==='P')r.members.forEach((s,j)=>map['C'+(j+1)]=s);
  return {local,map}
 }
 const map={},rev={},count={B:20};
 for(const key of Object.keys(r.points)){
  const c=key[0],n=count[c]=(count[c]||0)+1;map[c+n]=key;rev[key]=c+n
 }
 const conv=key=>key?key.split('~').map(s=>rev[s]).join('~'):key;
 for(const field of ['geometry','points'])local[field]=Object.fromEntries(Object.entries(r[field]).map(([k,p])=>[rev[k],p]));
 local.selected=conv(r.selected);local.candidates=r.candidates.map(o=>({...o,id:conv(o.id)}));
 return {local,map}
}
function vBatch(items){
 const cap={B:6,D:12,G:9,V:9,A:6,P:6},batches=[];
 for(const r of items){
  const last=batches.at(-1),kind=r.id[0];
  if(!last||last[0].id[0]!==kind||last.length>=cap[kind])batches.push([r]);
  else last.push(r)
 }
 return batches
}
async function vFetch(body,signal,refresh){
 const response=await fetch('/review',{method:'POST',headers:{'X-CADFlow':'1','Content-Type':'application/json'},signal,body:JSON.stringify({...body,refresh})});
 const data=await response.json();if(!response.ok)throw Error(data.error||'AI 审查失败');return data
}
async function vReviewBatch(src,batch,model,signal,refresh=false){
 const refs=batch.map(vLocal),local=refs.map(o=>o.local),feature=batch[0].feature;
 const body=feature?vEvidence(src,local,model):requestData(src,local,model);
 const data=await vFetch(body,signal,refresh),items=[];
 for(const [i,r] of batch.entries()){
  if(signal.aborted)throw Error('审查已取消');
  const {local:card,map}=refs[i];let answer=data.items[i],tool='',cached=data.cached;
  if(answer?.id!==card.id)throw Error('审查编号异常');
  if(feature&&answer.action==='inspect'){
   tool=answer.value;
   const result=await vFetch(vEvidence(src,[card],model,tool),signal,refresh);
   if(signal.aborted)throw Error('审查已取消');
   answer=result.items[0];cached=cached&&result.cached;
   if(answer?.id!==card.id)throw Error('补查编号异常');
   if(answer.action==='inspect')answer={...answer,action:'check',value:'',reason:'补查后仍需更多证据。'}
  }
  if(r.bind&&answer.action==='bind'){
   const value=answer.value.split('~').map(k=>map[k]).join('~');
   answer=r.candidates.some(c=>c.id===value)?{...answer,value}:{...answer,action:'check',value:'',reason:'关联编号未通过映射检查。'}
  }
  if(tool)for(const [n,o] of vNearby(r,tool).entries())map['N'+(n+1)]=o.uid;
  const result={...answer,id:r.id,localId:card.id,localMap:map,tool,cached:!!cached};
  items.push(feature?vAssess(r,result,model):assess(r,result,model))
 }
 return {items,summary:data.summary}
}


// One scheduler for the default pipeline and the advanced review panel.
// Reports retain global keys. Retries in the UI bypass the exact-input cache.
async function vSchedule(job,src,items,model,live,progress,refresh=false){
 const batches=vBatch(items),out=[],summaries=[];let cursor=0,done=0,failures=0;
 const update=()=>progress(done,items.length);
 if(items.length)update();
 async function worker(){
  while(live()&&cursor<batches.length){
   const index=cursor++,batch=batches[index];
   try{
    const data=await vReviewBatch(src,batch,model,job.controller.signal,refresh);
    if(!live())return;
    out[index]=data.items;summaries[index]=data.summary
   }catch(e){
    if(!live())return;
    if(!job.page||++failures>=3)throw e;
    out[index]=batch.map(r=>({...r,state:'pending',action:'check',model,reason:'此批审查未完成，可单项重试。'+e.message}));
    summaries[index]='部分候选待重试。'
   }
   done+=batch.length;update()
  }
 }
 await Promise.all([worker(),worker()]);
 return {results:out.flat(),summaries}
}
function vOverlay(r,m){
 let g=path(vPath(r),r.feature==='A'?'#00c798':'#347ff4',2.4);
 const [x,y,X,Y]=r.box,p=vPad(r.box,5/m);
 return g+'<rect x="'+p[0]+'" y="'+p[1]+'" width="'+(p[2]-p[0])+'" height="'+(p[3]-p[1])+'" fill="none" stroke="#e79214" stroke-width="'+1.3/m+'" stroke-dasharray="'+5/m+' '+3/m+'"/>'+textSVG(x,y-10/m,r.id,'#dc6b11',16/m)
}
function vStatus(r){
 return (vNames[r.value]||'待判断')+(r.tool?' · 已补查':'')+(r.cached?' · 缓存':'')
}
function vCards(){
 const m=vModel();
 return '<details class="vTree"><summary>图纸对象 · '+m.totals.V+' 个区域 · '+m.totals.A+' 段弧 · '+m.totals.P+' 组阵列</summary><div class="small">证据图使用短编号，索引可追溯到本页原始笔画。</div>'+
 '<button class="link" onclick="vDownload()">下载对象索引</button><div id="vPager">'+vPage(0)+'</div></details>'
}
function vPage(offset){
 const all=vModel().features,size=60;
 const turn=(n,text)=>'<button class="link" onclick="document.getElementById(&quot;vPager&quot;).innerHTML=vPage('+n+')">'+text+'</button>';
 const nav=all.length<=size?'':'<div class="row spread">'+(offset?turn(offset-size,'上一页'):'')+(offset+1)+'–'+Math.min(all.length,offset+size)+' / '+all.length+(offset+size<all.length?turn(offset+size,'下一页'):'')+'</div>';
 return nav+'<div class="vList">'+all.slice(offset,offset+size).map((r,i)=>'<button class="vItem" onclick="vPreview('+(offset+i)+')"><b>'+r.id+'</b>'+esc(r.name)+'</button>').join('')+'</div>'
}
function vManifest(){
 const m=vModel(),hidden=new Set([...work.bins.values()].filter(g=>st.hidden?.[g.key]).flatMap(g=>g.edges.map(e=>e.id)));
 return {format:'cadflow.objects/1',page:D.page+1,region:st.region,scale:st.scale,units:'paper mm',origin:'top left',items:m.items,features:m.features,
  geometry:work.exportShapes.map(([,closed,v],i)=>({uid:m.profiles[i].uid,closed,vertices:v})),
  holes:m.circles.map(c=>({uid:c.uid,circle:point(c.circle),id:'C'+(c.circle+1)})),
  annotationGroups:[...work.bins.values()].map(g=>({key:g.key,strokes:g.edges.map(e=>e.id),hidden:!!st.hidden?.[g.key]})),
  strokes:D.lines.flatMap((line,i)=>inBox(...line)&&inBox(line[2],line[3])?[{id:i,path:D.linePaths?.[i],role:D.paper.get(line)||(D.fitSkip?.has(line)&&st.fitCircles?'circle':hidden.has(i)?'hidden':'geometry'),ink:D.lineInk?.[i],line}]:[]),
  fittedCircles:m.circles.filter(t=>t.strokes.length).map(t=>({uid:t.uid,strokes:t.strokes})),
  decisions:st.ai&&!staleAI()?st.ai.rows.map(r=>({id:r.id,uid:r.uid,key:r.key,localId:r.localId,localMap:r.localMap,origins:r.origins,tool:r.tool,value:r.value,state:r.state})):[]}
}
function vDownload(){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(vManifest())],{type:'application/json'}));a.download='P'+(D.page+1)+'-objects.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
async function vPreview(i,reviewIndex=-1){
 const row=vModel().features[i],page=st;if(!row)return;
 const src=await sourceImage();if(st!==page)return;
 const r=vLocal(row,0).local;
 const saved=st.ai?.rows[reviewIndex];
 if(saved?.uid===row.uid&&saved.localId)r.id=saved.localId;
 const cards=['PDF','SOURCE',...(r.feature==='A'?['FIT']:[])].map(mode=>'<img style="max-width:100%" alt="'+mode+'" src="'+vPicture(src,[r],mode)+'">').join('');
 modal(row.id+' · '+row.name,'<div class="small">'+esc(row.uid)+' · 当前证据编号 '+r.id+'</div>'+cards)
}


// A drawing projection can turn a circular edge into an ellipse. Only undo
// an approximate fit if both reports agree and no dimension touches the host.
function vProjectionReview(rows){
 const projected=new Set(rows.filter(r=>r.feature==='V'&&r.value==='isometric'&&r.state==='same').map(r=>r.uid));
 if(!projected.size)return;
 for(const r of rows){
  if(!projected.has(r.view))continue;
  if(r.effect==='array'||r.effect==='arc'){
   r.autoNote='轴测图中的投影不直接作为真实尺寸或阵列。';delete r.effect;continue
  }
  if(r.effect!=='lines'||r.value!=='spline')continue;
  const host=vModel().lookup.get(r.host);
  if(!host||host.closed||work.bindings.some(b=>b.pick?.fs.some(f=>f.l===host.shape)))continue;
  r.projected=true;r.autoNote='轴测图的非圆投影，建议保留原始笔画。'
 }
}
