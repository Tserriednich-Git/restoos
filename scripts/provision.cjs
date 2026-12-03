'use strict';
const {randomBytes,randomUUID,scryptSync}=require('node:crypto');

const usage='node scripts/provision.cjs tenant|staff';
const mode=process.argv[2];
const env=process.env;
function requireValue(value,message) { if(!value)throw Error(message); return value; }
function slug(value,label) {
  return requireValue(typeof value==='string'&&/^[a-z][a-z0-9-]{1,47}$/.test(value)&&value,label+' debe ser un identificador en minúsculas.');
}
function title(value,label) {
  const name=typeof value==='string'?value.trim():'';
  return requireValue(name&&name.length<=80&&name,label+' debe tener hasta 80 caracteres.');
}
async function main() {
  if(!['tenant','staff'].includes(mode))throw Error(usage);
  const tenant=slug(env.RESTO_TENANT_ID,'RESTO_TENANT_ID');
  const username=slug(env.RESTO_USERNAME||(mode==='tenant'?'owner':''),'RESTO_USERNAME');
  const raw=requireValue(env.RESTO_PASSWORD?.length>=12&&env.RESTO_PASSWORD.length<=256&&env.RESTO_PASSWORD,'RESTO_PASSWORD debe contener de 12 a 256 caracteres.');
  const role=mode==='tenant'?'owner':requireValue(['manager','waiter','kitchen'].includes(env.RESTO_ROLE)&&env.RESTO_ROLE,'RESTO_ROLE debe ser manager, waiter o kitchen.');
  let state;
  if(mode==='tenant') {
    const name=title(env.RESTO_TENANT_NAME,'RESTO_TENANT_NAME');
    const config=JSON.parse(env.RESTO_BRANCHES||'[{"id":"centro","name":"Sucursal Centro"}]');
    requireValue(Array.isArray(config)&&config.length>0&&config.length<=30,'RESTO_BRANCHES debe ser un arreglo de 1 a 30 sucursales.');
    const tablesPerBranch=Number(env.RESTO_TABLES_PER_BRANCH||6);
    requireValue(Number.isInteger(tablesPerBranch)&&tablesPerBranch>0&&tablesPerBranch<=150,'RESTO_TABLES_PER_BRANCH debe ser un entero de 1 a 150.');
    const branches=config.map(branch=>({
      id:slug(branch?.id,'Código de sucursal'),name:title(branch?.name,'Nombre de sucursal'),stock:{},
      tables:Array.from({length:tablesPerBranch},(_,i)=>({id:String(i+1),name:'Mesa '+(i+1),code:randomUUID()})),
      orders:[],ledger:[],closures:[],requests:[]
    }));
    requireValue(new Set(branches.map(branch=>branch.id)).size===branches.length,'Las sucursales deben tener códigos diferentes.');
    state={id:tenant,name,branches,menu:[]};
  }
  const pool=new(require('pg').Pool)({connectionString:requireValue(env.DATABASE_URL,'Configura DATABASE_URL.')});
  let db;
  try {
    db=await pool.connect();
    await db.query('BEGIN');
    if(state) {
      const inserted=await db.query('INSERT INTO tenants(id,state) VALUES ($1,$2) ON CONFLICT DO NOTHING',[tenant,state]);
      requireValue(inserted.rowCount===1,'El negocio ya existe. No se modificaron sus datos.');
    } else {
      const result=await db.query('SELECT state FROM tenants WHERE id=$1',[tenant]);
      state=requireValue(result.rows[0]?.state,'El negocio no existe.');
    }
    const available=new Set(state.branches.map(branch=>branch.id));
    const branches=mode==='tenant'?[...available]:[...new Set((env.RESTO_USER_BRANCHES||'').split(',').map(id=>id.trim()).filter(Boolean))];
    requireValue(branches.length>0&&branches.every(id=>available.has(id)),'RESTO_USER_BRANCHES debe indicar sucursales válidas para esta cuenta.');
    const salt=randomBytes(32).toString('hex');
    const digest=scryptSync(raw,salt,64).toString('hex');
    const created=await db.query(
      'INSERT INTO staff(tenant,username,role,salt,digest,branches) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',
      [tenant,username,role,salt,digest,branches]
    );
    requireValue(created.rowCount===1,'El nombre de usuario ya existe. No se modificaron sus datos.');
    await db.query('COMMIT');
    console.log('Creada cuenta '+username+' ('+role+') para '+tenant+'.');
  } catch(error) {
    if(db)await db.query('ROLLBACK');
    throw error;
  } finally {
    db?.release();
    await pool.end();
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
