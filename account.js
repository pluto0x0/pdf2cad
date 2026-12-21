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
 else if(step===6)panel()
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
  '<button class="btn" data-pick="off">仅本机处理'+(active==='off'?' ✓':'')+'</button></div></div>';
 modal('审查账户',html);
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
