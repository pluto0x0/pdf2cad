'use strict';
// Selection coordinates use the PDF's paper millimetres, independent of zoom.
// Intersect each primitive with every relevant polygon edge. Membership in
// the union is constant between consecutive intersections, even for lassos.
function areaRect([x,y],[u,v]){return [[x,y],[u,y],[u,v],[x,v]]}
function areaBounds(polygons){
 let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
 for(const poly of polygons)for(const [x,y] of poly){
  l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)
 }
 return [l,t,r,b]
}
function areaUnion(polygons){
 const eps=1e-7,tau=2*Math.PI;
 const regions=polygons.map(poly=>{
  const [l,t,r,b]=areaBounds([poly]);
  const rect=poly.length===4&&poly.every(([x,y],i)=>i%2?x===poly[(i+1)%4][0]:y===poly[i+1][1]);
  // Bucket lasso edges by vertical span for large engineering drawings.
  const rows=Array.from({length:Math.min(128,Math.ceil(poly.length/4))},()=>[]);
  const row=y=>Math.max(0,Math.min(rows.length-1,Math.floor((y-t)/(b-t||1)*rows.length)));
  const edges=[];
  poly.forEach(([x,y],i)=>{
   const [u,v]=poly[(i+1)%poly.length],dx=u-x,dy=v-y,len=Math.hypot(dx,dy);
   if(len<=eps)return;
   const e={x,y,dx,dy,len,left:Math.min(x,u)-eps,right:Math.max(x,u)+eps,top:Math.min(y,v)-eps,bottom:Math.max(y,v)+eps};
   edges.push(e);
   for(let j=row(e.top);j<=row(e.bottom);j++)rows[j].push(e)
  });
  function contains(x,y){
   if(x<l-eps||x>r+eps||y<t-eps||y>b+eps)return false;
   if(rect)return true;
   let inside=false;
   for(const e of rows[row(y)]){
    if(y<e.top||y>e.bottom||x>e.right)continue;
    const cross=(x-e.x)*e.dy-(y-e.y)*e.dx;
    if(x>=e.left&&Math.abs(cross)<=eps*e.len)return true;
    if((e.y>y)!==(e.y+e.dy>y)&&cross/e.dy<0)inside=!inside
   }
   return inside
  }
  return {l,t,r,b,rect,edges,contains}
 });
 const inside=(x,y)=>regions.some(p=>p.contains(x,y));
 function covers(l,t,r,b,intersect,point){
  const cuts=[0,1];
  for(const region of regions){
   if(l>region.r+eps||t>region.b+eps||r<region.l-eps||b<region.t-eps)continue;
   if(region.rect&&region.contains(l,t)&&region.contains(r,b))return true;
   for(const e of region.edges){
    if(l>e.right||t>e.bottom||r<e.left||b<e.top)continue;
    intersect(e,cuts)
   }
  }
  cuts.sort((a,b)=>a-b);
  for(let i=1;i<cuts.length;i++){
   if(cuts[i]-cuts[i-1]>1e-12&&!inside(...point((cuts[i]+cuts[i-1])/2)))return false
  }
  return true
 }
 function line(x,y,u,v){
  if(!inside(x,y)||!inside(u,v))return false;
  const dx=u-x,dy=v-y;
  return covers(Math.min(x,u),Math.min(y,v),Math.max(x,u),Math.max(y,v),(e,cuts)=>{
   const det=dx*e.dy-dy*e.dx;
   if(!det)return; // Collinear spans end at adjacent, non-parallel edges.
   const a=e.x-x,b=e.y-y,s=(a*e.dy-b*e.dx)/det,q=(a*dy-b*dx)/det;
   if(q>=-1e-10&&q<=1+1e-10&&s>0&&s<1)cuts.push(s)
  },s=>[x+s*dx,y+s*dy])
 }
 function arc(x,y,r,start,sweep){
  const point=s=>[x+r*Math.cos(start+sweep*s),y+r*Math.sin(start+sweep*s)];
  if(!inside(...point(0))||!inside(...point(1)))return false;
  return covers(x-r,y-r,x+r,y+r,(e,cuts)=>{
   const a=x-e.x,b=y-e.y,d=(a*e.dy-b*e.dx)/e.len;
   if(Math.abs(d)>r)return;
   const proj=(a*e.dx+b*e.dy)/e.len,h=Math.sqrt(Math.max(0,r*r-d*d));
   for(const q of [proj-h,proj+h]){
    if(q<-eps||q>e.len+eps)continue;
    const angle=Math.atan2(e.dy*q/e.len-b,e.dx*q/e.len-a);
    const s=(((angle-start)*Math.sign(sweep))%tau+tau)%tau/Math.abs(sweep);
    if(s>0&&s<1)cuts.push(s)
   }
  },point)
 }
 function edge([x,y,u,v,t]){
  if(!t)return line(x,y,u,v);
  const k=(1-t*t)/(4*t),cx=(x+u)/2-(v-y)*k,cy=(y+v)/2+(u-x)*k;
  return arc(cx,cy,Math.hypot(x-cx,y-cy),Math.atan2(y-cy,x-cx),4*Math.atan(t))
 }
 return {inside,line,edge,circle:([x,y,d])=>arc(x,y,d/2,0,tau),
  box:([x,y,u,v])=>line(x,y,u,y)&&line(u,y,u,v)&&line(u,v,x,v)&&line(x,v,x,y)}
}

// Keep extraction metadata aligned with the new primitive indices. Rebuild
// classification, fitting, dimensions and constraints only on this subset.
function areaFilter(data,polygons){
 if(!polygons.length)return {...data};
 const keep=areaUnion(polygons),paths=new Set(),incomplete=new Set();
 const out={...data,lines:[],linePaths:[],lineInk:[],circles:[],circlePaths:[],texts:[],textBoxes:[],arrows:[],arrowPaths:[],areaBox:areaBounds(polygons)};
 data.lines.forEach((line,i)=>{
  const path=data.linePaths[i];
  if(!keep.edge(line)){incomplete.add(path);return}
  paths.add(path);out.lines.push(line);out.linePaths.push(path);out.lineInk.push(data.lineInk[i])
 });
 data.circles.forEach((circle,i)=>{
  if(!keep.circle(circle))return;
  paths.add(data.circlePaths[i]);out.circles.push(circle);out.circlePaths.push(data.circlePaths[i])
 });
 data.texts.forEach((text,i)=>{
  const box=data.textBoxes[i];
  if(keep.inside(text[0],text[1])&&keep.box(box)){
   out.texts.push(text);out.textBoxes.push(box)
  }
 });
 data.arrows.forEach(([p,q],i)=>{
  const id=data.arrowPaths[i];
  if(paths.has(id)&&!incomplete.has(id)&&keep.line(...p,...q)){
   out.arrows.push([p,q]);out.arrowPaths.push(id)
  }
 });
 // Empty layers can otherwise change downstream layer-name heuristics.
 const used=new Set(out.lines.map(e=>e[5]));
 for(const c of out.circles)used.add(c[3]);
 const layerMap=new Map();
 out.layers=data.layers.filter((name,i)=>{
  if(!used.has(i))return false;
  layerMap.set(i,layerMap.size);return true
 });
 function remap(items,key){
  return items.map(item=>{
   const id=layerMap.get(item[key]);
   if(id===item[key])return item;
   const copy=item.slice();copy[key]=id;return copy
  })
 }
 out.lines=remap(out.lines,5);out.circles=remap(out.circles,3);
 out.paths=paths.size;
 return out
}

// Composite polygons separately so that overlapping regions add rather
// than cancel. Keep the original page coordinate system for CAD and AI.
async function areaImage(data,areas){
 if(!areas.length)return data.image;
 const img=new Image();img.src='data:image/png;base64,'+data.image;await img.decode();
 const c=makeCanvas(img.width,img.height),ctx=c.getContext('2d');
 ctx.fillStyle='white';ctx.fillRect(0,0,img.width,img.height);
 ctx.scale(img.width/data.w,img.height/data.h);
 for(const polygon of areas){
  ctx.save();ctx.beginPath();for(const p of polygon)ctx.lineTo(...p);
  ctx.closePath();ctx.clip('evenodd');ctx.drawImage(img,0,0,data.w,data.h);ctx.restore()
 }
 return c.toDataURL().split(',')[1]
}

// A pending page has a PDF preview and a camera, but no work/solver state.
let picking=null;
const areaDrafts=new Map();
function startPicking(data){
 const saved=states[data.page];
 picking={raw:data,areas:areaDrafts.get(data.page)||[...(saved?.areas||[])],tool:'box'};
 areaDrafts.set(data.page,picking.areas);
 D=data;st={scale:1};work=null;step=0;view=1;
 drag=null;space=false;$('message').hidden=true;
 showSimple(true);$('app').classList.add('picking');
 $('compare').hidden=true;$('advanced').innerHTML=ic('sliders-horizontal')+'转换设置';
 $('views').innerHTML='<button data-area="box">'+ic('scan')+'矩形</button>'+
  '<button data-area="free"><svg class="ic" viewBox="0 0 24 24"><path d="M6 16C-2 8 8 2 16 4C25 6 22 16 12 17L9 17M8 18Q9 22 14 21"/><circle cx="7" cy="16" r="2.3"/></svg>自由路径</button>'+
  '<button data-area="pan" title="按住空格键或鼠标中键也可平移">'+ic('hand')+'平移</button>'+
  '<i class="sep"></i><button id="areaUndo" title="撤销上一次选择 (Ctrl+Z)">'+ic('rotate-ccw')+'撤销</button><button id="areaClear">清空</button>';
 for(const el of $$('[data-area]'))el.onclick=()=>areaTool(el.dataset.area);
 $('areaUndo').onclick=()=>areaRemove(false);$('areaClear').onclick=()=>areaRemove(true);
 $('quickBar').setAttribute('aria-label','选择保留区域');
 surf.innerHTML='<defs><image id="areaPage" width="'+D.w+'" height="'+D.h+'" preserveAspectRatio="none" href="data:image/png;base64,'+D.image+'"/>'+
  '<clipPath id="areaClip"></clipPath></defs><g class="world" pointer-events="none">'+
  '<use href="#areaPage" id="areaBase"/><use href="#areaPage" clip-path="url(#areaClip)"/>'+
  '<g id="areaOutlines"></g><path id="areaGuide" class="geo"/></g>';
 areaChanged();areaTool('box',false);fit()
}
function endPicking(){
 picking=null;drag=null;space=false;
 $('app').classList.remove('picking');surf.classList.remove('pan');
 $('quickBar').setAttribute('aria-label','转换结果')
}
function areaTool(tool,refresh=true){
 cancelAreaStroke();picking.tool=tool;
 surf.classList.toggle('pan',tool==='pan');
 for(const b of $$('[data-area]')){
  b.classList.toggle('active',b.dataset.area===tool);b.setAttribute('aria-pressed',b.dataset.area===tool)
 }
 if(refresh)areaBar()
}
function areaBar(){
 const {areas,tool,subset}=picking,n=areas.length;
 const count=subset.lines.length+subset.circles.length;
 const empty=n&&!count&&!subset.texts.length&&!D.raster&&!(preferences.design&&preferences.ai&&aiEnabled());
 const hint=empty?'选区内没有完整图元，请扩大选区或清空重选。':
  D.raster?'位图模式 · 保留目标轮廓及尺寸标注，选区外像素将被遮挡。':
  tool==='pan'?'拖动画布平移，滚轮缩放。切换到矩形或自由路径继续选择。':
  (tool==='free'?'按住拖动，松开自动闭合。':'拖动框选，可多次添加。')+'仅保留选区并集内的完整图元，请包含所需标注。';
 const title=n?'已选 '+n+' 个区域':'选择保留区域';
 $('quickBar').innerHTML='<div class="quickInfo" role="status"><span class="qIcon '+(empty?'caution':'areaIcon')+'">'+ic(empty?'triangle-alert':'crop')+
  '</span><div><strong>'+title+'</strong><p>'+hint+'</p></div></div><div class="qActions">'+
  (states[D.page]?'<button class="link" id="areaCancel">返回原结果</button>':'')+
  '<button class="btn blue" id="areaApply" '+(empty?'disabled':'')+'>'+(n?'确认选区':'保留整页')+(preferences.auto?'并转换':'并继续')+ic('arrow-right')+'</button></div>';
 $('areaApply').onclick=()=>applyAreas(false);
 if($('areaCancel'))$('areaCancel').onclick=()=>applyAreas(true);
 $('status').textContent='第 '+(D.page+1)+' / '+D.n+' 页 · '+num(subset.lines.length)+' 段 · '+num(subset.circles.length)+' 圆 · '+num(subset.texts.length)+' 文字';
 $('areaUndo').disabled=$('areaClear').disabled=!n
}
function areaChanged(){
 scheduleProjectSave();
 const {areas,raw}=picking;
 picking.subset=areaFilter(raw,areas);
 $('areaBase').setAttribute('opacity',areas.length?'.32':'1');
 $('areaClip').innerHTML=areas.map(p=>'<polygon clip-rule="evenodd" points="'+p.join(' ')+'"/>').join('');
 $('areaOutlines').innerHTML=areas.map(p=>'<polygon class="geo" points="'+p.join(' ')+'"/>').join('');
 areaBar()
}
function areaRemove(all){
 cancelAreaStroke();
 if(all)picking.areas.length=0;else picking.areas.pop();
 areaChanged()
}
function cancelAreaStroke(){
 drag=null;$('areaGuide')?.removeAttribute('d')
}
function areaPoint(e){
 const [x,y]=cursor(e);
 return [Math.max(0,Math.min(D.w,x)),Math.max(0,Math.min(D.h,y))]
}
function areaDown(e){
 if(drag||busy||e.button>1)return;
 surf.setPointerCapture(e.pointerId);
 drag={id:e.pointerId,x:e.clientX,y:e.clientY,cx:cam.x,cy:cam.y,
  pan:space||e.button===1||picking.tool==='pan',path:[areaPoint(e)]}
}
function areaMove(e,finish=false){
 if(!drag||drag.id!==e.pointerId)return;
 const m=cam.s*cam.z;
 if(drag.pan){
  cam.x=drag.cx-(e.clientX-drag.x)/m;cam.y=drag.cy-(e.clientY-drag.y)/m;transform();
  if(finish)drag=null;
  return
 }
 const p=areaPoint(e),pts=drag.path;
 if(picking.tool==='free'&&dist(pts.at(-1),p)*m>=(finish ? .01 : 2))pts.push(p);
 const poly=picking.tool==='box'?areaRect(pts[0],p):pts;
 if(!finish){$('areaGuide').setAttribute('d','M'+poly.join('L')+'Z');return}
 cancelAreaStroke();
 const [x,y,u,v]=areaBounds([poly]);
 const [a,b]=poly[0],far=poly.reduce((prev,q)=>dist(q,poly[0])>dist(prev,poly[0])?q:prev);
 if(poly.length<3||Math.min(u-x,v-y)*m<3||!poly.some(([i,j])=>Math.abs((i-a)*(far[1]-b)-(j-b)*(far[0]-a))*m*m>1)){
  toast('拖动鼠标画出保留区域');return
 }
 picking.areas.push(poly);areaChanged()
}
function areaKey(e){
 if(e.key==='Escape')cancelAreaStroke();
 else if(e.ctrlKey&&e.key.toLowerCase()==='z')areaRemove(false);
 else if(e.code==='Space'&&(!e.target.closest('button')||e.target.closest('[data-area]')))space=true;
 else if(e.key==='0')fit();
 else return;
 e.preventDefault()
}
async function applyAreas(cancel){
 if(busy||!picking||drag)return;
 const {raw,areas,subset}=picking,saved=states[D.page];
 const reuse=cancel||saved&&saved.areas.length===areas.length&&JSON.stringify(areas)===JSON.stringify(saved.areas);
 if(!reuse&&saved?.dirty&&!confirm('更改保留区域会清除本页的编辑和求解结果，继续吗？'))return;
 lock('正在整理选区内的图元…');
 try{
  const selected=reuse?saved.areas:areas;
  const filtered=reuse?areaFilter(raw,selected):subset;
  filtered.image=await areaImage(raw,selected);
  enterPage(filtered,reuse?saved:null,selected);
  areaDrafts.delete(raw.page)
 }catch(e){
  if(saved)states[raw.page]=saved;else delete states[raw.page];
  startPicking(raw);fail(e.message)
 }finally{lock('')}
}
function reselectAreas(){
 if(!busy&&!quickJob&&!aiTask&&!D.project)openPDF(docFile,D.page,null,true)
}
