'use strict';
// Synthetic records, fresh browser storage, loopback-only static server.
// No provider SDK calls, credentials, external network or hosted database.
const {chromium}=require('playwright'),{execFileSync}=require('node:child_process'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../dist'), files=new Set(['index.html','app.js','cloud.js','cloud.css','config.js','supabase-sdk.js']);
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
  const context=await browser.newContext({acceptDownloads:true,viewport:{width:1280,height:900}});
  const page=await context.newPage(),errors=[],outbound=[];
  page.setDefaultTimeout(6000);
  await context.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();outbound.push(new URL(r.request().url()).origin);return r.abort();});
  page.on('pageerror',e=>errors.push(e.message));
  const go=async n=>page.locator('#nav [data-page="'+n+'"]').click();
  const act=async (a,scope='#content',id)=>page.locator(scope+' [data-action="'+a+'"]'+(id?'[data-id="'+id+'"]':'')).click();
  const val=async (n,v)=>{const el=page.locator('#modalForm [name="'+n+'"]');if(await el.evaluate(e=>e.tagName)==='SELECT')await el.selectOption(String(v));else await el.fill(String(v));};
  const submit=async()=>page.locator('#modalForm button[type=submit]').click();
  const form=async o=>{for(const [k,v] of Object.entries(o))await val(k,v);await submit();};
  const close=async()=>page.locator('#modalRoot button[aria-label=Close]').click();
  const state=()=>page.evaluate(()=>structuredClone(W()));
  const stocks=async()=>{const w=await state();return [w.products[0].stock,w.moves.length];};
  const failText=async re=>assert.match(await page.locator('#formError').innerText(),re);
  const kpi=async (label,value)=>assert.equal(await page.locator('.kpi').filter({has:page.locator('.kpiTop',{hasText:label})}).locator('.value').innerText(),value);
  const pass=t=>console.log('PASS: '+t);
  await page.goto(origin);
  await page.getByRole('button',{name:'Explore demo',exact:true}).click();
  await act('newWorkspace');
  await form({name:'Phase 3A bakery',industry:'Bakery & Cakes'});
  const usd=(await state()).id;
  assert.equal((await state()).products.length,0);
  await go('products');await act('product');
  await form({name:'Test loaf',sku:'TEST-LOAF',category:'Bread',cost:4,price:10,tax:10,stock:10,min:4});
  await act('product');await form({name:'Test recipe',sku:'TEST-RECIPE',type:'Digital',price:5,stock:8});
  let w=await state(),p=w.products[0].id,d=w.products[1].id;
  assert.equal(w.products[1].stock,0);assert.deepEqual(await stocks(),[10,1]);
  await act('product');await form({name:'Duplicate',sku:'test-loaf',price:3});await failText(/SKU must be unique/);assert.equal((await state()).products.length,2);await close();
  pass('blank workspace, physical/digital product and case-insensitive SKU validation');
  await go('inventory');await act('stock');await form({qty:2,reason:'   '});await failText(/Reason required/);
  const rejected=await stocks();
  const edge=await page.evaluate(()=>cartCalc(Array.from({length:5},(_,i)=>({qty:1,price:1,cost:0,tax:i===4?100:0})),2));
  if(process.env.PHASE3A_REPRO_ONLY==='1'){
   console.log('Baseline rejected stock adjustment: '+JSON.stringify(rejected)+' expected [10,1]');
   console.log('Baseline discounted tiny items: '+JSON.stringify(edge)+' expected tax >= 0');
   assert.notDeepEqual(rejected,[10,1]);assert.ok(edge.tax<0);console.log('REPRODUCED BOTH BASELINE DEFECTS');return;
  }
  assert.deepEqual(rejected,[10,1]);assert.equal(edge.tax,1);assert.equal(edge.total,4);
  await close();await act('stock');await form({direction:'-1',qty:11,reason:'Invalid removal'});await failText(/negative stock/);assert.deepEqual(await stocks(),[10,1]);await close();
  await act('stock');await form({qty:2,reason:'Stock count'});assert.deepEqual(await stocks(),[12,2]);
  pass('atomic rejected stock adjustments, overdraw protection and non-negative discount allocation');
  await go('suppliers');await act('supplier');await form({name:'Fictional flour supplier',email:'supplier@example.test'});
  await act('purchase');await form({qty:3});assert.deepEqual(await stocks(),[12,2]);
  await act('receive');await submit();assert.deepEqual(await stocks(),[15,3]);assert.equal(await page.locator('#content [data-action=receive]').count(),0);assert.equal((await state()).purchases[0].received,true);
  pass('supplier, purchase order and one-time receipt');
  await go('customers');await act('customer');await form({name:'Fictional buyer',email:'buyer@example.test'});
  const cust=(await state()).customers[0].id;
  await act('customer');await form({name:'Duplicate buyer',email:'BUYER@example.test'});await failText(/already exists/);await close();
  await go('pos');
  for(let i=0;i<16;i++)await act('addCart','.productgrid',p);
  assert.match(await page.locator('#toast').innerText(),/Not enough stock/);assert.equal(await page.evaluate(()=>cart[0].qty),15);
  await act('clearCart');
  await act('addCart','.productgrid',p);await act('addCart','.productgrid',p);await act('addCart','.productgrid',d);
  await page.locator('#cartCustomer').selectOption(cust);await page.locator('#cartDiscount').fill('5');await page.locator('#cartPaidMode').selectOption('partial');await page.locator('#cartPaid').fill('22');
  await act('completeSale');assert.match(await page.locator('#toast').innerText(),/Payment cannot exceed/);assert.equal((await state()).sales.length,0);assert.deepEqual(await stocks(),[15,3]);
  await page.locator('#cartPaid').fill('6');await act('completeSale');
  w=await state();let sale=w.sales[0];assert.deepEqual([sale.subtotal,sale.discount,sale.tax,sale.total,sale.cogs,sale.paid],[2500,500,160,2160,800,600]);assert.deepEqual(await stocks(),[13,4]);assert.equal(w.products[1].stock,0);
  assert.match(await page.locator('#modalRoot').innerText(),/\$15\.60/);
  pass('manual POS, oversell and overpayment prevention, tax, discount, COGS and partial invoice');
  await act('recordPayment','#modalRoot');await form({amount:16});await failText(/outstanding balance/);assert.equal((await state()).sales[0].paid,600);
  await form({amount:15.6});assert.equal((await state()).sales[0].paid,2160);assert.equal((await state()).sales[0].payments.length,2);
  await act('fulfillment','#modalRoot');await form({status:'Delivered'});assert.equal((await state()).sales[0].fulfillment,'Delivered');assert.deepEqual(await stocks(),[13,4]);await close();
  await go('customers');assert.match(await page.locator('#content').innerText(),/\$21\.60/);
  pass('settlement records and fulfillment do not deduct inventory again');
  await go('products');await act('editProduct','#content',p);await form({cost:5});assert.equal((await state()).sales[0].cogs,800);
  await go('finance');await act('expense');await form({name:'Synthetic packaging expense',amount:3.25});
  await kpi('Net revenue','$20.00');await kpi('Cost of goods','$8.00');await kpi('Expenses','$3.25');await kpi('Net operating profit','$8.75');
  await go('reports');await kpi('Net sales','$20.00');await kpi('Gross profit','$12.00');await kpi('Tax on sales','$1.60');
  const download=async a=>{const pending=page.waitForEvent('download');await act(a);return fs.readFileSync(await (await pending).path(),'utf8');};
  assert.match(await download('exportSales'),/"25","5","1\.6","21\.6","21\.6","8","Delivered"/);
  pass('finance, historical cost, analytics and correct sales CSV');
  await go('leads');await act('lead');await form({name:'Fictional prospect',email:'prospect@example.test',value:45});
  let lead=(await state()).leads[0];await page.locator('[data-lead="'+lead.id+'"]').selectOption('Won');await act('convertLead','#content',lead.id);assert.equal((await state()).customers.length,2);assert.equal((await state()).customers[1].consent,false);
  await act('lead');await form({name:'Existing buyer lead',email:'BUYER@example.test',stage:'Won'});lead=(await state()).leads[1];await act('convertLead','#content',lead.id);assert.equal((await state()).customers.length,2);
  await go('industry');await act('task');await form({name:'Test batch task'});await act('doneTask');assert.equal((await state()).tasks[0].done,true);
  await go('team');await act('employee');await form({name:'Fictional teammate',email:'teammate@example.test'});assert.equal((await state()).team.length,1);
  await go('marketing');await act('campaign');await form({name:'Sample campaign',message:'Fictional draft only'});await act('workflow');await form({name:'Sample workflow'});w=await state();assert.equal(w.campaigns.length,1);assert.equal(w.workflows.length,1);
  await go('assistant');await page.getByRole('button',{name:'Show profit summary'}).click();assert.match(await page.locator('#chatbox').innerText(),/Net operating profit: \$8\.75/);
  pass('lead stage and deduplication, consent, operational tasks, draft team/marketing and local insights');
  await go('settings');const backup=JSON.parse(await download('backup'));assert.equal(backup.sales[0].id,sale.id);assert.deepEqual(backup.gateways,{});
  await act('editSettings');await form({currency:'JPY'});await failText(/Currency is locked/);await close();
  await page.reload();await page.getByRole('button',{name:'Explore demo',exact:true}).click();assert.equal((await state()).id,usd);assert.equal((await state()).sales[0].paid,2160);
  await page.locator('#workspace').selectOption('new');await form({name:'Phase 3A Japan shop',country:'Japan',currency:'JPY'});
  w=await state();assert.equal(w.sales.length,0);assert.equal(w.customers.length,0);assert.equal(w.products.length,0);
  await go('products');await act('product');await val('name','Test yen item');await val('sku','JPY-TEST');await val('price','101.5');assert.equal(await page.locator('#modalForm [name=price]').evaluate(e=>e.validity.stepMismatch),true);
  await form({price:101,cost:10,tax:8,stock:2});const jp=(await state()).products[0].id;
  await go('pos');await act('addCart','.productgrid',jp);await page.locator('#cartDiscount').fill('1');await act('completeSale');sale=(await state()).sales[0];assert.deepEqual([sale.currency,sale.subtotal,sale.discount,sale.tax,sale.total],['JPY',10100,100,800,10800]);await close();
  await page.locator('#workspace').selectOption(usd);assert.equal((await state()).sales[0].total,2160);
  pass('JSON backup, reload persistence, currency lock, workspace isolation and whole-yen sale');
  const pages=await page.locator('#nav [data-page]').evaluateAll(es=>es.map(e=>e.dataset.page));
  for(const n of pages){await go(n);assert.ok((await page.locator('#content').innerText()).length>20,n);}
  await go('payments');assert.match(await page.locator('#content').innerText(),/Payment integrations are not connected/);
  await page.setViewportSize({width:390,height:844});
  // Open real mobile navigation control on each route.
  for(const n of ['dashboard','products','pos','inventory','finance','settings']){
   await page.locator('button[data-action=menu]').click();await go(n);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'mobile horizontal viewport overflow: '+n);
  }
  assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
  pass(pages.length+' desktop modules, six mobile pages, no browser errors or external requests');
  await context.close();
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
