'use strict';

// Phase 1: authenticated owner-only cloud pilot. No payment or AI secrets.
let cloudMode = false, accountClient = null, signedUser = null;
let accountLoading = false, authBusy = false, pendingSave = false, failedSave = false;
let recoveryMode = /(?:^|[&#?])type=recovery(?:&|$)/.test(location.hash + location.search);
let generation = 0, authIdentity = null;
// In-memory, tab-only operational counters; no telemetry or identifying data.
let failedAttempt=null,saveHealth=new Map();
function healthFor(id){if(!saveHealth.has(id))saveHealth.set(id,{confirmed:0,unconfirmed:0,verified:0,last_ms:null});return saveHealth.get(id)}
function equalJSON(a,b){
 if(a===b)return true;if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 const ak=Object.keys(a),bk=Object.keys(b);
 return ak.length===bk.length&&ak.every(k=>Object.hasOwn(b,k)&&equalJSON(a[k],b[k]));
}
function operationalHealth(){
 const bytes=new TextEncoder().encode(JSON.stringify(snapshot(W()).payload)).length;
 const h=cloudMode?healthFor(W().id):null;
 return card('Workspace health','Local estimates and activity in this tab only',
 '<div id="workspaceHealth"><div class="miniRow"><span>Compact JSON size (estimated)</span><strong>'+esc((bytes/1000000).toFixed(2))+' MB</strong></div>'+
 '<p class="muted">The cloud pilot enforces a 5 MB database JSON limit. Stored JSONB may be larger than this estimate.</p>'+
 (bytes>=3500000?'<p role="status" class="panelnote">Workspace is approaching the pilot storage limit. Export a backup and review capacity before adding records.</p>':'')+
 (h?'<div class="miniRow"><span>Confirmed saves</span><strong data-health="confirmed">'+h.confirmed+'</strong></div><div class="miniRow"><span>Unconfirmed save responses</span><strong data-health="unconfirmed">'+h.unconfirmed+'</strong></div><div class="miniRow"><span>Verified by read-back</span><strong data-health="verified">'+h.verified+'</strong></div><div class="miniRow"><span>Last confirmed save/check</span><strong>'+esc(h.last_ms===null?'—':h.last_ms+' ms')+'</strong></div>':'<p class="muted">Cloud save metrics are available only in a signed-in test workspace.</p>')+
 '<p class="muted">No external monitoring or analytics are connected. Counters reset when this tab reloads or signs out.</p></div>');
}

const versions = new Map(), savedSnapshots = new Map();
const billingStates = new Map(), sandboxStates = new Map(), entitlementStates = new Map();
const sandboxPrice = {starter:29900,professional:79900,business:149900};
const sandboxEnabled=()=>window.BUSINESSFLOW_CONFIG?.sandboxBilling===true;
let billingViewId = null;
const lists = ['products','customers','sales','expenses','moves','leads','suppliers','purchases','team','campaigns','workflows','tasks','audit'];
const appRoot = document.querySelector('.app');
const gate = document.querySelector('#accountGate');
const syncGate = document.querySelector('#syncGate');
const accountButton = document.querySelector('#accountButton');
const redirectURL = () => location.origin + '/';
const clone = value => JSON.parse(JSON.stringify(value));

function newWorkspaceData(fields) {
  return {...fields, demo:false, ...Object.fromEntries(lists.map(k=>[k,[]])), gateways:{}, plan:'Not active'};
}
function normalizeWorkspace(row) {
  const d = Array.isArray(row.workspace_data)?row.workspace_data[0]:row.workspace_data;
  if (!d || !Number.isInteger(Number(d.revision))) throw Error('Workspace data is missing. Run the Phase 1 SQL migration and retry.');
  const payload = d.payload || {};
  const w = newWorkspaceData({id:row.id,name:row.name,industry:row.industry||'Other',country:row.country||'',currency:row.currency||'USD'});
  for(const k of lists) {
    if (payload[k] !== undefined && !Array.isArray(payload[k])) throw Error('Invalid stored workspace data: '+k);
    if (Array.isArray(payload[k])) w[k]=payload[k];
  }
  if(payload.gateways && typeof payload.gateways==='object' && !Array.isArray(payload.gateways)) w.gateways=payload.gateways;
  versions.set(w.id, Number(d.revision));
  savedSnapshots.set(w.id, JSON.stringify(snapshot(w)));
  return w;
}
function snapshot(w) {
  // Subscription access, roles, ownership and real gateway credentials must never come from a client payload.
  const payload=Object.fromEntries(lists.map(k=>[k,Array.isArray(w[k])?w[k]:[]]));
  payload.gateways=Object.fromEntries(Object.entries(w.gateways||{}).filter(([k,v])=>['Stripe','PayPal','Razorpay','Square'].includes(k)&&typeof v==='boolean'));
  return clone({name:w.name, industry:w.industry, country:w.country, currency:w.currency, payload});
}
function resetTransient(){
  page='dashboard';range=30;query='';resetListPages();cart=[];chat=[];
  cartFields={customer:'',discount:0,method:'Cash',paidMode:'full',paid:0,channel:'POS'};
  closeModal();document.querySelector('#globalSearch').value='';
  document.querySelector('#searchResults').classList.add('hide');
}
function clearCloud(){
  cloudMode=false;signedUser=null;failedAttempt=null;saveHealth.clear();versions.clear();savedSnapshots.clear();billingStates.clear();sandboxStates.clear();entitlementStates.clear();billingViewId=null;
  state={active:null,workspaces:[],dark:false};
  // Hiding a view is not erasing it. Remove account-specific DOM, including
  // hidden search results, form drafts, prior workspace names and toast text.
  hideApp();resetTransient();setDrawer(false);closeSearch();
  for(const id of ['content','workspace','nav','searchResults','toast'])document.getElementById(id).replaceChildren();
  clearTimeout(toastTimer);document.querySelector('#toast').className='toast hide';
  document.querySelector('#workAvatar').textContent='BF';
  document.querySelector('#workType').textContent='Business workspace';
  document.querySelector('#crumb').textContent='Overview';
  document.querySelector('#ownerLabel').textContent='Business owner';
  document.querySelector('#roleLabel').textContent='Signed out';
  document.querySelector('#workspaceMode').textContent='No active workspace';
  document.querySelector('#accountButton').textContent='Sign in';
}
function endSessionView(){
  generation++;accountLoading=false;pendingSave=false;failedSave=false;
  clearCloud();recoveryMode=false;closeSync();
}
function hideApp(){appRoot.hidden=true;appRoot.inert=true;gate.classList.remove('hide')}
function showApp(){gate.classList.add('hide');gate.replaceChildren();appRoot.hidden=false;appRoot.inert=false;render()}
function showGate(title,body,message='',error=false){
  hideApp();
  gate.innerHTML='<div class="account-card"><div class="account-logo">BF</div><div><h1>BusinessFlow 360 AI</h1><p class="muted">AI DIGITAL GROWTH HUB</p></div><h2>'+esc(title)+'</h2>'+body+'<div id="accountMessage" role="status" class="account-alert '+(error?'error':'')+'">'+esc(message)+'</div></div>';
}
function setAccountMessage(message,error=false){
  const el=document.querySelector('#accountMessage');
  if(el){el.textContent=message;el.classList.toggle('error',error)}
}
const accountInput=(label,name,type='text',extra='')=>'<label>'+esc(label)+'<input class="field" name="'+name+'" type="'+type+'" required '+extra+'></label>';
const accountAction=(text,action)=>'<button class="linkbtn" type="button" data-account="'+action+'">'+esc(text)+'</button>';
// Commercial preview is an informational, credential-free view. All prices are
// proposals; the database remains authoritative for actual pilot entitlements.
const commercialPlans=Object.freeze([
  {code:'starter',label:'Starter',monthly_price_cents:2900,features:['Products, inventory and manual POS','Customer records, leads and suppliers','Expenses, invoices, reports and exports'],scope:'Owner-only pilot features'},
  {code:'professional',label:'Professional',monthly_price_cents:7900,features:['Advanced CRM and team permissions','Connected AI and marketing automation','Additional integrations'],scope:'Planned; not available'},
  {code:'business',label:'Business',monthly_price_cents:14900,features:['Multi-location operations','Advanced inventory and API access','Priority support and knowledge base'],scope:'Planned; not available'}
]);
const planPrice=p=>'USD '+(p.monthly_price_cents/100).toFixed(0);
const commercialPlanMarkup=(p,button='')=>'<article class="card priceplan commercial-plan" data-plan-code="'+esc(p.code)+'"><p class="commercial-kicker">Proposed plan</p><h2>'+esc(p.label)+'</h2><div class="big">'+esc(planPrice(p))+'<span class="commercial-period"> / month</span></div><p class="commercial-scope">'+esc(p.scope)+'</p><ul>'+p.features.map(f=>'<li>'+esc(f)+'</li>').join('')+'</ul>'+button+'</article>';
const commercialLimitations='<p class="muted">Workspace records use one selected business currency. Subscription proposals are in USD. No automatic FX conversion, regional tax compliance, live payment collection or country-specific payment eligibility is provided.</p>';
const commercialAccess='<p>For an eligible signed-in owner, the 14-day Starter pilot trial requires no payment details and ends in read-only access. In the tested entitlement design, ordinary cancellation preserves access until the verified paid-through date, then read-only access with exports. No paid subscriptions can be purchased here.</p>';
function commercialScreen(){
  if(cloudMode||signedUser||recoveryMode)return;
  hideApp();
  gate.innerHTML='<div class="commercial-shell"><header class="commercial-nav"><div class="commercial-brand"><div class="account-logo" aria-hidden="true">BF</div><span>BusinessFlow 360 AI</span></div><button type="button" class="btn" data-account="login">Back to account access</button></header>'+
  '<section class="commercial-hero"><div><p class="commercial-kicker">AI Digital Growth Hub · Test preview</p><h1 tabindex="-1">Manage your business.<br>Know your numbers.</h1><p>Bring products, stock, sales and customer records into one workspace. Explore the fictional sample business before setting up your own test workspace.</p><div class="actions"><button class="btn primary" type="button" data-account="demo">Explore demo</button>'+(accountClient?'<button class="btn" type="button" data-account="signup">Create test account</button>':'')+'</div></div><div class="commercial-workflow"><h2>One connected workflow</h2><ol><li><strong>Stock</strong><span>Track products and inventory</span></li><li><strong>Sell</strong><span>Record manual POS sales and invoices</span></li><li><strong>Follow up</strong><span>Manage customers and leads</span></li><li><strong>Review</strong><span>See reports and export records</span></li></ol></div></section>'+
  '<section class="commercial-section" aria-labelledby="commercial-prices"><h2 id="commercial-prices">Proposed monthly pricing</h2><p class="muted">Preview only. No checkout, charges or paid plan activation. Higher-tier features are planned, not included in the owner-only pilot.</p><div class="grid3 commercial-plans">'+commercialPlans.map(p=>commercialPlanMarkup(p)).join('')+'</div></section>'+
  '<section class="commercial-section commercial-info"><div class="card cardBody"><h2>International workspace setup</h2><p>Choose your business type and country. Select one record currency from '+currencies.join(', ')+'.</p>'+commercialLimitations+'</div><div class="card cardBody"><h2>Trial and access</h2>'+commercialAccess+'</div></section>'+
  '<section class="commercial-section commercial-faq"><h2>Before you get started</h2><details><summary>Can I use this with real customer data?</summary><p>No. This isolated test preview uses fictional data only. Demo records stay in this browser; a configured cloud pilot stores test account and workspace records in its test database.</p></details><details><summary>How do I keep a copy of my records?</summary><p>Use the workspace JSON backup and available CSV exports. Read-only workspaces keep existing records accessible while their account and workspace remain available.</p></details><details><summary>What about AI, payment gateways and teams?</summary><p>The demo contains local insights, manual payment records and illustrative settings. Connected AI services, live gateways and multi-user authorization are not included in this pilot.</p></details><details><summary>How do I get support?</summary><p>For this preview, report a reproducible problem to your test administrator. Include the screen, error message and steps using fictional data; never send passwords, API secrets or customer records. Commercial support channels, privacy terms and refund rules are not finalized.</p></details></section>'+
  '<footer class="commercial-footer">BusinessFlow 360 AI from AI Digital Growth Hub · Isolated test preview — not open for sale.</footer></div>';
  gate.querySelector('h1').focus();
}
function authScreen(mode='login',message='',error=false){
  if(!accountClient){
    showGate('Explore the dashboard','<p class="muted">Cloud access is not configured for this deployment. You can still explore a local sample workspace.</p><button class="btn primary" data-account="demo">Explore demo</button>'+accountAction('View plans and product overview','commercial'),message,error);
    return;
  }
  let isSignup=mode==='signup',isReset=mode==='reset';
  let form='<form id="authForm" data-mode="'+mode+'">'+(isSignup?accountInput('Your name','displayName','text','maxlength="100" autocomplete="name"'):'')+accountInput('Email address','email','email','autocomplete="email" maxlength="254"')+(isReset?'':accountInput('Password','password','password',isSignup?'autocomplete="new-password" minlength="8" maxlength="72"':'autocomplete="current-password" maxlength="72"'))+'<button class="btn primary" type="submit">'+(isSignup?'Create account':isReset?'Send reset link':'Sign in')+'</button></form>';
  showGate(isSignup?'Create your account':isReset?'Reset your password':'Sign in to your workspace',form+'<div class="account-links">'+(mode==='login'?accountAction('Create an account','signup')+accountAction('Forgot password?','reset'):accountAction('Back to sign in','login'))+'</div><button class="btn" type="button" data-account="demo">Explore sample demo</button><p class="sub">Cloud access is a test pilot. Use sample data only; no real subscriptions or payments are enabled.</p>'+accountAction('View plans and product overview','commercial'),message,error);
}
function recoveryScreen(message='',error=false){
  recoveryMode=true;
  showGate('Choose a new password','<form id="authForm" data-mode="recovery">'+accountInput('New password','password','password','autocomplete="new-password" minlength="8" maxlength="72"')+accountInput('Confirm password','confirm','password','autocomplete="new-password" minlength="8" maxlength="72"')+'<button class="btn primary" type="submit">Update password</button></form>'+accountAction('Cancel and sign out','logout'),message,error);
}
function onboardingScreen(message='',error=false){
  const options=vals=>vals.map(x=>'<option>'+esc(x)+'</option>').join('');
  showGate('Create your first business','<p class="muted">Start with a blank cloud workspace using fictional data. Existing demo records stay in this browser. Choose your record currency carefully; it locks once monetary records exist. Proposed subscription pricing is separate and in USD.</p><form id="authForm" data-mode="onboarding">'+accountInput('Business name','name','text','maxlength="120"')+'<label>Industry<select class="field" name="industry" required><option value="">Select industry</option>'+options(industries)+'</select></label>'+accountInput('Country','country','text','maxlength="100"')+'<label>Currency<select class="field" name="currency" required><option value="">Select currency</option>'+options(currencies)+'</select></label><button class="btn primary" type="submit">Create workspace</button></form>'+accountAction('Sign out','logout'),message,error);
}
function demoMode(){
  if(accountLoading||pendingSave||recoveryMode)return;
  generation++;
  clearCloud();
  try{state=JSON.parse(localStorage.getItem(storageKey)||'null')}catch{state=null}
  if(!state||!Array.isArray(state.workspaces)||!state.workspaces.length)state={active:'demo',workspaces:[seed()],dark:false};
  saveLocal();showApp();
}
function showSync(title,message,failed=false){
  syncGate.classList.remove('hide');appRoot.inert=true;
  syncGate.innerHTML='<div class="account-card"><h2>'+esc(title)+'</h2><p class="muted">'+esc(message)+'</p>'+(failed?'<div class="actions"><button class="btn primary" data-sync="export">Download unsaved workspace copy</button><button class="btn" data-sync="verify">Check saved cloud records</button><button class="btn" data-sync="reload">Reload cloud records (discard local edits)</button></div>':'')+'</div>';
}
function closeSync(){syncGate.classList.add('hide');syncGate.innerHTML='';appRoot.inert=appRoot.hidden}
function rpcArgs(w,s){return {p_workspace:w.id,p_name:s.name,p_industry:s.industry,p_country:s.country,p_currency:s.currency,p_payload:s.payload}}
async function createCloudWorkspace(w,s){
  const {data,error}=await accountClient.rpc('bf_create_workspace',rpcArgs(w,s));
  if(error)throw error;
  if(Number(data)!==1)throw Error('Unexpected create response. Reload to confirm.');
  return Number(data);
}
async function cloudSave(message='Workspace saved'){
  if(!cloudMode||!signedUser||pendingSave||failedSave)return false;
  const w=W(); if(!w)return false;
  const s=snapshot(w),serialized=JSON.stringify(s);
  if(savedSnapshots.get(w.id)===serialized)return true;
  const activeGeneration=generation,expected=versions.get(w.id)||0,started=performance.now();
  pendingSave=true;showSync('Saving workspace','Please wait while Supabase confirms your changes.');
  try{
    let rev;
    if(!versions.has(w.id))rev=await createCloudWorkspace(w,s);
    else{
      const {data,error}=await accountClient.rpc('bf_save_workspace',{...rpcArgs(w,s),p_expected_revision:expected});
      if(error)throw error;
      rev=Number(data);
      if(rev!==expected+1)throw Error('Save version could not be verified.');
    }
    if(generation!==activeGeneration)return false;
    versions.set(w.id,rev);savedSnapshots.set(w.id,serialized);pendingSave=false;failedAttempt=null;const h=healthFor(w.id);h.confirmed++;h.last_ms=Math.round(performance.now()-started);closeSync();
    void requestEntitlement(w.id);
    if(page==='settings')render();toast(message+' · saved to cloud');return true;
  }catch(e){
    if(generation!==activeGeneration)return false;
    pendingSave=false;failedSave=true;healthFor(w.id).unconfirmed++;
    failedAttempt={id:w.id,user:signedUser.id,generation:activeGeneration,expected:expected+1,s,serialized};
    const reason=e.code==='40001'?'Workspace changed in another session.':e.code==='42501'?'The server denied editing access.':'The save response could not be confirmed.';
    showSync('Cloud save not confirmed',reason+' Your changes remain in this tab. Check saved cloud records without retrying, or export a copy before reloading.',true);
    return false;
  }
}
// Read-only reconciliation: never retry a mutation whose outcome is uncertain.
async function verifyFailedSave(){
 const a=failedAttempt;if(!failedSave||pendingSave||!a||!cloudMode||signedUser?.id!==a.user||W()?.id!==a.id)return;
 pendingSave=true;showSync('Checking saved cloud records','Reading the current revision without resending the change.');
 const started=performance.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
 let confirmed=false;
 try{
  const {data,error}=await accountClient.from('workspaces').select('id,name,industry,country,currency,workspace_data(payload,revision)').eq('id',a.id).eq('created_by',a.user).abortSignal(controller.signal).single();
  if(error)throw error;
  if(generation!==a.generation||signedUser?.id!==a.user||W()?.id!==a.id)return;
  const d=Array.isArray(data.workspace_data)?data.workspace_data[0]:data.workspace_data;
  const observed={name:data.name,industry:data.industry,country:data.country,currency:data.currency,payload:d?.payload};
  confirmed=data.id===a.id&&Number(d?.revision)===a.expected&&equalJSON(observed,a.s)&&equalJSON(snapshot(W()),a.s);
  if(confirmed){
   versions.set(a.id,a.expected);savedSnapshots.set(a.id,a.serialized);failedAttempt=null;failedSave=false;pendingSave=false;
   const h=healthFor(a.id);h.confirmed++;h.verified++;h.last_ms=Math.round(performance.now()-started);
   closeSync();render();void requestEntitlement(a.id);toast('Matching saved cloud records verified · no change resent');return;
  }
 }catch{/* A failed read cannot confirm a write; keep the existing draft and gate. */}
 finally{clearTimeout(timer);}
 if(generation!==a.generation||signedUser?.id!==a.user)return;
 pendingSave=false;showSync('Cloud save not confirmed','The exact expected revision and contents could not be verified. Your draft is still here. Export it before reloading and review any newer records. No change was resent.',true);
}
async function loadCloud(){
  if(accountLoading)return;
  const activeGeneration=++generation;
  accountLoading=true;pendingSave=false;failedSave=false;closeSync();clearCloud();
  showGate('Opening your workspace','<p class="muted">Checking your account and retrieving cloud records…</p>');
  try{
    const {data:auth,error:authError}=await accountClient.auth.getUser();
    if(authError||!auth?.user)throw Error(authError?.message||'Sign in again.');
    if(generation!==activeGeneration)return;
    if(authIdentity&&authIdentity!==auth.user.id)throw Error('Session changed. Sign in again.');
    authIdentity=auth.user.id;signedUser=auth.user;
    const {error:profileError}=await accountClient.from('profiles').upsert({id:signedUser.id,display_name:String(signedUser.user_metadata?.display_name||'').slice(0,100)},{onConflict:'id',ignoreDuplicates:true});
    if(profileError)throw profileError;
    if(generation!==activeGeneration)return;
    const {data,error}=await accountClient.from('workspaces').select('id,name,industry,country,currency,workspace_data(payload,revision)').eq('created_by',signedUser.id).order('created_at',{ascending:true});
    if(error)throw error;
    if(generation!==activeGeneration)return;
    const workspaces=(data||[]).map(normalizeWorkspace);
    state={active:workspaces[0]?.id||null,workspaces,dark:false};accountLoading=false;
    if(!workspaces.length){onboardingScreen();return}
    cloudMode=true;resetTransient();
    const params=new URLSearchParams(location.search);
    if(sandboxEnabled()&&['return','cancel'].includes(params.get('paypal_sandbox'))){
      const returned=workspaces.find(x=>x.id===params.get('workspace'));
      if(returned){state.active=returned.id;page='billing';}
      // Never trust PayPal return parameters as proof of purchase.
      history.replaceState(null,'',location.pathname+location.hash);
    }
    showApp();
  }catch(e){
    if(generation===activeGeneration){
      clearCloud();
      showGate('Could not open cloud workspace','<p class="muted">Check the database migration and your connection.</p><button class="btn primary" data-account="retry">Retry</button>'+accountAction('Sign out','logout')+'<button class="btn" data-account="demo">Explore sample demo</button>',String(e.message||'Unknown error'),true);
    }
  }finally{if(generation===activeGeneration)accountLoading=false}
}
async function signOut(){
  if(pendingSave||accountLoading)return;
  authBusy=true;
  try{
    const {error}=await accountClient.auth.signOut();
    if(error)throw error;
    authIdentity=null;endSessionView();authScreen('login','Signed out.');
  }catch(e){if(appRoot.hidden)setAccountMessage(String(e.message||'Sign-out failed.'),true);else toast('Sign-out failed: '+String(e.message||'Try again.'),'error')}
  finally{authBusy=false}
}
async function submitAccount(event){
  const form=event.target;
  if(form.id!=='authForm')return;
  event.preventDefault();
  if(authBusy||accountLoading||!accountClient)return;
  const mode=form.dataset.mode, f=Object.fromEntries(new FormData(form));
  authBusy=true;form.querySelector('button[type=submit]').disabled=true;setAccountMessage('Please wait…');
  try{
    if(mode==='signup'){
      if(f.password.length<8)throw Error('Use at least 8 characters.');
      const {data,error}=await accountClient.auth.signUp({email:f.email.trim(),password:f.password,options:{emailRedirectTo:redirectURL(),data:{display_name:f.displayName.trim()}}});
      if(error)throw error;
      form.reset();
      if(data.session)await loadCloud();else authScreen('login','Check your email to confirm your account, then return here to sign in.');
    }else if(mode==='login'){
      const {error}=await accountClient.auth.signInWithPassword({email:f.email.trim(),password:f.password});
      if(error)throw error;
      form.reset();await loadCloud();
    }else if(mode==='reset'){
      const {error}=await accountClient.auth.resetPasswordForEmail(f.email.trim(),{redirectTo:redirectURL()});
      if(error)throw error;
      authScreen('login','If an eligible account exists, a reset link will be sent.');
    }else if(mode==='recovery'){
      if(!recoveryMode||f.password!==f.confirm||f.password.length<8)throw Error('Use matching passwords with at least 8 characters.');
      const {error}=await accountClient.auth.updateUser({password:f.password});
      if(error)throw error;
      recoveryMode=false;await signOut();setAccountMessage('Password updated. Sign in with your new password.');
    }else if(mode==='onboarding'){
      if(!signedUser)throw Error('Your session expired. Sign in again.');
      const w=newWorkspaceData({id:crypto.randomUUID(),name:required(f.name,'Business name required'),industry:f.industry,country:required(f.country,'Country required'),currency:f.currency});
      await createCloudWorkspace(w,snapshot(w));
      await loadCloud();
    }
  }catch(e){setAccountMessage(String(e.message||'Request failed.'),true)}
  finally{authBusy=false;form.querySelector('button[type=submit]').disabled=false}
}
gate.addEventListener('click',async event=>{
  const button=event.target.closest('[data-account]');if(!button||authBusy||accountLoading)return;
  const type=button.dataset.account;
  if(type==='demo')demoMode();
  else if(type==='logout')await signOut();
  else if(type==='retry')await loadCloud();
  else if(type==='commercial')commercialScreen();
  else authScreen(type);
});
gate.addEventListener('submit',submitAccount);
syncGate.addEventListener('click',event=>{
  const action=event.target.closest('[data-sync]')?.dataset.sync;
  if(action==='verify')void verifyFailedSave();
  if(action==='export')download('businessflow-unsaved-test-workspaces.json',JSON.stringify(state.workspaces,null,2),'application/json');
  if(action==='reload'){if(confirm('Discard changes in this tab and reload the saved cloud records?')) location.reload()}
});
accountButton.addEventListener('click',async ()=>{
  if(cloudMode){ if(confirm('Sign out of BusinessFlow 360 AI?'))await signOut() }
  else authScreen('login');
});

// Phase 2A: server-recorded Starter pilot trial; no paid access or checkout.
const validBillingStates = ['not_started','trialing','expired','used_elsewhere'];
function billingStatusMarkup(result) {
  const labels={not_started:'No trial started',trialing:'Trial active',expired:'Trial expired',used_elsewhere:'Trial used on another workspace'};
  const expiry=result.expires_at?new Date(result.expires_at).toLocaleString():'';
  const days=result.status==='trialing'?Math.max(0,Math.ceil((Date.parse(result.expires_at)-Date.parse(result.server_now))/86400000)):0;
  const detail={
    not_started:'Start a 14-day Starter pilot trial for this workspace. No payment details required.',
    trialing:days+' day'+(days===1?'':'s')+' remaining when last checked. Ends '+expiry+'.',
    expired:'Your trial ended '+expiry+'. Your records remain available in read-only mode.',
    used_elsewhere:'This account has already used its one pilot trial.'
  };
  return '<section class="card cardBody" style="margin-bottom:16px"><div class="actions">'+badge(labels[result.status],result.status==='trialing'?'green':'neutral')+'</div><h2 class="sectionTitle" style="margin-top:8px">Starter pilot trial</h2><p class="muted">'+esc(detail[result.status])+'</p></section>';
}
function sandboxMarkup(){
  if(!sandboxEnabled())return '';
  const entry=sandboxStates.get(W().id),row=entry?.checkout;
  let body='<p class="muted">Checking isolated sandbox billing…</p>';
  if(entry?.error)body='<p class="muted">Sandbox unavailable. '+esc(entry.error)+'</p>'+act('Retry status','sandboxStatus');
  else if(entry&&!entry.loading){
    if(!row)body='<p class="muted">Choose a monthly or one-time test checkout below.</p>';
    else{
      const labels={pending:'Waiting for payment evidence',confirmed:'Test payment confirmed',review:'Requires manual review'};
      body='<strong>'+esc(labels[row.status]||'Check status')+'</strong><p class="muted">'+esc(row.plan+' · '+row.billing_mode.replace('_',' ')+' · USD '+(row.amount_cents/100).toFixed(2))+'</p>';
      if(row.status==='pending'){
        if(row.approval_url)body+=act('Open PayPal sandbox','sandboxOpen');
        else body+=act('Retry same checkout','sandboxCreate',row.plan+':'+row.billing_mode);
        body+=row.billing_mode==='one_time'?act('Verify & capture test order','sandboxCapture'):act('Verify subscription payment','sandboxReconcile');
      }
      body+=act('Refresh evidence','sandboxReconcile');
    }
  }
  return '<section class="card cardBody" style="margin-bottom:16px"><h2 class="sectionTitle">PayPal sandbox checkout</h2><p class="muted">Test funds only. No paid CRM features are activated. One checkout per test workspace; changes and refunds require review.</p>'+body+'</section>';
}
function sandboxPlanButtons(p){
  const entry=sandboxStates.get(W().id);
  if(!sandboxEnabled()||!entry||entry.loading||entry.error||entry.checkout)return '';
  return '<p class="muted">USD '+(sandboxPrice[p.code]/100).toFixed(0)+' one-time (sandbox)</p><div class="actions">'+
    act('Test monthly','sandboxCreate',p.code+':monthly')+act('Test one-time','sandboxCreate',p.code+':one_time')+'</div>';
}
async function sandboxRequest(action='status',planMode){
  if(!sandboxEnabled()||!cloudMode||!signedUser||page!=='billing'||pendingSave||failedSave)return;
  const id=W().id,g=generation,prior=sandboxStates.get(id);
  if(prior?.loading)return;
  const body={workspace_id:id};
  if(action==='checkout'){
    const [plan,mode]=String(planMode).split(':');
    if(!Object.hasOwn(sandboxPrice,plan)||!['monthly','one_time'].includes(mode))return;
    if(!confirm('Create a PayPal sandbox '+mode.replace('_',' ')+' test checkout? Use only a sandbox buyer. No real funds are charged.'))return;
    body.plan=plan;body.billing_mode=mode;
  }
  if(action==='capture'&&!confirm('Capture the approved SANDBOX order using test funds?'))return;
  sandboxStates.set(id,{...prior,loading:true,error:null});render();
  try{
    const {data,error}=await accountClient.auth.getSession();
    if(error||!data?.session?.access_token)throw Error('Sign in again.');
    const res=await fetch('/api/paypal-sandbox?action='+encodeURIComponent(action),{method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},body:JSON.stringify(body)});
    const result=await res.json();
    if(!res.ok||result.sandbox!==true)throw Error(result.error||'Sandbox service unavailable.');
    if(g!==generation||!cloudMode)return;
    sandboxStates.set(id,{checkout:result.checkout});
  }catch(e){
    if(g!==generation||!cloudMode)return;
    sandboxStates.set(id,{...prior,loading:false,error:String(e.message||'Try again.')});
  }
  if(page==='billing'&&W().id===id)render();
}
actions.sandboxStatus=()=>sandboxRequest();
actions.sandboxCreate=value=>sandboxRequest('checkout',value);
actions.sandboxCapture=()=>sandboxRequest('capture');
actions.sandboxReconcile=()=>sandboxRequest('reconcile');
actions.sandboxOpen=()=>{
  if(!sandboxEnabled()||!cloudMode||pendingSave||failedSave)return;
  const row=sandboxStates.get(W().id)?.checkout;
  try{
    const target=new URL(row?.approval_url);
    if(row?.status==='pending'&&target.origin==='https://www.sandbox.paypal.com'&&!target.username&&!target.password)location.assign(target.href);
  }catch{toast('Sandbox approval link unavailable.','error');}
};
pages.billing=()=>{
  if(!cloudMode)return head('Subscription plans','Proposed USD monthly pricing · Demo only. Checkout disabled.')+'<div class="panelnote" style="margin-bottom:16px">No paid plan activation or commercial feature limits. Higher-tier features are planned.</div><div class="grid3">'+commercialPlans.map(p=>commercialPlanMarkup(p)).join('')+'</div><div class="card cardBody" style="margin-top:16px">'+commercialLimitations+commercialAccess+'</div>';
  const entry=billingStates.get(W().id);
  const header=head('Subscription plans','USD monthly pricing · Local sandbox only. Checkout disabled.',act('Refresh status','refreshBilling'));
  const note='<div class="panelnote" style="margin-bottom:16px">Monthly test entitlement and trial access are enforced by the local database. Team limits, plan-specific features, one-time access and real checkout are not enabled. Read-only workspaces retain existing records and exports.</div>';
  if(!entry||entry.loading)return header+note+'<div class="card cardBody" role="status">Checking subscription status…</div>';
  if(entry.error)return header+note+'<div class="card cardBody" role="status"><strong>Subscription status unavailable.</strong><p class="muted">Refresh status or contact the administrator to confirm the Phase 2 database migration.</p></div>';
  const result=entry.result;
  return header+note+billingStatusMarkup(result)+sandboxMarkup()+'<div class="grid3">'+commercialPlans.map(p=>{
    const trialAllowed=['not_started','pending'].includes(entitlementStates.get(W().id)?.result?.state);
    const trialButton=p.code==='starter'&&result.status==='not_started'&&trialAllowed
      ?'<button class="btn primary" data-action="startPilotTrial">Start 14-day pilot trial</button>'
      :'<button class="btn small" disabled>Paid billing not connected</button>';
    return commercialPlanMarkup(p,trialButton+sandboxPlanButtons(p));
  }).join('')+'</div><div class="card cardBody" style="margin-top:16px">'+commercialLimitations+commercialAccess+'</div>';

};
function validBillingResponse(data) {
  if(!data||data.mode!=='pilot'||!validBillingStates.includes(data.status)||!Array.isArray(data.plans)||data.plans.length!==3||!Number.isFinite(Date.parse(data.server_now)))return false;
  if(new Set(data.plans.map(p=>p?.code)).size!==3||!data.plans.every(p=>p&&p.currency==='USD'&&commercialPlans.some(c=>p.code===c.code&&p.label===c.label&&p.monthly_price_cents===c.monthly_price_cents)))return false;
  if(['trialing','expired'].includes(data.status)&&(!Number.isFinite(Date.parse(data.started_at))||!Number.isFinite(Date.parse(data.expires_at))))return false;
  return true;
}
async function requestBilling(start=false){
  if(!cloudMode||!signedUser||pendingSave||failedSave||page!=='billing')return;
  const workspaceId=W().id, g=generation;
  const prior=billingStates.get(workspaceId);
  if(prior?.loading)return;
  if(start&&prior?.result?.status!=='not_started')return;
  if(start&&!confirm('Start the one 14-day Starter pilot trial for this business? There are no charges.'))return;
  billingStates.set(workspaceId,{loading:true});
  render();
  try{
    const {data,error}=await accountClient.rpc(start?'bf_start_subscription_trial':'bf_subscription_status',{p_workspace:workspaceId});
    if(g!==generation||!cloudMode)return;
    if(error||!validBillingResponse(data))throw Error('Subscription status unavailable');
    billingStates.set(workspaceId,{result:data});
    if(start)await requestEntitlement(workspaceId);
    if(g!==generation||!cloudMode)return;
    if(page==='billing'&&W().id===workspaceId){render();if(start&&data.status==='trialing')toast('Pilot trial confirmed by database');}
  }catch{
    if(g!==generation||!cloudMode)return;
    billingStates.set(workspaceId,{error:true});
    if(page==='billing'&&W().id===workspaceId){render();if(start)toast('Trial not confirmed. Refresh status before retrying.','error');}
  }
}
actions.refreshBilling=()=>requestBilling();
actions.startPilotTrial=()=>requestBilling(true);

actions.reloadCloud=()=>{if(cloudMode&&!pendingSave&&!failedSave)loadCloud()};
// Phase 2D: UI is a convenience layer; the DB write RPC enforces access.
const readOnlyActions=new Set(['menu','closeMenu','mobileSearch','theme','closeModal','overlayClose','newWorkspace','goInvoices','goDashboard',
  'invoiceView','printInvoice','backup','audit','exportProducts','exportSales','exportCustomers','exportExpenses',
  'refreshBilling','startPilotTrial','reloadCloud','refreshEntitlement']);
const phase2D=()=>window.BUSINESSFLOW_CONFIG?.sandboxEntitlements===true;
const guarded=()=>cloudMode&&phase2D();
const validEntitlementStates=new Set(['not_started','pending','trialing','trial_expired','used_elsewhere',
  'paid','paid_expired','cancelled_paid','cancelled_expired','review','unsupported_payment']);
function entitlementWritable(){
  if(!guarded())return true;
  const e=entitlementStates.get(W()?.id);
  return !!(e?.result?.can_write&&performance.now()<e.deadline);
}
function applyEntitlementUI(){
  if(!guarded()||!W())return;
  const e=entitlementStates.get(W().id),r=e?.result,writable=entitlementWritable();
  const labels={not_started:'Start a trial to edit',pending:'Awaiting verified payment',trialing:'Trial access',
    trial_expired:'Trial expired',used_elsewhere:'Trial used on another workspace',paid:'Paid access',
    paid_expired:'Paid period expired',cancelled_paid:'Cancelled — paid access continues',
    cancelled_expired:'Cancelled — paid period ended',review:'Payment needs review',unsupported_payment:'One-time entitlements not enabled'};
  const label=e?.error?'Access check unavailable':labels[r?.state]||'Checking access';
  let banner=document.querySelector('#entitlementBanner');
  if(!banner){
    banner=document.createElement('div');banner.id='entitlementBanner';banner.className='panelnote';
    banner.style.marginBottom='16px';banner.setAttribute('role','status');
    document.querySelector('#content').prepend(banner);
  }
  const date=r?.access_until?new Date(r.access_until).toLocaleString():null;
  const description=label+(date?' · '+(writable?'Access until ':'Period ends ')+date:'')+
    ' · '+(writable?'Editing enabled':'Read-only: view and export saved records.');
  banner.innerHTML='<strong>'+esc(description)+'</strong> '+act('Refresh access','refreshEntitlement')+
    (page!=='billing'&&!writable?' <button class="btn small" data-page="billing">Subscription plans</button>':'');
  document.querySelector('#roleLabel').textContent=writable?'Sandbox · edit access':'Sandbox · read-only';
  // Disable existing write buttons and mutation inputs; restore only those we disabled.
  for(const el of document.querySelectorAll('#content [data-action],#modalRoot [data-action],#searchResults [data-action],[data-question],select[data-lead],#cartPanel input,#cartPanel select,#askForm input,#askForm button,#modalForm button[type=submit]')){
    const canUse=(el.dataset.action&&readOnlyActions.has(el.dataset.action))||
      (el.closest('#modalForm')?.dataset.blankWorkspace==='true');
    if(!writable&&!canUse&&!el.disabled){el.disabled=true;el.dataset.entitlementDisabled='true';}
    else if(writable&&el.dataset.entitlementDisabled==='true'){el.disabled=false;delete el.dataset.entitlementDisabled;}
  }
}
async function requestEntitlement(id=W()?.id){
  if(!guarded()||!signedUser||!id||pendingSave||failedSave||!versions.has(id))return;
  const previous=entitlementStates.get(id);
  if(previous?.loading)return;
  const g=generation,start=performance.now();
  entitlementStates.set(id,{...previous,loading:true});
  try{
    const {data,error}=await accountClient.rpc('bf_workspace_entitlement',{p_workspace:id});
    if(g!==generation||!guarded())return;
    const now=Date.parse(data?.server_now),until=Date.parse(data?.access_until);
    if(error||data?.mode!=='sandbox_entitlements'||!validEntitlementStates.has(data.state)||
       typeof data.can_write!=='boolean'||!Number.isFinite(now)||
       (data.can_write&&(!['paid','cancelled_paid','trialing'].includes(data.state)||!Number.isFinite(until)||until<=now)))throw Error('Invalid access response');
    entitlementStates.set(id,{result:data,deadline:start+Math.max(0,until-now)});
  }catch{
    if(g!==generation||!guarded())return;
    entitlementStates.set(id,{error:true});
  }
  if(W()?.id===id){
    if(page==='billing'&&previous?.result?.state!==entitlementStates.get(id)?.result?.state&&billingStates.get(id)?.result)render();
    else applyEntitlementUI();
  }
}
actions.refreshEntitlement=()=>requestEntitlement();
const originalWorkspaceForm=workspaceForm;
workspaceForm=function(edit=false){
  if(edit&&guarded()&&!entitlementWritable()){toast('Workspace is read-only.','error');return;}
  originalWorkspaceForm(edit);
  if(!edit&&guarded())document.querySelector('#modalForm')?.setAttribute('data-blank-workspace','true');
  if(guarded())applyEntitlementUI();
};
// Capture before the original delegated handlers. Prevent editing even if a
// previously opened form or dynamically inserted button is still visible.
for(const type of ['click','submit','change']){
  document.addEventListener(type,event=>{
    if(!guarded()||entitlementWritable())return;
    const el=event.target;
    const button=el.closest('[data-action],[data-question]');
    const denied=(type==='click'&&button&&!readOnlyActions.has(button.dataset.action))||
      (type==='submit'&&((el.id==='modalForm'&&el.dataset.blankWorkspace!=='true')||el.id==='askForm'))||
      (type==='change'&&(el.matches('select[data-lead]')||el.closest('#cartPanel')));
    if(denied){event.preventDefault();event.stopImmediatePropagation();toast('Workspace is read-only. Check subscription access.','error');applyEntitlementUI();}
  },true);
}
setInterval(()=>{
  if(!guarded()||!W()||pendingSave||failedSave)return;
  // Update immediately when the last server-confirmed access deadline arrives.
  applyEntitlementUI();void requestEntitlement();
},15000);
window.addEventListener('focus',()=>{if(guarded()){applyEntitlementUI();void requestEntitlement();}});

const settingsOriginal=pages.settings;
pages.settings=()=>settingsOriginal()+'<div style="margin-top:16px">'+operationalHealth()+'</div>';
const renderOriginal=render;
render=function(){
  renderOriginal();
  document.querySelector('#workspaceMode').textContent=cloudMode?'Cloud test workspace':'Local demo workspace';
  accountButton.textContent=cloudMode?'Sign out':'Sign in';
  document.querySelector('#ownerLabel').textContent=cloudMode?'Business owner':'Demo owner';
  document.querySelector('#roleLabel').textContent=cloudMode?'Signed in · pilot':'Local demo';
  if(guarded()){applyEntitlementUI();if(!entitlementStates.has(W().id))void requestEntitlement();}
  const nextBillingView=cloudMode&&page==='billing'?W().id:null;
  if(nextBillingView!==billingViewId){
    billingViewId=nextBillingView;
    if(nextBillingView&&!billingStates.get(nextBillingView)?.loading)requestBilling();
    if(nextBillingView&&sandboxEnabled()&&!sandboxStates.get(nextBillingView)?.loading)sandboxRequest();
  }
};
window.addEventListener('beforeunload',e=>{if(pendingSave||failedSave){e.preventDefault();e.returnValue=''}});
async function boot(){
  const c=window.BUSINESSFLOW_CONFIG||{};
  if(!['http://127.0.0.1:54321','http://localhost:54321'].includes(c.url)||!c.sandboxEntitlements||!c.publishableKey||typeof window.createBusinessFlowClient!=='function'){authScreen('login','Supabase configuration or SDK is not available.',true);return}
  try{
    accountClient=window.createBusinessFlowClient(c.url,c.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,flowType:'implicit'}});
    accountClient.auth.onAuthStateChange((event,session)=>{
      // Never await database or auth calls inside this SDK callback.
      const nextId=session?.user?.id||null,previousId=authIdentity;
      if(event==='SIGNED_OUT'){
        authIdentity=null;endSessionView();authScreen('login','Session ended. Sign in again.');return;
      }
      if(nextId)authIdentity=nextId;
      if(event==='PASSWORD_RECOVERY'&&session){
        endSessionView();recoveryScreen();return;
      }
      if((event==='SIGNED_IN'||event==='TOKEN_REFRESHED')&&previousId&&nextId&&previousId!==nextId){
        // Clear synchronously even while a prior account's network request is
        // pending. Defer SDK calls until after the auth callback releases its lock.
        endSessionView();showGate('Opening your workspace','<p class="muted">Checking the new session…</p>');
        const g=generation;
        setTimeout(()=>{if(g===generation&&authIdentity===nextId)void loadCloud()},0);
      }
    });
    const {data,error}=await accountClient.auth.getSession();
    if(error)throw error;
    authIdentity=data?.session?.user?.id||null;
    if(data?.session&&recoveryMode){recoveryScreen();return}
    if(data?.session){await loadCloud();return}
    recoveryMode=false;authScreen('login');
  }catch(e){recoveryMode=false;authScreen('login',String(e.message||'Could not initialize sign-in.'),true)}
}
boot();
