// This test uses only a disposable local Supabase stack, never a hosted project.
'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID, randomBytes } = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');

function must(result, context) {
  if (result.error) throw new Error(context + ': ' + result.error.message);
  return result.data;
}
function denied(result, context) {
  assert.ok(result.error, context + ' unexpectedly succeeded');
}

async function main() {
  const state = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf8' }));
  const url = state.API_URL;
  const publicKey = state.ANON_KEY || state.PUBLISHABLE_KEY;
  const adminKey = state.SERVICE_ROLE_KEY || state.SECRET_KEY;
  assert.ok(['http://127.0.0.1:54321', 'http://localhost:54321'].includes(url), 'Refusing non-local Supabase URL');
  assert.ok(publicKey && adminKey, 'Local Supabase keys unavailable');
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const admin = createClient(url, adminKey, options);
  const anonymous = createClient(url, publicKey, options);
  const payload = Object.fromEntries(['products','customers','sales','expenses','moves','leads','suppliers','purchases','team','campaigns','workflows','tasks','audit'].map(key => [key, []]));
  payload.gateways = {};
  const ownerIds = [];
  async function account() {
    const email = randomUUID() + '@example.test';
    const password = randomBytes(24).toString('base64url') + 'aA1!';
    const { user } = must(await admin.auth.admin.createUser({ email, password, email_confirm: true }), 'Create local test user');
    ownerIds.push(user.id);
    const client = createClient(url, publicKey, options);
    const { session } = must(await client.auth.signInWithPassword({ email, password }), 'Sign in');
    assert.ok(session.access_token);
    return { client, id: user.id };
  }
  const a = await account(), b = await account();
  const w = randomUUID(), w2 = randomUUID(), w3 = randomUUID();
  const args = { p_workspace: w, p_name: 'Fictional bakery', p_industry: 'Bakery & Cakes', p_country: 'India', p_currency: 'INR', p_payload: payload };
  const create = (client, workspace) => client.rpc('bf_create_workspace', { ...args, p_workspace: workspace });
  const status = (client, workspace) => client.rpc('bf_subscription_status', { p_workspace: workspace });
  const start = (client, workspace) => client.rpc('bf_start_subscription_trial', { p_workspace: workspace });
  assert.equal(must(await create(a.client,w), 'Create workspace'),1);
  const rows = must(await a.client.from('workspace_members').select('role').eq('workspace_id',w), 'Read membership');
  assert.deepEqual(rows,[{role:'owner'}]);
  assert.equal(must(await a.client.from('workspace_data').select('revision').eq('workspace_id',w),'Read workspace data')[0].revision,1);
  assert.equal(must(await status(a.client,w),'Read initial trial').status,'not_started');
  denied(await a.client.rpc('bf_save_workspace',{...args,p_expected_revision:1}),'Read-only before trial');
  assert.equal(must(await start(a.client,w),'Start trial before edits').status,'trialing');
  const data = { ...payload, products:[{id:'fake-cake',name:'Example cake',price:10000}] };
  const saveArgs = {...args, p_payload:data, p_expected_revision:1};
  assert.equal(must(await a.client.rpc('bf_save_workspace',saveArgs),'Save workspace'),2);
  denied(await a.client.rpc('bf_save_workspace',saveArgs),'Stale revision');
  denied(await a.client.from('workspace_data').update({payload:{}}).eq('workspace_id',w),'Direct write');
  assert.deepEqual(must(await b.client.from('workspaces').select('id').eq('id',w),'Foreign workspace lookup'),[]);
  assert.deepEqual(must(await b.client.from('workspace_data').select('workspace_id').eq('workspace_id',w),'Foreign data lookup'),[]);
  denied(await b.client.rpc('bf_save_workspace',{...saveArgs,p_expected_revision:2}),'Foreign save');
  denied(await anonymous.from('workspace_data').select('workspace_id'),'Anonymous data read');
  denied(await anonymous.rpc('bf_create_workspace',args),'Anonymous workspace creation');
  let s = must(await status(a.client,w),'Read subscription');
  assert.equal(s.status,'trialing');
  assert.deepEqual(s.plans.map(p=>[p.code,p.monthly_price_cents,p.currency]),[['starter',2900,'USD'],['professional',7900,'USD'],['business',14900,'USD']]);
  s = must(await start(a.client,w),'Start trial');
  assert.equal(s.status,'trialing');
  assert.equal(Date.parse(s.expires_at)-Date.parse(s.started_at),14*86400000);
  const retry = must(await start(a.client,w),'Repeat trial');
  assert.equal(retry.started_at,s.started_at);
  assert.equal(retry.expires_at,s.expires_at);
  must(await create(a.client,w2),'Create second workspace');
  const duplicate = must(await start(a.client,w2),'Second workspace trial');
  assert.equal(duplicate.status,'used_elsewhere');
  assert.equal(duplicate.expires_at,null);
  denied(await status(b.client,w),'Foreign subscription status');
  denied(await start(b.client,w),'Foreign trial start');
  must(await create(b.client,w3),'Create other owner workspace');
  assert.equal(must(await start(b.client,w3),'Other owner trial').status,'trialing');
  denied(await start(anonymous,w),'Anonymous trial');
  console.log('PASS: real local Supabase Auth and PostgREST, owner-only access, revision safety, direct and anonymous access denial, trial catalog and idempotence.');
  // The runner destroys the entire local database; no hosted data exists here.
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
