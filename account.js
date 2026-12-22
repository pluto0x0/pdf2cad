'use strict';
let accountState={active:'off',accounts:[],session:''},modelNames={};
const usageLink='<a class="usageLink" target="_blank" rel="noreferrer" href="https://chatgpt.com/settings/usage">管理用量 ↗</a>';
const signInLabel='<img width="18" height="18" alt="" src="/chatgpt-logo-white.svg">Continue with ChatGPT';
const planAccount=()=>accountState.accounts.find(a=>a.id===accountState.active);
const aiEnabled=()=>accountState.active==='local'||!!planAccount()?.plan;
const aiDestination=()=>planAccount()?'ChatGPT 套餐':accountState.active==='local'?'本机 API':'仅本机处理';
function accountHeaders(){
 return {'X-CADFlow-Session':accountState.session,'X-CADFlow':'1','Content-Type':'application/json'}
}
async function accountRequest(action,key){
 const res=await fetch('/account',{method:'POST',headers:accountHeaders(),body:JSON.stringify({action,key})});
 const data=await res.json();
 if(!res.ok)throw Error(data.error||'账户操作未完成。');
 return data
}
function updateAccount(data){
 if(accountState.session!==data.session){
  diagnosticResult=null;
  cancelModelRequest();
  if(quickJob?.canSkip)skipQuick();
  else if(quickJob)quickJob.accountChanged=true;
  if(aiTask)stopReview();
  for(const page of Object.values(states))page.reviewError='';
  aiModels=['gpt-6.2-sol'];aiModel=aiModels[0];aiNetwork='';modelNames={}
 }
 accountState=data;
 const button=$('aiAccount'),first=!data.accounts.length&&data.active==='off';
 button.classList.toggle('siwcButton',first);
 button.innerHTML=first?signInLabel:ic('sparkles')+esc(aiDestination())+' ▾';
 button.onclick=first?()=>loginChatGPT():accountMenu;
 button.title=planAccount()?.label||'AI 审查账户';
 if(!D)welcomeCaption();
 else if(step===4)refreshModels()
 else if(step===6)panel();
 if($('dialog').open&&$('diagnosticPanel'))accountMenu()
}
function accountMenu(){
 const active=accountState.active;
 let html='<div class="accountBox"><h3>AI 审查来源</h3><p>启用 AI 后，自动审查会把选定范围内的图像（含隐藏图层）、局部图和候选信息发给所选服务。ChatGPT 审查使用你授权的套餐或点数。'+usageLink+'</p>';
 for(const a of accountState.accounts){
  const id=esc(a.id);
  html+='<div class="accountRow"><strong>'+esc(a.label)+(a.id===active?' · 当前':'')+'</strong>'+
   (a.plan?'<button class="link" data-pick="'+id+'">'+(a.id===active?'刷新':'使用')+'</button>':'')+
   '<button class="link" data-login="'+id+'">'+(a.signed&&!a.plan?'授权使用套餐':'重新登录')+'</button>'+
   (a.signed?'<button class="link" data-logout="'+id+'">退出</button>':'')+'</div>'
 }
 html+='<button class="btn siwcButton fill" data-login="">'+signInLabel+'</button>'+
  '<p>首次登录或添加其他账户和工作区。每台设备分别授权。</p>'+
  '<div class="accountRow"><button class="btn" data-pick="local">本机 API'+(active==='local'?' ✓':'')+'</button>'+
  '<button class="btn" data-pick="off">仅本机处理'+(active==='off'?' ✓':'')+'</button></div>'+
  '<section id="diagnosticPanel" aria-label="GPT 网络诊断"></section></div>';
 modal('审查账户',html);
 paintDiagnostic();
 for(const b of $$('#dlg [data-login]'))b.onclick=()=>loginChatGPT(b.dataset.login);
 for(const b of $$('#dlg [data-pick]'))b.onclick=()=>changeAccount('select',b.dataset.pick);
 for(const b of $$('#dlg [data-logout]'))b.onclick=()=>changeAccount('logout',b.dataset.logout)
}
async function changeAccount(action,key){
 try{
  const data=await accountRequest(action,key);
  updateAccount(data);$('dialog').close();
  if(!data.revoked)modal('已在本机退出','<p>未能确认远端撤销。可前往 ChatGPT 设置断开此应用。</p>'+usageLink);
  else toast('审查来源 · '+aiDestination())
 }catch(e){modal('切换失败','<p>'+esc(e.message)+'</p>')}
}
async function loginChatGPT(key){
 const desktop=window.cadflowDesktop;
 const tab=D&&!desktop?window.open('about:blank','_blank'):window;
 if(!tab)return toast('请允许打开 ChatGPT 登录窗口。');
 if(tab!==window)tab.opener=null;
 try{
  const data=await accountRequest('login',key);
  $('dialog').close();
  if(desktop){
   window.chrome.webview.postMessage(data.url);
   toast('请在系统浏览器完成登录，然后返回 CADFlow。');
   waitDesktopLogin()
  }else tab.location.replace(data.url)
 }catch(e){
  if(tab!==window)tab.close();
  modal('登录未开始','<p>'+esc(e.message)+'</p>')
 }
}
let loginWait;
function waitDesktopLogin(){
 clearTimeout(loginWait);
 const until=Date.now()+900000;
 async function poll(){
  try{
   const data=await accountRequest('status');
   if(data.outcome){updateAccount(data);showLoginResult(data.outcome);return}
  }catch{}
  if(Date.now()<until)loginWait=setTimeout(poll,1500);
  else toast('登录等待已超时，请重新登录。')
 }
 loginWait=setTimeout(poll,1200)
}
async function initAccount(){
 const result=new URLSearchParams(location.search).get('siwc');
 if(result)history.replaceState({},'','/');
 try{
  const session=accountState.session,data=await accountRequest('status');
  if(session!==accountState.session)return;
  updateAccount(data);
  showLoginResult(result)
 }catch(e){toast('审查账户不可用，保留本机处理。')}
}
function showLoginResult(result){
  if(result==='welcome'&&planAccount()?.plan)modal('正在使用你的 ChatGPT 套餐','<p>已连接 '+esc(planAccount()?.label)+'。AI 审查会发送图纸图像和候选信息，并消耗套餐额度或点数。可以在审查账户中切回本机处理。</p><p>'+usageLink+'</p><button class="btn blue fill" onclick="$(\'dialog\').close()">知道了</button>');
  if(result==='connected'&&planAccount()?.plan)toast('已连接 ChatGPT');
  if(result==='failed')modal('未完成登录','<p>请检查网络、账户或授权是否过期，重新发起登录。</p>');
  if(result==='denied')toast('已取消本次授权。');
  if(result==='disabled'&&planAccount()&&!planAccount().plan)modal('未授权使用套餐','<p>已登录，未启用订阅审查。可以在审查账户中重新授权。</p>');
}
window.addEventListener('focus',async()=>{
 if(quickJob||aiTask)return;
 const session=accountState.session;
 try{
  const data=await accountRequest('status');
  if(accountState.session===session&&data.session!==session)updateAccount(data)
 }catch{}
});

let diagnosticTask=null,diagnosticResult=null;
function paintDiagnostic(){
 const box=$('diagnosticPanel');
 if(!box)return;
 const enabled=aiEnabled(),running=!!diagnosticTask;
 const result=diagnosticResult?.session===accountState.session?diagnosticResult:null;
 box.innerHTML='<div class="row spread"><h3>GPT 网络诊断</h3>'+
  '<button class="btn" id="testGPT" '+(running||!enabled?'disabled':'')+'>'+ic('refresh-cw')+
  (running?'正在测试…':result?'重新测试':'测试 GPT 输出')+'</button></div>'+
  '<p>'+(enabled?'通过当前的 '+esc(aiDestination())+' 发送一条简短的文本请求，可能消耗少量额度。不会发送图纸。':'请先选择已授权的 ChatGPT 套餐或本机 API。')+'</p>'+
  '<div role="status" id="diagnosisSummary"></div>';
 $('testGPT').onclick=testGPT;
 if(running){
  $('diagnosisSummary').textContent='正在检查账户、获取模型列表并等待完整输出…';
  return
 }
 if(!result)return;
 const summary=$('diagnosisSummary');
 summary.className=result.ok?'diagnosisOK':'diagnosisError';
 summary.textContent=(result.ok?'测试通过':'测试失败')+' · '+(result.duration/1000).toFixed(2)+' 秒　'+result.summary;
 const details=document.createElement('details');
 details.open=!result.ok;
 details.innerHTML='<summary>查看诊断详情</summary><textarea readonly spellcheck="false" aria-label="网络诊断报告"></textarea>';
 const text=details.querySelector('textarea');text.value=result.report;
 const copy=document.createElement('button');
 copy.className='btn fill';copy.id='copyDiagnostic';copy.innerHTML=ic('files')+'复制诊断报告';
 copy.onclick=async()=>{
  try{
   await navigator.clipboard.writeText(result.report);
   copy.textContent='已复制诊断报告'
  }catch{
   details.open=true;text.focus();text.select();
   try{if(document.execCommand('copy')){copy.textContent='已复制诊断报告';return}}catch{}
   copy.textContent='报告已选中，请按 Ctrl + C 复制'
  }
 };
 box.append(copy,details);
 details.ontoggle=()=>{if(details.open&&$('dialog').open)details.scrollIntoView({block:'nearest'})};
 if($('dialog').open)copy.scrollIntoView({block:'nearest'})
}
async function testGPT(){
 if(diagnosticTask||!aiEnabled())return;
 const session=accountState.session,started=Date.now(),controller=new AbortController();
 diagnosticTask=controller;diagnosticResult=null;paintDiagnostic();
 const timer=setTimeout(()=>controller.abort(),75000);
 let result;
 try{
  const response=await fetch('/diagnostics',{method:'POST',headers:accountHeaders(),signal:controller.signal,
   body:JSON.stringify({model:aiModel})});
  if(!response.ok)throw Error(String(response.status));
  result=await response.json();
  if(typeof result?.report!=='string'||typeof result.ok!=='boolean'||typeof result.summary!=='string')throw Error();
 }catch(e){
  const duration=Date.now()-started;
  const status=/^[45]\d\d$/.test(e.message)?'HTTP '+e.message:'无有效响应';
  const summary=controller.signal.aborted?'测试超时，请检查网络或代理设置。':
   status==='HTTP 429'?'已有测试正在进行，请稍后重试。':'本机诊断服务不可用，请重启 CADFlow 后重试。';
  result={ok:false,duration,summary,report:['CADFlow · GPT 网络诊断',new Date().toISOString(),
   '审查来源 · '+aiDestination(),'本机工作台 /diagnostics · '+status+' · '+duration+' ms',summary].join('\n')}
 }finally{
  clearTimeout(timer);diagnosticTask=null
 }
 if(session===accountState.session)diagnosticResult={...result,session};
 paintDiagnostic()
}
