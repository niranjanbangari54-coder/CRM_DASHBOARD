'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {guard,inspect}=require('../scripts/phase2e-readonly-cleanup.cjs');
const id='I-FAKETEST1',expectedHash=createHash('sha256').update(id).digest('hex'),now=new Date('2026-12-26T07:15:00Z');
const opts={client:'TEST-CLIENT',secret:'TEST-SECRET',id,expectedHash,now};
test('exact subscription and transaction GETs only; no sensitive logging',async()=>{
 const calls=[],logs=[];
 const fetcher=async (url,o)=>{calls.push([url,o.method,o.redirect]);return new Response(JSON.stringify(o.method==='POST'?{access_token:'TEST-TOKEN'}:url.includes('/transactions?')?{transactions:[],total_items:0}:{id,plan_id:'P-7TW24613MS275510ANMW4TRY',status:'APPROVAL_PENDING'}),{status:200});};
 assert.equal(await inspect({...opts,fetcher,log:s=>logs.push(s)}),true);
 const base='https://api-m.sandbox.paypal.com';
 assert.deepEqual(calls,[[base+'/v1/oauth2/token','POST','error'],[base+'/v1/billing/subscriptions/'+id,'GET','error'],[base+'/v1/billing/subscriptions/'+id+'/transactions?start_time=2026-12-26T06%3A45%3A00Z&end_time=2026-12-26T07%3A15%3A00.000Z','GET','error']]);
 assert.ok(logs.includes('Subscription status: APPROVAL_PENDING'));assert.ok(logs.includes('Transaction count in verification window: 0'));
 assert.ok(!logs.join(' ').includes('TEST-'));assert.ok(!logs.join(' ').includes(id));
});
test('wrong ID or time rejected before any provider request',async()=>{
 let calls=0;const fetcher=async()=>{calls++;throw Error('unexpected');};
 assert.equal(await inspect({...opts,id:'I-OTHER',fetcher,log:()=>{}}),false);
 assert.equal(await inspect({...opts,now:new Date('2026-12-27T07:15:00Z'),fetcher,log:()=>{}}),false);
 assert.equal(calls,0);
});
test('wrong returned plan stops before transactions',async()=>{
 let calls=0;const fetcher=async()=>new Response(JSON.stringify(++calls===1?{access_token:'TEST-TOKEN'}:{id,plan_id:'OTHER',status:'APPROVAL_PENDING'}),{status:200});
 assert.equal(await inspect({...opts,fetcher,log:()=>{}}),false);assert.equal(calls,2);
});
test('exact read-only branch and first run only',()=>{
 const repo='niranjanbangari54-coder/CRM_DASHBOARD',ref='refs/heads/phase-2e-integration-test';
 const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:repo,GITHUB_REF:ref,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/phase-2e-readonly-cleanup.yml@'+ref,GITHUB_RUN_NUMBER:'1',GITHUB_RUN_ATTEMPT:'1',GITHUB_EVENT_NAME:'push'};
 guard(env);for(const [k,v] of Object.entries({GITHUB_REF:'refs/heads/main',GITHUB_RUN_NUMBER:'2',GITHUB_RUN_ATTEMPT:'2',GITHUB_WORKFLOW_REF:'wrong',VERCEL:'1'}))assert.throws(()=>guard({...env,[k]:v}));
});
