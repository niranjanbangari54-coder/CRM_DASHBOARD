'use strict';
// Ephemeral staging rehearsal, not a deployable server. Only exact local endpoints.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const DB='http://127.0.0.1:54321';
const ROOT=path.resolve(__dirname,'..');
const FILES=['app.js','cloud.css','cloud.js','config.js','index.html','supabase-sdk.js'];
const HOSTED=['VERCEL','VERCEL_ENV','VERCEL_TARGET_ENV','NETLIFY','CF_PAGES','RENDER','RAILWAY_ENVIRONMENT','HEROKU_APP_NAME'];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8'};
function scan(dir){
  if(fs.lstatSync(dir).isSymbolicLink())throw Error('Symlink release directory refused');
  const names=fs.readdirSync(dir).sort();
  if(JSON.stringify(names)!==JSON.stringify(FILES))throw Error('Unexpected release file set');
  return Object.fromEntries(FILES.map(name=>{
    const file=path.join(dir,name);
    if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw Error('Non-regular release file refused');
    return [name,fs.readFileSync(file)];
  }));
}
function manifest(files){
  return {format:1,files:FILES.map(name=>({name,bytes:files[name].length,sha256:hash(files[name])}))};
}
function validateConfig(files,publicKey){
  const prefix='window.BUSINESSFLOW_CONFIG = ',config=files['config.js'].toString('utf8');
  if(!config.startsWith(prefix)||!config.endsWith(';\n'))throw Error('Invalid staging configuration');
  let parsed;try{parsed=JSON.parse(config.slice(prefix.length,-2));}catch{throw Error('Invalid staging configuration');}
  const expect={url:DB,publishableKey:publicKey,sandboxBilling:false,sandboxEntitlements:true};
  if(JSON.stringify(parsed)!==JSON.stringify(expect))throw Error('Only local staging configuration with billing disabled is allowed');
  let anon=false;
  try{anon=JSON.parse(Buffer.from(publicKey.split('.')[1],'base64url').toString()).role==='anon';}catch{}
  if(!anon&&!/^sb_publishable_[a-zA-Z0-9_-]+$/.test(publicKey))throw Error('Non-public staging key refused');
}
function prepareRelease({dir=path.join(ROOT,'dist'),publicKey}){
  const files=scan(dir);validateConfig(files,publicKey);return manifest(files);
}
async function localProbe(publicKey){
  // No response bodies, URLs, or credentials are returned or logged.
  const headers={apikey:publicKey};
  const results=await Promise.all(['/auth/v1/health','/rest/v1/'].map(async p=>{
    const res=await fetch(DB+p,{headers,redirect:'error',signal:AbortSignal.timeout(2500)});
    await res.body?.cancel();return res.ok;
  }));
  return results.every(Boolean);
}
async function startStaging({dir=path.join(ROOT,'dist'),publicKey,expected,port=0,probe=localProbe}){
  if(HOSTED.some(k=>Object.hasOwn(process.env,k)))throw Error('Hosted staging server refused');
  if(!expected||expected.format!==1||typeof publicKey!=='string')throw Error('Verified staging release required');
  const files=scan(dir);validateConfig(files,publicKey);
  if(JSON.stringify(manifest(files))!==JSON.stringify(expected))throw Error('Release integrity mismatch');
  const headers=Object.fromEntries(require('../vercel.json').headers.find(h=>h.source==='/(.*)').headers.map(x=>[x.key,x.value]));
  headers['Content-Security-Policy']=headers['Content-Security-Policy'].replace(/connect-src[^;]*/,"connect-src 'self' "+DB);
  Object.assign(headers,{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
  let accepting=true,checking=null;
  const respond=(req,res,status,content,type='text/plain; charset=utf-8')=>{
    res.writeHead(status,{...headers,'Content-Type':type});
    res.end(req.method==='HEAD'?undefined:content);
  };
  const server=http.createServer({requestTimeout:10000,headersTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
    try{
      if(req.headers.host!=='127.0.0.1:'+server.address().port)return respond(req,res,421,'Misdirected request');
      if(!['GET','HEAD'].includes(req.method))return respond(req,res,405,'Method not allowed');
      if(req.url==='/healthz')return respond(req,res,200,'{"status":"alive","mode":"isolated"}','application/json');
      if(req.url==='/readyz'){
        if(!checking)checking=Promise.resolve().then(()=>probe(publicKey)).catch(()=>false).finally(()=>{checking=null;});
        const ok=accepting&&await checking;
        return respond(req,res,ok?200:503,ok?'{"status":"ready","mode":"isolated"}':'{"status":"unavailable","mode":"isolated"}','application/json');
      }
      const name=req.url==='/'?'index.html':req.url?.slice(1);
      if(!FILES.includes(name))return respond(req,res,404,'Not found');
      return respond(req,res,200,files[name],mime[path.extname(name)]);
    }catch{if(!res.headersSent)respond(req,res,503,'Unavailable');else res.end();}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  const origin='http://127.0.0.1:'+server.address().port;
  return {origin,manifest:manifest(files),close:()=>{accepting=false;return new Promise((resolve,reject)=>{server.close(err=>err?reject(err):resolve());server.closeIdleConnections();});}};
}
module.exports={DB,FILES,prepareRelease,startStaging,localProbe};
