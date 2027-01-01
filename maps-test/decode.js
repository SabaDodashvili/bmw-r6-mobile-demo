'use strict';
importScripts('maps.js');
// Keep entropy decoding and its scratch space away from animation callbacks.
const cells=new Uint8Array(AREA/16), pool=[];
let table;
self.onmessage=({data:{model,recycle,id,n,packed}})=>{
  if(model){const t=performance.now();table=decodeTable(model);self.postMessage({id,ready:true,workerMs:performance.now()-t});return;}
  if(recycle){if(pool.length<2)pool.push(recycle);return;}
  try{
    const t=performance.now();
    const out=unpackMap(packed,table,n%48===0,pool.pop()||new Uint8Array(STRIDE),cells);
    self.postMessage({id,n,out,workerMs:performance.now()-t},[out.buffer]);
  }catch(error){self.postMessage({id,n,error:String(error)});}
};
