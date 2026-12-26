'use strict';
// Verify one existing subscription and its transactions. No subscription mutations.
const {createHash}=require('node:crypto');
const BASE='https://api-m.sandbox.paypal.com';
const TARGET_HASH='c1cf10ec3f01693c976f6bf6b61dddab83f9e30421205175d8a6738d7a1006b7';
const PLAN='P-7TW24613MS275510ANMW4TRY';
const START='2026-12-26T06:45:00Z';
const STATUS=new Set(['APPROVAL_PENDING','APPROVED','ACTIVE','SUSPENDED','CANCELLED','EXPIRED']);
const sha=s=>createHash('sha256').update(s).digest('hex');
function guard(e){
 const repo='niranjanbangari54-coder/CRM_DASHBOARD',ref='refs/heads/phase-2e-integration-test';
 if(e.GITHUB_ACTIONS!=='true'||e.GITHUB_REPOSITORY!==repo||e.GITHUB_REF!==ref||e.GITHUB_WORKFLOW_REF!==repo+'/.github/workflows/phase-2e-readonly-cleanup.yml@'+ref||
   e.GITHUB_RUN_NUMBER!=='1'||e.GITHUB_RUN_ATTEMPT!=='1'||e.GITHUB_EVENT_NAME!=='push'||e.VERCEL||e.VERCEL_ENV)throw Error('Wrong diagnostic scope');
}
async function inspect({client,secret,id,fetcher=globalThis.fetch,log=console.log,now=new Date(),expectedHash=TARGET_HASH}){
 if(!client||!secret||typeof id!=='string'||!/^I-[A-Z0-9]+$/.test(id)||sha(id)!==expectedHash){log('Exact target or credentials missing/mismatched; no provider request.');return false;}
 const end=now.toISOString();
 if(now.getTime()<=Date.parse(START)||now.getTime()>Date.parse(START)+86400000){log('Inspection outside approved time window.');return false;}
 const request=async (uri,opts)=>fetcher(uri,{...opts,redirect:'error',signal:AbortSignal.timeout(20000)});
 let res;
 try{
  res=await request(BASE+'/v1/oauth2/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(client+':'+secret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials'});
  log('Sandbox OAuth HTTP '+res.status);if(!res.ok)return false;
  const token=(await res.json()).access_token;if(typeof token!=='string'||!token)return false;
  const headers={Authorization:'Bearer '+token};
  const subPath=BASE+'/v1/billing/subscriptions/'+id;
  res=await request(subPath,{method:'GET',headers});log('Exact subscription GET HTTP '+res.status);if(!res.ok)return false;
  const sub=await res.json();
  if(sub.id!==id||sub.plan_id!==PLAN||!STATUS.has(sub.status)){log('Returned subscription or plan/status mismatch.');return false;}
  log('Exact subscription and Starter plan: verified');
  log('Subscription status: '+sub.status);
  log('Last payment recorded: '+Boolean(sub.billing_info?.last_payment));
  log('Next billing time recorded: '+Boolean(sub.billing_info?.next_billing_time));
  const params=new URLSearchParams({start_time:START,end_time:end});
  res=await request(subPath+'/transactions?'+params.toString(),{method:'GET',headers});
  log('Exact subscription transactions GET HTTP '+res.status);if(!res.ok)return false;
  const tx=await res.json();
  const count=Number.isSafeInteger(tx.total_items)&&tx.total_items>=0?tx.total_items:Array.isArray(tx.transactions)?tx.transactions.length:null;
  if(count===null){log('Transaction count unavailable.');return false;}
  log('Transaction count in verification window: '+count);
  const completed=Array.isArray(tx.transactions)?tx.transactions.filter(t=>t.status==='COMPLETED').length:null;
  if(completed!==null)log('Completed transactions in returned page: '+completed);
  return true;
 }catch{log('Read-only request or response failed; no provider payload exposed.');return false;}
 finally{log('Read-only inspection finished: no checkout, cancellation, capture, webhook or database writes performed.');}
}
module.exports={guard,inspect};
if(require.main===module)(async()=>{guard(process.env);const client=process.env.PAYPAL_SANDBOX_CLIENT_ID,secret=process.env.PAYPAL_SANDBOX_CLIENT_SECRET,id=process.env.PAYPAL_SANDBOX_SUBSCRIPTION_ID;for(const name of ['PAYPAL_SANDBOX_CLIENT_ID','PAYPAL_SANDBOX_CLIENT_SECRET','PAYPAL_SANDBOX_SUBSCRIPTION_ID'])delete process.env[name];if(!await inspect({client,secret,id}))process.exitCode=1;})().catch(()=>{console.error('Read-only scope rejected.');process.exitCode=1;});
