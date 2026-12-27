'use strict';
// Run only against a loopback, credential-free build. No hosted service or payment.
const browsers=require('playwright'),{execFileSync}=require('node:child_process'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../dist'),config=require('../vercel.json'),headers=Object.fromEntries(config.headers.find(h=>h.source==='/(.*)').headers.map(h=>[h.key,h.value]));
const files=new Set(['index.html','app.js','cloud.js','cloud.css','config.js','supabase-sdk.js']);
const browserName=process.env.UAT_BROWSER||'chromium';
const pass=t=>console.log('PASS ['+browserName+']: '+t);
(async()=>{
 assert.ok(['chromium','firefox','webkit'].includes(browserName));
 execFileSync(process.execPath,['scripts/build.cjs'],{env:{PATH:process.env.PATH},stdio:'inherit'});
 const server=http.createServer((req,res)=>{
  const f=req.url==='/'?'index.html':req.url.slice(1);
  if(!files.has(f)){res.writeHead(404);return res.end();}
  for(const [key,val] of Object.entries(headers))res.setHeader(key,val);
  res.setHeader('content-type',({'.html':'text/html','.js':'application/javascript','.css':'text/css'})[path.extname(f)]);
  res.end(fs.readFileSync(path.join(root,f)));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r)); const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await browsers[browserName].launch({headless:true,...(browserName==='chromium'?{args:['--no-sandbox'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})}:{})});
  const ctx=await browser.newContext({viewport:{width:1280,height:900},acceptDownloads:true,locale:'en-US',reducedMotion:'reduce',serviceWorkers:'block'});
  const page=await ctx.newPage(),errors=[],external=[];
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>errors.push(e.message));
  await ctx.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();external.push(new URL(r.request().url()).origin);return r.abort()});
  const response=await page.goto(origin);
  for(const [k,v] of Object.entries(headers))assert.equal(response.headers()[k.toLowerCase()],v,k);
  // Real browser enforcement: an inline script appended to the document cannot execute.
  await page.evaluate(()=>{window.testCspExecuted=false;window.testViolations=[];document.addEventListener('securitypolicyviolation',e=>window.testViolations.push(e.effectiveDirective));const s=document.createElement('script');s.textContent='window.testCspExecuted=true';document.head.appendChild(s)});
  await page.waitForFunction(()=>window.testViolations.some(x=>x.startsWith('script-src')));
  assert.equal(await page.evaluate(()=>window.testCspExecuted),false);
  await page.evaluate(()=>{const f=document.createElement('iframe');f.src='/';f.id='phase3e-frame';document.body.appendChild(f)});
  await page.waitForFunction(()=>window.testViolations.some(x=>x==='frame-src'||x==='child-src'));
  await page.evaluate(()=>document.querySelector('#phase3e-frame').remove());
  pass('declared HTTP headers and browser-enforced inline script / iframe restrictions');
  await page.getByRole('button',{name:'Explore demo',exact:true}).click();
  const menu=page.getByRole('button',{name:'Toggle menu',exact:true});
  const go=async n=>{
   if(await menu.isVisible())await menu.click();
   await page.locator('#nav [data-page="'+n+'"]').click();
   assert.equal(await page.locator('#nav [aria-current=page]').getAttribute('data-page'),n);
   assert.equal(await page.locator('main h1').count(),1,n+' H1');
  };
  const act=(a,scope='#content')=>page.locator(scope+' [data-action="'+a+'"]').first();
  const layout=async label=>{
   const m=await page.evaluate(()=>({
    viewport:innerWidth,doc:document.documentElement.scrollWidth,
    content:document.querySelector('main').scrollWidth,client:document.querySelector('main').clientWidth,
    bar:document.querySelector('.topbar').scrollWidth,barClient:document.querySelector('.topbar').clientWidth
   }));
   if(m.doc>m.viewport+1||m.content>m.client+1||m.bar>m.barClient+1)console.log(await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1&&!e.closest('.tableWrap,.kanban')&&getComputedStyle(e).visibility==='visible').slice(0,20).map(e=>[e.tagName,e.className?.baseVal||e.className,e.getBoundingClientRect().right,e.scrollWidth])));
   assert.ok(m.doc<=m.viewport+1&&m.content<=m.client+1&&m.bar<=m.barClient+1,label+' overflow '+JSON.stringify(m));
   const missing=await page.evaluate(()=>[...document.querySelectorAll('main button,main input,main select,main textarea,.topbar button,.topbar input')].filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&!e.closest('[inert]')).filter(e=>!String(e.getAttribute('aria-label')||e.labels?.[0]?.textContent||(e.tagName==='BUTTON'?e.textContent:'')||'').trim()).map(e=>e.outerHTML.slice(0,200)));
   assert.deepEqual(missing,[],label+' missing control labels');
  };
  const routes=await page.locator('#nav [data-page]').evaluateAll(es=>es.map(e=>e.dataset.page));
  assert.equal(routes.length,20);
  const contrast=async()=>{
   const ratios=await page.evaluate(()=>{
    const style=getComputedStyle(document.body),parse=(s)=>{if(s.length===4)s='#'+[...s.slice(1)].map(c=>c+c).join('');return [1,3,5].map(i=>parseInt(s.slice(i,i+2),16)/255)};
    const lum=s=>parse(s).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((a,x,i)=>a+x*[.2126,.7152,.0722][i],0);
    const r=(a,b)=>{const x=lum(style.getPropertyValue(a).trim()),y=lum(style.getPropertyValue(b).trim());return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
    return [['--muted','--card'],['--muted','--bg'],['--primary','--card'],['--text','--card'],['--green','--card'],['--red','--card']].map(([a,b])=>[a,b,r(a,b)]);
   });
   for(const [a,b,r] of ratios)assert.ok(r>=4.5,a+' / '+b+' contrast '+r);
  };
  for(const width of [320,390,768,1280]){
   await page.setViewportSize({width,height:844});
   for(const dark of [false,true]){
    if((await page.locator('body').getAttribute('class')||'').includes('dark')!==dark)await page.getByRole('button',{name:'Toggle dark mode'}).click();
    assert.equal(await page.getByRole('button',{name:'Toggle dark mode'}).getAttribute('aria-pressed'),String(dark));
    await contrast();
    for(const n of routes){await go(n);await layout(width+'px '+(dark?'dark':'light')+' '+n);}
   }
   pass('20 routes at '+width+'px in light and dark themes: no page or topbar overflow, labels and core text contrast');
  }
  await page.setViewportSize({width:320,height:700});
  // Drawer must be inert/hidden while closed, trap focus when open, Escape restore.
  assert.equal(await page.locator('#sidebar').evaluate(e=>e.inert),true);
  await menu.focus();await page.keyboard.press('Enter');
  assert.equal(await menu.getAttribute('aria-expanded'),'true');
  assert.equal(await page.locator('.main').evaluate(e=>e.inert),true);
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Close navigation menu');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.closest('#sidebar')!==null),true);
  await page.keyboard.press('Escape');
  assert.equal(await menu.getAttribute('aria-expanded'),'false');assert.equal(await menu.evaluate(e=>e===document.activeElement),true);
  const search=page.getByRole('button',{name:'Toggle global search'});
  await search.click();
  await page.getByRole('textbox',{name:'Global search'}).fill('Products');
  await page.locator('#searchResults').getByRole('button',{name:'Products',exact:true}).click();
  assert.equal(await search.getAttribute('aria-expanded'),'false');
  assert.equal(await page.locator('#content h1').evaluate(e=>e===document.activeElement),true);
  const add=act('product');await add.focus();await page.keyboard.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Add product'});
  await dialog.waitFor();
  await page.waitForFunction(()=>document.activeElement?.matches('#modalRoot button[aria-label=Close]'));
  assert.equal(await page.locator('.main').evaluate(e=>e.inert),true);
  await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement.type),'submit');
  await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Close');
  await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});assert.equal(await add.evaluate(e=>e===document.activeElement),true);
  pass('keyboard drawer and dialog focus containment, Escape restoration, mobile search, current-page indication');
  // Create an isolated fictional business and a real manual sale using the narrowest viewport.
  await go('settings');await act('newWorkspace').click();
  let form=page.locator('#modalForm');
  await page.waitForFunction(()=>document.activeElement?.matches('#modalRoot button[aria-label=Close]'));
  await form.getByLabel('Business name').fill('Phase 3E fictional shop');
  await form.getByLabel('Business currency').selectOption('USD');
  await form.locator('button[type=submit]').click();await form.waitFor({state:'detached'});
  await go('products');await act('product').click();
  await page.waitForFunction(()=>document.activeElement?.matches('#modalRoot button[aria-label=Close]'));
  for(const [name,value] of Object.entries({name:'Fictional '+ 'LongProductName'.repeat(6),sku:'PH3E-TEST',cost:'2',price:'5',stock:'3'}))await form.locator('[name="'+name+'"]').fill(value);
  await form.locator('button[type=submit]').click();await form.waitFor({state:'detached'});
  await layout('320px long product');
  await go('pos');await act('addCart','.productgrid').click();await layout('320px long cart name');
  await act('completeSale').click();
  await page.getByRole('dialog').waitFor();
  const state=await page.evaluate(()=>structuredClone(W()));
  assert.equal(state.products[0].stock,2);assert.equal(state.sales.length,1);assert.equal(state.sales[0].paid,500);
  await page.keyboard.press('Escape');
  await go('settings');
  const pending=page.waitForEvent('download');await act('backup').click();
  const backup=JSON.parse(fs.readFileSync(await (await pending).path(),'utf8'));
  assert.equal(backup.id,state.id);assert.deepEqual(backup.products,state.products);assert.deepEqual(backup.sales,state.sales);
  await page.reload();await page.getByRole('button',{name:'Explore demo',exact:true}).click();
  const persisted=await page.evaluate(()=>structuredClone(W()));assert.deepEqual(persisted.sales,backup.sales);
  pass('320px fictional product, local manual sale, correct stock, workspace JSON backup and reload');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await ctx.close();
 }finally{await browser?.close();await new Promise(r=>server.close(r))}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
