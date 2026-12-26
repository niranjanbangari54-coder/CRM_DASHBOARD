'use strict';
// Read-only diagnostic: OAuth token and GET of the exact sandbox Starter plan.
// No mutation endpoints, no tunnel, no database, no provider IDs or payloads in logs.
const {planMatches,PLANS}=require('../server/paypal-sandbox.cjs');
const BASE='https://api-m.sandbox.paypal.com';
const PLAN=PLANS.starter.paypal;
function checks(plan){
  const cycles=plan?.billing_cycles,cycle=cycles?.[0],setup=plan?.payment_preferences?.setup_fee;
  const money=(v,c)=>v?.currency_code==='USD'&&typeof v.value==='string'&&/^\d+(?:\.\d{1,2})?$/.test(v.value)&&Math.round(Number(v.value)*100)===c;
  return {
    exact_plan:plan?.id===PLAN,active:plan?.status==='ACTIVE',
    exact_product:plan?.product_id==='BUSINESSFLOW360AI',
    one_regular_cycle:Array.isArray(cycles)&&cycles.length===1&&cycle?.tenure_type==='REGULAR',
    indefinite_cycles:cycle?.total_cycles===0,monthly_interval:cycle?.frequency?.interval_unit==='MONTH'&&cycle?.frequency?.interval_count===1,
    fixed_usd_29:money(cycle?.pricing_scheme?.fixed_price,2900),no_tiers:!cycle?.pricing_scheme?.tiers?.length,
    no_setup_fee:!setup||money(setup,0),no_tax:!plan?.taxes||Number(plan.taxes.percentage)===0,
    all_terms_match:planMatches(plan,PLAN,2900)
  };
}
async function diagnostic({client,secret,fetcher=globalThis.fetch,log=console.log}){
  log('Client and secret present: '+Boolean(client&&secret));
  if(!client||!secret)return false;
  log('Client ID outer whitespace: '+(client.trim()!==client));
  log('Client secret outer whitespace: '+(secret.trim()!==secret));
  let auth;
  try{auth=await fetcher(BASE+'/v1/oauth2/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(client+':'+secret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials',redirect:'error',signal:AbortSignal.timeout(20000)});}
  catch{log('OAuth transport failed (no response body logged).');return false;}
  log('OAuth HTTP '+auth.status);
  if(!auth.ok)return false;
  let token;
  try{token=(await auth.json()).access_token;}catch{}
  if(typeof token!=='string'||!token){log('OAuth token missing.');return false;}
  let res;
  try{res=await fetcher(BASE+'/v1/billing/plans/'+PLAN,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(20000)});}
  catch{log('Plan GET transport failed (no response body logged).');return false;}
  log('Starter plan GET HTTP '+res.status);
  if(!res.ok)return false;
  let plan;try{plan=await res.json();}catch{log('Plan response not JSON');return false;}
  const v=checks(plan);
  for(const [name,value] of Object.entries(v))log(name+': '+(value?'PASS':'FAIL'));
  return v.all_terms_match;
}
function guard(env){
  const ref='refs/heads/phase-2e-integration-test',repo='niranjanbangari54-coder/CRM_DASHBOARD';
  if(env.GITHUB_ACTIONS!=='true'||env.GITHUB_REPOSITORY!==repo||env.GITHUB_REF!==ref||env.GITHUB_WORKFLOW_REF!==repo+'/.github/workflows/phase-2e-readonly-plan.yml@'+ref||env.GITHUB_RUN_NUMBER!=='1'||env.GITHUB_RUN_ATTEMPT!=='1'||env.GITHUB_EVENT_NAME!=='push'||env.VERCEL||env.VERCEL_ENV)throw Error('Read-only diagnostic scope rejected');
}
module.exports={checks,diagnostic,guard};
if(require.main===module)(async()=>{
  guard(process.env);
  const client=process.env.PAYPAL_SANDBOX_CLIENT_ID,secret=process.env.PAYPAL_SANDBOX_CLIENT_SECRET;
  delete process.env.PAYPAL_SANDBOX_CLIENT_ID;delete process.env.PAYPAL_SANDBOX_CLIENT_SECRET;
  const ok=await diagnostic({client,secret});
  console.log('Read-only diagnostic complete: no webhook, subscription, capture or cancellation sent.');
  if(!ok)process.exitCode=1;
})().catch(()=>{console.error('Read-only diagnostic guard or response validation failed. No provider payload exposed.');process.exitCode=1});
