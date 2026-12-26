'use strict';
// Shared, real CRM database and real browser integration. Fake provider in CI.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {browserSession}=require('./phase2e-browser.cjs');
const {DB}=require('../server/phase2e-session.cjs');
const UUID=/^[a-f0-9-]{36}$/i;
async function expireDisposable(state,session,dbContainer){
  // This operation is strictly an expiry fixture in the disposable test DB.
  // Never change PayPal or hosted data. Only the just-created checkout can match.
  assert.equal(state.API_URL,DB);assert.match(dbContainer,/^supabase_db_[A-Za-z0-9_.-]+$/);
  const id=session.receipt.get().checkout_id;assert.match(id,UUID);assert.match(session.workspace,UUID);
  const result=execFileSync('docker',['exec',dbContainer,'psql','-U','postgres','-d','postgres','-Atq','--no-psqlrc','-v','ON_ERROR_STOP=1','-c',
    "update bf_private.paypal_sandbox_checkouts set paid_through=clock_timestamp()-interval '1 second' where id='"+id+"'::uuid and workspace_id='"+session.workspace+"'::uuid and status='cancelled' returning id;"],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  assert.equal(result,id,'Exactly one disposable sandbox row must be changed');
  const e=await session.entitlement();
  assert.equal(e.state,'cancelled_expired');assert.equal(e.can_write,false);
}
async function exercise({state,session,dbContainer,registeredURL,approve,prepareCancel=()=>{},aborted=()=>false,approvalTimeout=480000,log=console.log}){
  let browser;
  try{
    await session.preflight();
    browser=await browserSession(state,session);
    await session.register(registeredURL);
    const url=await session.checkout();
    await browser.pending();
    log('PASS: pending checkout remains read-only');
    await approve(url);
    const paid=await session.waitFor(()=>session.paid(),{timeout:approvalTimeout,aborted});
    await browser.paid();
    log('PASS: signed sale and activation, verified USD 29 and actual browser editing');
    await prepareCancel();
    await session.cancel();
    await session.waitFor(()=>session.cancelled(paid.access_until),{timeout:240000,aborted});
    await browser.cancelled();
    log('PASS: signed cancellation preserves verified paid date and browser editing');
    await expireDisposable(state,session,dbContainer);
    await browser.expired();
    session.receipt.set({expiry_simulated:true,read_only_verified:true,export_verified:true});
    log('PASS: simulated expiry, browser + backend deny writes, data and export retained');
  }finally{await browser?.close();}
}
module.exports={exercise,expireDisposable};
