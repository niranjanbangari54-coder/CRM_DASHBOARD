const test=require('node:test'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process'),fs=require('node:fs');
const local={SUPABASE_URL:'http://127.0.0.1:54321',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_TEST_ONLY'};
const run=overrides=>spawnSync(process.execPath,['scripts/build.cjs'],{env:{PATH:process.env.PATH,...overrides},encoding:'utf8'});
test('local build exposes only anonymous configuration, never billing credentials or checkout UI',()=>{
  const r=run({...local,OPENAI_API_KEY:'NEVER_EXPORT_ME',BILLING_SANDBOX_ENABLED:'true',PAYPAL_SANDBOX_CLIENT_SECRET:'NEVER_EXPORT_PAYPAL',BILLING_SANDBOX_SUPABASE_SERVICE_KEY:'NEVER_EXPORT_SERVICE'});
  assert.equal(r.status,0,r.stderr);
  const config=fs.readFileSync('dist/config.js','utf8');
  assert.match(config,/sb_publishable_TEST_ONLY/);
  assert.match(config,/"sandboxEntitlements":true/);
  assert.match(config,/"sandboxBilling":false/);
  assert.doesNotMatch(config,/NEVER_EXPORT/);
  assert.deepEqual(fs.readdirSync('dist').sort(),['app.js','cloud.css','cloud.js','config.js','index.html','supabase-sdk.js']);
});
test('all hosted deployments and database endpoints rejected',()=>{
  for(const env of [{...local,VERCEL_ENV:'production'},{...local,VERCEL_ENV:'preview'},{...local,VERCEL:'1'},{...local,VERCEL:''},{...local,NETLIFY:'true'},{...local,CF_PAGES:'1'},{...local,RENDER:'true'},{...local,RAILWAY_ENVIRONMENT:'preview'},
    {...local,SUPABASE_URL:'https://mjxteimmzowaqsjhuzoz.supabase.co'},{...local,SUPABASE_URL:'https://any.supabase.co'},
    {...local,SUPABASE_PUBLISHABLE_KEY:'sb_secret_DO_NOT_USE'}]){
    const r=run(env);assert.notEqual(r.status,0);assert.doesNotMatch(r.stderr,/sb_secret_DO_NOT_USE/);
  }
});
test('demo build has no cloud configuration',()=>{
  assert.equal(run({}).status,0);
  const config=fs.readFileSync('dist/config.js','utf8');assert.match(config,/"sandboxEntitlements":false/);assert.match(config,/"sandboxBilling":false/);
});
