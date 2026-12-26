'use strict';
// A credential-bearing entry point only for the single explicitly approved final run of the isolated one-shot workflow.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync,spawn}=require('node:child_process');
const {publicKey,seal,approvalURL}=require('./phase2e-handoff.cjs');
const {createReceipt}=require('../server/phase2e-provider.cjs');
const {createSession,DB}=require('../server/phase2e-session.cjs');
const {exercise}=require('../tests/phase2e-lifecycle.cjs');
const BRANCH='refs/heads/phase-2e-integration-test';
const WORKFLOW='niranjanbangari54-coder/CRM_DASHBOARD/.github/workflows/phase-2e-real-sandbox.yml@'+BRANCH;
function guard(env){
  if(env.GITHUB_ACTIONS!=='true'||env.GITHUB_REPOSITORY!=='niranjanbangari54-coder/CRM_DASHBOARD'||
    env.GITHUB_REF!==BRANCH||env.GITHUB_WORKFLOW_REF!==WORKFLOW||env.GITHUB_EVENT_NAME!=='push'||
    env.GITHUB_RUN_NUMBER!=='3'||env.GITHUB_RUN_ATTEMPT!=='1'||!/^\d+$/.test(env.GITHUB_RUN_ID||'')||
    env.VERCEL||env.VERCEL_ENV||env.DOCKER_HOST||env.DOCKER_CONTEXT)
    throw Error('One-shot workflow guard rejected');
}
const safeEnv=()=>Object.fromEntries(Object.entries(process.env).filter(([k])=>['PATH','HOME','USER','LOGNAME','TMPDIR','TEMP','LANG','LC_ALL','DOCKER_CONFIG'].includes(k)));
const run=(cmd,args)=>execFileSync(cmd,args,{env:safeEnv(),encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:16*1024*1024});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function tunnel(port,bin){
  const child=spawn(bin,['tunnel','--url','http://127.0.0.1:'+port,'--no-autoupdate'],{env:safeEnv(),stdio:['ignore','pipe','pipe']});
  let output='',url,failed=false;
  const collect=b=>{output=(output+b.toString()).slice(-16000);url=output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0]||url;};
  child.stdout.on('data',collect);child.stderr.on('data',collect);child.on('exit',()=>failed=true);child.on('error',()=>failed=true);
  try{
    for(let i=0;i<80&&!failed;i++){
      if(url){try{const r=await fetch(url+'/health',{redirect:'error',signal:AbortSignal.timeout(5000)});
        if(r.ok&&(await r.text())==='Phase 2E webhook only. No public CRM or database.')return {child,url};
      }catch{}}
      await delay(1500);
    }
    throw Error('Tunnel health failed');
  }catch(e){child.kill();throw e;}
}
async function main(){
  // Prior runs stopped before any webhook or subscription creation. Only run #3, attempt #1 is approved.
  // The workflow additionally binds the exact final-run commit message.
  try{guard(process.env);}catch{console.error('Preflight: runner scope rejected before any PayPal request');return void(process.exitCode=1);}
  let key;
  try{key=publicKey(process.env.PHASE2E_HANDOFF_PUBLIC_KEY);}catch{console.error('Preflight: public key invalid before any PayPal request');return void(process.exitCode=1);}
  console.log('PASS: isolated final run guard and RSA public key format');
  const client=process.env.PAYPAL_SANDBOX_CLIENT_ID,secret=process.env.PAYPAL_SANDBOX_CLIENT_SECRET;
  if(!client||!secret)throw Error('Temporary environment credentials missing');
  // Never let browser, Docker or tunnel sub-processes inherit credentials.
  delete process.env.PAYPAL_SANDBOX_CLIENT_ID;delete process.env.PAYPAL_SANDBOX_CLIENT_SECRET;
  delete process.env.PHASE2E_HANDOFF_PUBLIC_KEY;
  const state=JSON.parse(run('supabase',['status','-o','json']));
  if(state.API_URL!==DB)throw Error('Unexpected database address');
  const dbs=run('docker',['ps','--format','{{.Names}}']).trim().split(/\r?\n/).filter(n=>n.startsWith('supabase_db_'));
  if(dbs.length!==1||dbs[0]!==process.env.PHASE2E_DB_CONTAINER)throw Error('Unique disposable database required');
  const bin=path.join(process.env.RUNNER_TEMP,'phase2e-cloudflared');fs.accessSync(bin,fs.constants.X_OK);
  const receipt=createReceipt(path.join(process.env.RUNNER_TEMP,'phase2e-one-attempt.json'));
  const runId=process.env.GITHUB_RUN_ID;
  const emit=(label,value)=>console.log(label+' '+seal({...value,run_id:runId},key));
  let session,proxy,complete=false,clean=true,aborted=false,stage='local setup';
  const interrupt=()=>{aborted=true;console.log('Stopping; attempting cleanup.');};
  process.on('SIGINT',interrupt);process.on('SIGTERM',interrupt);
  try{
    session=await createSession({state,receipt,client,secret});
    stage='sandbox plan preflight';await session.preflight();
    stage='temporary tunnel';proxy=await tunnel(await session.webhookListener(),bin);
    console.log('PASS: dedicated webhook tunnel health');
    emit('CLEANUP_HANDOFF',{kind:'cleanup',webhook_url:proxy.url+'/paypal-webhook',note:'Before registration: if interrupted, inspect only this exact URL.'});
    if(aborted)throw Error('Interrupted');
    stage='registered subscription lifecycle';
    await exercise({state,session,dbContainer:dbs[0],registeredURL:proxy.url+'/paypal-webhook',aborted:()=>aborted,approvalTimeout:900000,
      approve:async url=>{
        if(aborted)throw Error('Interrupted');
        const s=receipt.get();
        emit('CLEANUP_HANDOFF',{kind:'cleanup',webhook_url:s.webhook_url,webhook_id:s.webhook_id,subscription_id:s.subscription_id,note:'If interrupted, inspect only these temporary sandbox resources.'});
        emit('CHECKOUT_HANDOFF',{kind:'checkout',url:approvalURL(url)});
        console.log('Waiting up to 15 minutes for one sandbox buyer approval; do not rerun.');
      },
      prepareCancel:()=>{if(aborted)throw Error('Interrupted');}});
    complete=true;
  }catch{console.error('Stopped at '+stage+'. No new attempt will be made.');}
  finally{
    const s=receipt.get();
    if(session&&s.subscription_id&&!s.verified_cancelled){
      try{
        const sub=await session.getSubscription();
        if(sub.status!=='CANCELLED'&&!s.cancel_attempted)await session.cancel();
        await session.waitFor(async()=>((await session.getSubscription()).status==='CANCELLED'),{timeout:30000});
        receipt.set({cleanup_cancelled:true});
      }catch{clean=false;console.error('Sandbox cancellation not confirmed; use private cleanup handoff.');}
    }else if(s.subscription_attempted&&!s.subscription_id){clean=false;console.error('Checkout result uncertain; inspect sandbox dashboard, never retry.');}
    if(session&&s.webhook_id){
      try{await session.removeWebhook();console.log('PASS: temporary webhook removed and absence verified');}
      catch{clean=false;console.error('Webhook removal not confirmed; use private cleanup handoff.');}
    }else if(s.webhook_attempted){clean=false;console.error('Webhook registration uncertain; inspect only the private URL.');}
    proxy?.child.kill();await session?.close();
    receipt.set({test_complete:complete,provider_cleanup_complete:clean});
    emit('CLEANUP_HANDOFF',{kind:'cleanup',receipt:receipt.get()});
    receipt.close();
    process.off('SIGINT',interrupt);process.off('SIGTERM',interrupt);
    if(complete&&clean)console.log('PASS: genuine sandbox lifecycle, actual browser and disposable DB, simulated expiry, provider cleanup.');
    else{console.log('PHASE 2E NOT COMPLETE. Do not rerun.');process.exitCode=1;}
  }
}
module.exports={guard};
if(require.main===module)main().catch(()=>{console.error('Cloud test preflight rejected or interrupted. Do not rerun.');process.exitCode=1;});
