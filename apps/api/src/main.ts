import 'reflect-metadata';
import { createHmac, createHash, timingSafeEqual, scryptSync } from 'node:crypto';
import { Body, Controller, Get, Headers, HttpException, Injectable, Module, OnModuleDestroy, OnModuleInit, Param, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { WebSocketGateway, WebSocketServer, OnGatewayConnection } from '@nestjs/websockets';
import { Pool, PoolClient } from 'pg';
import { createClient } from 'redis';
import { createAdapter } from '@socket.io/redis-adapter';
import { Server, Socket } from 'socket.io';

const domain = require('@restoos/domain');
const origins = (process.env.PUBLIC_WEB_ORIGINS || 'http://localhost:3000').split(',').map(x=>x.trim()).filter(Boolean);
const isDemo = process.env.DEMO_MODE === '1';
type Role = 'owner'|'manager'|'waiter'|'kitchen'|'guest';
type Actor = {id:string;tenant:string;branches:string[];role:Role;table?:string};
function hash(value:string) { return createHash('sha256').update(value).digest('hex'); }
function password(value:string,salt:string) { return scryptSync(value,salt,64); }
function fail(status:number,message:string): never { throw new HttpException(message,status); }
function protect(error:unknown):never {
  if(error instanceof domain.DomainError) return fail((error as {code:number}).code, String(error instanceof Error ? error.message : 'Operación rechazada.'));
  throw error;
}

@Injectable()
class Auth {
  private readonly secret=process.env.SESSION_SECRET || '';
  constructor() {
    if(Buffer.byteLength(this.secret)<32)throw new Error('SESSION_SECRET requiere al menos 32 bytes.');
  }
  sign(actor:Actor) {
    const payload=Buffer.from(JSON.stringify({...actor,until:Date.now()+8*3600000})).toString('base64url');
    return payload+'.'+createHmac('sha256',this.secret).update(payload).digest('base64url');
  }
  verify(token:unknown):Actor {
    if(typeof token!=='string'||token.length>5000) return fail(401,'Inicia sesión.');
    const [payload,mac,extra]=token.split('.');
    if(!payload||!mac||extra!==undefined||!/^[\w-]+$/.test(payload)||!/^[\w-]+$/.test(mac))return fail(401,'Sesión inválida.');
    const check=createHmac('sha256',this.secret).update(payload).digest();
    const actual=Buffer.from(mac,'base64url');
    if(actual.length!==check.length||!timingSafeEqual(actual,check))return fail(401,'Sesión inválida.');
    try {
      const {until,...actor}=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
      if(until<=Date.now()||!actor.id||!actor.tenant||!Array.isArray(actor.branches)||!actor.role)return fail(401,'Sesión vencida.');
      return actor;
    } catch { return fail(401,'Sesión inválida.'); }
  }
  byHeader(header:string|undefined) { return this.verify(header?.startsWith('Bearer ')?header.slice(7):undefined); }
}

@Injectable()
class Database implements OnModuleInit,OnModuleDestroy {
  private readonly pool=new Pool({connectionString:process.env.DATABASE_URL,max:10});
  async onModuleInit() {
    await this.pool.query(`
        CREATE TABLE IF NOT EXISTS tenants(id text PRIMARY KEY, state jsonb NOT NULL);
        CREATE TABLE IF NOT EXISTS staff (
          tenant text NOT NULL REFERENCES tenants(id), username text NOT NULL, role text NOT NULL,
          salt text NOT NULL, digest text NOT NULL, branches text[] NOT NULL,
          PRIMARY KEY(tenant,username)
        );`);
    if(!isDemo)return;
    for(const tenant of ['lima','crisol']) {
      await this.pool.query('INSERT INTO tenants(id,state) VALUES ($1,$2) ON CONFLICT DO NOTHING',[tenant,domain.seed(tenant)]);
      for(const role of domain.roles as Role[]) {
        const salt=hash('restoos/demo/'+tenant+'/'+role);
        const digest=password(process.env.DEMO_PASSWORD||'RestoDemo2026!',salt).toString('hex');
        const branches=role==='owner'?['centro','norte']:['centro'];
        await this.pool.query('INSERT INTO staff(tenant,username,role,salt,digest,branches) VALUES ($1,$2,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[tenant,role,salt,digest,branches]);
      }
    }
  }
  async onModuleDestroy() { await this.pool.end(); }
  async authenticate(input:Record<string,unknown>):Promise<Actor> {
    const {tenant,username,password:provided}=input||{};
    if(typeof tenant!=='string'||typeof username!=='string'||typeof provided!=='string'||provided.length>256)return fail(401,'Credenciales inválidas.');
    const row=(await this.pool.query('SELECT * FROM staff WHERE tenant=$1 AND username=$2',[tenant,username])).rows[0];
    if(!row||!timingSafeEqual(password(provided,row.salt),Buffer.from(row.digest,'hex')))return fail(401,'Credenciales inválidas.');
    return {id:username,tenant,role:row.role,branches:row.branches};
  }
  async guest(tenant:string,branch:string,code:string):Promise<Actor> {
    if(typeof code!=='string'||!/^[0-9a-f-]{36}$/.test(code))return fail(404,'Enlace de mesa no encontrado.');
    const state=await this.read(tenant);
    const table=state.branches.find((x:any)=>x.id===branch)?.tables.find((x:any)=>x.code===code);
    if(!table)return fail(404,'Enlace de mesa no encontrado.');
    return {id:'guest-'+hash(code),tenant,branches:[branch],role:'guest',table:table.id};
  }
  async read(tenant:string,client?:PoolClient,lock=false) {
    const row=(await (client||this.pool).query('SELECT state FROM tenants WHERE id=$1'+(lock?' FOR UPDATE':''),[tenant])).rows[0];
    if(!row)return fail(404,'Negocio no encontrado.');
    return row.state;
  }
  async change(actor:Actor,branch:string,action:string,body:unknown,idempotency:string) {
    const client=await this.pool.connect();
    try {
      await client.query('BEGIN');
      const state=await this.read(actor.tenant,client,true);
      const change=domain.execute(state,actor,branch,action,body,idempotency);
      if(change.changed)await client.query('UPDATE tenants SET state=$2 WHERE id=$1',[actor.tenant,state]);
      await client.query('COMMIT');
      return change;
    } catch(error) {
      await client.query('ROLLBACK');
      return protect(error);
    } finally { client.release(); }
  }
}

@WebSocketGateway({ path:'/socket.io', cors:{ origin:origins }, transports:['websocket'] })
class Live implements OnGatewayConnection {
  @WebSocketServer() server!:Server;
  constructor(private readonly auth:Auth) {}
  handleConnection(socket:Socket) {
    try {
      const actor=this.auth.verify(socket.handshake.auth.token);
      const branch=socket.handshake.auth.branch;
      if(actor.role==='guest'||typeof branch!=='string'||!actor.branches.includes(branch)){socket.disconnect(true);return;}
      const [encoded]=socket.handshake.auth.token.split('.');
      const until=JSON.parse(Buffer.from(encoded,'base64url').toString('utf8')).until;
      const timer=setTimeout(()=>socket.disconnect(true),Math.max(1,until-Date.now()));
      socket.once('disconnect',()=>clearTimeout(timer));
      void socket.join(actor.tenant+'/'+branch);
    } catch { socket.disconnect(true); }
  }
  invalidate(tenant:string,branch:string) { this.server?.to(tenant+'/'+branch).emit('changed'); }
}

@Controller()
class Api {
  constructor(private readonly db:Database,private readonly auth:Auth,private readonly live:Live) {}
  @Get('health') health() { return {ok:true}; }
  @Get('settings') settings() { return {demo:isDemo}; }
  @Post('auth/login') async login(@Body() body:Record<string,unknown>) {
    const actor=await this.db.authenticate(body);
    return {actor,token:this.auth.sign(actor)};
  }
  @Post('guest/:tenant/:branch') async guest(@Param('tenant') tenant:string,@Param('branch') branch:string,@Body() body:{code:string}) {
    const actor=await this.db.guest(tenant,branch,body?.code);
    return {actor,token:this.auth.sign(actor)};
  }
  @Get('branches/:branch') async read(@Headers('authorization') header:string,@Param('branch') branch:string) {
    const actor=this.auth.byHeader(header);
    try { return domain.view(await this.db.read(actor.tenant),actor,branch); }
    catch(error) { return protect(error); }
  }
  @Post('branches/:branch/:action') async change(@Headers('authorization') header:string,@Headers('idempotency-key') key:string,
     @Param('branch') branch:string,@Param('action') action:string,@Body() body:unknown) {
    const actor=this.auth.byHeader(header);
    const {result,changed}=await this.db.change(actor,branch,action,body,key);
    if(changed) {
      const targets=['menu','ingredient'].includes(action)?actor.branches:[branch];
      for(const outlet of targets)this.live.invalidate(actor.tenant,outlet);
    }
    return result;
  }
}

@Module({controllers:[Api],providers:[Auth,Database,Live]})
class Root {}

class RedisAdapter extends IoAdapter {
  private readonly redis=createClient({url:process.env.REDIS_URL});
  private readonly subscriber=this.redis.duplicate();
  async connect() {
    this.redis.on('error',error=>console.error('Redis publisher:',error.message));
    this.subscriber.on('error',error=>console.error('Redis subscriber:',error.message));
    await Promise.all([this.redis.connect(),this.subscriber.connect()]);
  }
  createIOServer(port:number,options?:any) {
    const server:Server=super.createIOServer(port,options);
    server.adapter(createAdapter(this.redis,this.subscriber));
    return server;
  }
  async dispose() {
    await Promise.allSettled([this.redis.quit(),this.subscriber.quit()]);
  }
}
async function bootstrap() {
  const app=await NestFactory.create(Root,{cors:{origin:origins}});
  app.enableShutdownHooks();
  if(process.env.REDIS_URL) {
    const adapter=new RedisAdapter(app);
    await adapter.connect();
    app.useWebSocketAdapter(adapter);
  }
  await app.listen(Number(process.env.PORT||3001),'0.0.0.0');
}
void bootstrap().catch(error=>{console.error(error);process.exitCode=1;});
