'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const app={esc:s=>s.replaceAll('<','&lt;')};
vm.createContext(app);
vm.runInContext(fs.readFileSync('design.js','utf8'),app);
const sol=()=>({
 audit:{probes:['W'],risks:[],rewrites:[],hints:[]},
 holes:[[0,0,5],[0,0,10]],loops:[],dims:[],
 model:{plan:{params:[],ops:[{tool:'circle'},{tool:'circle',detail:{kind:'counterbore',depth:7,outer:10}}]}}
});
const draft=sol(),after=sol();
assert(app.retainDesign(draft,after));
after.audit.risks.push('W 试算异常 <test>');
assert(!app.retainDesign(draft,after));
assert(app.auditReport(after.audit).includes('&lt;test>'));
assert(app.auditReport(after.audit).includes('<details open>'));
assert.equal(app.auditReport({risks:4}),'');
after.audit.risks=[];
delete after.model.plan.ops[1].detail;
assert(!app.retainDesign(draft,after));
delete draft.audit;
delete after.audit;
assert(app.retainDesign(draft,after));
