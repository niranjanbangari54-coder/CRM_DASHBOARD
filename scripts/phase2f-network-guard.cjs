'use strict';
// Test-only guard for Node fetch. Browser regression intercepts requests separately.
const original=globalThis.fetch;
globalThis.fetch=async function(input,options){
  const u=new URL(input instanceof Request?input.url:String(input));
  if(u.protocol!=='http:'||!['127.0.0.1','localhost'].includes(u.hostname))throw new Error('Phase 2F: non-loopback fetch blocked');
  return original(input,{...options,redirect:'error'});
};
