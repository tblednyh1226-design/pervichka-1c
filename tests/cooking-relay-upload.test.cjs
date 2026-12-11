// Cooking-act POST transport must use Pomogator, not the unreliable direct
// iiko browser domain. No real iiko document creation occurs in this test.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('production-iiko-live.js','utf8');
const uuid=x=>String(x).padStart(8,'0')+'-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const endpoint='https://dwdunpyzcfdwokoczenl.supabase.co/functions/v1/plan-bridge-guest';
const unique=new Set();
let posts=0,accepted=0;
class MockXHR{
 constructor(){this.responseText='';this.status=0;this.timeout=0;this.headers={}}
 open(method,url){assert.equal(method,'POST');assert.equal(url,endpoint)}
 setRequestHeader(k,v){this.headers[k.toLowerCase()]=v}
 send(raw){
   const data=JSON.parse(raw);
   assert.equal(data.action,'iiko_production_upload');
   assert.equal(data.document.type,'production');
   assert.equal(this.headers['apikey'],'publishable-mock');
   assert.equal(this.headers['x-browser-token'],'a'.repeat(32));
   posts++;
   const fingerprint=JSON.stringify(data.document);
   if(unique.has(fingerprint)){
     this.status=409;
     this.responseText=JSON.stringify({ok:false,duplicate:true,error:'Акт уже отправлялся'});
   }else{
     unique.add(fingerprint);
     accepted++;
     this.status=200;
     this.responseText=JSON.stringify({ok:true,accepted:true,status:'NEW',number:'TEST-123'});
   }
   queueMicrotask(()=>this.onload());
 }
}
const ctx=vm.createContext({
 document:{addEventListener(){},getElementById(){return {textContent:'',style:{}}}},
 planGuestApi:endpoint,SUPABASE_KEY:'publishable-mock',
 planGuestStored:()=>({deviceId:uuid(1),token:'a'.repeat(32)}),
 XMLHttpRequest:MockXHR,console,setTimeout,clearTimeout,fetch(){throw Error('Direct iiko fetch prohibited')},
 AbortController,window:{confirm(){return false}}
});
vm.runInContext(source,ctx,{filename:'production-iiko-live.js'});
const doc={type:'production',warehouseCode:'BK',status:'NEW',dateIncoming:'2026-12-13T09:00:00',
 storeFrom:uuid(2),storeTo:uuid(3),items:[{product:uuid(4),amount:2}]};
(async()=>{
 const first=await ctx.iikoLiveUploadViaRelay(doc);
 assert.equal(first.accepted,true);
 assert.equal(first.status,'NEW');
 await assert.rejects(()=>ctx.iikoLiveUploadViaRelay(doc),/Акт уже отправлялся/);
 assert.equal(posts,2,'Browser calls relay, never direct iiko');
 assert.equal(accepted,1,'Duplicate cannot create a second document in mock ledger');
 console.log('Cooking-act relay: one accepted, duplicate refused, no direct iiko browser POST');
})().catch(err=>{console.error(err);process.exitCode=1});
