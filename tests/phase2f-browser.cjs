'use strict';
// Real Chromium, synthetic demo records, no external requests or actual customer data.
const {chromium}=require('playwright'),{execFileSync}=require('node:child_process'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../dist');
const files=new Set(['index.html','app.js','cloud.js','cloud.css','config.js','supabase-sdk.js']);
(async()=>{
 execFileSync(process.execPath,['scripts/build.cjs'],{env:{PATH:process.env.PATH},stdio:'inherit'});
 const server=http.createServer((req,res)=>{
  const f=req.url==='/'?'index.html':req.url.slice(1);
  if(!files.has(f)){res.writeHead(404);return res.end();}
  res.setHeader('content-type',({'.html':'text/html','.js':'application/javascript','.css':'text/css'})[path.extname(f)]);
  res.end(fs.readFileSync(path.join(root,f)));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
  const context=await browser.newContext({acceptDownloads:true});const page=await context.newPage(),errors=[],outbound=[];
  await context.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();outbound.push(r.request().url());return r.abort();});
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin);
  await page.getByRole("button",{name:"Explore demo",exact:true}).click();
  await page.waitForSelector('#content');
  const payload='<img id="phase2f-injected" src="bad" onerror="window.phase2fInjected=true">';
  await page.evaluate(p=>{
   // Fixtures intentionally bypass input controls: old/malformed saved data.
   const w=W();w.products[0].stock=p;w.products[0].min=p;w.products[0].name='  =1+1';w.products[0].sku='\t@SUM(1,2)';
   w.moves.unshift({id:'malformed',pid:w.products[0].id,date:'2026-12-26',delta:p,reason:'Synthetic malicious record'});
   w.purchases.push({id:'bad-po',no:'PO-FAKE',qty:p,received:false,pid:w.products[0].id});
   w.sales[0].items[0].qty=p;w.sales[0].items[0].pid='__proto__';w.industry='constructor';
  },payload);
  for(const name of ['dashboard','products','inventory','pos','suppliers','reports','industry']){
   await page.locator('#nav [data-page="'+name+'"]').click();
   assert.equal(await page.locator('#phase2f-injected').count(),0,name);
  }
  await page.evaluate(()=>invoiceView(W().sales[0].id));
  assert.equal(await page.locator('#phase2f-injected').count(),0);
  await page.evaluate(()=>closeModal());
  await page.locator('#nav [data-page="products"]').click();
  const download=page.waitForEvent('download');
  await page.locator('[data-action="exportProducts"]').click();
  const d=await download, csv=fs.readFileSync(await d.path(),'utf8');
  const prefix=String.fromCharCode(34,39);assert.ok(csv.includes(prefix+'  =1+1'));assert.ok(csv.includes(prefix+'\t@SUM(1,2)'));
  assert.equal(await page.evaluate(()=>window.phase2fInjected),undefined);
  assert.equal(await page.evaluate(()=>Object.hasOwn(Object.prototype,'qty')),false);
  assert.deepEqual(outbound,[]);assert.deepEqual(errors,[]);
  console.log('PASS: 7 rendered CRM pages and invoice reject injected HTML; CSV formula prefixes neutralized; prototype-key and external request checks passed');
  await context.close();
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
