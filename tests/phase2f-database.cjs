'use strict';
// Never connects to hosted Supabase. Both databases are in-memory PGlite instances.
const {PGlite}=require('@electric-sql/pglite');
const {pgcrypto}=require('@electric-sql/pglite/contrib/pgcrypto');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const a=randomUUID(),b=randomUUID(),w=randomUUID();
const payload=()=>({...Object.fromEntries(['products','customers','sales','expenses','moves','leads','suppliers','purchases','team','campaigns','workflows','tasks','audit'].map(k=>[k,[]])),gateways:{}});
const data={...payload(),products:[{id:'fictional',name:'Fictional cake',stock:7,price:2900,cost:1200,min:3,tax:5.5}],moves:[{id:'move1',delta:-2}]};
const args=p=>[w,'Fictional bakery','Bakery','US','USD',JSON.stringify(p)];
const role=async(db,user)=>{await db.exec('reset role; set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);};
const save=(db,p,rev)=>db.query('select public.bf_save_workspace($1,$2,$3,$4,$5,$6::jsonb,$7) as rev',[...args(p),rev]);
const read=db=>db.query('select revision,payload from public.workspace_data where workspace_id=$1',[w]);
async function main(){
 let db=new PGlite({extensions:{pgcrypto}}),restored;
 try{
  await db.exec("create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$; grant usage on schema auth to anon,authenticated; grant execute on function auth.uid() to anon,authenticated");
  await db.query('insert into auth.users values($1),($2)',[a,b]);
  const dir=path.resolve(__dirname,'../supabase/migrations'),migrations=fs.readdirSync(dir).filter(f=>f.endsWith('.sql')).sort();
  const latest=migrations.splice(migrations.indexOf('007_phase2f_record_validation.sql'),1)[0];
  assert.equal(latest,'007_phase2f_record_validation.sql');
  for(const f of migrations.filter(f=>f<latest))await db.exec(fs.readFileSync(path.join(dir,f),'utf8'));
  await role(db,a);
  await db.query('select public.bf_create_workspace($1,$2,$3,$4,$5,$6::jsonb)',args(payload()));
  await db.query('select public.bf_start_subscription_trial($1)',[w]);
  assert.equal((await save(db,data,1)).rows[0].rev,2);
  await db.exec('reset role');
  await db.exec(fs.readFileSync(path.join(dir,latest),'utf8'));
  await role(db,a);
  assert.deepEqual((await read(db)).rows[0],{revision:2,payload:data});
  const invalid=[
    {...data,products:[{stock:'<img src=x>',name:'Bad'}]},
    {...data,products:[{stock:-1}]},
    {...data,products:[{stock:0.5}]},
    {...data,products:[{price:9007199254740992}]},
    {...data,products:[{tax:100.1}]},
    {...data,products:[null]},
    {...data,moves:[{delta:'5'}]},
    {...data,sales:[{items:'not-array'}]},
    {...data,sales:[{items:[{qty:'1'}]}]},
    {...data,sales:[{payments:[{amount:-1}]}]},
    {...data,purchases:[{qty:2.5}]}
  ];
  for(const bad of invalid){
    await assert.rejects(save(db,bad,2),/Invalid (numeric|integer|percentage|workspace record|sale|nested)/);
    assert.deepEqual((await read(db)).rows[0],{revision:2,payload:data});
  }
  assert.equal((await save(db,data,2)).rows[0].rev,3);
  await assert.rejects(db.query('select bf_private.phase2f_numeric($1::jsonb,$2::text[],$3::text[],$4::text[])',['{}',[],[],[]]),/permission denied/);
  await role(db,b);assert.deepEqual((await read(db)).rows,[]);
  await assert.rejects(save(db,data,3),/access denied/);
  console.log('PASS: additive migration retained data and revision; rejected 11 malformed writes, owner access retained, outsider denied');
  await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)");
  const snapshot=await db.dumpDataDir('none');
  assert.ok(snapshot.size>0);
  await db.close();db=null;
  restored=new PGlite({extensions:{pgcrypto},loadDataDir:snapshot});
  await restored.waitReady;
  await role(restored,a);
  assert.deepEqual((await read(restored)).rows[0],{revision:3,payload:data});
  const e=(await restored.query('select public.bf_workspace_entitlement($1) e',[w])).rows[0].e;assert.equal(e.can_write,true);
  assert.equal((await save(restored,data,3)).rows[0].rev,4);
  await role(restored,b);assert.deepEqual((await read(restored)).rows,[]);
  await assert.rejects(save(restored,data,4),/access denied/);
  await restored.exec('reset role; set role anon');
  await assert.rejects(read(restored),/permission denied/);
  console.log('PASS: fictional database backup restored into separate memory database; revision, data, entitlement and role isolation verified');
 }finally{await db?.close();await restored?.close();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
