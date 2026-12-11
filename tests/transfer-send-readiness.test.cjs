// Read-only tests: diagnose exactly why transfer sends are blocked.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const exportCode=fs.readFileSync('production-iiko-export.js','utf8');
const transferCode=fs.readFileSync('production-transfers-live.js','utf8');
const id1='11111111-1111-4111-8111-111111111111',
      id2='22222222-2222-4222-8222-222222222222',
      productId='33333333-3333-4333-8333-333333333333',
      mainId='44444444-4444-4444-8444-444444444444';
const db=new Map();
const localStorage={
  getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v),removeItem:k=>db.delete(k)
};
const nodes=new Map();
for(const id of ['prodDocDate','prodLiveStatus','transferSend-0','transferBlocker-0','transferReadinessSummary']){
 nodes.set(id,{value:'',textContent:'',disabled:true,style:{}});
}
nodes.get('prodDocDate').value='2026-12-12';
const document={getElementById:id=>nodes.get(id)||null,querySelectorAll:()=>[],addEventListener(){}};
const docs=[{source:'Бухара кухня',target:'ЭТМ',date:'12.12Сб',items:[
 {name:'Биточек Особый (с соусом)',quantity:4,weight:'150гр'}
]}];
let confirmations=0,uploadCalls=0;
const ctx=vm.createContext({
 document,localStorage,console,Date,Intl,setTimeout,clearTimeout,
 window:{confirm(){confirmations++;return false}},
 planGuestStored:()=>({deviceId:mainId,token:'a'.repeat(32)}),
 productionDocuments:docs,productionFileName:'plan.xlsx',productionSheetName:'12.12Сб',
 productionSheetISO:(name,ref)=>name==='12.12Сб'?'2026-12-12':'',
 planGuestFetch:()=>{throw Error('Network calls forbidden in read-only tests')},
 fetch:()=>{uploadCalls++;throw Error('Unexpected iiko upload')}
});
vm.runInContext(exportCode,ctx,{filename:'production-iiko-export.js'});
vm.runInContext(transferCode,ctx,{filename:'production-transfers-live.js'});
const state=vm.runInContext('iikoDraftState',ctx);
const live=vm.runInContext('transferLive',ctx);
const key=ctx.transferLockKey(docs[0],0);
const blocker=()=>ctx.transferDisabledReason(docs[0],0,key);
assert.match(blocker(),/Нет подключения к iiko/);
live.busy=true;
assert.match(blocker(),/Загружаются справочник/);
live.busy=false;
live.connected=true;
assert.match(blocker(),/Сохранённые соответствия ещё не проверены/);
const product={name:'Биточек Особый',id:productId,article:'B001',type:'DISH'};
state.catalogList=[product];
state.catalogCount=1;
state.mappingDevice=mainId;
state.mappingLoaded=true;
state.mappings=new Map([['биточек особый',
 {source_key:'биточек особый',target_id:productId,target_name:'Биточек Особый',target_article:'B001'}]]);
live.catalog=[product];
live.catalogById=new Map([[productId,product]]);
live.stores=[{id:id1,name:'Бухара кухня'},{id:id2,name:'ЭТМ'}];
assert.equal(blocker(),'','When everything is ready, the document must be sendable');
ctx.transferRefreshSendButtons();
assert.equal(nodes.get('transferSend-0').disabled,false);
assert.match(nodes.get('transferReadinessSummary').textContent,/Готово к отправке: 1 из 1/);
nodes.get('prodDocDate').value='2026-12-11';
assert.match(blocker(),/Проверьте дату документа/,'Date mismatch must be visible before send');
ctx.transferRefreshSendButtons();
assert.equal(nodes.get('transferSend-0').disabled,true);
assert.match(nodes.get('transferBlocker-0').textContent,/дату документа/);
(async()=>{
 await ctx.transferSend(0);
 assert.equal(confirmations,0,'Invalid document must not show confirmation');
 assert.equal(uploadCalls,0,'Invalid document must not contact iiko');
 nodes.get('prodDocDate').value='2026-12-12';
 db.set(key,'unknown');
 assert.match(blocker(),/Результат предыдущей отправки неизвестен/);
 assert.equal(nodes.get('transferSend-0').textContent==='Отправлено',false);
 db.set(key,'confirmed:'+productId);
 assert.match(blocker(),/уже отправлено/);
 ctx.transferRefreshSendButtons();
 assert.equal(nodes.get('transferSend-0').disabled,true,'Never resubmit confirmed transfer');
 assert.equal(uploadCalls,0);
 // A failed catalogue fetch must NOT re-run on every table refresh, otherwise
 // all controls remain in the "loading" state and the page loops indefinitely.
 live.connected=false;
 live.busy=false;
 live.lastConnectionError='Сервер временно недоступен';
 live.autoConnectKey='';
 let connectAttempts=0;
 ctx.transferConnect=(automatic)=>{connectAttempts++;assert.equal(automatic,true)};
 ctx.transferEnsureCatalog();
 ctx.transferEnsureCatalog();
 ctx.transferEnsureCatalog();
 assert.equal(connectAttempts,1,'One automatic attempt per loaded file, not one per render');
 assert.match(ctx.transferDisabledReason(docs[0],0,key),/уже отправлено/);
 db.delete(key);
 assert.match(ctx.transferDisabledReason(docs[0],0,key),/Сервер временно недоступен/);
 assert.equal(uploadCalls,0);
 console.log('Transfer-send readiness: all tests passed; no iiko documents were sent');
})().catch(err=>{console.error(err);process.exitCode=1});
