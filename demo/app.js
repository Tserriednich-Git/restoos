'use strict';
const $=s=>document.querySelector(s);
const params=new URLSearchParams(location.search);
const remote=params.get('mode')==='server';
let server='';
const model=globalThis.RestoDomain;
const storageKey='restoos-demo-v1';
const outboxKey='restoos-outbox-v1';
const usd=n=>new Intl.NumberFormat('es-PA',{style:'currency',currency:'USD'}).format(n/100);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const names={order:'Pedidos',kitchen:'Pantalla de cocina',pos:'Caja',inventory:'Inventario',reports:'Reportes',tables:'Mesas',catalog:'Editar menú'};
const labels={owner:'Dueño',manager:'Gerente',waiter:'Mesero',kitchen:'Cocina',guest:'Cliente'};
const stages={sent:'Por hacer',cooking:'En preparación',ready:'Listo'};
const pages={owner:Object.keys(names),manager:Object.keys(names).filter(name=>name!=='catalog'),waiter:['order','pos','tables'],kitchen:['kitchen'],guest:['order']};
let actor, token, branch, state, demo, socket, useDemoPassword=false;
let page='order', station='Todas', cart=[], table='1', parts={}, selectedProduct='', message='', error=false, cachedMenu=null, flushRunning=false;
function stored(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
function save(key,value){ try {localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;} }
function currentDemo(){
  demo=stored(storageKey,demo);
  if(!demo){demo={lima:model.seed('lima'),crisol:model.seed('crisol')};save(storageKey,demo);}
  return demo;
}
function cents(value){
  if(!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(String(value)))throw Error('Usa un importe válido con hasta dos decimales.');
  const [a,b='']=String(value).replace(',','.').split('.');
  return Number(a)*100+Number(b.padEnd(2,'0'));
}
function formButton(label,cls=''){return '<button class="btn '+cls+'">'+esc(label)+'</button>';}
function actionButton(label,kind,attrs='',cls=''){return '<button type="button" class="btn '+cls+'" data-action="'+kind+'" '+attrs+'>'+esc(label)+'</button>';}
function field(label,html){return '<label>'+esc(label)+html+'</label>';}
function errorBox(value,failed=false){message=value;error=failed;drawNotice();}
function drawNotice(){$('#notice').innerHTML=message?'<p class="notice '+(error?'':'ok')+'">'+esc(message)+'</p>':'';}
function enqueueKey(){return crypto.randomUUID();}
function cacheKey(){return 'restoos-menu-v1:'+server+':'+actor?.tenant+':'+branch;}
function scopeKey(){return [server,actor?.tenant,branch,actor?.id].join('|');}
async function request(path,method='GET',body,key){
  let response;
  try {response=await fetch(server+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{})}); }
  catch { const failure=Error('Sin conexión con el servidor.');failure.network=true;throw failure; }
  const data=await response.json().catch(()=>({}));
  if(!response.ok){const failure=Error(data.message||'La operación no se pudo completar.');failure.status=response.status;throw failure;}
  return data;
}
async function refresh(){
  if(!actor)return;
  const current=scopeKey();
  if(remote){
    let newest;
    try {
      newest=await request('/branches/'+encodeURIComponent(branch));
      if(current!==scopeKey())return;
      const summary={tenant:newest.tenant,branch:newest.branch,menu:newest.menu,branches:newest.branches,
        tables:newest.tables?.map(({id,name})=>({id,name})),table:newest.table};
      cachedMenu=summary;
      save(cacheKey(),summary);
    }
    catch(e){if(e.network){if(current!==scopeKey())return;newest=cachedMenu||stored(cacheKey(),null);}else throw e;}
    state=newest;
  } else {
    state=model.view(currentDemo()[actor.tenant],actor,branch);
  }
  if(state)render();
}
async function mutate(kind,payload){
  const key=enqueueKey();
  if(remote){
    try {await request('/branches/'+encodeURIComponent(branch)+'/'+kind,'POST',payload,key);}
    catch(e){
      if(kind!=='order'||!e.network)throw e;
      const batch=stored(outboxKey,[]);
      if(!save(outboxKey,[...batch,{scope:scopeKey(),key,payload}]))throw Error('El navegador no pudo guardar la orden pendiente.');
      errorBox('Pedido guardado en este dispositivo. Se enviará al recuperar la conexión.');
      return false;
    }
  } else {
    model.execute(currentDemo()[actor.tenant],actor,branch,kind,payload,key);
    save(storageKey,demo);
  }
  errorBox('Cambios guardados.');
  await refresh();
  return true;
}
async function flush(){
  if(!remote||!actor||!navigator.onLine||flushRunning)return;
  flushRunning=true;
  const current=scopeKey(), queued=stored(outboxKey,[]).filter(entry=>entry.scope===current);
  try{
    for(const item of queued){
      if(!actor||scopeKey()!==current)break;
      try {
        await request('/branches/'+encodeURIComponent(branch)+'/order','POST',item.payload,item.key);
        save(outboxKey,stored(outboxKey,[]).filter(x=>x.key!==item.key));
        errorBox('Pedido pendiente sincronizado.');
      } catch(e) {
        if(e.network||e.status===401)break;
        const batch=stored(outboxKey,[]).map(x=>x.key===item.key?{...x,rejected:e.message}:x);
        save(outboxKey,batch);
        errorBox('Pedido pendiente rechazado: '+e.message,true);
        break;
      }
    }
    if(queued.length)await refresh();
  } finally {flushRunning=false;}
}
async function live(){
  if(socket){socket.disconnect();socket=undefined;}
  if(!remote||actor?.role==='guest')return;
  if(!window.io){
    await new Promise(resolve=>{const tag=document.createElement('script');tag.src=server+'/socket.io/socket.io.js';tag.onload=resolve;tag.onerror=resolve;document.head.append(tag);});
  }
  if(!window.io)return;
  socket=window.io(server,{auth:{token,branch},transports:['websocket'],reconnection:true});
  socket.on('changed',()=>refresh().catch(e=>errorBox(e.message,true)));
  socket.on('connect',()=>{refresh().catch(()=>{});flush().catch(()=>{});});
}
function choose(){
  branch=actor.branches[0];
  page=pages[actor.role][0];
  table=actor.table||'1';
  cachedMenu=null;
  selectedProduct='';
  cart=[];
  parts={};
  refresh().then(live).then(flush).catch(e=>errorBox(e.message,true));
}
function demoUser(tenant,role,newBranch){
  actor={id:role,tenant,role,branches:role==='owner'?['centro','norte']:['centro']};
  if(role==='guest'){
    actor.id='guest-'+table;
    actor.table=table;
    actor.branches=[newBranch||'centro'];
  }
  choose();
}
function render(){
  if(!state||!actor)return;
  $('#session').innerHTML='<p><strong>'+esc(labels[actor.role])+'</strong></p>'+
    (actor.role==='guest'?'':remote?actionButton('Cerrar sesión','logout','','secondary small'):
       '<form id="role">'+field('Negocio','<select name="tenant"><option value="lima" '+(actor.tenant==='lima'?'selected':'')+'>Casa Limón</option><option value="crisol" '+(actor.tenant==='crisol'?'selected':'')+'>Crisol Café</option></select>')+
       field('Rol de prueba','<select name="role">'+Object.keys(labels).filter(x=>x!=='guest').map(x=>'<option value="'+x+'" '+(actor.role===x?'selected':'')+'>'+labels[x]+'</option>').join('')+'</select>')+
       formButton('Cambiar rol','small')+'</form>');
  $('#navigation').innerHTML=pages[actor.role].map(x=>'<button data-action="page" data-value="'+x+'" '+(x===page?'aria-current="page"':'')+'>'+names[x]+'</button>').join('');
  $('#connection').textContent=remote?(navigator.onLine?'Modo servidor':'Sin conexión · pedidos en cola'):'Demostración · datos de este navegador';
  $('#location').textContent=state.tenant+' · '+state.branch+(actor.table?' · Mesa '+actor.table:'');
  $('#title').textContent=names[page];
  $('#toolbar').innerHTML=state.branches?.length>1?field('Sucursal ','<select id="branch">'+state.branches.map(b=>'<option value="'+esc(b.id)+'" '+(b.id===branch?'selected':'')+'>'+esc(b.name)+'</option>').join('')+'</select>'):'';
  const views={order:orderView,kitchen:kitchenView,pos:posView,inventory:inventoryView,reports:reportsView,tables:tablesView,catalog:catalogView};
  $('#body').innerHTML=views[page]();
  drawNotice();
}
function loginScreen(){
  actor=undefined;
  $('#navigation').innerHTML='';
  $('#session').innerHTML='';
  $('#location').textContent='Panel de acceso';
  $('#title').textContent='Inicia tu turno';
  $('#toolbar').innerHTML='';
  $('#connection').textContent='Modo servidor';
  $('#body').innerHTML='<section class="panel"><h2>Acceso al restaurante</h2><form id="login" class="form-row">'+
     field('Negocio','<input name="tenant" required placeholder="Identificador" '+(useDemoPassword?'value="lima"':'')+'>')+
     field('Usuario','<input name="username" autocomplete="username" required '+(useDemoPassword?'value="owner"':'')+'>')+
     field('Contraseña','<input type="password" name="password" autocomplete="current-password" required>')+formButton('Entrar')+'</form>'+
     (useDemoPassword?'<p class="compact">Demostración · lima o crisol · owner, manager, waiter o kitchen · RestoDemo2026!</p>':'')+'</section>';
}
function orderView(){
  const choices=actor.role==='guest'?'<p class="compact">Mesa '+esc(actor.table)+'</p>':field('Mesa','<select id="table">'+(state.tables||[]).map(t=>'<option value="'+esc(t.id)+'" '+(table===t.id?'selected':'')+'>'+esc(t.name)+'</option>').join('')+'</select>');
  const products=state.menu.map(x=>'<form class="card" data-product="'+esc(x.id)+'"><h3>'+esc(x.name)+'</h3><p><span class="chip">'+esc(x.station)+'</span></p>'+
    '<strong class="money">'+usd(x.price)+'</strong><p class="allergens compact">'+(x.allergens.length?'Contiene: '+esc(x.allergens.join(', ')):'Consulta al personal sobre contaminación cruzada.')+'</p>'+
    x.options.map(o=>'<label class="compact"><input type="checkbox" name="option" value="'+esc(o.id)+'"> '+esc(o.name)+' + '+usd(o.price)+(o.allergens.length?' · '+esc(o.allergens.join(', ')):'')+'</label>').join('')+
    '<div class="actions">'+field('Cantidad','<input type="number" name="qty" min="1" max="30" value="1" required>')+formButton('Añadir')+'</div></form>').join('');
  const lines=cart.map((c,i)=>'<div class="line"><div><strong>'+esc(c.name)+'</strong><p class="compact">'+c.qty+' uds'+(c.mods.length?' · '+esc(c.mods.join(', ')):'')+'</p></div>'+
    '<span>'+usd(c.price*c.qty)+'</span>'+actionButton('Quitar','remove','data-index="'+i+'"','secondary small')+'</div>').join('');
  const pending=remote?stored(outboxKey,[]).filter(x=>x.scope===scopeKey()):[];
  return '<div class="grid order-grid"><section><div class="hero"><strong>Menú de servicio</strong><p>Personaliza cada plato y consulta los alérgenos antes de enviar.</p></div><div class="grid">'+products+'</div></section>'+
    '<aside class="panel cart"><h2>Tu comanda</h2>'+choices+(lines||'<p class="empty">Añade un plato para comenzar.</p>')+
    '<div class="line"><strong>Total</strong><strong class="money">'+usd(cart.reduce((total,c)=>total+c.price*c.qty,0))+'</strong></div>'+
    '<button class="btn" type="button" data-action="submit-order" '+(!cart.length?'disabled':'')+'>Enviar pedido</button>'+
    (pending.length?'<p class="compact">Pedidos pendientes en este dispositivo: '+pending.length+'</p>'+pending.map(x=>x.rejected?'<p class="allergens compact">'+esc(x.rejected)+' '+actionButton('Descartar','discard','data-key="'+esc(x.key)+'"','danger small')+'</p>':'').join(''):'')+'</aside></div>';
}
function kitchenView(){
  const all=state.orders||[];
  const stations=['Todas',...new Set([...state.menu.map(p=>p.station),...all.flatMap(o=>o.lines.map(line=>line.station))])];
  let records='';
  for(const o of all.filter(o=>!o.closedAt))for(const l of o.lines) {
    if(station!=='Todas'&&l.station!==station)continue;
    const next={sent:'cooking',cooking:'ready'}[l.stage];
    records+='<article class="card kds '+esc(l.stage)+'"><p><span class="chip">'+esc(l.station)+'</span></p><h3>'+esc(l.qty)+' × '+esc(l.name)+'</h3><p>Mesa '+esc(o.table)+'</p>'+
      '<p>'+esc(l.modifiers.join(', '))+'</p>'+(l.allergens?.length?'<p class="allergens">Alérgenos: '+esc(l.allergens.join(', '))+'</p>':'')+
      '<p><span class="chip '+(l.stage==='ready'?'':'warn')+'">'+stages[l.stage]+'</span></p>'+
      (next?actionButton(next==='ready'?'Marcar lista':'Empezar preparación','stage','data-order="'+esc(o.id)+'" data-line="'+esc(l.id)+'" data-next="'+next+'"'):'')+'</article>';
  }
  return '<div class="hero actions">'+field('Estación ','<select id="station">'+stations.map(s=>'<option '+(s===station?'selected':'')+'>'+esc(s)+'</option>').join('')+'</select>')+'</div>'+
    (records?'<div class="grid">'+records+'</div>':'<p class="empty">No hay comandas en esta estación.</p>');
}
function posView(){
  const orders=state.orders||[], cashier=['owner','manager'].includes(actor.role);
  const cards=orders.filter(o=>!o.closedAt).map(o=>{
    const ready=o.lines.every(l=>l.stage==='ready'), count=parts[o.id]||1, suggestion=ready?Math.ceil(o.due/count):0;
    return '<article class="panel"><h2>Mesa '+esc(o.table)+'</h2><p class="compact">Cuenta '+esc(o.id.slice(0,8))+'</p>'+
      o.lines.map(l=>'<div class="line"><span>'+l.qty+' × '+esc(l.name)+'</span><span>'+usd(l.qty*l.price)+'</span></div>').join('')+
      '<div class="line"><span>Subtotal '+usd(o.subtotal)+' · descuento '+usd(o.discount)+'</span><strong class="money">'+usd(o.due)+'</strong></div>'+
      (cashier&&o.paid===0?'<form data-action-form="discount" data-id="'+esc(o.id)+'" class="form-row">'+field('Descuento %','<input type="number" name="percent" min="0" max="100" required>')+formButton('Aplicar','secondary small')+'</form>':'')+
      (ready?'<form data-action-form="payment" data-id="'+esc(o.id)+'" class="form-row">'+
       field('Dividir saldo','<select name="parts" data-split="'+esc(o.id)+'">'+[1,2,3,4,5,6].map(n=>'<option value="'+n+'" '+(n===count?'selected':'')+'>'+n+' '+(n===1?'pago':'pagos')+'</option>').join('')+'</select>')+
       field('Importe USD','<input name="amount" inputmode="decimal" value="'+(suggestion/100).toFixed(2)+'" required>')+
       field('Propina USD','<input name="tip" inputmode="decimal" value="0">')+
       field('Medio','<select name="method"><option value="cash">Efectivo</option><option value="card">Tarjeta registrada</option><option value="transfer">Transferencia registrada</option></select>')+
       formButton('Registrar pago')+'</form>':'<p class="compact">Espera a que cocina marque todos los platos como listos.</p>')+'</article>';
  }).join('');
  const final='<section class="panel"><h2>Cuentas cobradas</h2>'+(orders.some(o=>o.closedAt)?'<div class="stack">'+orders.filter(o=>o.closedAt).map(o=>'<p>Mesa '+esc(o.table)+' · '+usd(o.total)+'</p>').join('')+'</div>':'<p class="empty">Aún no hay cuentas cobradas.</p>')+'</section>';
  if(!cashier)return '<div class="stack">'+(cards||'<p class="empty">No hay cuentas abiertas.</p>')+final+'</div>';
  const closure='<section class="panel"><h2>Cierre de caja</h2><form data-action-form="close" class="form-row">'+
    field('Efectivo contado USD','<input inputmode="decimal" name="count" value="0" required>')+formButton('Cerrar turno')+'</form>'+
    (state.closures||[]).slice().reverse().map(x=>'<div class="line"><div><strong>'+esc(new Date(x.at).toLocaleString('es-PA'))+'</strong><p class="compact">Ventas '+usd(x.total)+' · propinas '+usd(x.tips)+'</p></div><span>Efectivo '+usd(x.cash)+' · diferencia '+usd(x.variance)+'</span></div>').join('')+'</section>';
  return '<div class="stack">'+(cards||'<p class="empty">No hay cuentas abiertas.</p>')+final+closure+'</div>';
}
function inventoryView(){
  const stock=Object.entries(state.stock||{});
  if(!state.stock)return '<p class="empty">Conéctate al servidor para consultar y editar el inventario.</p>';
  const ingredients=stock.map(([id,x])=>'<option value="'+esc(id)+'">'+esc(x.name)+'</option>').join('');
  return '<div class="stack"><section class="panel scroll"><h2>Existencias por insumo</h2><table class="table"><thead><tr><th>Insumo</th><th>Disponible</th><th>Mínimo</th><th>Costo unitario</th></tr></thead><tbody>'+
    stock.map(([id,x])=>'<tr><td>'+esc(x.name)+'</td><td>'+x.count+' '+esc(x.unit)+(x.count<=x.low?' <span class="chip warn">Stock bajo</span>':'')+'</td><td>'+x.low+'</td><td>'+usd(x.cost)+'</td></tr>').join('')+'</tbody></table></section>'+
    '<section class="panel"><h2>Movimiento de inventario</h2><form data-action-form="adjust" class="form-row">'+
    field('Insumo','<select name="ingredient">'+ingredients+'</select>')+
    field('Tipo','<select name="kind"><option value="receive">Recepción</option><option value="waste">Merma</option></select>')+
    field('Cantidad','<input type="number" name="qty" min="1" required>')+formButton('Registrar movimiento')+'</form></section>'+
    '<section class="panel"><h2>Costo y stock mínimo</h2><form data-action-form="stock-config" class="form-row">'+
    field('Insumo','<select name="ingredient">'+ingredients+'</select>')+
    field('Costo USD','<input name="cost" inputmode="decimal" required>')+
    field('Stock mínimo','<input type="number" name="low" min="0" required>')+formButton('Guardar en esta sucursal')+'</form></section>'+
    (actor.role==='owner'?'<section class="panel"><h2>Crear insumo</h2><p class="compact">Se agrega a todas las sucursales con existencias en cero.</p><form data-action-form="ingredient" class="form-row">'+
    field('Código','<input name="id" pattern="[a-z][a-z0-9-]{1,29}" placeholder="pimiento" required>')+
    field('Nombre','<input name="name" maxlength="80" required>')+
    field('Unidad','<input name="unit" maxlength="20" placeholder="g o uds" required>')+
    field('Costo USD','<input name="cost" inputmode="decimal" required>')+
    field('Stock mínimo','<input type="number" name="low" min="0" required>')+formButton('Crear insumo')+'</form></section>':'')+'</div>';
}
function splitValues(value){return value.split(',').map(x=>x.trim()).filter(Boolean);}
function parseRecipe(value){
  const pairs=splitValues(value).map(part=>part.split('=').map(x=>x.trim()));
  const symbols=new Set();
  for(const pair of pairs){
    const [id,qty]=pair;
    if(pair.length!==2||!/^[a-z][a-z0-9-]{1,29}$/.test(id)||!/^\d+$/.test(qty)||symbols.has(id))throw Error('Usa insumo=cantidad y separa los insumos con comas.');
    symbols.add(id);
  }
  return Object.fromEntries(pairs.map(([id,qty])=>[id,Number(qty)]));
}
function recipeLabel(recipe){return Object.entries(recipe||{}).map(([id,qty])=>id+'='+qty).join(', ');}
function parseOptions(value){
  return value.split(/\r?\n/).filter(x=>x.trim()).map(row=>{
    const bits=row.split('|').map(x=>x.trim());
    if(bits.length!==5)throw Error('Cada modificador debe tener código, nombre, recargo, alérgenos y receta.');
    const [id,name,price,allergens,recipe]=bits;
    return {id,name,price:cents(price),allergens:splitValues(allergens),recipe:parseRecipe(recipe)};
  });
}
function catalogView(){
  if(!state.menuEditor)return '<p class="empty">Conéctate al servidor para editar la carta.</p>';
  const item=state.menuEditor.find(entry=>entry.id===selectedProduct);
  const modifiers=(item?.options||[]).map(o=>[o.id,o.name,(o.price/100).toFixed(2),o.allergens.join(', '),recipeLabel(o.recipe)].join(' | ')).join('\n');
  const input=(name,value,extra='')=>'<input name="'+name+'" value="'+esc(value)+'" '+extra+'>';
  return '<section class="panel"><h2>Carta compartida</h2><p>Los cambios se publican en el menú de todas las sucursales y se aplican a pedidos nuevos.</p>'+
    field('Plato','<select id="catalog-select"><option value="">Crear plato</option>'+state.menuEditor.map(p=>'<option value="'+esc(p.id)+'" '+(p.id===selectedProduct?'selected':'')+'>'+esc(p.name)+(p.active===false?' · oculto':'')+'</option>').join('')+'</select>')+
    '<form class="stack catalog-form" data-action-form="menu">'+
    '<div class="form-row">'+field('Código',input('id',item?.id,'pattern="[a-z][a-z0-9-]{1,29}" required '+(item?'readonly':'')))+
    field('Nombre',input('name',item?.name,'maxlength="80" required'))+
    field('Precio USD',input('price',item?(item.price/100).toFixed(2):'','inputmode="decimal" required'))+
    field('Estación',input('station',item?.station,'maxlength="35" required'))+'</div>'+
    field('Alérgenos separados por comas',input('allergens',item?.allergens?.join(', '),'maxlength="400"'))+
    field('Receta en unidades de inventario',input('recipe',recipeLabel(item?.recipe),'placeholder="pollo=150, arroz=120" required'))+
    '<p class="compact">Códigos disponibles: '+esc(Object.keys(state.stock||{}).join(', '))+'</p>'+
    field('Modificadores, uno por línea','<textarea name="options" rows="4" placeholder="extra | Pollo extra | 2.50 | | pollo=65">'+esc(modifiers)+'</textarea>')+
    '<p class="compact">Usa código | nombre | recargo USD | alérgenos | receta. Conserva los separadores cuando un campo esté vacío.</p>'+
    '<label><input type="checkbox" name="active" '+(item?.active===false?'':'checked')+'> Mostrar en el menú</label>'+
    '<div>'+formButton('Guardar plato')+'</div></form></section>';
}
function reportsView(){
  const reports=state.reports||{hourly:[],dishes:[],waste:[]};
  const card=(title,rows)=>'<section class="panel"><h2>'+title+'</h2>'+(rows.join('')||'<p class="empty">Todavía no hay datos.</p>')+'</section>';
  return '<div class="grid metrics">'+card('Ventas por hora',reports.hourly.map(([hour,total])=>'<div class="line"><span>'+esc(new Date(hour).toLocaleString('es-PA'))+'</span><strong>'+usd(total)+'</strong></div>'))+
    card('Platos por margen',reports.dishes.map(d=>'<div class="line"><div>'+esc(d.name)+'<p class="compact">Venta '+usd(d.revenue)+' · costo '+usd(d.cost)+'</p></div><strong>'+usd(d.margin)+'</strong></div>'))+
    card('Mermas registradas',reports.waste.map(d=>'<div class="line"><span>'+esc(d.name)+' · '+d.units+'</span><strong>'+usd(d.cost)+'</strong></div>'))+'</div>';
}
function tableLink(t){
  const url=new URL(location.href);
  url.search='';
  if(remote){
    url.searchParams.set('mode','server');
    url.searchParams.set('tenant',actor.tenant);
    url.searchParams.set('branch',branch);
    url.searchParams.set('code',t.code);
  } else {
    url.searchParams.set('tenant',actor.tenant);
    url.searchParams.set('branch',branch);
    url.searchParams.set('table',t.id);
  }
  return url.href;
}
function tablesView(){
  return '<div class="grid">'+(state.tables||[]).map(t=>'<article class="card"><h3>'+esc(t.name)+'</h3>'+
    (remote&&!t.code?'<p class="compact">Conéctate para mostrar el enlace de mesa.</p></article>':
    '<a class="btn secondary" href="'+esc(tableLink(t))+'" target="_blank" rel="noopener">Abrir menú de mesa</a>'+actionButton('Mostrar QR','qr','data-id="'+esc(t.id)+'"','small')+
    '<div id="qr-'+esc(t.id)+'"></div></article>')).join('')+'</div>';
}
document.addEventListener('change',async e=>{
  try{
    if(e.target.id==='branch'){
      branch=e.target.value;cart=[];cachedMenu=null;parts={};
      if(socket)socket.disconnect();
      await refresh();await live();await flush();
    }
    if(e.target.id==='table')table=e.target.value;
    if(e.target.id==='station'){ station=e.target.value;render(); }
    if(e.target.id==='catalog-select'){ selectedProduct=e.target.value;render(); }
    if(e.target.dataset.split){parts[e.target.dataset.split]=Number(e.target.value);render();}
  }catch(e){errorBox(e.message,true);}
});
document.addEventListener('submit',async e=>{
  const f=e.target;e.preventDefault();
  if(f.dataset.busy==='true')return;
  f.dataset.busy='true';
  const values=new FormData(f), v=name=>String(values.get(name)||'');
  const submit=f.querySelector('button:not([type="button"])');
  if(submit)submit.disabled=true;
  try{
    if(f.id==='login'){
      const data=await request('/auth/login','POST',{tenant:v('tenant'),username:v('username'),password:v('password')});
      actor=data.actor;token=data.token;choose();return;
    }
    if(f.id==='role'){demoUser(v('tenant'),v('role'));return;}
    if(f.dataset.product){
      const item=state.menu.find(x=>x.id===f.dataset.product), qty=Number(v('qty')), options=values.getAll('option');
      const details=item.options.filter(x=>options.includes(x.id));
      cart.push({product:item.id,name:item.name,qty,options,mods:details.map(x=>x.name),price:item.price+details.reduce((sum,x)=>sum+x.price,0)});
      errorBox(item.name+' añadido.');render();return;
    }
    const kind=f.dataset.actionForm,id=f.dataset.id;
    if(kind==='discount')await mutate(kind,{id,percent:Number(v('percent'))});
    if(kind==='payment'){
      await mutate(kind,{id,amount:cents(v('amount')),tip:cents(v('tip')||'0'),method:v('method')});
      if(parts[id]>1)parts[id]--;
      render();
    }
    if(kind==='close')await mutate(kind,{count:cents(v('count'))});
    if(kind==='adjust')await mutate(kind,{kind:v('kind'),ingredient:v('ingredient'),qty:Number(v('qty'))});
    if(kind==='stock-config')await mutate(kind,{ingredient:v('ingredient'),cost:cents(v('cost')),low:Number(v('low'))});
    if(kind==='ingredient')await mutate(kind,{id:v('id'),name:v('name'),unit:v('unit'),cost:cents(v('cost')),low:Number(v('low'))});
    if(kind==='menu'){
      const id=v('id');
      await mutate(kind,{id,name:v('name'),price:cents(v('price')),station:v('station'),
        allergens:splitValues(v('allergens')),recipe:parseRecipe(v('recipe')),options:parseOptions(v('options')),active:values.has('active')});
      selectedProduct=id;
      render();
    }
  }catch(e){errorBox(e.message,true);}
  finally {f.dataset.busy='false';if(submit)submit.disabled=false;}
});
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-action]');if(!b||b.disabled)return;
  try {
    const {action,value,index,order,line,next,id,key}=b.dataset;
    if(action==='page'){page=value;render();}
    if(action==='remove'){cart.splice(Number(index),1);render();}
    if(action==='submit-order'){
      b.disabled=true;
      try { await mutate('order',{table,lines:cart.map(({product,qty,options})=>({product,qty,options}))});cart=[];render(); }
      finally { b.disabled=false; }
    }
    if(action==='stage')await mutate('stage',{id:order,line,stage:next});
    if(action==='logout'){if(socket)socket.disconnect();token=undefined;state=null;loginScreen();}
    if(action==='discard'){save(outboxKey,stored(outboxKey,[]).filter(x=>x.key!==key));render();}
    if(action==='qr'){
      const target=document.getElementById('qr-'+id), link=tableLink(state.tables.find(t=>t.id===id));
      const graphic=window.RestoQR?.(link);
      if(!graphic)throw Error('No se pudo generar el QR. Usa el enlace de la mesa.');
      target.replaceChildren(graphic);
    }
  }catch(e){errorBox(e.message,true);}
});
window.addEventListener('storage',e=>{if(!remote&&e.key===storageKey&&actor)refresh().catch(()=>{});});
window.addEventListener('online',()=>{if(actor){refresh().catch(()=>{});flush().catch(()=>{});}});
window.addEventListener('offline',()=>{if(actor)render();});
async function init(){
  if('serviceWorker' in navigator&&/^https?:/.test(location.protocol))navigator.serviceWorker.register('./sw.js').catch(()=>{});
  if(remote){
    let apiOrigin;
    try {
      const response=await fetch('/runtime',{cache:'no-store'});
      if(!response.ok)throw Error();
      ({apiOrigin}=await response.json());
      save('restoos-api-origin-v1',apiOrigin);
    }catch{
      apiOrigin=stored('restoos-api-origin-v1',null);
      if(!apiOrigin)throw Error('No se pudo cargar la conexión inicial a RestoOS.');
    }
    const url=new URL(apiOrigin);
    const localHttp=url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    if((url.protocol!=='https:'&&!localHttp)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('La URL de la API no es válida.');
    server=url.origin;
  }
  if(remote&&params.has('code')){
    const tenant=params.get('tenant'), outlet=params.get('branch');
    const data=await request('/guest/'+encodeURIComponent(tenant)+'/'+encodeURIComponent(outlet),'POST',{code:params.get('code')});
    actor=data.actor;token=data.token;choose();
  } else if(remote){
    useDemoPassword=Boolean((await request('/settings').catch(()=>({}))).demo);
    loginScreen();
  } else if(params.has('table')&&/^[1-6]$/.test(params.get('table'))){
    table=params.get('table');demoUser(params.get('tenant')==='crisol'?'crisol':'lima','guest',params.get('branch')==='norte'?'norte':'centro');
  } else demoUser('lima','owner');
}
init().catch(e=>{errorBox(e.message,true);if(remote&&server&&!params.has('code'))loginScreen();else $('#body').textContent='No se pudo iniciar RestoOS.';});
