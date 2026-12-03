const fs = require('node:fs');
const path = require('node:path');
const {deflateSync}=require('node:zlib');
const root=path.join(__dirname,'..');
const code=fs.readFileSync(path.join(root,'packages/domain/index.cjs'),'utf8')
  .replace("const { randomUUID } = require('node:crypto');","const randomUUID = () => crypto.randomUUID();")
  .replace('module.exports =','globalThis.RestoDomain =');
fs.writeFileSync(path.join(root,'demo/domain.browser.js'),'/* Generado por scripts/build-demo.cjs. */\n(()=>{\n'+code+'\n})();\n');
function chunk(label,data){
  const name=Buffer.from(label), bytes=Buffer.concat([name,data]);
  let crc=0xffffffff;
  for(const byte of bytes){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  const out=Buffer.alloc(bytes.length+8);
  out.writeUInt32BE(data.length);bytes.copy(out,4);out.writeUInt32BE((~crc)>>>0,bytes.length+4);
  return out;
}
function icon(n){
  const letter=['11110','11011','11011','11110','11100','11010','11001'];
  const rows=Buffer.alloc((n*3+1)*n);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const dx=Math.floor((x-.2*n)/(.12*n)), dy=Math.floor((y-.15*n)/(.1*n));
    const ink=letter[dy]?.[dx]==='1';
    const p=(n*3+1)*y+x*3+1;
    const color=ink?[171,230,171]:[21,44,38];
    rows[p]=color[0];rows[p+1]=color[1];rows[p+2]=color[2];
  }
  const hdr=Buffer.alloc(13);hdr.writeUInt32BE(n);hdr.writeUInt32BE(n,4);hdr[8]=8;hdr[9]=2;
  fs.writeFileSync(path.join(root,'demo','icon-'+n+'.png'),Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));
}
icon(192);icon(512);
