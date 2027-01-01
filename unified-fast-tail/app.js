'use strict';
const $=s=>document.getElementById(s),gl=$('screen').getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});
const buttons=[...document.querySelectorAll('[data-n]')], pack=new Map(),loads=new Map(),compressed=new Map(),fetches=new Map(),fetchQueue=[],anchors=new Map(),logs=[],errors=[];
let activeFetches=0,wanted=new Set([0]),routeKeys=null,mapFailure=null;
const compressedBytes=()=>[...compressed.values()].reduce((sum,b)=>sum+b.byteLength,0);
let M,U,S,G,tex=[],f=0,moving=false,currentSource=null,currentMap=-1,clock=0,flight=0,sourceID,startCost=0,ready=false;
const decodeLog=[],dist=a=>{if(!a.length)return {n:0};const s=[...a].sort((a,b)=>a-b);return {n:s.length,p50:+s[Math.floor((s.length-1)*.5)].toFixed(2),p95:+s[Math.floor((s.length-1)*.95)].toFixed(2),max:+s.at(-1).toFixed(2)}};let lastVideoUploadMs=0;
const wait=ms=>new Promise(r=>setTimeout(r,ms)),url=(i)=>'g'+String(i).padStart(2,'0')+'.bin';
const fail=e=>{console.error(e);errors.push(String(e));$('msg').textContent='Ошибка: '+e.message;};
async function bin(u,timeoutMs=20000){const ac=new AbortController(),timeout=setTimeout(()=>ac.abort(),timeoutMs);try{const r=await fetch(u,{signal:ac.signal});if(!r.ok)throw Error(u+': '+r.status);return await r.arrayBuffer()}finally{clearTimeout(timeout)}}
function pump(){while(activeFetches<3&&fetchQueue.length){const priority=routeKeys?fetchQueue.findIndex(j=>routeKeys.has(j.k)):-1;const job=fetchQueue.splice(priority<0?0:priority,1)[0];activeFetches++;bin(url(job.k)).then(b=>{compressed.set(job.k,b);job.resolve(b)},job.reject).finally(()=>{fetches.delete(job.k);activeFetches--;pump()});}}
function getCompressed(k){if(compressed.has(k))return Promise.resolve(compressed.get(k));if(fetches.has(k))return fetches.get(k);let resolve,reject;const p=new Promise((r,j)=>{resolve=r;reject=j});fetches.set(k,p);fetchQueue.push({k,resolve,reject});pump();return p}
async function page(k){if(k<0||k>24)return;if(pack.has(k))return pack.get(k);if(loads.has(k))return loads.get(k);
 const p=(async()=>{const zipped=await getCompressed(k),dt=performance.now();const data=new Uint8Array(await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
 const stride=S+G;if(data.length!==(k===24?1:4)*stride)throw Error('Invalid map size '+k);
 decodeLog.push(performance.now()-dt);if(wanted.has(k))pack.set(k,data);return data})().finally(()=>loads.delete(k));loads.set(k,p);return p;}
let lastPrepare='';
function warm(n,dir,awaitAll=false){const k=n>>2,key=k+':'+dir;if(key===lastPrepare&&!awaitAll)return Promise.resolve();lastPrepare=key;
 wanted=new Set([k-1,k,k+1,k+2*dir,k+3*dir,k+4*dir,k+5*dir].filter(i=>i>=0&&i<=24&&(!routeKeys||routeKeys.has(i))));
 for(const i of pack.keys())if(!wanted.has(i))pack.delete(i);
 return Promise.all([...wanted].map(i=>page(i).catch(e=>{if(moving&&routeKeys?.has(i))mapFailure=e;if(awaitAll)throw e;else if(!moving)console.warn('Map warm failed',i);return null})));
}
function routePages(from,to){const start=from>>2,end=to>>2,dir=Math.sign(end-start)||1,out=[];for(let k=start;;k+=dir){out.push(k);if(k===end)break}return out}
async function preparePath(keys){const token=routeKeys;let done=keys.filter(k=>compressed.has(k)).length,failed=null;const list=keys.filter(k=>!compressed.has(k));let cursor=0;
 const update=()=>{if(routeKeys!==token)return;$('msg').textContent='Подготовка карт: '+done+'/'+keys.length};update();
 let timer;const timeout=new Promise((_,rej)=>{timer=setTimeout(()=>{failed=Error('Загрузка карт заняла слишком много времени. Повторите.');rej(failed)},45000)});
 const worker=async()=>{while(!failed&&routeKeys===token&&cursor<list.length){const k=list[cursor++];try{await getCompressed(k);if(!failed){done++;update()}}catch(e){failed=e;throw e}}};
 try{await Promise.race([Promise.all(Array.from({length:3},worker)),timeout]);if(failed)throw failed;if(routeKeys!==token||!keys.every(k=>compressed.has(k)))throw Error('Не все карты готовы. Повторите.');}
 finally{clearTimeout(timer)}
}
function shader(type,s){let sh=gl.createShader(type);gl.shaderSource(sh,s);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));return sh;}
function initGL(ss){if(!gl)throw Error('Для этой HD-проверки нужен WebGL 2');let pr=gl.createProgram();
 let v='#version 300 es\n'+ss[0].replace('attribute vec2','in vec2').replace('varying vec2','out vec2');
 let fs='#version 300 es\n'+ss[1].replace('varying vec2 uv;','in vec2 uv; out vec4 fragColor;').replaceAll('texture2D(','texture(').replaceAll('gl_FragColor','fragColor');
 gl.attachShader(pr,shader(gl.VERTEX_SHADER,v));gl.attachShader(pr,shader(gl.FRAGMENT_SHADER,fs));gl.linkProgram(pr);if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(pr));gl.useProgram(pr);
 let b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);let pos=gl.getAttribLocation(pr,'pos');gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
 U=Object.fromEntries('shot maskMap fieldMap videoSize cropOrigin cropSize maskAtlas fieldAtlas maskTile fieldTile tileSlot maskGutter fieldGutter guideOffsetY finish metal stock color'.split(' ').map(n=>[n,gl.getUniformLocation(pr,n)]));
 let [x,y,w,h]=M.roi;S=w*h*2;G=w*h*6/16;
 for (const [n,a,b] of [['videoSize',1920,1080],['cropOrigin',x,y],['cropSize',w,h],['maskAtlas',w,h],['fieldAtlas',w/4,h/2],['maskTile',w,h],['fieldTile',w/4,h/4],['tileSlot',0,0]])gl.uniform2f(U[n],a,b);
 for(const [n,v] of [['maskGutter',0],['fieldGutter',0],['guideOffsetY',h/4]])gl.uniform1f(U[n],v);
 gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
 for(const [i,n,internal,W,H] of [[0,'shot',gl.RGBA8,1920,1080],[1,'maskMap',gl.RG8,w,h],[2,'fieldMap',gl.RGB8,w/4,h/2]]){gl.uniform1i(U[n],i);tex[i]=gl.createTexture();gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,tex[i]);if(i===0)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,W,H,0,gl.RGBA,gl.UNSIGNED_BYTE,null);else gl.texStorage2D(gl.TEXTURE_2D,1,internal,W,H);for(const a of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,a,gl.LINEAR);for(const a of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,a,gl.CLAMP_TO_EDGE);}
 gl.viewport(0,0,1920,1080);}
function paint(){const hex=$('picker').value;let c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
 gl.uniform3fv(U.color,c);gl.uniform1f(U.finish,+$('finish').value);gl.uniform1f(U.metal,+$('metal').checked);gl.uniform1f(U.stock,+$('stock').checked);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);}
function draw(n,im,raw=null){let d=pack.get(n>>2);if(!d)return false;let [,,w,h]=M.roi,off=(n%4)*(S+G);
 gl.activeTexture(gl.TEXTURE0);
 gl.bindTexture(gl.TEXTURE_2D,raw||tex[0]);
 if(raw){}else if(im instanceof HTMLVideoElement){const t=performance.now();gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,im);lastVideoUploadMs=performance.now()-t;}
 else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,im);
 if(currentMap!==n){gl.activeTexture(gl.TEXTURE1);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RG,gl.UNSIGNED_BYTE,d.subarray(off,off+S));gl.activeTexture(gl.TEXTURE2);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w/4,h/2,gl.RGB,gl.UNSIGNED_BYTE,d.subarray(off+S,off+S+G));currentMap=n;}
 f=n;currentSource=im;paint();return true;}
function swatch(v){if(!/^#[0-9a-f]{6}$/i.test(v))return;$('picker').value=v;$('hex').value=v.toUpperCase();$('stock').checked=false;if(ready)paint();}
$('picker').oninput=e=>swatch(e.target.value);$('hex').oninput=e=>swatch(e.target.value);$('hex').onblur=()=>$('hex').value=$('picker').value.toUpperCase();document.querySelectorAll('[data-c]').forEach(b=>b.onclick=()=>swatch(b.dataset.c));['finish','metal','stock'].forEach(n=>$(n).oninput=()=>{if(ready)paint()});$('full').onchange=()=>$('stage').classList.toggle('full',$('full').checked);
async function anchor(n){await anchorImage(n);wanted.add(n>>2);await page(n>>2);currentMap=-1;if(gl.isContextLost())throw Error('WebGL context lost');if(!draw(n,anchors.get(n)))throw Error('Anchor map unavailable');const ge=gl.getError();if(ge!==gl.NO_ERROR||gl.isContextLost())throw Error('Anchor GL error '+ge);activateStop(n);}
function meta(v){if(v.readyState>=2)return Promise.resolve();return new Promise((res,rej)=>{v.addEventListener('loadeddata',res,{once:true});v.addEventListener('error',()=>rej(Error('Ошибка видео')),{once:true})});}
async function seek(v,t){await meta(v);if(Math.abs(v.currentTime-t)<.001&&!v.seeking)return;await new Promise((res,rej)=>{let h=setTimeout(()=>rej(Error('seek timeout')),4800);v.addEventListener('seeked',()=>{clearTimeout(h);res()},{once:true});v.currentTime=t;});}

const END=6;
function setTexParams(){
 for(const a of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,a,gl.LINEAR);
 for(const a of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,a,gl.CLAMP_TO_EDGE);
}
const anchorLoads=new Map();
function anchorImage(n){if(anchors.has(n))return Promise.resolve(anchors.get(n));if(anchorLoads.has(n))return anchorLoads.get(n);const im=new Image();im.src=n+'.png';
 const p=im.decode().then(()=>{anchors.set(n,im);return im}).finally(()=>anchorLoads.delete(n));anchorLoads.set(n,p);return p}
function exactSample(v,n){return new Promise((resolve,reject)=>{
 // Mid-frame seek, then require the compositor's timestamp, never infer a pose from wall time.
 let callback,t,done=false;const cleanup=()=>{clearTimeout(t);if(callback!=null)v.cancelVideoFrameCallback(callback);v.removeEventListener('error',error)};
 const error=()=>{if(done)return;done=true;cleanup();reject(Error('Exact source seek failed: '+n))};
 const onframe=(ts,md)=>{if(done)return;const actual=Math.round(md.mediaTime*24);if(actual===n){done=true;cleanup();resolve(actual)}else callback=v.requestVideoFrameCallback(onframe)};
 callback=v.requestVideoFrameCallback(onframe);v.addEventListener('error',error,{once:true});t=setTimeout(error,2600);v.currentTime=(n+.5)/24;
})}
let sampler=null;const seekableCopies=new Map();
async function ensureSeekable(v,t){
 await meta(v);if(t<.1||v.currentSrc.startsWith('blob:'))return;
 const ranges=v.seekable;
 for(let i=0;i<ranges.length;i++)if(ranges.start(i)<=t&&ranges.end(i)>=t)return;
 // If this static host does not support byte ranges, Chromium may replay frame 0 on
 // play() even after a 'seeked' event at frame 48. Guarantee genuine random access.
 const orig=v.currentSrc||v.src;if(!seekableCopies.has(orig)){
 const pending=fetch(orig).then(r=>{if(!r.ok)throw Error('Seekable video HTTP '+r.status);return r.blob()}).then(b=>URL.createObjectURL(b)).catch(e=>{seekableCopies.delete(orig);throw e});seekableCopies.set(orig,pending);}
 const local=await seekableCopies.get(orig);v.src=local;v.load();await meta(v);
}
async function routeSeek(v,t){await ensureSeekable(v,t);await seek(v,t);}

async function legacyStop(to,dir,store){
 const start=performance.now(),cut=to-dir*END,ids=Array.from({length:END},(_,j)=>cut+j*dir),im=await anchorImage(to);
 if(!sampler){sampler=document.createElement('video');sampler.muted=true;sampler.playsInline=true;sampler.preload='auto';sampler.src=$('forward').currentSrc||$('forward').src;document.body.append(sampler)}
 await ensureSeekable(sampler,(ids[0]+.5)/24);
 const save=(n,src)=>{const t=gl.createTexture();if(!t)throw Error('Stop texture allocation');store.set(n,t);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,t);
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);setTexParams();gl.bindTexture(gl.TEXTURE_2D,tex[0]);};
 for(const n of ids){await exactSample(sampler,n);save(n,sampler)}
 save(to,im);if(gl.getError()!==gl.NO_ERROR)throw Error('Stop texture upload');return performance.now()-start;
}

const packBase='../unified-fast-tail/';let readyMs=null;
const compactConfig={codec:'vp09.00.41.08',codedWidth:1920,codedHeight:1080,colorSpace:{matrix:'bt709',primaries:'bt709',transfer:'bt709',fullRange:false}};
let supportedProbe;
async function compactStop(to,dir,store,stats){
 const start=performance.now(),cut=to-dir*END,base=Math.min(cut,to-dir),name='q12-'+base+'.ivf',url=new URL(packBase+name,document.baseURI).href;
 if(!supportedProbe)supportedProbe=globalThis.VideoDecoder?.isConfigSupported?.(compactConfig)?.then(x=>x.supported).catch(()=>false)||Promise.resolve(false);
 if(!await supportedProbe){stats.path='legacy-exact-seek';return legacyStop(to,dir,store)}
 stats.path='vp9-short-gop';const im=anchorImage(to);im.catch(()=>{});
 const t=performance.now(),bytes=await bin(url,3500);stats.fetchMs=Math.round(performance.now()-t);stats.assetBytes=bytes.byteLength;
 stats.transferBytes=performance.getEntriesByName(url).at(-1)?.transferSize??null;
 const a=new Uint8Array(bytes),d=new DataView(bytes);
 if(bytes.byteLength<32||String.fromCharCode(...a.subarray(0,4))!=='DKIF'||String.fromCharCode(...a.subarray(8,12))!=='VP90'||d.getUint16(12,true)!==1920||d.getUint16(14,true)!==1080||d.getUint32(24,true)!==6)throw Error('Bad six-frame tail '+name);
 const save=(n,src)=>{const t=gl.createTexture();if(!t)throw Error('Stop texture allocation');store.set(n,t);
 gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,t);
 try{gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);setTexParams()}finally{gl.bindTexture(gl.TEXTURE_2D,tex[0])}};
 let abort,decodeError,watch;const aborted=new Promise((_,reject)=>abort=reject);aborted.catch(()=>{});const ts=performance.now();
 const decoder=new VideoDecoder({output(frame){try{const n=base+Math.round(frame.timestamp*24/1e6);if(n<base||n>=base+6||store.has(n))throw Error('Unexpected tail timestamp');save(n,frame)}
 catch(e){decodeError=e;abort(e)}finally{frame.close()}},error(e){decodeError=e;abort(e)}});
 try{
 decoder.configure(compactConfig);let off=32;
 for(let i=0;i<6;i++){if(off+12>a.length)throw Error('Missing tail packet');const size=d.getUint32(off,true);off+=12;if(!size||off+size>a.length)throw Error('Bad packet length');
 decoder.decode(new EncodedVideoChunk({type:i?'delta':'key',timestamp:Math.round(i*1e6/24),data:a.subarray(off,off+size)}));off+=size}
 if(off!==a.length)throw Error('Unknown tail data');
 watch=setTimeout(()=>abort(Error('Short tail decoder timeout')),4000);
 await Promise.race([decoder.flush(),aborted]);if(decodeError||store.size!==END)throw decodeError||Error('Incomplete exact poses');
 }finally{clearTimeout(watch);if(decoder.state!=='closed')decoder.close()}
 stats.decodeUploadMs=Math.round(performance.now()-ts);save(to,await im);if(gl.getError()!==gl.NO_ERROR)throw Error('Stop texture upload');
 return performance.now()-start;
}

async function reliableStop(to,dir,store,stats){
 const started=performance.now();
 try{return await compactStop(to,dir,store,stats)}catch(e){
 if(stats.path==='legacy-exact-seek')throw e;
 for(const t of store.values())gl.deleteTexture(t);store.clear();
 stats.reason=String(e?.message||e);stats.path='legacy-after-compact-error';
 await legacyStop(to,dir,store);return performance.now()-started;
 }}
function frameTick(deadline){return new Promise(resolve=>{function check(now){if(now>=deadline-3)resolve();else requestAnimationFrame(check)}requestAnimationFrame(check)})}
function activateStop(n){buttons.forEach(b=>{b.classList.toggle('active',+b.dataset.n===n);b.setAttribute('aria-pressed',String(+b.dataset.n===n));})}
async function go(to){if(!ready||moving||![0,48,96].includes(to)||to===f)return false;
 const from=f,dir=Math.sign(to-from),v=$(dir>0?'forward':'reverse'),speed=+$('speed').value,seq=++flight,cut=to-dir*END;
 const srcFor=id=>dir>0?id:96-id,keys=routePages(from,to),compressedAtStart=keys.filter(k=>compressed.has(k)).length,compressedBytesAtStart=compressedBytes();
 moving=true;$('speed').disabled=true;buttons.forEach(b=>b.disabled=true);routeKeys=new Set(keys);mapFailure=null;lastPrepare='';
 const seen=new Set([from]),videos=new Set(),callbacks=new Set(),uploads=[],gaps=[],decodeStart=decodeLog.length,tstart=performance.now(),tail=new Map(),timeline=[];
 const tailStats={path:null,assetBytes:0,fetchMs:0,transferBytes:null,decodeUploadMs:0},tailIds=Array.from({length:END+1},(_,i)=>cut+i*dir);let tailTask,tailWait=0,visibleFirst=null,phase='prepare',reachedCut=false;
 const targetImage=anchorImage(to);targetImage.catch(()=>{});
 let t0,first=null,last=null,miss=0,align=0,peak=0,idx,ended,deadline,tailPrep,quality,tailMapWaitMs=0;
 try{
 tailTask=reliableStop(to,dir,tail,tailStats).then(ms=>{tailPrep=ms});tailTask.catch(()=>{});
 const prep=Promise.allSettled([routeSeek(v,(srcFor(from)+.05)/24),preparePath(keys),warm(from,dir,true)]);
 const results=await prep;const rejected=results.find(a=>a.status==='rejected');if(rejected)throw rejected.reason;if(mapFailure)throw mapFailure;
 v.playbackRate=speed;quality=v.getVideoPlaybackQuality();t0=performance.now();phase='native-motion';$('msg').textContent='Поворот…';
 await new Promise((resolve,reject)=>{let done=false;const stop=(e)=>{if(done)return;done=true;v.pause();clearTimeout(deadline);e?reject(e):resolve()};
 ended=()=>stop();v.addEventListener('ended',ended,{once:true});deadline=setTimeout(()=>stop(Error('Route timeout')),7200);
 const cb=(now,md)=>{if(done||seq!==flight)return;try{if(mapFailure)throw mapFailure;const n=srcFor(Math.round(md.mediaTime*24));if(dir*(n-from)>=0&&dir*(n-to)<=0){callbacks.add(n);if(first===null)first=performance.now()-t0;if(last!==null)gaps.push(now-last);last=now;}
 if(dir*(n-cut)>=0){reachedCut=true;stop();return;}
 if(dir*(n-from)>=0&&dir*(n-f)>0){warm(n,dir);if(draw(n,v)){if(visibleFirst===null)visibleFirst=performance.now()-tstart;seen.add(n);videos.add(n);uploads.push(lastVideoUploadMs);if(currentMap!==n)align++;timeline.push(n)}else miss++;peak=Math.max(peak,pack.size)}
 idx=v.requestVideoFrameCallback(cb);}catch(e){stop(e)}};idx=v.requestVideoFrameCallback(cb);v.play().catch(stop)});
 phase='exact-stop';const q=v.getVideoPlaybackQuality();const tm=performance.now();wanted=new Set(tailIds.map(n=>n>>2));for(const k of pack.keys())if(!wanted.has(k))pack.delete(k);
 const waitMask=Promise.all([...wanted].map(page)).then(()=>{tailMapWaitMs=performance.now()-tm});
 await Promise.all([waitMask,tailTask.then(()=>{tailWait=performance.now()-tm})]);
 if(mapFailure)throw mapFailure;let tick=performance.now();const exact=[];
 for(let j=0;j<=END;j++){const n=cut+j*dir;if(j){tick+=speed<=1?1000/24:[22,25,29,33,39,45][j-1]*(2/speed);await frameTick(tick)}
 if(!tail.has(n))throw Error('Exact tail texture unavailable: '+n);if(!draw(n,null,tail.get(n)))throw Error('Exact mask unavailable: '+n);if(currentMap!==n)align++;exact.push(n);seen.add(n);timeline.push(n)}
 // End texture IS the approved destination PNG; keep it for arbitrary subsequent colour edits.
 phase='endpoint';
 const finalError=gl.getError();if(finalError!==gl.NO_ERROR||gl.isContextLost())throw Error('Endpoint GL error '+finalError);
 gl.deleteTexture(tex[0]);tex[0]=tail.get(to);tail.delete(to);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex[0]);currentSource=anchors.get(to);activateStop(to);
 const end=performance.now(),target=Math.abs(to-from)+1,info={from,to,speed,target,submitted:seen.size,skipped:target-seen.size,videoCallbacks:callbacks.size,videoSubmitted:videos.size,videoPoses:[...videos],orderedApproach:exact.length===END+1&&exact.every((n,j)=>n===cut+j*dir),exactTail:exact,lastIndices:timeline.slice(-END-2),endpointSource:'approved PNG; held without second draw',mapMisses:miss,mapAlignmentErrors:align,firstCallbackMs:Math.round(first),callbackGapsMs:dist(gaps),videoUploadMs:dist(uploads),mapDecompressionMs:dist(decodeLog.slice(decodeStart)),decoderDropped:q.droppedVideoFrames-quality.droppedVideoFrames,ms:Math.round(end-t0),setupMs:Math.round(t0-tstart),tailPreparationMs:Math.round(tailPrep),tailPendingAtCutMs:Math.round(tailWait),tailAsset:tailStats,clickToFirstMotionMs:visibleFirst===null?null:Math.round(visibleFirst),clickToStopMs:Math.round(end-tstart),tailMapWaitMs:Math.round(tailMapWaitMs),pathCompressedAtStart:compressedAtStart,pathCompressedPages:keys.length,pathCold:compressedAtStart<keys.length,compressedBytesAtStart,compressedBytes:compressedBytes(),compressedPages:compressed.size,peakMapPages:Math.max(peak,pack.size),glError:gl.getError(),finish:$('finish').value,color:$('picker').value,metal:$('metal').checked};
 logs.push(info);$('stats').textContent=info.submitted+'/'+target+' кадров · '+(info.ms/1000).toFixed(2)+' с';$('msg').textContent='Готово · кадр '+to;return info;
 }catch(e){
 v.pause();flight++;if(idx!=null)v.cancelVideoFrameCallback(idx);
 const started=(visibleFirst!==null||reachedCut||f!==from),hold=started?to:from,failPose=f,cause=String(e?.message||e);
 routeKeys=null;lastPrepare='';wanted=new Set([hold>>2]);for(const k of pack.keys())if(!wanted.has(k))pack.delete(k);
 let held=false,holdError=null;
 try{if(gl.isContextLost())throw Error('WebGL context lost');gl.getError();await anchor(hold);held=true}
 catch(a){holdError=String(a?.message||a);if(gl.isContextLost()||!held)ready=false;}
 const stopped=performance.now(),target=Math.abs(to-from)+1;if(held)seen.add(hold);
 const info={status:held?(started?'degraded':'not-started'):'failed',from,to,speed,target,submitted:seen.size,videoCallbacks:callbacks.size,videoSubmitted:videos.size,
 phase,error:cause,failurePose:failPose,heldPose:held?hold:null,holdError,contextLost:gl.isContextLost(),orderedApproach:false,
 endpointSource:held?'approved PNG; recovery':'unavailable',mapMisses:miss,mapAlignmentErrors:align,glError:gl.getError(),tailAsset:tailStats,
 setupMs:t0==null?Math.round(stopped-tstart):Math.round(t0-tstart),ms:t0==null?0:Math.round(stopped-t0),clickToFirstMotionMs:visibleFirst===null?null:Math.round(visibleFirst),clickToStopMs:Math.round(stopped-tstart)};
 logs.push(info);errors.push('Route '+from+'->'+to+' ['+phase+'] '+cause+(holdError?'; hold: '+holdError:''));
 $('msg').textContent=held?(started?'Остановка на выбранном ракурсе; ошибка перехода, см. JSON':'Поворот не начался; см. JSON'):'Ошибка воспроизведения; см. JSON / обновите страницу';
 if(held)$('stats').textContent='Ракурс: '+hold;
 return held&&started?info:false
 }
 finally{flight++;if(tailTask)await tailTask.catch(()=>{});clearTimeout(deadline);v.pause();if(idx!=null)v.cancelVideoFrameCallback(idx);if(ended)v.removeEventListener('ended',ended);for(const t of tail.values())gl.deleteTexture(t);routeKeys=null;lastPrepare='';moving=false;$('speed').disabled=false;buttons.forEach(b=>b.disabled=!ready);}
}
$('screen').addEventListener('webglcontextlost',e=>{e.preventDefault();ready=false;errors.push('WebGL context lost at pose '+f);buttons.forEach(b=>b.disabled=true);$('msg').textContent='Ошибка WebGL. Скопируйте JSON, затем обновите страницу.'});
buttons.forEach(b=>b.onclick=()=>go(+b.dataset.n));window.review={go,logs,errors,state:()=>({ready,contextLost:gl?.isContextLost(),initialReadyMs:readyMs,f,moving,cache:pack.size,compressedPages:compressed.size,compressedBytes:compressedBytes(),glerr:gl?.getError(),gpu:gl?.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL||gl.RENDERER)})};
(async()=>{let [m,ss]=await Promise.all([fetch('meta.json').then(r=>r.json()),fetch('shader.json').then(r=>r.json())]);M=m;initGL(ss);await anchor(0);gl.finish();readyMs=Math.round(performance.now());ready=true;$('msg').textContent='Готово · выбери ракурс';warm(0,1);})().catch(fail);

const report=()=>({version:'r6-unified-fast-tail-2',initialReadyMs:readyMs,extraTailBytesBeforeFirstClick:0,videoUploadMethod:'texImage2D RGBA/UNSIGNED_BYTE',maskUploadMethod:'texSubImage2D',sourceDimensions:[1920,1080],sourceFrames:97,sourceFps:24,notes:'submitted counts unique poses including start, native video and verified six approach poses plus approved final PNG; videoSubmitted counts only unique video poses sent to WebGL; CPU times are JS call durations, not GPU execution. pathCold means not cached in JS memory, not necessarily a cold HTTP cache. All route compressed maps fetched before video playback; decoded map window stays bounded.',logs,errors});
$('copy').onclick=async()=>{const text=JSON.stringify(report(),null,2);try{await navigator.clipboard.writeText(text);$('copy').textContent='Скопировано';}catch(e){const box=$('report');box.hidden=false;box.value=text;box.focus();box.select();}};
window.review.report=report;
