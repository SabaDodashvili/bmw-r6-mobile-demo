'use strict';
// Lazy worker-only fallback for platforms without accessible 8-bit AVC planes.
// @enaium/openh264-kmp 1.0.2-fixed.2.7.0, BSD-2-Clause, see openh264-LICENSE.txt.
function openDecoder(binary,headers,compact=false){
  let w;
  const view=()=>new DataView(w.memory.buffer);
  const wasi={
    fd_close:()=>0,fd_seek:()=>0,
    fd_write(fd,list,count,written){
      const d=view();let size=0;
      for(let i=0;i<count;i++)size+=d.getUint32(list+i*8+4,true);
      d.setUint32(written,size,true);return 0;
    },
    clock_time_get(id,precision,p){
      view().setBigUint64(p,BigInt(Math.floor(performance.now()*1e6)),true);return 0;
    }
  };
  w=new WebAssembly.Instance(binary instanceof WebAssembly.Module?binary:new WebAssembly.Module(binary),{
    wasi_snapshot_preview1:wasi,env:{emscripten_notify_memory_growth(){}}
  }).exports;
  w._initialize();
  let handle=w.ok_decoder_create(),started=false;
  const capacity=compact?480000:3300000;
  const input=w.ok_alloc(capacity),stride=w.ok_alloc(4);
  if(!handle||!input||!stride)throw Error('AVC allocation failed');
  const decode=(n,key,sample,out,restore=false)=>{
    // A return to the original IDR starts a fresh sequence after the local PCM blocks.
    if(n===0 && started && !restore){
      w.ok_decoder_destroy(handle);
      handle=w.ok_decoder_create();
    }
    started=true;
    let mem=new Uint8Array(w.memory.buffer);
    let dst=input;
    if(key){mem.set(headers,dst);dst+=headers.length;}
    const lens=new DataView(sample.buffer,sample.byteOffset,sample.byteLength);
    for(let j=0;j<sample.length;){
      const len=lens.getUint32(j);j+=4;
      if(!len || j+len>sample.length || dst+4+len>input+capacity)throw Error('Bad AVC sample');
      mem.set([0,0,0,1],dst);dst+=4;
      mem.set(sample.subarray(j,j+len),dst);dst+=len;j+=len;
    }
    let code=w.ok_decoder_decode(handle,input,dst-input,BigInt(n));
    if(!code)code=w.ok_decoder_flush(handle);
    if(code!==1||!w.ok_decoder_frame_ready(handle)||w.ok_decoder_frame_width(handle)!==1920||
       w.ok_decoder_frame_height(handle)!==1088)throw Error('AVC frame '+n+' ('+code+')');
    if(!out)return;
    if(mem.buffer!==w.memory.buffer)mem=new Uint8Array(w.memory.buffer);
    let pos=0;
    for(let i=0;i<3;i++){
      const plane=w.ok_decoder_frame_plane(handle,i,stride);
      const width=i?960:1920,height=i?544:1088,pitch=view().getUint32(stride,true);
      // The pinned decoder exposes the reference planes with replicated borders.
      // Restore those borders too, for motion vectors crossing the picture edge.
      const pad=width/60;
      if(restore && (pitch!==width+2*pad || plane<pad*(pitch+1) ||
         plane+(height+pad)*pitch-pad>mem.length))throw Error('Unexpected reference layout');
      for(let j=0,src=plane;j<height;j++,src+=pitch){
        if(restore){
          mem.set(out.subarray(pos,pos+width),src);
          mem.fill(out[pos],src-pad,src);
          mem.fill(out[pos+width-1],src+width,src+width+pad);
          if(j===0||j===height-1)for(let r=1;r<=pad;r++)
            mem.copyWithin(src-pad+(j?r:-r)*pitch,src-pad,src-pad+pitch);
        }else out.set(mem.subarray(src,src+width),pos);
        pos+=width;
      }
    }
    return out;
  };
  decode.memoryBytes=()=>w.memory.buffer.byteLength;
  return decode;
}
if(typeof module!=='undefined')module.exports=openDecoder;
