'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const env={};
vm.runInNewContext(fs.readFileSync('selection.js','utf8'),env);
const {areaUnion,areaFilter,areaRect}=env;
const rect=(x,y,u,v)=>areaRect([x,y],[u,v]);
const left=rect(0,0,5,10),right=rect(10,10,5,0),gap=rect(5.001,0,10,10);
const full=areaUnion([left,right]),split=areaUnion([gap,left]);
assert(full.line(0,0,10,0));
assert(full.circle([5,5,10]));
assert(full.edge([0,5,10,5,1]));
assert(!split.line(1,1,9,1));
assert(!split.circle([5,5,9]));
assert(!split.edge([0,5,10,5,1]));
assert(!areaUnion([left]).circle([3,4,6]));
const upper=areaUnion([rect(0,0,10,5)]);
assert(upper.edge([0,5,10,5,1]));
assert(!upper.edge([0,5,10,5,-1]));
assert(upper.edge([10,5,0,5,-1]));
const notch=[[0,0],[10,0],[10,10],[6,10],[6,3],[4,3],[4,10],[0,10]];
const concave=areaUnion([notch]);
assert(!concave.line(2,6,8,6));
assert(concave.line(2,3,8,3));
assert(concave.line(0,0,10,0));
assert(!concave.edge([1,3,9,3,-.7]));
assert(areaUnion([notch,rect(3.9,3,6.1,10)]).edge([1,3,9,3,-.7]));
assert(!areaUnion([rect(0,0,9.999,10)]).circle([5,5,10]));
const page={
 layers:["profile","discard"],
 lines:[[1,2,9,2,0,0],[2,2,3,3,0,0],[9,4,1,4,1,0]],linePaths:[3,4,5],lineInk:[[1],[2],[3]],
 circles:[[3,5,2,0],[5,5,4,0]],circlePaths:[10,11],
 texts:[[3,2,'OK'],[3,2,'cross']],textBoxes:[[2,1,4,3],[2,1,7,3]],
 arrows:[[[1,2],[2,2]],[[2,2],[3,3]]],arrowPaths:[3,4],paths:5
};
assert.equal(areaFilter(page,[]).lines,page.lines);
const part=areaFilter(page,[left,left,gap]);
assert.equal(part.lines.length,1);
assert.equal(part.lines[0],page.lines[1]);
assert.equal(part.lineInk[0],page.lineInk[1]);
assert.equal(part.linePaths[0],4);
assert.equal(part.circlePaths.join(),"10");
assert.equal(part.arrowPaths.join(),"4");
assert.equal(part.paths,2);
assert.equal(part.layers.join(),'profile');
assert.equal(part.texts.length,1);
assert.equal(part.texts[0][2],'OK');
assert.equal(areaFilter(page,[left,right,left]).lines.length,3);
assert.equal(page.lines.length,3);
// Revisit a page with draft polygons before any downstream processing.
const elements=new Map();
const el=id=>{
 if(!elements.has(id))elements.set(id,{classList:{add(){},toggle(){},remove(){}},setAttribute(){},removeAttribute(){}});
 return elements.get(id)
};
Object.assign(env,{$:el,$$:()=>[],states:{},preferences:{auto:true},ic:()=>'',num:String,
 D:null,st:null,drag:null,step:0,view:0,space:false,work:null,surf:el('surface'),fit(){},showSimple(){},scheduleProjectSave(){}});
const raw={...page,page:0,n:2,w:10,h:10};
env.startPicking(raw);
assert.match(el('quickBar').innerHTML,/保留整页并转换/);
vm.runInNewContext('picking.areas.push(areaRect([0,0],[5,10]));areaChanged()',env);
env.startPicking({...raw,page:1});
assert.match(el('quickBar').innerHTML,/保留整页并转换/);
env.startPicking(raw);
assert.match(el('quickBar').innerHTML,/已选 1 个区域/);
assert.equal(env.work,null);
assert.equal(env.D.owners,undefined);
env.areaRemove(true);
assert.equal(el('areaClear').disabled,true);
console.log('Selection OK: union, gaps, lasso, arcs, circles, text, references and per-page drafts');
