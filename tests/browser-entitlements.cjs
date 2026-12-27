'use strict';
// Optional browser regression with Playwright and Chromium installed; API routes
// intercepted entirely locally. No PayPal or hosted Supabase connections.
const {chromium}=require('playwright');
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../dist');
const db='http://127.0.0.1:54321';
(async()=>{
  const server=http.createServer((req,res)=>{
    const f=path.join(root,req.url==='/'?'index.html':req.url.split('?')[0].slice(1));
    try{res.setHeader('content-type',({'.html':'text/html','.js':'application/javascript','.css':'text/css'})[path.extname(f)]||'text/plain');res.end(fs.readFileSync(f));}
    catch{res.statusCode=404;res.end('not found');}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:1280,height:900}});
    const page=await context.newPage(),errors=[],unexpected=[];
    page.on('pageerror',e=>errors.push(e.message));
    const user={id:'00000000-0000-4000-8000-000000000001',email:'test@example.test',user_metadata:{display_name:'Test User'},aud:'authenticated',role:'authenticated',app_metadata:{provider:'email'},created_at:new Date().toISOString()};
    const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
    const jwt=b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:user.id,exp:Math.floor(Date.now()/1000)+3600,aud:'authenticated',role:'authenticated',email:user.email})+'.c2ln';
    const token={access_token:jwt,refresh_token:'test-refresh-token',expires_in:3600,token_type:'bearer',user};
    const rows=[];let current='not_started',until=null,trial=null,writes=0,unavailable=false;
    const canWrite=()=>['trialing','paid','cancelled_paid'].includes(current)&&Date.parse(until)>Date.now();
    const trialStatus=id=>({mode:'pilot',plans:[['starter','Starter',2900],['professional','Professional',7900],['business','Business',14900]].map(([code,label,monthly_price_cents])=>({code,label,monthly_price_cents,currency:'USD'})),status:trial?'trialing':'not_started',started_at:trial?.start||null,expires_at:trial?.end||null,server_now:new Date().toISOString()});
    await context.route('**/*',async route=>{
      const r=route.request(),u=new URL(r.url());
      if(u.origin===origin)return route.continue();
      if(u.origin!==db){unexpected.push(u.origin);return route.abort();}
      let p=u.pathname,b;try{b=r.postDataJSON()}catch{b={}}
      const ok=(v,status=200)=>route.fulfill({status,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','content-type':'application/json'},body:JSON.stringify(v)});
      if(r.method()==='OPTIONS')return ok({});
      if(p==='/auth/v1/token')return ok(token);
      if(p==='/auth/v1/user')return ok(user);
      if(p==='/auth/v1/logout')return ok({});
      if(p==='/rest/v1/profiles')return ok([]);
      if(p==='/rest/v1/workspaces')return ok(rows);
      if(p==='/rest/v1/rpc/bf_create_workspace'){
        rows.push({id:b.p_workspace,name:b.p_name,industry:b.p_industry,country:b.p_country,currency:b.p_currency,workspace_data:{payload:b.p_payload,revision:1}});return ok(1);
      }
      if(p==='/rest/v1/rpc/bf_workspace_entitlement')return unavailable?ok({message:'Unavailable'},503):ok({mode:'sandbox_entitlements',state:current,plan:'starter',can_write:canWrite(),access_until:until,server_now:new Date().toISOString()});
      if(p==='/rest/v1/rpc/bf_subscription_status')return ok(trialStatus(b.p_workspace));
      if(p==='/rest/v1/rpc/bf_start_subscription_trial'){
        trial={start:new Date().toISOString(),end:new Date(Date.now()+14*86400000).toISOString()};
        current='trialing';until=trial.end;return ok(trialStatus(b.p_workspace));
      }
      if(p==='/rest/v1/rpc/bf_save_workspace'){
        writes++;if(!canWrite())return ok({code:'42501',message:'Workspace is read-only'},403);
        const row=rows.find(x=>x.id===b.p_workspace);
        row.workspace_data.payload=b.p_payload;return ok(++row.workspace_data.revision);
      }
      return ok({message:'Unhandled mock '+p},404);
    });
    await page.goto(origin);await page.getByRole('heading',{name:'Sign in to your workspace'}).waitFor();
    await page.locator('[name=email]').fill(user.email);await page.locator('[name=password]').fill('fakepassword');
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('heading',{name:'Create your first business'}).waitFor();
    await page.locator('[name=name]').fill('Fictional Bakery');
    await page.locator('[name=industry]').selectOption('Bakery & Cakes');
    await page.locator('[name=country]').fill('US');await page.locator('[name=currency]').selectOption('USD');
    await page.getByRole('button',{name:'Create workspace'}).click();
    await page.getByText('Start a trial to edit',{exact:false}).waitFor();
    const add=()=>page.getByRole('button',{name:'Add product',exact:true});
    assert.equal(await add().isDisabled(),true);
    await page.locator('#nav [data-page=billing]').click();
    await page.getByRole('button',{name:'Start 14-day pilot trial'}).waitFor();
    page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Start 14-day pilot trial'}).click();
    await page.getByText('Editing enabled',{exact:false}).waitFor();
    await page.locator('#nav [data-page=dashboard]').click();
    await add().click();await page.locator('#modalForm [name=name]').fill('Example Cake');await page.locator('#modalForm [name=sku]').fill('TEST');
    await page.locator('#modalForm [name=price]').fill('5');await page.locator('#modalForm [name=stock]').fill('1');
    await page.locator('#modalForm button[type=submit]').click();
    await page.getByText('saved to cloud',{exact:false}).waitFor();
    assert.equal(rows[0].workspace_data.payload.products[0].name,'Example Cake');
    const refresh=()=>page.getByRole('button',{name:'Refresh access',exact:true}).click();
    current='paid';until=new Date(Date.now()+30*86400000).toISOString();await refresh();
    await page.getByText('Paid access ·',{exact:false}).waitFor();assert.equal(await add().isEnabled(),true);
    current='cancelled_paid';await refresh();await page.getByText('Cancelled — paid access continues',{exact:false}).waitFor();
    assert.equal(await add().isEnabled(),true);
    await add().click();
    current='cancelled_expired';until=new Date(Date.now()-1000).toISOString();
    // Refresh from a focus event while a write form is open.
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.getByText('Cancelled — paid period ended',{exact:false}).waitFor();
    assert.equal(await page.locator('#modalForm button[type=submit]').isDisabled(),true);
    await page.locator('#modalRoot [data-action=closeModal]').first().click();
    assert.equal(await add().isDisabled(),true);
    assert.equal(writes,1);
    // Read-only owners must still be able to open/close navigation and search on mobile.
    await page.setViewportSize({width:320,height:700});
    const menu=page.getByRole('button',{name:'Toggle menu',exact:true});
    await menu.click();await page.getByRole('button',{name:'Close navigation menu'}).click();
    assert.equal(await menu.getAttribute('aria-expanded'),'false');
    await menu.click();await page.locator('#drawerBackdrop').click({position:{x:300,y:300}});
    assert.equal(await menu.getAttribute('aria-expanded'),'false');
    await page.getByRole('button',{name:'Toggle global search'}).click();
    await page.getByRole('textbox',{name:'Global search',exact:true}).fill('Products');
    await page.locator('#searchResults').getByRole('button',{name:'Products',exact:true}).click();
    await page.getByText('Example Cake',{exact:true}).waitFor();
    assert.equal(await page.locator('#content [data-action=editProduct]').isDisabled(),true);
    assert.equal(writes,1);
    await page.setViewportSize({width:1280,height:900});
    await page.locator('#nav [data-page=products]').click();await page.getByText('Example Cake',{exact:true}).waitFor();
    console.log('PASS: cancelled-and-expired owner can close mobile navigation and search saved products without write access.');
    const dl=page.waitForEvent('download');
    await page.locator('#nav [data-page=settings]').click();
    await page.locator('[data-action=backup]').click();
    assert.equal((await dl).suggestedFilename(),'businessflow-workspace.json');
    unavailable=true;await refresh();await page.getByText('Access check unavailable',{exact:false}).waitFor();
    await page.locator('#nav [data-page=dashboard]').click();assert.equal(await add().isDisabled(),true);
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
    console.log('PASS: browser sign-in, blank onboarding, trial unlock, save, paid/cancelled access, open edit form locked on expiry, read/export retained, failed access check fail-closed.');
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
