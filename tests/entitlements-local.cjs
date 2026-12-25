'use strict';
// Disposable, in-memory PostgreSQL; injected fake PayPal and fake Auth tokens.
// Real SQL roles/permissions, constraints, RPC functions, migration and write gate.
const {PGlite}=require('@electric-sql/pglite');
const {pgcrypto}=require('@electric-sql/pglite/contrib/pgcrypto');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createHandler,config,PLANS}=require('../server/paypal-sandbox.cjs');
const {fakePayPal,validHeaders}=require('./paypal-sandbox.cjs');
const origin='http://localhost:3000';
const env={PHASE_2D_LOCAL_TEST:'true',BILLING_SANDBOX_ENABLED:'true',BILLING_SANDBOX_SUPABASE_URL:'http://127.0.0.1:54321',
  BILLING_SANDBOX_SUPABASE_SERVICE_KEY:'LOCAL_TEST',PAYPAL_SANDBOX_CLIENT_ID:'FAKE',PAYPAL_SANDBOX_CLIENT_SECRET:'FAKE',
  PAYPAL_SANDBOX_MERCHANT_ID:'TESTMERCHANT',PAYPAL_SANDBOX_WEBHOOK_ID:'TESTWEBHOOK',BILLING_SANDBOX_APP_ORIGIN:origin};
const payload=Object.fromEntries(['products','customers','sales','expenses','moves','leads','suppliers','purchases','team','campaigns','workflows','tasks','audit'].map(x=>[x,[]]));payload.gateways={};
const data={...payload,products:[{id:'fictional-product',name:'Example cake'}]};
const a=randomUUID(),b=randomUUID();
const args=w=>[w,'Test business','Bakery','US','USD',JSON.stringify(payload)];
const saveArgs=(w,rev)=>[...args(w).slice(0,5),JSON.stringify(data),rev];
const okay=(name)=>console.log('PASS: '+name);
async function main(){
  const db=new PGlite({extensions:{pgcrypto}});
  const role=async (r,user='')=>{await db.exec('reset role');await db.exec('set role '+r);await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);};
  const admin=()=>db.exec('reset role');
  const q=async (sql,values=[])=> (await db.query(sql,values)).rows;
  const rpc=async(name,values,types=[])=> (await q('select public.'+name+'('+values.map((_,i)=>'$'+(i+1)+(types[i]?'::'+types[i]:'')).join(',')+') as v',values))[0].v;
  const ent=w=>rpc('bf_workspace_entitlement',[w]);
  const create=w=>rpc('bf_create_workspace',args(w),['uuid','text','text','text','text','jsonb']);
  const save=(w,rev)=>rpc('bf_save_workspace',saveArgs(w,rev),['uuid','text','text','text','text','jsonb','integer']);
  const login=user=>role('authenticated',user);
  try{
    await db.exec("create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$; grant usage on schema auth to anon,authenticated; grant execute on function auth.uid() to anon,authenticated");
    await q('insert into auth.users values($1),($2)',[a,b]);
    const dir=path.resolve(__dirname,'../supabase/migrations');
    for(const f of fs.readdirSync(dir).sort())await db.exec(fs.readFileSync(path.join(dir,f),'utf8'));
    okay('all six migrations applied in memory');
    const fake=fakePayPal();
    // Mimic service-role PostgREST RPC with actual SQL execution as service_role.
    // Auth identity is fixture-only; no tokens or network used.
    const sigs={bf_sandbox_checkout:['p_user','p_workspace','p_plan','p_mode'],bf_sandbox_lookup:['p_provider','p_payment'],
      bf_sandbox_attach:['p_checkout','p_provider','p_approval'],bf_sandbox_record:['p_checkout','p_provider','p_status','p_payment','p_paid_through','p_last_payment_at','p_event','p_event_type']};
    const clientFactory=(url,key)=>{
      assert.equal(url,env.BILLING_SANDBOX_SUPABASE_URL);assert.equal(key,'LOCAL_TEST');
      return {auth:{getUser:async token=>({data:{user:[a,b].includes(token)?{id:token}:null}})},
        rpc:async(name,input)=>{
          assert.ok(sigs[name]);await role('service_role');
          try{return {data:await rpc(name,sigs[name].map(k=>input[k]??null)),error:null};}
          catch(e){return {data:null,error:{code:e.code,message:e.message}};}
          finally{await admin();}
        }};
    };
    const handler=createHandler({env,fetcher:fake.fetch,clientFactory});
    const call=async(action,user,body,headers={})=>{
      const res=await handler(new Request(origin+'/api/paypal-sandbox?action='+action,{method:'POST',
        headers:{'Content-Type':'application/json',origin,...(user?{Authorization:'Bearer '+user}:{}),...headers},body:JSON.stringify(body)}));
      return {status:res.status,body:await res.json()};
    };
    const check=async(action,user,body,expected=200,headers={})=>{const r=await call(action,user,body,headers);assert.equal(r.status,expected,JSON.stringify(r.body));return r.body.checkout;};
    const webhook=(type,id,sub,headers=validHeaders,expected=200)=>check('webhook',null,{id,event_type:type,resource:type.startsWith('PAYMENT.SALE.')?{id:'sale-'+id,billing_agreement_id:sub.id}:{id:sub.id}},expected,headers);
    const state=async(w,expected,write)=>{await login(a);const r=await ent(w);assert.equal(r.state,expected,JSON.stringify(r));assert.equal(r.can_write,write);return r;};
    const newWorkspace=async()=>{const w=randomUUID();await login(a);assert.equal(await create(w),1);return w;};
    const openSub=async(w,plan='starter')=>{
      const row=await check('checkout',a,{workspace_id:w,plan,billing_mode:'monthly',amount_cents:1});
      assert.equal(row.amount_cents,PLANS[plan].monthly);
      return [...fake.subs.values()].at(-1);
    };
    const evidence=(sub,cents,paid,next)=>{sub.status='ACTIVE';sub.billing_info={failed_payments_count:0,
      last_payment:{amount:{currency_code:'USD',value:(cents/100).toFixed(2)},time:new Date(paid).toISOString()},next_billing_time:new Date(next).toISOString()};};
    assert.ok(config(env));assert.equal(config({...env,VERCEL_ENV:'preview'}),null);
    assert.equal(config({...env,BILLING_SANDBOX_SUPABASE_URL:'https://any.supabase.co'}),null);
    const closed=createHandler({env,clientFactory:()=>{throw Error('must not initialize without fake provider')}});
    assert.equal((await closed(new Request(origin))).status,503);
    okay('real PayPal and hosted database disabled');

    const trial=await newWorkspace();
    await state(trial,'not_started',false);
    await assert.rejects(save(trial,1),/read-only/);
    await assert.rejects(rpc('bf_create_workspace',[randomUUID(),...saveArgs(trial,1).slice(1,6)],['uuid','text','text','text','text','jsonb']),/blank/);
    await rpc('bf_start_subscription_trial',[trial]);
    await state(trial,'trialing',true);
    assert.equal(await save(trial,1),2);
    await admin();await q("update bf_private.subscription_trials set started_at=now()-interval '337 hours',expires_at=now()-interval '1 hour' where owner_id=$1",[a]);
    await state(trial,'trial_expired',false);
    await assert.rejects(save(trial,2),/read-only/);
    const records=await q('select revision,payload from public.workspace_data where workspace_id=$1',[trial]);
    assert.equal(records[0].revision,2);assert.equal(records[0].payload.products[0].name,'Example cake');
    await login(b);assert.deepEqual(await q('select * from public.workspace_data where workspace_id=$1',[trial]),[]);
    await assert.rejects(ent(trial),/access denied/);await assert.rejects(save(trial,2),/access denied/);
    await role('anon');await assert.rejects(ent(trial),/permission denied/);
    await login(a);await assert.rejects(q("update public.workspace_data set payload='{}'"),/permission denied/);
    await assert.rejects(q("select bf_private.bf_save_workspace($1,'x','x','x','USD','{}'::jsonb,2)",[trial]),/permission denied/);
    await assert.rejects(q("select * from bf_private.paypal_sandbox_checkouts"),/permission denied/);
    await assert.rejects(rpc('bf_sandbox_record',[randomUUID(),'X','confirmed',null,null,null,null,null]),/permission denied/);
    okay('trial, expiry, read/export data retained, blank-only creation, direct/RPC bypass and tenant/anonymous denial');

    const w=await newWorkspace();const sub=await openSub(w);
    await check('status',b,{workspace_id:w},403);
    await state(w,'used_elsewhere',false);
    sub.status='ACTIVE';sub.billing_info={failed_payments_count:0};
    assert.equal((await check('reconcile',a,{workspace_id:w})).status,'pending');
    await state(w,'used_elsewhere',false);
    const now=Date.now()-1000,firstUntil=now+28*86400000;
    evidence(sub,2900,now,firstUntil);
    await webhook('BILLING.SUBSCRIPTION.ACTIVATED','forged',sub,{...validHeaders,'paypal-transmission-sig':'forged'},403);
    await state(w,'used_elsewhere',false);
    await webhook('PAYMENT.SALE.COMPLETED','payment1',sub);
    let paid=await state(w,'paid',true);assert.equal(Date.parse(paid.access_until),firstUntil);
    assert.equal(await save(w,1),2);
    await webhook('PAYMENT.SALE.COMPLETED','payment1',sub);
    evidence(sub,2900,now,firstUntil+86400000);
    await webhook('PAYMENT.SALE.COMPLETED','same-payment-different-event',sub);
    paid=await state(w,'paid',true);assert.equal(Date.parse(paid.access_until),firstUntil);
    // Simulate renewal 28 days later without changing process time, via historical trusted fixture.
    await admin();await q("update bf_private.paypal_sandbox_checkouts set last_payment_at=now()-interval '28 days',paid_through=now()+interval '1 day',created_at=now()-interval '29 days' where workspace_id=$1",[w]);
    const renewal=Date.now()-500,renewedUntil=renewal+30*86400000;
    evidence(sub,2900,renewal,renewedUntil);
    await webhook('PAYMENT.SALE.COMPLETED','renewal',sub);
    assert.equal(Date.parse((await state(w,'paid',true)).access_until),renewedUntil);
    evidence(sub,2900,renewal-86400000,renewedUntil-86400000);
    await webhook('PAYMENT.SALE.COMPLETED','older-payment',sub);
    assert.equal(Date.parse((await state(w,'paid',true)).access_until),renewedUntil);
    okay('verified monthly payment enables editing; activation alone, forged, duplicate and old events cannot grant/extend access; renewal extends');
    evidence(sub,2900,renewal,renewedUntil);
    await webhook('BILLING.SUBSCRIPTION.CANCELLED','cancel-retry',sub,validHeaders,503);
    sub.status='CANCELLED';delete sub.billing_info.next_billing_time;
    await webhook('BILLING.SUBSCRIPTION.CANCELLED','cancel-retry',sub);
    assert.equal(Date.parse((await state(w,'cancelled_paid',true)).access_until),renewedUntil);
    assert.equal(await save(w,2),3);
    evidence(sub,2900,renewal,renewedUntil+86400000);
    await webhook('BILLING.SUBSCRIPTION.ACTIVATED','late-active',sub);
    assert.equal(Date.parse((await state(w,'cancelled_paid',true)).access_until),renewedUntil);
    await admin();await q("update bf_private.paypal_sandbox_checkouts set paid_through=now()-interval '1 second',last_payment_at=now()-interval '30 days' where workspace_id=$1",[w]);
    await state(w,'cancelled_expired',false);
    await assert.rejects(rpc('bf_start_subscription_trial',[w]),/Trial unavailable/);
    await assert.rejects(save(w,3),/read-only/);
    assert.equal((await q('select revision from public.workspace_data where workspace_id=$1',[w]))[0].revision,3);
    await webhook('PAYMENT.SALE.REFUNDED','refund-after-cancel',sub);
    await state(w,'review',false);
    await webhook('PAYMENT.SALE.COMPLETED','late-renew',sub);
    await state(w,'review',false);
    okay('cancellation keeps paid period, late activation cannot revive access, expiry rejects writes, refund wins and review stays sticky');

    for(const [name,type] of [['payment failure','BILLING.SUBSCRIPTION.PAYMENT.FAILED'],['suspension','BILLING.SUBSCRIPTION.SUSPENDED'],['reversal','PAYMENT.SALE.REVERSED']]){
      const wi=await newWorkspace(),si=await openSub(wi);
      evidence(si,2900,Date.now(),Date.now()+30*86400000);
      await webhook('PAYMENT.SALE.COMPLETED','paid-'+name.replaceAll(' ','-'),si);
      await state(wi,'paid',true);
      await webhook(type,'risk-'+name.replaceAll(' ','-'),si);
      await state(wi,'review',false);await assert.rejects(save(wi,1),/read-only/);
      okay(name+' blocks edits');
    }
    const wrong=await newWorkspace(),wrongSub=await openSub(wrong,'professional');
    evidence(wrongSub,1,Date.now(),Date.now()+30*86400000);
    await webhook('PAYMENT.SALE.COMPLETED','wrong-amount',wrongSub);
    await state(wrong,'review',false);
    const pending=await newWorkspace(),pendingSub=await openSub(pending);
    pendingSub.status='CANCELLED';pendingSub.billing_info={failed_payments_count:0};
    await webhook('BILLING.SUBSCRIPTION.CANCELLED','unpaid-cancel',pendingSub);
    await state(pending,'cancelled_expired',false);
    const exp=await newWorkspace(),expSub=await openSub(exp);
    await admin();await q("update bf_private.paypal_sandbox_checkouts set created_at=now()-interval '31 days' where workspace_id=$1",[exp]);
    evidence(expSub,2900,Date.now()-31*86400000,Date.now()-86400000);
    await webhook('PAYMENT.SALE.COMPLETED','expired-paid',expSub);
    await state(exp,'paid_expired',false);
    await assert.rejects(save(exp,1),/read-only/);
    okay('wrong price, unpaid cancellation and active but expired paid period cannot grant access');
    const one=await newWorkspace();
    await check('checkout',a,{workspace_id:one,plan:'starter',billing_mode:'one_time'});
    const order=[...fake.orders.values()].at(-1);order.status='APPROVED';
    await check('capture',a,{workspace_id:one});
    await state(one,'unsupported_payment',false);
    okay('one-time checkout remains evidence-only');
    const wb=randomUUID();await login(b);await create(wb);
    await rpc('bf_start_subscription_trial',[wb]);assert.equal((await ent(wb)).can_write,true);
    await check('checkout',b,{workspace_id:wb,plan:'starter',billing_mode:'monthly'});
    const sb=[...fake.subs.values()].at(-1);evidence(sb,2900,Date.now(),Date.now()+30*86400000);
    await webhook('PAYMENT.SALE.COMPLETED','trial-to-paid',sb);
    await login(b);assert.equal((await ent(wb)).state,'paid');
    await webhook('PAYMENT.SALE.REVERSED','paid-with-trial-reversed',sb);
    await login(b);assert.equal((await ent(wb)).state,'review');assert.equal((await ent(wb)).can_write,false);
    await assert.rejects(save(wb,1),/read-only/);
    okay('review cannot fall back to a still-valid trial');
  }finally{await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
