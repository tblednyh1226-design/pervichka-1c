/* One shared current plan. Upload only on explicit file selection; switching
   tabs or dates reads the same bytes in memory, never contacts the file server. */
const currentWorkbookState={bytes:null,name:'',version:'',deviceId:'',busy:false,savedAt:null};
let currentWorkbookApplying=false;
const currentWorkbookLimit=15000000;
// V2 deliberately keeps production Excel on this device only.
function currentWorkbookLocalOnly(){return document.body?.dataset?.workbookStorage==='local';}
function currentWorkbookStatus(text){const e=document.getElementById('currentWorkbookStatus');if(e)e.textContent=text;}
function currentWorkbookPair(){const p=typeof planGuestStored==='function'?planGuestStored():null;return p?.deviceId&&/^[a-f0-9]{32}$/i.test(p.token||'')?p:null;}
function currentWorkbookBusy(value){
 currentWorkbookState.busy=value;
 for(const id of ['currentWorkbookFile','currentWorkbookBrowse','currentWorkbookOpen','currentWorkbookSaveBtn']){
  const e=document.getElementById(id);if(e)e.disabled=value;
 }
}
async function currentWorkbookRequest(action,extra={},body=null,binary=false,relay=false){
 if(currentWorkbookLocalOnly())throw Error('Общий Excel отключён');
 const pair=currentWorkbookPair();if(!pair)throw Error('На этом устройстве не настроен доступ к общему плану');
 const url=new URL(relay?'https://rgluzdxikpagugpmusbp.supabase.co/functions/v1/pomogator-workbook-relay':SUPABASE_URL+'/functions/v1/pomogator-current-workbook');
 url.searchParams.set('action',action);
 for(const [k,v] of Object.entries(extra))url.searchParams.set(k,String(v));
 const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),action==='latest'?12000:action==='chunk'?(relay?15000:8000):90000);
 try{
  const response=await fetch(url.href,{method:'POST',cache:'no-store',signal:ac.signal,headers:{
   apikey:relay?planGuestBackupKey:SUPABASE_KEY,'x-device-id':pair.deviceId,'x-browser-token':pair.token,
   'Content-Type':body&&typeof body!=='string'?'application/octet-stream':'application/json'},body:body||'{}'});
  if(binary&&response.ok)return await response.arrayBuffer();
  const data=await response.json();
  if(!response.ok||!data?.ok)throw Error(data?.error||'Ошибка сервера '+response.status);
  return data;
 }finally{clearTimeout(timer)}
}
// File staging is idempotent by upload ID and chunk number. Never repeat
// any iiko document POST here; only private Excel chunks are retried.
const currentWorkbookPartSize=131072;
function currentWorkbookPartBase64(bytes){
 let binary='';
 for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(binary);
}
function currentWorkbookXHR(action,uploadId,json){
 const pair=currentWorkbookPair();if(!pair)return Promise.reject(Error('Нет доступа к общему плану'));
 const url=new URL(SUPABASE_URL+'/functions/v1/pomogator-current-workbook');
 url.searchParams.set('action',action);url.searchParams.set('upload_id',uploadId);
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();
  xhr.open('POST',url.href,true);xhr.timeout=action==='finish'?90000:8000;
  xhr.setRequestHeader('Content-Type','application/json');xhr.setRequestHeader('apikey',SUPABASE_KEY);
  xhr.setRequestHeader('x-device-id',pair.deviceId);xhr.setRequestHeader('x-browser-token',pair.token);
  xhr.onload=()=>{try{const data=JSON.parse(xhr.responseText);if(xhr.status<200||xhr.status>=300||!data.ok)throw Error(data.error||'HTTP '+xhr.status);resolve(data)}catch(e){reject(e)}};
  xhr.onerror=()=>reject(Error('Сетевой сбой при передаче части Excel'));
  xhr.ontimeout=()=>reject(Error('Превышено время передачи части Excel'));
  xhr.onabort=()=>reject(Error('Передача части отменена'));
  xhr.send(json);
 });
}
async function currentWorkbookStageCall(action,id,payload){
 const json=JSON.stringify(payload);
 try{return await currentWorkbookRequest(action,{upload_id:id},json)}
 catch(e){
  if(typeof XMLHttpRequest==='undefined')throw e;
  // Only transient transport failures are eligible for retry.
  if(!(e instanceof TypeError)&&e?.name!=='AbortError'&&e?.name!=='SyntaxError'&&!/network|fetch|load failed|сетевая|прерв|timeout/i.test(String(e.message||e)))throw e;
  try{return await currentWorkbookXHR(action,id,json)}catch(second){
   if(!/сетев|превышено время|отменена|network|fetch|timeout/i.test(String(second.message||second)))throw second;
   return await currentWorkbookRequest(action,{upload_id:id},json,false,true);
  }
 }
}
async function currentWorkbookSaveChunked(bytes,name){
 const pair=currentWorkbookPair();
 if(!pair)throw Error('Нет доступа к общему плану');
 const id=crypto.randomUUID(),view=new Uint8Array(bytes);
 const count=Math.ceil(view.length/currentWorkbookPartSize);
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 let cursor=0,done=0,failed=null;
 const worker=async()=>{
  while(cursor<count&&!failed){
   const part=cursor++;
   try{
    if(currentWorkbookPair()?.deviceId!==pair.deviceId)throw Error('Доступ изменился во время загрузки');
    const payload=currentWorkbookPartBase64(view.subarray(part*currentWorkbookPartSize,(part+1)*currentWorkbookPartSize));
    const reply=await currentWorkbookStageCall('chunk',id,{part,payload});
    if(reply.part!==part&&!reply.already_saved)throw Error('Сервер не подтвердил часть '+(part+1));
    done++;
    currentWorkbookStatus('Сохраняю общий план: '+name+' · '+Math.floor(done/count*100)+'% ('+done+' из '+count+' частей)');
   }catch(e){failed=e;}
  }
 };
 await Promise.all(Array.from({length:Math.min(count,3)},worker));
 if(failed)throw failed;
 if(done!==count)throw Error('Не все части Excel переданы');
 currentWorkbookStatus('Проверяю целостность Excel и сохраняю общий файл…');
 return await currentWorkbookStageCall('finish',id,{name,size:view.length,count,sha256});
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
  morningSetSource(meta.version?'Актуальный общий план':currentWorkbookLocalOnly()?'План производства':'Локальный план, не сохранён на сервере',meta.saved_at||null);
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
 try{return await currentWorkbookUploadFile(input?.files?.[0]);}
 finally{if(input)input.value='';}
}
async function currentWorkbookUploadFile(file,saveShared=!document.getElementById('currentWorkbookLocalMode')?.checked){
 if(!file||currentWorkbookState.busy)return false;
 const localOnly=currentWorkbookLocalOnly();
 if(localOnly)saveShared=false;
 currentWorkbookBusy(true);
 let selectedBytes=null;
 try{
  if(file.size>currentWorkbookLimit)throw Error('Файл больше 15 МБ');
  currentWorkbookStatus('Проверяю Excel: '+file.name+'…');
  const bytes=await file.arrayBuffer();currentWorkbookValidate(bytes,file.name);selectedBytes=bytes;
  // Local operation must not wait for the office internet or cloud upload.
  if(currentWorkbookState.bytes!==bytes||currentWorkbookState.name!==file.name)currentWorkbookApply(bytes,file.name);
  currentWorkbookStatus('Excel открыт. Можно работать с документами; общая копия ещё не сохранена.');
  if(!saveShared){currentWorkbookStatus(localOnly?'Загружен: '+file.name:'Локальный план открыт: '+file.name+'. Можно формировать документы. Общее сохранение — отдельной кнопкой.');return true;}
  const pair=currentWorkbookPair();
  if(!pair){
   currentWorkbookStatus('Excel открыт локально, но НЕ сохранён для других устройств. Настройте доступ к MAIN и загрузите файл повторно.');
   if(typeof currentWorkbookSetup==='function')currentWorkbookSetup();
   return false;
  }
  currentWorkbookStatus('Сохраняю общий план: '+file.name+'…');
  const result=bytes.byteLength>currentWorkbookPartSize?await currentWorkbookSaveChunked(bytes,file.name):await currentWorkbookRequest('save',{name:file.name},bytes);
  if(!result.version||result.file_name!==file.name||result.size_bytes!==bytes.byteLength||!result.saved_at)throw Error('Сервер не подтвердил сохранение файла');
  if(currentWorkbookPair()?.deviceId!==pair.deviceId)throw Error('Доступ изменился во время сохранения');
  Object.assign(currentWorkbookState,{version:result.version,savedAt:result.saved_at,deviceId:pair.deviceId});
  morningSetSource('Актуальный общий план',result.saved_at);
  currentWorkbookStatus(currentWorkbookDescribe(result));
  return true;
 }catch(e){
  if(localOnly){currentWorkbookStatus('Ошибка загрузки Excel: '+String(e.message||e));return false;}
  const local=Boolean(selectedBytes&&currentWorkbookState.bytes===selectedBytes&&!currentWorkbookState.version);
  currentWorkbookStatus('Не удалось подтвердить загрузку общего плана: '+String(e.message||e)+(local?'. Excel открыт только на этом устройстве; на сервере не подтверждён.':'')+'. Нажмите «Открыть актуальный файл», чтобы проверить, что сохранено на сервере.');return false;
 }
 finally{currentWorkbookBusy(false);}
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
 if(currentWorkbookLocalOnly()){currentWorkbookStatus('Выберите Excel с компьютера.');return;}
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
function currentWorkbookChoose(){
 const card=document.getElementById('currentWorkbookCard');
 if(card)card.scrollIntoView({behavior:'smooth',block:'start'});
 const input=document.getElementById('currentWorkbookFile');
 if(input&&!input.disabled){input.value='';input.click();}
}
async function currentWorkbookSaveCurrent(){
 if(currentWorkbookLocalOnly())return false;
 const {bytes,name,version}=currentWorkbookState;
 if(!bytes){currentWorkbookStatus('Сначала выберите Excel.');return;}
 if(version){currentWorkbookStatus('Этот Excel уже сохранён на сервере.');return;}
 return await currentWorkbookUploadFile({name,size:bytes.byteLength,arrayBuffer:async()=>bytes},true);
}
function currentWorkbookEnter(){if(currentWorkbookLocalOnly()){currentWorkbookStatus(currentWorkbookState.bytes?'Загружен: '+currentWorkbookState.name:'Выберите Excel с компьютера.');return;}if(document.getElementById('currentWorkbookLocalMode')?.checked){currentWorkbookStatus(currentWorkbookState.bytes?'План открыт: '+currentWorkbookState.name+'. Можно работать с документами.':'Рабочий режим: выберите Excel с компьютера. Облако не требуется.');return;}if(currentWorkbookState.bytes&&!currentWorkbookState.version){currentWorkbookStatus('Локальный Excel открыт. Общая копия не подтверждена; можно продолжать работу.');return;}if(currentWorkbookPair())void currentWorkbookOpen();else{currentWorkbookStatus('Введите короткий пароль один раз, чтобы открыть общий файл и iiko.');currentWorkbookSetup();}}
let shortAccessBusy=false;
function shortAccessStatus(message){const el=document.getElementById('shortAccessStatus');if(el)el.textContent=message;}
function currentWorkbookSetup(){
 const panel=document.getElementById('shortAccessPanel');
 if(!panel){currentWorkbookLegacySetup();return;}
 panel.hidden=false;
 const paired=Boolean(currentWorkbookPair());
 document.getElementById('shortAccessGenerate').hidden=!paired;
 document.getElementById('shortAccessLogin').hidden=paired;
 shortAccessStatus(paired?'Доступ на этом устройстве уже сохранён. Создайте пароль для других устройств.':'Введите пароль, созданный на уже подключённом устройстве.');
}
function currentWorkbookLegacySetup(){
 productionSwitchTab('cooking');
 const details=document.getElementById('planBridgeOptional');
 if(details){details.hidden=false;details.open=true;details.scrollIntoView({behavior:'smooth'});}
}
async function shortAccessRequest(action,password=''){
 if(shortAccessBusy)throw Error('Запрос уже выполняется');
 shortAccessBusy=true;
 const buttons=['shortAccessGenerateBtn','shortAccessLoginBtn'].map(id=>document.getElementById(id)).filter(Boolean);
 buttons.forEach(b=>b.disabled=true);
 const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),20000);
 try{
  const headers={'Content-Type':'application/json','apikey':SUPABASE_KEY};
  if(action==='generate'){
   const pair=currentWorkbookPair();if(!pair)throw Error('Сначала подключите это устройство');
   headers['x-device-id']=pair.deviceId;headers['x-browser-token']=pair.token;
  }
  const response=await fetch(SUPABASE_URL+'/functions/v1/pomogator-short-access',{method:'POST',cache:'no-store',headers,body:JSON.stringify({action,...(action==='login'?{password}:{})}),signal:ac.signal});
  const data=await response.json();
  if(!response.ok||!data?.ok)throw Error(data?.error||'Ошибка сервера '+response.status);
  return data;
 }finally{clearTimeout(timer);shortAccessBusy=false;buttons.forEach(b=>b.disabled=false);}
}
async function shortAccessGenerate(){
 if(shortAccessBusy)return;
 const output=document.getElementById('shortAccessNewPassword');
 if(output){output.value='';output.hidden=true;}
 if(!window.confirm('Создать новый пароль для других устройств? Предыдущий короткий пароль перестанет работать для новых входов. Уже подключённые устройства сохранят доступ.'))return;
 try{
  shortAccessStatus('Создаю пароль…');
  const data=await shortAccessRequest('generate');
  if(!/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/.test(data.password))throw Error('Некорректный ответ');
  output.value=data.password;output.hidden=false;output.select();
  shortAccessStatus('Скопируйте пароль и передайте только сотрудникам. Он показывается один раз.');
 }catch(e){shortAccessStatus(String(e.message||e))}
}
async function shortAccessLogin(){
 if(shortAccessBusy||currentWorkbookPair())return;
 const field=document.getElementById('shortAccessPassword'),password=String(field?.value||'').trim();
 if(!/^[A-HJ-NP-Z2-9]{10}$/.test(password.toUpperCase().replace(/[\s-]/g,''))){shortAccessStatus('Введите 10 символов пароля. Дефис необязателен.');return;}
 try{
  shortAccessStatus('Подключаю устройство…');
  const data=await shortAccessRequest('login',password);
  if(!/^[a-f0-9-]{36}$/i.test(data.device_id||'')||!/^[a-f0-9]{32}$/i.test(data.browser_token||''))throw Error('Некорректный ответ сервера');
  localStorage.setItem('pomogator_guest_device_id',data.device_id);
  localStorage.setItem('pomogator_guest_browser_token',data.browser_token);
  field.value='';
  if(typeof planBridgeRestoreSavedCode==='function')planBridgeRestoreSavedCode();
  document.getElementById('shortAccessPanel').hidden=true;
  if(currentWorkbookLocalOnly()){
   if(typeof iikoDraftLoadMappings==='function')await iikoDraftLoadMappings();
   if(currentWorkbookState.bytes&&typeof iikoLiveEnsureCatalog==='function')void iikoLiveEnsureCatalog();
  }else await currentWorkbookOpen();
 }catch(e){shortAccessStatus(String(e.message||e))}
}
