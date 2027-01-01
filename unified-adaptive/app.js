'use strict';
const $=s=>document.getElementById(s);
const boot=window.bmwBoot||{stage:'app',events:[],errors:[]};let gl=null,mode='loading',staticReason=null;
function stage(name,detail){boot.stage=name;boot.events.push({name,ms:Math.round(performance.now()),detail:detail||null})}
stage('capabilities');
try{gl=$('screen').getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:false,powerPreference:'high-performance'})}catch(e){boot.errors.push('WebGL create: '+e.message)}
const player=$('routeVideo'),capabilities={userAgent:navigator.userAgent,webGL2:!!gl,maxTextureSize:gl?gl.getParameter(gl.MAX_TEXTURE_SIZE):null,
 gzipNative:typeof DecompressionStream==='function',worker:typeof Worker==='function',requestVideoFrameCallback:typeof player.requestVideoFrameCallback==='function',
 cancelVideoFrameCallback:typeof player.cancelVideoFrameCallback==='function',imageDecode:typeof HTMLImageElement.prototype.decode==='function',
 playbackQuality:typeof player.getVideoPlaybackQuality==='function',h264High42:player.canPlayType('video/mp4; codecs="avc1.64002a"'),videoMP4:player.canPlayType('video/mp4')};
boot.capabilities=capabilities;
const reduceMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
const connection=()=>navigator.connection||navigator.mozConnection||navigator.webkitConnection||null;
const qualification={status:'waiting',reason:null,preflight:null,decisionMs:null,mildStreak:0,policy:'required feature/preference gate; MediaCapabilities/network are advisory; real selected route qualifies. No background video downloads.',
 thresholds:{minSubmittedRatio:.75,minNormalizedUniqueFps:30,maxCallbackP95Ms:80,maxSlowGapRatio:.15,earlyMinRatio:.52,earlyMaxP95Ms:120,earlyMinProgress:24,earlyMinDurationMs:500,earlySustainMs:200,earlyMinSamples:3,mildFailuresBeforeStatic:2},observations:[]};
function modeBadge(text){const b=$('modeBadge');if(b)b.textContent=text}
function networkSnapshot(){const n=connection();return {online:navigator.onLine,saveData:!!n?.saveData,effectiveType:n?.effectiveType||null,downlink:n?.downlink??null,rtt:n?.rtt??null}}
function staticGate(){
 if(reduceMotion.matches)return 'предпочтение reduced motion';
 if(!gl||gl.isContextLost())return 'WebGL 2 недоступен';
 if(!capabilities.gzipNative||gzipInfo.nativeError||gzipInfo.mode!=='native')return 'нет быстрой нативной распаковки карт';
 if(!capabilities.requestVideoFrameCallback||!capabilities.cancelVideoFrameCallback)return 'нет точных видеокадровых callbacks';
 if(!capabilities.h264High42&&!capabilities.videoMP4)return 'H.264 недоступен';
 if(connection()?.saveData)return 'экономия трафика';
 return null
}
function temporaryGate(){if(document.hidden)return 'страница скрыта';if(navigator.onLine===false)return 'временно нет подключения';return null}
async function qualifyDevice(){
 const reason=staticGate();qualification.initialNetwork=networkSnapshot();if(reason){setStaticMode(reason);return}
 // Feature-eligible devices may play immediately, even while the advisory call is pending.
 mode='native';qualification.status='candidate';qualification.reason='обязательные API доступны; первый поворот проверит реальную скорость';qualification.decisionMs=Math.round(performance.now());
 stage('native-candidate');modeBadge('Вращение · проверка первым поворотом');$('speed').disabled=false;$('msg').textContent='Готово. Первый выбранный поворот проверит производительность.';
 if(!navigator.mediaCapabilities||typeof navigator.mediaCapabilities.decodingInfo!=='function'){qualification.preflight={status:'unavailable'};return}
 qualification.preflight={status:'pending'};let timer;const start=performance.now();
 try{
 const info=await Promise.race([navigator.mediaCapabilities.decodingInfo({type:'file',video:{contentType:'video/mp4; codecs="avc1.64002a"',width:1920,height:1080,bitrate:10000000,framerate:48}}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('MediaCapabilities timeout')),500)})]);
 qualification.preflight={status:'reported',supported:!!info.supported,smooth:!!info.smooth,powerEfficient:!!info.powerEfficient,ms:Math.round(performance.now()-start)};
 }catch(e){qualification.preflight={status:'unknown',error:String(e.message||e),ms:Math.round(performance.now()-start)}}
 finally{clearTimeout(timer)}
}
// Pure assessment for actual presented original poses. Normalize FPS and cadence
// to 2x so deliberate 1x/1.6x playback is not mistaken for a slow device.
function assessPlayback(info,route,gaps=[]){
 const speed=info.speed||2,factor=2/speed,t=qualification.thresholds,ratio=info.submitted/info.target;
 const uniqueFps=(info.submitted-1)*1000/Math.max(1,info.ms),normalizedFps=uniqueFps*factor;
 const p95=info.callbackGapsMs?.p95??null,budget=route.durationSec*1000*factor*1.35+120;
 const slowGapCount=gaps.filter(g=>g>t.maxCallbackP95Ms*factor).length,slowGapRatio=gaps.length?slowGapCount/gaps.length:0;
 const cadenceWarning=p95!==null&&p95>t.maxCallbackP95Ms*factor;
 const corrupt=!!info.mapAlignmentErrors||!!info.glError;
 const severe=corrupt||ratio<.58||normalizedFps<22||info.ms>budget*1.6;
 const mild=ratio<t.minSubmittedRatio||normalizedFps<t.minNormalizedUniqueFps||info.ms>budget||info.mapMisses>Math.max(2,Math.floor(info.target*.05))||(cadenceWarning&&slowGapRatio>t.maxSlowGapRatio);
 const severity=severe?'severe':mild?'mild':'good';
 return {from:info.from,to:info.to,submitted:info.submitted,target:info.target,ratio,uniqueFps,normalizedFps,callbackP95Ms:p95,cadenceWarning,slowGapRatio,motionMs:info.ms,budgetMs:Math.round(budget),passed:severity==='good',severity,terminalClampCount:info.terminalClampCount||0}
}
function applyAssessment(obs){
 qualification.observations.push(obs);
 if(obs.severity==='severe'){setStaticMode('реальная анимация сильно просела или нарушилась точность');return}
 if(obs.severity==='mild'){
 qualification.mildStreak++;
 if(qualification.mildStreak>=qualification.thresholds.mildFailuresBeforeStatic){setStaticMode('два поворота подряд не достигли порогов плавности');return}
 qualification.status='watch';qualification.reason='один пограничный замер; следующий поворот проверит повторно';qualification.decisionMs=Math.round(performance.now());
 modeBadge('Вращение · повторная оценка');$('msg').textContent='Ракурс '+obs.to+' · пограничный результат, режим пока сохранён';return
 }
 qualification.mildStreak=0;qualification.status='qualified';qualification.reason='подтверждён реальным поворотом';qualification.decisionMs=Math.round(performance.now());modeBadge('Вращение · подтверждено');$('msg').textContent='Ракурс '+obs.to+' · плавность подтверждена'
}
const lastOf=a=>a[a.length-1];
function qualitySnapshot(v){if(typeof v.getVideoPlaybackQuality==='function'){try{return v.getVideoPlaybackQuality()}catch(e){}}
 return {droppedVideoFrames:typeof v.webkitDroppedFrameCount==='number'?v.webkitDroppedFrameCount:null,totalVideoFrames:typeof v.webkitDecodedFrameCount==='number'?v.webkitDecodedFrameCount:null}}
const buttons=[...document.querySelectorAll('[data-n]')], pack=new Map(),loads=new Map(),compressed=new Map(),fetches=new Map(),fetchQueue=[],anchors=new Map(),logs=[],errors=[];
let activeFetches=0,wanted=new Set([0]),routeKeys=null,mapFailure=null,routeEndPage=null;
const compressedBytes=()=>[...compressed.values()].reduce((sum,b)=>sum+b.byteLength,0);
let M,U,S,G,tex=[],f=0,moving=false,currentSource=null,currentMap=-1,clock=0,flight=0,sourceID,startCost=0,ready=false;
const decodeLog=[],dist=a=>{if(!a.length)return {n:0};const s=[...a].sort((a,b)=>a-b);return {n:s.length,p50:+s[Math.floor((s.length-1)*.5)].toFixed(2),p95:+s[Math.floor((s.length-1)*.95)].toFixed(2),max:+s[s.length-1].toFixed(2)}};let lastVideoUploadMs=0;
const wait=ms=>new Promise(r=>setTimeout(r,ms)),url=(i)=>'g'+String(i).padStart(2,'0')+'.bin';
const fail=e=>{console.error(e);errors.push(String(e));$('msg').textContent='Ошибка: '+e.message;};
async function bin(u,timeoutMs=20000){const ac=new AbortController(),timeout=setTimeout(()=>ac.abort(),timeoutMs);try{const r=await fetch(u,{signal:ac.signal});if(!r.ok)throw Error(u+': '+r.status);return await r.arrayBuffer()}finally{clearTimeout(timeout)}}
function pump(){while(activeFetches<3&&fetchQueue.length){const priority=routeKeys?fetchQueue.findIndex(j=>routeKeys.has(j.k)):-1;const job=fetchQueue.splice(priority<0?0:priority,1)[0];activeFetches++;bin(url(job.k)).then(b=>{compressed.set(job.k,b);job.resolve(b)},job.reject).finally(()=>{fetches.delete(job.k);activeFetches--;pump()});}}
function getCompressed(k){if(compressed.has(k))return Promise.resolve(compressed.get(k));if(fetches.has(k))return fetches.get(k);let resolve,reject;const p=new Promise((r,j)=>{resolve=r;reject=j});fetches.set(k,p);fetchQueue.push({k,resolve,reject});pump();return p}
// Safari 15.x lacks DecompressionStream. Only fallback devices load the bundled MIT decoder.
const GZIP_URL=new URL('../unified-native-ios/gzip-fallback.js',document.baseURI).href;
let worker=null,workerDisabled=!capabilities.worker,workerId=0,workerJobs=new Map(),mainDecoderLoad=null;
const gzipInfo={native:capabilities.gzipNative,mode:capabilities.gzipNative?'native':'unselected-legacy',nativePages:0,fallbackPages:0,workerFailures:[],nativeError:null};
function disableWorker(reason){if(workerDisabled)return;workerDisabled=true;gzipInfo.workerFailures.push(String(reason));if(worker)worker.terminate();worker=null;
 for(const [id,j] of workerJobs){clearTimeout(j.timer);j.reject(Error('Gzip worker unavailable: '+reason))}workerJobs.clear()}
function workerDecode(bytes,size,index){
 if(workerDisabled)return Promise.reject(Error('Worker disabled'));
 if(!worker){try{worker=new Worker(GZIP_URL);worker.onmessage=e=>{const m=e.data,j=workerJobs.get(m.id);if(!j)return;workerJobs.delete(m.id);clearTimeout(j.timer);if(m.error){const err=Error(m.error);err.badMap=true;j.reject(err)}else j.resolve(new Uint8Array(m.buffer))};
 worker.onerror=e=>disableWorker(e.message||'Worker initialization error');
 }catch(e){disableWorker(e.message);return Promise.reject(e)}}
 return new Promise((resolve,reject)=>{const id=++workerId,timer=setTimeout(()=>disableWorker('Decode timeout'),25000);
 workerJobs.set(id,{resolve,reject,timer});try{worker.postMessage({id,bytes,size,index})}catch(e){disableWorker(e.message)}})
}
async function mainDecode(bytes,size,index){
 if(typeof window.BMWGunzip!=='function'){if(!mainDecoderLoad)mainDecoderLoad=new Promise((res,rej)=>{const script=document.createElement('script');const t=setTimeout(()=>rej(Error('Gzip script timeout')),12000);script.src=GZIP_URL;script.onload=()=>{clearTimeout(t);res()};script.onerror=()=>{clearTimeout(t);rej(Error('Gzip script load error'))};document.head.appendChild(script)});await mainDecoderLoad}
 if(typeof window.BMWGunzip!=='function')throw Error('Gzip decoder unavailable');gzipInfo.mode='legacy-js-main';return window.BMWGunzip(bytes,size,index)
}
async function decodeGzip(bytes,size,index){
 if(gzipInfo.native&&!gzipInfo.nativeError){try{const d=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());if(d.length!==size)throw Error('Wrong native map size');gzipInfo.nativePages++;return d}
 catch(e){gzipInfo.nativeError=String(e.message||e);boot.errors.push('Native gzip fallback: '+gzipInfo.nativeError)}}
 if(!workerDisabled){try{const d=await workerDecode(bytes,size,index);gzipInfo.mode='legacy-js-worker';gzipInfo.fallbackPages++;return d}catch(e){if(e.badMap)throw e;disableWorker(e.message)}}
 const d=await mainDecode(bytes,size,index);gzipInfo.fallbackPages++;return d
}
async function page(k){if(k<0||k>24)return;if(pack.has(k))return pack.get(k);if(loads.has(k))return loads.get(k);
 const p=(async()=>{const zipped=await getCompressed(k),dt=performance.now(),stride=S+G;const data=await decodeGzip(zipped,(k===24?1:4)*stride,k);
 if(data.length!==(k===24?1:4)*stride)throw Error('Invalid map size '+k);
 decodeLog.push(performance.now()-dt);if(wanted.has(k))pack.set(k,data);return data})().finally(()=>loads.delete(k));loads.set(k,p);return p;}
let lastPrepare='';
function warm(n,dir,awaitAll=false){const k=n>>2,key=k+':'+dir;if(key===lastPrepare&&!awaitAll)return Promise.resolve();lastPrepare=key;
 wanted=new Set([k-1,k,k+1,k+2*dir,k+3*dir,k+4*dir,k+5*dir].filter(i=>i>=0&&i<=24&&(!routeKeys||routeKeys.has(i))));
 if(routeEndPage!=null)wanted.add(routeEndPage);for(const i of pack.keys())if(!wanted.has(i))pack.delete(i);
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
function draw(n,im){let d=pack.get(n>>2);if(!d)return false;let [,,w,h]=M.roi,off=(n%4)*(S+G);
 gl.activeTexture(gl.TEXTURE0);
 gl.bindTexture(gl.TEXTURE_2D,tex[0]);
 if(im instanceof HTMLVideoElement){const t=performance.now();gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,im);if(im instanceof HTMLVideoElement)lastVideoUploadMs=performance.now()-t;}
 else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,im);
 if(currentMap!==n){gl.activeTexture(gl.TEXTURE1);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RG,gl.UNSIGNED_BYTE,d.subarray(off,off+S));gl.activeTexture(gl.TEXTURE2);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w/4,h/2,gl.RGB,gl.UNSIGNED_BYTE,d.subarray(off+S,off+S+G));currentMap=n;}
 f=n;currentSource=im;paint();return true;}
function swatch(v){if(!/^#[0-9a-f]{6}$/i.test(v))return;$('picker').value=v;$('hex').value=v.toUpperCase();$('stock').checked=false;if(ready)paint();}
$('picker').oninput=e=>swatch(e.target.value);$('hex').oninput=e=>swatch(e.target.value);$('hex').onblur=()=>$('hex').value=$('picker').value.toUpperCase();document.querySelectorAll('[data-c]').forEach(b=>b.onclick=()=>swatch(b.dataset.c));['finish','metal','stock'].forEach(n=>$(n).oninput=()=>{if(ready)paint()});$('full').onchange=()=>$('stage').classList.toggle('full',$('full').checked);
async function anchor(n){await anchorImage(n);wanted.add(n>>2);await page(n>>2);currentMap=-1;if(gl.isContextLost())throw Error('WebGL context lost');if(!draw(n,anchors.get(n)))throw Error('Anchor map unavailable');const ge=gl.getError();if(ge!==gl.NO_ERROR||gl.isContextLost())throw Error('Anchor GL error '+ge);activateStop(n);}
const anchorLoads=new Map();
function anchorImage(n){if(anchors.has(n))return Promise.resolve(anchors.get(n));if(anchorLoads.has(n))return anchorLoads.get(n);
 const im=new Image();const loaded=new Promise((res,rej)=>{im.addEventListener('load',()=>res(),{once:true});im.addEventListener('error',()=>rej(Error('Photo '+n+' load failed')),{once:true})});loaded.catch(()=>{});
 im.src=n+'.png';const decoded=typeof im.decode==='function'?im.decode().catch(()=>loaded):loaded;
 const p=decoded.then(()=>{anchors.set(n,im);return im}).finally(()=>anchorLoads.delete(n));anchorLoads.set(n,p);return p
}
function setPhotoMode(reason,n=0){
 mode='image-only';ready=false;staticReason=reason;qualification.status='photo-only';qualification.reason=reason;qualification.decisionMs=Math.round(performance.now());stage('poster-fallback',reason);modeBadge('Фотографии · без WebGL');
 $('stage').classList.remove('gl-ready');$('stage').classList.add('poster-fallback');$('stage').setAttribute('aria-busy','false');$('poster').src=n+'.png';$('poster').style.opacity='1';$('screen').style.opacity='1';f=n;activateStop(n);
 $('msg').textContent='Только фотографии: '+reason+'. Перекраска и вращение недоступны; причина в JSON.';
 $('speed').disabled=true;['picker','hex','finish','metal','stock'].forEach(id=>$(id).disabled=true);document.querySelectorAll('[data-c]').forEach(b=>b.disabled=true);buttons.forEach(b=>b.disabled=false);
}
function setLoadError(reason){
 mode='load-error';ready=false;qualification.status='startup-error';qualification.reason=reason;qualification.decisionMs=Math.round(performance.now());stage('startup-error',reason);
 $('stage').classList.remove('gl-ready','poster-fallback');$('stage').setAttribute('aria-busy','false');$('loadingText').textContent='Не удалось подготовить цвет и маску';$('retry').hidden=false;
 modeBadge('Ошибка загрузки');$('msg').textContent=reason+' · обновите страницу или скопируйте JSON';buttons.forEach(b=>b.disabled=true);$('speed').disabled=true
}
function setStaticMode(reason){
 mode='static-gl';staticReason=reason;qualification.status='static';qualification.reason=reason;qualification.decisionMs=Math.round(performance.now());stage('static-recolor',reason);
 modeBadge(reduceMotion.matches?'Статика · без анимации':'Статика · плавная смена');
 $('msg').textContent='Статичные ракурсы и перекраска: '+reason; $('speed').disabled=true;
}
// CSS composition only: hide the *already painted* canvas against the dark stage,
// swap the complete prepared texture set at zero opacity, then reveal it.
// The unpainted poster remains hidden in .gl-ready for the entire transition.
function fadeOpacity(el,value,ms){
 if(reduceMotion.matches||document.hidden){el.style.transition='none';el.style.opacity=String(value);return Promise.resolve()}
 return new Promise(resolve=>{
 let timer,finished=false;const end=()=>{if(finished)return;finished=true;clearTimeout(timer);el.removeEventListener('transitionend',onend);el.style.transition='none';el.style.opacity=String(value);resolve()};
 const onend=e=>{if(e.target===el&&e.propertyName==='opacity')end()};
 el.addEventListener('transitionend',onend);el.style.transition='opacity '+ms+'ms ease-in-out';el.style.opacity=String(value);timer=setTimeout(end,ms+55)
 })
}
async function fadePrepared(to){
 const canvas=$('screen'),t=performance.now();await fadeOpacity(canvas,0,85);
 try{commitEndpoint(to)}
 finally{await fadeOpacity(canvas,1,100)}
 return performance.now()-t
}
async function staticGo(to, temporaryReason=null){
 if(![0,48,96].includes(to)||to===f||moving)return false;const from=f;moving=true;buttons.forEach(b=>b.disabled=true);const t=performance.now();
 const endpointPrep={prepared:false,allocated:false,allocationMs:0,textureUploadMs:0,mapUploadMs:0,totalMs:0};let fadeMs=0;
 try{
 $('msg').textContent='Подготовка ракурса '+to+'.';
 if(mode!=='image-only'&&ready){
 wanted=new Set([from>>2,to>>2]);for(const k of pack.keys())if(!wanted.has(k))pack.delete(k);
 await prepareEndpoint(to,endpointPrep);fadeMs=await fadePrepared(to);wanted=new Set([to>>2]);for(const k of pack.keys())if(!wanted.has(k))pack.delete(k);$('stage').classList.add('gl-ready')
 }else {
 const im=await anchorImage(to),poster=$('poster'),dt=performance.now();await fadeOpacity(poster,0,85);poster.src=im.src;f=to;activateStop(to);await fadeOpacity(poster,1,100);fadeMs=performance.now()-dt
 }
 const info={status:'static',mode,temporary:!!temporaryReason,from,to,reason:temporaryReason||staticReason,ms:Math.round(performance.now()-t),fadeMs:Math.round(fadeMs),endpointPrep,mapAlignmentErrors:mode!=='image-only'&&currentMap!==to?1:0,routeVideoBytes:0};
 logs.push(info);$('msg').textContent='Ракурс '+to+' · '+(temporaryReason||staticReason);$('stats').textContent=reduceMotion.matches?'Мгновенная смена':'Плавная смена';return info
 }catch(e){errors.push('Static view '+to+': '+e.message);if(!gl||gl.isContextLost())setPhotoMode(e.message,from);else{$('screen').style.opacity='1';$('msg').textContent='Ракурс не загрузился; предыдущая перекраска сохранена: '+e.message};return false}
 finally{standbyPose=null;moving=false;buttons.forEach(b=>b.disabled=false)}
}
// Exactly one extra set (one FHD RGBA + the two small mask textures).
// Prepare destination pixels + maps before playback; swap texture bindings at destination.
let standby=null,standbyPose=null;
function bindSet(set){for(let i=0;i<3;i++){gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,set[i])}}
function allocateStandby(){
 const [,,w,h]=M.roi,created=[];
 try{
 for(const [i,internal,W,H] of [[0,gl.RGBA8,1920,1080],[1,gl.RG8,w,h],[2,gl.RGB8,w/4,h/2]]){
 const t=gl.createTexture();if(!t)throw Error('Standby texture allocation');created.push(t);gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);
 if(i===0)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,W,H,0,gl.RGBA,gl.UNSIGNED_BYTE,null);else gl.texStorage2D(gl.TEXTURE_2D,1,internal,W,H);
 for(const a of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,a,gl.LINEAR);
 for(const a of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,a,gl.CLAMP_TO_EDGE);
 }
 const ge=gl.getError();if(ge!==gl.NO_ERROR||gl.isContextLost())throw Error('Standby allocation GL '+ge);
 return created
 }catch(e){for(const t of created)gl.deleteTexture(t);throw e}
 finally{bindSet(tex)}
}
async function prepareEndpoint(to,stats){
 standbyPose=null;const t=performance.now(),[,,w,h]=M.roi,off=(to%4)*(S+G);
 wanted.add(to>>2);const [im,d]=await Promise.all([anchorImage(to),page(to>>2)]);
 if(!d||d.length<off+S+G)throw Error('Destination map missing');
 const alloc=performance.now();if(!standby){standby=allocateStandby();stats.allocated=true}stats.allocationMs=performance.now()-alloc;
 try{
 if(gl.isContextLost())throw Error('WebGL context lost');
 gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,standby[0]);const up=performance.now();
 gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,im);stats.textureUploadMs=performance.now()-up;
 const maps=performance.now();
 gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,standby[1]);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RG,gl.UNSIGNED_BYTE,d.subarray(off,off+S));
 gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,standby[2]);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w/4,h/2,gl.RGB,gl.UNSIGNED_BYTE,d.subarray(off+S,off+S+G));
 stats.mapUploadMs=performance.now()-maps;
 const ge=gl.getError();if(ge!==gl.NO_ERROR||gl.isContextLost())throw Error('Destination preupload GL '+ge);
 standbyPose=to;stats.prepared=true;stats.totalMs=performance.now()-t;
 }finally{bindSet(tex)}
}
function commitEndpoint(to){
 if(!standby||standbyPose!==to)throw Error('Destination was not prepared');
 const started=performance.now(),active=tex,prepared=standby;bindSet(prepared);paint();
 const ge=gl.getError();if(ge!==gl.NO_ERROR||gl.isContextLost()){bindSet(active);throw Error('Destination bind GL '+ge)}
 tex=prepared;standby=active;standbyPose=null;f=to;currentMap=to;currentSource=anchors.get(to);activateStop(to);
 return performance.now()-started
}
const textureSetBytes=()=>M?1920*1080*4+S+G:null;
const ROUTES='../unified-native-routes/';let readyMs=null,manifest;
function validateRoutes(m){
 if(m.fps!==48||m.width!==1920||m.height!==1080)throw Error('Invalid native-route manifest');
 for(const from of [0,48,96])for(const to of [0,48,96])if(from!==to){
 const q=m.routes[from+'-'+to],dir=Math.sign(to-from);
 if(!q||q.from!==from||q.to!==to||q.frames!==q.poses.length||q.poses[0]!==from||lastOf(q.poses)!==to||q.finalPoseFirstFrame!==q.poses.indexOf(to)||
 q.poses.some((n,i)=>!Number.isInteger(n)||dir*(n-from)<0||dir*(n-to)>0||(i&&![0,1].includes(dir*(n-q.poses[i-1])))))throw Error('Invalid pose schedule '+from+'-'+to)
 }}
async function prepareNative(v,route,stats){
 const url=new URL(ROUTES+route.file,document.baseURI).href,start=performance.now(),bytes=await bin(url,45000);
 stats.fetchMs=Math.round(performance.now()-start);stats.assetBytes=bytes.byteLength;stats.transferBytes=lastOf(performance.getEntriesByName(url))?.transferSize??null;
 if(bytes.byteLength!==route.bytes)throw Error('Route size mismatch');
 const blobURL=URL.createObjectURL(new Blob([bytes],{type:'video/mp4'}));stats.objectURL=blobURL;
 const t=performance.now();await new Promise((resolve,reject)=>{
 let timeout;const cleanup=()=>{clearTimeout(timeout);v.removeEventListener('loadeddata',loaded);v.removeEventListener('error',failed)};
 const loaded=()=>{cleanup();if(v.videoWidth!==1920||v.videoHeight!==1080||Math.abs(v.duration-route.durationSec)>.03)reject(Error('Route resolution or duration mismatch'));else resolve()};
 const failed=()=>{cleanup();reject(Error('Native H264 route load error '+(v.error?.code??'')))};
 v.addEventListener('loadeddata',loaded,{once:true});v.addEventListener('error',failed,{once:true});timeout=setTimeout(()=>{cleanup();reject(Error('Native route load timeout'))},8000);
 v.src=blobURL;v.load();
 });
 stats.videoReadyMs=Math.round(performance.now()-t)
}
function activateStop(n){buttons.forEach(b=>{b.classList.toggle('active',+b.dataset.n===n);b.setAttribute('aria-pressed',String(+b.dataset.n===n));})}
async function go(to){
 if(mode==='static-gl'||mode==='image-only')return staticGo(to);
 if(mode==='native'){const reason=staticGate();if(reason){setStaticMode(reason);return staticGo(to)}const temporary=temporaryGate();if(temporary)return staticGo(to,temporary)}
 if(!ready||moving||![0,48,96].includes(to)||to===f)return false;
 const from=f,dir=Math.sign(to-from),v=$('routeVideo'),speed=+$('speed').value,seq=++flight,route=manifest.routes[from+'-'+to],fps=manifest.fps;
 const keys=routePages(from,to),compressedAtStart=keys.filter(k=>compressed.has(k)).length,compressedBytesAtStart=compressedBytes();
 moving=true;$('speed').disabled=true;buttons.forEach(b=>b.disabled=true);routeKeys=new Set(keys);routeEndPage=to>>2;mapFailure=null;lastPrepare='';
 const seen=new Set([from]),videos=new Set(),videoFrames=new Set(),callbackPoses=new Set(),uploads=[],gaps=[],decodeStart=decodeLog.length,tstart=performance.now(),timeline=[from],approach=[],encodedPoses=[];
 const asset={file:route.file,assetBytes:0,transferBytes:null,fetchMs:0,videoReadyMs:0};
 const assetLog=()=>({file:asset.file,assetBytes:asset.assetBytes,transferBytes:asset.transferBytes,fetchMs:asset.fetchMs,videoReadyMs:asset.videoReadyMs});
 const endpointPrep={prepared:false,allocated:false,allocationMs:0,textureUploadMs:0,mapUploadMs:0,totalMs:0};
 let phase='prepare',t0,first=null,last=null,miss=0,align=0,peak=0,idx,deadline,quality,visibleFirst=null,reachedCut=false,finishEvent=null,endpointBindMs=null,lastPoseGapMs=null,lastPoseBeforeEndpoint=null,destinationCallbackToDrawMs=null,lastNativeDrawAt=null,committed=false,paintAt=null;
 const approachTiming=[];let terminalClampCount=0,earlyDowngrade=null,wasHidden=document.hidden,badSince=null,badSamples=0;
 const markHidden=()=>{if(document.hidden)wasHidden=true};document.addEventListener('visibilitychange',markHidden);
 const land=(callbackNow=null)=>{
 if(committed)return;phase='endpoint';lastPoseBeforeEndpoint=f;
 endpointBindMs=commitEndpoint(to);paintAt=performance.now();committed=true;
 lastPoseGapMs=lastNativeDrawAt===null?null:paintAt-lastNativeDrawAt;
 destinationCallbackToDrawMs=callbackNow===null?null:paintAt-callbackNow;
 approachTiming.push([to,paintAt-t0]);seen.add(to);timeline.push(to);approach.push(to);
 };
 try{
 const prep=await Promise.allSettled([prepareNative(v,route,asset),preparePath(keys),warm(from,dir,true),prepareEndpoint(to,endpointPrep)]);
 const rejected=prep.find(a=>a.status==='rejected');if(rejected)throw rejected.reason;if(mapFailure)throw mapFailure;
 v.playbackRate=speed/2;quality=qualitySnapshot(v);t0=performance.now();phase='native-motion';$('msg').textContent='Вращение.';
 await new Promise((resolve,reject)=>{
 let done=false;
 const cleanup=()=>{clearTimeout(deadline);v.removeEventListener('ended',onended);v.removeEventListener('error',onerror);if(idx!=null)v.cancelVideoFrameCallback(idx)};
 const stop=(e,why)=>{if(done)return;done=true;cleanup();v.pause();finishEvent=why;e?reject(e):resolve()};
 const onended=()=>{reachedCut=true;try{land();stop(null,'native-ended')}catch(e){stop(e,'endpoint-error')}};const onerror=()=>stop(Error('Native playback error '+(v.error?.code??'')),'error');
 v.addEventListener('ended',onended,{once:true});v.addEventListener('error',onerror,{once:true});
 deadline=setTimeout(()=>stop(Error('Native route timeout'),'timeout'),Math.max(8000,route.durationSec*2000/speed+5000));
 const cb=(now,md)=>{if(done||seq!==flight)return;try{
 if(mapFailure)throw mapFailure;
 if(wasHidden){stop(Error("страница была скрыта во время поворота"),"adaptive-temporary");return}
 let i=Math.round(md.mediaTime*fps);
 // Some WebKit versions report duration at the final callback rather than the
 // final frame PTS. Clamp only one-past-last within one terminal frame interval.
 if(i===route.poses.length&&md.mediaTime>=route.durationSec-1/fps&&md.mediaTime<=route.durationSec+1/fps){i=route.poses.length-1;terminalClampCount++}
 if(i<0||i>=route.poses.length||!Number.isFinite(i))throw Error('Invalid encoded timestamp '+md.mediaTime);
 const n=route.poses[i];videoFrames.add(i);callbackPoses.add(n);encodedPoses.push([i,n]);
 if(first===null)first=performance.now()-t0;if(last!==null)gaps.push(now-last);last=now;
 if(n===to){reachedCut=true;land(now);stop(null,'destination-timestamp');return;}
 if(dir*(n-f)>0){warm(n,dir);if(draw(n,v)){
 if(videos.size===0){const err=gl.getError();if(err!==gl.NO_ERROR||gl.isContextLost())throw Error("Native video upload GL "+err)}
 lastNativeDrawAt=performance.now();if(visibleFirst===null)visibleFirst=lastNativeDrawAt-tstart;seen.add(n);videos.add(n);uploads.push(lastVideoUploadMs);if(currentMap!==n)align++;timeline.push(n);
 if(Math.abs(n-to)<=6){approach.push(n);approachTiming.push([n,lastNativeDrawAt-t0])}
  }else miss++;peak=Math.max(peak,pack.size);}
 const recent=dist(gaps.slice(-15)),progressed=Math.abs(n-from)+1,limits=qualification.thresholds,factor=2/speed;
 if(reduceMotion.matches||connection()?.saveData){earlyDowngrade=reduceMotion.matches?'включено reduced motion':'включена экономия трафика'}
 else if(progressed>=limits.earlyMinProgress&&now-t0>=limits.earlyMinDurationMs*factor){
 const bad=seen.size/progressed<limits.earlyMinRatio||(recent.n>=8&&recent.p95>limits.earlyMaxP95Ms*factor)||miss>=4;
 if(bad){if(badSince===null)badSince=now;badSamples++;if(badSamples>=limits.earlyMinSamples&&now-badSince>=limits.earlySustainMs*factor)earlyDowngrade='устойчивая низкая частота смены поз'}
 else{badSince=null;badSamples=0}
 }
 if(earlyDowngrade){stop(Error(earlyDowngrade),'adaptive-performance-downgrade');return}
 idx=v.requestVideoFrameCallback(cb);
 }catch(e){stop(e,'callback-error')}};
 idx=v.requestVideoFrameCallback(cb);v.play().catch(e=>stop(e,'play-error'));
 });
 const q=qualitySnapshot(v);phase='endpoint';
 if(!committed)land();wanted=new Set([to>>2]);for(const k of pack.keys())if(!wanted.has(k))pack.delete(k);
 const target=Math.abs(to-from)+1,end=performance.now(),expectedApproach=Array.from({length:7},(_,i)=>to-dir*(6-i));
 const info={status:'ok',from,to,speed,target,submitted:seen.size,skipped:target-seen.size,videoCallbacks:videoFrames.size,uniqueCallbackPoses:callbackPoses.size,videoSubmitted:videos.size,videoPoses:[...videos],
 encodedFps:fps,encodedFrames:route.frames,terminalClampCount,encodedPoses,expectedApproach,actualApproach:approach,orderedApproach:lastOf(approach)===to&&approach.every((n,i)=>!i||dir*(n-approach[i-1])>0),approachComplete:approach.length===expectedApproach.length&&approach.every((n,i)=>n===expectedApproach[i]),lastIndices:timeline.slice(-8),
 endpointSource:'approved PNG + exact maps; preuploaded and bound at destination',finishEvent,mapMisses:miss,mapAlignmentErrors:align,firstCallbackMs:Math.round(first||0),callbackGapsMs:dist(gaps),videoUploadMs:dist(uploads),mapDecompressionMs:dist(decodeLog.slice(decodeStart)),decoderDropped:(q.droppedVideoFrames===null||quality.droppedVideoFrames===null)?null:q.droppedVideoFrames-quality.droppedVideoFrames,
 ms:Math.round(end-t0),setupMs:Math.round(t0-tstart),clickToFirstMotionMs:visibleFirst===null?null:Math.round(visibleFirst),clickToStopMs:Math.round(end-tstart),endpointUploadMs:0,endpointPrep,endpointBindMs,lastPoseGapMs,lastPoseBeforeEndpoint,destinationCallbackToDrawMs,approachTiming,textureSetBytes:textureSetBytes(),endpointSpareBytes:textureSetBytes(),routeAsset:assetLog(),pathCompressedAtStart:compressedAtStart,pathCompressedPages:keys.length,pathCold:compressedAtStart<keys.length,compressedBytesAtStart,compressedBytes:compressedBytes(),compressedPages:compressed.size,peakMapPages:Math.max(peak,pack.size),glError:gl.getError(),finish:$('finish').value,color:$('picker').value,metal:$('metal').checked};
 const observation=assessPlayback(info,route,gaps);info.adaptive=observation;logs.push(info);
 $('stats').textContent=info.submitted+'/'+target+' поз · '+(info.ms/1000).toFixed(2)+' с';
 if(wasHidden){qualification.observations.push({...observation,passed:null,severity:'interrupted'});$('msg').textContent='Ракурс '+to+' · вкладка скрывалась; замер не учитывается'}
 else applyAssessment(observation);

 return info;

 }catch(e){
 v.pause();flight++;if(idx!=null)v.cancelVideoFrameCallback(idx);
 const started=(visibleFirst!==null||reachedCut||f!==from),failPose=f,cause=String(e?.message||e),hold=(started||standbyPose===to||committed)?to:from;
 routeKeys=null;routeEndPage=null;lastPrepare='';wanted=new Set([hold>>2]);for(const k of pack.keys())if(!wanted.has(k))pack.delete(k);
 let held=false,holdError=null,recoverySource=null,recoveryFadeMs=null;
 try{
 if(gl.isContextLost())throw Error('WebGL context lost');gl.getError();
 if(committed){held=true;recoverySource='committed texture set'}
 else if(standbyPose===hold){try{recoveryFadeMs=await fadePrepared(hold);held=true;recoverySource='prepared recolored static fade'}catch(a){errors.push('Recovery bind failed: '+a.message)}}
 if(!held){await anchor(hold);held=true;recoverySource='approved PNG upload fallback'}
 }
 catch(a){holdError=String(a?.message||a);ready=false}
 const stopped=performance.now();if(held)seen.add(hold);
 const info={status:held?(hold===to?'degraded':'not-started'):'failed',from,to,speed,submitted:seen.size,phase,error:cause,failurePose:failPose,heldPose:held?hold:null,holdError,contextLost:gl.isContextLost(),orderedApproach:false,
 endpointSource:held?recoverySource:'unavailable',endpointPrep,endpointBindMs,recoveryFadeMs,lastPoseGapMs,lastPoseBeforeEndpoint,destinationCallbackToDrawMs,approachTiming,finishEvent,mapMisses:miss,mapAlignmentErrors:align,glError:gl.getError(),routeAsset:assetLog(),setupMs:t0==null?Math.round(stopped-tstart):Math.round(t0-tstart),ms:t0==null?0:Math.round(stopped-t0),clickToFirstMotionMs:visibleFirst===null?null:Math.round(visibleFirst),clickToStopMs:Math.round(stopped-tstart),terminalClampCount};
 logs.push(info);errors.push('Route '+from+'->'+to+' ['+phase+'] '+cause+(holdError?'; hold: '+holdError:''));
 const temporarilyInterrupted=wasHidden||finishEvent==='adaptive-temporary';
 const measuredFailure=!temporarilyInterrupted&&(t0!=null||/Native H264 route load error|Native video upload GL|Destination bind GL|Standby allocation GL/.test(cause));
 qualification.observations.push({from,to,passed:measuredFailure?false:null,severity:measuredFailure?'severe':'interrupted',reason:cause,submitted:seen.size,target:Math.abs(to-from)+1});
 if(held){$('stats').textContent='Ракурс: '+hold;if(measuredFailure)setStaticMode(cause);else{$('msg').textContent='Временная ошибка: '+cause+' · следующий поворот можно повторить'}}
 else if(!gl||gl.isContextLost())setPhotoMode(holdError||cause,hold);
 else {ready=true;if(measuredFailure)setStaticMode(cause);$('msg').textContent='Не удалось подготовить ракурс: '+(holdError||cause)+' · текущая перекраска сохранена'}

 return held?info:false

 }finally{
 document.removeEventListener('visibilitychange',markHidden);flight++;clearTimeout(deadline);v.pause();if(idx!=null)v.cancelVideoFrameCallback(idx);
 v.removeAttribute('src');v.load();if(asset.objectURL)URL.revokeObjectURL(asset.objectURL);
 routeKeys=null;routeEndPage=null;standbyPose=null;lastPrepare='';moving=false;$('speed').disabled=mode!=='native';buttons.forEach(b=>b.disabled=mode==='loading'||(!ready&&mode!=='image-only'))
 }}
if(typeof reduceMotion.addEventListener==='function')reduceMotion.addEventListener('change',e=>{if(e.matches&&!moving&&mode==='native')setStaticMode('предпочтение reduced motion')});
$('screen').addEventListener('webglcontextlost',e=>{e.preventDefault();ready=false;errors.push('WebGL context lost at pose '+f);setPhotoMode('Потерян контекст WebGL', [0,48,96].reduce((a,b)=>Math.abs(b-f)<Math.abs(a-f)?b:a,0))});
buttons.forEach(b=>b.onclick=()=>go(+b.dataset.n));window.review={go,logs,errors,state:()=>({ready,mode,qualification:qualification.status,stage:boot.stage,textureSetBytes:textureSetBytes(),spareTextureAllocated:!!standby,contextLost:gl?.isContextLost(),initialReadyMs:readyMs,f,moving,cache:pack.size,compressedPages:compressed.size,compressedBytes:compressedBytes(),glerr:gl?.getError(),gpu:gl?gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL||gl.RENDERER):null})};
(async()=>{
 if(!gl){setPhotoMode('WebGL 2 недоступен',0);return}
 stage('metadata');
 const checkedJSON=async url=>{const q=await fetch(url);if(!q.ok)throw Error(url+' HTTP '+q.status);return q.json()};
 const [m,ss,routes]=await Promise.all([checkedJSON('meta.json'),checkedJSON('shader.json'),checkedJSON(ROUTES+'routes.json')]);
 validateRoutes(routes);manifest=routes;M=m;stage('webgl-shader');initGL(ss);
 stage('front-photo');await anchorImage(0);
 stage('front-map-gzip');wanted.add(0);await page(0);
 stage('front-draw');await anchor(0);gl.finish();
 readyMs=Math.round(performance.now());ready=true;$('stage').classList.remove('poster-fallback');$('stage').classList.add('gl-ready');$('stage').setAttribute('aria-busy','false');buttons.forEach(b=>b.disabled=false);
 qualifyDevice();

})().catch(e=>{boot.errors.push(boot.stage+': '+String(e.message||e));errors.push('Initialization '+boot.stage+': '+String(e.message||e));if(!gl||gl.isContextLost()||boot.stage==='webgl-shader'||/Anchor GL error/.test(String(e.message||e)))setPhotoMode(String(e.message||e),0);else setLoadError(String(e.message||e))});

const report=()=>({version:'r6-unified-adaptive-2',mode,staticReason,qualification,network:networkSnapshot(),initialization:boot,gzip:gzipInfo,initialReadyMs:readyMs,extraRouteVideoBytesBeforeFirstClick:0,videoUploadMethod:'texImage2D RGBA/UNSIGNED_BYTE',maskUploadMethod:'texSubImage2D',sourceDimensions:[1920,1080],sourceFrames:97,sourceFps:24,nativeRouteFps:48,
 notes:'Adaptive: no background benchmark video downloads; required feature/preference gate only; MediaCapabilities/network are advisory. Actual requested rotations qualify the renderer, not API guesses. Single marginal result is observed, two consecutive mild failures or one severe failure switches to static. Static mode only requests approved anchor PNG and corresponding gzip page; it uses a short fade through dark stage around preuploaded recolored texture swap, no frame sequence. Native H264 at 48 fps; frame timestamp maps via verified explicit pose schedule, including repeated easing frames. Unique submissions count original poses; approachComplete reports whether all seven ending poses were actually displayed, not merely encoded. Only selected route video fetched; no other video decoder or still tails. Endpoint PNG and maps are prepared before native playback; final timestamp uses texture bindings only. Motion duration includes final bind; endpointPrep is separate. lastPoseGapMs measures CPU submission interval from the last rendered native pose to endpoint paint, not GPU/compositor presentation. CPU times are JS call durations, not GPU execution.',logs,errors});
$('copy').onclick=async()=>{const text=JSON.stringify(report(),null,2);try{await navigator.clipboard.writeText(text);$('copy').textContent='Скопировано';}catch(e){const box=$('report');box.hidden=false;box.value=text;box.focus();box.select();}};
window.review.report=report;
