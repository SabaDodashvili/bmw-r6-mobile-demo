'use strict';
// This 97-sample track has one reference, no B pictures and 12/16-bit counters.
// Keep the eight hidden rows for prediction. Rendering still uses only 1920×1080.
const SIZE=1920*1088, PLANE_BYTES=SIZE*3/2, BLOCK=12;
const bytesOf=bits=>Uint8Array.from(bits.match(/.{1,8}/g),s=>parseInt(s.padEnd(8,'0'),2));
const concat=(...parts)=>{
  const a=new Uint8Array(parts.reduce((s,p)=>s+p.length,0));
  let i=0;
  for(const p of parts){a.set(p,i);i+=p.length;}
  return a;
};
const startCode=new Uint8Array([0,0,0,1]);
function prepareAVC(src){
  if(src.length!==49||src[18]!==0x27||src[19]!==0xe5||src[40]!==0x28)throw Error('Unexpected AVC parameters');
  // Remove only the SPS display crop. PPS 0 retains CABAC for original pictures.
  const sps=concat(src.slice(8,19),src.slice(20,37));
  sps[10]&=254;
  const pps=src.slice(40,45);
  // PPS 1 uses CAVLC for lossless I_PCM restart pictures, with deblocking disabled in the slice.
  const pcm=bytesOf('00101000'+'010'+'1'+'00'+'111'+'000'+'111'+'100'+'1');
  const description=concat(src.slice(0,7),[sps.length],sps,[2,0,pps.length],pps,[0,pcm.length],pcm,src.slice(45));
  const headers=concat(startCode,sps,startCode,pps,startCode,pcm);
  return {description,headers};
}
function relativeSample(sample,step){
  // Only the two fixed-width counters change. Slice prediction and coefficients stay intact.
  if(sample[4]!==0x21 || sample[5]!==0xe0 || sample[7]!==0 || !step || step>96)
    throw Error('Unexpected AVC slice');
  sample[6]=sample[8]=step*2;
  return sample;
}
const idrHeader=bytesOf('00100101'+'1'+'011'+'010'+'0'.repeat(12)+'1'+'0'.repeat(16)+'00'+'1'+'010'+'000011010');
function checkpoint(raw){
  // Build a local IDR from exact decoded samples. This is never downloaded or shown
  // as a second frame. It lets the same decoder start at the previous 12-frame block.
  const packet=new Uint8Array(4+PLANE_BYTES+120*68*2+idrHeader.length-2+1);
  packet.set(idrHeader,4);
  const src=new DataView(raw.buffer,raw.byteOffset,raw.byteLength),dst=new DataView(packet.buffer);
  let p=4+idrHeader.length;
  // No temporary row views. Every other macroblock has an unaligned destination.
  for(let y=0;y<68;y++)for(let x=0;x<120;x++){
    if(x||y){packet[p++]=13;packet[p++]=0;}
    for(let k=(y*1920+x)*16,end=k+16*1920;k<end;k+=1920){
      dst.setUint32(p,src.getUint32(k));
      dst.setUint32(p+4,src.getUint32(k+4));
      dst.setUint32(p+8,src.getUint32(k+8));
      dst.setUint32(p+12,src.getUint32(k+12));
      p+=16;
    }
    for(let plane=SIZE;plane<PLANE_BYTES;plane+=SIZE/4){
      for(let k=plane+(y*960+x)*8,end=k+8*960;k<end;k+=960){
        dst.setUint32(p,src.getUint32(k));
        dst.setUint32(p+4,src.getUint32(k+4));
        p+=8;
      }
    }
  }
  packet[p]=128;
  // These studio-range samples have no zeros, so the fixed headers alone
  // cannot form an Annex B start code. Keep escaping for other valid samples.
  if(raw.indexOf(0)===-1){
    dst.setUint32(0,packet.length-4);
    return packet;
  }
  const nal=packet.subarray(4);
  // Escape start codes at byte boundaries of the raw payload.
  const out=new Uint8Array(nal.length+4096);
  let pos=4,last=0;
  for(let i=2;i<nal.length;i++)if(nal[i]<=3 && !nal[i-1] && !nal[i-2] && i-last>=2){
    out.set(nal.subarray(last,i),pos);pos+=i-last;
    out[pos++]=3;last=i;
  }
  out.set(nal.subarray(last),pos);pos+=nal.length-last;
  new DataView(out.buffer).setUint32(0,pos-4);
  return out.subarray(0,pos);
}
if(typeof module!=='undefined')module.exports={SIZE,PLANE_BYTES,prepareAVC,relativeSample,checkpoint};
