'use strict';
const $=id=>document.getElementById(id), now=()=>performance.now();
const round=n=>Math.round(n*100)/100;
let runs=[],order=0,manifest=null;
const status=t=>{$('status').textContent=t;};
function describe(a){if(!a.length)return {n:0};const s=a.slice().sort((a,b)=>a-b),p=x=>round(s[Math.ceil(x*s.length)-1]);return {n:a.length,p50:p(.5),p95:p(.95),max:round(s.at(-1)),sum:round(a.reduce((a,b)=>a+b,0))};}
const file=(p,k)=>p+String(k).padStart(2,'0')+'.bin';
async function load(url){const response=await fetch(url);if(!response.ok)throw Error(url+': HTTP '+response.status);return await response.arrayBuffer();}
async function download(files, title) {
  const started=now(),buf=new Array(files.length);
  let cursor=0,completed=0;
  await Promise.all(Array.from({length:3},async()=>{while(cursor<files.length){let i=cursor++;buf[i]=await load(files[i]);completed++;status(title+' · загрузка '+completed+'/'+files.length);}}));
  return {buf,bytes:buf.reduce((n,a)=>n+a.byteLength,0),ms:round(now()-started)};
}
async function gunzip(bytes){return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();}
function workerSession(){
  const worker=new Worker('decode.js');let serial=0,pending=null;
  worker.onmessage=e=>{
    if(!pending||e.data.id!==pending.id)return;
    const p=pending;pending=null;clearTimeout(p.timer);
    if(e.data.error)p.reject(Error(e.data.error));else p.resolve(e.data);
  };
  worker.onerror=e=>{if(pending){let p=pending;pending=null;clearTimeout(p.timer);p.reject(Error(e.message||'Worker error'));}};
  function request(data,transfer=[]){return new Promise((resolve,reject)=>{
    if(pending){reject(Error('Bad worker sequence'));return;}
    const id=++serial,timer=setTimeout(()=>{pending=null;reject(Error('Worker timeout'))},15000);
    pending={id,resolve,reject,timer};
    worker.postMessage({...data,id},transfer);
  });}
  return {request,recycle:out=>worker.postMessage({recycle:out},[out.buffer]),close:()=>worker.terminate()};
}
function packetViews(data,count){if(data.byteLength<16)throw Error('Packed page header');const header=new DataView(data);let offset=16;const arr=[];
  for(let j=0;j<4;j++){let n=header.getUint32(j*4,true);if(j<count){if(!n||offset+n>data.byteLength)throw Error('Packed page length');arr.push(new Uint8Array(data,offset,n));offset+=n;}else if(n)throw Error('Extra packed frame');}
  if(offset!==data.byteLength)throw Error('Trailing packed bytes');return arr;
}
async function codec(name){
  const packed=name==='ransWorker', count=manifest.groups, files=Array.from({length:count},(_,i)=>file(packed?'p':'../r1/g',i));
  if(packed)files.push('model.bin');
  const net=await download(files,name);let setup={totalMs:0},session=null;
  const frameCost=[],groupCost=[],requestCost=[],workerCost=[];let frames=0,bytes=0,peakDecodedBuffersBytes=0,tableBytes=0;
  const stride=manifest.stride;
  try{
    if(packed){
      const st=now();const model=await gunzip(net.buf.pop());const freq=new Uint16Array(model);
      if(freq.length!==239*256)throw Error('Model length mismatch');
      session=workerSession();const ready=await session.request({model:freq},[freq.buffer]);
      if(!ready.ready)throw Error('Worker setup failed');
      setup={totalMs:round(now()-st),workerTableMs:round(ready.workerMs)};tableBytes=239*4096*4;
    }
    const start=now();
    for(let k=0;k<count;k++){
      const n=Math.min(manifest.groupSize,manifest.frames-frames), g=now();let perGroup=0;
      if(!packed){
        const raw=await gunzip(net.buf[k]);
        if(raw.byteLength!==stride*n)throw Error('gzip raw length mismatch '+k);
        bytes+=raw.byteLength;peakDecodedBuffersBytes=Math.max(peakDecodedBuffersBytes,raw.byteLength);
        perGroup=now()-g;
        // A native gzip page contains up to four frames: normalized, not individually timed.
        for(let j=0;j<n;j++)frameCost.push(perGroup/n);
      }else{
        const packets=packetViews(net.buf[k],n);
        for(let j=0;j<n;j++){
          const t=now(), reply=await session.request({n:frames+j,packed:packets[j]});
          if(reply.n!==frames+j||!(reply.out instanceof Uint8Array)||reply.out.length!==stride)throw Error('Worker raw length/index mismatch');
          const wall=now()-t;requestCost.push(wall);workerCost.push(reply.workerMs);
          bytes+=reply.out.byteLength;peakDecodedBuffersBytes=Math.max(peakDecodedBuffersBytes,reply.out.byteLength);
          session.recycle(reply.out);
        }
        perGroup=now()-g;
        // Equivalent per-frame wall-time from an entire group, includes IPC.
        for(let j=0;j<n;j++)frameCost.push(perGroup/n);
      }
      groupCost.push(perGroup);frames+=n;
      net.buf[k]=null;
      if(k%4===0||k===count-1)status(name+' · декодирование '+frames+'/'+manifest.frames);
    }
    const total=now()-start;
    if(frames!==manifest.frames||bytes!==stride*manifest.frames)throw Error('Raw frame/byte totals mismatch');
    return {codec:name,frames,downloadBytes:net.bytes,downloadMs:net.ms,downloadMiBps:round(net.bytes/1048576*1000/Math.max(1,net.ms)),setup,
      decodeTotalMs:round(total),decodeFramesPerSecond:round(frames*1000/total),decodedBytes:bytes,
      groupWallMs:describe(groupCost),normalizedWallMsPerFrame:describe(frameCost),workerDecodeOnlyMsPerFrame:packed?describe(workerCost):null,workerRoundTripMsPerFrame:packed?describe(requestCost):null,
      peakDecodedBuffersBytes,workerTableBytes:tableBytes,
      workingSetNote:'at most one decoded gzip page or one recycled rANS output tracked; excludes browser internals, compressed cache and JS scratch'};
  }finally{if(session)session.close();}
}
function render(){
  const report={version:'maps-only-ab-1',capabilities:{worker:typeof Worker!=='undefined',gzip:typeof DecompressionStream!=='undefined'},source:{frames:manifest?.frames,stride:manifest?.stride,originalGzipBytes:manifest?.originalGzipBytes,packedBytes:manifest?.packedBytes},runs,
    notes:'Download durations are observed (HTTP cache may be warm). gzip is native DecompressionStream wall time per page, normalized per frame. Worker timing is wall elapsed around unpackMap only, not CPU counters. Sequential decoding with buffer recycle; no video or GPU; throughput does NOT prove concurrent animation smoothness. Local offline SHA256 parity is checked against the gzip maps; browser checks frame count and byte lengths.'};
  $('report').value=JSON.stringify(report,null,2);$('copy').disabled=false;
  $('summary').hidden=false;
  $('summary').textContent=runs.map((r,i)=>{
    const lines=[(i+1)+'. '+r.order.join(' → ')];
    for(const c of r.tests)lines.push(c.codec+': '+(c.downloadBytes/1e6).toFixed(2)+' MB, сеть '+c.downloadMs+' ms, декод '+c.decodeTotalMs+' ms, '+c.decodeFramesPerSecond+' карт/с. p95 '+c.normalizedWallMsPerFrame.p95+' ms/карту.');
    if(r.errors.length)lines.push('Ошибка: '+r.errors.join(', '));
    return lines.join('\n');
  }).join('\n\n');
}
$('run').onclick=async()=>{
  $('run').disabled=true;
  const r={order:order++%2?['ransWorker','gzip']:['gzip','ransWorker'],tests:[],errors:[]};
  runs.push(r);
  try{
    if(typeof DecompressionStream==='undefined')throw Error('DecompressionStream unavailable');
    if(!manifest)manifest=await (await fetch('manifest.json')).json();
    for(const name of r.order)r.tests.push(await codec(name));
    status('Готово. Можно скопировать JSON или повторить тест.');
  }catch(e){r.errors.push(String(e));status('Ошибка: '+e.message);}
  finally{$('run').disabled=false;render();}
};
$('copy').onclick=async()=>{const area=$('report');try{await navigator.clipboard.writeText(area.value);status('JSON скопирован.');}
catch{area.hidden=false;area.select();try{document.execCommand('copy');status('JSON выделен.');}catch{status('Скопируй выделенный JSON вручную.');}}};
