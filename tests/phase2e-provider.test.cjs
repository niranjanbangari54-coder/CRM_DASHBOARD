'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {BASE,EVENT_TYPES,createReceipt,providerAdapter}=require('../server/phase2e-provider.cjs');
const {PLANS}=require('../server/paypal-sandbox.cjs');
const response=(d,status=200)=>new Response(JSON.stringify(d),{status});
test('strict sandbox provider scope, one durable registration/checkout/cancellation, no real network',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'phase2e-unit-')),file=path.join(tmp,'receipt.json'),receipt=createReceipt(file);
  let calls=[];
  const fetch=providerAdapter({receipt,transport:async(u,opts)=>{
    calls.push([u,opts]);assert.equal(opts.redirect,'error');
    if(u.endsWith('/webhooks')&&opts.method==='POST')return response({id:'TESTWEBHOOK',url:JSON.parse(opts.body).url},201);
    if(u.endsWith('/subscriptions')&&opts.method==='POST')return response({id:'I-ONLY-TEST'},201);
    return response({});
  }});
  const call=(p,method='GET',body,headers={})=>fetch(BASE+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
  const reject=async(f)=>{const before=calls.length;await assert.rejects(f);assert.equal(calls.length,before);};
  try{
    const id=randomUUID(),w=randomUUID(),body={plan_id:PLANS.starter.paypal,quantity:'1',custom_id:id,application_context:{
      user_action:'SUBSCRIBE_NOW',return_url:'http://127.0.0.1:3000/?paypal_sandbox=return&workspace='+w,cancel_url:'http://127.0.0.1:3000/?paypal_sandbox=cancel&workspace='+w}};
    const register={url:'https://fictional-tunnel.trycloudflare.com/paypal-webhook',event_types:EVENT_TYPES.map(name=>({name}))};
    await reject(()=>fetch('https://api-m.paypal.com/v1/oauth2/token',{method:'POST',body:'grant_type=client_credentials'}));
    await reject(()=>call('/v2/checkout/orders','POST',{}));
    await reject(()=>call('/v1/billing/subscriptions','POST',body,{'PayPal-Request-Id':id}));
    await reject(()=>call('/v1/notifications/webhooks','POST',{...register,url:'https://example.com/paypal-webhook'}));
    await call('/v1/notifications/webhooks','POST',register);
    await reject(()=>call('/v1/notifications/webhooks','POST',register));
    await reject(()=>call('/v1/billing/subscriptions','POST',{...body,plan_id:PLANS.professional.paypal},{'PayPal-Request-Id':id}));
    await reject(()=>call('/v1/billing/subscriptions','POST',{...body,quantity:'2'},{'PayPal-Request-Id':id}));
    await reject(()=>call('/v1/billing/subscriptions','POST',{...body,application_context:{...body.application_context,return_url:'https://example.com'}},{'PayPal-Request-Id':id}));
    await call('/v1/billing/subscriptions','POST',body,{'PayPal-Request-Id':id});
    assert.equal(JSON.parse(fs.readFileSync(file)).subscription_id,'I-ONLY-TEST');
    await reject(()=>call('/v1/billing/subscriptions','POST',body,{'PayPal-Request-Id':id}));
    await reject(()=>call('/v1/billing/subscriptions/I-OTHER'));
    await reject(()=>call('/v1/notifications/webhooks/OTHER','DELETE'));
    const event={webhook_id:'TESTWEBHOOK',cert_url:'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-TEST',webhook_event:{event_type:'BILLING.SUBSCRIPTION.ACTIVATED',resource:{id:'I-ONLY-TEST'}}};
    await reject(()=>call('/v1/notifications/verify-webhook-signature','POST',{...event,cert_url:'https://api.paypal.com/v1/notifications/certs/CERT-TEST'}));
    await reject(()=>call('/v1/notifications/verify-webhook-signature','POST',{...event,cert_url:'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-TEST?redirect=x'}));
    await reject(()=>call('/v1/notifications/verify-webhook-signature','POST',{...event,webhook_id:'OTHER'}));
    await call('/v1/notifications/verify-webhook-signature','POST',event);
    await reject(()=>call('/v1/billing/subscriptions/I-OTHER/cancel','POST',{reason:'Approved Phase 2E sandbox cancellation test'}));
    await call('/v1/billing/subscriptions/I-ONLY-TEST/cancel','POST',{reason:'Approved Phase 2E sandbox cancellation test'});
    await reject(()=>call('/v1/billing/subscriptions/I-ONLY-TEST/cancel','POST',{reason:'Approved Phase 2E sandbox cancellation test'}));
    await call('/v1/notifications/webhooks/TESTWEBHOOK','DELETE');
    assert.throws(()=>createReceipt(file),{code:'EEXIST'});
  }finally{receipt.close();fs.rmSync(tmp,{recursive:true,force:true});}
});
test('network uncertainty burns reservation instead of retrying',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'phase2e-unit-')),file=path.join(tmp,'receipt.json'),receipt=createReceipt(file);
  let calls=0;const fetch=providerAdapter({receipt,transport:async()=>{calls++;throw Error('Network timeout');}});
  const body=JSON.stringify({url:'https://fictional-tunnel.trycloudflare.com/paypal-webhook',event_types:EVENT_TYPES.map(name=>({name}))});
  try{await assert.rejects(()=>fetch(BASE+'/v1/notifications/webhooks',{method:'POST',body}));assert.equal(receipt.get().webhook_attempted,true);
  await assert.rejects(()=>fetch(BASE+'/v1/notifications/webhooks',{method:'POST',body}));assert.equal(calls,1);}finally{receipt.close();fs.rmSync(tmp,{recursive:true,force:true});}
});
