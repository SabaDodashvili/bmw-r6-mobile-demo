'use strict';
// Map packing and playback share this exact scan. The encoder supplies original bytes,
// the decoder supplies symbols from the bitstream. All predictions are reversible mod 256.
const MW=1364, MH=440, SMALL=MW/4, AREA=MW*MH, STRIDE=AREA*19/8;
const LEVEL=new Uint8Array(512);
for(let i=0;i<LEVEL.length;i++) LEVEL[i]=i===0?0:i<=2?1:i<=6?2:i<=16?3:4;
function scanMap(data, cells, anchor, symbol) {
  // One 4×4 cell lines up with one sample of each low-frequency field.
  const base=anchor?110:0;
  for(let i=0;i<cells.length;i++) {
    const a=i%SMALL?cells[i-1]:0,b=i>=SMALL?cells[i-SMALL]:0;
    cells[i]=symbol(a*3+b,cells[i]);
  }
  for(let plane=0;plane<7;plane++){
    const width=plane<2?MW:SMALL, height=plane<2?MH:MH/4;
    const step=plane<2?2:3, pitch=step*width;
    const start=plane<2?plane:AREA*2+(plane>=5?AREA/16*3:0)+(plane-2)%3;
    const neutral=plane===1?128:0;
    const ctx0=plane===0?9:plane===1?base+29:base+79+(plane-2)*10;
    for(let y=0;y<height;y++){
      let a=neutral,c=neutral, i=start+y*pitch;
      for(let x=0;x<width;){
        if(plane<2){
          const cell=cells[(y>>2)*SMALL+(x>>2)];
          if(cell===0 || (plane===0 && cell===1)){
            a=cell===1?255:neutral;
            data[i]=data[i+2]=data[i+4]=data[i+6]=a;
            i+=8;x+=4;
            c=y?data[i-pitch-2]:neutral;
            continue;
          }
        }
        const end=plane<2?x+4:width;
        for(;x<end;x++,i+=step){
          const b=y?data[i-pitch]:neutral;
          if(plane===1 && !data[i-1]) data[i]=128;
          else {
            // Median edge prediction avoids extrapolating across a paint edge.
            const d=a+b-c;
            const p=a<b?(d<a?a:d>b?b:d):(d<b?b:d>a?a:d);
            const gradient=LEVEL[Math.abs(a-c)+Math.abs(b-c)];
            let group;
            if(plane===0)group=p===0?0:p===255?1:p<128?2:3;
            else if(plane===1)group=LEVEL[Math.abs(p-128)]+(data[i-1]===255?0:5);
            else group=p===0||p===255?0:1;
            // Mirror negative shading residuals so both edge directions share one distribution.
            const sign=plane===1?(p<128?-1:1):1;
            data[i]=p+sign*symbol(ctx0+gradient+5*group,(sign*(data[i]-p))&255);
          }
          a=data[i];c=b;
        }
      }
    }
  }
}
const BITS=12, SCALE=1<<BITS, LOW=1<<19, CONTEXTS=239;
function decodeTable(freq){
  const table=new Uint32Array(CONTEXTS*SCALE);
  for(let ctx=0;ctx<CONTEXTS;ctx++){
    let sum=0;
    for(let i=0;i<256;i++){
      const size=freq[ctx*256+i];
      if(!size)continue;
      // A single table read yields symbol, frequency and start of its interval.
      const pos=ctx*SCALE+sum;
      table.fill((sum<<20)|((size-1)<<8)|i,pos,pos+size);
      sum+=size;
    }
    if(sum && sum!==SCALE)throw Error('Invalid map probabilities');
  }
  return table;
}
// Decode with a local entropy state. Avoid a callback for every single byte
// and never read the previous contents of a recycled destination.
function unpackMap(src,table,anchor,out,cells){
  let state=new DataView(src.buffer,src.byteOffset,4).getUint32(0,true),pos=4;
  const base=anchor?110:0;
  for(let i=0;i<cells.length;i++){
    const ctx=(i%SMALL?3*cells[i-1]:0)+(i>=SMALL?cells[i-SMALL]:0);
    const slot=state&4095,code=table[(ctx<<12)+slot];
    state=(state>>>12)*(1+((code>>>8)&4095))+slot-(code>>>20);
    while(state<LOW){if(pos>=src.length)throw Error('Truncated map');state=(state<<8)|src[pos++];}
    cells[i]=code&255;
  }
  for(let plane=0;plane<7;plane++){
    const mask=plane<2,residual=plane===1,step=mask?2:3;
    const w=mask?MW:SMALL,h=mask?MH:MH/4,pitch=w*step;
    const start=mask?plane:AREA*2+(plane>=5?AREA/16*3:0)+(plane-2)%3;
    const ctx0=plane===0?9:residual?base+29:base+79+(plane-2)*10;
    const neutral=residual?128:0;
    for(let y=0,i=start;y<h;y++){
      let left=neutral,corner=neutral;
      const end=i+pitch;
      for(let cell=(y>>2)*SMALL;i<end;cell++){
        if(mask){
          const mode=cells[cell];
          if(!mode || (!residual&&mode===1)){
            left=mode?255:neutral;
            out[i]=out[i+2]=out[i+4]=out[i+6]=left;
            i+=8;
            corner=y?out[i-pitch-2]:neutral;
            continue;
          }
        }
        const limit=mask?i+8:end;
        for(;i<limit;i+=step){
          const top=y?out[i-pitch]:neutral;
          if(residual&&!out[i-1])left=128;
          else{
            const d=left+top-corner;
            const p=Math.min(Math.max(left,top),Math.max(Math.min(left,top),d));
            const gradient=LEVEL[Math.abs(left-corner)+Math.abs(top-corner)];
            const group=residual?LEVEL[Math.abs(p-128)]+(out[i-1]===255?0:5):
              !mask?+(p!==0&&p!==255):p===0?0:p===255?1:p<128?2:3;
            const slot=state&4095,code=table[((ctx0+gradient+5*group)<<12)+slot];
            state=(state>>>12)*(1+((code>>>8)&4095))+slot-(code>>>20);
            while(state<LOW){if(pos>=src.length)throw Error('Truncated map');state=(state<<8)|src[pos++];}
            left=(p+(residual&&p<128?-code:code))&255;
          }
          out[i]=left;
          corner=top;
        }
      }
    }
  }
  if(state!==LOW||pos!==src.length)throw Error('Invalid map length');
  return out;
}
if(typeof module!=='undefined')module.exports={MW,MH,AREA,STRIDE,BITS,SCALE,LOW,CONTEXTS,scanMap,decodeTable,unpackMap};
