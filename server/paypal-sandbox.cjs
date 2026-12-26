'use strict';
const {createClient}=require('@supabase/supabase-js');
const PLANS=Object.freeze({
  starter:Object.freeze({monthly:2900,one_time:29900,paypal:'P-7TW24613MS275510ANMW4TRY'}),
  professional:Object.freeze({monthly:7900,one_time:79900,paypal:'P-7YS88123AW666615UNMW4VPQ'}),
  business:Object.freeze({monthly:14900,one_time:149900,paypal:'P-7G756937NK501443ENMW4WMI'})
});
const BASE='https://api-m.sandbox.paypal.com';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PPID=/^[A-Za-z0-9_-]{1,128}$/;
const LIVE_DB='mjxteimmzowaqsjhuzoz.supabase.co';
const MAX_BODY=65536;
const CERT=/^https:\/\/api(?:-m)?\.sandbox\.paypal\.com\/v1\/notifications\/certs\/[A-Za-z0-9_-]{1,128}$/;
class Failure extends Error { constructor(status,message){super(message);this.status=status;} }
const fail=(status,message)=>{throw new Failure(status,message);};
const isId=id=>typeof id==='string'&&PPID.test(id);
const money=(value,cents)=>value?.currency_code==='USD'&&typeof value.value==='string'&&/^\d+(?:\.\d{1,2})?$/.test(value.value)&&Math.round(Number(value.value)*100)===cents;
const usd=cents=>(cents/100).toFixed(2);
function approval(response){
  const href=response?.links?.find(x=>x.rel==='approve'||x.rel==='payer-action')?.href;
  try{
    const url=new URL(href);
    if(url.origin==='https://www.sandbox.paypal.com'&&!url.username&&!url.password&&href.length<=2048)return href;
  }catch{}
  fail(502,'Sandbox approval link not verified.');
}
function config(env){
  if(env.BILLING_SANDBOX_ENABLED!=='true'||env.PHASE_2D_LOCAL_TEST!=='true'||env.VERCEL||env.VERCEL_ENV)return null;
  // A separate explicit test database and origin are required, never use app's existing production configuration.
  const url=(env.BILLING_SANDBOX_SUPABASE_URL||'').replace(/\/$/,'');
  const key=env.BILLING_SANDBOX_SUPABASE_SERVICE_KEY;
  const client=env.PAYPAL_SANDBOX_CLIENT_ID, secret=env.PAYPAL_SANDBOX_CLIENT_SECRET;
  const merchant=env.PAYPAL_SANDBOX_MERCHANT_ID, webhook=env.PAYPAL_SANDBOX_WEBHOOK_ID;
  let db,app;
  try{db=new URL(url);app=new URL(env.BILLING_SANDBOX_APP_ORIGIN);}catch{return null;}
  if(db.host===LIVE_DB||db.host==='crmdashboard-gilt.vercel.app'||app.host==='crmdashboard-gilt.vercel.app')return null;
  const local=db.origin==='http://127.0.0.1:54321'||db.origin==='http://localhost:54321';
  if(!local)return null;
  if(db.origin!==url||app.origin!==env.BILLING_SANDBOX_APP_ORIGIN||
    !['http://127.0.0.1:3000','http://localhost:3000'].includes(app.origin))return null;
  if(!key||!client||!secret||!isId(merchant)||!isId(webhook))return null;
  return {url,key,client,secret,merchant,webhook,origin:app.origin};
}
function paypal(c,fetcher){
  let token,tokenExpiry=0;
  async function accessToken(){
    if(token&&Date.now()<tokenExpiry)return token;
    const r=await fetcher(BASE+'/v1/oauth2/token',{method:'POST',headers:{
      Authorization:'Basic '+Buffer.from(c.client+':'+c.secret).toString('base64'),
      'Content-Type':'application/x-www-form-urlencoded'
    },body:'grant_type=client_credentials',signal:AbortSignal.timeout(10000),redirect:'error'});
    if(!r.ok)fail(502,'PayPal sandbox authentication failed.');
    const data=await r.json();
    if(typeof data.access_token!=='string'||!data.access_token)fail(502,'PayPal sandbox authentication failed.');
    token=data.access_token;tokenExpiry=Date.now()+Math.max(0,Number(data.expires_in||0)-60)*1000;
    return token;
  }
  return async function request(path,{method='GET',body,idempotency}={}){
    // Only constructed, fixed sandbox API paths are fetched; never follow webhook links.
    const headers={Authorization:'Bearer '+await accessToken(),'Content-Type':'application/json',Prefer:'return=representation'};
    if(idempotency)headers['PayPal-Request-Id']=idempotency;
    const r=await fetcher(BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!r.ok)fail(502,'PayPal sandbox request failed. Check status before retrying.');
    return r.status===204?{}:r.json();
  };
}
function planMatches(plan,expected,cents){
  const cycles=plan?.billing_cycles,cycle=cycles?.[0];
  const setup=plan?.payment_preferences?.setup_fee;
  return plan?.id===expected&&plan.status==='ACTIVE'&&plan.product_id==='BUSINESSFLOW360AI'&&
    Array.isArray(cycles)&&cycles.length===1&&cycle?.tenure_type==='REGULAR'&&cycle.total_cycles===0&&
    cycle.frequency?.interval_unit==='MONTH'&&cycle.frequency?.interval_count===1&&
    money(cycle.pricing_scheme?.fixed_price,cents)&&!cycle.pricing_scheme?.tiers?.length&&
    (!setup||money(setup,0))&&(!plan.taxes||Number(plan.taxes.percentage)===0);
}
function orderUnit(order,row,c){
  const units=order?.purchase_units,unit=units?.[0];
  if(order?.id!==row.provider_id||order.intent!=='CAPTURE'||!Array.isArray(units)||units.length!==1||
    unit.custom_id!==row.id||unit.reference_id!==row.id||unit.payee?.merchant_id!==c.merchant||!money(unit.amount,row.amount_cents))
    fail(409,'Order identity, receiver or price did not verify.');
  return unit;
}
function orderEvidence(order,row,c){
  const unit=orderUnit(order,row,c);
  const captures=unit.payments?.captures||[];
  if(captures.some(x=>['REFUNDED','PARTIALLY_REFUNDED','REVERSED','DECLINED','FAILED'].includes(x.status))||order.status==='VOIDED')
    return {status:'review'};
  if(order.status!=='COMPLETED')return {status:'pending'};
  if(captures.length!==1||!isId(captures[0].id)||captures[0].status!=='COMPLETED'||
    captures[0].final_capture!==true||!money(captures[0].amount,row.amount_cents))return {status:'review'};
  return {status:'confirmed',payment:captures[0].id};
}
function subscriptionEvidence(sub,row){
  if(sub?.id!==row.provider_id||sub.plan_id!==PLANS[row.plan_code].paypal||sub.custom_id!==row.id||
    sub.plan_overridden===true||String(sub.quantity)!=='1')fail(409,'Subscription identity or plan did not verify.');
  const bill=sub.billing_info, last=bill?.last_payment;
  if(['SUSPENDED','EXPIRED'].includes(sub.status))return {status:'review'};
  if(bill&&(bill.failed_payments_count==null||Number(bill.failed_payments_count)!==0||
      (bill.outstanding_balance&&!money(bill.outstanding_balance,0))))return {status:'review'};
  if(sub.status==='CANCELLED'){
    // Cancelled API records typically omit next billing time. Only preserve a
    // previously verified period; require matching last payment if one exists.
    if(row.last_payment_at&&(!last||!money(last.amount,row.amount_cents)||
        Date.parse(last.time)!==Date.parse(row.last_payment_at)))return {status:'review'};
    if(row.last_payment_at&&!bill)return {status:'review'};
    return {status:'cancelled'};
  }
  if(sub.status!=='ACTIVE')return {status:'pending'};
  if(!last)return {status:'pending'};
  const next=Date.parse(bill.next_billing_time),paid=Date.parse(last.time);
  if(!money(last.amount,row.amount_cents)||!Number.isFinite(paid)||paid>Date.now()+300000||
     paid<Date.parse(row.created_at)-300000||!Number.isFinite(next)||next<=paid||
     next>paid+32*86400000)return {status:'review'};
  return {status:'confirmed',paidThrough:new Date(next).toISOString(),lastPaymentAt:new Date(paid).toISOString()};
}
function publicRow(row){
  if(!row)return null;
  return {checkout_id:row.id,plan:row.plan_code,billing_mode:row.billing_mode,amount_cents:row.amount_cents,currency:'USD',
    status:row.status,paid_through:row.paid_through||null,
    approval_url:row.status==='pending'&&row.approval_url?approval({links:[{rel:'approve',href:row.approval_url}]}):null};
}
async function readBody(request){
  if(!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(request.headers.get('content-type')||''))fail(415,'JSON required.');
  const declared=request.headers.get('content-length');
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX_BODY))fail(413,'Request too large.');
  const reader=request.body?.getReader();
  if(!reader)fail(400,'Request body required.');
  let size=0;const parts=[];
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;
      if(size>MAX_BODY){await reader.cancel();fail(413,'Request too large.');}parts.push(Buffer.from(value));}
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)));
    if(!data||typeof data!=='object'||Array.isArray(data))fail(400,'JSON object required.');
    return data;
  }catch(e){if(e instanceof Failure)throw e;fail(400,'Invalid JSON.');}
}
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const subscriptionEvents=new Set(['BILLING.SUBSCRIPTION.CREATED','BILLING.SUBSCRIPTION.ACTIVATED','BILLING.SUBSCRIPTION.UPDATED','BILLING.SUBSCRIPTION.CANCELLED','BILLING.SUBSCRIPTION.SUSPENDED','BILLING.SUBSCRIPTION.EXPIRED','BILLING.SUBSCRIPTION.PAYMENT.FAILED']);
const saleEvents=new Set(['PAYMENT.SALE.COMPLETED','PAYMENT.SALE.REFUNDED','PAYMENT.SALE.REVERSED']);
const orderEvents=new Set(['CHECKOUT.ORDER.APPROVED','CHECKOUT.ORDER.COMPLETED','CHECKOUT.ORDER.VOIDED']);
const captureEvents=new Set(['PAYMENT.CAPTURE.COMPLETED','PAYMENT.CAPTURE.PENDING','PAYMENT.CAPTURE.DENIED','PAYMENT.CAPTURE.REFUNDED','PAYMENT.CAPTURE.REVERSED']);
const reviewEvents=new Set(['BILLING.SUBSCRIPTION.SUSPENDED','BILLING.SUBSCRIPTION.EXPIRED','BILLING.SUBSCRIPTION.PAYMENT.FAILED','PAYMENT.SALE.REFUNDED','PAYMENT.SALE.REVERSED','PAYMENT.CAPTURE.REFUNDED','PAYMENT.CAPTURE.REVERSED','PAYMENT.CAPTURE.DENIED','CHECKOUT.ORDER.VOIDED']);

function createHandler({env=process.env,fetcher=globalThis.fetch,clientFactory=createClient}={}){
  const c=config(env);
  // Phase 2D cannot contact PayPal: tests must supply an in-process fake provider.
  if(!c||fetcher===globalThis.fetch)return async()=>reply(503,{error:'Sandbox billing disabled.'});
  const db=clientFactory(c.url,c.key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const pp=paypal(c,fetcher);
  async function rpc(name,args){
    const {data,error}=await db.rpc(name,args);
    if(error){
      if(error.code==='42501')fail(403,'Workspace access denied.');
      if(error.code==='23505')fail(409,'Existing sandbox checkout needs review before another plan.');
      fail(503,'Sandbox database operation unavailable.');
    }
    return data;
  }
  async function user(request){
    const token=request.headers.get('authorization')?.match(/^Bearer ([^\s,]+)$/i)?.[1];
    if(!token||token.length>8192)fail(401,'Sign-in required.');
    const {data,error}=await db.auth.getUser(token);
    if(error||!UUID.test(data?.user?.id||''))fail(401,'Sign-in required.');
    return data.user.id;
  }
  async function verifyPlan(row){
    const expected=PLANS[row.plan_code];
    if(!expected||row.amount_cents!==expected[row.billing_mode])fail(409,'Database price does not match configured plan.');
    if(row.billing_mode==='monthly'&&!planMatches(await pp('/v1/billing/plans/'+expected.paypal),expected.paypal,row.amount_cents))fail(409,'PayPal monthly plan price or terms did not verify.');
  }
  async function record(row,evidence,event){
    return rpc('bf_sandbox_record',{p_checkout:row.id,p_provider:row.provider_id,p_status:evidence.status,
      p_payment:evidence.payment||null,p_paid_through:evidence.paidThrough||null,p_last_payment_at:evidence.lastPaymentAt||null,p_event:event?.id||null,p_event_type:event?.event_type||null});
  }
  async function reconcile(row,event,capture=false){
    if(!row?.provider_id||row.status==='review')return row;
    await verifyPlan(row);
    let evidence;
    if(row.billing_mode==='monthly'){
      const sub=await pp('/v1/billing/subscriptions/'+row.provider_id);
      evidence=subscriptionEvidence(sub,row);
      // Do not acknowledge a signed cancellation while the provider's read
      // still says ACTIVE; retry until authoritative status agrees.
      if(event?.event_type==='BILLING.SUBSCRIPTION.CANCELLED'&&evidence.status!=='cancelled'&&evidence.status!=='review')
        fail(503,'Cancellation awaiting provider confirmation.');
      // Confirmed cancellation is terminal; a stale ACTIVE response cannot
      // grant or extend paid access, even if the event arrives out of order.
    }else{
      const path='/v2/checkout/orders/'+row.provider_id;
      let order=await pp(path);
      orderUnit(order,row,c);
      if(capture&&order.status==='APPROVED'&&!(order.purchase_units[0].payments?.captures||[]).length){
        await pp(path+'/capture',{method:'POST',body:{},idempotency:row.capture_request_id});
        order=await pp(path);
      }
      evidence=orderEvidence(order,row,c);
    }
    return record(row,evidence,event);
  }
  async function webhooks(request,event){
    if(!isId(event.id)||typeof event.event_type!=='string'||!event.resource||typeof event.resource!=='object'||Array.isArray(event.resource))fail(400,'Invalid webhook.');
    const names={'auth_algo':'paypal-auth-algo','cert_url':'paypal-cert-url','transmission_id':'paypal-transmission-id','transmission_sig':'paypal-transmission-sig','transmission_time':'paypal-transmission-time'};
    const headers=Object.fromEntries(Object.entries(names).map(([k,v])=>[k,request.headers.get(v)]));
    if(Object.values(headers).some(v=>!v||v.length>4096))fail(400,'Missing webhook verification headers.');
    if(headers.auth_algo!=='SHA256withRSA'||!CERT.test(headers.cert_url)||!isId(headers.transmission_id)||!Number.isFinite(Date.parse(headers.transmission_time)))fail(400,'Invalid webhook verification headers.');
    const verdict=await pp('/v1/notifications/verify-webhook-signature',{method:'POST',body:{...headers,webhook_id:c.webhook,webhook_event:event}});
    if(verdict.verification_status!=='SUCCESS')fail(403,'Webhook signature rejected.');
    const type=event.event_type,r=event.resource;
    let provider=null,payment=null;
    if(subscriptionEvents.has(type)||orderEvents.has(type))provider=r.id;
    else if(saleEvents.has(type))provider=r.billing_agreement_id;
    else if(captureEvents.has(type)){
      provider=r.supplementary_data?.related_ids?.order_id;
      if(!provider){
        if(type==='PAYMENT.CAPTURE.REFUNDED'){
          const up=r.links?.find(x=>x.rel==='up')?.href;
          // Extract a capture identifier only, without following the link.
          const match=typeof up==='string'&&up.match(/^https:\/\/api(?:-m)?\.sandbox\.paypal\.com\/v2\/payments\/captures\/([A-Za-z0-9_-]{1,128})$/);
          payment=match?match[1]:null;
        }else payment=r.id;
      }
    }else return reply(200,{ignored:true});
    if((provider&&!isId(provider))||(payment&&!isId(payment))||(!provider&&!payment))fail(503,'Verified event requires reconciliation.');
    const row=await rpc('bf_sandbox_lookup',{p_provider:provider||null,p_payment:payment||null});
    if(!row)fail(503,'Verified event requires reconciliation.');
    if((subscriptionEvents.has(type)||saleEvents.has(type))!==(row.billing_mode==='monthly'))fail(409,'Webhook billing mode mismatch.');
    if(reviewEvents.has(type))await record(row,{status:'review'},event);
    else if(row.status==='review')await record(row,{status:'review'},event);
    else await reconcile(row,event,false);
    return reply(200,{received:true});
  }
  return async function handler(request){
    try{
      if(request.method!=='POST')return reply(405,{error:'Use POST.'});
      const search=new URL(request.url).searchParams;
      if(search.size!==1||search.getAll('action').length!==1)fail(400,'Invalid action.');
      const action=search.get('action');
      if(action==='webhook')return await webhooks(request,await readBody(request));
      const origin=request.headers.get('origin');
      if(origin&&origin!==c.origin)fail(403,'Origin rejected.');
      const u=await user(request);
      const input=await readBody(request),w=input.workspace_id;
      if(!UUID.test(w||''))fail(400,'Invalid workspace.');
      if(!['status','checkout','reconcile','capture'].includes(action))fail(404,'Unknown action.');
      const lookup={p_user:u,p_workspace:w,p_plan:null,p_mode:null};
      if(action==='status')return reply(200,{sandbox:true,checkout:publicRow(await rpc('bf_sandbox_checkout',lookup))});
      if(action==='checkout'){
        const plan=input.plan,mode=input.billing_mode;
        if(!Object.hasOwn(PLANS,plan)||!['monthly','one_time'].includes(mode))fail(400,'Invalid plan.');
        // Never accept prices, provider IDs or return URLs from the caller.
        await rpc('bf_sandbox_checkout',lookup); // Check ownership before any PayPal request.
        const proposed={plan_code:plan,billing_mode:mode,amount_cents:PLANS[plan][mode]};
        await verifyPlan(proposed);
        let row=await rpc('bf_sandbox_checkout',{...lookup,p_plan:plan,p_mode:mode});
        await verifyPlan(row);
        if(row.provider_id)return reply(200,{sandbox:true,checkout:publicRow(row)});
        if(Date.now()-Date.parse(row.created_at)>3600000)fail(409,'Stale checkout needs review before retrying.');
        const returnURL=c.origin+'/?paypal_sandbox=return&workspace='+encodeURIComponent(w);
        const cancelURL=c.origin+'/?paypal_sandbox=cancel&workspace='+encodeURIComponent(w);
        let response;
        if(mode==='monthly')response=await pp('/v1/billing/subscriptions',{method:'POST',idempotency:row.id,body:{
          plan_id:PLANS[plan].paypal,custom_id:row.id,quantity:'1',application_context:{
            brand_name:'BusinessFlow 360 AI',shipping_preference:'NO_SHIPPING',user_action:'SUBSCRIBE_NOW',return_url:returnURL,cancel_url:cancelURL}
        }});
        else response=await pp('/v2/checkout/orders',{method:'POST',idempotency:row.id,body:{intent:'CAPTURE',purchase_units:[{
          reference_id:row.id,custom_id:row.id,description:'BusinessFlow 360 AI sandbox '+plan,amount:{currency_code:'USD',value:usd(row.amount_cents)},payee:{merchant_id:c.merchant}
        }],payment_source:{paypal:{experience_context:{brand_name:'BusinessFlow 360 AI',shipping_preference:'NO_SHIPPING',user_action:'PAY_NOW',return_url:returnURL,cancel_url:cancelURL}}}}});
        if(!isId(response.id)||(mode==='monthly'&&!response.id.startsWith('I-')))fail(502,'Invalid PayPal checkout response.');
        row=await rpc('bf_sandbox_attach',{p_checkout:row.id,p_provider:response.id,p_approval:approval(response)});
        return reply(200,{sandbox:true,checkout:publicRow(row)});
      }
      const row=await rpc('bf_sandbox_checkout',lookup);
      if(!row?.provider_id)fail(409,'No provider checkout exists.');
      if(action==='capture'&&row.billing_mode!=='one_time')fail(400,'Subscriptions are not captured as orders.');
      return reply(200,{sandbox:true,checkout:publicRow(await reconcile(row,null,action==='capture'))});
    }catch(e){
      if(e instanceof Failure)return reply(e.status,{error:e.message});
      // Do not expose credentials, provider payloads, PII or stack traces.
      return reply(503,{error:'Sandbox billing temporarily unavailable.'});
    }
  };
}
module.exports={createHandler,config,PLANS,planMatches,orderEvidence,subscriptionEvidence};
