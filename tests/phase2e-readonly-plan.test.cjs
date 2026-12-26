'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {diagnostic,checks}=require('../scripts/phase2e-readonly-plan.cjs');
const plan={id:'P-7TW24613MS275510ANMW4TRY',status:'ACTIVE',product_id:'BUSINESSFLOW360AI',billing_cycles:[{tenure_type:'REGULAR',total_cycles:0,frequency:{interval_unit:'MONTH',interval_count:1},pricing_scheme:{fixed_price:{currency_code:'USD',value:'29.00'}}}],payment_preferences:{setup_fee:{currency_code:'USD',value:'0.00'}}};
test('read-only diagnostic sends exactly sandbox OAuth and GET, no payload or credentials logged',async()=>{
  let calls=[],logs=[];
  const fetcher=async(url,o)=>{calls.push([url,o.method]);return new Response(JSON.stringify(o.method==='POST'?{access_token:'TEST-PRIVATE-TOKEN'}:plan),{status:200});};
  assert.equal(await diagnostic({client:'TEST-CLIENT',secret:'TEST-SECRET',fetcher,log:s=>logs.push(s)}),true);
  assert.deepEqual(calls,[['https://api-m.sandbox.paypal.com/v1/oauth2/token','POST'],['https://api-m.sandbox.paypal.com/v1/billing/plans/'+plan.id,'GET']]);
  assert.ok(!logs.join(' ').includes('TEST-'));assert.equal(checks({...plan,product_id:'OTHER'}).all_terms_match,false);
});
test('OAuth failure stops immediately without any other provider request',async()=>{
  let calls=0;assert.equal(await diagnostic({client:'C',secret:'S',fetcher:async()=>{calls++;return new Response('{}',{status:401});},log:()=>{}}),false);assert.equal(calls,1);
});
