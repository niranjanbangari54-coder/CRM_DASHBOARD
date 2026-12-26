'use strict';
// Separate in-memory PostgreSQL-compatible databases, no hosted service.
const {PGlite}=require('@electric-sql/pglite'),{pgcrypto}=require('@electric-sql/pglite/contrib/pgcrypto');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto'),{performance}=require('node:perf_hooks');
const {tiers,empty,fixture,verify}=require('./phase3c-fixture.cjs');
const owner=randomUUID(),outsider=randomUUID(),workspace=randomUUID(),tier=tiers.at(-1),p=fixture(tier,'recovery');
const args=payload=>[workspace,'Fictional recovery business','Retail & Wholesale','United States','USD',JSON.stringify(payload)];
const role=async(db,u)=>{await db.exec('reset role; set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[u]);};
const save=(db,p,rev)=>db.query('select public.bf_save_workspace($1,$2,$3,$4,$5,$6::jsonb,$7) as rev',[...args(p),rev]);
const read=db=>db.query('select revision,payload from public.workspace_data where workspace_id=$1',[workspace]);
const canonical=v=>Array.isArray(v)?v.map(canonical):v!==null&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const digest=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
(async()=>{
 let db=new PGlite({extensions:{pgcrypto}}),restored;
 try{
  await db.exec("create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$; grant usage on schema auth to anon,authenticated; grant execute on function auth.uid() to anon,authenticated");
  await db.query('insert into auth.users values($1),($2)',[owner,outsider]);
  const dir=path.resolve(__dirname,'../supabase/migrations');for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())await db.exec(fs.readFileSync(path.join(dir,f),'utf8'));
  await role(db,owner);
  await db.query('select public.bf_create_workspace($1,$2,$3,$4,$5,$6::jsonb)',args(empty()));
  await db.query('select public.bf_start_subscription_trial($1)',[workspace]);
  assert.equal((await save(db,p,1)).rows[0].rev,2);
  const expected=(await read(db)).rows[0];verify(expected.payload,tier);assert.equal(digest(expected.payload),digest(p));
  const oversized={...p,audit:[{text:'x'.repeat(5000001)}]};
  await assert.rejects(save(db,oversized,2),/exceeds the 5 MB pilot limit/);
  await assert.rejects(save(db,{...p,products:[{stock:-1}]},2),/Invalid integer/);
  assert.equal(digest((await read(db)).rows[0]),digest(expected));
  console.log('PASS: 5 MB limit and malformed records rejected without changing data or revision');
  await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)");
  const started=performance.now(),dump=await db.dumpDataDir('none'),backupMs=performance.now()-started;assert.ok(dump.size>0);
  await db.close();db=null;
  const recoveryStart=performance.now();
  restored=new PGlite({extensions:{pgcrypto},loadDataDir:dump});await restored.waitReady;
  await role(restored,owner);
  const got=(await read(restored)).rows[0];assert.equal(got.revision,2);assert.equal(digest(got),digest(expected));verify(got.payload,tier);
  assert.equal((await restored.query('select public.bf_workspace_entitlement($1) e',[workspace])).rows[0].e.can_write,true);
  await role(restored,outsider);assert.deepEqual((await read(restored)).rows,[]);
  await assert.rejects(save(restored,p,2),/access denied/);
  await role(restored,owner);await assert.rejects(save(restored,p,1),/changed in another session/);
  assert.equal((await save(restored,{...p,audit:[{text:'Fictional post-restore save'}]},2)).rows[0].rev,3);
  verify((await read(restored)).rows[0].payload,tier);
  const recoveryMs=performance.now()-recoveryStart;
  console.log('PERF_RESTORE '+JSON.stringify({products:tier.products,customers:tier.customers,sales:tier.sales,expenses:tier.expenses,snapshot_bytes:dump.size,backup_ms:Math.round(backupMs),restore_and_verify_ms:Math.round(recoveryMs),matching_hash:true}));
  console.log('PASS: isolated full data-directory snapshot restored, all records and stock ledger matched, owner access and entitlement preserved, stale write blocked, fresh write succeeded');
 }finally{await db?.close();await restored?.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
