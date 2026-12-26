'use strict';
// Actual Auth/PostgREST on a uniquely reserved GitHub runner. No provider APIs.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {execFileSync}=require('node:child_process'),{randomUUID,randomBytes}=require('node:crypto'),{performance}=require('node:perf_hooks');
const {createClient}=require('@supabase/supabase-js'),{chromium}=require('playwright');
const {tiers,empty,fixture,metrics,verify}=require('./phase3c-fixture.cjs');
const must=(r,where)=>{if(r.error)throw Error(where+': '+r.error.message);return r.data;};
const timed=async fn=>{const t=performance.now();const result=await fn();return {result,ms:performance.now()-t};};
const note=(p,name)=>({...p,audit:[...p.audit,{id:randomUUID(),date:new Date().toISOString(),action:name,detail:name}]});
async function main(){
 assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.GITHUB_REPOSITORY,'niranjanbangari54-coder/CRM_DASHBOARD');
 assert.equal(process.env.GITHUB_REF,'refs/heads/phase-3c-performance-test');
 assert.ok(process.env.RUNNER_TEMP&&fs.existsSync(path.join(process.env.RUNNER_TEMP,'phase3c-test-stack-owned')));
 assert.ok(!process.env.DOCKER_HOST&&!process.env.DOCKER_CONTEXT);
 const config=JSON.parse(execFileSync('supabase',['status','-o','json'],{encoding:'utf8'}));
 const url=config.API_URL,publicKey=config.ANON_KEY||config.PUBLISHABLE_KEY,adminKey=config.SERVICE_ROLE_KEY||config.SECRET_KEY;
 assert.ok(['http://127.0.0.1:54321','http://localhost:54321'].includes(url)&&publicKey&&adminKey);
 const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
 const admin=createClient(url,adminKey,opts),owners=[];
 const medium=tiers[1],large=tiers[2];
 const args=(o,p=o.payload,name=o.name)=>({p_workspace:o.wid,p_name:name,p_industry:'Retail & Wholesale',p_country:'United States',p_currency:'USD',p_payload:p});
 const save=(o,rev,p=o.payload,name=o.name)=>o.client.rpc('bf_save_workspace',{...args(o,p,name),p_expected_revision:rev});
 const read=async o=>must(await o.client.from('workspace_data').select('payload,revision').eq('workspace_id',o.wid).single(),'read local owner');
 for(let i=0;i<8;i++){
  const email=randomUUID()+'@example.test',password=randomBytes(24).toString('base64url')+'aA1!',wid=randomUUID(),name='Fictional scale owner '+i;
  must(await admin.auth.admin.createUser({email,password,email_confirm:true}),'create local fictional Auth account');
  const client=createClient(url,publicKey,opts);
  must(await client.auth.signInWithPassword({email,password}),'local sign in');
  const o={email,password,wid,name,client,payload:fixture(medium,'owner'+i)};
  assert.equal(must(await client.rpc('bf_create_workspace',args(o,empty())),'create blank workspace'),1);
  assert.equal(must(await client.rpc('bf_start_subscription_trial',{p_workspace:wid}),'activate disposable test entitlement').status,'trialing');
  owners.push(o);
 }
 const writes=[],reads=[];
 for(let rev=1;rev<=3;rev++){
  const results=await Promise.all(owners.map(async o=>{
   if(rev>1)o.payload=note(o.payload,'Fictional round '+rev);
   return timed(()=>save(o,rev));
  }));
  results.forEach(r=>{assert.equal(must(r.result,'parallel independent save'),rev+1);writes.push(r.ms);});
  const fetched=await Promise.all(owners.map(o=>timed(()=>read(o))));
  fetched.forEach((r,i)=>{reads.push(r.ms);assert.equal(r.result.revision,rev+1);assert.deepEqual(r.result.payload,owners[i].payload);verify(r.result.payload,medium);});
 }
 for(let i=0;i<owners.length;i++){
  const a=owners[i],b=owners[(i+1)%owners.length];
  assert.deepEqual(must(await a.client.from('workspace_data').select('workspace_id').eq('workspace_id',b.wid),'foreign read'),[]);
  const r=await a.client.rpc('bf_save_workspace',{...args(b),p_expected_revision:4});
  assert.equal(r.error?.code,'42501');
 }
 const write=metrics(writes),readMetrics=metrics(reads);
 console.log('PERF_API_MATRIX '+JSON.stringify({owners:8,writes:24,reads:24,records_per_owner:medium,write,read:readMetrics}));
 assert.ok(write.p95_ms<10000&&readMetrics.p95_ms<10000&&write.max_ms<20000&&readMetrics.max_ms<20000,'pilot independent API budget');
 console.log('PASS: independent concurrent owners, data integrity and cross-owner isolation');
 const a=owners[0],competitors=Array.from({length:12},(_,i)=>({name:'Fictional race '+i,p:note(a.payload,'race '+i)}));
 const racing=await Promise.all(competitors.map(c=>timed(()=>save(a,4,c.p,c.name))));
 const won=racing.map((r,i)=>({r,i})).filter(x=>!x.r.result.error);
 assert.equal(won.length,1);assert.equal(won[0].r.result.data,5);
 for(const r of racing.filter(x=>x.result.error))assert.equal(r.result.error.code,'40001');
 const winner=competitors[won[0].i],final=await read(a);
 assert.equal(final.revision,5);assert.deepEqual(final.payload,winner.p);
 assert.equal(must(await a.client.from('workspaces').select('name').eq('id',a.wid).single(),'read winning metadata').name,winner.name);
 const race=metrics(racing.map(r=>r.ms));
 console.log('PERF_API_RACE '+JSON.stringify({attempts:12,confirmed:1,conflicts:11,revision_before:4,revision_after:5,latency:race}));
 assert.ok(race.max_ms<30000,'pilot contention budget');
 const merged=note(final.payload,'Fictional explicit re-entry after reread');
 assert.equal(must(await save(a,5,merged,winner.name),'fresh retry'),6);
 assert.deepEqual((await read(a)).payload,merged);
 const p=fixture(large,'large-owner');
 const bigSave=await timed(()=>save(a,6,p,winner.name));
 assert.equal(must(bigSave.result,'large scale save'),7);
 const bigRead=await timed(()=>read(a));assert.equal(bigRead.result.revision,7);assert.deepEqual(bigRead.result.payload,p);verify(bigRead.result.payload,large);
 console.log('PERF_API_SCALE '+JSON.stringify({fixture_bytes:Buffer.byteLength(JSON.stringify(p)),save_ms:Math.round(bigSave.ms),read_ms:Math.round(bigRead.ms)}));
 assert.ok(bigSave.ms<20000&&bigRead.ms<20000,'large pilot API budget');
 console.log('PASS: one winner, eleven stale writes rejected, explicit fresh save and large-scale integrity');
 await browserRecovery(owners[1],url,publicKey,read);
}
async function browserRecovery(owner,url,key,read){
 execFileSync(process.execPath,['scripts/build.cjs'],{env:{PATH:process.env.PATH,SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:key},stdio:'inherit'});
 const files=new Set(['index.html','app.js','cloud.js','cloud.css','config.js','supabase-sdk.js']),root=path.resolve(__dirname,'../dist');
 const server=http.createServer((req,res)=>{const f=req.url==='/'?'index.html':req.url.slice(1);if(!files.has(f)){res.writeHead(404);return res.end();}res.setHeader('content-type',({'.html':'text/html','.js':'application/javascript','.css':'text/css'})[path.extname(f)]);res.end(fs.readFileSync(path.join(root,f)));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  const out=[],errors=[];
  const opened=async()=>{
   const ctx=await browser.newContext({acceptDownloads:true,viewport:{width:1280,height:900},locale:'en-US',serviceWorkers:'block'});
   await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin||u.origin===url)return r.continue();out.push(u.origin);return r.abort();});
   const page=await ctx.newPage();page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin);
   await page.locator('#authForm').waitFor();
   await page.locator('#authForm [name=email]').fill(owner.email);
   await page.locator('#authForm [name=password]').fill(owner.password);
   await page.locator('#authForm button[type=submit]').click();
   await page.locator('#accountGate').waitFor({state:'hidden'});
   await page.locator('#nav [data-page=customers]').click();
   await page.locator('#content [data-action=customer]').waitFor();
   return page;
  };
  const a=await opened(),b=await opened(),initial=await read(owner);
  assert.equal(initial.revision,4);
  const add=async(page,name,email)=>{
   await page.locator('#content [data-action=customer]').click();
   await page.waitForFunction(()=>document.activeElement?.matches('#modalRoot button[aria-label="Close"]'));
   await page.locator('#modalRoot [name=name]').fill(name);await page.locator('#modalRoot [name=email]').fill(email);
   await page.locator('#modalRoot button[type=submit]').click();
   await page.locator('#modalRoot [name=name]').waitFor({state:'detached'});
  };
  const done=async page=>{await page.locator('#syncGate').waitFor({state:'hidden'});};
  const failed=async page=>page.getByRole('heading',{name:'Cloud save not confirmed'}).waitFor({timeout:45000});
  const has=(p,name)=>p.customers.some(c=>c.name===name);
  const draft=async(page,name)=>{
   const downloading=page.waitForEvent('download');await page.locator('#syncGate [data-sync=export]').click();
   const d=await downloading,copy=JSON.parse(fs.readFileSync(await d.path(),'utf8'));
   assert.ok(has(copy.find(w=>w.id===owner.wid),name));return copy.find(w=>w.id===owner.wid);
  };
  const reload=async page=>{
   page.once('dialog',d=>d.accept());
   await Promise.all([page.waitForEvent('framenavigated'),page.locator('#syncGate [data-sync=reload]').click()]);
   await page.locator('#accountGate').waitFor({state:'hidden'});await page.locator('#nav [data-page=customers]').click();
  };
  const win='Fictional concurrent winner',lose='Fictional stale edit',lost='Fictional interrupted draft';
  await add(a,win,'winner@recovery.example.test');await done(a);
  const first=await read(owner);assert.equal(first.revision,5);assert.ok(has(first.payload,win));
  await add(b,lose,'stale@recovery.example.test');await failed(b);
  assert.match(await b.locator('#syncGate').innerText(),/changed in another session/i);
  assert.deepEqual(await read(owner),first);assert.ok(!has(await draft(b,lose),win));
  await reload(b);await b.getByText(win,{exact:true}).waitFor();
  assert.equal(await b.getByText(lose,{exact:true}).count(),0);
  await add(b,lose,'stale@recovery.example.test');await done(b);
  const second=await read(owner);assert.equal(second.revision,6);assert.ok(has(second.payload,win)&&has(second.payload,lose));
  const endpoint=url+'/rest/v1/rpc/bf_save_workspace';let blocked=0;
  await b.route(endpoint,r=>{blocked++;return r.abort('failed');});
  await add(b,lost,'interrupted@recovery.example.test');await failed(b);
  assert.ok(blocked>=1);assert.deepEqual(await read(owner),second);await draft(b,lost);
  await b.unroute(endpoint);await reload(b);
  await b.getByText(lose,{exact:true}).waitFor();assert.equal(await b.getByText(lost,{exact:true}).count(),0);
  await add(b,lost,'interrupted@recovery.example.test');await done(b);
  const last=await read(owner);assert.equal(last.revision,7);assert.ok([win,lose,lost].every(n=>has(last.payload,n)));
  for(const k of ['products','sales','expenses','moves'])assert.deepEqual(last.payload[k],initial.payload[k]);
  assert.deepEqual(errors,[]);assert.deepEqual(out,[]);
  console.log('PASS: two real browser sessions, stale save blocked and exported; explicit re-entry after fresh reload; interrupted request before commit, draft export, reload and successful manual recovery');
  console.log('PERF_RECOVERY '+JSON.stringify({sessions:2,conflict_detected:true,interruption_detected:true,drafts_exported:2,final_revision:7,original_sales_preserved:true}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
