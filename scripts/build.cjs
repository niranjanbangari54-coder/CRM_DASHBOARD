const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

async function main() {
  const root = path.resolve(__dirname, '..');
  const out = path.join(root, 'dist');
  // This branch is deliberately not deployable. Fail before producing assets.
  if(['VERCEL','VERCEL_ENV','VERCEL_TARGET_ENV','NETLIFY','CF_PAGES','RENDER','RAILWAY_ENVIRONMENT','HEROKU_APP_NAME'].some(k=>Object.hasOwn(process.env,k)))throw Error('Phase 2F is isolated testing only; hosted builds are disabled.');
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/$/,'');
  const key = (process.env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  const local=['http://127.0.0.1:54321','http://localhost:54321'].includes(url);
  let anonJWT=false;
  try{anonJWT=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString()).role==='anon';}catch{}
  if((url||key)&&(!local||!key||(!/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key)&&!anonJWT)))
    throw Error('Only disposable local Supabase and an anonymous/publishable key are allowed.');
  fs.rmSync(out, {recursive:true, force:true});
  fs.mkdirSync(out,{recursive:true});
  for(const f of ['index.html','app.js','cloud.js','cloud.css'])fs.copyFileSync(path.join(root,f),path.join(out,f));
  // No checkout UI in this phase. The mock provider is available only via injected tests.
  fs.writeFileSync(path.join(out,'config.js'),'window.BUSINESSFLOW_CONFIG = '+JSON.stringify({url,publishableKey:key,sandboxBilling:false,sandboxEntitlements:local})+';\n');
  await esbuild.build({entryPoints:[path.join(root,'scripts/sdk-entry.js')],bundle:true,platform:'browser',format:'iife',target:['es2020'],outfile:path.join(out,'supabase-sdk.js'),minify:true,legalComments:'eof'});
  console.log('Phase 2F local build ready in dist/');
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
