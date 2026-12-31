'use strict';
const $=id=>document.getElementById(id), v=$('video'), canvas=$('canvas'), now=()=>performance.now();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const round=n=>typeof n==='number'&&Number.isFinite(n)?Math.round(n*100)/100:null;
function stats(a){if(!a.length)return {n:0};const s=[...a].sort((x,y)=>x-y);return {n:s.length,p50:round(s[Math.floor((s.length-1)*.5)]),p95:round(s[Math.ceil((s.length-1)*.95)]),max:round(s.at(-1))}}
const status=s=>$('status').textContent=s;
let busy=false, hidden=false, activeDevice=null, objectURL=null, activeContext=null;
let R;
const errorText=e=>(e&&typeof e.name==='string'?e.name:'Error');
const limit=(p,ms,label)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error(label)),ms);Promise.resolve(p).then(x=>{clearTimeout(timer);resolve(x)},e=>{clearTimeout(timer);reject(e)})});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&busy)hidden=true});
function event(name,action,ms=12000){return new Promise((resolve,reject)=>{let timer;const clean=()=>{clearTimeout(timer);v.removeEventListener(name,ok);v.removeEventListener('error',bad)};const ok=()=>{clean();resolve()};const bad=()=>{clean();reject(new Error('Ошибка медиаданных'))};v.addEventListener(name,ok,{once:true});v.addEventListener('error',bad,{once:true});timer=setTimeout(()=>{clean();reject(new Error('Таймаут '+name))},ms);try{action()}catch(e){clean();reject(e)}})}
async function rewind(){v.pause();if(v.readyState<2)await event('loadeddata',()=>v.load());if(v.currentTime!==0||v.seeking)await event('seeked',()=>v.currentTime=0)}
async function source(){const ac=new AbortController();const id=setTimeout(()=>ac.abort(),60000);try{const t=now(),response=await fetch('../r1/forward.mp4',{signal:ac.signal});if(!response.ok)throw new Error('Видео: HTTP '+response.status);const file=await response.blob();R.network={video:{bytes:file.size,ms:round(now()-t)}};if(objectURL)URL.revokeObjectURL(objectURL);objectURL=URL.createObjectURL(file);v.src=objectURL;await rewind();R.source.actual={width:v.videoWidth,height:v.videoHeight,durationSeconds:round(v.duration)};if(v.videoWidth!==1920||v.videoHeight!==1080||Math.abs(v.duration-97/24)>.15)throw new Error('Размер или длительность исходника изменились')}finally{clearTimeout(id)}}
const SHADER=`
struct VertexOutput { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i:u32)->VertexOutput{
 var p=array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));
 var out:VertexOutput;
 out.pos=vec4f(p[i],0.,1.);
 out.uv=vec2f((p[i].x+1.)*.5,(1.-p[i].y)*.5);
 return out;
}
@group(0) @binding(0) var s:sampler;
@group(0) @binding(1) var image:texture_external;
@fragment fn fs(in:VertexOutput)->@location(0) vec4f{
 return textureSampleBaseClampToEdge(image,s,in.uv);
}
`;
async function setupGPU(){
 const c=R.capabilities;const t=now();let stage='navigator.gpu';
 try{
  if(!navigator.gpu){c.webGPUStatus='API недоступен';return null}
  stage='requestAdapter';
  const adapter=await limit(navigator.gpu.requestAdapter(),10000,'Таймаут адаптера');if(!adapter){c.webGPUStatus='Адаптер не предоставлен';return null}
  c.adapter=true;
  stage='requestDevice';
  const device=await limit(adapter.requestDevice(),10000,'Таймаут устройства');activeDevice=device;c.device=true;
  c.importExternalTexture=typeof device.importExternalTexture==='function';if(!c.importExternalTexture){c.webGPUStatus='importExternalTexture недоступен';return null}
  device.addEventListener('uncapturederror',e=>{if(R?.gpuErrors)R.gpuErrors.push('Uncaptured: '+errorText(e.error))});
  device.lost.then(i=>{if(busy&&activeDevice===device)R.gpuErrors.push('Device lost: '+i.reason)});
  stage='canvas';const ctx=canvas.getContext('webgpu');if(!ctx)throw new Error('Нет контекста WebGPU');activeContext=ctx;
  const format=navigator.gpu.getPreferredCanvasFormat();ctx.configure({device,format,alphaMode:'opaque'});
  stage='pipeline';device.pushErrorScope('validation');
  const shader=device.createShaderModule({code:SHADER});
  const pipeline=await device.createRenderPipelineAsync({layout:'auto',vertex:{module:shader,entryPoint:'vs'},fragment:{module:shader,entryPoint:'fs',targets:[{format}]},primitive:{topology:'triangle-list'}});
  const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
  const e=await device.popErrorScope();if(e)throw e;
  c.webGPUStatus='готов';return {device,ctx,pipeline,sampler};
 }catch(e){c.webGPUStatus='Не удалось: '+stage+' / '+errorText(e);return null}finally{R.preparation.gpuSetupMs=round(now()-t)}
}
function draw(g){
 const {device,ctx,pipeline,sampler}=g;
 const ext=device.importExternalTexture({source:v,colorSpace:'srgb'});
 const bind=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:sampler},{binding:1,resource:ext}]});
 const encoder=device.createCommandEncoder();const pass=encoder.beginRenderPass({colorAttachments:[{view:ctx.getCurrentTexture().createView(),clearValue:{r:0,g:0,b:0,a:1},loadOp:'clear',storeOp:'store'}]});
 pass.setPipeline(pipeline);pass.setBindGroup(0,bind);pass.draw(3);pass.end();device.queue.submit([encoder.finish()]);
}
async function run(label,gpu,record=true){
 const startPrep=now();canvas.hidden=!gpu;await rewind();v.playbackRate=2;await sleep(100);
 const preparation=now()-startPrep,frames=new Set(),sub=new Set(),gaps=[],submit=[],mdPresented=[];
 let callbacks=0,last=null,first=null,firstSubmit=null,t0=now(),duration=null,waiting=0,error=null;
 const q0=v.getVideoPlaybackQuality?.(),countWait=()=>waiting++;v.addEventListener('waiting',countWait);
 if(gpu)gpu.device.pushErrorScope('validation');
 try{
 await new Promise((resolve,reject)=>{
   let done=false,id;
   const onEnded=()=>finish(),onError=()=>finish(new Error('Ошибка воспроизведения'));
   function finish(err){if(done)return;done=true;duration=now()-t0;clearTimeout(timer);if(id!=null)v.cancelVideoFrameCallback(id);v.removeEventListener('ended',onEnded);v.removeEventListener('error',onError);err?reject(err):resolve()}
   const timer=setTimeout(()=>finish(new Error('Таймаут воспроизведения')),15000);
   v.addEventListener('ended',onEnded,{once:true});v.addEventListener('error',onError,{once:true});
   function frame(at,md){if(done)return;try{
     if(hidden)throw new Error('Страница была свёрнута');
     const n=Math.round(md.mediaTime*24);if(n<0||n>96){id=v.requestVideoFrameCallback(frame);return}
     callbacks++;frames.add(n);if(last!==null)gaps.push(at-last);last=at;if(first===null)first=at-t0;mdPresented.push(md.presentedFrames);
     if(gpu){const t=now();draw(gpu);submit.push(now()-t)}
     sub.add(n);if(firstSubmit===null)firstSubmit=now()-t0;id=v.requestVideoFrameCallback(frame);
   }catch(e){finish(e)}}
   id=v.requestVideoFrameCallback(frame);t0=now();v.play().catch(finish);
 });
 }catch(e){error=e.message||errorText(e)}finally{v.pause();v.removeEventListener('waiting',countWait)}
 const q1=v.getVideoPlaybackQuality?.();let gpuDrainMs=null;
 if(gpu){const t=now();try{const e=await limit(gpu.device.popErrorScope(),4000,'Таймаут проверки GPU');if(e){R.gpuErrors.push('Validation: '+errorText(e));error=error||'Ошибка проверки WebGPU'}await limit(gpu.device.queue.onSubmittedWorkDone(),4000,'Таймаут GPU после прогона');gpuDrainMs=round(now()-t)}catch(e){error=error||e.message||errorText(e)}}
 const info={label,rate:2,expected:97,callbacks,uniqueVideoFrames:frames.size,uniqueSubmitted:sub.size,frameIds:[...sub],durationMs:round(duration),preparationMs:round(preparation),firstCallbackMs:round(first),firstSubmitMs:round(firstSubmit),callbackGapsMs:stats(gaps),cpuSubmissionMs:stats(submit),gpuDrainMs,dropped:q0&&q1?q1.droppedVideoFrames-q0.droppedVideoFrames:null,videoTotal:q0&&q1?q1.totalVideoFrames-q0.totalVideoFrames:null,waitingEvents:waiting,error};
 if(record){R.tests.push(info);const tr=$('rows').insertRow();for(const x of [label,sub.size+'/97',round(duration/1000)+' с',(info.callbackGapsMs.p95??'—')+' / '+(info.callbackGapsMs.max??'—')+' мс'])tr.insertCell().textContent=x}
 return info;
}
function exportReport(){$('report').value=JSON.stringify(R,null,2);$('copy').disabled=false}
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('report').value);status('Отчёт скопирован. Вставьте JSON в чат.')}catch(e){$('report').focus();$('report').select();status('Отчёт выделен. Скопируйте его.')}};
$('start').onclick=async()=>{
 if(busy)return;busy=true;hidden=false;$('start').disabled=true;$('copy').disabled=true;$('rows').replaceChildren();$('report').value='';
 R={version:'1.0',source:{width:1920,height:1080,frames:97,fps:24,codec:'avc1.640032'},capabilities:{secureContext:isSecureContext,webGPUAPI:!!navigator.gpu,videoFrameCallback:typeof v.requestVideoFrameCallback==='function',adapter:false,device:false},network:{},preparation:{},tests:[],gpuErrors:[],errors:[]};
 try{
  if(!R.capabilities.videoFrameCallback)throw new Error('Нет requestVideoFrameCallback');
  status('Загрузка исходника…');await source();
  status('Прогрев видео…');const warm=await run('Прогрев',null,false);R.preparation.warmupDurationMs=warm.durationMs;if(warm.error)throw new Error(warm.error);
  status('Исходное видео, 2×…');await run('Видео 1080p · 2×',null);
  status('Проверка WebGPU…');const gpu=await setupGPU();
  if(gpu){status('WebGPU, 2×…');await run('Видео → WebGPU 1080p · 2×',gpu)}
  else R.errors.push(R.capabilities.webGPUStatus);
 }catch(e){R.errors.push(e.message||errorText(e))}
 finally{v.pause();if(activeDevice){activeDevice.destroy();activeDevice=null}if(activeContext){activeContext.unconfigure();activeContext=null}if(objectURL){v.removeAttribute('src');v.load();URL.revokeObjectURL(objectURL);objectURL=null}busy=false;exportReport();$('start').disabled=false;status(R.errors.length||R.gpuErrors.length||R.tests.some(t=>t.error)?'Завершено с ограничениями. Скопируйте JSON.':'Готово. Скопируйте JSON и пришлите в чат.')}
};
