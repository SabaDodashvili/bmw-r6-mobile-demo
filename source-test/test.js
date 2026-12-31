'use strict';
const $=id=>document.getElementById(id),v=$('v'),c=$('c');
const status=t=>$('status').textContent=t,now=()=>performance.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const round=n=>Number.isFinite(n)?Math.round(n*100)/100:null;
const dist=a=>{if(!a.length)return {n:0};const x=[...a].sort((a,b)=>a-b);return {n:x.length,p50:round(x[Math.floor((x.length-1)*.5)]),p95:round(x[Math.floor((x.length-1)*.95)]),max:round(x.at(-1))}};
const clips=[
 {label:'1080p',path:'../r1/forward.mp4',width:1920,height:1080,codec:'avc1.640032',videoBitrate:11810000,encodedAudio:true},
 {label:'720p',path:'720.mp4',width:1280,height:720,codec:'avc1.64001f',videoBitrate:2734000,encodedAudio:false},
 {label:'540p',path:'540.mp4',width:960,height:540,codec:'avc1.64001f',videoBitrate:1723000,encodedAudio:false}
];
const R={version:'source-test-1.1',fps:24,sourceFrames:97,playbackRate:2,outputCanvas:[1920,1080],tests:[],sources:[],errors:[],capabilities:{}};
let gl,tex,program,ext,busy=false,hidden=false,url=null;
document.addEventListener('visibilitychange',()=>{if(busy&&document.hidden)hidden=true});
function waitEvent(event,action,ms=15000){return new Promise((res,rej)=>{let timer;const clean=()=>{clearTimeout(timer);v.removeEventListener(event,ok);v.removeEventListener('error',bad)};const ok=()=>{clean();res()};const bad=()=>{clean();rej(Error('Ошибка видео: '+event))};v.addEventListener(event,ok,{once:true});v.addEventListener('error',bad,{once:true});timer=setTimeout(()=>{clean();rej(Error('Таймаут '+event))},ms);try{action()}catch(e){clean();rej(e)}})}
async function rewind(){v.pause();if(v.readyState<2)await waitEvent('loadeddata',()=>v.load());if(Math.abs(v.currentTime)>.001||v.seeking)await waitEvent('seeked',()=>v.currentTime=0)}
async function download(clip){const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),90000),t=now();try{const r=await fetch(clip.path,{signal:ac.signal});if(!r.ok)throw Error(clip.path+': HTTP '+r.status);const blob=await r.blob();return {blob,ms:round(now()-t)}}finally{clearTimeout(timer)}}
async function capability(clip){const contentType='video/mp4; codecs="'+clip.codec+'"',a={canPlayType:v.canPlayType(contentType)};
 if(navigator.mediaCapabilities?.decodingInfo)try{const y=await navigator.mediaCapabilities.decodingInfo({type:'file',video:{contentType,width:clip.width,height:clip.height,bitrate:clip.videoBitrate,framerate:48}});a.native48={supported:y.supported,smooth:y.smooth,powerEfficient:y.powerEfficient}}catch(e){a.native48={error:e.name}}
 if(typeof VideoDecoder==='function')try{const y=await VideoDecoder.isConfigSupported({codec:clip.codec,codedWidth:clip.width,codedHeight:clip.height,hardwareAcceleration:'prefer-hardware'});a.webCodecsPreferenceSupported=y.supported}catch(e){a.webCodecsPreferenceSupported=null}
 return a;
}
function shader(type,src){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s}
function setupGL(){gl=c.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});if(!gl)return;program=gl.createProgram();
 gl.attachShader(program,shader(gl.VERTEX_SHADER,'#version 300 es\nin vec2 pos;out vec2 uv;void main(){gl_Position=vec4(pos,0.,1.);uv=vec2((pos.x+1.)*.5,(1.-pos.y)*.5);}'));
 gl.attachShader(program,shader(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;in vec2 uv;out vec4 fragColor;uniform sampler2D shot;void main(){fragColor=texture(shot,uv);}'));
 gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
 const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);const pos=gl.getAttribLocation(program,'pos');gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
 gl.uniform1i(gl.getUniformLocation(program,'shot'),0);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
 ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
}
function texture(w,h,imageMode){if(tex)gl.deleteTexture(tex);tex=gl.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);if(!imageMode)gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,w,h);for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);gl.viewport(0,0,1920,1080)}
async function run(clip,webgl,imageMode=false){
 if(hidden)throw Error('Вкладка была свёрнута. Повторите тест.');
 const label=clip.label+' · '+(webgl?(imageMode?'WebGL texImage':'WebGL texSub'):'Обычное видео');status(label+'…');
 let prep=now();v.classList.toggle('source',webgl);c.hidden=!webgl;
 await rewind();v.playbackRate=2;if(webgl)texture(v.videoWidth,v.videoHeight,imageMode);
 const preparationMs=round(now()-prep),frames=new Set(),submitted=new Set(),gaps=[],upload=[],draw=[],queries=[],gpu=[];
 let callbacks=0,presented0=null,presented1=null,last=null,first=null,firstSubmit=null,waiting=0,elapsed=null,idx=null,finish,err=null;
 const q0=v.getVideoPlaybackQuality?.(),waited=()=>waiting++;v.addEventListener('waiting',waited);const t=now();
 try{await new Promise((res,rej)=>{
 let done=false;const close=e=>{if(done)return;done=true;clearTimeout(timer);elapsed=now()-t;v.removeEventListener('ended',finish);if(idx!=null)v.cancelVideoFrameCallback(idx);e instanceof Error?rej(e):res()};finish=()=>close();const timer=setTimeout(()=>close(Error('Таймаут '+label)),15000);v.addEventListener('ended',finish,{once:true});
 const cb=(at,md)=>{if(done)return;try{
  if(hidden){close(Error('Вкладка была свёрнута'));return}
  const n=Math.round(md.mediaTime*24);
  if(n>=0&&n<=96){callbacks++;frames.add(n);if(first===null)first=at-t;if(last!=null)gaps.push(at-last);last=at;
   if(Number.isFinite(md.presentedFrames)){if(presented0===null)presented0=md.presentedFrames;presented1=md.presentedFrames}
   if(webgl){let q=null;if(ext&&callbacks%12===1){q=gl.createQuery();gl.beginQuery(ext.TIME_ELAPSED_EXT,q)}
    let a=now();gl.activeTexture(gl.TEXTURE0);if(imageMode)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,v);else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,v);upload.push(now()-a);
    a=now();gl.drawArrays(gl.TRIANGLE_STRIP,0,4);draw.push(now()-a);
    if(q){gl.endQuery(ext.TIME_ELAPSED_EXT);queries.push(q)}
   }
   submitted.add(n);if(firstSubmit===null)firstSubmit=now()-t;
  }
  idx=v.requestVideoFrameCallback(cb);
 }catch(e){close(e)}};
 idx=v.requestVideoFrameCallback(cb);v.play().catch(e=>close(e instanceof Error?e:Error(String(e))));
 })}catch(e){err=String(e)}finally{v.pause();v.removeEventListener('waiting',waited)}
 const q1=v.getVideoPlaybackQuality?.();let gpuValid=!!ext;if(queries.length){await sleep(100);gpuValid=!gl.getParameter(ext.GPU_DISJOINT_EXT);for(const q of queries){if(gpuValid&&gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))gpu.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6);gl.deleteQuery(q)}}
 const val={label,uploadMethod:webgl?(imageMode?'texImage2D':'texSubImage2D'):null,source:[v.videoWidth,v.videoHeight],output:webgl?[1920,1080]:null,expectedFrames:97,durationMs:round(elapsed),preparationMs,firstCallbackMs:round(first),firstSubmitMs:round(firstSubmit),callbacks,uniqueCallbacks:frames.size,uniqueSubmitted:submitted.size,poses:[...submitted],browserPresentedFramesSpan:presented0!==null?presented1-presented0+1:null,decoderDropped:q0&&q1?q1.droppedVideoFrames-q0.droppedVideoFrames:null,decoderTotal:q0&&q1?q1.totalVideoFrames-q0.totalVideoFrames:null,waitingEvents:waiting,callbackGapMs:dist(gaps),cpuUploadMs:dist(upload),cpuDrawMs:dist(draw),gpuUploadDrawMs:gpuValid?dist(gpu):null,glError:webgl?gl.getError():null,error:err};
 R.tests.push(val);if(err)R.errors.push(err);
 const tr=$('rows').insertRow(),f=x=>x??'—';for(const item of [label,(val.durationMs/1000).toFixed(2),val.uniqueSubmitted+'/97',f(val.decoderDropped),f(val.callbackGapMs.p95),webgl?f(val.cpuUploadMs.p50)+' / '+f(val.cpuUploadMs.p95):'—',f(val.gpuUploadDrawMs?.p95)])tr.insertCell().textContent=item;
 await sleep(350);
}
function release(){v.pause();v.removeAttribute('src');v.load();if(url){URL.revokeObjectURL(url);url=null}}
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('report').value);status('Скопировано. Пришлите JSON.')}catch(e){$('report').focus();$('report').select();status('Выделено. Скопируйте вручную.')}};
$('start').onclick=async()=>{if(busy)return;busy=true;hidden=false;$('start').disabled=true;$('copy').disabled=true;$('rows').replaceChildren();$('report').value='';R.tests=[];R.sources=[];R.errors=[];
 try{
 if(!gl)setupGL();R.capabilities={webgl2:!!gl,videoFrameCallback:typeof v.requestVideoFrameCallback==='function',playbackQuality:typeof v.getVideoPlaybackQuality==='function',gpuTiming:!!ext};
 if(!R.capabilities.videoFrameCallback)throw Error('Нужен браузер с requestVideoFrameCallback');
 for(const clip of clips){if(hidden)throw Error('Вкладка была свёрнута');release();status('Загрузка '+clip.label+'…');const {blob,ms}=await download(clip);url=URL.createObjectURL(blob);v.src=url;v.muted=true;
 const init=now();await rewind();const native={label:clip.label,width:v.videoWidth,height:v.videoHeight,durationSec:round(v.duration),bytes:blob.size,downloadMs:ms,firstPreparationMs:round(now()-init),codec:clip.codec,videoBitrate:clip.videoBitrate,encodedAudio:clip.encodedAudio,capabilities:await capability(clip)};R.sources.push(native);
 if(v.videoWidth!==clip.width||v.videoHeight!==clip.height||Math.abs(v.duration-97/24)>.04)throw Error('Несовпадение параметров источника '+clip.label);
 await run(clip,false);if(gl){await run(clip,true);if(clip.height===1080)await run(clip,true,true);}
 }
 if(!gl)R.errors.push('WebGL 2 недоступен: только тест обычного видео');
 }catch(e){R.errors.push(String(e))}finally{busy=false;v.pause();if(url){URL.revokeObjectURL(url);url=null}if(gl&&tex){gl.deleteTexture(tex);tex=null}$('report').value=JSON.stringify(R,null,2);$('copy').disabled=false;$('start').disabled=false;status(R.errors.length?'Тест завершён с замечаниями. Пришлите JSON.':'Готово! Скопируйте результаты и пришлите JSON.')}
};
