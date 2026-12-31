'use strict';
importScripts('avc.js','portable.js');
// A small, flat CAVLC IDR resets all prediction state. Replace its planes
// before decoding any P picture. The flat picture is never sent to the UI.
const resetUnit=(()=>{
  const header='00100101'+'1'+'011'+'010'+'0'.repeat(12)+'1'+'0'.repeat(16)+'00'+'1'+'010';
  const nal=bytesOf(header+'00100111'.repeat(120*68)+'1');
  const unit=concat(new Uint8Array(4),nal);
  new DataView(unit.buffer).setUint32(0,nal.length);
  return unit;
})();
let decode, initialize, chain=Promise.resolve(), last=-1, origin=-1;
const free=[];
async function unpack(bytes){
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const raw=new Uint8Array(await new Response(stream).arrayBuffer());
  if(raw.length!==PLANE_BYTES)throw Error('Bad reference size');
  // Undo the vertical difference, modulo 256, including the hidden coded rows.
  for(let i=1920;i<SIZE;i++)raw[i]+=raw[i-1920];
  for(let i=SIZE;i<PLANE_BYTES;i++)raw[i]+=raw[i-960];
  return raw;
}
async function run({module,description,n,id,start,video,raw,packed,send}){
  if(description){
    // Loading the second worker must not reserve another heap on the front page.
    initialize=()=>openDecoder(module,prepareAVC(description).headers,true);
    return;
  }
  decode??=initialize();
  let bytes;
  if(n===start){
    origin=start;
    if(raw||packed){
      bytes=raw||await unpack(packed);
      decode(n,true,resetUnit,bytes,true);
    }else if(!n){
      bytes=decode(0,true,video,free.pop()||new Uint8Array(PLANE_BYTES));
    }else throw Error('Missing video key '+n);
  }else{
    if(origin!==start||last!==n-1)throw Error('Invalid prediction order at '+n);
    const out=send?(free.pop()||new Uint8Array(PLANE_BYTES)):null;
    bytes=decode(n,false,start?relativeSample(video,n-start):video,out);
  }
  last=n;
  if(send)postMessage({id,n,bytes,heap:decode.memoryBytes(),spare:free.length*PLANE_BYTES},[bytes.buffer]);
}
self.onmessage=({data})=>{
  if(data.recycle||data.trim){
    if(data.trim)free.length=0;
    else if(!free.length)free.push(data.recycle);
    postMessage({spare:free.length*PLANE_BYTES});
  }else{
    // Surface the original failure even if more frames are already queued.
    chain=chain.then(()=>run(data));
    chain.catch(e=>postMessage({error:String(e)}));
  }
};
