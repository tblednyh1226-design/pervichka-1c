// Read-only transport regression: the real customer browser reported that
// Response.text() failed AFTER the server sent HTTP 200 / ~39.8 kB JSON.
// Confirm XHR recovers small pages. Uploads must NEVER retry/fallback.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('production-iiko-live.js','utf8');
const uuid=i=>String(i).padStart(8,'0')+'-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const catalog=Array.from({length:137},(_,i)=>({id:uuid(100+i),name:'Блюдо '+i,type:'DISH',article:String(i)}));
const stores=[{id:uuid(50),name:'Бухара кухня'},{id:uuid(51),name:'Правда кухня'}];
let reads=0,altReads=0,writes=0,uploadXHR=0,mode='unreadable';
const reply=body=>({
 ok:true,stores:Number(body.offset)===0?stores:[],
 catalog:catalog.slice(Number(body.offset),Number(body.offset)+Number(body.limit)),
 offset:Number(body.offset),limit:Number(body.limit),total:catalog.length
});
const fetch=async (_url,request)=>{
 const body=JSON.parse(request.body);
 if(body.action==='upload'){writes++;return {
   status:200,ok:true,headers:{get:()=> 'application/json'},
   text:async()=>{throw Error('Network stream ended')}
 }}
 assert.equal(body.action,'catalog_page');
 reads++;
 return {status:200,ok:true,headers:{get:()=> 'application/json'},
  text:async()=>{
    if(mode==='unreadable')throw Error('Failed to fetch response body');
    if(mode==='incomplete'&&body.offset>0)
      return JSON.stringify({...reply(body),catalog:[],total:137});
    return JSON.stringify({...reply(body),ok:true})
  }
 };
};
class FakeXHR{
 constructor(){this.responseText='';this.status=0;this.timeout=0}
 open(method,url){assert.equal(method,'POST')}
 setRequestHeader(k,v){}
 send(raw){
   const body=JSON.parse(raw);
   if(body.action==='upload'){uploadXHR++;throw Error('Upload fallback prohibited')}
   assert.equal(body.action,'catalog_page');
   altReads++;
   this.status=200;
   this.responseText=JSON.stringify({...reply(body),ok:true});
   queueMicrotask(()=>this.onload());
 }
}
const ctx=vm.createContext({
 document:{addEventListener(){},getElementById(){return {textContent:'',style:{}}}},
 planGuestStored:()=>({deviceId:uuid(1),token:'f'.repeat(32)}),
 fetch,XMLHttpRequest:FakeXHR,AbortController,setTimeout,clearTimeout,console
});
vm.runInContext(source,ctx,{filename:'production-iiko-live.js'});
(async()=>{
 const result=await ctx.iikoLiveGetCatalog();
 assert.equal(result.catalog.length,137);
 assert.equal(result.stores.length,2);
 assert.equal(reads,2,'137 products require two paged reads');
 assert.equal(altReads,2,'XHR must recover HTTP 200 body-read errors');
 assert.equal(writes,0,'Catalogue must not write iiko documents');
 // A document POST with unreadable body must never fall back to another POST.
 await assert.rejects(()=>ctx.iikoLiveCall('upload',{document:{status:'NEW'}}),
  /Результат отправки в iiko не подтверждён/);
 assert.equal(writes,1,'Document upload triggered exactly once in mock');
 assert.equal(uploadXHR,0,'No XHR write fallback allowed');
 mode='incomplete';
 await assert.rejects(()=>ctx.iikoLiveGetCatalog(),/пустую часть справочника/);
 assert.equal(uploadXHR,0);
 console.log('iiko catalogue transport: paged XHR fallback, completeness check and no upload retry passed');
})().catch(err=>{console.error(err);process.exitCode=1});
