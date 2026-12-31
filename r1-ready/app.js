'use strict';
const $=s=>document.getElementById(s),gl=$('screen').getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});
const buttons=[...document.querySelectorAll('[data-n]')], pack=new Map(),loads=new Map(),compressed=new Map(),fetches=new Map(),fetchQueue=[],anchors=new Map(),logs=[],errors=[];
let activeFetches=0,wanted=new Set([0]),routeKeys=null,mapFailure=null;
const compressedBytes=()=>[...compressed.values()].reduce((sum,b)=>sum+b.byteLength,0);
let M,U,S,G,tex=[],f=0,moving=false,currentSource=null,currentMap=-1,clock=0,flight=0,sourceID,startCost=0,ready=false;
const decodeLog=[],dist=a=>{if(!a.length)return {n:0};const s=[...a].sort((a,b)=>a-b);return {n:s.length,p50:+s[Math.floor((s.length-1)*.5)].toFixed(2),p95:+s[Math.floor((s.length-1)*.95)].toFixed(2),max:+s.at(-1).toFixed(2)}};let lastVideoUploadMs=0;
const wait=ms=>new Promise(r=>setTimeout(r,ms)),url=(i)=>'g'+String(i).padStart(2,'0')+'.bin';
const fail=e=>{console.error(e);errors.push(String(e));$('msg').textContent='Ошибка: '+e.message;};
async function bin(u){const ac=new AbortController(),timeout=setTimeout(()=>ac.abort(),20000);try{const r=await fetch(u,{signal:ac.signal});if(!r.ok)throw Error(u+': '+r.status);return await r.arrayBuffer()}finally{clearTimeout(timeout)}}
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
 if(im instanceof HTMLVideoElement){const t=performance.now();gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,im);lastVideoUploadMs=performance.now()-t;}
 else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,im);
 if(currentMap!==n){gl.activeTexture(gl.TEXTURE1);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RG,gl.UNSIGNED_BYTE,d.subarray(off,off+S));gl.activeTexture(gl.TEXTURE2);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w/4,h/2,gl.RGB,gl.UNSIGNED_BYTE,d.subarray(off+S,off+S+G));currentMap=n;}
 f=n;currentSource=im;paint();return true;}
function swatch(v){if(!/^#[0-9a-f]{6}$/i.test(v))return;$('picker').value=v;$('hex').value=v.toUpperCase();$('stock').checked=false;if(ready)paint();}
$('picker').oninput=e=>swatch(e.target.value);$('hex').oninput=e=>swatch(e.target.value);$('hex').onblur=()=>$('hex').value=$('picker').value.toUpperCase();document.querySelectorAll('[data-c]').forEach(b=>b.onclick=()=>swatch(b.dataset.c));['finish','metal','stock'].forEach(n=>$(n).oninput=()=>{if(ready)paint()});$('full').onchange=()=>$('stage').classList.toggle('full',$('full').checked);
async function anchor(n){if(!anchors.has(n)){let im=new Image();im.src=n+'.png';await im.decode();anchors.set(n,im);}wanted.add(n>>2);await page(n>>2);if(!draw(n,anchors.get(n)))throw Error('Anchor map unavailable');buttons.forEach(b=>{b.classList.toggle('active',+b.dataset.n===n);b.setAttribute('aria-pressed',String(+b.dataset.n===n));});}
function meta(v){if(v.readyState>=2)return Promise.resolve();return new Promise((res,rej)=>{v.addEventListener('loadeddata',res,{once:true});v.addEventListener('error',()=>rej(Error('Ошибка видео')),{once:true})});}
async function seek(v,t){await meta(v);if(Math.abs(v.currentTime-t)<.001&&!v.seeking)return;await new Promise((res,rej)=>{let h=setTimeout(()=>rej(Error('seek timeout')),4800);v.addEventListener('seeked',()=>{clearTimeout(h);res()},{once:true});v.currentTime=t;});}
async function go(to){if(!ready||moving||to===f)return false;const from=f,dir=Math.sign(to-from),v=$(dir>0?'forward':'reverse'),speed=+$('speed').value,seq=++flight;
 moving=true;$('speed').disabled=true;buttons.forEach(b=>b.disabled=true);$('msg').textContent='Подготовка…';let seen=new Set([from]),callbackSeen=new Set(),videoSeen=new Set(),uploadTimes=[],callbackGaps=[],decodeStart=decodeLog.length,firstCallback=null,lastCallback=null,alignmentErrors=0,missing=0,deadline,idx,ended,t0,tstart=performance.now(),qm,peak=0;
 const srcFor=id=>dir>0?id:96-id,keys=routePages(from,to),compressedAtStart=keys.filter(k=>compressed.has(k)).length,compressedBytesAtStart=compressedBytes();routeKeys=new Set(keys);mapFailure=null;lastPrepare='';
 try{const prime=warm(from,dir,true);await Promise.all([seek(v,srcFor(from)/24),preparePath(keys),prime]);if(mapFailure)throw mapFailure;v.playbackRate=speed;qm=v.getVideoPlaybackQuality();t0=performance.now();$('msg').textContent='Поворот…';
 await new Promise((res,rej)=>{let done=false; const finish=()=>{if(done)return;done=true;res()};ended=finish;v.addEventListener('ended',ended,{once:true});deadline=setTimeout(()=>rej(Error('Нет кадров от декодера')),7000);
 const cb=(now,md)=>{if(done||seq!==flight)return;if(mapFailure){done=true;rej(mapFailure);return;}const ni=srcFor(Math.round(md.mediaTime*24));if(dir*(ni-from)>=0&&dir*(ni-to)<=0){callbackSeen.add(ni);if(firstCallback===null)firstCallback=performance.now()-t0;if(lastCallback!==null)callbackGaps.push(now-lastCallback);lastCallback=now;warm(ni,dir);if(draw(ni,v)){seen.add(ni);videoSeen.add(ni);uploadTimes.push(lastVideoUploadMs);if(currentMap!==ni)alignmentErrors++;}else missing++;peak=Math.max(peak,pack.size);}
 if(dir*(ni-to)>=0){finish();return;}idx=v.requestVideoFrameCallback(cb);};idx=v.requestVideoFrameCallback(cb);v.play().catch(rej);});
 if(mapFailure)throw mapFailure;const end=performance.now(),q=v.getVideoPlaybackQuality();v.pause();await anchor(to);seen.add(to);
 const target=Math.abs(to-from)+1,info={from,to,speed,target,submitted:seen.size,skipped:target-seen.size,videoCallbacks:callbackSeen.size,videoSubmitted:videoSeen.size,videoPoses:[...videoSeen],mapMisses:missing,mapAlignmentErrors:alignmentErrors,firstCallbackMs:firstCallback===null?null:+firstCallback.toFixed(2),callbackGapsMs:dist(callbackGaps),videoUploadMs:dist(uploadTimes),mapDecompressionMs:dist(decodeLog.slice(decodeStart)),decoderDropped:q.droppedVideoFrames-qm.droppedVideoFrames,ms:Math.round(end-t0),setupMs:Math.round(t0-tstart),pathCompressedAtStart:compressedAtStart,pathCompressedPages:keys.length,pathCold:compressedAtStart<keys.length,compressedBytesAtStart,compressedBytes:compressedBytes(),compressedPages:compressed.size,peakMapPages:peak,glError:gl.getError(),finish:$('finish').value,color:$('picker').value,metal:$('metal').checked};logs.push(info);
 $('stats').textContent=info.submitted+'/'+target+' кадров · '+(info.ms/1000).toFixed(2)+' с · пропущено '+info.skipped;$('msg').textContent='Готово · кадр '+to;return info;
 }catch(e){v.pause();routeKeys=null;lastPrepare='';wanted=new Set([from>>2]);for(const k of pack.keys())if(!wanted.has(k))pack.delete(k);try{await anchor(from)}catch(anchorError){errors.push(String(anchorError))}fail(e);$('msg').textContent='Карты не готовы. Повторите переход.';return false}finally{flight++;clearTimeout(deadline);v.pause();if(idx!=null)v.cancelVideoFrameCallback(idx);if(ended)v.removeEventListener('ended',ended);routeKeys=null;lastPrepare='';moving=false;$('speed').disabled=false;buttons.forEach(b=>b.disabled=false);}}
buttons.forEach(b=>b.onclick=()=>go(+b.dataset.n));window.review={go,logs,errors,state:()=>({ready,f,moving,cache:pack.size,compressedPages:compressed.size,compressedBytes:compressedBytes(),glerr:gl?.getError(),gpu:gl?.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL||gl.RENDERER)})};
(async()=>{let [m,ss]=await Promise.all([fetch('meta.json').then(r=>r.json()),fetch('shader.json').then(r=>r.json())]);M=m;initGL(ss);await anchor(0);gl.finish();ready=true;$('msg').textContent='Готово · выбери ракурс';warm(0,1);})().catch(fail);

const report=()=>({version:'r1-ready-maps-1',videoUploadMethod:'texImage2D RGBA/UNSIGNED_BYTE',maskUploadMethod:'texSubImage2D',sourceDimensions:[1920,1080],sourceFrames:97,sourceFps:24,notes:'submitted includes static endpoints; videoSubmitted counts only unique video poses sent to WebGL; CPU times are JS call durations, not GPU execution. pathCold means not cached in JS memory, not necessarily a cold HTTP cache. All route compressed maps fetched before video playback; decoded map window stays bounded.',logs,errors});
$('copy').onclick=async()=>{const text=JSON.stringify(report(),null,2);try{await navigator.clipboard.writeText(text);$('copy').textContent='Скопировано';}catch(e){const box=$('report');box.hidden=false;box.value=text;box.focus();box.select();}};
window.review.report=report;
