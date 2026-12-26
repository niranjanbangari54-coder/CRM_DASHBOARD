'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHandler}=require('../server/paypal-sandbox.cjs');
const {providerAdapter}=require('../server/phase2e-provider.cjs');
const {validHeaders}=require('./paypal-sandbox.cjs');
const env={PHASE_2D_LOCAL_TEST:'true',BILLING_SANDBOX_ENABLED:'true',BILLING_SANDBOX_SUPABASE_URL:'http://127.0.0.1:54321',
 BILLING_SANDBOX_SUPABASE_SERVICE_KEY:'FAKE',PAYPAL_SANDBOX_CLIENT_ID:'FAKE',PAYPAL_SANDBOX_CLIENT_SECRET:'FAKE',PAYPAL_SANDBOX_MERCHANT_ID:'FAKE',PAYPAL_SANDBOX_WEBHOOK_ID:'FAKE',BILLING_SANDBOX_APP_ORIGIN:'http://localhost:3000'};
const body=JSON.stringify({id:'EVENT-1',event_type:'BILLING.SUBSCRIPTION.CREATED',resource:{id:'I-FAKE'}});
test('disabled exposed route cannot initialize or process a billing operation',async()=>{
 const {default:route}=await import('../api/paypal-sandbox.mjs');
 for(const action of ['checkout','capture','webhook','reconcile','status']){
  const r=await route.fetch(new Request('https://example.test/api/paypal-sandbox?action='+action,{method:'POST',body}));
  assert.equal(r.status,503);assert.equal(r.headers.get('cache-control'),'no-store');
 }
 assert.throws(()=>providerAdapter({receipt:{}}),/fake transport/);
 assert.throws(()=>providerAdapter({receipt:{},transport:globalThis.fetch}),/fake transport/);
});
test('malformed webhook requests fail before provider or database operations',async()=>{
 let calls=0;
 const handler=createHandler({env,fetcher:async()=>{calls++;throw Error('Unexpected provider call');},clientFactory:()=>({rpc:async()=>{calls++;throw Error('Unexpected db call');}})});
 const cases=[
 ['webhook',body,{'content-type':'application/jsonx'},415],
 ['webhook',body,{'content-type':'application/json; charset=latin1'},415],
 ['webhook',body,{'content-length':'70000'},413],
 ['webhook',' '.repeat(65537),{},413],
 ['webhook',new Uint8Array([123,34,255,34,58,49,125]),{},400],
 ['webhook','[]',{},400],
 ['webhook',JSON.stringify({id:'EVENT',event_type:'x',resource:[]}),{},400],
 ['webhook',body,{'paypal-cert-url':'https://api.paypal.com/v1/notifications/certs/ABC'},400],
 ['webhook',body,{'paypal-cert-url':'https://api-m.sandbox.paypal.com.evil.test/v1/notifications/certs/ABC'},400],
 ['webhook',body,{'paypal-cert-url':'https://api-m.sandbox.paypal.com/v1/notifications/certs/ABC?redirect=x'},400],
 ['webhook',body,{'paypal-auth-algo':'SHA1withRSA'},400],
 ['webhook',body,{'paypal-transmission-time':'not-a-date'},400],
 ['webhook&action=checkout',body,{},400],
 ];
 for(const [action,data,h,status] of cases){
  const r=await handler(new Request('http://localhost:3000/api/paypal-sandbox?action='+action,{method:'POST',headers:{...validHeaders,'content-type':'application/json',...h},body:data}));
  assert.equal(r.status,status,action+' '+JSON.stringify(h));assert.equal(r.headers.get('cache-control'),'no-store');
 }
 assert.equal(calls,0);
});
