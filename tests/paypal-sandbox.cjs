'use strict';
// Real local Supabase Auth/PostgREST and SQL; fake PayPal HTTP responses.
// No PayPal credentials or hosted databases are used.
const assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {createClient}=require('@supabase/supabase-js');
const {createHandler,PLANS,config}=require('../server/paypal-sandbox.cjs');
const ORIGIN='http://localhost:3000', merchant='TESTMERCHANT';
const validHeaders={'paypal-auth-algo':'SHA256withRSA','paypal-cert-url':'https://api-m.sandbox.paypal.com/v1/notifications/certs/TEST-CERT','paypal-transmission-id':'test','paypal-transmission-sig':'valid-test','paypal-transmission-time':new Date().toISOString()};
const ppResponse=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
function fakePayPal(){
  const orders=new Map(),subs=new Map(),requests=new Map(),captures=new Map();
  const allPlans=Object.entries(PLANS).map(([code,p])=>[p.paypal,{
    id:p.paypal,status:'ACTIVE',product_id:'BUSINESSFLOW360AI',
    billing_cycles:[{tenure_type:'REGULAR',total_cycles:0,frequency:{interval_unit:'MONTH',interval_count:1},
      pricing_scheme:{fixed_price:{currency_code:'USD',value:(p.monthly/100).toFixed(2)}}}],
    payment_preferences:{setup_fee:{currency_code:'USD',value:'0.00'}}
  }]);
  const plans=new Map(allPlans);
  const fetch=async (url,opts={})=>{
    assert.equal(new URL(url).origin,'https://api-m.sandbox.paypal.com','Never call real PayPal');
    const path=new URL(url).pathname,method=opts.method||'GET',body=opts.body&&typeof opts.body==='string'&&opts.body.startsWith('{')?JSON.parse(opts.body):null;
    if(path==='/v1/oauth2/token')return ppResponse({access_token:'fake-token',expires_in:3600});
    if(path==='/v1/notifications/verify-webhook-signature')return ppResponse({verification_status:body.transmission_sig==='valid-test'?'SUCCESS':'FAILURE'});
    if(path.startsWith('/v1/billing/plans/'))return ppResponse(plans.get(path.split('/').at(-1)));
    if(path==='/v2/checkout/orders'&&method==='POST'){
      const req=opts.headers['PayPal-Request-Id'];if(requests.has(req))return ppResponse(orders.get(requests.get(req)));
      const id='ORDER-'+orders.size;
      assert.equal(body.intent,'CAPTURE');assert.equal(body.purchase_units[0].payee.merchant_id,merchant);
      const order={...body,id,status:'CREATED',links:[{rel:'approve',href:'https://www.sandbox.paypal.com/checkoutnow?token='+id}]};
      orders.set(id,order);requests.set(req,id);return ppResponse(order,201);
    }
    if(path==='/v1/billing/subscriptions'&&method==='POST'){
      const req=opts.headers['PayPal-Request-Id'];if(requests.has(req))return ppResponse(subs.get(requests.get(req)));
      const id='I-SUB-'+subs.size;assert.equal(body.quantity,'1');
      const sub={...body,id,status:'APPROVAL_PENDING',plan_overridden:false,links:[{rel:'approve',href:'https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token='+id}]};
      subs.set(id,sub);requests.set(req,id);return ppResponse(sub,201);
    }
    if(path.startsWith('/v1/billing/subscriptions/'))return ppResponse(subs.get(path.split('/').at(-1)));
    if(path.startsWith('/v2/checkout/orders/')){
      const id=path.split('/')[4],order=orders.get(id);assert.ok(order);
      if(path.endsWith('/capture')){
        assert.equal(order.status,'APPROVED');
        const req=opts.headers['PayPal-Request-Id'];assert.ok(req);
        if(!captures.has(req)){
          const payment={id:'CAP-'+captures.size,status:'COMPLETED',final_capture:true,amount:order.purchase_units[0].amount};
          captures.set(req,payment);
          order.purchase_units[0].payments={captures:[payment]};
          order.status='COMPLETED';
        }return ppResponse(order,201);
      }return ppResponse(order);
    }
    throw Error('Unexpected fake API route');
  };
  return {fetch,orders,subs,plans,captures};
}
function must(r){if(r.error)throw Error(r.error.message);return r.data;}
async function main(){
  const state=JSON.parse(execFileSync('supabase',['status','-o','json'],{encoding:'utf8'}));
  const url=state.API_URL,anon=state.ANON_KEY||state.PUBLISHABLE_KEY,service=state.SERVICE_ROLE_KEY||state.SECRET_KEY;
  assert.ok(['http://127.0.0.1:54321','http://localhost:54321'].includes(url));assert.ok(anon&&service);
  const env={PHASE_2D_LOCAL_TEST:'true',BILLING_SANDBOX_ENABLED:'true',BILLING_SANDBOX_SUPABASE_URL:url,BILLING_SANDBOX_SUPABASE_SERVICE_KEY:service,
    BILLING_SANDBOX_APP_ORIGIN:ORIGIN,PAYPAL_SANDBOX_CLIENT_ID:'fake',PAYPAL_SANDBOX_CLIENT_SECRET:'fake',
    PAYPAL_SANDBOX_MERCHANT_ID:merchant,PAYPAL_SANDBOX_WEBHOOK_ID:'TESTWEBHOOK'};
  assert.equal(config({...env,VERCEL_ENV:'production'}),null);
  assert.equal(config({...env,BILLING_SANDBOX_ENABLED:'false'}),null);
  assert.equal(config({...env,BILLING_SANDBOX_SUPABASE_URL:'https://mjxteimmzowaqsjhuzoz.supabase.co'}),null);
  assert.equal(config({...env,BILLING_SANDBOX_SUPABASE_SERVICE_KEY:''}),null);
  const disabled=createHandler({env:{},fetcher:()=>{throw Error('Disabled must not call network');}});
  assert.equal((await disabled(new Request(ORIGIN+'/api/paypal-sandbox'))).status,503);
  const fake=fakePayPal(),handler=createHandler({env,fetcher:fake.fetch});
  const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
  const admin=createClient(url,service,options);
  async function account(){
    const email=randomUUID()+'@example.test',password=randomBytes(24).toString('base64url')+'aA1!';
    const {user}=must(await admin.auth.admin.createUser({email,password,email_confirm:true}));
    const client=createClient(url,anon,options);
    const {session}=must(await client.auth.signInWithPassword({email,password}));
    return {client,id:user.id,token:session.access_token};
  }
  const a=await account(),b=await account();
  const payload=Object.fromEntries(['products','customers','sales','expenses','moves','leads','suppliers','purchases','team','campaigns','workflows','tasks','audit'].map(x=>[x,[]]));payload.gateways={};
  async function workspace(owner){
    const id=randomUUID();must(await owner.client.rpc('bf_create_workspace',{p_workspace:id,p_name:'Sandbox test',p_industry:'Other',p_country:'US',p_currency:'USD',p_payload:payload}));return id;
  }
  async function call(action,owner,body,extra={}){
    const headers={'content-type':'application/json',origin:ORIGIN,...(owner?{authorization:'Bearer '+owner.token}:{}),...extra};
    const response=await handler(new Request(ORIGIN+'/api/paypal-sandbox?action='+action,{method:'POST',headers,body:JSON.stringify(body)}));
    return {status:response.status,body:await response.json()};
  }
  const w=await workspace(a);
  const entitlement=async id=>must(await a.client.rpc('bf_workspace_entitlement',{p_workspace:id}));
  assert.equal((await entitlement(w)).can_write,false);
  assert.equal((await call('status',null,{workspace_id:w})).status,401);
  assert.equal((await call('status',b,{workspace_id:w})).status,403);
  assert.equal((await call('checkout',b,{workspace_id:w,plan:'starter',billing_mode:'one_time'})).status,403);
  assert.ok((await a.client.rpc('bf_sandbox_checkout',{p_user:a.id,p_workspace:w,p_plan:'starter',p_mode:'monthly'})).error);
  assert.ok((await a.client.rpc('bf_sandbox_record',{p_checkout:randomUUID(),p_provider:'X',p_status:'confirmed',p_payment:'X',p_paid_through:null,p_last_payment_at:null,p_event:null,p_event_type:null})).error);
  const checkout=async (workspace_id,plan,billing_mode)=>call('checkout',a,{workspace_id,plan,billing_mode,amount_cents:1,provider_id:'attacker'});
  let r=await checkout(w,'starter','one_time');assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.body.checkout.amount_cents,29900);
  const first=r.body.checkout;
  r=await checkout(w,'starter','one_time');assert.equal(r.body.checkout.checkout_id,first.checkout_id);assert.equal(fake.orders.size,1);
  assert.equal((await checkout(w,'professional','one_time')).status,409);
  assert.equal((await call('capture',b,{workspace_id:w})).status,403);
  assert.equal((await call('capture',a,{workspace_id:w})).body.checkout.status,'pending');assert.equal(fake.captures.size,0);
  const order=[...fake.orders.values()][0];order.status='APPROVED';
  assert.equal((await call('reconcile',a,{workspace_id:w})).body.checkout.status,'pending');assert.equal(fake.captures.size,0);
  r=await call('capture',a,{workspace_id:w});assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.body.checkout.status,'confirmed');
  assert.equal(fake.captures.size,1);
  assert.equal((await call('capture',a,{workspace_id:w})).body.checkout.status,'confirmed');assert.equal(fake.captures.size,1);
  const event={id:'TEST-REFUND',event_type:'PAYMENT.CAPTURE.REFUNDED',resource:{id:'REF-TEST',supplementary_data:{related_ids:{order_id:order.id}}}};
  assert.equal((await call('webhook',null,event,{...validHeaders,'paypal-transmission-sig':'forged'})).status,403);
  assert.equal((await call('status',a,{workspace_id:w})).body.checkout.status,'confirmed');
  assert.equal((await call('webhook',null,event,validHeaders)).status,200);
  assert.equal((await call('webhook',null,event,validHeaders)).status,200);
  assert.equal((await call('capture',a,{workspace_id:w})).body.checkout.status,'review');
  const eventRow=must(await admin.rpc('bf_sandbox_lookup',{p_provider:order.id,p_payment:null}));assert.equal(eventRow.status,'review');

  // Verify price mapping for all six offers; monthly activation alone must not confirm payment.
  for(const [code,price] of Object.entries(PLANS)){
    for(const mode of ['monthly','one_time']){
      const wi=await workspace(a);
      r=await checkout(wi,code,mode);assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.body.checkout.amount_cents,price[mode]);
      if(mode==='monthly'){
        const sub=[...fake.subs.values()].at(-1);assert.equal(sub.plan_id,price.paypal);sub.status='ACTIVE';sub.billing_info={failed_payments_count:0};
        r=await call('reconcile',a,{workspace_id:wi});assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.body.checkout.status,'pending');
        sub.billing_info={failed_payments_count:0,last_payment:{amount:{currency_code:'USD',value:(price.monthly/100).toFixed(2)},time:new Date().toISOString()},next_billing_time:new Date(Date.now()+30*86400000).toISOString()};
        const activation={id:'ACT-'+code,event_type:'BILLING.SUBSCRIPTION.ACTIVATED',resource:{id:sub.id}};
        assert.equal((await call('webhook',null,activation,validHeaders)).status,200);
        assert.equal((await call('status',a,{workspace_id:wi})).body.checkout.status,'confirmed');
        const paid=await entitlement(wi);assert.equal(paid.state,'paid');assert.equal(paid.can_write,true);
        const cancelled={id:'CANCEL-'+code,event_type:'BILLING.SUBSCRIPTION.CANCELLED',resource:{id:sub.id}};
        sub.status='CANCELLED';assert.equal((await call('webhook',null,cancelled,validHeaders)).status,200);
        assert.equal((await call('status',a,{workspace_id:wi})).body.checkout.status,'cancelled');
        const cancelledAccess=await entitlement(wi);assert.equal(cancelledAccess.state,'cancelled_paid');
        assert.equal(cancelledAccess.can_write,true);assert.equal(cancelledAccess.access_until,paid.access_until);
      }else{
        const o=[...fake.orders.values()].at(-1);o.status='APPROVED';o.purchase_units[0].amount.value='0.01';
        const count=fake.captures.size;assert.equal((await call('capture',a,{workspace_id:wi})).status,409);assert.equal(fake.captures.size,count);
      }
    }
  }
  const wrong=await workspace(a);
  fake.plans.get(PLANS.starter.paypal).billing_cycles[0].pricing_scheme.fixed_price.value='0.01';
  assert.equal((await checkout(wrong,'starter','monthly')).status,409);
  assert.equal((await call('status',a,{workspace_id:wrong})).body.checkout,null);
  console.log('PASS: isolated real database + mocked PayPal: all six server prices, wrong price rejection, owner/anonymous denial, retry and capture idempotence, verified webhook refunds/cancellation, forged webhook rejection, subscription payment evidence, and production guard.');
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={fakePayPal,validHeaders};
