'use strict';

// Phase 1: authenticated owner-only cloud pilot. No payment or AI secrets.
let cloudMode = false, accountClient = null, signedUser = null;
let accountLoading = false, authBusy = false, pendingSave = false, failedSave = false;
let recoveryMode = /(?:^|[&#?])type=recovery(?:&|$)/.test(location.hash + location.search);
let generation = 0;
const versions = new Map(), savedSnapshots = new Map();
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
  page='dashboard';range=30;query='';cart=[];chat=[];
  cartFields={customer:'',discount:0,method:'Cash',paidMode:'full',paid:0,channel:'POS'};
  closeModal();document.querySelector('#globalSearch').value='';
  document.querySelector('#searchResults').classList.add('hide');
}
function clearCloud(){
  cloudMode=false;signedUser=null;versions.clear();savedSnapshots.clear();
  state={active:null,workspaces:[],dark:false};resetTransient();
}
function hideApp(){appRoot.hidden=true;appRoot.inert=true;gate.classList.remove('hide')}
function showApp(){gate.classList.add('hide');appRoot.hidden=false;appRoot.inert=false;render()}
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
function authScreen(mode='login',message='',error=false){
  if(!accountClient){
    showGate('Explore the dashboard','<p class="muted">Cloud access is not configured for this deployment. You can still explore a local sample workspace.</p><button class="btn primary" data-account="demo">Explore demo</button>',message,error);
    return;
  }
  let isSignup=mode==='signup',isReset=mode==='reset';
  let form='<form id="authForm" data-mode="'+mode+'">'+(isSignup?accountInput('Your name','displayName','text','maxlength="100" autocomplete="name"'):'')+accountInput('Email address','email','email','autocomplete="email" maxlength="254"')+(isReset?'':accountInput('Password','password','password',isSignup?'autocomplete="new-password" minlength="8" maxlength="72"':'autocomplete="current-password" maxlength="72"'))+'<button class="btn primary" type="submit">'+(isSignup?'Create account':isReset?'Send reset link':'Sign in')+'</button></form>';
  showGate(isSignup?'Create your account':isReset?'Reset your password':'Sign in to your workspace',form+'<div class="account-links">'+(mode==='login'?accountAction('Create an account','signup')+accountAction('Forgot password?','reset'):accountAction('Back to sign in','login'))+'</div><button class="btn" type="button" data-account="demo">Explore sample demo</button><p class="sub">Cloud access is a test pilot. Use sample data only; no real subscriptions or payments are enabled.</p>',message,error);
}
function recoveryScreen(message='',error=false){
  recoveryMode=true;
  showGate('Choose a new password','<form id="authForm" data-mode="recovery">'+accountInput('New password','password','password','autocomplete="new-password" minlength="8" maxlength="72"')+accountInput('Confirm password','confirm','password','autocomplete="new-password" minlength="8" maxlength="72"')+'<button class="btn primary" type="submit">Update password</button></form>'+accountAction('Cancel and sign out','logout'),message,error);
}
function onboardingScreen(message='',error=false){
  const options=vals=>vals.map(x=>'<option>'+esc(x)+'</option>').join('');
  showGate('Create your first business','<p class="muted">Start with a blank cloud workspace. Existing demo records stay in this browser.</p><form id="authForm" data-mode="onboarding">'+accountInput('Business name','name','text','maxlength="120"')+'<label>Industry<select class="field" name="industry" required><option value="">Select industry</option>'+options(industries)+'</select></label>'+accountInput('Country','country','text','maxlength="100"')+'<label>Currency<select class="field" name="currency" required><option value="">Select currency</option>'+options(currencies)+'</select></label><button class="btn primary" type="submit">Create workspace</button></form>'+accountAction('Sign out','logout'),message,error);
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
  syncGate.innerHTML='<div class="account-card"><h2>'+esc(title)+'</h2><p class="muted">'+esc(message)+'</p>'+(failed?'<div class="actions"><button class="btn primary" data-sync="export">Download unsaved workspace copy</button><button class="btn" data-sync="reload">Reload cloud records (discard local edits)</button></div>':'')+'</div>';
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
  const activeGeneration=generation;
  pendingSave=true;showSync('Saving workspace','Please wait while Supabase confirms your changes.');
  try{
    let rev;
    if(!versions.has(w.id))rev=await createCloudWorkspace(w,s);
    else{
      const expected=versions.get(w.id);
      const {data,error}=await accountClient.rpc('bf_save_workspace',{...rpcArgs(w,s),p_expected_revision:expected});
      if(error)throw error;
      rev=Number(data);
      if(rev!==expected+1)throw Error('Save version could not be verified.');
    }
    if(generation!==activeGeneration)return false;
    versions.set(w.id,rev);savedSnapshots.set(w.id,serialized);pendingSave=false;closeSync();
    toast(message+' · saved to cloud');return true;
  }catch(e){
    if(generation!==activeGeneration)return false;
    pendingSave=false;failedSave=true;
    showSync('Cloud save not confirmed',String(e.message||'Network or database error.')+' Your changes remain in this tab. Export a copy before reloading. If another device saved first, reload and re-enter the change.',true);
    return false;
  }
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
    signedUser=auth.user;
    const {error:profileError}=await accountClient.from('profiles').upsert({id:signedUser.id,display_name:String(signedUser.user_metadata?.display_name||'').slice(0,100)},{onConflict:'id',ignoreDuplicates:true});
    if(profileError)throw profileError;
    const {data,error}=await accountClient.from('workspaces').select('id,name,industry,country,currency,workspace_data(payload,revision)').eq('created_by',signedUser.id).order('created_at',{ascending:true});
    if(error)throw error;
    if(generation!==activeGeneration)return;
    const workspaces=(data||[]).map(normalizeWorkspace);
    state={active:workspaces[0]?.id||null,workspaces,dark:false};accountLoading=false;
    if(!workspaces.length){onboardingScreen();return}
    cloudMode=true;resetTransient();showApp();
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
    generation++;clearCloud();recoveryMode=false;failedSave=false;closeSync();authScreen('login','Signed out.');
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
  else authScreen(type);
});
gate.addEventListener('submit',submitAccount);
syncGate.addEventListener('click',event=>{
  const action=event.target.closest('[data-sync]')?.dataset.sync;
  if(action==='export')download('businessflow-unsaved-test-workspaces.json',JSON.stringify(state.workspaces,null,2),'application/json');
  if(action==='reload'){if(confirm('Discard changes in this tab and reload the saved cloud records?')) location.reload()}
});
accountButton.addEventListener('click',async ()=>{
  if(cloudMode){ if(confirm('Sign out of BusinessFlow 360 AI?'))await signOut() }
  else authScreen('login');
});
actions.reloadCloud=()=>{if(cloudMode&&!pendingSave&&!failedSave)loadCloud()};
const renderOriginal=render;
render=function(){
  renderOriginal();
  document.querySelector('#workspaceMode').textContent=cloudMode?'Cloud test workspace':'Local demo workspace';
  accountButton.textContent=cloudMode?'Sign out':'Sign in';
  document.querySelector('#ownerLabel').textContent=cloudMode?'Business owner':'Demo owner';
  document.querySelector('#roleLabel').textContent=cloudMode?'Signed in · pilot':'Local demo';
};
window.addEventListener('beforeunload',e=>{if(pendingSave||failedSave){e.preventDefault();e.returnValue=''}});
async function boot(){
  const c=window.BUSINESSFLOW_CONFIG||{};
  if(!c.url||!c.publishableKey||typeof window.createBusinessFlowClient!=='function'){authScreen('login','Supabase configuration or SDK is not available.',true);return}
  try{
    accountClient=window.createBusinessFlowClient(c.url,c.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,flowType:'implicit'}});
    accountClient.auth.onAuthStateChange((event,session)=>{
      // Never await database or auth calls inside this SDK callback.
      if(event==='PASSWORD_RECOVERY'&&session){recoveryMode=true;setTimeout(()=>recoveryScreen(),0)}
      if ((event==='SIGNED_IN'||event==='TOKEN_REFRESHED') && signedUser && session?.user?.id && session.user.id!==signedUser.id) {
        // Another tab changed the session. Do not keep displaying the previous account.
        setTimeout(()=>{generation++;accountLoading=false;pendingSave=false;failedSave=false;clearCloud();closeSync();loadCloud()},0);
      }
      if(event==='SIGNED_OUT'&&!authBusy){setTimeout(()=>{generation++;accountLoading=false;pendingSave=false;failedSave=false;clearCloud();recoveryMode=false;closeSync();authScreen('login','Session ended. Sign in again.')},0)}
    });
    const {data,error}=await accountClient.auth.getSession();
    if(error)throw error;
    if(data?.session&&recoveryMode){recoveryScreen();return}
    if(data?.session){await loadCloud();return}
    recoveryMode=false;authScreen('login');
  }catch(e){recoveryMode=false;authScreen('login',String(e.message||'Could not initialize sign-in.'),true)}
}
boot();
