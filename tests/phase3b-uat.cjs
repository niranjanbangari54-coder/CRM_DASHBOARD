'use strict';
// Automated acceptance rehearsal, synthetic data only. No actual transaction,
// hosted database, provider credentials, network integrations or customer data.
const browsers=require('playwright'),{execFileSync}=require('node:child_process'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../dist'),files=new Set(['index.html','app.js','cloud.js','cloud.css','config.js','supabase-sdk.js']);
const browserName=process.env.UAT_BROWSER||'chromium';
(async()=>{
 assert.ok(['chromium','firefox','webkit'].includes(browserName));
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
  browser=await browsers[browserName].launch({headless:true,...(browserName==='chromium'?{args:['--no-sandbox'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})}:{})});
  const ctx=await browser.newContext({acceptDownloads:true,viewport:{width:1280,height:900},locale:'en-US',serviceWorkers:'block'});
  const page=await ctx.newPage(),errors=[],outbound=[];
  page.setDefaultTimeout(8000);
  await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin)return r.continue();outbound.push(u.origin);return r.abort();});
  page.on('pageerror',e=>errors.push(e.message));
  const go=async n=>page.locator('#nav [data-page="'+n+'"]').click();
  const act=async(a,scope='#content',id)=>page.locator(scope+' [data-action="'+a+'"]'+(id?'[data-id="'+id+'"]':'')).click();
  const val=async(n,v)=>{const e=page.locator('#modalForm [name="'+n+'"]');if(await e.evaluate(x=>x.tagName)==='SELECT')await e.selectOption(String(v));else await e.fill(String(v));};
  // Wait for the app's deferred dialog focus before entering any values.
  // Assert actual browser input values and native validation before clicking.
  const modalReady=async()=>{await page.waitForFunction(()=>document.activeElement?.matches('#modalRoot button[aria-label="Close"]'));};
  const submit=async(expectedError=false)=>{
   const dialog=page.locator('#modalForm');
   const invalid=await dialog.locator('input,select,textarea').evaluateAll(es=>es.filter(e=>!e.validity.valid).map(e=>({name:e.name,value:e.value,message:e.validationMessage})));
   assert.deepEqual(invalid,[],'native form validity');
   await dialog.locator('button[type=submit]').click();
   if(expectedError){await page.locator('#formError').waitFor({state:'visible'});return;}
   try{await dialog.waitFor({state:'detached',timeout:2000});}
   catch{const e=await dialog.evaluate(f=>({error:f.querySelector('#formError')?.textContent,fields:Array.from(f.elements).filter(e=>e.name).map(e=>({name:e.name,value:e.value,valid:e.validity.valid,message:e.validationMessage}))}));assert.fail('Form did not save: '+JSON.stringify(e));}
  };
  const form=async(o,expectedError=false)=>{
   await modalReady();
   for(const [k,v] of Object.entries(o))await val(k,v);
   for(const [k,v] of Object.entries(o))assert.equal(await page.locator('#modalForm [name="'+k+'"]').inputValue(),String(v),'input '+k);
   await submit(expectedError);
  };
  const close=async()=>page.locator('#modalRoot button[aria-label=Close]').click();
  const state=()=>page.evaluate(()=>structuredClone(W()));
  const pass=t=>console.log('PASS ['+browserName+']: '+t);
  const kpi=async(label,expected)=>assert.equal(await page.locator('.kpi').filter({has:page.locator('.kpiTop',{hasText:label})}).locator('.value').innerText(),expected,label);
  const download=async a=>{const pending=page.waitForEvent('download');await act(a);return fs.readFileSync(await (await pending).path(),'utf8');};
  const snapshots=[];
  const workspace=async(name,industry,country,currency)=>{
   await page.locator('#workspace').selectOption('new');await form({name,industry,country,currency});
   const w=await state();assert.equal(w.currency,currency);assert.equal(w.name,name);
   for(const key of ['products','customers','sales','purchases','expenses','tasks','team','campaigns','workflows','leads','moves'])assert.deepEqual(w[key],[],key+' must start empty');
   await go('pos');assert.match(await page.locator('#cartPanel').innerText(),/Your cart is empty/);
   return w.id;
  };
  const product=async o=>{await go('products');await act('product');await form(o);return (await state()).products.at(-1).id;};
  const customer=async o=>{await go('customers');await act('customer');await form(o);return (await state()).customers.at(-1).id;};
  const add=async(pid,qty=1)=>{for(let i=0;i<qty;i++)await act('addCart','.productgrid',pid);};
  const stock=async(pid,n)=>assert.equal((await state()).products.find(p=>p.id===pid).stock,n);
  const saleCheck=async(currency,want)=>{const w=await state();assert.equal(w.sales.length,1);const s=w.sales[0];assert.equal(s.currency,currency);assert.deepEqual([s.subtotal,s.discount,s.tax,s.total,s.cogs,s.paid],want);return s;};
  const invoice=async(sid)=>{await go('invoices');await act('invoiceView','#content',sid);};
  const settle=async(sid,amount,expected,method='Cash')=>{
   const before=(await state()).moves.length;await invoice(sid);
   await act('recordPayment','#modalRoot');await form({amount,method});
   const s=(await state()).sales[0];assert.equal(s.paid,expected);assert.equal((await state()).moves.length,before);await close();
  };
  const fulfill=async(sid,statuses)=>{const before=(await state()).moves.length;await invoice(sid);for(const status of statuses){await act('fulfillment','#modalRoot');await form({status});assert.equal((await state()).sales[0].fulfillment,status);}assert.equal((await state()).moves.length,before);await act('fulfillment','#modalRoot');assert.equal(await page.locator('#modalForm [name=status] option').count(),1);await close();};
  const task=async(category,name)=>{await go('industry');assert.match(await page.locator('#content').innerText(),/Specialized booking, recipe, manufacturing and storefront engines are not implemented/);await act('task');await form({category,name});await act('doneTask');assert.equal((await state()).tasks[0].done,true);};
  const financial=async(expense,net,cost,outflow,profit,tax,gross)=>{
   await go('finance');await act('expense');await form({name:'Fictional operating expense',amount:expense,date:new Date().toISOString().slice(0,10)});
   await kpi('Net revenue',net);await kpi('Cost of goods',cost);await kpi('Expenses',outflow);await kpi('Net operating profit',profit);
   await go('reports');await kpi('Net sales',net);await kpi('Tax on sales',tax);await kpi('Gross profit',gross);
  };
  const saveEvidence=async(workspaceId,csvSuffix)=>{
   const w=await state();await go('reports');const sales=await download('exportSales');
   assert.equal(sales.trim().split(/\r?\n/).length,2);assert.ok(sales.includes(csvSuffix),sales);
   await go('settings');const backup=JSON.parse(await download('backup'));
   assert.equal(backup.id,workspaceId);assert.deepEqual(backup.products,w.products);assert.deepEqual(backup.sales,w.sales);assert.deepEqual(backup.gateways,{});
   await act('editSettings');await form({currency:'JPY'},true);assert.match(await page.locator('#formError').innerText(),/Currency is locked/);await close();
   snapshots.push({id:workspaceId,name:w.name,currency:w.currency,products:w.products,sales:w.sales,customers:w.customers,expenses:w.expenses,tasks:w.tasks});
  };
  await page.goto(origin);await page.getByRole('button',{name:'Explore demo',exact:true}).click();

  // A fictional bakery: supplier -> receipt -> spoilage -> paid counter sale.
  const bakery=await workspace('UAT Bluebird Bakery','Bakery & Cakes','United States','USD');
  const loaf=await product({name:'Test sourdough',sku:'UAT-LOAF',category:'Bread',cost:2,price:6,stock:6,min:3});
  const flour=await product({name:'Test flour',sku:'UAT-FLOUR',type:'Raw material',cost:2,price:3,stock:2,min:2});
  await go('suppliers');await act('supplier');await form({name:'Fictional flour supplier',email:'supplier@bakery.example.test'});
  await act('purchase');await form({pid:flour,qty:8});await stock(flour,2);await act('receive');await modalReady();await submit();await stock(flour,10);
  assert.equal(await page.locator('#content [data-action=receive]').count(),0);
  await go('inventory');await act('stock');await form({pid:loaf,direction:'-1',qty:2,reason:'Fictional spoilage'});await stock(loaf,4);
  const bakerBuyer=await customer({name:'Fictional bakery customer',email:'buyer@bakery.example.test'});
  await go('pos');await add(loaf,2);await page.locator('#cartCustomer').selectOption(bakerBuyer);await page.locator('#cartDiscount').fill('1');await act('completeSale');
  await saleCheck('USD',[1200,100,0,1100,400,1100]);await close();await stock(loaf,2);await stock(flour,10);
  await go('notifications');assert.match(await page.locator('#content').innerText(),/Test sourdough/);
  await task('Batch production','Plan fictional baking batch');
  await financial(3,'$11.00','$4.00','$3.00','$4.00','$0.00','$7.00');
  await saveEvidence(bakery,'"USD","12","1","0","11","11","4","Unfulfilled"');
  pass('bakery USD: supplier receipt, spoilage, low stock, $11 sale, $4 operating profit, batch task and isolated export');
  await go('pos');await add(loaf); // An unfinished cart must not leak into another business.

  // A fictional apparel shop: distinct variants, archived-stock prevention,
  // partial payment, settlement, fulfillment and historical cost.
  const clothing=await workspace('UAT Cedar Apparel','Clothing & Fashion','India','INR');
  const small=await product({name:'Test tee',sku:'UAT-TEE-S',type:'Variable',variant:'Small',cost:200,price:600,tax:10,stock:3,min:1});
  const medium=await product({name:'Test tee',sku:'UAT-TEE-M',type:'Variable',variant:'Medium',cost:200,price:600,tax:10,stock:5,min:1});
  const archived=await product({name:'Old test tee',sku:'UAT-OLD',cost:100,price:300,stock:2});
  await go('products');await page.locator('#listSearch').fill('UAT-TEE-S');assert.equal(await page.locator('#content [data-action=editProduct]').count(),1);assert.equal(await page.locator('#content [data-action=editProduct]').getAttribute('data-id'),small);
  await go('pos');await add(archived);await go('products');await act('editProduct','#content',archived);await form({status:'Archived'});
  await go('pos');assert.equal(await page.locator('.productgrid [data-id="'+archived+'"]').count(),0);
  await act('completeSale');assert.match(await page.locator('#toast').innerText(),/Stock or product status has changed/);assert.equal((await state()).sales.length,0);await stock(archived,2);await act('clearCart');
  const clothesBuyer=await customer({name:'Fictional apparel customer',email:'buyer@apparel.example.test'});
  await go('pos');await add(small,2);await add(medium);await page.locator('#cartCustomer').selectOption(clothesBuyer);await page.locator('#cartDiscount').fill('100');await page.locator('#cartMethod').selectOption('Bank transfer');await page.locator('#cartPaidMode').selectOption('partial');await page.locator('#cartPaid').fill('500');await act('completeSale');
  const cs=await saleCheck('INR',[180000,10000,17000,187000,60000,50000]);await close();await stock(small,1);await stock(medium,4);
  await go('notifications');assert.equal(await page.locator('#content [data-action=invoiceView][data-id="'+cs.id+'"]').count(),1);
  await settle(cs.id,1370,187000,'Bank transfer');await go('notifications');assert.equal(await page.locator('#content [data-action=invoiceView][data-id="'+cs.id+'"]').count(),0);
  await fulfill(cs.id,['Shipped','Delivered']);await stock(small,1);await stock(medium,4);
  await go('products');await act('editProduct','#content',small);await form({cost:220});assert.equal((await state()).sales[0].cogs,60000);
  await task('Size & color variants','Review fictional sizes');
  await financial(150,'₹1,700.00','₹600.00','₹150.00','₹950.00','₹170.00','₹1,100.00');
  await saveEvidence(clothing,'"INR","1800","100","170","1870","1870","600","Delivered"');
  pass('apparel INR: variants, archived sale rejected, ₹1,870 invoice, partial-to-paid, shipment, ₹950 operating profit');

  // A fictional cafe: tracked meal and non-stock service with on-account sale.
  const cafe=await workspace('UAT Willow Cafe','Restaurant & Cafe','United Kingdom','GBP');
  const meal=await product({name:'Test lunch plate',sku:'UAT-MEAL',cost:4,price:12,tax:10,stock:4,min:1});
  const table=await product({name:'Test table service',sku:'UAT-TABLE',type:'Service',price:5,stock:9,min:1});
  await stock(table,0);await go('pos');await add(meal);await add(table);await page.locator('#cartMethod').selectOption('None / on account');await act('completeSale');
  const rs=await saleCheck('GBP',[1700,0,120,1820,400,0]);assert.equal(rs.payments.length,0);await close();await stock(meal,3);await stock(table,0);
  await settle(rs.id,18.2,1820);await fulfill(rs.id,['Preparing','Ready for pickup','Delivered']);await stock(meal,3);
  await task('Kitchen tickets','Prepare fictional lunch ticket');
  await financial(2.5,'£17.00','£4.00','£2.50','£10.50','£1.20','£13.00');
  await saveEvidence(cafe,'"GBP","17","0","1.2","18.2","18.2","4","Delivered"');
  pass('cafe GBP: service plus stocked item, unpaid £18.20 invoice, manual settlement, pickup, £10.50 operating profit');

  // A fictional digital agency: lead -> customer -> service invoice -> drafts.
  const agency=await workspace('UAT Fern Studio','Digital Agency','Germany','EUR');
  await go('leads');await act('lead');await form({name:'Fictional design prospect',email:'lead@agency.example.test',value:500});
  const lead=(await state()).leads[0];await page.locator('[data-lead="'+lead.id+'"]').selectOption('Qualified');await page.locator('[data-lead="'+lead.id+'"]').selectOption('Won');await act('convertLead','#content',lead.id);
  const ac=(await state()).customers[0];assert.equal(ac.consent,false);assert.equal((await state()).customers.length,1);
  const service=await product({name:'Test design package',sku:'UAT-LOAF',type:'Service',cost:100,price:500,tax:20,stock:4});
  await go('pos');await add(service);await page.locator('#cartCustomer').selectOption(ac.id);await page.locator('#cartChannel').selectOption('Manual');await page.locator('#cartDiscount').fill('50');await page.locator('#cartPaidMode').selectOption('partial');await page.locator('#cartPaid').fill('140');await act('completeSale');
  const as=await saleCheck('EUR',[50000,5000,9000,54000,10000,14000]);await close();await stock(service,0);
  await settle(as.id,400,54000);assert.equal((await state()).sales[0].payments.length,2);
  await task('Client projects','Review fictional design milestone');
  await go('team');assert.match(await page.locator('#content').innerText(),/does not invite employees or enforce access permissions/);await act('employee');await form({name:'Fictional accountant',email:'accountant@agency.example.test',role:'Accountant'});
  await go('marketing');assert.match(await page.locator('#content').innerText(),/No messages are sent/);await act('campaign');await form({name:'Fictional launch draft',message:'Not for sending'});await act('workflow');await form({name:'Fictional follow-up draft'});
  let w=await state();assert.equal(w.team.length,1);assert.equal(w.campaigns.length,1);assert.equal(w.workflows.length,1);
  await financial(50,'€450.00','€100.00','€50.00','€300.00','€90.00','€350.00');
  await go('assistant');assert.match(await page.locator('#content').innerText(),/Local insights, not a connected AI model/);await page.getByRole('button',{name:'Show profit summary'}).click();assert.match(await page.locator('#chatbox').innerText(),/Net operating profit: €300\.00/);
  await saveEvidence(agency,'"EUR","500","50","90","540","540","100","Unfulfilled"');
  pass('agency EUR: lead conversion and consent, €540 service invoice, €300 operating profit, safe draft-only team/marketing and local assistant');

  // Reload the same browser and revisit each independently, including shared SKU.
  await page.reload();await page.getByRole('button',{name:'Explore demo',exact:true}).click();
  for(const expected of snapshots){
   await page.locator('#workspace').selectOption(expected.id);w=await state();
   for(const [k,v] of Object.entries(expected))assert.deepEqual(w[k],v,'persistent workspace '+expected.name+' '+k);
  }
  await go('payments');assert.match(await page.locator('#content').innerText(),/Payment integrations are not connected/);
  pass('four persistent isolated workspaces, currency lock, same SKU across businesses, cart isolation and workspace-only backups');
  await page.setViewportSize({width:390,height:844});
  for(const n of ['dashboard','products','pos','inventory','customers','invoices','finance','settings']){
   await page.locator('button[data-action=menu]').click();await go(n);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'mobile overflow '+n);
  }
  assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
  pass('eight mobile-sized routes; no uncaught browser errors or attempted external requests');
  await ctx.close();
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
