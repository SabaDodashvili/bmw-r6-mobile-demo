'use strict';
importScripts('avc.js');
// The worker owns the original compressed samples. Only the rolling raw window
// crosses the thread boundary. Timestamps are unique even when routes reverse.
const samples=[], marks=new Map(), free=[], pending=new Map();
let avc, decoder, fallback, format='', serial=Promise.resolve();
let nvScratch, portableCode, markBytes=0, lastKey=-1, watchdog;
const take=()=>free.pop()||new Uint8Array(PLANE_BYTES);
const storage=()=>({recycledBytes:free.length*PLANE_BYTES,scratchBytes:nvScratch?.byteLength||0});
const recycle=buf=>{
  if(free.length<1)free.push(buf);
  postMessage(storage());
};
function error(e){
  clearTimeout(watchdog);
  postMessage({error:String(e)});
}
function finish(item,raw){
  const {id,n,send}=item;
  pending.delete(id);
  // The final block is already warm when leaving Rear, so f84 is never a restart.
  if(n>0 && n<=96-2*BLOCK && n%BLOCK===0 && !marks.has(n)){
    const key=checkpoint(raw);
    marks.set(n,key);
    markBytes+=key.buffer.byteLength;
  }
  if(send)postMessage({id,n,bytes:raw,format,markBytes,...storage()},[raw.buffer]);
  else recycle(raw);
}
function unit(item){
  const {n,start}=item;
  if(n===start)return n===0?samples[0]:marks.get(n);
  return start?relativeSample(samples[n].slice(),n-start):samples[n];
}
async function software(reason){
  if(fallback)return;
  if(decoder?.state!=='closed')decoder?.close();
  decoder=null;
  clearTimeout(watchdog);
  format='OpenH264';
  postMessage({fallback:String(reason)});
  importScripts('portable.js');
  nvScratch=null;
  const res=(await portableCode)||await fetch('openh264.wasm');
  portableCode=null;
  if(!res.ok)throw Error('OpenH264 HTTP '+res.status);
  fallback=openDecoder(await res.arrayBuffer(),avc.headers);
  lastKey=-1;
  for(const item of pending.values())softFrame(item);
}
function softFrame(item){
  const {n,start}=item;
  // If the native decoder stopped mid-block, restore the preceding exact IDR first.
  if(lastKey!==n-1 || n===start){
    lastKey=start-1;
    if(n>start){
      const tmp=take();
      for(let i=start;i<n;i++)fallback(i,i===start,unit({n:i,start}),tmp);
      recycle(tmp);
    }
  }
  finish(item,fallback(n,n===start,unit(item),take()));
  lastKey=n;
}
function enqueue(fn){serial=serial.then(fn).catch(error);}
function arm(){
  clearTimeout(watchdog);
  if(pending.size && decoder)watchdog=setTimeout(()=>enqueue(()=>software('Decoder stalled')),1200);
}
async function output(frame){
  const item=pending.get(Math.round(frame.timestamp/41667));
  try{
    if(!decoder||!item)return;
    if(frame.displayWidth!==1920||frame.displayHeight!==1088||!['NV12','I420'].includes(frame.format))
      throw Error('Unsupported video layout '+frame.format);
    if(!item.send && (item.n%BLOCK || marks.has(item.n)||item.n===0)){
      pending.delete(item.id);
      arm();
      return;
    }
    const bytes=take();
    const layout=frame.format==='I420'?
      [{offset:0,stride:1920},{offset:SIZE,stride:960},{offset:SIZE*5/4,stride:960}]:
      [{offset:0,stride:1920},{offset:SIZE,stride:1920}];
    await frame.copyTo(bytes,{layout});
    if(!decoder||!pending.has(item.id))return;
    format=frame.format;
    // Keep original chroma samples even when the hardware decoder interleaves them.
    if(format==='NV12'){
      // Fetch the portable restart decoder during motion, after the opening view.
      if(item.n>=6 && !portableCode)portableCode=fetch('openh264.wasm',{priority:'low'}).catch(()=>null);
      nvScratch??=new Uint8Array(SIZE/2);
      nvScratch.set(bytes.subarray(SIZE));
      for(let j=0;j<SIZE/4;j++){
        bytes[SIZE+j]=nvScratch[j*2];
        bytes[SIZE*5/4+j]=nvScratch[j*2+1];
      }
    }
    finish(item,bytes);arm();
  }catch(e){enqueue(()=>software(e));}
  finally{frame.close();}
}
async function init({description,portable}){
  avc=prepareAVC(description);
  if(portable||!self.VideoDecoder)return software('WebCodecs unavailable');
  try{
    const config={codec:'avc1.640032',description:avc.description,optimizeForLatency:true,
      hardwareAcceleration:'prefer-software'};
    if(!(await VideoDecoder.isConfigSupported(config)).supported)return software('AVC unavailable');
    decoder=new VideoDecoder({output,error:e=>enqueue(()=>software(e))});
    decoder.configure(config);
  }catch(e){return software(e);}
}
self.onmessage=({data:item})=>{
  if(item.trim!==undefined){
    // Future forward playback rebuilds checkpoints beyond the resting anchor.
    for(const [index,mark] of marks)if(index>item.trim){
      markBytes-=mark.buffer.byteLength;
      marks.delete(index);
    }
    free.length=0;
    postMessage({...storage(),markBytes});
    return;
  }
  if(item.recycle){recycle(item.recycle);return;}
  if(item.description){enqueue(()=>init(item));return;}
  enqueue(async()=>{
    const {n,start,id,video}=item;
    if(video)samples[n]=video;
    pending.set(id,item);
    if(fallback)return softFrame(item);
    // Some hardware backends accept I_PCM but silently return wrong references.
    // Decode the restart in software before exposing any of that block to WebGL.
    if(start && n===start && format==='NV12')return software('NV12 restart');
    try{
      if(pending.size===1)arm();
      decoder.decode(new EncodedVideoChunk({type:n===start?'key':'delta',timestamp:id*41667,data:unit(item)}));
      // A block's tail may otherwise remain inside a hardware reorder queue.
      if(item.end)decoder.flush().catch(e=>enqueue(()=>software(e)));
    }catch(e){await software(e);}
  });
};
