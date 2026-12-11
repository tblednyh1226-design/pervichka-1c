// Read-only transport regression: the customer browser spent 20-25 seconds
// between paged fetch Response.text() reads despite 1-2 second server replies.
// Prefer a single XMLHttpRequest and use small XHR pages only on failure.
// Document upload must NEVER use a fallback or automatically repeat.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('production-iiko-live.js','utf8');
const uuid=i=>String(i).padStart(8,'0')+'-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const catalog=Array.from({length:137},(_,i)=>({id:uuid(100+i),name:'Блюдо '+i,type:'DISH',article:String(i)}));
const stores=[{id:uuid(50),name:'Бухара кухня'},{id:uuid(51),name:'Правда кухня'}];
let reads=0,altReads=0,writes=0,uploadXHR=0,mode='full';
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
  text:async()=>{throw Error('fetch Response.text() failed')}
 };
};
class FakeXHR{
 constructor(){this.responseText='';this.status=0;this.timeout=0}
 open(method,url){assert.equal(method,'POST')}
 setRequestHeader(k,v){}
 send(raw){
   const body=JSON.parse(raw);
   if(body.action==='upload'){uploadXHR++;throw Error('Upload fallback prohibited')}
   altReads++;
   if(body.action==='catalog_compact'){
     if(mode==='full'){
       this.status=200;
       this.responseText=JSON.stringify({ok:true,format:'rows-v1',count:catalog.length,
         catalog:catalog.map(p=>[p.id,p.name,p.article,p.type]),
         stores:stores.map(p=>[p.id,p.name,''])});
       queueMicrotask(()=>this.onload());
     }else{
       queueMicrotask(()=>this.onerror());
     }
     return;
   }
   if(body.action==='catalog'){
     if(mode==='full'){
       this.status=200;
       this.responseText=JSON.stringify({ok:true,catalog,stores,count:catalog.length});
       queueMicrotask(()=>this.onload());
     }else{
       queueMicrotask(()=>this.onerror());
     }
     return;
   }
   assert.equal(body.action,'catalog_page');
   if(mode==='broken'){queueMicrotask(()=>this.onerror());return;}
   this.status=200;
   this.responseText=JSON.stringify({...reply(body),
     catalog:mode==='incomplete'&&body.offset>0?[]:reply(body).catalog});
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
 const full=await ctx.iikoLiveGetCatalog();
 assert.equal(full.catalog.length,137);
 assert.equal(full.stores.length,2);
 assert.equal(altReads,1,'All catalogue rows should require one compact XHR');
 assert.equal(reads,0,'No slow fetch body reads for successful full XHR');
 assert.equal(writes,0,'Catalogue must not write iiko documents');
 mode='paged';
 const paged=await ctx.iikoLiveGetCatalog();
 assert.equal(paged.catalog.length,137);
 assert.equal(altReads,5,'Compact + full fallback + two pages after one initial success');
 assert.equal(reads,0,'Paged fallback should still use XHR first');
 // A document POST with unreadable body must never fall back to another POST.
 await assert.rejects(()=>ctx.iikoLiveCall('upload',{document:{status:'NEW'}}),
  /Результат отправки в iiko не подтверждён/);
 assert.equal(writes,1,'Document upload triggered exactly once in mock');
 assert.equal(uploadXHR,0,'No XHR write fallback allowed');
 mode='incomplete';
 await assert.rejects(()=>ctx.iikoLiveGetCatalog(),/пустую часть справочника/);
 assert.equal(uploadXHR,0);
 // When the full XHR and page XHR both fail, the fetch backup gets ONE
 // short attempt, not multiple 90-second retries.
 mode='broken';
 const before=reads;
 await assert.rejects(()=>ctx.iikoLiveGetCatalog(),/Не удалось получить часть 1/);
 assert.equal(reads-before,1,'Failed fallback must not duplicate slow fetch');
 assert.equal(uploadXHR,0);
 console.log('iiko catalogue transport: one compact XHR, legacy fallback, completeness and no upload retry passed');
})().catch(err=>{console.error(err);process.exitCode=1});
