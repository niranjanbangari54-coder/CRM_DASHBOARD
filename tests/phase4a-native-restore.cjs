'use strict';
// Native PostgreSQL logical rehearsal in the already-reserved disposable GitHub runner.
// Only CRM schemas plus separately copied fictional Auth UUIDs; not an Auth or hosted PITR backup.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process'),{randomBytes,createHash}=require('node:crypto'),{performance}=require('node:perf_hooks');
const branch='refs/heads/phase-4c-commercial-readiness-test',repo='niranjanbangari54-coder/CRM_DASHBOARD';
assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.GITHUB_REPOSITORY,repo);assert.equal(process.env.GITHUB_REF,branch);
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');assert.ok(process.env.RUNNER_TEMP);
assert.ok(fs.existsSync(path.join(process.env.RUNNER_TEMP,'phase4c-test-stack-owned')));
assert.ok(!process.env.DOCKER_HOST&&!process.env.DOCKER_CONTEXT);
const container=process.env.PHASE2E_DB_CONTAINER;
assert.equal(container,'supabase_db_CRM_DASHBOARD');
const run=(args,input)=>execFileSync('docker',args,{input,encoding:undefined,stdio:['pipe','pipe','pipe'],maxBuffer:64*1024*1024,timeout:90000});
const inside=(args,input)=>run(['exec','-i',container,...args],input);
const networks=JSON.parse(run(['inspect','--format','{{json .NetworkSettings.Networks}}',container]).toString());
assert.ok(Object.hasOwn(networks,'crm-ci-phase4c'));
const source='postgres',target='bf_phase4a_restore_'+randomBytes(6).toString('hex');
const sql=(db,statement)=>inside(['psql','-X','-U','postgres','-d',db,'-Atq','-v','ON_ERROR_STOP=1','-c',statement]).toString().trim();
const tableNames=['public.profiles','public.workspaces','public.workspace_members','public.workspace_data','bf_private.subscription_plans','bf_private.subscription_trials','bf_private.paypal_sandbox_checkouts','bf_private.paypal_sandbox_events'];
const sha=v=>createHash('sha256').update(v).digest('hex');
const snapshot=db=>Object.fromEntries(tableNames.map(t=>[t,JSON.parse(sql(db,"select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from "+t+" t"))]));
const digest=x=>sha(JSON.stringify(x));
const uuid=v=>{assert.match(v,/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);return "'"+v+"'::uuid";};
const authenticated=(db,user,query)=>sql(db,"set role authenticated; select set_config('request.jwt.claim.sub',"+uuid(user)+"::text,false); "+query).split('\n').at(-1);
const started=performance.now();
let created=false,listCreated=false;
const tocPath='/tmp/'+target+'.list';
// Platform-level default ACLs of other owners are not portable into the
// CRM-only destination. Preserve every existing object ACL and verify
// effective privileges from the actual source and restored catalogs.
const perms=db=>JSON.parse(sql(db,`select coalesce(jsonb_agg(v order by v::text),'[]'::jsonb) from (
 select jsonb_build_array('table',n.nspname,c.relname,r.role,p.priv,has_table_privilege(r.role,c.oid,p.priv)) v
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 cross join (values ('anon'),('authenticated'),('service_role')) r(role)
 cross join (values ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) p(priv)
 where n.nspname in ('public','bf_private') and c.relkind='r'
 union all
 select jsonb_build_array('function',n.nspname,p.proname,pg_get_function_identity_arguments(p.oid),r.role,has_function_privilege(r.role,p.oid,'EXECUTE')) v
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 cross join (values ('anon'),('authenticated'),('service_role')) r(role)
 where n.nspname in ('public','bf_private') and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')
 union all
 select jsonb_build_array('schema',n.nspname,r.role,p.priv,has_schema_privilege(r.role,n.oid,p.priv)) v
 from pg_namespace n cross join (values ('anon'),('authenticated'),('service_role')) r(role)
 cross join (values ('USAGE'),('CREATE')) p(priv) where n.nspname in ('public','bf_private')
 ) q`));
try{
  const before=snapshot(source),beforePerms=perms(source);
  const users=JSON.parse(sql(source,"select coalesce(jsonb_agg(id order by id),'[]'::jsonb) from auth.users"));
  assert.ok(users.length>=4);assert.ok(before['public.workspaces'].length>=3);
  const cancelled=before['bf_private.paypal_sandbox_checkouts'].find(x=>x.status==='cancelled'&&Date.parse(x.paid_through)<Date.now());
  assert.ok(cancelled,'Expected expired simulated cancellation fixture');
  const owner=cancelled.owner_id,workspace=cancelled.workspace_id,outsider=users.find(id=>id!==owner);
  const expectedState=JSON.parse(authenticated(source,owner,"select public.bf_workspace_entitlement("+uuid(workspace)+")"));
  assert.equal(expectedState.state,'cancelled_expired');assert.equal(expectedState.can_write,false);
  const dump=inside(['pg_dump','-U','postgres','-d',source,'-Fc','--schema=public','--schema=bf_private','--no-owner']);
  assert.ok(dump.length>1024);
  const backupMs=Math.round(performance.now()-started);
  const restoreStart=performance.now();
  inside(['createdb','-U','postgres','--template=template0',target]);created=true;
  // The CRM dump intentionally excludes real Auth credentials, tokens, and infrastructure schemas.
  sql(target,"create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$; grant usage on schema auth to anon,authenticated,service_role; grant execute on function auth.uid() to anon,authenticated,service_role; create schema extensions; create extension if not exists pgcrypto with schema extensions;");
  sql(target,'insert into auth.users(id) values '+users.map(u=>'('+uuid(u)+')').join(','));
  const toc=inside(['pg_restore','--list'],dump).toString();
  if(/\bSCHEMA - public\b/.test(toc))sql(target,'drop schema public;');
  const lines=toc.split('\n');
  const excluded=lines.filter(l=>/^\d+;.*\bDEFAULT ACL\b.*\bsupabase_admin\s*$/.test(l));
  const filtered=lines.filter(l=>!excluded.includes(l)).join('\n');
  listCreated=true;
  inside(['sh','-c','umask 077; cat > "$1"','sh',tocPath],filtered);
  inside(['pg_restore','-U','postgres','-d',target,'--no-owner','--exit-on-error','--single-transaction','--use-list='+tocPath],dump);
  console.log('Platform default ACL entries excluded from CRM-only recovery: '+excluded.length);
  assert.deepEqual(perms(target),beforePerms,'Restored effective table, schema and function privileges must match');
  const after=snapshot(target);
  assert.deepEqual(after,before,'All CRM rows must match exactly including revisions, subscriptions and events');
  const validConstraints=sql(target,"select count(*) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname in ('public','bf_private') and not c.convalidated");
  assert.equal(validConstraints,'0');
  const actualState=JSON.parse(authenticated(target,owner,"select public.bf_workspace_entitlement("+uuid(workspace)+")"));
  assert.ok(Date.parse(actualState.server_now)>=Date.parse(expectedState.server_now));
  delete expectedState.server_now;delete actualState.server_now;
  assert.deepEqual(actualState,expectedState);
  const restoredPayload=JSON.parse(authenticated(target,owner,"select payload from public.workspace_data where workspace_id="+uuid(workspace)));
  assert.equal(restoredPayload.products.length,2);
  assert.equal(authenticated(target,outsider,"select count(*) from public.workspace_data where workspace_id="+uuid(workspace)),'0');
  assert.throws(()=>authenticated(target,owner,"update public.workspace_data set revision=revision+1 where workspace_id="+uuid(workspace)));
  assert.throws(()=>sql(target,"set role anon; select * from public.workspace_data"));
  const w=before['public.workspaces'].find(x=>x.id===workspace);
  const d=before['public.workspace_data'].find(x=>x.workspace_id===workspace);
  const str=v=>"'"+String(v).replace(/'/g,"''")+"'";
  const blockedSave="select public.bf_save_workspace("+[uuid(workspace),str(w.name),str(w.industry),str(w.country),str(w.currency),str(JSON.stringify(d.payload))+"::jsonb",d.revision].join(',')+")";
  assert.throws(()=>authenticated(target,owner,blockedSave));
  assert.equal(digest(snapshot(target)),digest(before));
  assert.equal(digest(snapshot(source)),digest(before),'Recovery rehearsal must not modify source CRM records');
  assert.deepEqual(perms(source),beforePerms,'Source permissions unchanged');
  console.log('PHASE4A_NATIVE_RESTORE '+JSON.stringify({tables:tableNames.length,workspaces:before['public.workspaces'].length,checkout_events:before['bf_private.paypal_sandbox_events'].length,backup_bytes:dump.length,backup_ms:backupMs,restore_verify_ms:Math.round(performance.now()-restoreStart),matching_hash:true,matching_object_privileges:true,platform_default_acl_excluded:excluded.length}));
  console.log('PASS: native logical backup restored into independent disposable database; exact CRM data, RLS, expired access, anonymous/direct-write denial and unchanged source confirmed');
}finally{
  if(listCreated)inside(['rm','-f','--',tocPath]);
  if(created){inside(['dropdb','-U','postgres',target]);assert.equal(sql(source,"select count(*) from pg_database where datname='"+target+"'"),'0');console.log('PASS: independent restore database removed');}
}
