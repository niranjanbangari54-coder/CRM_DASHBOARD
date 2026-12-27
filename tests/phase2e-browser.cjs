'use strict';
// Actual browser + actual local Auth and PostgREST. No intercepted database traffic.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {ORIGIN,DB}=require('../server/phase2e-session.cjs');
const ROOT=path.resolve(__dirname,'..');
async function browserSession(state,session){
  assert.equal(state.API_URL,DB);
  execFileSync(process.execPath,[path.join(ROOT,'scripts/build.cjs')],{cwd:ROOT,env:{PATH:process.env.PATH,SUPABASE_URL:DB,SUPABASE_PUBLISHABLE_KEY:state.ANON_KEY||state.PUBLISHABLE_KEY},stdio:'pipe'});
  const files={'/':'index.html','/index.html':'index.html','/app.js':'app.js','/cloud.css':'cloud.css','/cloud.js':'cloud.js','/config.js':'config.js','/supabase-sdk.js':'supabase-sdk.js'};
  let closeServer;
  if(process.env.PHASE4A_STAGING_REHEARSAL==='1'){
    const {prepareRelease,startStaging}=require('../server/phase4a-staging.cjs');
    const publicKey=state.ANON_KEY||state.PUBLISHABLE_KEY;
    const stage=await startStaging({publicKey,expected:prepareRelease({publicKey}),port:3000});
    closeServer=stage.close;
    try{assert.equal(stage.origin,ORIGIN);assert.equal((await fetch(ORIGIN+'/readyz')).status,200,'Actual local Auth/PostgREST staging readiness');}
    catch(e){await closeServer();throw e;}
    console.log('PASS: actual local Auth and PostgREST readiness behind frozen staging release');
  }else{
  const server=http.createServer((req,res)=>{
    const name=files[req.url?.split('?')[0]];
    if(req.method!=='GET'||!name){res.writeHead(404);return res.end('Not found');}
    res.writeHead(200,{'Content-Type':name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(fs.readFileSync(path.join(ROOT,'dist',name)));
  });
  await new Promise((r,j)=>{server.once('error',j);server.listen(3000,'127.0.0.1',r);});
  closeServer=()=>new Promise(r=>server.close(r));
  }
  let browser,context;
  try{
    browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
    context=await browser.newContext({viewport:{width:1280,height:900}});
    const page=await context.newPage();const unexpected=[];
    await context.route('**/*',route=>{
      const origin=new URL(route.request().url()).origin;
      if(origin===ORIGIN||origin===DB)return route.continue();
      unexpected.push(origin);return route.abort();
    });
    await page.goto(ORIGIN);
    await page.locator('[name=email]').fill(session.owner.email);
    await page.locator('[name=password]').fill(session.owner.password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    const add=()=>page.getByRole('button',{name:'Add product',exact:true});
    const refresh=()=>page.getByRole('button',{name:'Refresh access',exact:true}).click();
    await page.getByText('Start a trial to edit',{exact:false}).waitFor();
    assert.equal(await add().isDisabled(),true);
    async function product(name,sku){
      await add().click();
      await page.locator('#modalForm [name=name]').fill(name);
      await page.locator('#modalForm [name=sku]').fill(sku);
      await page.locator('#modalForm [name=price]').fill('5');
      await page.locator('#modalForm [name=stock]').fill('1');
      await page.locator('#modalForm button[type=submit]').click();
      await page.getByText('saved to cloud',{exact:false}).waitFor();
      assert.ok((await session.read()).payload.products.some(p=>p.name===name));
    }
    return {
      async pending(){await refresh();await page.getByText('Awaiting verified payment',{exact:false}).waitFor();assert.equal(await add().isDisabled(),true);},
      async paid(){await refresh();await page.getByText('Paid access ·',{exact:false}).waitFor();assert.equal(await add().isEnabled(),true);await product('Phase 2E paid product','PAID');},
      async cancelled(){await refresh();await page.getByText('Cancelled — paid access continues',{exact:false}).waitFor();assert.equal(await add().isEnabled(),true);await product('Phase 2E cancelled paid product','CANCELLED');},
      async expired(){
        await refresh();await page.getByText('Cancelled — paid period ended',{exact:false}).waitFor();assert.equal(await add().isDisabled(),true);
        assert.ok((await session.save({... (await session.read()).payload, products:[]})).error,'Expired backend write must fail');
        await page.locator('#nav [data-page=products]').click();await page.getByText('Phase 2E paid product',{exact:true}).waitFor();
        await page.getByText('Phase 2E cancelled paid product',{exact:true}).waitFor();
        const dl=page.waitForEvent('download');
        await page.locator('#nav [data-page=settings]').click();await page.locator('[data-action=backup]').click();
        assert.equal((await dl).suggestedFilename(),'businessflow-workspace.json');
        assert.deepEqual(unexpected,[]);
      },
      async close(){await browser.close();await closeServer();}
    };
  }catch(e){await browser?.close();await closeServer();throw e;}
}
module.exports={browserSession};
