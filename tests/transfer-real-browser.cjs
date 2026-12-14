/* Actual Chromium regression: run the ORIGINAL HTML and scripts. Browser network
 * is mocked for read-only catalogue/mappings. No real iiko document POST occurs.
 * Requires: npm install --no-save playwright-core
 * Start: python3 -m http.server 8765 --bind 127.0.0.1
 */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright-core');
const DEVICE='2d163bac-61f8-43df-b975-cf527e41b188';
const token='a'.repeat(32);
const uuid=n=>String(n).padStart(8,'0')+'-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const items=['Котлета куриная','Блинчик с творогом','Борщ','Булочка для бургера','Салат овощной'];
const sources=['Правда кухня','Бухара кухня','Бухара кухня','Бухара кухня','Бухара кухня'];
const targets=['Бухара кухня','Бухара раздача','ЭТМ','Модуль','Рэдмонд'];
const extraItems=Array.from({length:51},(_,i)=>'Дополнительное блюдо '+(i+1));
const allItems=[...items,...extraItems];
const catalog=[...allItems,...Array.from({length:120},(_,i)=>'Товар iiko '+(i+1))]
  .map((name,i)=>({name,id:uuid(20+i),article:'SKU'+i,type:'DISH'}));
const names=['Правда кухня','Бухара кухня','Бухара раздача','ЭТМ','Модуль','Редмонд'];
const stores=names.map((name,i)=>({name,id:uuid(50+i)}));
const mapping=allItems.map((name,i)=>({
 source_key:name.toLowerCase(),target_name:name,target_id:uuid(20+i),target_article:'SKU'+i
}));
const docs=items.map((name,i)=>({date:'12.12Сб',source:sources[i],target:targets[i],
 items:[{name,quantity:i+5,weight:'100гр'}]}));
// Five actual transfer documents can contain 39 items with 56 saved
// correspondences; the earlier five-item smoke test missed this scale.
for(let i=0;i<34;i++)docs[i%5].items.push({name:extraItems[i],quantity:1,weight:'100гр'});
const errs=[],calls=[];
let rejectFullCatalog=false, rejectAllCatalog=false, rejectRelayCatalog=false, rejectRelayFullOnly=false, rejectFullMappings=true, failOneRelayPage=false;
(async()=>{
const browser=await chromium.launch({
 executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',
 args:['--no-sandbox','--disable-dev-shm-usage'],headless:true
});
try{
 const page=await browser.newPage({viewport:{width:1366,height:900}});
 page.on('pageerror',e=>errs.push(String(e.message)));
 page.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 await page.addInitScript(([device,secret])=>{
   localStorage.setItem('pomogator_guest_device_id',device);
   localStorage.setItem('pomogator_guest_browser_token',secret);
 },[DEVICE,token]);
 await page.route(/\/functions\/v1\//, async route=>{
   const request=route.request(),url=request.url();
   let data={};try{data=JSON.parse(request.postData()||'{}')}catch{}
   calls.push({path:new URL(url).pathname,action:data.action||'',method:request.method(),offset:data.offset,limit:data.limit,page:data.page});
   let output;
   if(/\/plan-bridge-guest$|\/stolovaya-main-plan-relay$/.test(url)){
     if(data.action==='device_status')output={ok:true,device:{id:DEVICE,last_seen_at:'2026-11-11T19:29:06.721Z'}};
     else if(data.action==='iiko_map_list')
       output=rejectFullMappings?{ok:true,mappings:'CORRUPTED'}:{ok:true,mappings:mapping};
     else if(data.action==='iiko_map_list_page'){
       const offset=Number(data.offset||0),limit=Number(data.limit||12);
       output={ok:true,offset,total:mapping.length,
         mappings:mapping.slice(offset,offset+limit)};
     }
     else if(data.action==='iiko_catalog_bridge'){
       if(failOneRelayPage&&data.page&&data.offset===6){failOneRelayPage=false;await route.abort('failed');return;}
       output=(rejectRelayCatalog||rejectAllCatalog||
         (rejectRelayFullOnly&&!data.page))?
         {ok:false,error:'Full relay deliberately unavailable'}:
         (()=>{const requested=new Set(data.source_keys||[]);
           const chosen=catalog.filter((p,i)=>i<56||requested.has(p.name.toLowerCase()));
           const offset=data.page?Number(data.offset||0):0;
           const limit=data.page?Number(data.limit||12):chosen.length;
           return {ok:true,format:'rows-v1',count:chosen.length,
             offset,total:chosen.length,limit,source:'iikoServer/pomogator-bridge',
             catalog:chosen.slice(offset,offset+limit).map(p=>[p.id,p.name,p.article,p.type]),
             stores:offset===0?stores.map(p=>[p.id,p.name,'']):[]};
         })();
     }else output={ok:false,error:'Non-read action prohibited'};
   }else if(/\/stolovaya-iiko-pomogator-drafts$/.test(url)&&data.action==='catalog_compact'){
     output=rejectAllCatalog?{ok:false,error:'Read-only iiko catalogue deliberately unavailable'}:
       rejectFullCatalog?{ok:false,error:'Compact catalogue deliberately unavailable'}:
       {ok:true,format:'rows-v1',count:catalog.length,
        stores:stores.map(p=>[p.id,p.name,'']),
        catalog:catalog.map(p=>[p.id,p.name,p.article,p.type])};
   }else if(/\/stolovaya-iiko-pomogator-drafts$/.test(url)&&data.action==='catalog_page'){
     const offset=Number(data.offset||0),limit=Number(data.limit||80);
     output=rejectAllCatalog?{ok:false,error:'Read-only iiko catalogue deliberately unavailable'}:
       {ok:true,catalog:catalog.slice(offset,offset+limit),
        stores:offset===0?stores:[],offset,limit,total:catalog.length,
        hasMore:offset+limit<catalog.length};
   }else if(/\/stolovaya-iiko-pomogator-drafts$/.test(url)&&data.action==='catalog'){
     output=rejectAllCatalog?{ok:false,error:'Read-only iiko catalogue deliberately unavailable'}:
       rejectFullCatalog?{ok:false,error:'Full catalogue XHR deliberately unavailable'}:
       {ok:true,catalog,stores,count:catalog.length};
   }else{
     output={ok:false,error:'Unexpected operation, writes prohibited'};
   }
   await route.fulfill({status:output.ok?200:400,
     headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Content-Type':'application/json'},
     body:JSON.stringify(output)});
 });
 const v2=process.env.POMOGATOR_TEST_V2==='1';
 await page.goto('http://127.0.0.1:8765/'+(v2?'pomogator-v2.html':'index.html'),{waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForFunction(()=>typeof transferRender==='function'&&typeof iikoLiveConnect==='function',{timeout:20000});
 if(v2){
  await page.waitForFunction(()=>typeof v2Navigate==='function'&&!document.getElementById('iiko').hidden);
  await page.locator('.side-nav [data-view="transfers"]').click();
  assert.ok(await page.locator('#productionPanelTransfers').isVisible());
  assert.equal(await page.locator('#customerInvoicesCard').isVisible(),false);
  await page.locator('.side-nav [data-view="invoices"]').click();
  assert.ok(await page.locator('#customerInvoicesCard').isVisible());
  await page.locator('.side-nav [data-view="transfers"]').click();
 }
 // Inject five documents into the REAL page state, then exercise the REAL
 // rendering and fetching functions. Chrome owns the DOM and timers.
 await page.evaluate(docs=>{
   productionDocuments=docs;
   productionFileName='fixture.xlsx';
   productionSheetName='12.12Сб';
   document.getElementById('prodDocDate').value='2026-12-12';
   document.getElementById('prodresult').hidden=false;
   transferRender();
 },docs);
 await page.waitForFunction(()=>transferLive.connected===true&&
   transferLive.busy===false&&iikoDraftState.mappingLoaded===true,
   null,{timeout:35000});
 const state=await page.evaluate(()=>({
   ready:productionDocuments.map((doc,i)=>
     !transferDisabledReason(doc,i,transferLockKey(doc,i))),
   disabled:productionDocuments.map((_,i)=>
     document.getElementById('transferSend-'+i)?.disabled),
   blockers:productionDocuments.map((_,i)=>
     document.getElementById('transferBlocker-'+i)?.textContent),
   summary:document.getElementById('transferReadinessSummary')?.textContent,
   mappingCount:iikoDraftState.mappings.size,
   catalogCount:iikoDraftState.catalogCount,
   connected:transferLive.connected,
   mainDevice:iikoDraftState.mappingDevice,
   htmlErrors:document.getElementById('prodLiveStatus')?.textContent
 }));
 assert.equal(state.connected,true);
 assert.equal(state.mappingCount,56);
 assert.equal(calls.filter(x=>x.action==='iiko_map_list_page').length,5,
   '56 saved mappings must recover as five 12-row XHR pages when full body is corrupt');
 assert.equal(state.catalogCount,56,'Authenticated relay returns 56 relevant verified products');
 assert.deepEqual(state.ready,[true,true,true,true,true],'Every transfer must become ready');
 assert.deepEqual(state.disabled,[false,false,false,false,false],'Real buttons must be enabled');
 assert.match(state.summary,/Готово к отправке: 5 из 5/);
 assert.equal(calls.filter(x=>x.action==='upload_transfer').length,0);
 assert.equal(calls.filter(x=>x.action==='iiko_catalog_bridge').length,10,'56 verified products use ten six-row relay pages');
 assert.ok(calls.filter(x=>x.action==='iiko_catalog_bridge').every(x=>x.page===true&&x.limit===6),'Relay uses only small pages');
 assert.equal(calls.filter(x=>x.action==='catalog_compact').length,0,'Direct iiko domain is not needed');
 assert.equal(calls.filter(x=>x.action==='catalog_page').length,0,'No slow pagination when XHR works');
 assert.ok(calls.filter(x=>x.action==='iiko_map_list').length>=1);
 const fingerprint=await page.locator('#transferDiagnosticStatus').innerText();
 assert.match(fingerprint,/подтверждённые соответствия этого MAIN: 56/);
 if(v2){
  await page.locator('.side-nav [data-view="mappings"]').click();
  assert.ok(await page.locator('#iikoDraftSavedMappings').isVisible());
  assert.match(await page.locator('#iikoDraftSavedMappings').innerText(),/56/);
  await page.locator('.side-nav [data-view="journal"]').click();
  assert.ok(await page.locator('#v2JournalCard').isVisible());
  await page.locator('.side-nav [data-view="diagnostics"]').click();
  assert.match(await page.locator('#v2DiagnosticsText').innerText(),/Справочник: 56 позиций/);
  await page.locator('.side-nav [data-view="cooking"]').click();
  assert.ok(await page.locator('#productionPanelCooking').isVisible());
  assert.ok(await page.locator('#iikoLiveSendBK').isVisible());
  assert.ok(await page.locator('#iikoLiveSendPK').isVisible());
  assert.equal(calls.filter(x=>/upload/.test(x.action)).length,0);
 }
 // Opening cooking acts for another date must expand the live catalogue.
 await page.evaluate(()=>{
   // Make the actual production section visible before measuring column widths.
   document.getElementById('iiko').hidden=false;
   document.getElementById('productionPanelCooking').hidden=false;
   document.getElementById('morningDateInput').value='2026-12-13';
   morningState.result={
     date:{iso:'2026-12-13',year:'2026',month:'12',day:'13'},
     sheet:'13.12Вск',selected:{label:'AB'},needsColumn:false,warnings:[],
     documents:[
       {warehouse:'Бухара кухня',items:[
         {name:'Товар iiko 30',quantity:2},
         {name:'Котлета куриная',quantity:1}
       ]},
       {warehouse:'Правда кухня',items:[{name:'Блинчик с творогом',quantity:3}]}
     ]
   };
   morningPrintResult();
 });
 await page.waitForFunction(()=>iikoLiveState.connected&&
   iikoLiveState.catalogScopeKeys.has('товар iiko 30')&&
   !iikoLiveState.busy&&iikoDraftState.catalogList.some(p=>p.name==='Товар iiko 30'),
   null,{timeout:35000});
 const cooking=await page.evaluate(()=>{
   const table=document.querySelector('#morningPreview .morning-acts-table');
   const cells=table.querySelector('tbody tr').cells;
   const matched=[...document.querySelectorAll('[data-morning-match]')]
     .map(x=>({source:x.dataset.morningMatch,mapped:x.textContent,
       status:x.dataset.morningState}));
   return {colCount:cells.length,columnWidth:cells[1].getBoundingClientRect().width,
     quantityWidth:cells[2].getBoundingClientRect().width,
     summary:document.getElementById('morningMatchingSummary').textContent,
     matched,catalogCount:iikoDraftState.catalogCount};
 });
 assert.equal(cooking.colCount,3,'Cooking preview must have three columns');
 assert.ok(cooking.columnWidth>=250,'iiko product name must have readable width');
 assert.ok(cooking.quantityWidth>=75,'Quantity column must remain readable');
 assert.equal(cooking.catalogCount,57,'New cooking dish added to scoped live catalogue');
 assert.ok(cooking.matched.every(m=>m.status==='matched'),JSON.stringify(cooking.matched));
 assert.match(cooking.summary,/Проверено 3 из 3/);
 assert.equal(calls.filter(x=>x.action==='iiko_catalog_bridge').length,20,
   'Changing from transfers to a new cooking day must refresh scoped catalogue');
 assert.match(await page.locator('#morningCatalogConnectionStatus').innerText(),
   /Подключение установлено/);
 // Emulate the worker browser reading the HTTP 200 headers but failing to
 // receive full JSON. Tiny relay pages must reconstruct the same catalogue.
 rejectRelayFullOnly=true;failOneRelayPage=true;
 const fullBefore=calls.filter(x=>x.action==='catalog_compact').length;
 const relayBefore=calls.filter(x=>x.action==='iiko_catalog_bridge').length;
 await page.evaluate(()=>iikoLiveConnect());
 await page.waitForFunction(()=>!iikoLiveState.busy&&iikoLiveState.connected,
   null,{timeout:35000});
 assert.equal(await page.evaluate(()=>iikoDraftState.catalogCount),57);
 assert.equal(calls.filter(x=>x.action==='catalog_compact').length,fullBefore,
   'Page fallback must avoid direct iiko requests');
 const recovered=calls.filter(x=>x.action==='iiko_catalog_bridge').slice(relayBefore);
 assert.equal(recovered.length,11,'Ten six-row pages and one retry after simulated network loss');
 assert.equal(recovered.filter(x=>x.offset===6).length,2,'Only failed page retried');
 assert.equal(recovered.filter(x=>x.offset===0).length,1,'Successful first page is not reloaded');
 rejectRelayFullOnly=false;
 // The manual iiko refresh must NOT invalidate an already verified mapping
 // snapshot and issue a second redundant iiko_map_list request.
 const mappingCallsBefore=calls.filter(x=>x.action==='iiko_map_list').length;
 // Reconnect should gracefully switch to two XHR pages when a full-body
 // request fails, without blocking verified transfer buttons.
 rejectRelayCatalog=true;
 rejectFullCatalog=true;
 await page.evaluate(()=>transferConnect(false));
 await page.waitForFunction(()=>transferLive.busy===false,null,{timeout:35000});
 const afterManualRefresh=await page.evaluate(()=>({
   verified:iikoDraftState.mappingLoaded,
   ready:productionDocuments.every((doc,i)=>!transferDisabledReason(doc,i,transferLockKey(doc,i))),
   enabled:productionDocuments.every((_,i)=>document.getElementById('transferSend-'+i)?.disabled===false)
 }));
 assert.ok(afterManualRefresh.verified&&afterManualRefresh.ready&&afterManualRefresh.enabled,
   'Manual catalogue refresh must keep all verified transfer buttons active');
 assert.equal(calls.filter(x=>x.action==='iiko_map_list').length,mappingCallsBefore,
   'Do not reload mappings already fetched by the first connect');
 assert.equal(calls.filter(x=>x.action==='catalog_page').length,2,
   '176 items should fall back to two 120-item XHR pages');
 // If the server temporarily rejects every read-only catalogue request,
 // the UI must stop its progress state and allow a deliberate retry.
 rejectAllCatalog=true;
 await page.evaluate(()=>transferConnect(false));
 const errorState=await page.evaluate(()=>({
   busy:transferLive.busy,connected:transferLive.connected,
   message:document.getElementById('prodLiveStatus')?.textContent,
   disabled:productionDocuments.map((_,i)=>document.getElementById('transferSend-'+i)?.disabled)
 }));
 assert.equal(errorState.busy,false,'Failed connection must clear progress state');
 assert.equal(errorState.connected,false);
 assert.ok(errorState.disabled.every(Boolean),'No send allowed with unverified catalogue');
 assert.match(errorState.message,/Не удалось|не завершена|Ошибка/);
 const cookingFailure=await page.evaluate(()=>({
   summary:document.getElementById('morningMatchingSummary')?.textContent,
   retryVisible:!document.getElementById('morningRetryCatalogBtn')?.hidden,
   labels:[...document.querySelectorAll('[data-morning-match]')]
     .map(node=>node.textContent)
 }));
 assert.match(cookingFailure.summary,/Справочник iiko не загрузился/,
   'Cooking preview must show actual connection error, not endless pending');
 assert.equal(cookingFailure.retryVisible,true,
   'Cooking act must expose a read-only retry button');
 assert.ok(cookingFailure.labels.some(v=>v.includes('Сохранено в MAIN')),
   'Saved correspondences must remain visible during offline state');
 assert.ok(cookingFailure.labels.some(v=>v.includes('справочник iiko недоступен')),
   'New dishes must be explicitly unverified while offline');
 rejectAllCatalog=false;
 rejectRelayCatalog=false;
 rejectFullCatalog=false;
 await page.evaluate(()=>transferConnect(false));
 assert.equal(await page.evaluate(()=>transferLive.connected),true);
 assert.equal(await page.locator('#transferSend-0').isDisabled(),false);
 const restored=await page.evaluate(()=>({
   retryHidden:document.getElementById('morningRetryCatalogBtn')?.hidden,
   summary:document.getElementById('morningMatchingSummary')?.textContent
 }));
 assert.equal(restored.retryHidden,true,'Recovery must hide retry control');
 assert.match(restored.summary,/Проверено 3 из 3/);
 // Explicitly show a helpful warning when this browser is paired to a MAIN
 // registration without the previously saved correspondences.
 await page.evaluate(()=>{iikoDraftState.mappings=new Map();transferRender()});
 const withoutMappings=await page.locator('#transferDiagnosticStatus').innerText();
 assert.match(withoutMappings,/нет сохранённых соответствий/);
 // A failed catalogue fetch must NEVER leave stale "loading" indefinitely.
 await page.evaluate(()=>{
   transferLive.connected=false;transferLive.busy=false;
   transferLive.lastConnectionError='Нет связи с сервером iiko';
   transferLive.autoConnectKey=planGuestStored().deviceId+':'+transferSignature();
   transferRender();
 });
 const unavailable=await page.evaluate(()=>document.getElementById('transferBlocker-0')?.textContent);
 assert.match(unavailable,/Нет связи с сервером iiko/);
 console.log('REAL BROWSER CHECK PASSED',JSON.stringify({state,calls:calls.length,unavailable,errors:errs.slice(0,5)}));
}catch(err){
 console.error('REAL BROWSER CHECK FAILED',String(err),JSON.stringify({errors:errs.slice(0,15),requests:calls.slice(0,40)}));
 throw err;
}finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
