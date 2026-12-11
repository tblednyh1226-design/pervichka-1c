/* One shared current plan. Upload only on explicit file selection; switching
   tabs or dates reads the same bytes in memory, never contacts the file server. */
const currentWorkbookState={bytes:null,name:'',version:'',deviceId:'',busy:false,savedAt:null};
let currentWorkbookApplying=false;
const currentWorkbookLimit=15000000;
function currentWorkbookStatus(text){const e=document.getElementById('currentWorkbookStatus');if(e)e.textContent=text;}
function currentWorkbookPair(){const p=typeof planGuestStored==='function'?planGuestStored():null;return p?.deviceId&&/^[a-f0-9]{32}$/i.test(p.token||'')?p:null;}
function currentWorkbookBusy(value){
 currentWorkbookState.busy=value;
 for(const id of ['currentWorkbookFile','currentWorkbookBrowse','currentWorkbookOpen']){
  const e=document.getElementById(id);if(e)e.disabled=value;
 }
}
async function currentWorkbookRequest(action,extra={},body=null,binary=false){
 const pair=currentWorkbookPair();if(!pair)throw Error('На этом устройстве не настроен доступ к общему плану');
 const url=new URL(SUPABASE_URL+'/functions/v1/pomogator-current-workbook');
 url.searchParams.set('action',action);
 for(const [k,v] of Object.entries(extra))url.searchParams.set(k,String(v));
 const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),action==='latest'?12000:90000);
 try{
  const response=await fetch(url.href,{method:'POST',cache:'no-store',signal:ac.signal,headers:{
   apikey:SUPABASE_KEY,'x-device-id':pair.deviceId,'x-browser-token':pair.token,
   'Content-Type':body?'application/octet-stream':'application/json'},body:body||'{}'});
  if(binary&&response.ok)return await response.arrayBuffer();
  const data=await response.json();
  if(!response.ok||!data?.ok)throw Error(data?.error||'Ошибка сервера '+response.status);
  return data;
 }finally{clearTimeout(timer)}
}
function currentWorkbookValidate(bytes,name){
 if(!/\.xlsx$/i.test(name)||bytes.byteLength<4||bytes.byteLength>currentWorkbookLimit)
  throw Error('Выберите XLSX до 15 МБ');
 const sig=new Uint8Array(bytes,0,4);
 if(sig[0]!==80||sig[1]!==75||sig[2]!==3||sig[3]!==4)throw Error('Файл не является XLSX');
 const metadata=XLSX.read(bytes,{type:'array',bookSheets:true});
 if(!metadata.SheetNames?.some(n=>morningParseSheetDate(n)))throw Error('В Excel не найдены вкладки с датами плана');
}
function currentWorkbookApply(bytes,name,meta={}){
 currentWorkbookValidate(bytes,name);
 currentWorkbookApplying=true;
 try{
  // Discard all previous derived documents. Keep the date selectors, rules,
  // existing correspondence map and upload receipts intact.
  if(typeof productionClearSource==='function')productionClearSource('Открываю актуальный план…');
  // Do not leave invoice previews tied to the previous workbook.
  const invoices=document.getElementById('customerInvoicesResult');
  if(invoices)invoices.replaceChildren();
  const invoiceStatus=document.getElementById('customerInvoicesStatus');
  if(invoiceStatus)invoiceStatus.textContent='Общий план обновлён. Сформируйте накладные за выбранную дату.';
  if(typeof invoiceKeys!=='undefined')invoiceKeys=new Set();
  morningPrepareFromBytes(bytes,name);
  morningSetSource(meta.version?'Актуальный общий план':'Локальный план, не сохранён на сервере',meta.saved_at||null);
  productionLoadIndependentBook(bytes,name);
  Object.assign(currentWorkbookState,{bytes,name,version:meta.version||'',deviceId:currentWorkbookPair()?.deviceId||'',savedAt:meta.saved_at||null});
 }finally{currentWorkbookApplying=false}
 // Both previews now belong to the same workbook; only one shared catalogue
 // check is required. No iiko write happens here.
 if(typeof iikoLiveEnsureCatalog==='function')void iikoLiveEnsureCatalog();
}
function currentWorkbookDescribe(meta){
 const time=meta.saved_at?new Date(meta.saved_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'';
 return 'Актуальный общий файл: '+meta.file_name+(time?' · сохранён '+time+' (МСК)':'')+'. Доступен на других подключённых устройствах.';
}
async function currentWorkbookUpload(input){
 const file=input?.files?.[0];if(!file||currentWorkbookState.busy)return;
 currentWorkbookBusy(true);
 try{
  if(file.size>currentWorkbookLimit)throw Error('Файл больше 15 МБ');
  currentWorkbookStatus('Проверяю Excel: '+file.name+'…');
  const bytes=await file.arrayBuffer();currentWorkbookValidate(bytes,file.name);
  const pair=currentWorkbookPair();
  if(!pair){
   currentWorkbookApply(bytes,file.name);
   currentWorkbookStatus('Excel открыт локально, но НЕ сохранён для других устройств. Настройте доступ к MAIN и загрузите файл повторно.');
   return;
  }
  currentWorkbookStatus('Сохраняю общий план: '+file.name+'…');
  const result=await currentWorkbookRequest('save',{name:file.name},bytes);
  if(currentWorkbookPair()?.deviceId!==pair.deviceId)throw Error('Доступ изменился во время сохранения');
  currentWorkbookApply(bytes,file.name,result);
  currentWorkbookStatus(currentWorkbookDescribe(result));
 }catch(e){currentWorkbookStatus('Не удалось подтвердить загрузку общего плана: '+String(e.message||e)+'. Нажмите «Открыть актуальный файл», чтобы проверить, что сохранено на сервере.');}
 finally{input.value='';currentWorkbookBusy(false);}
}
async function currentWorkbookDownload(meta){
 const href=new URL(meta.download_url);
 if(href.origin!==new URL(SUPABASE_URL).origin||!href.pathname.startsWith('/storage/v1/object/sign/plan-bridge/'))throw Error('Некорректная ссылка на Excel');
 try{
  const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),30000);
  try{
   const res=await fetch(href.href,{cache:'no-store',signal:ac.signal});
   if(!res.ok)throw Error('HTTP '+res.status);
   const bytes=await res.arrayBuffer();
   if(bytes.byteLength!==meta.size_bytes)throw Error('Неполный Excel');
   currentWorkbookValidate(bytes,meta.file_name);
   return bytes;
  }finally{clearTimeout(timer)}
 }catch(e){return await currentWorkbookRequest('download',{version:meta.version},null,true)}
}
async function currentWorkbookOpen(){
 if(currentWorkbookState.busy)return;
 const pair=currentWorkbookPair();
 if(!pair){currentWorkbookStatus('Чтобы открыть общий файл, подключите это устройство к той же регистрации MAIN. Локальный Excel можно выбрать без подключения.');return;}
 currentWorkbookBusy(true);
 try{
  currentWorkbookStatus('Проверяю актуальный файл на сервере…');
  const meta=await currentWorkbookRequest('latest');
  if(!meta.available){currentWorkbookStatus('Общий план пока не загружен. Выберите актуальный Excel на компьютере.');return;}
  if(currentWorkbookState.version===meta.version&&currentWorkbookState.deviceId===pair.deviceId&&currentWorkbookState.bytes){
   currentWorkbookStatus(currentWorkbookDescribe(meta));return;
  }
  const bytes=await currentWorkbookDownload(meta);
  if(bytes.byteLength!==meta.size_bytes)throw Error('Получена неполная копия Excel');
  if(currentWorkbookPair()?.deviceId!==pair.deviceId)throw Error('Доступ изменился во время загрузки');
  currentWorkbookApply(bytes,meta.file_name,meta);
  currentWorkbookStatus(currentWorkbookDescribe(meta));
 }catch(e){currentWorkbookStatus('Не удалось открыть общий план: '+String(e.message||e)+'. Повторите открытие.');}
 finally{currentWorkbookBusy(false);}
}
function currentWorkbookEnter(){if(currentWorkbookPair())void currentWorkbookOpen();else currentWorkbookStatus('Выберите актуальный Excel. Для общего доступа с других устройств нужна сохранённая регистрация MAIN.');}
function currentWorkbookSetup(){
 productionSwitchTab('cooking');
 const details=document.getElementById('planBridgeOptional');
 if(details){details.hidden=false;details.open=true;details.scrollIntoView({behavior:'smooth'});}
}
