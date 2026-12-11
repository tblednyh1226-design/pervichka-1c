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
