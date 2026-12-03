'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {seed,view,execute}=require('../packages/domain/index.cjs');
const {matrix,codewords}=require('../demo/qr.js');
const now='2026-12-02T18:00:00.000Z';
const staff=role=>({tenant:'lima',role,id:role,branches:['centro']});
const guest={...staff('guest'),table:'2'};
const owner=staff('owner'),kitchen=staff('kitchen'),waiter=staff('waiter');
function act(state,actor,action,body,key=randomUUID()){return execute(state,actor,'centro',action,body,key,now);}
const meal=[{product:'bowl',qty:1,options:['mani']},{product:'limon',qty:1}];
function complete(state){
  const id=act(state,guest,'order',{table:'6',lines:meal}).result.id;
  const kds=view(state,kitchen,'centro');
  assert.equal(kds.orders[0].table,'2');
  assert.deepEqual(kds.orders[0].lines[0].allergens,['Maní']);
  assert.equal(kds.orders[0].payments,undefined);
  for(const line of kds.orders[0].lines){
    act(state,kitchen,'stage',{id,line:line.id,stage:'cooking'});
    act(state,kitchen,'stage',{id,line:line.id,stage:'ready'});
  }
  return id;
}
test('pedido QR, recetas, visibilidad de KDS y cobro dividido',()=>{
  const state=seed();
  assert.equal(view(state,guest,'centro').tables,undefined);
  assert.equal(view(state,guest,'centro').menu[0].recipe,undefined);
  const id=complete(state);
  assert.equal(view(state,owner,'centro').stock.mani.count,480);
  assert.equal(view(state,owner,'centro').stock.limon.count,28);
  assert.equal(act(state,owner,'discount',{id,percent:10}).result.total,1620);
  assert.equal(act(state,waiter,'payment',{id,amount:810,tip:90,method:'card'}).result.closed,false);
  assert.throws(()=>act(state,owner,'discount',{id,percent:5}),{code:409});
  assert.equal(act(state,waiter,'payment',{id,amount:810,tip:0,method:'cash'}).result.closed,true);
  act(state,owner,'adjust',{ingredient:'mani',qty:100,kind:'waste'});
  const close=act(state,owner,'close',{count:810}).result;
  assert.equal(close.total,1620);
  assert.equal(close.tips,90);
  assert.equal(close.variance,0);
  assert.equal(view(state,owner,'centro').reports.waste[0].units,100);
  assert.equal(view(state,owner,'centro').reports.hourly[0][1],1620);
  assert.equal(view(state,owner,'centro').reports.dishes.reduce((sum,d)=>sum+d.revenue,0),1620);
});
test('mantiene aislamiento y aplica permisos de lado del servidor',()=>{
  const state=seed();
  assert.throws(()=>view(state,{...owner,tenant:'crisol'},'centro'),{code:403});
  assert.throws(()=>view(state,owner,'norte'),{code:403});
  assert.throws(()=>act(state,guest,'close',{count:0}),{code:403});
  assert.throws(()=>act(state,waiter,'adjust',{ingredient:'mani',qty:1,kind:'waste'}),{code:403});
  assert.throws(()=>act(state,owner,'toString',{}),{code:403});
  assert.equal(view(state,waiter,'centro').stock,undefined);
});
test('idempotencia e inventario consistente con pedidos rechazados',()=>{
  const state=seed(),key=randomUUID();
  const payload={lines:meal};
  const order=act(state,guest,'order',payload,key).result;
  assert.deepEqual(act(state,guest,'order',payload,key),{result:order,changed:false});
  assert.equal(view(state,owner,'centro').orders.length,1);
  assert.equal(view(state,owner,'centro').stock.mani.count,480);
  assert.throws(()=>act(state,guest,'order',{lines:[{product:'bao',qty:30}]},key),{code:409});
  const before=structuredClone(view(state,owner,'centro').stock);
  assert.throws(()=>act(state,guest,'order',{lines:[{product:'bao',qty:30}]}),{code:409});
  assert.deepEqual(view(state,owner,'centro').stock,before);
  assert.throws(()=>act(state,waiter,'payment',{id:order.id,amount:1,method:'card'}),{code:409});
});
test('cierre por cuentas, sin perder pagos con el mismo timestamp',()=>{
  const state=seed();
  const first=complete(state);
  act(state,waiter,'payment',{id:first,amount:1800,method:'cash'});
  assert.equal(act(state,owner,'close',{count:1800}).result.total,1800);
  const second=complete(state);
  act(state,waiter,'payment',{id:second,amount:1800,method:'cash'});
  assert.equal(act(state,owner,'close',{count:1800}).result.total,1800);
  assert.throws(()=>act(state,owner,'close',{count:0}),{code:409});
});
test('QR de mesa tiene estructura completa y respeta el límite del perfil',()=>{
  const url='https://example.test/menu?branch=centro&table=2';
  const cells=matrix(url);
  assert.equal(cells.length,57);
  assert.equal(cells[0][0],true);
  assert.equal(cells[1][1],false);
  assert.equal(cells[3][3],true);
  assert.equal(cells[49][8],true);
  assert.ok(cells.every(row=>row.length===57&&row.every(x=>typeof x==='boolean')));
  assert.equal(codewords(url).length,346);
  assert.ok(matrix('a'.repeat(271)));
  assert.equal(matrix('a'.repeat(272)),null);
});
test('edita la carta y sus recetas, configura stock por sucursal y conserva comandas previas',()=>{
  const state=seed(), admin={...owner,branches:['centro','norte']}, manager=staff('manager');
  const ingredient={id:'pimiento',name:'Pimiento',unit:'g',cost:2,low:15};
  assert.throws(()=>act(state,manager,'ingredient',ingredient),{code:403});
  assert.throws(()=>act(state,owner,'ingredient',ingredient),{code:403});
  act(state,admin,'ingredient',ingredient);
  assert.throws(()=>act(state,admin,'ingredient',ingredient),{code:409});
  assert.equal(view(state,admin,'norte').stock.pimiento.count,0);
  act(state,manager,'adjust',{ingredient:'pimiento',kind:'receive',qty:100});
  act(state,manager,'stock-config',{ingredient:'pimiento',cost:3,low:40});
  assert.equal(view(state,admin,'norte').stock.pimiento.cost,2);
  const item={id:'roll',name:'Roll vegetal',station:'Cocina',price:560,active:true,allergens:['Gluten'],
    recipe:{pimiento:12},options:[{id:'crocante',name:'Extra crujiente',price:110,allergens:['Maní'],recipe:{pimiento:3}}]};
  assert.throws(()=>act(state,admin,'menu',{...item,recipe:{extrano:2}}),{code:400});
  assert.throws(()=>act(state,manager,'menu',item),{code:403});
  act(state,admin,'menu',item);
  const publicItem=view(state,guest,'centro').menu.find(x=>x.id==='roll');
  assert.equal(publicItem.options[0].recipe,undefined);
  assert.equal(view(state,admin,'norte').menu.find(x=>x.id==='roll').price,560);
  const order=act(state,guest,'order',{lines:[{product:'roll',qty:2,options:['crocante']}]}).result;
  const line=view(state,admin,'centro').orders.find(x=>x.id===order.id).lines[0];
  assert.equal(line.price,670);
  assert.equal(line.cost,45);
  assert.deepEqual(line.allergens,['Gluten','Maní']);
  assert.equal(view(state,admin,'centro').stock.pimiento.count,70);
  act(state,admin,'menu',{...item,price:800,active:false});
  assert.equal(view(state,guest,'centro').menu.some(x=>x.id==='roll'),false);
  assert.throws(()=>act(state,guest,'order',{lines:[{product:'roll',qty:1}]}),{code:400});
  assert.equal(view(state,admin,'centro').orders.find(x=>x.id===order.id).lines[0].price,670);
});
