'use strict';
// This code is used only by the disposable Phase 2E test runner, never a deployed API.
const assert=require('node:assert/strict');
const http=require('node:http');
const {randomUUID,randomBytes}=require('node:crypto');
const {createClient}=require('@supabase/supabase-js');
const {createHandler,planMatches,PLANS}=require('./paypal-sandbox.cjs');
const {BASE,EVENT_TYPES,CERT,providerAdapter}=require('./phase2e-provider.cjs');
const ORIGIN='http://127.0.0.1:3000', DB='http://127.0.0.1:54321';
const must=(r,label)=>{if(r.error)throw Error(label+' failed');return r.data;};
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const plain=(res,status,value)=>{res.writeHead(status,{'Content-Type':'text/plain','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(value);};
const payload=()=>({...Object.fromEntries(['products','customers','sales','expenses','moves','leads','suppliers','purchases','team','campaigns','workflows','tasks','audit'].map(x=>[x,[]])),gateways:{}});
async function createSession({state,receipt,client,secret,transport,log=console.log}){
  if(process.env.VERCEL||process.env.VERCEL_ENV||state.API_URL!==DB||client!=='FAKE-CLIENT'||secret!=='FAKE-SECRET'||typeof transport!=='function'||transport===globalThis.fetch)throw Error('Phase 2F requires disposable local database and fake provider fixtures');
  const service=state.SERVICE_ROLE_KEY||state.SECRET_KEY,anon=state.ANON_KEY||state.PUBLISHABLE_KEY;
  assert.ok(service&&anon&&client&&secret);
  const admin=createClient(DB,service,options);
  const guarded=providerAdapter({receipt,transport});
  let token,expiry=0,handler,server,activeRequests=0;
  const events=new Map();
  async function pp(path,{method='GET',body}={}){
    if(!token||Date.now()>expiry){
      const r=await guarded(BASE+'/v1/oauth2/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(client+':'+secret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials'});
      if(!r.ok)throw Error('PayPal sandbox credentials rejected');
      const d=await r.json();token=d.access_token;expiry=Date.now()+Math.max(0,Number(d.expires_in)-60)*1000;
      if(!token)throw Error('PayPal sandbox token missing');
    }
    // Return status explicitly so cleanup can distinguish absent from failed.
    return guarded(BASE+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body)});
  }
  async function json(path,opts){
    const r=await pp(path,opts);if(!r.ok)throw Error('Sandbox API returned HTTP '+r.status);
    return r.status===204?{}:await r.json();
  }
  async function newOwner(){
    const email=randomUUID()+'@example.test',password=randomBytes(24).toString('base64url')+'aA1!';
    const {user}=must(await admin.auth.admin.createUser({email,password,email_confirm:true}),'Create fictional owner');
    const sdk=createClient(DB,anon,options);
    const {session}=must(await sdk.auth.signInWithPassword({email,password}),'Authenticate fictional owner');
    return {sdk,id:user.id,token:session.access_token,email,password};
  }
  const owner=await newOwner(),outsider=await newOwner(),workspace=randomUUID();
  const args={p_workspace:workspace,p_name:'Phase 2E fictional test',p_industry:'Other',p_country:'US',p_currency:'USD',p_payload:payload()};
  assert.equal(must(await owner.sdk.rpc('bf_create_workspace',args),'Create empty workspace'),1);
  const entitlement=async()=>must(await owner.sdk.rpc('bf_workspace_entitlement',{p_workspace:workspace}),'Read entitlement');
  const read=async()=>must(await owner.sdk.from('workspace_data').select('payload,revision').eq('workspace_id',workspace).single(),'Read workspace');
  const saved=()=>read();
  const save=async(data)=>{const current=await read();return owner.sdk.rpc('bf_save_workspace',{...args,p_payload:data,p_expected_revision:current.revision});};
  assert.equal((await entitlement()).can_write,false);
  assert.ok((await save({...payload(),products:[{id:'forbidden',name:'No access'}]})).error);
  assert.ok((await outsider.sdk.rpc('bf_workspace_entitlement',{p_workspace:workspace})).error);
  log('PASS: real local Auth, owner isolation and read-only before payment');
  // User can approve only the exact plan after its terms are verified.
  async function preflight(){
    const p=await json('/v1/billing/plans/'+PLANS.starter.paypal);
    if(!planMatches(p,PLANS.starter.paypal,2900))throw Error('Starter plan terms do not match USD 29 monthly');
  }
  async function webhookListener(){
    server=http.createServer({requestTimeout:20000,headersTimeout:10000,maxHeaderSize:16384},async(req,res)=>{
      if(req.method==='GET'&&req.url==='/health')return plain(res,200,'Phase 2E webhook only. No public CRM or database.');
      if(req.method!=='POST'||req.url!=='/paypal-webhook')return plain(res,404,'Not found');
      if(!handler)return plain(res,503,'Awaiting registration');
      if(activeRequests>=4)return plain(res,429,'Try again later');
      activeRequests++;
      try{
        const chunks=[];let n=0;
        for await(const chunk of req){n+=chunk.length;if(n>65536){plain(res,413,'Too large');return;}chunks.push(chunk);}
        const bytes=Buffer.concat(chunks);let e;try{e=JSON.parse(bytes.toString('utf8'));}catch{return plain(res,400,'Invalid JSON');}
        if(!EVENT_TYPES.includes(e?.event_type))return plain(res,200,'Ignored');
        const id=e.event_type==='PAYMENT.SALE.COMPLETED'?e.resource?.billing_agreement_id:e.resource?.id;
        const current=receipt.get().subscription_id;
        if(!current)return plain(res,503,'Awaiting checkout binding');
        if(id!==current)return plain(res,200,'Unrelated event ignored');
        if(!CERT.test(req.headers['paypal-cert-url']||''))return plain(res,403,'Sandbox certificate policy');
        const result=await handler(new Request(ORIGIN+'/api/paypal-sandbox?action=webhook',{method:'POST',headers:req.headers,body:bytes}));
        if(result.ok){
          const response=await result.json();
          if(response.received===true&&!events.has(e.id)){
            events.set(e.id,e.event_type);
            receipt.set({verified_events:[...events].map(([event_id,event_type])=>({event_id,event_type}))});
            log('PASS: signed registered sandbox event '+e.event_type);
          }
        }
        return plain(res,result.status,result.ok?'Received':'Verification or reconciliation pending');
      }catch{return plain(res,503,'Temporarily unavailable');}finally{activeRequests--;}
    });
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    return server.address().port;
  }
  async function register(url){
    await json('/v1/notifications/webhooks',{method:'POST',body:{url,event_types:EVENT_TYPES.map(name=>({name}))}});
    const id=receipt.get().webhook_id;assert.ok(id,'Registration not verified');
    const registered=await json('/v1/notifications/webhooks/'+id);
    assert.equal(registered.url,url);assert.deepEqual(registered.event_types.map(x=>x.name).sort(),[...EVENT_TYPES].sort());
    handler=createHandler({env:{PHASE_2D_LOCAL_TEST:'true',BILLING_SANDBOX_ENABLED:'true',
      BILLING_SANDBOX_SUPABASE_URL:DB,BILLING_SANDBOX_SUPABASE_SERVICE_KEY:service,BILLING_SANDBOX_APP_ORIGIN:ORIGIN,
      PAYPAL_SANDBOX_CLIENT_ID:client,PAYPAL_SANDBOX_CLIENT_SECRET:secret,PAYPAL_SANDBOX_MERCHANT_ID:'MONTHLY_ONLY',PAYPAL_SANDBOX_WEBHOOK_ID:id},fetcher:guarded});
    log('PASS: one temporary registered sandbox webhook');
  }
  async function call(action,body={}){
    if(!handler)throw Error('Webhook not registered');
    const r=await handler(new Request(ORIGIN+'/api/paypal-sandbox?action='+action,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,authorization:'Bearer '+owner.token},body:JSON.stringify({workspace_id:workspace,...body})}));
    if(!r.ok)throw Error('CRM billing operation '+action+' failed (HTTP '+r.status+'). Do not create another checkout.');
    return (await r.json()).checkout;
  }
  async function checkout(){
    const row=await call('checkout',{plan:'starter',billing_mode:'monthly'});
    assert.equal(row.checkout_id,receipt.get().checkout_id);assert.equal(row.amount_cents,2900);assert.equal(row.status,'pending');
    assert.equal((await entitlement()).can_write,false);
    assert.ok(row.approval_url);
    return row.approval_url;
  }
  const hasEvent=type=>[...events.values()].includes(type);
  async function getSubscription(){
    const id=receipt.get().subscription_id;assert.ok(id);
    const sub=await json('/v1/billing/subscriptions/'+id);
    if(sub.id!==id||sub.plan_id!==PLANS.starter.paypal||sub.custom_id!==receipt.get().checkout_id||String(sub.quantity)!=='1')
      throw Error('Subscription identity mismatch');
    return sub;
  }
  async function cancel(){
    const sub=await getSubscription();
    if(sub.status==='CANCELLED')return;
    if(!['ACTIVE','APPROVAL_PENDING','APPROVED','SUSPENDED'].includes(sub.status))throw Error('Unexpected sandbox subscription state; inspect manually');
    await json('/v1/billing/subscriptions/'+sub.id+'/cancel',{method:'POST',body:{reason:'Approved Phase 2E sandbox cancellation test'}});
  }
  async function removeWebhook(){
    const id=receipt.get().webhook_id;if(!id)return false;
    const r=await pp('/v1/notifications/webhooks/'+id,{method:'DELETE'});
    if(!r.ok&&r.status!==404)throw Error('Webhook removal not confirmed');
    const check=await pp('/v1/notifications/webhooks/'+id);
    if(check.status!==404)throw Error('Webhook removal not verified');
    receipt.set({webhook_removed:true});return true;
  }
  async function waitFor(predicate,{timeout=180000,aborted=()=>false}={}){
    const stop=Date.now()+timeout;
    while(Date.now()<stop&&!aborted()){const val=await predicate();if(val)return val;await sleep(1500);}
    throw Error('Test wait expired or interrupted; do not retry checkout');
  }
  async function paid(){
    const e=await entitlement();
    if(e.state==='review')throw Error('Payment evidence needs review');
    if(e.state!=='paid'||!hasEvent('PAYMENT.SALE.COMPLETED')||!hasEvent('BILLING.SUBSCRIPTION.ACTIVATED')||!hasEvent('BILLING.SUBSCRIPTION.CREATED'))return false;
    const sub=await getSubscription(),last=sub.billing_info?.last_payment;
    assert.equal(sub.status,'ACTIVE');assert.equal(last?.amount?.currency_code,'USD');assert.equal(Number(last?.amount?.value),29);
    assert.equal(Date.parse(e.access_until),Date.parse(sub.billing_info.next_billing_time));
    receipt.set({verified_paid_through:e.access_until,verified_payment_usd:29});
    return e;
  }
  async function cancelled(paidThrough){
    const e=await entitlement();
    if(e.state==='review')throw Error('Cancellation evidence needs review');
    if(e.state!=='cancelled_paid'||!hasEvent('BILLING.SUBSCRIPTION.CANCELLED'))return false;
    assert.equal((await getSubscription()).status,'CANCELLED');
    assert.equal(e.access_until,paidThrough);assert.equal(e.can_write,true);
    receipt.set({verified_cancelled:true});return e;
  }
  return {preflight,webhookListener,register,checkout,call,entitlement,read,saved,save,owner,workspace,
    getSubscription,waitFor,paid,cancel,cancelled,removeWebhook,hasEvent,close:()=>new Promise(r=>server?server.close(r):r()),receipt};
}
module.exports={createSession,ORIGIN,DB,payload,must};
