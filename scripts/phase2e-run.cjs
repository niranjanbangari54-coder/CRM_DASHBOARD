'use strict';
// Run manually on the owner's Mac only. Never run this script on CI or Vercel.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {execFileSync,spawn}=require('node:child_process');
const {createInterface}=require('node:readline/promises');
const {createReceipt}=require('../server/phase2e-provider.cjs');
const {createSession,DB}=require('../server/phase2e-session.cjs');
const {exercise}=require('../tests/phase2e-lifecycle.cjs');
const ROOT=path.resolve(__dirname,'..');
const RECEIPT=path.join(os.homedir(),'BusinessFlow_Phase2E_One_Attempt.json');
const CLI_ENV=Object.fromEntries(Object.entries(process.env).filter(([k])=>['PATH','HOME','USER','LOGNAME','TMPDIR','TEMP','LANG','LC_ALL','DOCKER_CONFIG','SYSTEMROOT'].includes(k)));
const run=(cmd,args,cwd=ROOT)=>execFileSync(cmd,args,{cwd,env:CLI_ENV,encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:16*1024*1024});
const names=()=>run('docker',['ps','-a','--format','{{.Names}}']).trim().split(/\r?\n/).filter(Boolean);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function freePort(port){
  const s=net.createServer();await new Promise((r,j)=>{s.once('error',()=>j(Error('Local port '+port+' is occupied; do not stop or reset another database')));s.listen(port,'127.0.0.1',r);});
  await new Promise(r=>s.close(r));
}
async function prompt(label,hidden=false){
  const rl=createInterface({input:process.stdin,output:process.stdout,terminal:false});
  try{
    if(hidden)execFileSync('stty',['-echo'],{stdio:['inherit','ignore','ignore']});
    return (await rl.question(label)).trim();
  }finally{
    if(hidden){execFileSync('stty',['echo'],{stdio:['inherit','ignore','ignore']});console.log();}
    rl.close();
  }
}
async function tunnel(port,cloudflared){
  const child=spawn(cloudflared,['tunnel','--url','http://127.0.0.1:'+port,'--no-autoupdate'],{env:CLI_ENV,stdio:['ignore','pipe','pipe']});
  let url,output='',failed=false;
  const capture=b=>{output=(output+b.toString()).slice(-16000);url=output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0]||url;};
  child.stdout.on('data',capture);child.stderr.on('data',capture);
  child.on('error',()=>failed=true);child.on('exit',()=>failed=true);
  try{
    const deadline=Date.now()+120000;
    while(Date.now()<deadline&&!failed){
      if(url){
        try{const r=await fetch(url+'/health',{redirect:'error',signal:AbortSignal.timeout(5000)});
          if(r.ok&&(await r.text())==='Phase 2E webhook only. No public CRM or database.')return {child,url};
        }catch{}
      }await sleep(1500);
    }
    throw Error('Dedicated webhook tunnel health could not be verified');
  }catch(e){child.kill();throw e;}
}
async function main(){
  if(process.platform!=='darwin'||!process.stdin.isTTY||process.env.CI||process.env.VERCEL||process.env.VERCEL_ENV||
     process.argv.length!==3||process.argv[2]!=='--one-approved-sandbox-test')
    throw Error('Manual Mac sandbox test only; explicit one-attempt option required.');
  if(Number(process.versions.node.split('.')[0])<22)throw Error('Node.js 22+ required');
  if(fs.existsSync(RECEIPT))throw Error('One-attempt receipt already exists. Do not delete it or start a second subscription.');
  if(process.env.DOCKER_HOST||process.env.DOCKER_CONTEXT)throw Error('Custom Docker host/context is not allowed');
  // A local Unix socket is required; no remote Docker context.
  const endpoint=JSON.parse(run('docker',['context','inspect']))[0]?.Endpoints?.docker?.Host;
  if(!endpoint?.startsWith('unix://'))throw Error('A local Docker Desktop context is required');
  run('docker',['info','--format','{{.ServerVersion}}']);run('supabase',['--version']);
  require.resolve('playwright');
  const cloudflared=path.join(os.homedir(),'Downloads','BusinessFlow_Webhook_Tunnel','cloudflared');
  fs.accessSync(cloudflared,fs.constants.X_OK);
  for(const port of [3000,54321,54322,54323,54324,54325,54326,54327,54328,54329])await freePort(port);
  const before=new Set(names());
  console.log('PHASE 2E — SANDBOX ONLY. No real funds, no production database, no deployment.');
  if(await prompt('Type START PHASE 2E to create a temporary local database: ')!=='START PHASE 2E')return;
  const client=await prompt('PayPal SANDBOX app Client ID (not Live): ',true);
  const secret=await prompt('PayPal SANDBOX app Client Secret (not Live): ',true);
  if(!client||!secret)throw Error('Sandbox app credentials required. Do not paste credentials in ChatGPT.');
  let dir,network,receipt,session,proxy,stackAttempted=false,networkCreated=false,aborted=false,complete=false;
  const interrupt=()=>{aborted=true;console.log('Stopping safely; cleanup in progress. Do not force close.');};
  process.on('SIGINT',interrupt);process.on('SIGTERM',interrupt);
  try{
    dir=fs.mkdtempSync(path.join(os.tmpdir(),'businessflow-phase2e-'));
    network='bf-phase2e-'+path.basename(dir);
    fs.mkdirSync(path.join(dir,'supabase'),{recursive:true});
    fs.cpSync(path.join(ROOT,'supabase','migrations'),path.join(dir,'supabase','migrations'),{recursive:true});
    run('supabase',['init'],dir);
    run('docker',['network','create','-o','com.docker.network.bridge.host_binding_ipv4=127.0.0.1',network]);networkCreated=true;
    console.log('Starting disposable database. First run may take several minutes.');
    stackAttempted=true;
    run('supabase',['start','--network-id',network,'-x','realtime,storage-api,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor'],dir);
    const state=JSON.parse(run('supabase',['status','-o','json'],dir));
    if(state.API_URL!==DB)throw Error('Unexpected database address');
    const newContainers=names().filter(n=>!before.has(n)&&n.startsWith('supabase_db_'));
    if(newContainers.length!==1||!newContainers[0].includes(path.basename(dir)))throw Error('Cannot establish unique disposable database identity');
    if(aborted)throw Error('Interrupted before any registration');
    // Reservation survives a crash: no retries with a new subscription.
    receipt=createReceipt(RECEIPT);
    session=await createSession({state,receipt,client,secret});
    await session.preflight();
    proxy=await tunnel(await session.webhookListener(),cloudflared);
    console.log('PASS: isolated HTTPS webhook health');
    await exercise({state,session,dbContainer:newContainers[0],registeredURL:proxy.url+'/paypal-webhook',aborted,
      approve:async(url)=>{
        if(aborted)throw Error('Interrupted');
        console.log('\nOpen this one SANDBOX approval link in Chrome on your Mac. Use the designated test buyer only. Never enter real payment details.');
        console.log(url+'\n');
        console.log('Approve once. Return here; the test will automatically verify, edit the fictional CRM, cancel and check expiry. Do not send the approval link to ChatGPT.');
      }});
    complete=true;
  } catch(err){
    // Provider payloads (and credentials) are never printed or written to console logs.
    console.error('Phase 2E stopped before all checks passed. No additional checkout will be attempted.');
    if(err.message?.startsWith('Phase 2E')||err.message?.startsWith('Local port'))console.error(err.message);
  } finally{
    let cleanupOK=true;
    if(session&&receipt.get().subscription_id&&!receipt.get().verified_cancelled){
      try{
        const sub=await session.getSubscription();
        if(sub.status!=='CANCELLED'&&!receipt.get().cancel_attempted)await session.cancel();
        await session.waitFor(async()=>((await session.getSubscription()).status==='CANCELLED'),{timeout:30000});
        receipt.set({cleanup_cancelled:true});
      }catch{cleanupOK=false;console.error('Inspect/cancel ONLY this new sandbox subscription in PayPal: '+receipt.get().subscription_id);}
    }else if(receipt?.get().subscription_attempted&&!receipt?.get().subscription_id){cleanupOK=false;console.error('Subscription creation result unknown. Inspect the sandbox app; do not make another checkout.');}
    if(session&&receipt.get().webhook_id){
      try{await session.removeWebhook();console.log('PASS: temporary sandbox webhook removed and absence verified');}
      catch{cleanupOK=false;console.error('Remove ONLY this temporary sandbox webhook in the Developer Dashboard: '+receipt.get().webhook_id);}
    }else if(receipt?.get().webhook_attempted){cleanupOK=false;console.error('Registration result unknown. Inspect the sandbox app for this URL: '+receipt.get().webhook_url);}
    proxy?.child.kill();await session?.close();
    if(stackAttempted){
      try{run('supabase',['stop','--no-backup'],dir);}
      catch{cleanupOK=false;console.error('Unable to verify local stack stopped. Keep this directory for cleanup: '+dir);}
    }
    if(networkCreated){try{run('docker',['network','rm',network]);}catch{cleanupOK=false;console.error('Local test network cleanup not confirmed: '+network);}}
    if(dir&&cleanupOK)fs.rmSync(dir,{recursive:true,force:true});
    if(receipt){receipt.set({test_complete:complete,cleanup_complete:cleanupOK});receipt.close();}
    process.off('SIGINT',interrupt);process.off('SIGTERM',interrupt);
    if(complete&&cleanupOK)console.log('\nPASS: PHASE 2E — genuine registered sandbox lifecycle and actual local CRM browser test. Simulated expiry only. Cleanup verified. Receipt: '+RECEIPT);
    else{console.log('PHASE 2E NOT COMPLETE. Do not start another attempt. Receipt (if created): '+RECEIPT);process.exitCode=1;}
  }
}
main().catch(()=>{console.error('Preflight failed. No sandbox subscription or webhook was created by this attempt. Check prerequisites and do not delete any existing receipt.');process.exitCode=1;});
