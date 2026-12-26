'use strict';
// Browser-local performance measurements, never a hosted deployment.
const {chromium}=require('playwright'),{execFileSync}=require('node:child_process'),{performance}=require('node:perf_hooks');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {tiers,fixture,metrics,money,verify}=require('./phase3c-fixture.cjs');
const files=new Set(['index.html','app.js','cloud.js','cloud.css','config.js','supabase-sdk.js']),root=path.resolve(__dirname,'../dist');
const served=http.createServer((req,res)=>{const f=req.url==='/'?'index.html':req.url.slice(1);if(!files.has(f)){res.writeHead(404);return res.end();}res.setHeader('content-type',({'.html':'text/html','.js':'application/javascript','.css':'text/css'})[path.extname(f)]);res.end(fs.readFileSync(path.join(root,f)));});
(async()=>{
 execFileSync(process.execPath,['scripts/build.cjs'],{env:{PATH:process.env.PATH},stdio:'inherit'});
 await new Promise(r=>served.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+served.address().port;
 let browser;
 try{
  browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  for(const tier of tiers){
   const payload=fixture(tier),w={id:'perf-'+tier.name,name:'Fictional '+tier.name+' business',industry:'Retail & Wholesale',currency:'USD',country:'United States',demo:false,plan:'Starter',...payload};
   const serialized=JSON.stringify({active:w.id,workspaces:[w],dark:false});
   verify(payload,tier);
   const ctx=await browser.newContext({acceptDownloads:true,viewport:{width:1280,height:900},locale:'en-US',serviceWorkers:'block'});
   try{
    const page=await ctx.newPage(),errors=[],outbound=[];page.setDefaultTimeout(15000);
    await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin)return r.continue();outbound.push(u.origin);return r.abort();});
    page.on('pageerror',e=>errors.push(e.message));
    // Seed once from a fixture; subsequent interactions and checks use actual UI.
    await page.addInitScript(s=>{if(!localStorage.getItem('businessflow360-local-v1'))localStorage.setItem('businessflow360-local-v1',s);},serialized);
    const go=n=>page.locator('#nav [data-page="'+n+'"]').click(),act=(a,scope='#content',id)=>page.locator(scope+' [data-action="'+a+'"]'+(id?'[data-id="'+id+'"]':'')).click();
    const kpi=async(label,value)=>assert.equal(await page.locator('.kpi').filter({has:page.locator('.kpiTop',{hasText:label})}).locator('.value').innerText(),value);
    const state=()=>page.evaluate(()=>structuredClone(W()));
    const timed=async f=>{const start=performance.now();await f();return performance.now()-start;};
    const open=async()=>{await page.goto(origin);await page.getByRole('button',{name:'Explore demo',exact:true}).click();await kpi('Net sales',money(tier.sales*1000));};
    const load=await timed(open),times=[],searches=[];
    // Two timed transitions into each route, including full-table rendering.
    for(let n=0;n<2;n++)for(const [route,count] of [['products',tier.products],['customers',tier.customers],['invoices',tier.sales],['finance',tier.expenses],['reports',null],['dashboard',null]]){
     times.push(await timed(async()=>{await go(route);await page.locator('#content h1').waitFor();if(count!==null)assert.equal(await page.locator('#content tbody tr').count(),count,route);}));
    }
    await go('products');
    const target=payload.products.at(-1);
    for(let n=0;n<3;n++){
     if(n)await page.locator('#listSearch').fill('');
     searches.push(await timed(async()=>{await page.locator('#listSearch').fill(target.sku);assert.equal(await page.locator('#content tbody tr').count(),1);assert.equal(await page.locator('#content [data-action=editProduct]').getAttribute('data-id'),target.id);}));
    }
    await go('finance');
    await kpi('Net operating profit',money(tier.sales*600-tier.expenses*250));
    await go('pos');await page.locator('#listSearch').fill(target.sku);
    await act('addCart','.productgrid',target.id);
    const save=await timed(async()=>{await act('completeSale');await page.locator('#modalRoot .invoice').waitFor();});
    let actual=await state();verify(actual,tier,1);assert.equal(actual.products.at(-1).stock,target.stock-1);
    assert.equal(actual.sales.at(-1).paid,1050);
    await page.locator('#modalRoot button[aria-label=Close]').click();
    const reload=await timed(async()=>{await page.reload();await page.getByRole('button',{name:'Explore demo',exact:true}).click();await kpi('Net sales',money((tier.sales+1)*1000));});
    assert.deepEqual((await state()).sales,actual.sales);
    await go('settings');const pending=page.waitForEvent('download'),exportMs=await timed(async()=>{await act('backup');const d=await pending;const backup=JSON.parse(fs.readFileSync(await d.path(),'utf8'));verify(backup,tier,1);assert.deepEqual(backup.sales,actual.sales);});
    assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
    const nav=metrics(times),search=metrics(searches);
    const result={tier:tier.name,products:tier.products,customers:tier.customers,sales:tier.sales,expenses:tier.expenses,fixture_bytes:Buffer.byteLength(serialized),initial_load_ms:Math.round(load),navigation:nav,search,record_sale_ms:Math.round(save),reload_ms:Math.round(reload),backup_ms:Math.round(exportMs)};
    console.log('PERF_BROWSER '+JSON.stringify(result));
    // Pilot regression gates, not production SLAs. Wall-clock includes automation.
    assert.ok(load<8000&&reload<8000,'initial/reload exceeds 8s pilot budget');
    assert.ok(nav.p95_ms<5000&&nav.max_ms<8000,'navigation exceeds 5s p95 / 8s max');
    assert.ok(search.p95_ms<2500,'search exceeds 2.5s p95');
    assert.ok(save<5000&&exportMs<8000,'sale/backup exceeds pilot budget');
    console.log('PASS: '+tier.name+' browser data, search, sales, persistence and backup');
   }finally{await ctx.close();}
  }
 }finally{await browser?.close();await new Promise(r=>served.close(r));}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
