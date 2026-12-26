// Only compact, optional measurements leave the client. Raw loops stay local.
function designDraft(src,dsl=false){
 const drafts={}, hints={units:'纸面mm，相对图像左上角',loops:[],circles:[],texts:[],scale:work.suggestion||null};
 const f=x=>+x.toFixed(4);
 for(const [,closed,v] of work.exportShapes){
  if(!closed||v.length<2||v.length>500||hints.loops.length>=60)continue;
  const x=v.map(p=>p[0]-src.x),y=v.map(p=>p[1]-src.y),id='L'+(hints.loops.length+1);
  drafts[id]=v;
  hints.loops.push({id,bbox:[Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)].map(f),edges:v.length,arcs:v.filter(p=>p[2]).length});
 }
 for(const i of work.ids.slice(0,120)){
  const [x,y,d]=point(i);hints.circles.push([x-src.x,y-src.y,d].map(f));
 }
 for(const [x,y,t] of D.texts)if(x>=src.x&&x<=src.x+src.w&&y>=src.y&&y<=src.y+src.h&&/[0-9]/.test(t)&&t.length<=36&&hints.texts.length<100)hints.texts.push([f(x-src.x),f(y-src.y),t]);
 const references={};
 if(dsl){
  hints.dimensions=[];
  for(const m of work.matches){
   if(!Number.isFinite(m.target)||m.target<=0||!m.label||m.blocked||!m.pos||hints.dimensions.length>=100)continue;
   const [x,y]=m.pos;
   if(x<src.x||x>src.x+src.w||y<src.y||y>src.y+src.h)continue;
   const id='D'+(hints.dimensions.length+1),text=m.label.slice(0,64);
   references[id]=[m.target,text];
   hints.dimensions.push([id,m.target,text,f(x-src.x),f(y-src.y)])
  }
  hints.circles.forEach((c,i)=>references['C'+(i+1)]=c);
  hints.edges=[];
  // Index endpoints relative to the selected image, independent of CAD scale.
  for(const [,closed,v] of work.exportShapes){
   if(hints.edges.length>=16)break;
   for(let j=0;j<v.length-(closed?0:1)&&hints.edges.length<16;j++){
    const [x,y,t]=v[j],[u,b]=v[(j+1)%v.length];
    if(Math.hypot(u-x,b-y)<.4||(!t&&closed&&v.length>8))continue;
    const id=(t?'A':'E')+(hints.edges.length+1);
    if(t){
     const k=(1-t*t)/(4*t),cx=(x+u)/2-(b-y)*k,cy=(y+b)/2+(u-x)*k;
     references[id]=[cx-src.x,cy-src.y,Math.hypot(x-cx,y-cy),Math.atan2(y-cy,x-cx)*180/Math.PI,4*Math.atan(t)*180/Math.PI]
    }else references[id]=[x-src.x,y-src.y,u-src.x,b-src.y];
    hints.edges.push([id,...references[id].map(f)])
   }
  }
 }
 const tolerances=(D.owners?.diameters||[]).filter(d=>d.tol&&work.ids.includes(d.i))
  .map(d=>[...D.circles[d.i].slice(0,2),d.target,d.tol]);
 return {drafts,hints,tolerances,references};
}
// Draw the same 270-degree arc as the CAD writer, reflected for screen coordinates.
function threadPath(x,y,d){
 const r=d/2,a=-8*Math.PI/180,b=a+Math.PI*1.5;
 return 'M'+[x+r*Math.cos(a),y+r*Math.sin(a)]+'A'+[r,r,0,1,1,x+r*Math.cos(b),y+r*Math.sin(b)]
}
// Reject a new crossing edge as a unit, including gaps between separate lassos.
function checkDesignAreas(result,areas){
 if(!areas?.length)return result;
 const keep=areaUnion(areas),s=result.model.plan.scale;
 const bad=()=>{throw Error('图形跨出选区并集，请检查定位或扩大选区。')};
 for(const [,closed,v] of result.output.shapes){
  for(let i=0;i<v.length-(closed?0:1);i++){
   const [x,y,t]=v[i],[u,w]=v[(i+1)%v.length];
   if(!keep.edge([x/s,y/s,u/s,w/s,t]))bad()
  }
 }
 for(const {id,major} of result.output.threads||[]){
  const [,x,y]=result.output.circles[id];
  if(!keep.circle([x/s,y/s,major/s]))bad()
 }
 for(const [,x,y,d] of result.output.circles)if(!keep.circle([x/s,y/s,d/s]))bad();
 return result
}
function designImage(src){
 let c=src.c;
 for(;;){
  const url=c.toDataURL();
  if(url.length<=10000000)return url;
  const small=makeCanvas(Math.ceil(c.width*.8),Math.ceil(c.height*.8));
  small.getContext('2d').drawImage(c,0,0,small.width,small.height);c=small
 }
}
function designPreview(src,solution){
 const c=makeCanvas(src.c.width,src.c.height),ctx=c.getContext('2d'),scale=solution.model.plan.scale;
 ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
 ctx.scale(c.width/src.w,c.height/src.h);ctx.translate(-src.x,-src.y);ctx.scale(1/scale,1/scale);
 ctx.lineWidth=1.9*src.w*scale/c.width;
 for(const [,closed,v] of solution.output.shapes)ctx.stroke(new Path2D(chain(v,closed)));
 for(const [,x,y,d,l] of solution.output.circles){
  ctx.strokeStyle=l?'#246cdf':'#000';ctx.beginPath();ctx.arc(x,y,d/2,0,Math.PI*2);ctx.stroke()
 }
 ctx.strokeStyle='#000';ctx.lineWidth*=.5;
 for(const {id,major} of solution.output.threads||[]){
  const [,x,y]=solution.output.circles[id];
  ctx.stroke(new Path2D(threadPath(x,y,major)))
 }
 return c.toDataURL()
}
function auditReport(audit){
 if(!audit)return '';
 const lists=['probes','risks','hints','rewrites'];
 if(!lists.every(k=>Array.isArray(audit[k])&&audit[k].every(v=>typeof v==='string')))return '';
 const {probes,risks,hints,rewrites}=audit;
 if(!lists.some(k=>audit[k].length))return '';
 const summary=probes.length?'逐项增加 2% 试算 '+probes.join('、')+'。原尺寸保持不变。':'';
 return '<details'+(risks.length?' open':'')+'><summary>本机检查 · '+probes.length+' 项试算 · '+risks.length+' 项待核实</summary>'+
  [summary,...risks,...hints,...rewrites].filter(Boolean).map(s=>'<p>'+esc(s)+'</p>').join('')+'</details>'
}
function designReport(solution){
 const m=solution.model;
 if(m.kind!=='design')return '';
 const groups=new Map();
 for(const t of solution.output.threads||[]){
  const bore=t.drill?'底孔 Ø'+t.drill:t.inner_source==='table'?'默认底孔 Ø'+t.inner:'基本小径 Ø'+t.minor;
  const line=t.designation+' · 螺距 '+t.pitch+' · '+bore;
  groups.set(line,(groups.get(line)||0)+1)
 }
 const review=m.review||{},edited=m.params.some(([k,,v])=>solution.values[k]!==v);
 return '<div class="bindCard"><b>视觉重建 · '+esc(review.state||'未复核')+'</b><div class="small">'+esc(review.model||'')+
  ' · '+m.plan.ops.length+' 条指令 · '+Object.keys(m.drafts).length+' 条参考轮廓</div>'+
  [...groups].map(([line,n])=>'<p>'+n+' 孔 · '+esc(line)+'</p>').join('')+
  (edited?note('复核记录仅对应初始参数。','warning'):'')+
  auditReport(review.audit)+
  (review.findings||[]).map(t=>'<p>'+esc(t)+'</p>').join('')+
  (m.plan.features?.length?'<details><summary>特征记录 · '+m.plan.features.length+' 项 · '+m.plan.checks.length+' 项校验通过</summary><pre style="white-space:pre-wrap">'+esc(m.plan.features.map(f=>'L'+f.line+'  '+(f.name?f.name+' = ':'')+f.tool+'  ·  视图 '+f.view).join('\n'))+'</pre></details>':'')+
  (m.plan.program?'<details><summary>查看 Python 风格 DSL 源码</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(m.plan.program)+'</pre></details>':'')+
  '<details><summary>查看绘图指令与参数依据</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+
  esc(m.plan.ops.map(o=>o.tool+'  '+o.args.join('  ')).join('\n')+'\n\n'+m.plan.params.map(p=>p.key+' · '+p.name+' '+p.value+'  '+p.evidence).join('\n'))+'</pre></details></div>'
}
function retainDesign(before,after){
 if(before.audit&&after.audit){
  if(after.audit.risks.some(s=>!before.audit.risks.includes(s)))return false;
  // A nominally identical double circle can lose its depth or angle on revision.
  const details=s=>s.model.plan.ops.filter(o=>o.detail).map(o=>JSON.stringify(o.detail));
  const kept=details(after);
  for(const d of details(before)){
   const i=kept.indexOf(d);if(i<0)return false;
   kept.splice(i,1)
  }
 }
 // A new projection inferred from a side callout can duplicate threaded holes.
 const views=s=>s.model.plan.ops.filter(o=>o.tool==='view').length;
 if(views(after)>views(before)&&(after.output?.threads?.length||0)>(before.output?.threads?.length||0))return false;
 const keys=s=>(s.output?.threads||[]).map(t=>[t.major,t.pitch,t.drill].join('/'));
 const threads=keys(after);
 for(const key of keys(before)){
  const i=threads.indexOf(key);if(i<0)return false;
  threads.splice(i,1)
 }
 const values=after.model.plan.params.filter(p=>p.source==='printed').map(p=>p.value);
 for(const p of before.model.plan.params.filter(p=>p.source==='printed')){
  const i=values.indexOf(p.value);if(i<0)return false;
  values.splice(i,1)
 }
 return after.holes.length>=before.holes.length&&after.loops.length>=before.loops.length&&
  after.dims.length>=before.dims.length
}
async function launchDesign(){
 if(D.project||picking||quickJob)return;
 if(!aiEnabled())return accountMenu();
 const page=st,job=quickJob={page,controller:new AbortController(),canSkip:true};
 if(!activeSketch())setView(1);
 const valid=()=>quickJob===job&&page===st,signal=job.controller.signal;
 const check=preferences.check,withDraft=preferences.draft&&!D.raster;
 let dsl=!!preferences.dsl,fallback='';
 st.quick={};st.reviewError='';
 quickStatus(job,'视觉重建 · 读取图纸','正在连接 '+aiDestination());
 try{
  const res=await fetch('/models',{headers:accountHeaders(),signal}),models=await res.json();
  if(!valid())return;
  if(!res.ok||!models.models?.length)throw Error(models.error||'没有可用的绘图模型');
  modelNames=models.names||{};aiModels=models.models;job.model=aiModel=aiModels.includes(aiModel)?aiModel:aiModels[0];
  const src=await sourceImage();if(!valid())return;
  const {x,y,w,h}=src,original=designImage(src);
  const draft=()=>withDraft?designDraft(src,dsl):{drafts:{},hints:null};
  let {drafts,hints,tolerances=[],references={}}=draft();
  async function request(phase,previous,error,preview,audit){
   const images=preview?[original,preview]:[original];
   const r=await fetch('/design',{method:'POST',headers:accountHeaders(),signal,
    body:JSON.stringify({model:job.model,phase,dsl,paper:{w,h},images,hints,previous,error,audit})});
   const data=await r.json();
   if(!r.ok)throw Object.assign(Error(data.error||'无法读取绘图方案。'),{invalidProgram:r.status===422});
   if(!valid())throw Error('已取消');
   return data
  }
  function solve(plan){
   if(!valid())throw Error('已取消');
   quickStatus(job,'本机求解 · libslvs','检查轮廓、阵列、尺寸和选区边界');
   return askSolver({audit:dsl,model:{kind:'design',plan,frame:[x,y,w,h],height:D.h,drafts,tolerances,references}}).then(r=>checkDesignAreas(r,page.areas))
  }
  quickStatus(job,'视觉重建 · 生成参数草图',job.model+' · '+(hints?'原图与矢量参考':'仅使用选区图像'));
  let plan,result;
  async function generate(){
   plan=await request('plan');
   try{return await solve(plan)}catch(e){
    if(!valid())throw e;
    quickStatus(job,'视觉重建 · 修正绘图指令',e.message);
    plan=await request('repair',plan,e.message)
   }
   try{return await solve(plan)}catch(e){
    throw Object.assign(e,{invalidProgram:true})
   }
  }
  try{result=await generate()}catch(e){
   if(!dsl||!valid()||signal.aborted||!e.invalidProgram)throw e;
   // Keep this page's original pixels and selection, but discard all DSL state.
   dsl=false;
   fallback=e.message;
   ({drafts,hints,tolerances=[],references={}}=draft());
   quickStatus(job,'DSL 未通过校验 · 改用 JSON 重建',fallback);
   result=await generate()
  }
  if(!valid())return;
  const review={model:job.model,state:'未复核',findings:[]};
  if(check){
   quickStatus(job,'视觉复核 · 对照原图','核对视图、孔位和标注，保留通过本机校验的草图');
   try{
    if(dsl)plan={...plan,program:result.model.plan.program};
    const r=await request('check',plan,null,designPreview(src,result),result.audit);
    review.findings=r.findings;
    review.state=r.verdict==='pass'?'模型已比对':'待核实';
    if(r.verdict==='revise'&&r.replacement){
     const revised=await solve(r.replacement);
     if(retainDesign(result,revised)){result=revised;review.state='已修订，待核实'}
     else review.findings.push('修订可能遗漏尺寸、特征或引入新的联动风险，已保留初稿。')
    }
   }catch(e){review.state='保留初稿，待核实';review.findings.push(e.message)}
  }
  if(!valid())return;
  if(result.audit){
   review.audit=result.audit;
   if(result.audit.risks.length&&review.state==='模型已比对')review.state='待核实'
  }
  if(dsl&&hints?.circles?.length&&hints.circles.length<120){
   const count=result.holes.length;
   if(count<hints.circles.length){
    review.findings.push('原图含 '+hints.circles.length+' 个整圆候选，当前生成 '+count+' 个实体整圆。请核对孔位、构造圆和不同视图。');
    if(review.state==='模型已比对')review.state='待核实'
   }
  }
  if(fallback)review.findings.unshift('本页已回退到 JSON。DSL 未通过校验，原因是'+fallback);
  result.model.review=review;
  installGraph(result);st.skScale=result.model.plan.scale;st.noDims=false;
  st.quick={warning:true,message:fallback?'本页已回退到 JSON':''};setView(0);fit()
 }catch(e){
  if(!valid())return;
  st.reviewError=e.message;st.quick={warning:true,message:(fallback?'DSL 与 JSON 重建均失败':'视觉重建失败')+' · '+e.message};
  if(!hasGeometry())setView(1)
 }finally{
  if(valid()){quickJob=null;panel();draw()}
 }
}
function restartDesign(){
 if(st.dirty&&!confirm('重新绘图将替换当前参数修改，继续吗？'))return;
 launchDesign()
}
