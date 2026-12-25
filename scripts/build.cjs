const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

async function main() {
  const root = path.resolve(__dirname, '..');
  const out = path.join(root, 'dist');
  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  if (url || key || process.env.VERCEL_ENV === 'production') {
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) || !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key)) {
      throw new Error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY to the project URL and publishable key. Do not use a secret key.');
    }
  }
  fs.rmSync(out, {recursive:true, force:true});
  fs.mkdirSync(out, {recursive:true});
  for (const f of ['index.html','app.js','cloud.js','cloud.css']) fs.copyFileSync(path.join(root,f),path.join(out,f));
  // Only these explicitly public values are copied; no other environment variable is exposed.
  const normalizedUrl=url.replace(/\/$/,'');
  const sandboxBilling=process.env.BILLING_SANDBOX_ENABLED==='true' &&
    process.env.VERCEL_ENV!=='production' && !!normalizedUrl &&
    normalizedUrl!=='https://mjxteimmzowaqsjhuzoz.supabase.co' &&
    normalizedUrl===(process.env.BILLING_SANDBOX_SUPABASE_URL||'').trim().replace(/\/$/,'');
  fs.writeFileSync(path.join(out,'config.js'), 'window.BUSINESSFLOW_CONFIG = ' + JSON.stringify({url:normalizedUrl, publishableKey:key, sandboxBilling}) + ';\n');
  await esbuild.build({
    entryPoints:[path.join(root,'scripts/sdk-entry.js')],
    bundle:true, platform:'browser', format:'iife', target:['es2020'],
    outfile:path.join(out,'supabase-sdk.js'), minify:true, legalComments:'eof'
  });
  console.log('BusinessFlow build ready in dist/ (' + (url?'cloud configuration present':'demo only — no cloud configuration') + ').');
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
