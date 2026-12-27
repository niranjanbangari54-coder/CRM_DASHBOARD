'use strict';
// Verification only. No deploy, credential access, network, or production override.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const ROOT=path.resolve(__dirname,'..');
const manifest=require('../phase5a-release-manifest.json');
const baseline='92f5d494b13782f0d877f7ccecb1d934a6cadace',tree='f674dc3b59350049fee20867bee23ad887d85146';
const files=['app.js','cloud.css','cloud.js','index.html','package.json','package-lock.json','scripts/build.cjs','scripts/sdk-entry.js','vercel.json'];
const dirs=['api','server','supabase/migrations'];
const sha=b=>createHash('sha256').update(b).digest('hex');
function regular(root,p){
 let at=root;
 for(const part of p.split('/')){
  assert.match(part,/^[a-zA-Z0-9_.-]+$/);assert.ok(part!=='.'&&part!=='..');
  at=path.join(at,part);assert.ok(!fs.lstatSync(at).isSymbolicLink(),'Symlink refused: '+p);
 }
 assert.ok(fs.lstatSync(at).isFile(),'Not a regular file: '+p);return fs.readFileSync(at);
}
function walk(root,p){
 const at=path.join(root,p);assert.ok(fs.lstatSync(at).isDirectory()&&!fs.lstatSync(at).isSymbolicLink(),'Directory refused: '+p);
 return fs.readdirSync(at).sort().flatMap(n=>{
  const q=p+'/'+n,s=fs.lstatSync(path.join(root,q));assert.ok(!s.isSymbolicLink(),'Symlink refused: '+q);
  return s.isDirectory()?walk(root,q):[q];
 });
}
function verify(root=ROOT,m=manifest){
 assert.equal(m.format,1);assert.equal(m.baseline_commit,baseline);assert.equal(m.baseline_tree,tree);
 assert.ok(!fs.lstatSync(path.join(root,'supabase')).isSymbolicLink());
 const names=[...files,...dirs.flatMap(d=>walk(root,d))].sort();
 assert.deepEqual(m.files.map(f=>f.path).sort(),names,'Protected file inventory differs');
 for(const f of m.files){const b=regular(root,f.path);assert.equal(b.length,f.bytes,'Size differs: '+f.path);assert.equal(sha(b),f.sha256,'Hash differs: '+f.path);}
 assert.equal(JSON.parse(regular(root,'vercel.json')).git.deploymentEnabled,false);
 const migrations=names.filter(p=>p.startsWith('supabase/migrations/')).map(p=>p.split('/').at(-1).slice(0,3));
 assert.deepEqual(migrations,['001','002','003','004','005','006','007','008']);
 return {verifiedFiles:names.length,manifestSha256:sha(JSON.stringify(m)),migrations};
}
const key='sb_publishable_PHASE5A_TEST_ONLY',canary='PHASE5A_SYNTHETIC_NOT_A_CREDENTIAL';
function build(local){
 const env={PATH:process.env.PATH,PAYPAL_CLIENT_SECRET:canary,SUPABASE_SERVICE_ROLE_KEY:canary,OPENAI_API_KEY:canary,BILLING_SANDBOX_ENABLED:'true'};
 if(local)Object.assign(env,{SUPABASE_URL:'http://127.0.0.1:54321',SUPABASE_PUBLISHABLE_KEY:key});
 execFileSync(process.execPath,['scripts/build.cjs'],{cwd:ROOT,env,stdio:'pipe'});
 const dir=path.join(ROOT,'dist'),expected=['app.js','cloud.css','cloud.js','config.js','index.html','supabase-sdk.js'];
 assert.deepEqual(fs.readdirSync(dir).sort(),expected);
 const data=Object.fromEntries(expected.map(p=>{const b=regular(dir,p);assert.ok(!b.includes(canary),'Canary leaked');return [p,b];}));
 const config=data['config.js'].toString();
 assert.equal(config,'window.BUSINESSFLOW_CONFIG = '+JSON.stringify({url:local?'http://127.0.0.1:54321':'',publishableKey:local?key:'',sandboxBilling:false,sandboxEntitlements:local})+';\n');
 if(local)require('../server/phase4a-staging.cjs').prepareRelease({dir,publicKey:key});
 return Object.fromEntries(expected.map(p=>[p,sha(data[p])]));
}
function reproducibility(){
 const result={};
 for(const local of [false,true]){const a=build(local),b=build(local);assert.deepEqual(a,b);result[local?'local':'demo']=a;}
 for(const p of Object.keys(result.demo))if(p!=='config.js')assert.equal(result.demo[p],result.local[p]);
 assert.notEqual(result.demo['config.js'],result.local['config.js']);return result;
}
function decision(){
 // An automated pass is NOT commercial release authorization. No code path
 // promotes this isolated branch, even if provided flags/approval strings.
 return {decision:'NO_GO',pending:['genuine sandbox provider lifecycle and reconciliation','separately authorized hosted staging and production configuration','merchant eligibility and actual plan/checkout verification','reviewed policies, privacy and commercial support','approved migration/backup/rollback plan on actual target','separate go-live approval']};
}
if(require.main===module){const v=verify();reproducibility();console.log('PASS: protected release files and repeated six-asset builds',JSON.stringify(v));console.log(JSON.stringify(decision()));}
module.exports={verify,reproducibility,decision};
