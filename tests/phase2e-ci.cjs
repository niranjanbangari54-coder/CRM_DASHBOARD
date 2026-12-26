'use strict';
// CI uses fake provider only; no PayPal credentials, no external tunnel.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {createReceipt,EVENT_TYPES}=require('../server/phase2e-provider.cjs');
const {createSession}=require('../server/phase2e-session.cjs');
const {fakePayPal,validHeaders}=require('./paypal-sandbox.cjs');
const {exercise}=require('./phase2e-lifecycle.cjs');
async function main(){
  const state=JSON.parse(execFileSync('supabase',['status','-o','json'],{encoding:'utf8'}));
  const dbContainer=process.env.PHASE2E_DB_CONTAINER;
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'phase2e-ci-')),receipt=createReceipt(path.join(tmp,'receipt.json'));
  const fake=fakePayPal(),respond=(data,status=200)=>new Response(JSON.stringify(data),{status});
  let registration,port,session;
  const transport=async (u,opts)=>{
    const p=new URL(u).pathname,m=opts.method||'GET';
    if(p==='/v1/notifications/webhooks'&&m==='POST'){
      assert.ok(!registration);registration={...JSON.parse(opts.body),id:'TEST-REGISTERED'};return respond(registration,201);
    }
    if(p==='/v1/notifications/webhooks/TEST-REGISTERED'){
      if(m==='DELETE'){registration=null;return new Response(null,{status:204});}
      return registration?respond(registration):respond({},404);
    }
    if(p.endsWith('/cancel')&&m==='POST'){
      const sub=fake.subs.get(p.split('/').at(-2));assert.ok(sub);
      sub.status='CANCELLED';delete sub.billing_info.next_billing_time;
      // Send signed cancellation *after* API state is CANCELLED.
      setTimeout(()=>void deliver('BILLING.SUBSCRIPTION.CANCELLED').catch(()=>{}),50);
      return new Response(null,{status:204});
    }
    return fake.fetch(u,opts);
  };
  let counter=0;
  async function deliver(type,forged=false,idOverride,eventId){
    const id=idOverride||receipt.get().subscription_id;
    const e={id:eventId||'EVENT-'+(++counter),event_type:type,resource:type==='PAYMENT.SALE.COMPLETED'?{billing_agreement_id:id,id:'SALE-TEST'}:{id}};
    const r=await fetch('http://127.0.0.1:'+port+'/paypal-webhook',{method:'POST',headers:{...validHeaders,'paypal-cert-url':'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-TEST','paypal-transmission-sig':forged?'forged':'valid-test','content-type':'application/json'},body:JSON.stringify(e)});
    return r.status;
  }
  try{
    session=await createSession({state,receipt,client:'FAKE-CLIENT',secret:'FAKE-SECRET',transport});
    port=await session.webhookListener();
    assert.equal((await fetch('http://127.0.0.1:'+port+'/health')).status,200);
    assert.equal((await fetch('http://127.0.0.1:'+port+'/api/paypal-sandbox?action=checkout')).status,404);
    assert.equal((await fetch('http://127.0.0.1:'+port+'/rest/v1/workspaces')).status,404);
    await exercise({state,session,dbContainer,registeredURL:'https://phase2e-fake.trycloudflare.com/paypal-webhook',approve:async(url)=>{
      assert.match(url,/sandbox\.paypal\.com/);
      const sub=fake.subs.get(receipt.get().subscription_id);assert.ok(sub);
      assert.equal(await deliver('BILLING.SUBSCRIPTION.CREATED'),200);
      sub.status='ACTIVE';sub.billing_info={failed_payments_count:0};
      assert.equal(await deliver('BILLING.SUBSCRIPTION.ACTIVATED'),200);
      assert.equal((await session.entitlement()).can_write,false,'Activation without payment must not unlock');
      sub.billing_info.last_payment={amount:{currency_code:'USD',value:'29.00'},time:new Date().toISOString()};
      sub.billing_info.next_billing_time=new Date(Date.now()+30*86400000).toISOString();
      assert.equal(await deliver('PAYMENT.SALE.COMPLETED',true),403);
      assert.equal((await session.entitlement()).can_write,false);
      assert.equal(await deliver('PAYMENT.SALE.COMPLETED',false,'I-UNRELATED'),200);
      assert.equal((await session.entitlement()).can_write,false);
      assert.equal(await deliver('PAYMENT.SALE.COMPLETED',false,null,'SALE-EVENT'),200);
      assert.equal(await deliver('PAYMENT.SALE.COMPLETED',false,null,'SALE-EVENT'),200);
      assert.equal(receipt.get().verified_events.filter(e=>e.event_type==='PAYMENT.SALE.COMPLETED').length,1);
      console.log('PASS: activation alone, forged and unrelated events denied; duplicate event deduplicated');
    }});
    assert.equal(receipt.get().read_only_verified,true);
    assert.equal(await session.removeWebhook(),true);
    assert.equal(receipt.get().webhook_removed,true);assert.equal(registration,null);
    console.log('PASS: isolated real browser + local Auth/PostgREST + fake provider HTTP + cleanup');
  }finally{await session?.close();receipt.close();fs.rmSync(tmp,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
