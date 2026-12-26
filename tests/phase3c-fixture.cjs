'use strict';
// All records are deterministic fictional data, not imported customer records.
const assert=require('node:assert/strict');
const tiers=[{name:'small',products:100,customers:100,sales:300,expenses:100},{name:'medium',products:500,customers:500,sales:1500,expenses:500},{name:'large',products:1000,customers:1000,sales:3000,expenses:1000}];
const empty=()=>({...Object.fromEntries(['products','customers','sales','expenses','moves','leads','suppliers','purchases','team','campaigns','workflows','tasks','audit'].map(k=>[k,[]])),gateways:{}});
const day=()=>new Date().toISOString().slice(0,10);
function fixture(tier,prefix='fixture'){
 const p=empty(),date=day();
 const make=(kind,i)=>prefix+'-'+kind+'-'+i;
 for(let i=0;i<tier.products;i++){
  const id=make('p',i),sku='SCALE-'+String(i).padStart(5,'0');
  p.products.push({id,sku,name:'Fictional product '+i,category:'Test catalogue',type:'Physical',variant:'',unit:'pcs',price:1000,cost:400,tax:5,stock:100,min:5,status:'Active',icon:'📦',desc:''});
  p.moves.push({id:make('opening',i),date,pid:id,delta:100,reason:'Fictional opening stock'});
 }
 for(let i=0;i<tier.customers;i++)p.customers.push({id:make('c',i),name:'Fictional customer '+i,email:prefix+'-'+i+'@example.test',phone:'',type:'Retail',consent:false,notes:''});
 for(let i=0;i<tier.sales;i++){
  const product=p.products[i%p.products.length],customer=p.customers[i%p.customers.length],no='BF-'+(1001+i),paid=i%2===0?1050:0;
  p.sales.push({id:make('s',i),no,date,customer:customer.id,customerName:customer.name,items:[{pid:product.id,name:product.name,sku:product.sku,qty:1,price:1000,cost:400,tax:5}],subtotal:1000,discount:0,tax:50,total:1050,cogs:400,paid,method:paid?'Cash':'None / on account',channel:'POS',fulfillment:'Delivered',currency:'USD',payments:paid?[{date,amount:paid,method:'Cash'}]:[]});
  product.stock--;p.moves.push({id:make('sale-move',i),date,pid:product.id,delta:-1,reason:no});
 }
 for(let i=0;i<tier.expenses;i++)p.expenses.push({id:make('e',i),name:'Fictional expense '+i,category:'Supplies',date,amount:250});
 assert.ok(p.products.every(x=>x.stock>=0));
 assert.ok(Buffer.byteLength(JSON.stringify(p),'utf8')<4000000,'fixture must be comfortably below pilot limit');
 return p;
}
function metrics(p){
 const sorted=p.slice().sort((a,b)=>a-b),q=f=>Math.round(sorted[Math.max(0,Math.ceil(sorted.length*f)-1)]);
 assert.ok(sorted.length);
 return {samples:sorted.length,p50_ms:q(.5),p95_ms:q(.95),max_ms:q(1)};
}
const money=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
function verify(p,tier,base=0){
 assert.equal(p.products.length,tier.products);assert.equal(p.customers.length,tier.customers);
 assert.equal(p.sales.length,tier.sales+base);assert.equal(p.expenses.length,tier.expenses);
 assert.equal(p.moves.length,tier.products+tier.sales+base);
 assert.equal(p.sales.reduce((n,s)=>n+s.total,0),(tier.sales+base)*1050);
 assert.equal(p.sales.reduce((n,s)=>n+s.cogs,0),(tier.sales+base)*400);
 assert.equal(p.expenses.reduce((n,s)=>n+s.amount,0),tier.expenses*250);
 const sums=new Map();for(const m of p.moves)sums.set(m.pid,(sums.get(m.pid)||0)+m.delta);
 for(const product of p.products)assert.equal(product.stock,sums.get(product.id));
 assert.equal(new Set(p.sales.map(s=>s.id)).size,p.sales.length);
}
module.exports={tiers,empty,fixture,metrics,money,verify,day};
