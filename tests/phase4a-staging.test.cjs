'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {DB,FILES,prepareRelease,startStaging}=require('../server/phase4a-staging.cjs');
const publicKey='sb_publishable_PHASE4A_FIXTURE';
test('isolated staging integrity, security, endpoint exposure and fail-closed readiness',async()=>{
  const result=spawnSync(process.execPath,['scripts/build.cjs'],{env:{PATH:process.env.PATH,SUPABASE_URL:DB,SUPABASE_PUBLISHABLE_KEY:publicKey,PAYPAL_SANDBOX_CLIENT_SECRET:'PHASE4A_CANARY'},encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'phase4a-staging-'));
  let server;
  try{
    for(const name of FILES)fs.copyFileSync('dist/'+name,path.join(dir,name));
    const expected=prepareRelease({dir,publicKey});
    assert.equal(expected.files.length,6);
    for(const f of expected.files){assert.match(f.sha256,/^[a-f0-9]{64}$/);assert.ok(f.bytes>0);}
    fs.appendFileSync(path.join(dir,'app.js'),'\n// tampered');
    await assert.rejects(startStaging({dir,publicKey,expected}),/integrity mismatch/);
    fs.copyFileSync('dist/app.js',path.join(dir,'app.js'));
    fs.writeFileSync(path.join(dir,'.env'),'CANARY');
    assert.throws(()=>prepareRelease({dir,publicKey}),/Unexpected release file/);
    fs.unlinkSync(path.join(dir,'.env'));
    fs.unlinkSync(path.join(dir,'app.js'));
    fs.symlinkSync(path.resolve('dist/app.js'),path.join(dir,'app.js'));
    assert.throws(()=>prepareRelease({dir,publicKey}),/Non-regular release file/);
    fs.unlinkSync(path.join(dir,'app.js'));fs.copyFileSync('dist/app.js',path.join(dir,'app.js'));
    const config=path.join(dir,'config.js');
    fs.writeFileSync(config,'window.BUSINESSFLOW_CONFIG = '+JSON.stringify({url:'https://example.test',publishableKey:publicKey,sandboxBilling:false,sandboxEntitlements:true})+';\n');
    assert.throws(()=>prepareRelease({dir,publicKey}),/Only local staging/);
    fs.copyFileSync('dist/config.js',config);
    let ready=false;
    server=await startStaging({dir,publicKey,expected,probe:async()=>ready});
    const get=(p,options)=>fetch(server.origin+p,options);
    assert.equal((await get('/healthz')).status,200);
    let r=await get('/readyz');assert.equal(r.status,503);assert.deepEqual(await r.json(),{status:'unavailable',mode:'isolated'});
    ready=true;r=await get('/readyz');assert.equal(r.status,200);assert.deepEqual(await r.json(),{status:'ready',mode:'isolated'});
    for(const p of ['/','/cloud.js','/config.js','/supabase-sdk.js']){
      r=await get(p);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
      assert.equal(r.headers.get('x-robots-tag'),'noindex, nofollow');
      assert.equal(r.headers.get('x-frame-options'),'DENY');
      assert.match(r.headers.get('content-security-policy'),/connect-src 'self' http:\/\/127\.0\.0\.1:54321;/);
      assert.doesNotMatch(await r.text(),/PHASE4A_CANARY/);
    }
    for(const p of ['/.env','/package.json','/supabase/migrations/001_businessflow_foundation.sql','/server/phase4a-staging.cjs','/api/paypal-sandbox','/paypal-webhook','/%2e%2e%2fpackage.json','/config.js?debug=1'])assert.equal((await get(p)).status,404,p);
    assert.equal((await get('/api/paypal-sandbox',{method:'POST'})).status,405);
    assert.equal((await get('/',{method:'HEAD'})).status,200);
    const misdirected=await new Promise((resolve,reject)=>require('node:http').get(server.origin+'/',{headers:{host:'external.example.test'}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject));
    assert.equal(misdirected,421);
    // Running release is frozen; mutations cannot affect already validated bytes.
    fs.writeFileSync(path.join(dir,'app.js'),'changed on disk');r=await get('/app.js');assert.notEqual(await r.text(),'changed on disk');
    ready=false;assert.equal((await get('/readyz')).status,503);
    console.log('PASS: six-file release integrity, frozen bytes, staging-only config, local-only CSP, no billing endpoint, readiness degradation and no secret canary');
  }finally{await server?.close();fs.rmSync(dir,{recursive:true,force:true});}
});
