// Regression: saved iiko correspondences must never appear lost on reload.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const exportCode=fs.readFileSync('production-iiko-export.js','utf8');
const transferCode=fs.readFileSync('production-transfers-live.js','utf8');
const mainId='2d163bac-61f8-43df-b975-cf527e41b188';
const productId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let connection={deviceId:mainId,token:'a'.repeat(32)};
const requests=[];
const nodes=new Map();
const doc={
 getElementById(id){return nodes.get(id)||null},
 querySelectorAll(){return []},
 addEventListener(){}
};
const localStorage={getItem(){return null},setItem(){},removeItem(){}};
const productionDocuments=[{source:'Бухара кухня',target:'ЭТМ',items:[{
 name:'Пирожок ягодный (начинка)',weight:'120гр',quantity:5
}]}];
const ctx=vm.createContext({
 document:doc,localStorage,console,Date,Intl,setTimeout,clearTimeout,
 planGuestStored:()=>connection,
 planGuestFetch:()=>new Promise((resolve,reject)=>requests.push({resolve,reject})),
 productionDocuments,productionFileName:'test.xlsx',productionSheetName:'11.12Пт',
 morningState:{result:null}
});
vm.runInContext(exportCode,ctx,{filename:'production-iiko-export.js'});
vm.runInContext(transferCode,ctx,{filename:'production-transfers-live.js'});
// Preview generation is not needed to test mapping recovery. It also must
// never send documents to iiko in this test.
ctx.transferRender=()=>{};
const state=vm.runInContext('iikoDraftState',ctx);
const live=vm.runInContext('transferLive',ctx);
const name='пирожок ягодный';
const saved={source_key:name,target_id:productId,target_name:'Пирожок ягодный',target_article:'P001'};
state.mappings=new Map([[name,saved]]);
state.mappingDevice=mainId;
state.mappingSnapshotDevice=mainId;
state.mappingLoaded=true;
state.catalogCount=1;
state.catalogList=[{id:productId,name:'Пирожок ягодный',article:'P001',type:'DISH'}];
live.connected=true;
live.catalog=state.catalogList;
live.catalogById=new Map([[productId,state.catalogList[0]]]);
live.stores=[{id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',name:'Бухара кухня'}];
const panel=()=>ctx.transferRenderMappingPanel();
assert.match(panel(),/Сопоставлено: 1 из 1/,'Known saved correspondence resolves');
const first=ctx.iikoDraftLoadMappings();
const second=ctx.iikoDraftLoadMappings();
assert.equal(first,second,'Parallel refresh calls must share a single request');
assert.equal(requests.length,1);
assert.equal(state.mappingLoaded,false);
assert.equal(state.mappings.size,1,'Retain old verified snapshot during reload');
assert.doesNotMatch(panel(),/Сопоставлено: 0 из/,'Never show false zero while loading');
assert.match(panel(),/Проверка соответствий ещё не завершена/);
requests[0].resolve({mappings:[saved]});
(async()=>{
 await first;
 assert.equal(state.mappingLoaded,true);
 assert.equal(state.mappings.size,1);
 assert.match(panel(),/Сопоставлено: 1 из 1/,'Restore matched status after load');
 const third=ctx.iikoDraftLoadMappings();
 assert.equal(state.mappings.size,1);
 assert.doesNotMatch(panel(),/Сопоставлено: 0 из/);
 requests[1].reject(new Error('Connection interrupted'));
 await third;
 assert.equal(state.mappingLoaded,false,'Do not enable writes on mapping load failure');
 assert.equal(state.mappings.size,1,'Network failure must not clear known matches');
 assert.match(panel(),/Записи на сервере не удалялись/);
 assert.doesNotMatch(panel(),/Требуется проверить \/ сопоставить/);
 // Another MAIN registration must not inherit the original MAIN's data.
 connection={deviceId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',token:'a'.repeat(32)};
 const fourth=ctx.iikoDraftLoadMappings();
 assert.equal(state.mappings.size,0,'Do not leak another MAIN mappings');
 requests[2].resolve({mappings:[]});
 await fourth;
 assert.equal(state.mappingLoaded,true);
 assert.equal(state.mappings.size,0);
 console.log('Correspondence reload regressions: all tests passed');
})().catch(err=>{console.error(err);process.exitCode=1});
