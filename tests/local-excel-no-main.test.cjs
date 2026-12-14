// Local Excel should never depend on MAIN heartbeat or daily code entry.
// The existing, previously paired iiko session stays in localStorage.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const bridge=fs.readFileSync('production-bridge.js','utf8');
const tabs=fs.readFileSync('production-tabs.js','utf8');
const shared=html.slice(html.indexOf('id="currentWorkbookCard"'),html.indexOf('class="production-tabs"'));
assert.match(shared,/id="currentWorkbookFile"/,'One common upload input');
assert.match(shared,/id="currentWorkbookOpen"/,'Other devices can reopen the shared plan');
assert.ok(html.indexOf('id="currentWorkbookCard"')<html.indexOf('id="productionPanelCooking"'),'Shared plan appears above both document tabs');
assert.match(html,/<div class="card" id="manualMorningPlan" hidden>/,'Legacy morning uploader is not visible');
assert.match(html,/<input id="prodfile"[^>]*hidden>/,'Legacy separate transfer input is not visible');
assert.match(html,/<details id="planBridgeOptional" hidden/);
assert.match(html,/<details id="transferMainOptional" hidden/);
assert.match(html,/id="morningManualBrowseBtn"/);
assert.match(html,/id="planBridgeOptional"/);
assert.doesNotMatch(tabs,/void productionMainConnectionStatus\(\)/,
 'Opening the transfer tab must not run MAIN network diagnostics');
const eventHandlers={};
const nodes=new Map();
const node=id=>{
 if(!nodes.has(id))nodes.set(id,{
  textContent:'',value:'',type:'password',hidden:false,disabled:false,
  style:{},dataset:{},classList:{toggle(){}},setAttribute(){},addEventListener(){}
 });
 return nodes.get(id);
};
const saved=new Map([
 ['pomogator_guest_device_id','11111111-1111-4111-8111-111111111111'],
 ['pomogator_guest_browser_token','a'.repeat(32)]
]);
const localStorage={
 getItem:k=>saved.get(k)||null,
 setItem:(k,v)=>saved.set(k,String(v)),
 removeItem:k=>saved.delete(k)
};
let networkCalls=0;
const document={
 addEventListener:(name,cb)=>{(eventHandlers[name]||=[]).push(cb)},
 getElementById:node,
 querySelector:()=>null
};
const ctx=vm.createContext({
 document,localStorage,console,Date,Intl,Map,Set,
 URL,URLSearchParams,location:{search:''},AbortController,setTimeout,clearTimeout,
 SUPABASE_URL:'https://demo.supabase.co',SUPABASE_KEY:'public-fixture',
 window:{confirm:()=>false},
 fetch(){networkCalls++;throw Error('MAIN should not be contacted')}
});
vm.runInContext(bridge+'\n'+tabs,ctx,{filename:'local-file-workflow.js'});
for(const callback of eventHandlers.DOMContentLoaded||[])callback();
assert.equal(networkCalls,0,'Startup must not probe MAIN');
assert.equal(node('planBridgeCodeInput').value,'a'.repeat(32),
 'Saved pairing may be reused without entering a code');
assert.match(node('planBridgeSavedCode').textContent,/сохранено/);
ctx.productionSwitchTab('transfers');
assert.equal(networkCalls,0,'Switching to transfers must not probe MAIN');
assert.equal(node('productionPanelCooking').hidden,true);
assert.equal(node('productionPanelTransfers').hidden,false);
assert.ok(saved.has('pomogator_guest_browser_token'),
 'Local workflow must not reset previously paired iiko authorization');
console.log('Local Excel workflow: no MAIN request, no code prompt, saved iiko pairing retained');


// The legacy reload button and hidden inputs must never bypass the shared
// server upload. Exercise the actual functions in an isolated VM.
const currentSrc=fs.readFileSync('production-current-workbook.js','utf8');
const transferSrc=fs.readFileSync('production-iiko.js','utf8');
const morningSrc=fs.readFileSync('production-morning.js','utf8');
const draftSrc=fs.readFileSync('production-iiko-export.js','utf8');
const extractFunction=(src,start,next)=>src.slice(src.indexOf(start),src.indexOf(next,src.indexOf(start)+start.length));
const commonNodes=new Map();
const commonNode=id=>{
 if(!commonNodes.has(id))commonNodes.set(id,{textContent:'',disabled:false,hidden:false,value:'',click(){this.clicked=true},scrollIntoView(){},replaceChildren(){}});
 return commonNodes.get(id);
};
const bytes=new Uint8Array([80,75,3,4,0,1]).buffer;
let remote=null,version=0,saveCalls=0,downloadCalls=0,rejectSave=false;
const applied=[];
const file=name=>({name,size:bytes.byteLength,arrayBuffer:async()=>bytes});
const common=vm.createContext({
 document:{getElementById:commonNode},console,Date,Intl,URL,AbortController,setTimeout,clearTimeout,
 SUPABASE_URL:'https://demo.supabase.co',SUPABASE_KEY:'mock',
 planGuestStored:()=>({deviceId:'11111111-1111-4111-8111-111111111111',token:'a'.repeat(32)}),
 XLSX:{read:()=>({SheetNames:['14.12Пн']})},morningParseSheetDate:()=>true,
 morningPrepareFromBytes:(b,n)=>applied.push(['cooking',b,n]),
 morningSetSource:()=>{},productionClearSource:()=>{},productionLoadIndependentBook:(b,n)=>applied.push(['transfers',b,n]),
 iikoLiveEnsureCatalog:()=>{},
 fetch:async(url,request)=>{
  const u=new URL(url),action=u.searchParams.get('action');
  if(action==='save'){
   saveCalls++;
   if(rejectSave)return {ok:false,status:500,json:async()=>({ok:false,error:'Тестовая ошибка хранилища'})};
   assert.equal(request.body,bytes);
   remote={ok:true,available:true,file_name:u.searchParams.get('name'),version:String(++version),size_bytes:bytes.byteLength,saved_at:'2026-12-14T05:30:00Z',download_url:'https://demo.supabase.co/storage/v1/object/sign/plan-bridge/test'};
   return {ok:true,json:async()=>remote};
  }
  if(action==='latest')return {ok:true,json:async()=>remote};
  downloadCalls++;return {ok:true,arrayBuffer:async()=>bytes};
 }
});
vm.runInContext(currentSrc+'\n'+
 extractFunction(transferSrc,'async function productionOpen(){','async function productionMainDownload(')+'\n'+
 extractFunction(morningSrc,'async function morningLoadManualBlob(file){','async function morningLoadManualFile(')+'\n'+
 extractFunction(draftSrc,'function iikoDraftReloadPlan(){','function iikoDraftXml('),common);
(async()=>{
 common.iikoDraftReloadPlan();
 assert.equal(commonNode('currentWorkbookFile').clicked,true,'Legacy reload button opens the common file chooser');
 assert.notEqual(commonNode('prodfile').clicked,true);
 const input=commonNode('prodfile');input.files=[file('plan.xlsx')];input.value='old';
 assert.equal(await common.productionOpen(),true,'Legacy transfer upload saves on server');
 assert.equal(input.value,'');
 assert.equal(saveCalls,1);
 assert.equal(applied.length,2,'Same bytes applied to both workflows');
 assert.equal(applied[0][1],applied[1][1]);
 assert.equal(await common.morningLoadManualBlob(file('updated.xlsx')),true,'Legacy morning upload also saves on server');
 assert.equal(saveCalls,2);
 assert.equal(remote.file_name,'updated.xlsx');
 await common.currentWorkbookOpen();
 assert.equal(downloadCalls,0,'Opening the same confirmed version does not download again');
 vm.runInContext("currentWorkbookState.bytes=null;currentWorkbookState.version=''",common);
 await common.currentWorkbookOpen();
 assert.equal(downloadCalls,1,'New device can download and apply confirmed plan');
 assert.match(commonNode('currentWorkbookStatus').textContent,/updated\.xlsx.*сохранён/);
 rejectSave=true;
 assert.equal(await common.morningLoadManualBlob(file('failed.xlsx')),false);
 assert.equal(remote.file_name,'updated.xlsx','A failed save preserves prior server version');
 assert.match(commonNode('currentWorkbookStatus').textContent,/Не удалось подтвердить загрузку/);
 assert.equal(vm.runInContext('currentWorkbookState.name',common),'updated.xlsx');
 console.log('Shared workbook: legacy upload paths, server acknowledgement, replacement, remote restore, failed save preservation passed');
})().catch(err=>{console.error(err);process.exitCode=1});
