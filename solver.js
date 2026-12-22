'use strict';
function sketchStamp(){
 const {enabled,scale,eps,region,repair,fill,min,edits,manual,hidden,fitCircles,tangent,weldLayer,measuredOnly,recover,keepOutside,keepBorder,keepMarks,associations,omitDim,dims}=st;
 return JSON.stringify([st.arcDecisions,st.arrayDecisions,enabled,scale,eps,region,repair,fill,min,edits,manual,hidden,fitCircles,tangent,weldLayer,measuredOnly,recover,keepOutside,keepBorder,keepMarks,associations,omitDim,dims])
}
function activeSketch(){return !!st?.solution&&!st.suspend&&st.stamp===sketchStamp()}
function projectData(){
 const {model,values}=st.solution;
 const saved=model.kind==='graph'&&!D.project?{...model,rows:model.rows.map(r=>({...r,review:bindingReviewState(r.key)}))}:model;
 // A cached expansion is only valid for the current parameter values.
 if(saved.kind==='design'&&saved.plan.program){
  const {ops,params,features,checks,...plan}=saved.plan;
  return {format:'cadflow.slvs/1',scale:st.skScale,model:{...saved,plan},values}
 }
 return {format:'cadflow.slvs/1',scale:st.skScale,model:saved,values}
}
function prepareInput(scale){
 // Work on a separate set of references. Neither merging nor calibration writes
 // back over the original page when the user previews a recovered sketch.
 const saved={st,work,sel,pick1,measureMode};
 try{
  st={...st,scale,repair:true,tangent:true,fitCircles:true,eps:Math.max(st.eps,Math.min(.3,.069*scale))};
  rebuild();
  const geom=payload(false,false,true);
  const shapes=geom.shapes.filter(([l,c,v])=>c&&v.length>=3&&v.length<=3000).map(shape=>{
   let x=Infinity,y=Infinity,u=-Infinity,z=-Infinity;
   for(let [a,b] of shape[2]){x=Math.min(a,x);y=Math.min(b,y);u=Math.max(a,u);z=Math.max(b,z)}
   return {area:(u-x)*(z-y),shape}
  }).filter(q=>q.area>1).sort((a,b)=>b.area-a.area).slice(0,900).map(q=>q.shape);
  let matches=work.matches.filter(r=>r.pair).map(r=>[r.label,r.pair.map(p=>p.map(x=>x*scale))]);
  return {shapes,circles:geom.circles,matches,diameters:D.owners.diameters.filter(d=>!st.measuredOnly&&work.ids.includes(d.i)&&!st.edits[d.i]&&inBox(...d.pos)).map(d=>[d.i,d.target]),radius:work.texts.filter(t=>/^R/i.test(t[2])).map(t=>t.slice(0,3))}
 }finally{st=saved.st;work=saved.work;sel=saved.sel;pick1=saved.pick1;measureMode=saved.measureMode}
}
async function askSolver(body){
 const result=await (await req('/solve',JSON.stringify(body))).json();
 if(!result.loops||result.dof!==0)throw Error('求解未通过。');
 return result
}
async function startSolve(){
 if(busy||D.project)return;
 const scale=$('pickScale')?.checked&&work.suggestion||st.scale;
 lock('正在提取主视图并调用 libslvs…');
 try{
  const result=await askSolver({input:prepareInput(scale)});
  st.solution=result;st.skScale=scale;st.stamp=sketchStamp();st.suspend=false;
  st.dirty=true;st.past=[];st.skError='';st.skSize=null;st.noDims=false;go(5)
 }catch(e){fail(e.message)}
 finally{lock('')}
}
async function solveValues(values,undo=false){
 if(busy||!activeSketch())return;
 const last=st.solution.values,scroll=$('panel').scrollTop;
 lock('libslvs 正在更新约束…');
 try{
  const r=await askSolver({...projectData(),values});
  if(undo)st.past.pop();else{st.past.push(last);if(st.past.length>50)st.past.shift()}
  st.solution=r;st.dirty=true;st.skError='';setView(0);fit()
 }catch(e){st.skError=e.message;toast('求解失败，保留上次有效几何')}
 finally{lock('');panel();$('panel').scrollTop=scroll}
}
function changeValue(i,n){
 const key=st.solution.model.params[i][0];
 if(!Number.isFinite(n)||n<=0){st.skError='输入必须是正数。';panel();return}
 if(n!==st.solution.values[key])solveValues({...st.solution.values,[key]:n})
}
function toggleSolve(v){
 if(D.project)return;
 st.suspend=!v;st.skError='';if(v)go(5);else{setView(0);panel();fit()}
}
async function loadSketch(file,record){
 if(file.size>3000000)return fail('工程文件过大。');
 lock('读取参数工程并重新求解…');
 try{
  const obj=JSON.parse(await file.text());
  if(obj.format!=='cadflow.slvs/1'||!obj.model||!obj.values||!(obj.scale>0&&obj.scale<=10000))throw Error('请选择 CADFlow 参数工程。');
  const saved=record?.state?.states[0];
  const solved=await askSolver({model:saved?.solution.model||obj.model,values:saved?.solution.values||obj.values});
  if(!await leaveProject())return;
  await attachProject(file,record);
  endPicking();showSimple(record?.state?.simple??preferences.auto);const scale=solved.model.kind==='design'?solved.model.plan.scale:+obj.scale;
  const vs=solved.output?[[0,0],[Math.max(1,...solved.output.shapes.flatMap(s=>s[2].map(p=>p[0])),...solved.output.circles.map(c=>c[1]+c[3]/2)),solved.output.height]]:solved.loops.flat(),w=Math.max(...vs.map(p=>p[0]))/scale,h=Math.max(...vs.map(p=>p[1]))/scale;
  D={project:true,page:0,n:1,w,h,image:'',layers:[],paths:0,arrows:[],lines:[],circles:[],texts:[],paper:new Map(),dwg:solved.dwg};
  $('savedExport').hidden=true;docFile=file;st={scale,edits:{},dims:[],eps:.1,min:0,enabled:[],skScale:scale,past:[],...saved,solution:solved};
  states={0:st};st.stamp=sketchStamp();work=null;sel=selG=selM=-1;
  $('app').classList.remove('start');$('app').classList.add('project');$('welcome').hidden=true;$('page').hidden=true;
  cam={};rebuild();go(record?.state?.step??5)
 }catch(e){fail(e.message)}
 finally{lock('')}
}
function solutionSummary(){
 const r=st.solution;
 return r.loops.length+' 条闭合轮廓 · '+r.arcs+' 段圆弧 · '+r.holes.length+' 个圆'
}
function solverPane(old){
 if(!activeSketch()){
  const resume=st.solution&&st.stamp===sketchStamp();
  return head('约束求解','全图使用已绑定的尺寸。主视图模板单独推断模型参数。')+
  '<div class="solveBody">'+graphIntro()+'<div class="solveIntro"><div class="row spread"><b>主视图模板 · libslvs</b>'+chip('本机运行','b')+'</div><p>支持居中孔槽的圆角板、矩形孔阵列，以及部分直线和圆弧相切的闭合轮廓。</p>'+
  lab('当前倍率',fmt(st.scale,6))+
  (work.suggestion&&Math.abs(st.scale-work.suggestion)>.001?'<label class="option"><input type="checkbox" id="pickScale" '+(st.scale===1?'checked':'')+'>按 '+work.scaleCount+' 组尺寸采用倍率 '+work.suggestion+'</label>':'')+
  '<button class="btn blue fill" onclick="startSolve()">'+ic('scan-line')+'识别并求解主视图</button>'+
  (resume?'<button class="btn fill" onclick="toggleSolve(true)">恢复上次求解</button>':st.solution?note('输入已改变，请重新求解。','warning'):'')+
  '<p>将尝试合并邻近端点并拟合分段圆。求解在副本中进行，原图可随时切回。请复核推定参数。</p></div></div>'+old
 }
 const r=st.solution;
 return head(esc(r.model.name),'libslvs · '+solutionSummary())+'<div class="solveBody">'+
 '<div class="solveReport"><b>已求解</b><span>子系统自由度 '+r.dof+'</span><span>相切点 '+r.contacts+'</span></div>'+
 '<div class="small">倍率 '+fmt(st.skScale,6)+' · '+r.count+' 条显式约束<br>'+esc(r.model.desc)+'</div>'+graphReport(r)+designReport(r)+
 (st.skError?note(esc(st.skError)+' 已回退。','warning'):'')+
 '<div class="row spread"><b>驱动参数 · mm / 数量</b><button class="link" onclick="solveValues(st.past.at(-1),true)" '+(!st.past.length?'disabled':'')+'>撤销</button></div>'+
 '<div class="skFields">'+r.model.params.map(([k,t,v,src],i)=>'<label class="skRow"><span>'+esc(t)+'<small class="'+(src.startsWith('标注')?'read':'estimate')+'">'+(r.values[k]!==v?'已修改 · ':'')+esc(src)+'</small></span><input class="edit" aria-label="'+esc(t)+'" type="number" step="any" min=".0001" value="'+Number(r.values[k])+'" onchange="changeValue('+i+',this.valueAsNumber)"></label>').join('')+'</div>'+
 '<div class="row spread"><button class="link" onclick="solveValues({})">还原初始参数</button><button class="link" onclick="output(&quot;json&quot;)">保存工程</button></div>'+
 '<label class="option"><input type="checkbox" onchange="st.noDims=!this.checked;fit()" '+(!st.noDims?'checked':'')+'>显示并导出普通尺寸</label>'+
 '<div class="small">蓝色为整圆。标注位置为示意。求解自由度仅对应已建模部分。</div>'+
 (!D.project?'<button class="btn fill" onclick="toggleSolve(false)">切回原始选区</button>':'')+'</div>'
}
function solvedExportPane(){
 return head('标注与导出',esc(st.solution.model.name))+'<div class="solveBody"><div class="solveReport"><b>已求解</b><span>'+st.solution.arcs+' 圆弧</span><span>'+st.solution.holes.length+' 整圆</span></div>'+graphReport(st.solution)+
 '<div class="small">'+solutionSummary()+'<br>'+st.solution.dims.length+' 项可导出标注。</div>'+
 '<div class="solveIntro">'+outputOptions()+lab('字高 mm',input(fmt(skSize(),3),'st.skSize=Math.min(100,Math.max(.1,this.valueAsNumber||1));panel();fit()','标注字高'))+'</div>'+
 '<button class="btn fill" onclick="go(5)">返回修改参数</button>'+note('DXF 和 DWG 中为普通标注。请另存工程 JSON，以保留可编辑的参数。')+'</div>'
}
function outputOptions(){
 return '<div class="skOptions">'+(activeSketch()?'<label class="option"><input type="checkbox" '+(!st.noDims?'checked':'')+' onchange="st.noDims=!this.checked;panel();fit()">包含原生尺寸标注</label>':'<label class="option"><input type="checkbox" '+(!st.noNative?'checked':'')+' onchange="st.noNative=!this.checked;panel();draw();if($(\'dialog\').open)downloads()">包含原生尺寸标注</label>')+'<label class="option"><input type="checkbox" '+(st.poly?'checked':'')+' onchange="st.poly=this.checked;panel()">用带圆弧段的多段线保存轮廓</label><div class="small">默认写入独立 LINE / ARC / CIRCLE。</div></div>'
}
function skSize(){
 if(st.solution.output)return st.skSize||st.solution.output.size;
 const vs=st.solution.loops.flat(),x=vs.map(p=>p[0]),y=vs.map(p=>p[1]);
 return st.skSize||Math.max(.45,Math.min(4,Math.max(Math.max(...x)-Math.min(...x),Math.max(...y)-Math.min(...y))/32))
}
function solutionBounds(){
 if(st.solution.output)return graphBounds();
 const a=st.solution.loops.flat(),xs=a.map(p=>p[0]),ys=a.map(p=>p[1]);
 if(!st.noDims)for(const [k,p,q,o] of st.solution.dims){if(k==='X')ys.push(o);if(k==='Y')xs.push(o)}
 let r=skSize()*(st.noDims?2:5);
 return [Math.min(...xs)-r,Math.min(...ys)-r,Math.max(...xs)+r,Math.max(...ys)+r].map(n=>n/st.skScale)
}
function solvedGraphic(m){
 if(st.solution.output)return graphGraphic();
 const r=st.solution,scale=st.skScale,z=skSize(),c='#ff00ff';let g='';
 const pt=p=>p.slice(0,2);
 const label=(p,t,a=0)=>textSVG(p[0],p[1],t,c,z,a);
 for(const loop of r.loops)loop.forEach((p,i)=>{
  let q=loop[(i+1)%loop.length];g+=path('M'+pt(p)+seg(p,q,p[2]),p[2]?'#ffb958':'#4fdfcb',1.85)
 });
 for(let p of r.holes)g+=circle(p,p[2]/2,'#86b9ff',1.6);
 if(!st.noDims)for(const [k,p,q,o] of r.dims){
  if(k==='X'||k==='Y'){
   const j=+(k==='Y'),u=j?[o,p[1]]:[p[0],o],v=j?[o,q[1]]:[q[0],o],t=mid(u,v);
   t[1-j]-=z*.35;
   g+=line(p,u,c,.7)+line(q,v,c,.7)+line(u,v,c,1)+label(t,fmt(Math.abs(p[j]-q[j]),4),j?-90:0);
   for(const b of [u,v])g+=circle(b,z*.1,c,1,c)
  }else if(k==='D'){
   const [x,y,d]=r.holes[p],a=q%2?-2.36:-.78,e=[x+Math.cos(a)*d/2,y+Math.sin(a)*d/2],t=[x+Math.cos(a)*(d/2+3.2*z),y+Math.sin(a)*(d/2+3.2*z)];
   g+=line(e,t,c,1)+label([t[0],t[1]-.15*z],'Ø'+fmt(d,3))
  }else if(k==='R'){
   let v=r.loops[p],a=v[q],b=v[(q+1)%v.length],t=a[2],d=dist(a,b),e=mid(a,b),u=[(b[1]-a[1])/d*Math.sign(t),(a[0]-b[0])/d*Math.sign(t)];
   e=e.map((x,i)=>x+u[i]*d*Math.abs(t)/2);
   const y=e.map((x,i)=>x+u[i]*z*3.25);
   g+=line(e,y,c,1)+label([y[0],y[1]-.2*z],'R'+fmt(d*(1+t*t)/(4*Math.abs(t)),3))
  }
 }
 return '<g transform="scale('+1/scale+')">'+g+'</g>'
}
