'use strict';
const assert=require('node:assert/strict');
const {resolve,delimiter}=require('node:path');
const {createRequire}=require('node:module');
const {spawn,spawnSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {createServer}=require('node:net');
const {setTimeout:delay}=require('node:timers/promises');
const appEntry=resolve(process.env.RESTOOS_API_ENTRY||'apps/api/dist/main.js');
const appRequire=createRequire(appEntry);
const {Pool}=appRequire('pg');
async function portForTest(){
  const socket=createServer();
  await new Promise((resolve,reject)=>{socket.once('error',reject);socket.listen(0,'127.0.0.1',resolve);});
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  return port;
}
function openLive(base,token){
  const socket=new WebSocket(base.replace('http:','ws:')+'/socket.io/?EIO=4&transport=websocket');
  let next;
  const ready=new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('No se conectó Socket.IO.')),5000);
    socket.addEventListener('error',()=>reject(Error('Fallo de WebSocket.')));
    socket.addEventListener('message',e=>{
      const data=String(e.data);
      if(data.startsWith('0'))socket.send('40'+JSON.stringify({token,branch:'centro'}));
      if(data==='2')socket.send('3');
      if(data.startsWith('40')){clearTimeout(timeout);resolve();}
      if(data==='42["changed"]'&&next)next();
    });
  });
  return {socket,ready,expectChange:()=>new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('No llegó la actualización de cocina.')),5000);
    next=()=>{clearTimeout(timeout);resolve();};
  })};
}
async function main(){
  if(!process.env.DATABASE_URL)throw Error('Configura DATABASE_URL para la integración.');
  const schema='rst_test_'+randomUUID().replaceAll('-',''), pool=new Pool({connectionString:process.env.DATABASE_URL});
  let processApi,live,created=false;
  try {
    await pool.query('CREATE SCHEMA '+schema);
    created=true;
    const url=new URL(process.env.DATABASE_URL);
    url.searchParams.set('options','-c search_path='+schema);
    const port=await portForTest(),base='http://127.0.0.1:'+port;
    processApi=spawn(process.execPath,[appEntry],{env:{...process.env,PORT:String(port),DATABASE_URL:url.href,DEMO_MODE:'1',SESSION_SECRET:'testing-only-integration-key-01234567890123456789'},stdio:['ignore','inherit','inherit']});
    let started=false;
    for(let i=0;i<100;i++){
      if(processApi.exitCode!==null)break;
      started=await fetch(base+'/health').then(r=>r.ok,()=>false);
      if(started)break;
      await delay(140);
    }
    assert.ok(started,'API no inició');
    async function request(route,{body,token,status,key}={}){
      const response=await fetch(base+route,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json','Idempotency-Key':key||randomUUID()}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
      const result=await response.json();
      if(status)assert.equal(response.status,status,JSON.stringify(result));
      else assert.ok(response.ok,JSON.stringify(result));
      return result;
    }
    const login=(tenant,username)=>request('/auth/login',{body:{tenant,username,password:'RestoDemo2026!'}});
    const lima=await login('lima','owner'),crisol=await login('crisol','owner'),kitchen=await login('lima','kitchen');
    await request('/branches/norte',{token:kitchen.token,status:403});
    const before=await request('/branches/centro',{token:lima.token});
    assert.equal(before.orders.length,0);
    const guest=await request('/guest/lima/centro',{body:{code:before.tables[0].code}});
    await request('/branches/centro/close',{token:guest.token,body:{count:0},status:403});
    live=openLive(base,kitchen.token);
    await live.ready;
    const change=live.expectChange();
    const key=randomUUID(), payload={lines:[{product:'limon',qty:2}]};
    const order=await request('/branches/centro/order',{token:guest.token,body:payload,key});
    await change;
    const replay=await request('/branches/centro/order',{token:guest.token,body:payload,key});
    assert.deepEqual(order,replay);
    const line=(await request('/branches/centro',{token:kitchen.token})).orders[0].lines[0];
    for(const stage of ['cooking','ready'])await request('/branches/centro/stage',{token:kitchen.token,body:{id:order.id,line:line.id,stage}});
    await request('/branches/centro/payment',{token:lima.token,body:{id:order.id,amount:420,method:'card'}});
    const final=await request('/branches/centro/payment',{token:lima.token,body:{id:order.id,amount:420,tip:60,method:'cash'}});
    assert.equal(final.closed,true);
    assert.equal((await request('/branches/centro/close',{token:lima.token,body:{count:480}})).variance,0);
    const after=await request('/branches/centro',{token:lima.token}), separate=await request('/branches/centro',{token:crisol.token});
    assert.equal(after.stock.limon.count,before.stock.limon.count-4);
    assert.equal(separate.orders.length,0);
    assert.equal(separate.stock.limon.count,before.stock.limon.count);
    assert.equal(after.reports.hourly[0][1],840);
    const competing={lines:[{product:'limon',qty:10}]};
    const concurrent=await Promise.all([1,2].map(()=>fetch(base+'/branches/centro/order',{
      method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+guest.token,'Idempotency-Key':randomUUID()},
      body:JSON.stringify(competing)
    })));
    assert.deepEqual(concurrent.map(r=>r.status).sort(),[201,409]);
    const postContest=await request('/branches/centro',{token:lima.token});
    assert.equal(postContest.stock.limon.count,after.stock.limon.count-20);
    assert.equal(postContest.orders.length,after.orders.length+1);
    const provisionEnv={...process.env,DATABASE_URL:url.href,RESTO_TENANT_ID:'piloto',
      RESTO_TENANT_NAME:'Piloto RestoOS',RESTO_PASSWORD:'TestOnly-Resto-2026',
      NODE_PATH:[resolve(appRequire.resolve('pg'),'../../..'),process.env.NODE_PATH].filter(Boolean).join(delimiter)};
    function provision(args){
      return spawnSync(process.execPath,['scripts/provision.cjs',args.mode],{
        env:{...provisionEnv,...args.env},encoding:'utf8',timeout:10000
      });
    }
    const provisioned=provision({mode:'tenant'});
    assert.equal(provisioned.status,0,provisioned.stderr);
    const duplicate=provision({mode:'tenant'});
    assert.equal(duplicate.status,1);
    assert.match(duplicate.stderr,/ya existe/);
    const staff=provision({mode:'staff',env:{RESTO_USERNAME:'equipo',RESTO_ROLE:'waiter',RESTO_USER_BRANCHES:'centro'}});
    assert.equal(staff.status,0,staff.stderr);
    const pilot=await request('/auth/login',{body:{tenant:'piloto',username:'equipo',password:provisionEnv.RESTO_PASSWORD}});
    const pilotBranch=await request('/branches/centro',{token:pilot.token});
    assert.equal(pilotBranch.tenant,'Piloto RestoOS');
    assert.equal(pilotBranch.menu.length,0);
    assert.equal(pilotBranch.tables.length,6);
    console.log('Integración NestJS/API/WebSocket/PostgreSQL: servicio completo y protección contra la sobreventa simultánea.');
  } finally {
    live?.socket.close();
    if(processApi&&processApi.exitCode===null&&processApi.signalCode===null){
      const exited=new Promise(resolve=>processApi.once('exit',resolve));
      processApi.kill();
      await exited;
    }
    try {if(created)await pool.query('DROP SCHEMA '+schema+' CASCADE');}
    finally {await pool.end();}
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
