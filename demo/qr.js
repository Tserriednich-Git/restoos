/* QR byte mode, version 10-L, ISO/IEC 18004. Fixed profile fits links of up to 271 bytes. */
'use strict';
(function(root){
  const size=57;
  function multiply(a,b) {
    let value=0;
    while(b>0){if(b&1)value^=a;a=(a<<1)^((a&128)?285:0);b>>=1;}
    return value;
  }
  function parity(data) {
    let generator=[1],power=1;
    for(let n=0;n<18;n++){
      const polynomial=Array(generator.length+1).fill(0);
      for(let i=0;i<generator.length;i++){polynomial[i]^=generator[i];polynomial[i+1]^=multiply(generator[i],power);}
      generator=polynomial;
      power=multiply(power,2);
    }
    const work=[...data,...Array(18).fill(0)];
    for(let i=0;i<data.length;i++){
      const lead=work[i];
      if(lead)for(let j=0;j<generator.length;j++)work[i+j]^=multiply(generator[j],lead);
    }
    return work.slice(data.length);
  }
  function codewords(value) {
    const bytes=new TextEncoder().encode(value);
    if(bytes.length>271)return null;
    const bits=[];
    function put(number,width){for(let i=width-1;i>=0;i--)bits.push((number>>i)&1);}
    put(4,4);put(bytes.length,16);
    for(const byte of bytes)put(byte,8);
    put(0,Math.min(4,2192-bits.length));
    while(bits.length%8)bits.push(0);
    const data=[];
    for(let i=0;i<bits.length;i+=8)data.push(bits.slice(i,i+8).reduce((a,b)=>(a<<1)|b,0));
    for(let i=0;data.length<274;i++)data.push(i%2===0?236:17);
    const blocks=[data.slice(0,68),data.slice(68,136),data.slice(136,205),data.slice(205)];
    const correction=blocks.map(parity), result=[];
    for(let i=0;i<69;i++)for(const block of blocks)if(i<block.length)result.push(block[i]);
    for(let i=0;i<18;i++)for(const block of correction)result.push(block[i]);
    return result;
  }
  function matrix(value) {
    const data=codewords(value);
    if(!data)return null;
    const cells=Array.from({length:size},()=>Array(size).fill(null));
    for(const [y,x] of [[0,0],[0,size-7],[size-7,0]])for(let r=-1;r<=7;r++)for(let c=-1;c<=7;c++){
      if(y+r<0||y+r>=size||x+c<0||x+c>=size)continue;
      cells[y+r][x+c]=(r>=0&&r<=6&&c>=0&&c<=6)&&(r===0||r===6||c===0||c===6||(r>=2&&r<=4&&c>=2&&c<=4));
    }
    for(const y of [6,28,50])for(const x of [6,28,50]){
      if(cells[y][x]!==null)continue;
      for(let r=-2;r<=2;r++)for(let c=-2;c<=2;c++)cells[y+r][x+c]=Math.max(Math.abs(r),Math.abs(c))!==1;
    }
    for(let i=8;i<size-8;i++){
      if(cells[i][6]===null)cells[i][6]=i%2===0;
      if(cells[6][i]===null)cells[6][i]=i%2===0;
    }
    const format=0x77c4;
    for(let i=0;i<15;i++){
      const bit=Boolean((format>>i)&1);
      cells[i<6?i:i<8?i+1:size-15+i][8]=bit;
      cells[8][i<8?size-i-1:i===8?7:14-i]=bit;
    }
    cells[size-8][8]=true;
    let remainder=10<<12;
    for(let i=17;i>=12;i--)if((remainder>>i)&1)remainder^=0x1f25<<(i-12);
    const version=(10<<12)|remainder;
    for(let i=0;i<18;i++){
      const row=Math.floor(i/3),col=(i%3)+size-11,bit=Boolean((version>>i)&1);
      cells[row][col]=bit;cells[col][row]=bit;
    }
    let bit=0,up=true;
    for(let x=size-1;x>0;x-=2){
      if(x===6)x--;
      for(let n=0;n<size;n++){
        const y=up?size-1-n:n;
        for(let k=0;k<2;k++){
          const col=x-k;
          if(cells[y][col]!==null)continue;
          const dark=Boolean((data[bit>>3]>>(7-bit%8))&1);
          cells[y][col]=dark!==((y+col)%2===0);
          bit++;
        }
      }
      up=!up;
    }
    return cells;
  }
  root.RestoQR=function(value){
    const cells=matrix(value);
    if(!cells)return null;
    const canvas=document.createElement('canvas'),scale=4;
    canvas.width=canvas.height=(size+8)*scale;
    canvas.className='table-qr';canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Código QR para abrir el menú de mesa');
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#000000';
    for(let r=0;r<size;r++)for(let c=0;c<size;c++)if(cells[r][c])ctx.fillRect((c+4)*scale,(r+4)*scale,scale,scale);
    return canvas;
  };
  if(typeof module!=='undefined')module.exports={matrix,codewords};
})(globalThis);
