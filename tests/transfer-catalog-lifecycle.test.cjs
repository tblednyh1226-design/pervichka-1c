// Integration regression for the real JS path used by "Перемещения":
// common iiko catalogue + saved mappings -> final re-render -> five sendable buttons.
// Only mocks read endpoints; no real iiko document POST occurs.
const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const script=['production-iiko-export.js','production-iiko-live.js','production-transfers-live.js']
 .map(p=>fs.readFileSync(p,'utf8')).join('\n');
const uuid=n=>String(n).padStart(8,'0')+'-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MAIN=uuid(1);
const names=['Котлета куриная','Блинчик с творогом','Борщ','Булочка для бургера','Салат овощной'];
const places=['Правда кухня','Бухара кухня','Бухара раздача','ЭТМ','Модуль','Редмонд'];
const catalog=names.map((name,i)=>({name,id:uuid(20+i),article:'SKU'+i,type:'DISH'}));
const stores=places.map((name,i)=>({name,id:uuid(50+i)}));
const mapping=names.map((name,i)=>({
 source_key:name.toLowerCase(),target_name:name,target_id:uuid(20+i),target_article:'SKU'+i
}));
const docs=[
 {source:'Правда кухня',target:'Бухара кухня',items:[{name:names[0],quantity:7,weight:'100гр'}]},
 {source:'Бухара кухня',target:'Бухара раздача',items:[{name:names[1],quantity:8,weight:'120гр'}]},
 {source:'Бухара кухня',target:'ЭТМ',items:[{name:names[2],quantity:9,weight:'300гр'}]},
 {source:'Бухара кухня',target:'Модуль',items:[{name:names[3],quantity:10,weight:'100гр'}]},
 {source:'Бухара кухня',target:'Рэдмонд',items:[{name:names[4],quantity:11,weight:'180гр'}]}
].map(x=>({...x,date:'12.12Сб'}));
let renders=0;
const nodes=new Map();
const mk=()=>({value:'',textContent:'',disabled:false,style:{},hidden:false,innerHTML:''});
for(const id of ['prodDocDate','prodLiveStatus','prodConnectIikoBtn','iikoLiveStatus',
 'iikoLiveConnectBtn','iikoDraftSavedMappings','iikoDraftStatus','iikoDraftResult',
 'iikoDraftDownload','iikoDraftDownloadBK','iikoDraftDownloadPK',
 'iikoDraftMismatchDownload','iikoLiveSendBK','iikoLiveSendPK',
 'iikoLiveReadyBK','iikoLiveReadyPK',
 'iikoDraftBKFrom','iikoDraftBKTo','iikoDraftPKFrom','iikoDraftPKTo'])nodes.set(id,mk());
nodes.get('prodDocDate').value='2026-12-12';
const root=mk();
Object.defineProperty(root,'innerHTML',{
 get(){return this._html||''},
 set(value){
  this._html=String(value);renders++;
  for(const key of [...nodes.keys()])if(/^transfer(?:Send|Blocker)-\d+$/.test(key)||key==='transferReadinessSummary')nodes.delete(key);
  for(const m of this._html.matchAll(/id="(transfer(?:Send|Blocker)-\d+|transferReadinessSummary)"/g)){
   const node=mk();if(m[1].startsWith('transferSend'))node.disabled=true;
   nodes.set(m[1],node);
  }
 }
});
nodes.set('prodresult',root);
const doc={getElementById:id=>nodes.get(id)||null,addEventListener(){},querySelectorAll(){return []}};
const store=new Map;
const localStorage={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
let network={catalog:0,mappings:0,writes:0};
const fetch=async (_url,options)=>{
 const body=JSON.parse(options.body);
 if(body.action!=='catalog_page'){network.writes++;throw Error('Document POST not permitted by this test')}
 network.catalog++;
 return {ok:true,status:200,headers:{get:()=> 'application/json'},
  text:async()=>JSON.stringify({ok:true,catalog,stores,offset:body.offset||0,total:catalog.length})};
};
const planGuestFetch=async (action,payload)=>{
 if(action==='iiko_map_list'){network.mappings++;return {mappings:mapping}}
 if(action==='iiko_map_save'){
  if(!payload?.source_key||!payload?.target_id)throw Error('Invalid mapping save');
  mapping.push(payload);
  network.mappingSaves=(network.mappingSaves||0)+1;
  return {ok:true};
 }
 throw Error('Unexpected action '+action);
};
const ctx=vm.createContext({
 document:doc,console,Date,Intl,setTimeout,clearTimeout,AbortController,
 localStorage,fetch,planGuestFetch,
 planGuestStored:()=>({deviceId:MAIN,token:'a'.repeat(32)}),
 morningState:{result:null},productionDocuments:docs,productionSheetName:'12.12Сб',
 productionFileName:'ПЛАН.xlsx',productionSheetISO:()=> '2026-12-12',
 window:{confirm:()=>false}
});
vm.runInContext(script,ctx,{filename:'pomogator scripts'});
const live=vm.runInContext('transferLive',ctx);
const ready=()=>docs.map((d,i)=>!ctx.transferDisabledReason(d,i,ctx.transferLockKey(d,i)));
(async()=>{
 await ctx.transferConnect(false);
 assert.equal(live.busy,false,'Busy must end before final repaint');
 assert.equal(live.connected,true);
 assert.deepEqual(ready(),[true,true,true,true,true]);
 for(let i=0;i<5;i++){
  assert.equal(nodes.get('transferSend-'+i).disabled,false,'Button '+i+' active after connect');
  assert.match(nodes.get('transferBlocker-'+i).textContent,/Готово к отправке/);
 }
 assert.match(nodes.get('transferReadinessSummary').textContent,/Готово к отправке: 5 из 5/);
 assert.equal(network.catalog,1);
 assert.ok(network.mappings>=1);
 assert.equal(network.writes,0);

 // New unmapped item must block only the affected document, never all five.
 docs[3].items[0].name='Новое неизвестное блюдо';
 ctx.transferRender();
 assert.deepEqual(ready(),[true,true,true,false,true]);
 assert.match(nodes.get('transferBlocker-3').textContent,/Не готовы позиции/);
 assert.equal(nodes.get('transferSend-3').disabled,true);
 assert.equal(nodes.get('transferSend-0').disabled,false);
 // Recreate the UI operation "Подтвердить и запомнить": the confirmed
 // mapping must activate ONLY the affected document, without reconnecting.
 await ctx.iikoDraftSaveMapping('Новое неизвестное блюдо',catalog[3]);
 ctx.transferRender();
 assert.deepEqual(ready(),[true,true,true,true,true]);
 assert.equal(nodes.get('transferSend-3').disabled,false);
 assert.equal(network.mappingSaves,1);
 docs[3].items[0].name=names[3];
 ctx.transferRender();

 // Two flavours mapped to one SKU are summed, preserving quantity.
 const originalItems=docs[0].items;
 docs[0].items=[
  {name:names[0]+' (соус А)',quantity:3,weight:'100гр'},
  {name:names[0]+' (соус Б)',quantity:4,weight:'100гр'}
 ];
 const combined=ctx.transferUploadLines(docs[0],0);
 assert.equal(combined.errors.length,0);
 assert.equal(combined.items.length,1);
 assert.equal(combined.items[0].amount,7);
 assert.equal(combined.merged,1);
 docs[0].items[1].weight='300гр';
 const invalid=ctx.transferUploadLines(docs[0],0);
 assert.match(invalid.errors.join('; '),/Разный вес/);
 assert.equal(nodes.get('transferSend-3').disabled,false);
 docs[0].items=originalItems;
 ctx.transferRender();

 // If the final full mapped render raises an error, never leave busy=true.
 const originalRender=ctx.transferRender;
 ctx.transferRender=()=>{throw Error('Synthetic final repaint failure')};
 await ctx.transferConnect(false);
 assert.equal(live.busy,false);
 assert.equal(live.connected,true);
 assert.match(nodes.get('prodLiveStatus').textContent,/Ошибка обновления документов/);
 ctx.transferRender=originalRender;
 ctx.transferRender();
 assert.deepEqual(ready(),[true,true,true,true,true]);
 assert.equal(network.writes,0);
 console.log('Transfer complete life cycle: five buttons enabled, partial matching, repaint recovery; zero writes');
})().catch(err=>{console.error(err);process.exitCode=1});
