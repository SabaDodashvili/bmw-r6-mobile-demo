'use strict';
const $=id=>document.getElementById(id), v=$('v'),c=$('c');
const status=t=>$('status').textContent=t, sleep=ms=>new Promise(r=>setTimeout(r,ms)), now=()=>performance.now();
const round=n=>Number.isFinite(n)?Math.round(n*100)/100:null;
const stats=a=>{if(!a.length)return {n:0};const x=[...a].sort((a,b)=>a-b);return {n:x.length,p50:round(x[Math.floor((x.length-1)*.5)]),p95:round(x[Math.floor((x.length-1)*.95)]),max:round(x.at(-1)),sum:round(x.reduce((a,b)=>a+b,0))}};
const R={version:'1.0',source:{width:1920,height:1080,frames:97,fps:24,codec:'avc1.640032'},capabilities:{},network:{},tests:[],errors:[]};
let gl,M,S,G,U,tex=[],ext,videoURL,compressed=[],pack=new Map(),loads=new Map(),wanted=new Set(),decodeTimes=[],mapErrors=[],mapPeak=0,busy=false,hidden=false;
document.addEventListener('visibilitychange',()=>{if(document.hidden&&busy)hidden=true});
async function fetchFile(path,kind='arrayBuffer'){const ac=new AbortController(),h=setTimeout(()=>ac.abort(),90000);try{const r=await fetch(path,{signal:ac.signal});if(!r.ok)throw Error(path+': HTTP '+r.status);return await r[kind]()}finally{clearTimeout(h)}}
async function capabilities(){
 const a=R.capabilities; a.videoFrameCallback=typeof v.requestVideoFrameCallback==='function';a.playbackQuality=typeof v.getVideoPlaybackQuality==='function';a.webCodecs=typeof VideoDecoder==='function';a.gzip=typeof DecompressionStream==='function';a.webgl2=!!gl;
 if(Number.isFinite(navigator.deviceMemory))a.memoryGBApprox=navigator.deviceMemory;
 if(Number.isFinite(navigator.hardwareConcurrency))a.logicalCores=navigator.hardwareConcurrency;
 const codec='video/mp4; codecs="avc1.640032"';
 a.canPlayType=v.canPlayType(codec);
 if(navigator.mediaCapabilities?.decodingInfo){a.mediaCapabilities={};for(const fps of [24,48])try{const x=await navigator.mediaCapabilities.decodingInfo({type:'file',video:{contentType:codec,width:1920,height:1080,bitrate:11980000,framerate:fps}});a.mediaCapabilities[fps]={supported:x.supported,smooth:x.smooth,powerEfficient:x.powerEfficient}}catch(e){a.mediaCapabilities[fps]={error:e.name}}}
 if(a.webCodecs)try{const q=await VideoDecoder.isConfigSupported({codec:'avc1.640032',codedWidth:1920,codedHeight:1080,hardwareAcceleration:'prefer-hardware'});a.webCodecsPreferenceSupported=q.supported}catch(e){a.webCodecsPreferenceSupported=null}
}
function waitEvent(event,action,ms=12000){return new Promise((resolve,reject)=>{let h;const clean=()=>{clearTimeout(h);v.removeEventListener(event,ok);v.removeEventListener('error',bad)};const ok=()=>{clean();resolve()};const bad=()=>{clean();reject(Error('Ошибка видео: '+event))};v.addEventListener(event,ok,{once:true});v.addEventListener('error',bad,{once:true});h=setTimeout(()=>{clean();reject(Error('Таймаут '+event))},ms);try{action()}catch(e){clean();reject(e)}})}
async function rewind(){v.pause();if(v.readyState<2)await waitEvent('loadeddata',()=>v.load());if(Math.abs(v.currentTime)>.001||v.seeking)await waitEvent('seeked',()=>v.currentTime=0)}
async function page(k){if(k<0||k>24)return;if(pack.has(k))return pack.get(k);if(loads.has(k))return loads.get(k);const t=now();const p=(async()=>{const data=new Uint8Array(await new Response(new Blob([compressed[k]]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());if(data.length!==(k===24?1:4)*(S+G))throw Error('Несовпадение размеров карты '+k);decodeTimes.push(now()-t);if(wanted.has(k))pack.set(k,data);mapPeak=Math.max(mapPeak,pack.size);return data})().finally(()=>loads.delete(k));loads.set(k,p);return p}
function mapWarm(n){const k=n>>2;wanted=new Set([k-1,k,k+1,k+2,k+3,k+4,k+5].filter(i=>i>=0&&i<=24));for(const i of pack.keys())if(!wanted.has(i))pack.delete(i);return [...wanted].map(i=>page(i).catch(e=>{mapErrors.push(String(e));return null}))}
function compile(type,src){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s}
function initGL(ss){
 const pr=gl.createProgram();gl.attachShader(pr,compile(gl.VERTEX_SHADER,'#version 300 es\n'+ss[0].replace('attribute vec2','in vec2').replace('varying vec2','out vec2')));
 gl.attachShader(pr,compile(gl.FRAGMENT_SHADER,'#version 300 es\n'+ss[1].replace('varying vec2 uv;','in vec2 uv; out vec4 fragColor;').replaceAll('texture2D(','texture(').replaceAll('gl_FragColor','fragColor')));
 gl.linkProgram(pr);if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(pr));gl.useProgram(pr);
 const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
 const pos=gl.getAttribLocation(pr,'pos');gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
 U=Object.fromEntries('shot maskMap fieldMap videoSize cropOrigin cropSize maskAtlas fieldAtlas maskTile fieldTile tileSlot maskGutter fieldGutter guideOffsetY finish metal stock color'.split(' ').map(n=>[n,gl.getUniformLocation(pr,n)]));
 const [x,y,w,h]=M.roi;S=w*h*2;G=w*h*6/16;
 for(const [n,a,b] of [['videoSize',1920,1080],['cropOrigin',x,y],['cropSize',w,h],['maskAtlas',w,h],['fieldAtlas',w/4,h/2],['maskTile',w,h],['fieldTile',w/4,h/4],['tileSlot',0,0]])gl.uniform2f(U[n],a,b);
 for(const [n,val] of [['maskGutter',0],['fieldGutter',0],['guideOffsetY',h/4],['finish',2],['metal',0],['stock',0]])gl.uniform1f(U[n],val);
 gl.uniform3f(U.color,19/255,106/255,87/255);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
 for(const [i,n,internal,W,H] of [[0,'shot',gl.RGBA8,1920,1080],[1,'maskMap',gl.RG8,w,h],[2,'fieldMap',gl.RGB8,w/4,h/2]]){gl.uniform1i(U[n],i);tex[i]=gl.createTexture();gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,tex[i]);gl.texStorage2D(gl.TEXTURE_2D,1,internal,W,H);for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE)}
 ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');R.capabilities.gpuTimer=!!ext;
}
async function run(label,rate,width=0,height=0,paint=false){
 if(hidden)throw Error('Вкладка была свёрнута. Повторите тест.');
 status(label+'…');let prepStart=now();v.classList.toggle('source',!!width);c.hidden=!width;
 if(width){c.width=width;c.height=height;gl.viewport(0,0,width,height);gl.uniform1f(U.stock,paint?0:1)}
 await rewind(); v.playbackRate=rate;
 pack.clear();loads.clear();wanted.clear();decodeTimes=[];mapErrors=[];mapPeak=0;
 if(paint)await Promise.all(mapWarm(0));
 const preparation=now()-prepStart,callbackFrames=new Set(),submitted=new Set(),upload=[],maps=[],draw=[],gaps=[],queries=[],gpu=[];
 let misses=0,callbacks=0,first=null,firstSubmit=null,last=null,idx=null,finish,waiting=0,callbackCounter=null,lastMap=-1,playError=null;
 const q0=v.getVideoPlaybackQuality?.(),t=now();const waited=()=>waiting++;v.addEventListener('waiting',waited);
 let elapsed;
 try{
 await new Promise((res,rej)=>{
  let done=false;const close=e=>{if(done)return;done=true;clearTimeout(timer);elapsed=now()-t;v.removeEventListener('ended',finish);if(idx!=null)v.cancelVideoFrameCallback(idx);e instanceof Error?rej(e):res()};finish=()=>close();
  const timer=setTimeout(()=>close(Error(label+': превышен лимит времени')),15000);v.addEventListener('ended',finish,{once:true});
  const cb=(at,md)=>{if(done)return;try{
    if(hidden){close(Error('Вкладка была свёрнута'));return}
    const n=Math.round(md.mediaTime*24);if(n<0||n>96){idx=v.requestVideoFrameCallback(cb);return}
    callbacks++;callbackFrames.add(n);if(last!=null)gaps.push(at-last);last=at;if(first===null)first=at-t;callbackCounter=md.presentedFrames;
    if(width){
     if(paint){mapWarm(n);if(!pack.has(n>>2)){misses++;idx=v.requestVideoFrameCallback(cb);return}}
     let q=null;if(ext&&callbacks%12===1){q=gl.createQuery();gl.beginQuery(ext.TIME_ELAPSED_EXT,q)}
     let a=now();gl.activeTexture(gl.TEXTURE0);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,v);upload.push(now()-a);
     if(paint&&n!==lastMap){const d=pack.get(n>>2),[,,w,h]=M.roi,off=(n%4)*(S+G);a=now();gl.activeTexture(gl.TEXTURE1);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RG,gl.UNSIGNED_BYTE,d.subarray(off,off+S));gl.activeTexture(gl.TEXTURE2);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w/4,h/2,gl.RGB,gl.UNSIGNED_BYTE,d.subarray(off+S,off+S+G));maps.push(now()-a);lastMap=n}
     a=now();gl.drawArrays(gl.TRIANGLE_STRIP,0,4);draw.push(now()-a);if(q){gl.endQuery(ext.TIME_ELAPSED_EXT);queries.push(q)}
    }
    submitted.add(n);if(firstSubmit===null)firstSubmit=now()-t;idx=v.requestVideoFrameCallback(cb)
   }catch(e){close(e)}};
  idx=v.requestVideoFrameCallback(cb);v.play().catch(e=>close(e instanceof Error?e:Error(String(e))));
 });
 }catch(e){playError=String(e)}finally{v.pause();v.removeEventListener('waiting',waited)}
 const q1=v.getVideoPlaybackQuality?.();const mapPromises=[...loads.values()];await Promise.allSettled(mapPromises);
 let gpuValid=!!ext;
 if(queries.length){await sleep(100);gpuValid=!gl.getParameter(ext.GPU_DISJOINT_EXT);for(const q of queries){if(gpuValid&&gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))gpu.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6);gl.deleteQuery(q)}}
 const info={label,rate,output:width?[width,height]:null,paint,expected:97,callbacks,uniqueVideoFrames:callbackFrames.size,uniqueSubmitted:submitted.size,dropped:q0&&q1?q1.droppedVideoFrames-q0.droppedVideoFrames:null,videoTotal:q0&&q1?q1.totalVideoFrames-q0.totalVideoFrames:null,firstCallbackMs:round(first),firstSubmitMs:round(firstSubmit),preparationMs:round(preparation),durationMs:round(elapsed),waitingEvents:waiting,callbackGapsMs:stats(gaps),mapMisses:misses,cpuUploadMs:stats(upload),cpuMapUploadMs:stats(maps),cpuDrawMs:stats(draw),mapDecodeMs:stats(decodeTimes),maxUncompressedMapPages:mapPeak,gpuUploadAndDrawMs:gpuValid?stats(gpu):null,glError:width?gl.getError():null,mapErrors:mapErrors.slice(),error:playError};
 pack.clear();wanted.clear();R.tests.push(info);const tr=$('rows').insertRow();const value=x=>x??'—';
 for(const x of [label,info.durationMs!=null?(info.durationMs/1000).toFixed(2):'—',info.uniqueSubmitted+'/97',value(info.dropped),width&&paint?misses:'—',width?[value(info.cpuUploadMs.p95),value(info.cpuMapUploadMs.p95),value(info.cpuDrawMs.p95)].join(' / '):'—',value(info.gpuUploadAndDrawMs?.p95)])tr.insertCell().textContent=x;
 if(playError)R.errors.push(playError);await sleep(300);return info;
}
function exportReport(){$('report').value=JSON.stringify(R,null,2);$('copy').disabled=false}
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('report').value);status('Результаты скопированы. Пришлите JSON.')}catch(e){$('report').focus();$('report').select();status('Выделил JSON. Скопируйте его вручную.')}};
$('start').onclick=async()=>{if(busy)return;busy=true;hidden=false;$('start').disabled=true;$('copy').disabled=true;R.tests=[];R.errors=[];R.network={};R.capabilities={};$('rows').replaceChildren();$('report').value='';
 try{
  gl=gl||c.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});await capabilities();
  if(!R.capabilities.videoFrameCallback)throw Error('Этот браузер не поддерживает requestVideoFrameCallback.');
  status('Загрузка исходного видео…');let t=now(),blob=await fetchFile('../r1/forward.mp4','blob');R.network.video={bytes:blob.size,ms:round(now()-t)};
  if(videoURL)URL.revokeObjectURL(videoURL);videoURL=URL.createObjectURL(blob);v.src=videoURL;v.muted=true;
  await run('Видео 1080p · 1×',1);await run('Видео 1080p · 2×',2);
  if(!gl||!R.capabilities.gzip){R.errors.push('WebGL 2 или gzip API недоступны');return}
  status('Загрузка карт и шейдера…');t=now();[M]=await Promise.all([fetchFile('../r1/meta.json','json')]);const ss=await fetchFile('../r1/shader.json','json');initGL(ss);
  compressed=[];for(let base=0;base<25;base+=4){const part=await Promise.all(Array.from({length:Math.min(4,25-base)},(_,j)=>fetchFile('../r1/g'+String(base+j).padStart(2,'0')+'.bin')));compressed.push(...part)}
  R.network.maps={bytes:compressed.reduce((a,b)=>a+b.byteLength,0),ms:round(now()-t)};
  await run('Видео → WebGL 1080p · 2×',2,1920,1080);
  for(const [w,h] of [[1920,1080],[1280,720],[960,540]])await run('Перекраска '+h+'p · 2×',2,w,h,true);
 }catch(e){R.errors.push(String(e))}finally{busy=false;v.pause();if(videoURL){URL.revokeObjectURL(videoURL);videoURL=null}compressed=[];pack.clear();wanted.clear();exportReport();$('start').disabled=false;status(R.errors.length?'Тест закончен с замечаниями. Скопируйте JSON.':'Готово! Нажмите «Копировать результаты» и пришлите их.')}};
