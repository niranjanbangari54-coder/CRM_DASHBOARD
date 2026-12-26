'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto');
const {publicKey,seal,unseal,approvalURL}=require('../scripts/phase2e-handoff.cjs');
const {guard}=require('../scripts/phase2e-cloud.cjs');
const ref='refs/heads/phase-2e-integration-test',repo='niranjanbangari54-coder/CRM_DASHBOARD';
const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:repo,GITHUB_REF:ref,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/phase-2e-real-sandbox.yml@'+ref,GITHUB_EVENT_NAME:'push',GITHUB_RUN_NUMBER:'3',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'1234'};
test('one exact final run accepted; every rerun and wrong environment blocked',()=>{
  guard(env);for(const n of ['1','2','4'])assert.throws(()=>guard({...env,GITHUB_RUN_NUMBER:n}));
  for(const [k,v] of Object.entries({GITHUB_ACTIONS:'false',GITHUB_REPOSITORY:'other/repo',GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:'wrong',GITHUB_EVENT_NAME:'pull_request',GITHUB_RUN_NUMBER:'4',GITHUB_RUN_ATTEMPT:'2',GITHUB_RUN_ID:'',VERCEL:'1',DOCKER_HOST:'tcp://remote'}))assert.throws(()=>guard({...env,[k]:v}));
});
test('private handoff roundtrip and tampered/wrong-key rejection',()=>{
  const pair=c.generateKeyPairSync('rsa',{modulusLength:3072});
  const encoded=pair.publicKey.export({type:'spki',format:'der'}).toString('base64');
  const key=publicKey(encoded+'\r\n');
  assert.throws(()=>publicKey(encoded.slice(0,10)+'\n'+encoded.slice(10)));
  const payload={kind:'checkout',url:'https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=FAKE-TOKEN',run_id:'1234'};
  const packet=seal(payload,key);
  assert.ok(!packet.includes('FAKE-TOKEN'));assert.deepEqual(unseal(packet,pair.privateKey),payload);
  const tampered=Buffer.from(packet,'base64url');tampered[tampered.length-1]^=1;
  assert.throws(()=>unseal(tampered.toString('base64url'),pair.privateKey));
  const wrong=c.generateKeyPairSync('rsa',{modulusLength:3072});assert.throws(()=>unseal(packet,wrong.privateKey));
  assert.throws(()=>publicKey(wrong.publicKey.export({type:'spki',format:'der'}).toString('base64')+'!'));
  assert.equal(approvalURL(payload.url),payload.url);
  for(const url of ['https://www.paypal.com/','https://www.sandbox.paypal.com.evil.test/','http://www.sandbox.paypal.com/','https://user@www.sandbox.paypal.com/'])assert.throws(()=>approvalURL(url));
});
