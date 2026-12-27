'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {verify,reproducibility,decision}=require('../scripts/phase5a-preflight.cjs'),m=require('../phase5a-release-manifest.json');
const root=path.resolve(__dirname,'..');
test('Phase 5A release inventory matches the verified Phase 4C source and eight ordered migrations',()=>{
 const result=verify();assert.equal(result.verifiedFiles,m.files.length);assert.equal(result.migrations.length,8);
 console.log('PASS: manifest SHA256 '+result.manifestSha256);
});
function fixture(fn){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'phase5a-inventory-'));
 try{
  for(const f of m.files){const out=path.join(dir,f.path);fs.mkdirSync(path.dirname(out),{recursive:true});fs.copyFileSync(path.join(root,f.path),out);}
  assert.equal(verify(dir).verifiedFiles,m.files.length);fn(dir);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
test('modified, missing, additional and symlinked source fails closed',()=>{
 fixture(d=>{fs.appendFileSync(path.join(d,'cloud.js'),'// changed');assert.throws(()=>verify(d),/Size differs/);});
 fixture(d=>{fs.unlinkSync(path.join(d,'server/phase2e-session.cjs'));assert.throws(()=>verify(d),/inventory differs/);});
 fixture(d=>{fs.writeFileSync(path.join(d,'supabase/migrations/009_extra.sql'),'select 1');assert.throws(()=>verify(d),/inventory differs/);});
 fixture(d=>{const file=path.join(d,'app.js');fs.unlinkSync(file);fs.symlinkSync(path.join(root,'app.js'),file);assert.throws(()=>verify(d),/Symlink refused/);});
 const bad=structuredClone(m);bad.files[0].sha256='0'.repeat(64);assert.throws(()=>verify(root,bad),/Hash differs/);
});
test('reproducible credential-free demo and local builds with only approved files',()=>{const a=reproducibility();assert.equal(Object.keys(a.demo).length,6);assert.equal(Object.keys(a.local).length,6);});
test('all automated passes and alleged approvals still cannot launch this branch',()=>{assert.equal(decision({approved:true,passed:true}).decision,'NO_GO');assert.ok(decision().pending.length>=6);});
