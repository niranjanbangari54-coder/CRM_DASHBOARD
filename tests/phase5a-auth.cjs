'use strict';
// Run real Auth and mail capture only inside the reserved disposable GitHub stack.
const assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {randomUUID,randomBytes}=require('node:crypto'),{setTimeout:delay}=require('node:timers/promises');
const {createClient}=require('@supabase/supabase-js'),{chromium}=require('playwright');
const {assertRunner}=require('../scripts/phase5a-configure-local-auth.cjs');
const {DB,prepareRelease,startStaging}=require('../server/phase4a-staging.cjs');
let step='runner scope';
async function main(){
 assertRunner();
 const container=process.env.PHASE2E_DB_CONTAINER;assert.equal(container,'supabase_db_CRM_DASHBOARD');
 const networks=JSON.parse(execFileSync('docker',['inspect','--format','{{json .NetworkSettings.Networks}}',container],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
 assert.ok(Object.hasOwn(networks,'crm-ci-phase5a'));
 step='migration history';
 const versions=execFileSync('docker',['exec',container,'psql','-X','-U','postgres','-d','postgres','-Atq','-v','ON_ERROR_STOP=1','-c','select version from supabase_migrations.schema_migrations order by version'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim().split('\n');
 assert.deepEqual(versions.map(Number),[1,2,3,4,5,6,7,8]);
 console.log('PASS: disposable database applied exactly eight reviewed migrations');
 step='local configuration';
 const state=JSON.parse(execFileSync('supabase',['status','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
 assert.ok([DB,'http://localhost:54321'].includes(state.API_URL));
 const key=state.ANON_KEY||state.PUBLISHABLE_KEY;assert.ok(key);
 const mail='http://127.0.0.1:54324',origin='http://127.0.0.1:8765',email=randomUUID()+'@example.test';
 const pw=()=>randomBytes(24).toString('base64url')+'Aa1!',oldPassword=pw(),newPassword=pw();
 const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
 const anon=createClient(DB,key,options);
 const mailbox=async p=>{
  const res=await fetch(mail+p,{redirect:'error',signal:AbortSignal.timeout(3000)});assert.ok(res.ok);return res.json();
 };
 let seen=new Set();
 const emailLink=async type=>{
  for(let i=0;i<40;i++){
   const {messages}=await mailbox('/api/v1/messages');assert.ok(Array.isArray(messages));
   const msg=messages.find(m=>!seen.has(m.ID)&&m.To?.some(t=>t.Address===email));
   if(msg){
    assert.match(msg.ID,/^[a-zA-Z0-9_-]+$/);seen.add(msg.ID);
    const detail=await mailbox('/api/v1/message/'+msg.ID);
    const links=[...(detail.HTML||'').matchAll(/href=["']([^"']+)["']/gi)].map(x=>x[1].replace(/&amp;/g,'&'));
    for(const link of links){
     let u;try{u=new URL(link)}catch{continue}
     if([DB,'http://localhost:54321'].includes(u.origin)&&u.pathname==='/auth/v1/verify'&&u.searchParams.get('type')===type){
      assert.equal(u.searchParams.get('redirect_to'),origin+'/');assert.ok(u.searchParams.get('token'));return u.href;
     }
    }
    throw Error('Expected local verification link not present');
   }
   await delay(500);
  }
  throw Error('No local mail capture');
 };
 // Use only the exact permitted local build. The service key is never passed to the browser.
 execFileSync(process.execPath,['scripts/build.cjs'],{env:{PATH:process.env.PATH,SUPABASE_URL:DB,SUPABASE_PUBLISHABLE_KEY:key},stdio:'pipe'});
 let staging,browser;let blocked=0;
 try{
  staging=await startStaging({publicKey:key,expected:prepareRelease({publicKey:key}),port:8765});assert.equal(staging.origin,origin);
  browser=await chromium.launch({headless:true});
  const context=async()=>{
   const c=await browser.newContext({serviceWorkers:'block'});
   await c.route('**/*',r=>{
    const u=new URL(r.request().url());
    if([origin,DB,'http://localhost:54321'].includes(u.origin))return r.continue();
    blocked++;return r.abort();
   });
   return c;
  };
  const visible=(p,s)=>p.locator(s).waitFor({state:'visible',timeout:20000});
  const message=(p,s)=>p.waitForFunction(v=>document.querySelector('#accountMessage')?.textContent.includes(v),s,{timeout:20000});
  const heading=(p,s)=>p.getByRole('heading',{name:s,exact:true}).waitFor({timeout:20000});
  const button=(p,s)=>p.getByRole('button',{name:s,exact:true}).click({timeout:15000});
  const field=(p,n,v)=>p.locator('#authForm [name="'+n+'"]').fill(v);
  const checkReadOnly=async p=>{
   await visible(p,'.app');
   await p.waitForFunction(()=>document.querySelector('#entitlementBanner')?.textContent.includes('Start a trial to edit'),null,{timeout:20000});
   assert.match(await p.locator('#entitlementBanner').textContent(),/Read-only/);
   assert.ok(!(await p.locator('.app').isHidden()));
  };
  const c=await context(),p=await c.newPage();
  p.on('dialog',d=>d.accept());
  step='signup and unconfirmed account rejection';
  await p.goto(origin+'/');await heading(p,'Sign in to your workspace');await button(p,'Create an account');
  await field(p,'displayName','Fictional Mail Tester');await field(p,'email',email);await field(p,'password',oldPassword);
  await button(p,'Create account');await message(p,'Check your email to confirm your account');
  assert.ok(await p.locator('.app').isHidden());
  const denied=await anon.auth.signInWithPassword({email,password:oldPassword});assert.ok(denied.error&&!denied.data.session);
  step='signup confirmation through captured local link';
  const signup=await emailLink('signup');await p.goto(signup);await heading(p,'Create your first business');
  assert.equal(new URL(p.url()).origin,origin);assert.ok(!new URL(p.url()).hash.includes('access_token'));
  step='new owner workspace and initial read-only access';
  await field(p,'name','Fictional Mail Bakery');
  await p.locator('[name=industry]').selectOption('Bakery & Cakes');
  await field(p,'country','India');await p.locator('[name=currency]').selectOption('USD');
  await button(p,'Create workspace');await checkReadOnly(p);
  assert.match(await p.locator('#workspace').textContent(),/Fictional Mail Bakery/);
  await p.locator('#accountButton').click();await heading(p,'Sign in to your workspace');
  console.log('PASS: captured email confirmation, pre-confirmation login denied, workspace remains read-only');
  step='password reset request and gated recovery';
  await delay(2200);await button(p,'Forgot password?');await field(p,'email',email);await button(p,'Send reset link');
  await message(p,'If an eligible account exists, a reset link will be sent');
  const recovery=await emailLink('recovery');
  const c2=await context(),p2=await c2.newPage();await p2.goto(recovery);
  await heading(p2,'Choose a new password');assert.ok(await p2.locator('.app').isHidden());
  await field(p2,'password',newPassword);await field(p2,'confirm',oldPassword);
  await button(p2,'Update password');await message(p2,'Use matching passwords with at least 8 characters');
  assert.ok(await p2.locator('.app').isHidden());
  step='password update and old password rejected';
  await field(p2,'password',newPassword);await field(p2,'confirm',newPassword);await button(p2,'Update password');
  await message(p2,'Password updated. Sign in with your new password');assert.ok(await p2.locator('.app').isHidden());
  const old=await anon.auth.signInWithPassword({email,password:oldPassword});assert.ok(old.error&&!old.data.session);
  await field(p2,'email',email);await field(p2,'password',newPassword);await button(p2,'Sign in');
  await checkReadOnly(p2);assert.match(await p2.locator('#workspace').textContent(),/Fictional Mail Bakery/);
  assert.equal(blocked,0,'Unexpected external browser request');
  console.log('PASS: local password recovery gate, mismatch rejected, old password rejected, new password restores same read-only workspace');
 }finally{await browser?.close();await staging?.close();}
}
main().catch(()=>{console.error('FAIL: Phase 5A '+step+' (details withheld to protect local tokens and credentials)');process.exitCode=1;});
