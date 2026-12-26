'use strict';
// Standalone Node 22 tool: no packages, no network except user's normal browser.
const c=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const KEY=path.join(os.homedir(),'.businessflow-phase2e-private.pem');
const AAD=Buffer.from('BusinessFlow 360 AI Phase 2E encrypted handoff v1');
function publicKey(value){
  // Clipboard-generated public keys may have a trailing CR/LF. Only trim outer whitespace.
  if(typeof value==='string')value=value.trim();
  if(typeof value!=='string'||! /^[A-Za-z0-9+/]+={0,2}$/.test(value)||value.length>1500)throw Error('Invalid public key');
  const key=c.createPublicKey({key:Buffer.from(value,'base64'),format:'der',type:'spki'});
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength!==3072)throw Error('RSA 3072 public key required');
  return key;
}
function seal(value,key){
  const aes=c.randomBytes(32),iv=c.randomBytes(12),cipher=c.createCipheriv('aes-256-gcm',aes,iv);
  cipher.setAAD(AAD);
  const bytes=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  const wrapped=c.publicEncrypt({key,padding:c.constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},aes);
  return Buffer.concat([wrapped,iv,cipher.getAuthTag(),bytes]).toString('base64url');
}
function unseal(packet,key){
  if(!/^[A-Za-z0-9_-]+$/.test(packet)||packet.length>100000)throw Error('Invalid encrypted packet');
  const buf=Buffer.from(packet,'base64url');
  if(buf.length<413)throw Error('Invalid encrypted packet');
  const aes=c.privateDecrypt({key,padding:c.constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},buf.subarray(0,384));
  const decipher=c.createDecipheriv('aes-256-gcm',aes,buf.subarray(384,396));
  decipher.setAAD(AAD);decipher.setAuthTag(buf.subarray(396,412));
  return JSON.parse(Buffer.concat([decipher.update(buf.subarray(412)),decipher.final()]).toString('utf8'));
}
function approvalURL(value){
  const u=new URL(value);
  if(u.origin!=='https://www.sandbox.paypal.com'||u.username||u.password||u.hash||value.length>2048)throw Error('Not an approved sandbox URL');
  return u.href;
}
function generate(){
  if(!fs.existsSync(KEY)){
    const pair=c.generateKeyPairSync('rsa',{modulusLength:3072,privateKeyEncoding:{format:'pem',type:'pkcs8'},publicKeyEncoding:{format:'der',type:'spki'}});
    fs.writeFileSync(KEY,pair.privateKey,{mode:0o600,flag:'wx'});
  }
  const key=c.createPublicKey(fs.readFileSync(KEY));
  console.log(key.export({type:'spki',format:'der'}).toString('base64'));
}
async function local(){
  if(process.argv[2]==='key'&&process.argv.length===3)return generate();
  if(process.argv[2]!=='open'||process.argv.length!==3||!process.stdin.isTTY)throw Error('Use key or open on your Mac');
  const rl=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
  try{
    const packet=(await rl.question('Paste the encrypted handoff (only the code after CHECKOUT_HANDOFF or CLEANUP_HANDOFF): ')).trim();
    const val=unseal(packet,fs.readFileSync(KEY));
    if(val.kind==='checkout'){
      const url=approvalURL(val.url);
      if(await rl.question('Open one USD 29 PayPal SANDBOX checkout? Type OPEN: ')!=='OPEN')return;
      execFileSync('open',[url],{stdio:'ignore'});
      console.log('Approve once with the designated sandbox test buyer. No real cards. If the return page is unavailable, do not repeat.');
    }else if(val.kind==='cleanup'){
      console.log('Private sandbox-only cleanup information:');
      console.log(JSON.stringify(val,null,2));
    }else throw Error('Unrecognized packet');
  }finally{rl.close();}
}
module.exports={publicKey,seal,unseal,approvalURL};
if(require.main===module)local().catch(()=>{console.error('Handoff rejected. Keep your private key; do not retry the purchase.');process.exitCode=1;});
