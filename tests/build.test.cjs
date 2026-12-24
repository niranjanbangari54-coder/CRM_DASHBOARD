const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
test('build exports only explicitly public configuration',()=>{
  const env={...process.env,VERCEL_ENV:'production',SUPABASE_URL:'https://testproject.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_TEST_ONLY',OPENAI_API_KEY:'NEVER_EXPORT_ME',SUPABASE_SECRET_KEY:'NEVER_EXPORT_THIS'};
  const r=spawnSync(process.execPath,['scripts/build.cjs'],{env,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  const config=fs.readFileSync('dist/config.js','utf8');
  assert.match(config,/sb_publishable_TEST_ONLY/);
  assert.doesNotMatch(config,/NEVER_EXPORT/);
  assert.deepEqual(fs.readdirSync('dist').sort(),['app.js','cloud.css','cloud.js','config.js','index.html','supabase-sdk.js']);
});
test('production build rejects missing or secret key',()=>{
  const env={...process.env,VERCEL_ENV:'production',SUPABASE_URL:'https://testproject.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_secret_DO_NOT_USE'};
  const r=spawnSync(process.execPath,['scripts/build.cjs'],{env,encoding:'utf8'});
  assert.notEqual(r.status,0);
  assert.doesNotMatch(r.stderr,/sb_secret_DO_NOT_USE/);
});
