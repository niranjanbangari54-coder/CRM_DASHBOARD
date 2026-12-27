'use strict';
// Security assertions against the uniquely reserved, disposable CI database.
// No existing accounts, real credentials, provider APIs, public tunnel or hosting.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{randomUUID,randomBytes}=require('node:crypto');
const {createClient}=require('@supabase/supabase-js'),{chromium}=require('playwright');
const {prepareRelease,startStaging}=require('../server/phase4a-staging.cjs');
const {empty}=require('./phase3c-fixture.cjs');
const repo='niranjanbangari54-coder/CRM_DASHBOARD';
assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.GITHUB_REPOSITORY,repo);
assert.equal(process.env.GITHUB_REF,'refs/heads/phase-4c-commercial-readiness-test');assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.ok(process.env.RUNNER_TEMP&&fs.existsSync(path.join(process.env.RUNNER_TEMP,'phase4c-test-stack-owned')));
assert.ok(!process.env.DOCKER_HOST&&!process.env.DOCKER_CONTEXT);
const container=process.env.PHASE2E_DB_CONTAINER;
assert.equal(container,'supabase_db_CRM_DASHBOARD');
const exec=(cmd,args)=>execFileSync(cmd,args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000,maxBuffer:4*1024*1024});
const nets=JSON.parse(exec('docker',['inspect','--format','{{json .NetworkSettings.Networks}}',container]));
assert.ok(Object.hasOwn(nets,'crm-ci-phase4c'));
const config=JSON.parse(exec('supabase',['status','-o','json']));
const url=config.API_URL,key=config.ANON_KEY||config.PUBLISHABLE_KEY,adminKey=config.SERVICE_ROLE_KEY||config.SECRET_KEY;
assert.equal(url,'http://127.0.0.1:54321');assert.ok(key&&adminKey);
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(url,adminKey,opts),anon=createClient(url,key,opts);
const must=(r,where)=>{if(r.error)throw Error(where+': '+r.error.message);return r.data;};
const deny=(r,where)=>{assert.ok(r.error,where+' unexpectedly succeeded');};
const query=sql=>JSON.parse(exec('docker',['exec',container,'psql','-X','-U','postgres','-d','postgres','-Atq','-v','ON_ERROR_STOP=1','-c',sql]));
function catalog(){
 const tables=query(`select jsonb_agg(jsonb_build_object('schema',n.nspname,'name',c.relname,'rls',c.relrowsecurity,'role',r.role,'priv',p.priv,'allowed',has_table_privilege(r.role,c.oid,p.priv))) from pg_class c join pg_namespace n on n.oid=c.relnamespace
 cross join (values ('anon'),('authenticated')) r(role) cross join (values ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) p(priv)
 where n.nspname in ('public','bf_private') and c.relkind='r'`);
 const expectTables=['profiles','workspaces','workspace_members','workspace_data','subscription_plans','subscription_trials','paypal_sandbox_checkouts','paypal_sandbox_events'];
 assert.deepEqual([...new Set(tables.map(t=>t.name))].sort(),expectTables.sort());
 for(const t of tables){
  const allowed=t.role==='authenticated'&&t.schema==='public'&&(t.priv==='SELECT'||(t.name==='profiles'&&['INSERT','UPDATE'].includes(t.priv)));
  assert.equal(t.allowed,allowed,JSON.stringify(t));
  if(t.schema==='public')assert.equal(t.rls,true,t.name);
 }
 const funcs=query(`select jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,'arity',p.pronargs,'definer',p.prosecdef,'config',p.proconfig,'role',r.role,'allowed',has_function_privilege(r.role,p.oid,'EXECUTE'))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 cross join (values ('anon'),('authenticated')) r(role) where n.nspname in ('public','bf_private') and not exists(select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')`);
 const exposed=['public.bf_create_workspace:6','public.bf_save_workspace:7','public.bf_subscription_status:1','public.bf_start_subscription_trial:1','public.bf_workspace_entitlement:1','bf_private.is_owner:1'];
 const actual=funcs.filter(f=>f.role==='authenticated'&&f.allowed).map(f=>f.schema+'.'+f.name+':'+f.arity).sort();
 assert.deepEqual(actual,exposed.sort());
 for(const f of funcs){
  if(f.role==='anon')assert.equal(f.allowed,false,f.schema+'.'+f.name);
  if(f.definer)assert.ok(f.config?.some(v=>v==='search_path=""'||v==='search_path='),f.schema+'.'+f.name);
 }
 const schema=query(`select jsonb_agg(jsonb_build_array(r.role,n.nspname,has_schema_privilege(r.role,n.oid,'CREATE'))) from pg_namespace n cross join (values ('anon'),('authenticated')) r(role) where n.nspname in ('public','bf_private')`);
 for(const row of schema)assert.equal(row[2],false,JSON.stringify(row));
 console.log('PASS: enforced effective ACL allowlist for '+tables.length+' table-role-privilege checks, '+funcs.length+' function-role checks, four public RLS tables and pinned definer search paths');
}
async function account(label){
 const email=randomUUID()+'@example.test',password=randomBytes(24).toString('base64url')+'aA1!',wid=randomUUID();
 const user=must(await admin.auth.admin.createUser({email,password,email_confirm:true}),'disposable user').user;
 const client=createClient(url,key,opts),session=must(await client.auth.signInWithPassword({email,password}),'disposable sign in').session;
 const args={p_workspace:wid,p_name:'Fictional '+label+' workspace',p_industry:'Retail & Wholesale',p_country:'United States',p_currency:'USD',p_payload:empty()};
 assert.equal(must(await client.rpc('bf_create_workspace',args),'create blank'),1);
 assert.equal(must(await client.rpc('bf_start_subscription_trial',{p_workspace:wid}),'activate fictional trial').status,'trialing');
 const marker='Fictional '+label+' confidential '+randomUUID();
 const payload={...empty(),products:[{id:'product-'+label,name:marker,sku:'SEC-'+label,price:2900,cost:1200,stock:3,min:1,tax:0}],customers:[{id:'customer-'+label,name:marker,email:'fictional@example.test'}]};
 assert.equal(must(await client.rpc('bf_save_workspace',{...args,p_payload:payload,p_expected_revision:1}),'seed owner'),2);
 must(await client.from('profiles').insert({id:user.id,display_name:marker}),'own profile insert');
 return {client,session,email,password,wid,id:user.id,args,payload,marker};
}
async function access(a,b){
 let denials=0;
 const rejects=async(p,label)=>{deny(await p,label);denials++;};
 const read=()=>a.client.from('workspace_data').select('revision,payload').eq('workspace_id',a.wid).single();
 const before=must(await read(),'baseline');
 const attacker=b.client;
 for(const [table,filter,col] of [['workspaces','id','id'],['workspace_members','workspace_id','workspace_id'],['workspace_data','workspace_id','workspace_id'],['profiles','id','id']]){
  const target=table==='profiles'?a.id:a.wid;
  assert.deepEqual(must(await attacker.from(table).select(col).eq(filter,target),'foreign '+table),[]);
  await rejects(anon.from(table).select(col),'anonymous '+table);
 }
 await rejects(attacker.from('profiles').insert({id:a.id,display_name:'Fictional impersonation'}),'cross-owner profile insert');
 // RLS-filtered UPDATE may return 200 with zero rows; check affected rows and original.
 assert.deepEqual(must(await attacker.from('profiles').update({display_name:'Fictional replacement'}).eq('id',a.id).select('id'),'foreign profile update'),[]);
 assert.equal(must(await a.client.from('profiles').select('display_name').eq('id',a.id).single(),'owner profile').display_name,a.marker);
 for(const c of [a.client,attacker,anon]){
  await rejects(c.from('workspace_members').insert({workspace_id:a.wid,user_id:b.id,role:'owner'}),'membership escalation');
  await rejects(c.from('workspace_data').update({payload:empty(),revision:99}).eq('workspace_id',a.wid),'direct revision overwrite');
  await rejects(c.from('workspaces').update({created_by:b.id}).eq('id',a.wid),'owner reassignment');
  await rejects(c.from('workspaces').delete().eq('id',a.wid),'workspace deletion');
  await rejects(c.rpc('bf_sandbox_checkout',{p_user:a.id,p_workspace:a.wid,p_plan:'starter',p_mode:'monthly'}),'service-only checkout');
  await rejects(c.rpc('bf_sandbox_attach',{p_checkout:randomUUID(),p_provider:'FAKE',p_approval:'https://example.test'}),'service-only attach');
  await rejects(c.rpc('bf_sandbox_lookup',{p_provider:'FAKE',p_payment:null}),'service-only lookup');
  await rejects(c.rpc('bf_sandbox_record',{p_checkout:randomUUID(),p_provider:'FAKE',p_status:'confirmed',p_payment:null,p_paid_through:new Date(Date.now()+86400000).toISOString(),p_last_payment_at:new Date().toISOString()}),'service-only payment confirmation');
 }
 for(const c of [attacker,anon]){
  for(const rpc of ['bf_workspace_entitlement','bf_subscription_status','bf_start_subscription_trial'])await rejects(c.rpc(rpc,{p_workspace:a.wid}),rpc+' on foreign workspace');
  await rejects(c.rpc('bf_save_workspace',{...a.args,p_payload:a.payload,p_expected_revision:2}),'foreign save');
 }
 for(const payload of [{...a.payload,gateways:{PayPal:'FAKE-SECRET'}},{...a.payload,owner_id:b.id},{...a.payload,can_write:true},{...a.payload,products:[{name:'a'.repeat(5000001)}]},{...a.payload,customers:[null]}]){
  await rejects(a.client.rpc('bf_save_workspace',{...a.args,p_payload:payload,p_expected_revision:2}),'malformed/oversized payload');
  assert.deepEqual(must(await read(),'read after denial'),before);
 }
 // Forged JWT signature cannot become an owner or service role. No JWT logged.
 const [h,p,s]=a.session.access_token.split('.');
 const forged=h+'.'+Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(p,'base64url')),sub:b.id,role:'service_role'})).toString('base64url')+'.'+s;
 const response=await fetch(url+'/rest/v1/workspace_data?select=revision',{headers:{apikey:key,Authorization:'Bearer '+forged}});
 assert.equal(response.status,401);denials++;
 const readback=must(await read(),'final owner read');
 assert.deepEqual(readback,before);
 console.log('PASS: '+denials+' denied unauthorized/malformed requests, zero-row foreign profile update, forged-token rejection, unchanged records and revision');
}
async function browser(a,b){
 execFileSync(process.execPath,['scripts/build.cjs'],{env:{PATH:process.env.PATH,SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:key},stdio:'pipe'});
 const stage=await startStaging({publicKey:key,expected:prepareRelease({publicKey:key})});
 let br,ctx,releaseHeld=()=>{};
 try{
  br=await chromium.launch({headless:true,args:['--no-sandbox']});
  ctx=await br.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  const external=[],errors=[];
  await ctx.route('**/*',r=>[stage.origin,url].includes(new URL(r.request().url()).origin)?r.continue():(external.push('nonlocal'),r.abort()));
  const tab=async()=>{const p=await ctx.newPage();p.setDefaultTimeout(30000);p.on('pageerror',e=>errors.push(e.message));await p.goto(stage.origin);return p;};
  const first=await tab();
  const signIn=async(p,o)=>{
    await p.locator('#authForm [name=email]').fill(o.email);
    await p.locator('#authForm [name=password]').fill(o.password);
    await p.locator('#authForm button[type=submit]').click();
    await p.locator('#accountGate').waitFor({state:'hidden'});
    await p.waitForFunction(marker=>document.querySelector('#workspace')?.textContent?.includes(marker),o.args.p_name);
  };
  const products=async(p,o)=>{
    await p.locator('.mobile-toggle').click();await p.locator('#nav [data-page=products]').click();
    await p.getByText(o.marker,{exact:true}).waitFor();
  };
  const scrubbed=async(p,o)=>{
    assert.equal(await p.evaluate(({marker,name})=>{
      const dom=document.body.innerHTML,stored=JSON.stringify(Object.values(localStorage));
      return dom.includes(marker)||dom.includes(name)||stored.includes(marker)||stored.includes(name)||
        JSON.stringify(state).includes(marker)||JSON.stringify(state).includes(name);
    },{marker:o.marker,name:o.args.p_name}),false,'previous tenant content retained');
  };
  await signIn(first,a);await products(first,a);
  // Search creates hidden result markup; close search before checking other data.
  await first.locator('[data-action=mobileSearch]').click();
  await first.locator('#globalSearch').fill('confidential');
  await first.locator('#searchResults').getByText(a.marker,{exact:false}).waitFor();
  // Actual shared SDK session across tabs, not a mocked auth callback.
  const second=await tab();
  await second.locator('#accountGate').waitFor({state:'hidden'});
  await second.waitForFunction(()=>document.querySelector('#accountButton').textContent==='Sign out');
  second.once('dialog',d=>d.accept());await second.locator('#accountButton').click();
  for(const p of [first,second]){
    await p.locator('#authForm [name=email]').waitFor();
    await scrubbed(p,a);
    assert.equal(await p.locator('#content').innerHTML(),'');
    assert.equal(await p.locator('#searchResults').innerHTML(),'');
  }
  console.log('PASS: real two-tab logout clears prior workspace DOM, hidden search results, memory, and leaves no workspace data in persistent storage');
  await signIn(first,a);await products(first,a);
  // Hold an old account's successful read response; switch accounts during
  // in-flight reload. Only the new account may render after the response arrives.
  let heldResolve,requestHeld=new Promise(r=>heldResolve=r),held=false;
  const released=new Promise(r=>releaseHeld=r);
  await first.route('**/rest/v1/workspaces?*',async route=>{
    if(!held&&route.request().url().includes('created_by=eq.'+a.id)){
      held=true;const reply=await route.fetch({maxRetries:0});heldResolve();await released;
      await route.fulfill({response:reply});
    }else await route.continue();
  });
  await first.evaluate(()=>{void loadCloud()});
  let timeout;await Promise.race([requestHeld,new Promise((_,rej)=>timeout=setTimeout(()=>rej(Error('Old workspace read was not held')),15000))]).finally(()=>clearTimeout(timeout));
  await second.reload();await second.locator('#accountGate').waitFor({state:'hidden'});
  // SDK sign-in on second tab changes shared session; no payment or production user.
  await second.evaluate(async ({email,password})=>{
    const {error}=await accountClient.auth.signInWithPassword({email,password});if(error)throw Error('Test switch failed');
  },{email:b.email,password:b.password});
  await first.waitForFunction(name=>document.querySelector('#workspace')?.textContent?.includes(name),b.args.p_name);
  releaseHeld();
  await first.waitForTimeout(300);
  await products(first,b);await scrubbed(first,a);
  await second.waitForFunction(name=>document.querySelector('#workspace')?.textContent?.includes(name),b.args.p_name);
  await scrubbed(second,a);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log('PASS: cross-tab account switch rejects stale in-flight workspace response; new account only, no browser errors or external requests');
 }finally{releaseHeld();await ctx?.close();await br?.close();await stage.close();}
}
async function main(){
 catalog();const a=await account('A'),b=await account('B');await access(a,b);await browser(a,b);
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
