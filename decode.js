'use strict';
importScripts('maps.js');
// Keep entropy decoding and its scratch space away from animation callbacks.
const cells=new Uint8Array(AREA/16), pool=[];
let table;
self.onmessage=({data:{model,recycle,id,n,packed}})=>{
  if(model){table=decodeTable(model);return;}
  if(recycle){if(pool.length<2)pool.push(recycle);return;}
  try{
    const out=unpackMap(packed,table,n%48===0,pool.pop()||new Uint8Array(STRIDE),cells);
    self.postMessage({id,n,out},[out.buffer]);
  }catch(error){self.postMessage({id,n,error:String(error)});}
};
