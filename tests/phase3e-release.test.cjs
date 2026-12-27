'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{spawnSync}=require('node:child_process');
const local={SUPABASE_URL:'http://127.0.0.1:54321',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_PHASE3E_TEST_ONLY'};
const build=overrides=>spawnSync(process.execPath,['scripts/build.cjs'],{env:{PATH:process.env.PATH,...overrides},encoding:'utf8'});
test('release branch forbids automatic deployment and declares restrictive browser headers',()=>{
 const c=require('../vercel.json'),h=Object.fromEntries(c.headers.find(x=>x.source==='/(.*)').headers.map(x=>[x.key,x.value]));
 assert.equal(c.git.deploymentEnabled,false);
 assert.equal(c.buildCommand,'npm run build');
 assert.equal(c.outputDirectory,'dist');
 assert.equal(c.installCommand,'npm ci');
 assert.equal(h['X-Frame-Options'],'DENY');
 assert.equal(h['X-Content-Type-Options'],'nosniff');
 assert.equal(h['Referrer-Policy'],'strict-origin-when-cross-origin');
 for(const s of ['camera=()','microphone=()','geolocation=()','payment=()'])assert.ok(h['Permissions-Policy'].includes(s));
 const directives=Object.fromEntries(h['Content-Security-Policy'].split(';').map(x=>{const [k,...v]=x.trim().split(/\s+/);return [k,v]}));
 for(const [k,v] of Object.entries({'default-src':["'self'"],'script-src':["'self'"],'object-src':["'none'"],'frame-src':["'none'"],'worker-src':["'none'"],'media-src':["'none'"],'manifest-src':["'none'"],'frame-ancestors':["'none'"],'base-uri':["'self'"],'form-action':["'self'"]}))assert.deepEqual(directives[k],v,k);
});
test('every recognized hosted build flag, non-loopback endpoint and privileged key is rejected',()=>{
 for(const name of ['VERCEL','VERCEL_ENV','VERCEL_TARGET_ENV','NETLIFY','CF_PAGES','RENDER','RAILWAY_ENVIRONMENT','HEROKU_APP_NAME']){
  const r=build({...local,[name]:''});assert.notEqual(r.status,0,name);assert.match(r.stderr,/hosted builds are disabled/);
 }
 for(const url of ['https://localhost:54321','http://localhost:54321.evil.example.test','http://127.0.0.1:54321/other','http://127.0.0.1:443','https://sandbox.example.test']){
  assert.notEqual(build({...local,SUPABASE_URL:url}).status,0,url);
 }
 const jwt='test.'+Buffer.from(JSON.stringify({role:'service_role'})).toString('base64url')+'.test';
 assert.notEqual(build({...local,SUPABASE_PUBLISHABLE_KEY:jwt}).status,0);
 assert.notEqual(build({...local,SUPABASE_PUBLISHABLE_KEY:'sb_secret_TEST_ONLY'}).status,0);
});
test('only six browser artifacts; no environment, server, SQL, payment credentials or active billing',()=>{
 const demo=build({PAYPAL_CLIENT_SECRET:'PHASE3E_CANARY_SECRET',SUPABASE_SERVICE_ROLE_KEY:'PHASE3E_CANARY_SECRET',OPENAI_API_KEY:'PHASE3E_CANARY_SECRET',BILLING_SANDBOX_ENABLED:'true'});
 assert.equal(demo.status,0,demo.stderr);
 assert.deepEqual(fs.readdirSync('dist').sort(),['app.js','cloud.css','cloud.js','config.js','index.html','supabase-sdk.js']);
 for(const f of fs.readdirSync('dist'))assert.equal(fs.readFileSync('dist/'+f,'utf8').includes('PHASE3E_CANARY_SECRET'),false,f);
 assert.match(fs.readFileSync('dist/config.js','utf8'),/"sandboxBilling":false,"sandboxEntitlements":false/);
 const testBuild=build(local);assert.equal(testBuild.status,0,testBuild.stderr);
 assert.match(fs.readFileSync('dist/config.js','utf8'),/"sandboxBilling":false,"sandboxEntitlements":true/);
});
