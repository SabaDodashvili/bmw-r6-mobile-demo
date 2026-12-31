'use strict';
// Overlap opening transfers with GPU initialization. Preload links can issue
// duplicate fetches in WebKit, so consume these exact promises once.
const startup=new Map(['front.bin','start.bin'].map((name,index)=>{
  const task=fetch(name,{priority:index?'auto':'high'});
  task.catch(()=>{});
  return [name,task];
}));
const $=s=>document.getElementById(s),gl=$('screen').getContext('webgl2',{alpha:false,depth:false,antialias:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});
const buttons=[...document.querySelectorAll('[data-n]')], logs=[], errors=[];
let materialProgram, M, U, S, G, tex=[], f=0, moving=false, currentMap=-1, ready=false;
function fail(e){
  console.error(e);
  errors.push(String(e));
  $('msg').textContent='Ошибка загрузки. '+e.message+' ';
  const retry=document.createElement('button');
  retry.textContent='Открыть заново';
  retry.onclick=()=>location.reload();
  $('msg').append(retry);
}
async function waitForPose(task){
  // A missing worker response or stalled connection must not freeze navigation forever.
  let timer;
  try{
    return await Promise.race([task,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Проверьте соединение и поддержку WebCodecs.')),15000);
    })]);
  }finally{clearTimeout(timer);}
}
function shader(type,s){let sh=gl.createShader(type);gl.shaderSource(sh,s);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));return sh;}
function initGL(ss){if(!gl)throw Error('Для этой HD-проверки нужен WebGL 2');let pr=gl.createProgram();
 let v='#version 300 es\n'+ss[0].replace('attribute vec2','in vec2').replace('varying vec2','out vec2');
 ss[1]=ss[1].replace('varying vec2 uv;','varying vec2 vu; uniform vec4 viewRect;').replace('void main(){','void main(){vec2 uv=viewRect.xy+vu*viewRect.zw;');v=v.replaceAll('uv','vu');let fs='#version 300 es\n'+ss[1].replace('varying vec2 vu;','in vec2 vu; out vec4 fragColor;').replaceAll('texture2D(','texture(').replaceAll('gl_FragColor','fragColor');
 gl.attachShader(pr,shader(gl.VERTEX_SHADER,v));gl.attachShader(pr,shader(gl.FRAGMENT_SHADER,fs));gl.linkProgram(pr);if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(pr));gl.useProgram(pr);
 let b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);let pos=gl.getAttribLocation(pr,'pos');gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
 U=Object.fromEntries('shot maskMap fieldMap viewRect videoSize cropOrigin cropSize maskAtlas fieldAtlas maskTile fieldTile tileSlot maskGutter fieldGutter guideOffsetY finish metal stock color'.split(' ').map(n=>[n,gl.getUniformLocation(pr,n)]));
 let [x,y,w,h]=M.roi;S=w*h*2;G=w*h*6/16;
 for (const [n,a,b] of [['videoSize',1920,1080],['cropOrigin',x,y],['cropSize',w,h],['maskAtlas',w,h],['fieldAtlas',w/4,h/2],['maskTile',w,h],['fieldTile',w/4,h/4],['tileSlot',0,0]])gl.uniform2f(U[n],a,b);
 for(const [n,v] of [['maskGutter',0],['fieldGutter',0],['guideOffsetY',h/4]])gl.uniform1f(U[n],v);
 gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
 for(const [i,n,internal,W,H] of [[0,'shot',gl.RGBA8,1920,1080],[1,'maskMap',gl.RG8,w,h],[2,'fieldMap',gl.RGB8,w/4,h/2]]){gl.uniform1i(U[n],i);tex[i]=gl.createTexture();gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,tex[i]);gl.texStorage2D(gl.TEXTURE_2D,1,internal,W,H);for(const a of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,a,gl.LINEAR);for(const a of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,a,gl.CLAMP_TO_EDGE);}
 materialProgram=pr;initConversion();viewport();}
// WebKit's software presentation path can spend an extra refresh rescaling a
// large canvas. Keep the full material result and let GL do the final resize.
let outputTarget, outputBuffer, renderWidth, renderHeight, resizedDisplay;
function viewport(){
  const c=$('screen'), [x,y,w,h]=$('full').checked?[0,0,1920,1080]:M.crop;
  const box=$('stage').getBoundingClientRect(), dpr=devicePixelRatio||1;
  const dw=Math.round(box.width*dpr),dh=Math.round(box.height*dpr);
  const fit=!window.VideoDecoder && dw>0 && dh>0 && dw<w && dh<h;
  if(fit){
    const allocate=!outputTarget || w!==renderWidth || h!==renderHeight;
    if(!outputTarget){
      outputTarget=gl.createFramebuffer();
      outputBuffer=gl.createRenderbuffer();
    }
    if(allocate){
      gl.bindFramebuffer(gl.FRAMEBUFFER,outputTarget);
      gl.bindRenderbuffer(gl.RENDERBUFFER,outputBuffer);
      gl.renderbufferStorage(gl.RENDERBUFFER,gl.RGBA8,w,h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,outputBuffer);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Material framebuffer');
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    }
  }else if(outputTarget){
    gl.deleteFramebuffer(outputTarget);
    gl.deleteRenderbuffer(outputBuffer);
    outputTarget=outputBuffer=null;
  }
  renderWidth=w;renderHeight=h;
  const backingWidth=fit?dw:w,backingHeight=fit?dh:h;
  if(c.width!==backingWidth || c.height!==backingHeight){
    // WebKit can stop compositing a live WebGL canvas after a backing resize,
    // even though readPixels still returns the correct car. Only in that case
    // use a 1:1 display copy. No extra canvas on the normal fixed-size path.
    if(ready&&!window.VideoDecoder&&!resizedDisplay){
      const display=document.createElement('canvas');
      c.after(display);
      resizedDisplay=display.getContext('2d',{alpha:false});
      if(resizedDisplay)c.hidden=true;
      else display.remove();
    }
    if(c.width!==backingWidth)c.width=backingWidth;
    if(c.height!==backingHeight)c.height=backingHeight;
    if(resizedDisplay){
      resizedDisplay.canvas.width=backingWidth;
      resizedDisplay.canvas.height=backingHeight;
    }
  }
  c.style.width=fit?dw/dpr+'px':'';
  c.style.height=fit?dh/dpr+'px':'';
  if(resizedDisplay)resizedDisplay.canvas.style.cssText=c.style.cssText;
  gl.viewport(0,0,w,h);
  gl.uniform4f(U.viewRect,x/1920,y/1080,w/1920,h/1080);
}
if(!window.VideoDecoder && window.ResizeObserver){
  new ResizeObserver(()=>{if(ready){viewport();paint();}}).observe($('stage'));
}
function paint(){const hex=$('picker').value;let c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
 gl.uniform3fv(U.color,c);gl.uniform1f(U.finish,+$('finish').value);gl.uniform1f(U.metal,+$('metal').checked);gl.uniform1f(U.stock,+$('stock').checked);
 if(outputTarget)gl.bindFramebuffer(gl.FRAMEBUFFER,outputTarget);
 gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
 if(outputTarget){
   gl.bindFramebuffer(gl.FRAMEBUFFER,null);
 }
 if(!staging)present();
}
let staging=false;
function present(){
 if(outputTarget){
   gl.bindFramebuffer(gl.READ_FRAMEBUFFER,outputTarget);
   gl.blitFramebuffer(0,0,renderWidth,renderHeight,0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.COLOR_BUFFER_BIT,gl.LINEAR);
   gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);
 }
 if(resizedDisplay)resizedDisplay.drawImage(gl.canvas,0,0);
}


// AVC samples are I420. Reproduce the integer BT.709 expansion used to make R3's
// PNGs, including the separate floors on both green terms. The material shader
// still reads the identical RGBA8 texture with its original filtering.
let convertProgram, sourceTexture, destination, emptyVAO;
function initConversion(){
  convertProgram=gl.createProgram();
  const vertex=`#version 300 es
    void main(){
      vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      gl_Position=vec4(p*2.-1.,0.,1.);
    }`;
  const fragment=`#version 300 es
    precision highp float;
    precision highp int;
    uniform highp usampler2D planes;
    out vec4 color;
    int sampleAt(int i){return int(texelFetch(planes,ivec2(i%1920,i/1920),0).r);}
    void main(){
      ivec2 p=ivec2(gl_FragCoord.xy);
      int off=(p.y>>1)*960+(p.x>>1);
      int y=((int(texelFetch(planes,p,0).r)-16)*9539)>>13;
      int u=sampleAt(2088960+off)-128;
      int v=sampleAt(2611200+off)-128;
      ivec3 rgb=ivec3(y)+ivec3((14686*v)>>13,((-1747*u)>>13)+((-4366*v)>>13),(17305*u)>>13);
      color=vec4(vec3(clamp(rgb,ivec3(0),ivec3(255)))/255.,1.);
    }`;
  gl.attachShader(convertProgram,shader(gl.VERTEX_SHADER,vertex));
  gl.attachShader(convertProgram,shader(gl.FRAGMENT_SHADER,fragment));
  gl.linkProgram(convertProgram);
  if(!gl.getProgramParameter(convertProgram,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(convertProgram));
  emptyVAO=gl.createVertexArray();
  gl.useProgram(convertProgram);
  gl.activeTexture(gl.TEXTURE3);
  sourceTexture=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,sourceTexture);
  gl.texStorage2D(gl.TEXTURE_2D,1,gl.R8UI,1920,1632);
  for(const pname of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,pname,gl.NEAREST);
  gl.uniform1i(gl.getUniformLocation(convertProgram,'planes'),3);
  destination=gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER,destination);
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex[0],0);
  if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('RGB framebuffer');
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.useProgram(materialProgram);
}
function convert(yuv){
  gl.activeTexture(gl.TEXTURE3);
  gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,1920,1632,gl.RED_INTEGER,gl.UNSIGNED_BYTE,yuv);
  gl.useProgram(convertProgram);
  gl.bindVertexArray(emptyVAO);
  gl.bindFramebuffer(gl.FRAMEBUFFER,destination);
  gl.viewport(0,0,1920,1080);
  gl.drawArrays(gl.TRIANGLES,0,3);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.bindVertexArray(null);
  gl.useProgram(materialProgram);
  gl.viewport(0,0,renderWidth,renderHeight);
}
function draw(n,im,data){
  const [,,w,h]=M.roi;
  convert(im);
  gl.activeTexture(gl.TEXTURE1);
  gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RG,gl.UNSIGNED_BYTE,data,0);
  gl.activeTexture(gl.TEXTURE2);
  gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w/4,h/2,gl.RGB,gl.UNSIGNED_BYTE,data,S);
  if(!staging)f=currentMap=n;
  paint();
}
function swatch(v){if(!/^#[0-9a-f]{6}$/i.test(v))return;document.documentElement.style.setProperty('--picked',v);$('picker').value=v;$('hex').value=v.toUpperCase();$('stock').checked=false;if(ready)paint();}
$('picker').oninput=e=>swatch(e.target.value);$('hex').oninput=e=>swatch(e.target.value);$('hex').onblur=()=>$('hex').value=$('picker').value.toUpperCase();document.querySelectorAll('[data-c]').forEach(b=>b.onclick=()=>swatch(b.dataset.c));['finish','metal','stock'].forEach(n=>$(n).oninput=()=>{if(ready)paint()});$('full').onchange=()=>{if(ready){viewport();paint();}};

async function fetchAsset(name,priority='auto'){
  const task=startup.get(name)||fetch(name,{priority});
  startup.delete(name);
  const res=await task;
  if(!res.ok)throw Error(name+' HTTP '+res.status);
  return res;
}
function deferred(){
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  promise.catch(()=>{}); // A speculative load is only required when its pose is selected.
  return {promise,resolve,reject};
}
const records=Array.from({length:97},deferred), requested=new Set();
let downloaded=0, available=-1, deliveryMs=0;
const openingTransfer={};
function measureDelivery(sample,bytes){
  // Estimate delivery time for one average record, excluding idle time between parts.
  const now=performance.now();
  if(!sample.start){sample.start=now;sample.bytes=0;return;}
  sample.bytes+=bytes;
  if(sample.bytes>=430000)deliveryMs=125000*(now-sample.start)/sample.bytes;
}
async function readPart([name,lo,hi],retry=true){
  if(requested.has(name))return;
  requested.add(name);
  try{
    const resp=await fetchAsset(name+'.bin',name==='front'?'high':name==='rear'?'low':'auto');
    const reader=resp.body.getReader();
    const transfer=lo<6?openingTransfer:{};
    let chunk=new Uint8Array(0);
    // Stream one complete frame at a time, including on static hosts without Content-Length.
    async function read(size){
      if(!size || size>1500000)throw Error('Размер данных '+name);
      const out=new Uint8Array(size);
      for(let i=0;i<size;){
        if(!chunk.length){
          const {value,done}=await reader.read();
          if(done)throw Error('Неполный файл '+name);
          chunk=value;downloaded+=value.length;
          measureDelivery(transfer,value.length);
        }
        const len=Math.min(chunk.length,size-i);
        out.set(chunk.subarray(0,len),i);
        i+=len;chunk=chunk.subarray(len);
      }
      return out;
    }
    async function pair(){
      const head=new DataView((await read(8)).buffer);
      return [await read(head.getUint32(0,true)),await read(head.getUint32(4,true))];
    }
    if(!lo){
      const [description,model]=await pair();
      if(blocks)blocks.init(description);
      else videoWorker.postMessage({description});
      const stream=new Blob([model]).stream().pipeThrough(new DecompressionStream('gzip'));
      const freqs=new Uint16Array(await new Response(stream).arrayBuffer());
      for(const w of workers)w.postMessage({model:freqs});
    }
    for(let n=lo;n<=hi;n++){
      const [video,packed]=await pair();
      records[n].resolve({n,video,packed});
      records[n].loaded=true;
      while(records[available+1]?.loaded)available++;
    }
    reader.releaseLock();
  }catch(e){
    // Already fulfilled records are immutable. After a transient failure, retry only
    // this part and complete the remaining promises without disturbing visible poses.
    if(retry){
      requested.delete(name);
      return readPart([name,lo,hi],false);
    }
    for(let n=lo;n<=hi;n++)records[n].reject(e);
  }
}
function warm(to){
  if(!M)return;
  // A cold full turn must spend its bandwidth on the next record first.
  // Start the second half just before Side to hide the next round trip.
  for(const part of M.parts){
    if(part[1]>Math.max(5,to))break;
    if(part[0]==='rear')records[53].promise.then(()=>readPart(part),()=>{});
    else readPart(part);
  }
}

// Without native AVC, two small decoders can work on independent sections.
// Keep the input units for replay. Only the WebKit fallback requests extra keys.
function parallelVideo(){
  const lanes=[], snapshots=new Map(), keys=new Map();
  let description, recycleTo=0,reverseStart=0,idleTimer;
  // Fetch the worker scripts while the renderer and opening record load.
  const firstWorker=new Worker('blocks.js');
  const code=fetchAsset('openh264.wasm','high').then(res=>res.arrayBuffer()).then(async binary=>{
    // Lower only the initial linear-memory reservation in the pinned binary.
    // Two 35.5 MiB instances share compiled code. Memory growth remains available.
    const memory=new Uint8Array(binary,778,7);
    if(memory.join()!=='1,1,128,8,128,128,2')throw Error('Unexpected decoder build');
    memory[2]=184;memory[3]=4;
    return WebAssembly.compile(binary);
  });
  code.catch(()=>{});
  function channel(index){
    if(lanes[index])return lanes[index];
    const worker=index?new Worker('blocks.js'):firstWorker;
    const lane=lanes[index]={worker,base:-1,through:-1,heap:0,spare:0,order:code.then(module=>
      worker.postMessage({module,description}))};
    lane.order.catch(stopVideo);
    worker.onerror=e=>stopVideo(e.message);
    worker.onmessage=({data})=>{
      if(data.error)return stopVideo(data.error);
      lane.spare=data.spare;
      recycledBytes=lanes.reduce((s,l)=>s+l.spare,0);
      if(!data.bytes)return;
      const {n,id,bytes}=data;
      lane.heap=data.heap;
      layout='OpenH264';
      const entry=images.get(n);
      if(!entry||entry.id!==id)return recycle(bytes);
      if(n===0 || (n%24===12&&n<=60))snapshots.set(n,bytes);
      entry.bytes=bytes;
      entry.resolve(bytes);
      measure();
    };
    return lane;
  }
  function measure(){
    markBytes=0;
    for(const [n,buf] of snapshots)if(images.get(n)?.bytes!==buf)markBytes+=buf.byteLength;
  }
  function key(n){
    if(!keys.has(n)){
      const load=()=>fetchAsset('key'+n+'.bin','low').then(r=>r.arrayBuffer());
      const task=load().catch(load);
      task.catch(()=>{});
      keys.set(n,task);
    }
    return keys.get(n);
  }
  function submit(index,start,until){
    const lane=channel(index);
    if(lane.base!==start){
      lane.base=start;lane.through=start-1;
    }
    while(lane.through<until){
      const n=++lane.through,id=++videoID;
      const raw=n===start?snapshots.get(n):null;
      if(!images.has(n)&&raw)images.set(n,{bytes:raw,promise:Promise.resolve(raw)});
      const send=!images.has(n);
      if(send)images.set(n,{...deferred(),id});
      const item=images.get(n);
      lane.order=lane.order.then(async()=>{
        const packed=n===start&&n&&!raw?await key(n):null;
        const video=(await records[n].promise).video;
        lane.worker.postMessage({n,id,start,raw,packed,video,send});
      }).catch(e=>{item.reject?.(e);stopVideo(e);});
    }
    peakImages=Math.max(peakImages,images.size);
  }
  function begin(from,to){
    clearTimeout(idleTimer);
    // A lane primed during the preceding approach can continue without an IDR.
    reverseStart=from;
    for(const lane of lanes){
      if(to<from && lane.base===from-24 && lane.through===from-(from===48?24:22))continue;
      if(to>from && lane.base===from && lane.through===from+5)continue;
      lane.base=-1;
    }
    if(to>from){
      channel(1);
      key(from+24);
      if(to>=48&&from<48)key(48);
      if(to===96)key(72);
    }
  }
  function plan(from,to){
    if(to>from){
      // Re-decode the original IDR on the way back instead of pinning 3 MiB.
      if(from>=1)snapshots.delete(0);
      for(const n of images.keys())if(n<=from&&n<to-12 && !(to===96&&from>85&&n>=72&&n<=74))retire(n);
      const end=Math.min(to===48?53:96,from+14);
      for(let base=Math.min(72,Math.floor(from/24)*24);base<=end&&base<=72;base+=24)
        submit((base/24)%2,base,Math.min(end,base===72?96:base+23));
      if(to===96&&from===85)submit(0,72,74);
    }else{
      for(const n of images.keys())if(n>=from&&n>to+5){
        snapshots.delete(n);retire(n);
      }
      const boundary=Math.ceil(from/12)*12;
      // Reconstruct each block in ascending order before reading it backwards.
      for(let base=boundary-24;base>=Math.max(0,to-12)&&from-base<=36;base-=12){
        // f0 uses the original large IDR. Wait until the previous use of
        // this lane is finished, before starting it at f35 below.
        if(!base&&from>35)continue;
        const lead=base+30-from;
        const lane=((base/12)%2)^(reverseStart===48?1:0);
        // Keep the second decoder working even when the first is late.
        // Limit speculative work by the number of live planes, including
        // snapshots. Required poses always take priority over that limit.
        const required=lead<0?0:Math.min(11,Math.floor(lead*.7));
        let live=snapshots.size;
        for(const [i,entry] of images)if(entry.bytes&&!snapshots.has(i))live++;
        const room=Math.max(0,19-live);
        const through=lanes[lane].base===base?lanes[lane].through-base:-1;
        const ahead=Math.min(11,Math.floor((lead+6)*.64)+1,through+Math.min(2,room));
        const count=Math.max(required,ahead);
        submit(lane,base,base+count);
      }
      if(!to&&from===35)submit(reverseStart===48?1:0,0,0);
    }
    measure();
  }
  function trim(n){
    for(const lane of lanes)lane.worker.postMessage({trim:true});
    for(const k of snapshots.keys())if(k>n)snapshots.delete(k);
    measure();
    if(n===48){
      lanes[1].base=-1;
      submit(1,24,24);
    }else if(!n){
      lanes[0].base=-1;
      submit(0,0,5);
      // Front only needs the primed first decoder. Keep the second one for
      // immediate repeats, then release its whole heap during a longer pause.
      idleTimer=setTimeout(()=>{
        if(moving||f!==0||lanes.length<2)return;
        lanes.pop().worker.terminate();
        recycledBytes=lanes[0].spare;
      },4000);
    }
    measure();
  }
  return {
    init(d){description=d;fallbackReason='WebCodecs unavailable';channel(0);},
    open(){submit(0,0,5);},warm(){channel(1);},begin,plan,trim,
    recycle(bytes){
      for(const saved of snapshots.values())if(saved===bytes)return;
      // When approaching an anchor the previous block is still live. Do not
      // keep redundant spares while the backward window fills.
      if(images.size*bytes.length+markBytes+recycledBytes>=18*bytes.length)return;
      const lane=lanes[recycleTo++%lanes.length];
      lane.worker.postMessage({recycle:bytes},[bytes.buffer]);
    },
    heap:()=>lanes.reduce((sum,l)=>sum+l.heap,0)
  };
}

const images=new Map();
const blocks=window.VideoDecoder?null:parallelVideo();
const videoWorker=blocks?null:new Worker('video.js');
let peakImages=0, videoID=0, head=0, next=0, chain=Promise.resolve();
let layout='', markBytes=0, fallbackReason='', recycledBytes=0, scratchBytes=0;
function stopVideo(e){
  for(const item of images.values())item.reject?.(Error(e));
}
if(videoWorker)videoWorker.onerror=e=>stopVideo(e.message);
if(videoWorker)videoWorker.onmessage=({data})=>{
  if(data.error)return stopVideo(data.error);
  if(data.fallback){fallbackReason=data.fallback;return;}
  if(data.recycledBytes!==undefined){
    if(data.markBytes!==undefined)markBytes=data.markBytes;
    recycledBytes=data.recycledBytes;scratchBytes=data.scratchBytes;
    if(!data.bytes)return;
  }
  const {id,n,bytes}=data;
  layout=data.format;markBytes=data.markBytes;
  const entry=images.get(n);
  if(!entry||id!==entry.id)return recycle(bytes);
  entry.bytes=bytes;
  entry.resolve(bytes);
};
function recycle(bytes){
  if(blocks)return blocks.recycle(bytes);
  videoWorker.postMessage({recycle:bytes},[bytes.buffer]);
}
function retire(n){
  const item=images.get(n);
  if(!item)return;
  images.delete(n);
  if(item.bytes)recycle(item.bytes);
}
function resetVideo(start){
  head=next=start;
}
function feed(limit,end=-1){
  while(next<=limit){
    const n=next++,id=++videoID,start=head,send=!images.has(n);
    if(send)images.set(n,{...deferred(),id});
    const entry=images.get(n);
    chain=chain.then(async()=>{
      const sample=(await records[n].promise).video;
      const video=sample.byteLength?sample:null;
      videoWorker.postMessage({n,id,video,send,start,end:n===end},video?[video.buffer]:[]);
    }).catch(e=>entry.reject(e));
  }
  peakImages=Math.max(peakImages,images.size);
}
function planVideo(from,to){
  if(blocks)return blocks.plan(from,to);
  if(to>from){
    // Only the last block of the chosen route must be ready for an immediate reversal.
    for(const n of images.keys())if(n<from && n<to-12)retire(n);
    feed(Math.min(to===48?51:96,from+7),to===48?51:96);
  }else{
    // While displaying one block backwards, fill the preceding one in forward
    // order. The IDR at its start contains the original coded padding as well.
    for(const n of images.keys())if(n>=from && n>to+REST)retire(n);
    const boundary=Math.ceil(from/12)*12, base=boundary-24;
    if(base>=0){
      if(from===boundary)resetVideo(base);
      feed(Math.min(base+11,base+3+boundary-from),base+11);
    }
  }
}

const frames=new Map(), jobs=new Map();
let requestID=0;
const workers=Array.from({length:blocks?1:2},()=>{
  const worker=new Worker('decode.js');
  worker.onmessage=({data:{id,n,error,out}})=>{
    const item=jobs.get(id);
    if(!item)return;
    jobs.delete(id);
    if(error||n!==item.n||out.length!==S+G)item.reject(Error(error||'Неверная карта '+n));
    else item.resolve(out);
  };
  worker.onerror=e=>{
    for(const [id,item] of jobs)if(item.worker===worker){
      jobs.delete(id);item.reject(Error(e.message));
    }
  };
  return worker;
});
function frame(n){
  if(!frames.has(n)){
    const worker=workers[n%workers.length],entry={n,worker},image=images.get(n);
    if(!image)throw Error('Нет кадра '+n);
    const material=records[n].promise.then(({packed})=>new Promise((resolve,reject)=>{
      const id=++requestID;
      jobs.set(id,{n,worker,resolve,reject});
      worker.postMessage({id,n,packed});
    }));
    entry.promise=Promise.all([image.promise,material]).then(([im,map])=>{
      entry.im=im;entry.map=map;
      return entry;
    });
    entry.promise.catch(()=>{});
    frames.set(n,entry);
  }
  return frames.get(n);
}
const AHEAD=blocks?3:5, REST=3;
function windowFor(from,to){
  if(from!==to)planVideo(from,to);
  else for(const n of images.keys()){
    if(blocks && from===96 && n>=72 && n<=74)continue;
    if((n===from&&ready) || n<from-12 || n>from+5)retire(n);
  }
  const dir=Math.sign(to-from), wanted=new Set();
  if(dir){
    const distance=Math.abs(to-from);
    for(let j=1;j<=Math.min(AHEAD,distance);++j)wanted.add(from+j*dir);
    if(distance<=REST)for(let j=1;j<=REST;++j)wanted.add(to-dir*j);
    if(to===48 && distance<AHEAD){
      for(let j=1;j<=REST && wanted.size<AHEAD;++j)wanted.add(to+dir*j);
    }
  }else{
    for(let j=1;j<=REST;++j){
      if(from+j<=96)wanted.add(from+j);
      if(from-j>=0)wanted.add(from-j);
    }
  }
  for(const [n,entry] of frames)if(!wanted.has(n)){
    if(entry.map)entry.worker.postMessage({recycle:entry.map},[entry.map.buffer]);
    frames.delete(n);
  }
  for(const n of wanted)frame(n);
}
function selectPose(n) {
  for(const b of buttons){
    const selected = +b.dataset.n===n;
    b.classList.toggle('active',selected);
    b.setAttribute('aria-pressed',String(selected));
  }
}
async function showPose(n){
  const entry=await frame(n).promise;
  draw(n,entry.im,entry.map);
  selectPose(n);
}
const tick=()=>new Promise(requestAnimationFrame);
function interval(step,remaining,speed){
  if(speed===1) return 1000/24;
  const nominal=1000/(24*speed);
  if(blocks && speed===2){
    // Spread the ease over several ticks without requesting a long final hold.
    if(step<=5)return nominal+[0,10,9,7,5,3][step];
    if(remaining>=0 && remaining<5)return nominal+[10,9,7,5,3][remaining];
    return nominal;
  }
  // Ease only at route boundaries. A full turn passes Side at normal speed.
  if(remaining>=0 && remaining<5) return nominal+[30,20,12,6,2][remaining];
  if(step<=4) return nominal+[0,19,11,6,2][step];
  return nominal;
}
async function go(to){
  if(!ready || moving || f===to || ![0,48,96].includes(to)) return false;
  const clicked=performance.now(),from=f,dir=Math.sign(to-from);
  const speed=+$('speed').value, count=Math.abs(to-from);
  moving=true;
  $('speed').disabled=true;
  buttons.forEach(b=>b.disabled=true);
  $('msg').textContent='Поворот…';
  $('stats').textContent='';
  const timeline=[{n:from,t:0,src:'start'}];
  try{
    warm(to);
    if(blocks)blocks.begin(from,to);
    else if(to>from && !(from===0&&next===6))resetVideo(from);
    windowFor(from,to);
    const start=performance.now();
    let due=0, peak=0, pendingAtPreviousFrame=0, extra=0;
    const nominal=1000/(24*speed);
    for(let j=1;j<=count;++j){
      const n=from+dir*j,entry=frame(n);
      const late=!entry.map;
      if(late){
        ++pendingAtPreviousFrame;
        await waitForPose(entry.promise);
      }
      // A delayed decode stretches the clock. Never skip a pose to catch up.
      const staged=!!outputTarget;
      if(staged){
        // Let WebKit composite the previous canvas before queuing new GL work.
        if(j>1&&!late)await new Promise(r=>setTimeout(r,0));
        staging=true;
        draw(n,entry.im,entry.map);
      }
      let now=await tick();
      while(now<due-7) now=await tick();
      const before=performance.now();
      if(staged){staging=false;present();f=currentMap=n;}
      else draw(n,entry.im,entry.map);
      const t=performance.now();
      timeline.push({n:f,map:currentMap,t:Math.round(t-start),src:'exact',uploadMs:+(t-before).toFixed(2),vsync:Math.round(now-start)});
      // Keep a small lead on slow first visits. Cached routes retain R3's clock.
      // The first changed pose is never held back for buffering.
      if(dir>0 && count-j>5){
        const lead=available-n;
        // GPU initialization sometimes inflates the initial transfer estimate.
        // Ease out immediately and ignore old estimates once the queue is full.
        const slow=j>1 && available<to && deliveryMs>nominal*1.07;
        const correction=Math.max(.6,Math.min(1.2,1+(4-lead)*.06));
        const target=slow?Math.max(0,Math.min(160,deliveryMs*correction)-nominal):0;
        extra=lead>7?0:extra+(target-extra)*(j===2?1:.28);
      }
      const clock=blocks?Math.max(now-84,due||now):now-due>14?now:due;
      due=clock+interval(j,count-j-1,speed)+extra;
      peak=Math.max(peak,frames.size);
      if(j<count) windowFor(n,to);
    }
    // The displayed frame already is the approved anchor, with its original texture and uniforms.
    selectPose(to);
    const ms=Math.round(performance.now()-start);
    const submitted=new Set(timeline.map(x=>x.n)).size;
    const info={from,to,speed,target:count+1,submitted,skipped:count+1-submitted,
      mapMisses:timeline.slice(1).filter(x=>x.map!==x.n).length,ms,
      setupMs:Math.round(start-clicked),peakMaps:peak,peakImages,downloaded,pendingAtPreviousFrame,
      finish:$('finish').value,color:$('picker').value,metal:$('metal').checked,timeline,
      lastIndices:timeline.slice(-8).map(x=>x.n),
      orderedApproach:timeline.slice(-7).every((x,i)=>x.n===to-dir*(6-i))};
    logs.push(info);
    if(logs.length>30)logs.shift();
    // Count time to the first changed draw, not just work before the first animation callback.
    info.firstMs=info.setupMs+timeline[1].t;
    info.totalMs=info.setupMs+info.ms;
    const seconds=(info.totalMs/1000).toFixed(2).replace('.',',');
    $('stats').textContent=info.submitted+'/'+info.target+' кадров · старт '+info.firstMs+' мс · всего '+seconds+' с';
    $('msg').textContent='Готово · кадр '+to;
    return info;
  }catch(e){
    fail(e);
    return false;
  }finally{
    staging=false;
    if(f===to){
      windowFor(f,f);
      if(blocks)blocks.trim(f);
      else videoWorker.postMessage({trim:f});
      if(!blocks&&!f){
        // Re-prime the expensive first IDR during idle time for rapid repeat turns.
        resetVideo(0);
        feed(5);
      }
    }
    moving=false;$('speed').disabled=false;buttons.forEach(b=>b.disabled=f!==to);
  }
}
buttons.forEach(b=>{
  b.disabled=true;
  const n=+b.dataset.n;
  b.onclick=()=>go(n);
  for(const event of ['pointerenter','focus','touchstart'])b.addEventListener(event,()=>warm(n),{passive:true});
});
window.review={go,logs,errors,state:()=>({ready,f,moving,currentMap,downloaded,markBytes,recycledBytes,scratchBytes,wasmBytes:blocks?.heap()||0,layout,fallbackReason,images:images.size,peakImages,window:frames.size,
  glerr:gl?.getError(),gpu:gl?.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL||gl.RENDERER)})};
(async()=>{
  const json=async name=>(await fetchAsset(name)).json();
  const [m,ss]=await waitForPose(Promise.all([json('meta.json'),json('shader.json')]));
  M=m;warm(0);initGL(ss);
  await waitForPose(records[0].promise);
  if(blocks)blocks.open();
  else {resetVideo(0);feed(5);}
  const opening=showPose(0);
  for(let i=1;i<=REST;i++)frame(i);
  await waitForPose(opening);
  windowFor(0,0);
  ready=true;buttons.forEach(b=>b.disabled=false);
  if(blocks){
    setTimeout(()=>blocks.warm(),0);
    // Some first composites discard the canvas while the stage is laid out.
    // Reuse the approved front texture without delaying a real first tap.
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(!moving&&f===0)paint();
    }));
  }
  $('msg').textContent='Готово · выбери ракурс';
  if(new URLSearchParams(location.search).get('check')==='1'){
    const script=document.createElement('script');
    script.src='check.js';
    document.body.append(script);
  }
})().catch(fail);
