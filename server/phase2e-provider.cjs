'use strict';
// Phase 2F: guarded in-process fixture adapter. No default network transport.
const fs=require('node:fs');
const {PLANS}=require('./paypal-sandbox.cjs');
const BASE='https://api-m.sandbox.paypal.com';
const EVENT_TYPES=['BILLING.SUBSCRIPTION.CREATED','BILLING.SUBSCRIPTION.ACTIVATED','PAYMENT.SALE.COMPLETED','BILLING.SUBSCRIPTION.CANCELLED'];
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const SUB=/^I-[A-Za-z0-9_-]{1,126}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function callback(url,action){
  try{const u=new URL(url);if(u.origin!=='http://127.0.0.1:3000'||u.pathname!=='/'||u.username||u.password||u.hash||u.searchParams.size!==2||u.searchParams.get('paypal_sandbox')!==action)return null;
    const w=u.searchParams.get('workspace');return UUID.test(w||'')?w:null;
  }catch{return null;}
}
const CERT=/^https:\/\/api(?:-m)?\.sandbox\.paypal\.com\/v1\/notifications\/certs\/[A-Za-z0-9_-]{1,128}$/;
function createReceipt(filename){
  // A single durable reservation survives crashes/restarts. No credentials or approval URL.
  let state={phase:'2E',created_at:new Date().toISOString(),webhook_attempted:false,subscription_attempted:false,cancel_attempted:false};
  const fd=fs.openSync(filename,'wx',0o600);
  function persist(){const bytes=Buffer.from(JSON.stringify(state,null,2)+'\n');fs.ftruncateSync(fd,0);fs.writeSync(fd,bytes,0,bytes.length,0);fs.fsyncSync(fd);}
  persist();
  return {get:()=>({...state}),set(patch){state={...state,...patch};persist();},close(){fs.closeSync(fd);}};
}
function providerAdapter({receipt,transport}){
  if(typeof transport!=='function'||transport===globalThis.fetch)throw Error('Explicit fake transport required in Phase 2F');
  let inflight=false;
  return async function guardedFetch(uri,opts={}){
    const u=new URL(uri),method=opts.method||'GET',s=receipt.get();
    if(u.origin!==BASE||u.username||u.password||u.search||u.hash||uri!==BASE+u.pathname)throw Error('Non-sandbox or noncanonical PayPal URL blocked');
    const p=u.pathname;let body;
    if(opts.body&&p!=='/v1/oauth2/token')body=JSON.parse(opts.body);
    let op=null;
    if(p==='/v1/oauth2/token'&&method==='POST'&&opts.body==='grant_type=client_credentials'){}
    else if(p==='/v1/billing/plans/'+PLANS.starter.paypal&&method==='GET'){}
    else if(p==='/v1/notifications/webhooks'&&method==='POST'){
      if(s.webhook_attempted||!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/paypal-webhook$/.test(body?.url)||
         JSON.stringify(body.event_types)!==JSON.stringify(EVENT_TYPES.map(name=>({name}))))throw Error('Webhook registration outside approved scope');
      receipt.set({webhook_attempted:true,webhook_url:body.url});op='webhook';
    }else if(s.webhook_id&&p==='/v1/notifications/webhooks/'+s.webhook_id&&['DELETE','GET'].includes(method)){}
    else if(p==='/v1/billing/subscriptions'&&method==='POST'){
      if(!s.webhook_id||s.subscription_attempted||body?.plan_id!==PLANS.starter.paypal||body.quantity!=='1'||!UUID.test(body.custom_id)||
        opts.headers?.['PayPal-Request-Id']!==body.custom_id||body.application_context?.user_action!=='SUBSCRIBE_NOW'||!callback(body.application_context?.return_url,'return')||
        callback(body.application_context?.return_url,'return')!==callback(body.application_context?.cancel_url,'cancel'))throw Error('Only one approved Starter monthly checkout is allowed');
      receipt.set({subscription_attempted:true,checkout_id:body.custom_id});op='subscription';
    }else if(s.subscription_id&&p==='/v1/billing/subscriptions/'+s.subscription_id&&method==='GET'){}
    else if(s.subscription_id&&p==='/v1/billing/subscriptions/'+s.subscription_id+'/cancel'&&method==='POST'){
      if(s.cancel_attempted||body?.reason!=='Approved Phase 2E sandbox cancellation test')throw Error('Cancellation outside approved scope');
      receipt.set({cancel_attempted:true});
    }else if(p==='/v1/notifications/verify-webhook-signature'&&method==='POST'){
      const e=body?.webhook_event,resource=e?.resource;
      const id=e?.event_type==='PAYMENT.SALE.COMPLETED'?resource?.billing_agreement_id:resource?.id;
      if(!s.subscription_id||body.webhook_id!==s.webhook_id||!CERT.test(body.cert_url||'')||!EVENT_TYPES.includes(e?.event_type)||id!==s.subscription_id)throw Error('Webhook outside registered sandbox test scope');
    }else throw Error('PayPal operation outside Phase 2E scope');
    // No redirection and no accidental proxying of a caller-supplied URL.
    if(op&&inflight)throw Error('Creation in progress');
    if(op)inflight=true;
    try{
      const res=await transport(uri,{...opts,redirect:'error',signal:AbortSignal.timeout(20000)});
      if(op&&res.ok){
        const data=await res.clone().json();
        if(op==='webhook'&&ID.test(data.id||'')&&data.url===body.url)receipt.set({webhook_id:data.id});
        else if(op==='subscription'&&SUB.test(data.id||''))receipt.set({subscription_id:data.id});
        else throw Error('Creation result ambiguous; inspect sandbox dashboard, do not retry');
      }
      return res;
    }finally{if(op)inflight=false;}
  };
}
module.exports={BASE,EVENT_TYPES,CERT,createReceipt,providerAdapter};
