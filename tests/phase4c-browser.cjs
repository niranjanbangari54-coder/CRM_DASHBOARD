'use strict';
// Commercial preview: no hosted DB, no checkout, no credentials, no external network.
const browsers=require('playwright'),{execFileSync}=require('node:child_process'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../dist'),config=require('../vercel.json'),headers=Object.fromEntries(config.headers.find(h=>h.source==='/(.*)').headers.map(h=>[h.key,h.value]));
const files=new Set(['index.html','app.js','cloud.js','cloud.css','config.js','supabase-sdk.js']),browserName=process.env.UAT_BROWSER||'chromium';
const pass=t=>console.log('PASS ['+browserName+']: '+t);
(async()=>{
 assert.ok(['chromium','firefox','webkit'].includes(browserName));
 execFileSync(process.execPath,['scripts/build.cjs'],{env:{PATH:process.env.PATH},stdio:'inherit'});
 const server=http.createServer((req,res)=>{
   const f=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
   if(!files.has(f)||req.method!=='GET'){res.writeHead(404);return res.end();}
   for(const [key,val] of Object.entries(headers))res.setHeader(key,val);
   res.setHeader('content-type',({'.html':'text/html','.js':'application/javascript','.css':'text/css'})[path.extname(f)]);
   res.end(fs.readFileSync(path.join(root,f)));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await browsers[browserName].launch({headless:true,...(browserName==='chromium'?{args:['--no-sandbox'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})}:{})});
  const ctx=await browser.newContext({viewport:{width:1280,height:800},locale:'en-US',serviceWorkers:'block'});
  const page=await ctx.newPage(),errors=[],unexpected=[];
  page.on('pageerror',e=>errors.push(e.message));
  await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin&&files.has(u.pathname.slice(1)||'index.html')&&r.request().method()==='GET')return r.continue();unexpected.push(u.origin+u.pathname);return r.abort()});
  await page.goto(origin+'/?checkout=true&sandboxBilling=true');
  const open=page.getByRole('button',{name:'View plans and product overview'});
  await open.focus();await page.keyboard.press('Enter');
  const shell=page.locator('.commercial-shell');
  await shell.waitFor();
  assert.equal(await shell.locator('h1').evaluate(e=>e===document.activeElement),true);
  assert.equal(await page.locator('.app').evaluate(e=>e.inert&&e.hidden),true);
  const expected=[['starter','Starter',2900],['professional','Professional',7900],['business','Business',14900]];
  const sqlFile=fs.readdirSync('supabase/migrations').find(f=>f.startsWith('004'));
  const sql=fs.readFileSync('supabase/migrations/'+sqlFile,'utf8');
  const sqlPlans=[...sql.matchAll(/\('(starter|professional|business)','([^']+)',(\d+)\)/g)].map(m=>[m[1],m[2],+m[3]]);
  assert.deepEqual(sqlPlans,expected);
  const visible=async scope=>scope.locator('[data-plan-code]').evaluateAll(es=>es.map(e=>[e.dataset.planCode,e.querySelector('h2').textContent,e.querySelector('.big').textContent.replace(/\s+/g,' ').trim(),e.querySelector('.commercial-scope').textContent]));
  const rows=await visible(shell);
  assert.deepEqual(rows.map(r=>r.slice(0,3)),expected.map(([code,label,cents])=>[code,label,'USD '+cents/100+' / month']));
  assert.equal(rows[0][3],'Owner-only pilot features');
  assert.ok(rows.slice(1).every(r=>r[3]==='Planned; not available'));
  assert.equal(await shell.getByText('14-day Starter pilot trial',{exact:false}).count(),1);
  assert.equal(await shell.locator('a[href],form,input,button[data-action],button[data-account=signup]').count(),0);
  assert.equal(await page.evaluate(()=>window.BUSINESSFLOW_CONFIG.sandboxBilling),false);
  assert.equal(await page.evaluate(()=>sandboxEnabled()),false);
  const catalog=await page.evaluate(()=>{
   const response={mode:'pilot',status:'not_started',server_now:new Date().toISOString(),plans:commercialPlans.map(p=>({code:p.code,label:p.label,monthly_price_cents:p.monthly_price_cents,currency:'USD'}))};
   const change=patch=>validBillingResponse({...response,plans:[{...response.plans[0],...patch},...response.plans.slice(1)]});
   return [validBillingResponse(response),change({monthly_price_cents:1}),change({currency:'INR'}),change({label:'Premium'}),change({code:'business'}),validBillingResponse({...response,plans:[null,...response.plans.slice(1)]})];
  });
  assert.deepEqual(catalog,[true,false,false,false,false,false]);
  pass('three displayed USD proposals match SQL catalog; fail closed on price/currency/label/code/null mismatch; no checkout even with query parameters');
  for(const width of [320,390,768,1280]){
   await page.setViewportSize({width,height:800});
   const layout=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth,shell:document.querySelector('.commercial-shell').scrollWidth,client:document.querySelector('.commercial-shell').clientWidth}));
   assert.ok(layout.document<=width+1&&layout.shell<=layout.client+1,JSON.stringify(layout));
  }
  const faq=shell.locator('summary').last();await faq.focus();await page.keyboard.press('Enter');assert.equal(await faq.evaluate(e=>e.parentElement.open),true);
  await page.keyboard.press('Enter');assert.equal(await faq.evaluate(e=>e.parentElement.open),false);
  pass('commercial layout at 320/390/768/1280px, keyboard focus and FAQ disclosure');
  await shell.getByRole('button',{name:'Back to account access'}).click();await open.waitFor();
  await open.click();await shell.getByRole('button',{name:'Explore demo',exact:true}).click();
  await page.locator('#nav [data-page=billing]').click();
  assert.deepEqual(await visible(page.locator('#content')),rows);
  assert.equal(await page.locator('#content [data-action=sandboxCreate],#content [data-action=plan],#content [data-action=startPilotTrial]').count(),0);
  assert.equal(await page.locator('#content').getByText('White label',{exact:false}).count(),0);
  const currency=await page.evaluate(()=>({list:currencies,formatted:currencies.map(c=>[c,money(123400,c),new Intl.NumberFormat('en-US',{style:'currency',currency:c,minimumFractionDigits:c==='JPY'?0:2,maximumFractionDigits:c==='JPY'?0:2}).format(1234)])}));
  assert.deepEqual(currency.list,['USD','GBP','EUR','CAD','AUD','AED','SGD','INR','JPY','NZD']);
  assert.ok(currency.formatted.every(r=>r[1]===r[2]));
  assert.equal(await page.locator('#content').getByText('No automatic FX conversion',{exact:false}).count(),1);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  pass('demo and signed-out catalog consistency, 10 formatted record currencies, no unapproved sales or external requests');
  await ctx.close();
 }finally{await browser?.close();await new Promise(r=>server.close(r))}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
