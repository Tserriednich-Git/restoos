/* Generado por scripts/build-demo.cjs. */
(()=>{
'use strict';
const randomUUID = () => crypto.randomUUID();
const roles = ['owner', 'manager', 'waiter', 'kitchen'];
const actions = {
  order: ['owner', 'manager', 'waiter', 'guest'],
  stage: ['owner', 'manager', 'kitchen'],
  payment: ['owner', 'manager', 'waiter'],
  discount: ['owner', 'manager'],
  adjust: ['owner', 'manager'],
  'stock-config': ['owner', 'manager'],
  ingredient: ['owner'],
  menu: ['owner'],
  close: ['owner', 'manager']
};

class DomainError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
function requireThat(ok, code, message) {
  if (!ok) throw new DomainError(code, message);
}
function quantity(n, max = 100000000) {
  return Number.isSafeInteger(n) && n >= 0 && n <= max;
}
function roundRatio(n, d) { return Math.floor((n + d / 2) / d); }

function seed(tenant = 'lima') {
  const tenantNames = { lima: 'Casa Limón', crisol: 'Crisol Café' };
  const menu = [
    { id: 'bao', name: 'Bao de setas', station: 'Cocina', price: 850, allergens: ['Gluten', 'Soja'],
      recipe: { bao: 2, setas: 80 }, options: [{ id: 'extra', name: 'Setas extra', price: 150, recipe: { setas: 35 }, allergens: [] }] },
    { id: 'bowl', name: 'Bowl de pollo', station: 'Cocina', price: 1290, allergens: [],
      recipe: { pollo: 150, arroz: 120 }, options: [{ id: 'mani', name: 'Salsa de maní', price: 90, recipe: { mani: 20 }, allergens: ['Maní'] }] },
    { id: 'limon', name: 'Limonada de hierbabuena', station: 'Bar', price: 420, allergens: [],
      recipe: { limon: 2 }, options: [] }
  ];
  const stock = [
    ['bao', 'Pan bao', 'uds', 40, 10, 65], ['setas', 'Setas', 'g', 1400, 320, 1],
    ['pollo', 'Pollo', 'g', 1600, 300, 2], ['arroz', 'Arroz', 'g', 2000, 300, 1],
    ['mani', 'Maní', 'g', 500, 100, 1], ['limon', 'Limón', 'uds', 30, 8, 28]
  ];
  const branches = ['centro','norte'].map((id, i) => ({
    id, name: i ? 'Sucursal Norte' : 'Sucursal Centro',
    tables: Array.from({ length: 6 }, (_, j) => ({ id: String(j + 1), name: 'Mesa ' + (j + 1), code: randomUUID() })),
    stock: Object.fromEntries(stock.map(([sid,name,unit,count,low,cost]) => [sid, { name, unit, count, low, cost }])),
    orders: [], ledger: [], closures: [], requests: []
  }));
  return { id: tenant, name: tenantNames[tenant] || tenant, menu, branches };
}
function branchFor(state, actor, branchId) {
  requireThat(actor?.tenant === state.id && actor.branches?.includes(branchId), 403, 'Sucursal fuera de tu acceso.');
  const branch = state.branches.find(b => b.id === branchId);
  requireThat(branch, 404, 'Sucursal no encontrada.');
  return branch;
}
function lowStock(branch) {
  return Object.entries(branch.stock).filter(([, item])=>item.count<=item.low)
    .map(([id,item])=>({id,...item}));
}
function orderAmounts(order) {
  const subtotal = order.lines.reduce((sum,line)=>sum+line.price*line.qty,0);
  const discount = roundRatio(subtotal*order.discount,100);
  const total = subtotal-discount;
  const paid = order.payments.reduce((sum,p)=>sum+p.amount,0);
  return {subtotal, discount, total, paid, due:total-paid};
}
function reports(branch) {
  const sales = {}, hourly = {}, waste = {};
  for (const order of branch.orders) {
    if (!order.closedAt) continue;
    const hour=order.closedAt.slice(0,13)+':00Z';
    const amounts=orderAmounts(order);
    hourly[hour]=(hourly[hour]||0)+amounts.total;
    let cumulative=0, allocated=0;
    for(const line of order.lines) {
      cumulative+=line.price*line.qty;
      const nextAllocation=roundRatio(cumulative*order.discount,100);
      const entry=sales[line.product]||={name:line.name,revenue:0,cost:0,units:0};
      entry.revenue+=line.price*line.qty-(nextAllocation-allocated);
      entry.cost+=line.cost*line.qty;
      entry.units+=line.qty;
      allocated=nextAllocation;
    }
  }
  for(const entry of branch.ledger.filter(x=>x.kind==='waste')) {
    const row=waste[entry.ingredient]||={name:branch.stock[entry.ingredient].name, units:0,cost:0};
    row.units+=-entry.delta;
    row.cost+=-entry.delta*entry.cost;
  }
  return { hourly:Object.entries(hourly).sort(), dishes:Object.values(sales).map(x=>({...x,margin:x.revenue-x.cost})).sort((a,b)=>b.margin-a.margin), waste:Object.values(waste) };
}
function view(state, actor, branchId) {
  const branch=branchFor(state,actor,branchId);
  const menu=state.menu.filter(product=>product.active!==false)
    .map(({recipe,...product})=>({...product,options:product.options.map(({recipe,...option})=>option)}));
  const common={tenant:state.name,branch:branch.name,menu,
    branches:state.branches.filter(b=>actor.branches.includes(b.id)).map(({id,name})=>({id,name}))};
  if(actor.role==='guest')return {...common, table:actor.table};
  if(actor.role==='kitchen')return {...common, orders:branch.orders.filter(o=>!o.closedAt).map(o=>({id:o.id,table:o.table,lines:o.lines.map(({id,name,qty,station,stage,modifiers,allergens})=>({id,name,qty,station,stage,modifiers,allergens}))}))};
  const manager=['owner','manager'].includes(actor.role);
  return {...common,tables:branch.tables.map(({id,name,code})=>({id,name,code})), orders:branch.orders.map(o=>({...o,...orderAmounts(o)})),
    ...(manager?{stock:branch.stock, low:lowStock(branch), closures:branch.closures, reports:reports(branch)}:{}),
    ...(actor.role==='owner'?{menuEditor:state.menu}:{})};
}
function prepareLine(menu, raw, stock) {
  const item=menu.find(p=>p.id===raw?.product&&p.active!==false);
  requireThat(item&&quantity(raw.qty,30)&&raw.qty>0,400,'Plato o cantidad inválidos.');
  const options=raw.options||[];
  requireThat(Array.isArray(options)&&new Set(options).size===options.length&&options.every(id=>item.options.some(x=>x.id===id)),400,'Modificadores no válidos.');
  let price=item.price;
  const recipe={...item.recipe}, allergens=[...item.allergens], modifiers=[];
  for(const id of options) {
    const option=item.options.find(o=>o.id===id);
    modifiers.push(option.name);
    price+=option.price;
    allergens.push(...option.allergens);
    for(const [ingredient,n] of Object.entries(option.recipe)) recipe[ingredient]=(recipe[ingredient]||0)+n;
  }
  const cost=Object.entries(recipe).reduce((sum,[k,n])=>sum+stock[k].cost*n,0);
  return {id:randomUUID(),product:item.id,name:item.name,station:item.station,stage:'sent',qty:raw.qty,modifiers,allergens:[...new Set(allergens)],price,recipe,cost};
}
function submitOrder(menu, branch, actor, payload, now) {
  const table=actor.role==='guest'?actor.table:payload.table;
  requireThat(branch.tables.some(t=>t.id===table),400,'Mesa inválida.');
  requireThat(Array.isArray(payload.lines)&&payload.lines.length>0&&payload.lines.length<=30,400,'Agrega de 1 a 30 líneas.');
  const lines=payload.lines.map(raw=>prepareLine(menu,raw,branch.stock));
  const usage={};
  for(const line of lines)for(const [key,n] of Object.entries(line.recipe))usage[key]=(usage[key]||0)+n*line.qty;
  for(const [key,n] of Object.entries(usage))requireThat(branch.stock[key].count>=n,409,'Stock insuficiente: '+branch.stock[key].name);
  const id=randomUUID();
  for(const [ingredient,n] of Object.entries(usage)) {
    const item=branch.stock[ingredient];
    item.count-=n;
    branch.ledger.push({kind:'order',ingredient,delta:-n,cost:item.cost,orderId:id,at:now});
  }
  const order={id,table,lines,createdAt:now,discount:0,payments:[],closedAt:null};
  branch.orders.push(order);
  return {id,table};
}
function setStage(order,payload) {
  const line=order.lines.find(x=>x.id===payload.line);
  requireThat(line,404,'Comanda no encontrada.');
  const next={sent:'cooking',cooking:'ready'}[line.stage];
  requireThat(next&&next===payload.stage,409,'El estado solicitado no es el siguiente.');
  line.stage=next;
  return {id:order.id,stage:next};
}
function payment(order,payload,now) {
  requireThat(order.lines.every(line=>line.stage==='ready'),409,'La cuenta se cobra cuando cocina marca las líneas listas.');
  const {due}=orderAmounts(order);
  const tip=payload.tip??0;
  requireThat(quantity(payload.amount,due)&&quantity(tip,100000)&& ['cash','card','transfer'].includes(payload.method),400,'Importe, medio o propina inválidos.');
  requireThat(payload.amount>0||due===0,400,'El importe debe ser mayor que cero.');
  order.payments.push({amount:payload.amount,tip,method:payload.method,at:now});
  if(payload.amount===due)order.closedAt=now;
  return {id:order.id,closed:!!order.closedAt,...orderAmounts(order)};
}
function closeRegister(branch,payload,now) {
  requireThat(quantity(payload.count),400,'El efectivo contado no es válido.');
  requireThat(branch.orders.every(o=>o.closedAt),409,'Aún hay comandas abiertas.');
  const from=branch.closures.at(-1)?.orderCount||0;
  const payments=branch.orders.slice(from).flatMap(o=>o.payments);
  requireThat(payments.length>0,409,'No hay pagos nuevos para cerrar.');
  const cash=payments.filter(p=>p.method==='cash').reduce((sum,p)=>sum+p.amount+p.tip,0);
  const closure={id:randomUUID(),at:now,orderCount:branch.orders.length,total:payments.reduce((sum,p)=>sum+p.amount,0),
    tips:payments.reduce((sum,p)=>sum+p.tip,0),cash,count:payload.count,variance:payload.count-cash};
  branch.closures.push(closure);
  return closure;
}
function cleanText(value,max,label) {
  requireThat(typeof value==='string'&&Boolean(value.trim())&&value.trim().length<=max,400,label+' no válido.');
  return value.trim();
}
function sku(value) {
  return typeof value==='string'&&/^[a-z][a-z0-9-]{1,29}$/.test(value);
}
function allergensFrom(allergens) {
  requireThat(Array.isArray(allergens)&&allergens.length<=15,400,'Lista de alérgenos no válida.');
  return [...new Set(allergens.map(value=>cleanText(value,40,'Alérgeno')))];
}
function recipeFrom(state,recipe,optional=false) {
  requireThat(recipe&&typeof recipe==='object'&&!Array.isArray(recipe),400,'Receta no válida.');
  const items=Object.entries(recipe);
  requireThat(items.length<31&&(optional||items.length>0),400,'Añade los insumos de la receta.');
  for(const [id,qty] of items) {
    requireThat(sku(id)&&quantity(qty,100000)&&qty>0&&state.branches.every(b=>Object.hasOwn(b.stock,id)),400,'Insumo o cantidad de receta no válido.');
  }
  return Object.fromEntries(items);
}
function updateMenu(state,actor,payload) {
  requireThat(state.branches.every(b=>actor.branches.includes(b.id)),403,'La carta compartida requiere acceso a todas las sucursales.');
  const {id,price,options,active}=payload;
  requireThat(sku(id)&&quantity(price,1000000)&&typeof active==='boolean'&&Array.isArray(options)&&options.length<=15,400,'Datos de plato no válidos.');
  const seen=new Set();
  const modifiers=options.map(option=>{
    requireThat(option&&sku(option.id)&&quantity(option.price,1000000)&&!seen.has(option.id),400,'Modificador no válido o duplicado.');
    seen.add(option.id);
    return {id:option.id,name:cleanText(option.name,80,'Nombre de modificador'),price:option.price,
      allergens:allergensFrom(option.allergens),recipe:recipeFrom(state,option.recipe,true)};
  });
  const item={id,price,active,name:cleanText(payload.name,80,'Nombre'),station:cleanText(payload.station,35,'Estación'),
    allergens:allergensFrom(payload.allergens),recipe:recipeFrom(state,payload.recipe),options:modifiers};
  const old=state.menu.findIndex(p=>p.id===id);
  if(old<0)state.menu.push(item);
  else state.menu.splice(old,1,item);
  return {id,active};
}
function createIngredient(state,actor,payload) {
  requireThat(state.branches.every(b=>actor.branches.includes(b.id)),403,'El catálogo de insumos requiere acceso a todas las sucursales.');
  const {id,low,cost}=payload;
  requireThat(sku(id)&&quantity(low)&&quantity(cost,1000000),400,'Datos de insumo no válidos.');
  requireThat(state.branches.every(b=>!Object.hasOwn(b.stock,id)),409,'El insumo ya existe.');
  const name=cleanText(payload.name,80,'Nombre'),unit=cleanText(payload.unit,20,'Unidad');
  for(const branch of state.branches)branch.stock[id]={name,unit,count:0,low,cost};
  return {id};
}
function execute(state,actor,branchId,action,payload,key,now=new Date().toISOString()) {
  const branch=branchFor(state,actor,branchId);
  requireThat(Object.hasOwn(actions,action)&&actions[action].includes(actor.role),403,'El rol no puede realizar esta acción.');
  requireThat(typeof key==='string'&&/^[a-zA-Z0-9_-]{15,120}$/.test(key),400,'Se requiere una clave de idempotencia.');
  requireThat(payload&&typeof payload==='object'&&!Array.isArray(payload),400,'Datos inválidos.');
  const scope=actor.id+'|'+key;
  const fingerprint=JSON.stringify([action,payload]);
  const previous=branch.requests.find(x=>x.scope===scope);
  if(previous) {
    requireThat(previous.fingerprint===fingerprint,409,'La clave ya identifica otra operación.');
    return {result:previous.result,changed:false};
  }
  let result;
  if(action==='order')result=submitOrder(state.menu,branch,actor,payload,now);
  else if(action==='close')result=closeRegister(branch,payload,now);
  else if(action==='menu')result=updateMenu(state,actor,payload);
  else if(action==='ingredient')result=createIngredient(state,actor,payload);
  else if(action==='stock-config') {
    const {ingredient,cost,low}=payload;
    requireThat(sku(ingredient)&&Object.hasOwn(branch.stock,ingredient)&&quantity(cost,1000000)&&quantity(low),400,'Costo, mínimo o insumo no válido.');
    const item=branch.stock[ingredient];
    item.cost=cost;
    item.low=low;
    result={ingredient,cost,low};
  }
  else if(action==='adjust') {
    requireThat(sku(payload.ingredient)&&Object.hasOwn(branch.stock,payload.ingredient),400,'Insumo no válido.');
    const item=branch.stock[payload.ingredient];
    const delta=payload.kind==='waste'?-payload.qty:payload.qty;
    requireThat(quantity(payload.qty)&&payload.qty>0&&['waste','receive'].includes(payload.kind)&&quantity(item.count+delta),400,'Movimiento de inventario inválido.');
    item.count+=delta;
    branch.ledger.push({kind:payload.kind,ingredient:payload.ingredient,delta,cost:item.cost,at:now});
    result={ingredient:payload.ingredient,count:item.count};
  } else {
    const order=branch.orders.find(o=>o.id===payload.id);
    requireThat(order,404,'Cuenta no encontrada.');
    requireThat(!order.closedAt,409,'La cuenta está cerrada.');
    if(action==='stage') result=setStage(order,payload);
    if(action==='payment')result=payment(order,payload,now);
    if(action==='discount') {
      requireThat(quantity(payload.percent,100)&&!order.payments.length,409,'El descuento requiere una cuenta sin pagos.');
      order.discount=payload.percent;
      result=orderAmounts(order);
    }
  }
  branch.requests.push({scope,fingerprint,result});
  return {result,changed:true};
}
globalThis.RestoDomain = { DomainError, roles, seed, view, execute, orderAmounts };

})();
