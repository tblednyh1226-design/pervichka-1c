/* MAIN → Помогатор: manual raw Excel transport only; no iiko writes. */
let planBridgeBytes = null;
let planBridgeFileName = 'ПЛАН ПРОИЗВОДСТВА.xlsx';
let planBridgeBusy = false;
function planBridgeStatus(message, bad) {
  const el = document.getElementById('planBridgeStatus');
  if (el) { el.textContent=message; el.style.color=bad?'#b42318':''; }
}
const planGuestApi=SUPABASE_URL+'/functions/v1/plan-bridge-guest';
const planGuestBackupApi='https://rgluzdxikpagugpmusbp.supabase.co/functions/v1/stolovaya-main-plan-relay';
const planGuestBackupKey='sb_publishable_rcvNssgN4_dPnVUpjU0bjQ_1cEWsA52';
let planGuestPreferredRoute='primary';
function planGuestStored(){
  const deviceId=localStorage.getItem('pomogator_guest_device_id')||'';
  const token=localStorage.getItem('pomogator_guest_browser_token')||'';
  return {deviceId,token};
}
function planBridgeRefreshSavedCode(){
  const saved=planGuestStored();
  const hasCode=Boolean(saved.deviceId&&/^[0-9a-f]{32}$/i.test(saved.token));
  const status=document.getElementById('planBridgeSavedCode');
  if(status)status.textContent=hasCode
    ?'Подключение для iiko сохранено в этом браузере и используется автоматически.'
    :'Код пока не сохранён. Введите 32 символа и нажмите «Подключить MAIN».';
  const reveal=document.getElementById('planBridgeShowCodeBtn');
  if(reveal){
    reveal.disabled=!hasCode;
    const input=document.getElementById('planBridgeCodeInput');
    reveal.textContent=input?.type==='text'?'Скрыть код':'Показать код';
  }
}
function planBridgeRestoreSavedCode(){
  const saved=planGuestStored();
  const el=document.getElementById('planBridgeCodeInput');
  // Existing successful pairings are already stored locally; restore them visually.
  if(el&&saved.deviceId&&/^[0-9a-f]{32}$/i.test(saved.token)){
    el.value=saved.token;
    el.type='password';
  }
  planBridgeRefreshSavedCode();
}
function planBridgeToggleCodeVisibility(){
  const el=document.getElementById('planBridgeCodeInput');
  if(!el)return;
  el.type=el.type==='password'?'text':'password';
  planBridgeRefreshSavedCode();
}
// Two independent Supabase endpoints. Read-only calls can be tried on both:
// never retry uncertain job creation or iiko document submissions.
const planGuestReadActions=new Set(['device_status','latest','status','iiko_map_list']);
const planGuestIdempotentActions=new Set(['claim','iiko_map_save','iiko_map_delete']);
const planGuestInflightReads=new Map();
const planGuestTimeoutMs={primary:30000,relay:45000,request:45000,download:120000};
async function planGuestTransport(route,action,extra={},isClaim=false,download=false,externalSignal=null){
  const {deviceId,token}=planGuestStored();
  if(!isClaim&&(!deviceId||!token))
    throw Error('Сначала подключите MAIN с помощью кода из программы на компьютере');
  const headers={'Content-Type':'application/json',
    'apikey':route==='relay'?planGuestBackupKey:SUPABASE_KEY};
  if(!isClaim){headers['x-device-id']=deviceId;headers['x-browser-token']=token}
  const timeoutMs=download?planGuestTimeoutMs.download:
    action==='request'?planGuestTimeoutMs.request:planGuestTimeoutMs[route];
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  if(externalSignal?.aborted)cancel();
  else externalSignal?.addEventListener?.('abort',cancel,{once:true});
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    // Keep the timeout active until the ENTIRE response body is read, not
    // merely until headers arrive (important for large XLSX files).
    let response;
    try{
      response=await fetch(route==='relay'?planGuestBackupApi:planGuestApi,{
        method:'POST',headers,body:JSON.stringify({action,...extra}),
        cache:'no-store',signal:controller.signal
      });
      if(download){
        if(!response.ok)throw Error('Excel недоступен (HTTP '+response.status+')');
        return await response.arrayBuffer();
      }
      const result=await response.json().catch(()=>({ok:false,error:'Некорректный ответ сервера'}));
      if(!response.ok||!result.ok)
        throw Error(result.error||'Ошибка сервера (HTTP '+response.status+')');
      return result;
    }catch(e){
      if(controller.signal.aborted||e?.name==='AbortError'){
        const problem=new Error('Сервер не ответил за '+Math.round(timeoutMs/1000)+' секунд');
        problem.planTransport=true;throw problem;
      }
      if(e instanceof TypeError||/failed to fetch|networkerror|load failed/i.test(String(e.message||''))){
        const problem=new Error('Сетевое соединение прервалось: '+String(e.message||e));
        problem.planTransport=true;throw problem;
      }
      throw e;
    }
  }finally{
    clearTimeout(timer);
    externalSignal?.removeEventListener?.('abort',cancel);
  }
}
// Race the primary/backup for READS, starting the second shortly after the
// first. A temporarily slow server no longer forces a 30+45 second serial
// wait, nor does a failed backup become permanently preferred.
async function planGuestReadRace(action,extra={},download=false){
 const first=planGuestPreferredRoute;
 const second=first==='primary'?'relay':'primary';
 const controllers={primary:new AbortController(),relay:new AbortController()};
 let winner='';
 const run=async(route)=>{
   const result=await planGuestTransport(route,action,extra,false,download,controllers[route].signal);
   if(!winner){
     winner=route;planGuestPreferredRoute=route;
     controllers[route==='primary'?'relay':'primary'].abort();
   }
   return result;
 };
 const a=run(first);
 const b=new Promise((resolve,reject)=>{
   setTimeout(()=>{
     if(winner){resolve(null);return;}
     run(second).then(resolve,reject);
   },1300);
 });
 try{return await Promise.any([a,b])}
 catch(error){
   const failures=error?.errors||[error];
   const detail=failures.map((e,i)=>
     (i===0?(first==='primary'?'Основной':'Резервный'):
       (second==='primary'?'Основной':'Резервный'))+': '+String(e.message||e)).join('; ');
   const combined=new Error('Оба канала недоступны. '+detail);
   combined.planTransport=failures.some(x=>x?.planTransport);
   throw combined;
 }
}
async function planGuestFetch(action,extra={},isClaim=false){
 if(planGuestReadActions.has(action)){
   const key=action+':'+JSON.stringify(extra);
   if(planGuestInflightReads.has(key))return planGuestInflightReads.get(key);
   const promise=(async()=>{
     const started=Date.now();
     try{return await planGuestReadRace(action,extra)}
     catch(error){
       // One safe retry after a FAST transient network failure. Never retry
       // after lengthy timeouts; never issue the same CREATE request twice.
       if(!error.planTransport||Date.now()-started>15000)throw error;
       await new Promise(resolve=>setTimeout(resolve,1100));
       return await planGuestReadRace(action,extra);
     }
   })();
   planGuestInflightReads.set(key,promise);
   try{return await promise}
   finally{
     if(planGuestInflightReads.get(key)===promise)planGuestInflightReads.delete(key);
   }
 }
 const route=planGuestPreferredRoute;
 try{return await planGuestTransport(route,action,extra,isClaim)}
 catch(e){
   if(!e.planTransport)throw e;
   if(action==='request')
     throw Error('Связь оборвалась при создании задания. Повторно его автоматически не отправляю, чтобы не создать дубль. Проверьте «Открыть последний готовый файл».');
   if(!planGuestIdempotentActions.has(action))throw e;
   // Pairing and mapping upserts/deletions are idempotent; job creation isn't.
   const other=route==='primary'?'relay':'primary';
   try{
     const result=await planGuestTransport(other,action,extra,isClaim);
     planGuestPreferredRoute=other;
     return result;
   }catch(otherError){
     throw Error('Не удалось связаться с MAIN. Первый канал: '+
       String(e.message||e)+'; второй: '+String(otherError.message||otherError));
   }
 }
}
async function planBridgeCall(action,extra={}){ return planGuestFetch(action,extra); }
// A browser can be paired to an obsolete MAIN record. Do not queue new jobs
// until the paired MAIN has actually reported its own heartbeat.
async function planGuestCheckConnection(requireOnline=false){
 const {deviceId,token}=planGuestStored();
 if(!deviceId||!/^[0-9a-f]{32}$/i.test(String(token||'')))
   throw Error('Этот браузер не подключён к MAIN. Во вкладке «Акт приготовления» введите действующий код MAIN и нажмите «Подключить MAIN».');
 const response=await planGuestFetch('device_status');
 const last=response?.device?.last_seen_at||'';
 const lastMillis=last?Date.parse(last):NaN;
 const online=Number.isFinite(lastMillis)&&Date.now()-lastMillis<180000&&Date.now()-lastMillis>-60000;
 if(requireOnline&&!online){
   if(!last)throw Error('Сохранённая привязка принята сервером, но этот MAIN ещё ни разу не выходил на связь. Проверьте агент на основном компьютере через CHECK_MAIN_NO_LOGIN.cmd. Обновляйте код только при подтверждённой новой регистрации.');
   const seen=new Date(lastMillis).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',hour12:false});
   throw Error('MAIN не на связи. Последнее подключение: '+seen+' МСК. Сервер принимает сохранённый код; сначала проверьте агент через CHECK_MAIN_NO_LOGIN.cmd или UPDATE_MAIN_NO_LOGIN.cmd на компьютере MAIN. Не меняйте код до проверки агента.');
 }
 return {online,last,device:response?.device||null};
}
// A completed plan is already in private Supabase Storage; MAIN need not
// respond again. Download the fresh signed URL FIRST. Relay is only a
// secondary path for browsers unable to access this project's Storage.
// Completed job files are immutable, so re-use them in this page session.
const planGuestExcelCache=new Map();
const planGuestExcelInflight=new Map();
function planGuestVerifiedExcelUrl(raw){
 const u=new URL(String(raw||''));
 if(u.protocol!=='https:'||
    u.hostname!=='dwdunpyzcfdwokoczenl.supabase.co'||
    !u.pathname.startsWith('/storage/v1/object/sign/plan-bridge/')||
    !u.searchParams.get('token'))
   throw Error('Сервер вернул недопустимый адрес готового Excel.');
 return u.href;
}
function planGuestValidateExcel(buffer){
 const bytes=new Uint8Array(buffer);
 if(bytes.length<4||bytes[0]!==80||bytes[1]!==75)
   throw Error('Полученный файл не похож на XLSX (отсутствует заголовок ZIP).');
 return buffer;
}
async function planGuestDownloadExcel(url,jobId,statusCallback){
 if(!jobId)throw Error('MAIN не указал номер задания для получения Excel.');
 const status=typeof statusCallback==='function'?statusCallback:()=>{};
 if(planGuestExcelCache.has(jobId)){
   status('Excel уже загружен: открываю файл из памяти браузера…');
   return planGuestExcelCache.get(jobId).slice(0);
 }
 if(planGuestExcelInflight.has(jobId)){
   status('Excel уже скачивается, использую тот же запрос…');
   return (await planGuestExcelInflight.get(jobId)).slice(0);
 }
 const download=(async()=>{
   const controllers={primary:new AbortController(),relay:new AbortController(),storage:new AbortController()};
   let winner='',errors={};
   const accept=(route,buffer)=>{
     const bytes=planGuestValidateExcel(buffer);
     if(!winner){
       winner=route;
       for(const name of Object.keys(controllers))
         if(name!==route)controllers[name].abort();
       status('Excel получен ('+(bytes.byteLength/1048576).toFixed(1)+
         ' МБ) через '+(route==='primary'?'основной сервер':
         route==='relay'?'резервный сервер':'хранилище')+'.');
     }
     return bytes;
   };
   const viaEdge=async route=>{
     status(route==='primary'?'Скачиваю готовый Excel с основного сервера…':
       'Основной канал не ответил быстро; подключаю резервный сервер…');
     try{
       const bytes=await planGuestTransport(route,'download',{job_id:jobId},
         false,true,controllers[route].signal);
       return accept(route,bytes);
     }catch(e){errors[route]=String(e.message||e);throw e;}
   };
   const delayed=(ms,fn)=>new Promise((resolve,reject)=>{
     setTimeout(()=>{
       if(winner){resolve(null);return}
       fn().then(resolve,reject);
     },ms);
   });
   const primary=viaEdge('primary');
   const relay=delayed(1500,()=>viaEdge('relay'));
   const storage=delayed(4500,async()=>{
     status('Параллельно пробую прямую загрузку из хранилища…');
     try{
       const verified=planGuestVerifiedExcelUrl(url);
       const timer=setTimeout(()=>controllers.storage.abort(),70000);
       try{
         const res=await fetch(verified,{cache:'no-store',signal:controllers.storage.signal});
         if(!res.ok)throw Error('HTTP '+res.status);
         return accept('storage',await res.arrayBuffer());
       }finally{clearTimeout(timer)}
     }catch(e){errors.storage=String(e.message||e);throw e;}
   });
   try{
     const buffer=await Promise.any([primary,relay,storage]);
     for(const c of Object.values(controllers))c.abort();
     planGuestExcelCache.set(jobId,buffer.slice(0));
     while(planGuestExcelCache.size>2)
       planGuestExcelCache.delete(planGuestExcelCache.keys().next().value);
     return buffer;
   }catch(_){
     for(const c of Object.values(controllers))c.abort();
     // One final attempt with a NEW signed URL; never request MAIN to
     // regenerate an immutable completed job.
     status('Проверяю сохранённый файл и обновляю ссылку для последней попытки…');
     try{
       const result=await planGuestFetch('status',{job_id:jobId});
       if(result.status!=='completed'||!result.download_url)
         throw Error('Файл не найден среди готовых заданий');
       const refreshed=planGuestVerifiedExcelUrl(result.download_url);
       const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),60000);
       try{
         const response=await fetch(refreshed,{cache:'no-store',signal:ac.signal});
         if(!response.ok)throw Error('HTTP '+response.status);
         const bytes=planGuestValidateExcel(await response.arrayBuffer());
         planGuestExcelCache.set(jobId,bytes.slice(0));
         status('Готовый Excel получен по обновлённой ссылке.');
         return bytes;
       }finally{clearTimeout(timer)}
     }catch(e){
       throw Error('Excel на сервере, но браузер не смог его получить. '+
         'Основной канал: '+(errors.primary||'не ответил')+
         '; резервный: '+(errors.relay||'не ответил')+
         '; хранилище: '+(errors.storage||'не ответило')+
         '; обновлённая ссылка: '+String(e.message||e)+
         '. Код MAIN менять и новый файл создавать не нужно.');
     }
   }
 })();
 planGuestExcelInflight.set(jobId,download);
 try{return (await download).slice(0)}
 finally{planGuestExcelInflight.delete(jobId)}
}
async function planBridgePair(){
  const el=document.getElementById('planBridgeCodeInput');
  const token=String(el?.value||'').replace(/[\s-]/g,'').toLowerCase();
  if(!/^[0-9a-f]{32}$/.test(token)){planBridgeStatus('Введите 32-символьный код, который показал установщик на MAIN.',true);return;}
  try{
    planBridgeStatus('Проверяю код MAIN…');
    const previousDevice=planGuestStored().deviceId;
    const r=await planGuestFetch('claim',{browser_token:token},true);
    localStorage.setItem('pomogator_guest_device_id',r.device_id);
    localStorage.setItem('pomogator_guest_browser_token',token);
    if(el){el.value=token;el.type='password';}
    planBridgeRefreshSavedCode();
    planBridgeStatus('MAIN подключён. Код сохранён на этом устройстве и восстановится при следующем открытии Помогатора.');
    if(previousDevice!==r.device_id){
      // Avoid retaining private XLSX data after switching to another MAIN.
      planGuestExcelCache.clear();
      planGuestExcelInflight.clear();
      // Do not reuse the previous MAIN's iiko catalogue or paired lookups.
      if(typeof iikoLiveState!=='undefined'){
        iikoLiveState.connected=false;iikoLiveState.mainDevice='';
      }
      if(typeof transferLive!=='undefined'){
        transferLive.connected=false;
        transferLive.catalog=[];transferLive.catalogById.clear();transferLive.stores=[];
      }
      if(typeof iikoDraftState!=='undefined'){
        iikoDraftState.catalog=new Map();iikoDraftState.catalogList=[];iikoDraftState.catalogCount=0;
      }
    }
    if(typeof iikoDraftLoadMappings==='function')await iikoDraftLoadMappings();
    if(typeof productionDocuments!=='undefined'&&productionDocuments.length&&
       typeof transferConnect==='function')void transferConnect();
    else if(typeof morningState!=='undefined'&&morningState.result&&
       typeof iikoLiveEnsureCatalog==='function')void iikoLiveEnsureCatalog();
    await planBridgeDeviceStatus();
  }catch(e){planBridgeStatus('Ошибка подключения: '+(e.message||e),true)}
}
function planBridgeDisconnect(){
  if(!window.confirm('Забыть сохранённый 32-символьный код MAIN на этом устройстве и отключить доступ к файлу?'))return;
  localStorage.removeItem('pomogator_guest_device_id');
  localStorage.removeItem('pomogator_guest_browser_token');
  planGuestExcelCache.clear();
  planGuestExcelInflight.clear();
  if(typeof iikoLiveState!=='undefined'){iikoLiveState.connected=false;iikoLiveState.mainDevice=''}
  if(typeof transferLive!=='undefined'){
    transferLive.connected=false;transferLive.catalog=[];transferLive.catalogById.clear();transferLive.stores=[];
  }
  if(typeof iikoDraftState!=='undefined'){
    iikoDraftState.catalog=new Map();iikoDraftState.catalogList=[];iikoDraftState.catalogCount=0;
  }
  planBridgeBytes=null;
  const codeInput=document.getElementById('planBridgeCodeInput');
  if(codeInput){codeInput.value='';codeInput.type='password';}
  planBridgeRefreshSavedCode();
  if(typeof iikoDraftLoadMappings==='function')iikoDraftLoadMappings();
  const download=document.getElementById('planBridgeDownloadBtn');
  if(download)download.hidden=true;
  const preview=document.getElementById('planBridgePreview');if(preview)preview.textContent='';
  const device=document.getElementById('planBridgeDevice');if(device)device.textContent='MAIN не подключён в этом браузере.';
  planBridgeStatus('Код удалён с этого устройства. Для повторного подключения нужен код с MAIN.');
}
async function planBridgeDeviceStatus() {
 const el=document.getElementById('planBridgeDevice');
 if(el)el.textContent='Проверяю MAIN через основной и резервный серверы (ожидание до 45 секунд)…';
 try{
   const result=await planGuestCheckConnection(false);
   const message=result.online?'MAIN на связи через '+(planGuestPreferredRoute==='relay'?'резервный':'основной')+' сервер. Файл можно получить.':
     !result.last?'Сервер принимает сохранённый код, но этот MAIN ещё ни разу не выходил на связь. Проверьте агент на компьютере MAIN через CHECK_MAIN_NO_LOGIN.cmd.':
     'Сервер принимает код, но агент MAIN не выходит на связь. Последний сигнал: '+new Date(result.last).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',hour12:false})+' МСК. Проверьте или перезапустите агент на компьютере MAIN. Код пока не обновляйте.';
   if(el)el.textContent=message;
   return result;
 }catch(e){
   if(el)el.textContent='Не удалось проверить MAIN: '+String(e.message||e);
   return null;
 }
}
function planBridgePreview(arraybuffer) {
  if(typeof XLSX==='undefined')throw new Error('Модуль Excel не загружен');
  // The 8 MB plan contains 75+ tabs. Parse only the chosen day, not every sheet.
  const book=morningPrepareFromBytes(arraybuffer,'План производства с MAIN');
  const target=typeof morningSelectedDate==='function'?morningSelectedDate():morningTomorrowMoscow();
  const el=document.getElementById('planBridgePreview');
  const formatted=target.day+'.'+target.month+'.'+target.year;
  let sheet;
  try{
    sheet=typeof morningDateBook==='function'?morningDateBook(book,target):
      book.SheetNames.find(name=>name.includes(target.day+'.'+target.month));
  }catch(e){
    el.textContent='Исходный Excel получен, но за '+formatted+' лист не найден: '+(e.message||e);
    return;
  }
  if(!sheet) {
    el.textContent='Исходный Excel получен, но лист за '+formatted+' отсутствует.';
    return;
  }
  // Metadata-only workbook loads names, not cell contents. Load the selected
  // date on demand instead of reading book.Sheets[sheet] before it exists.
  const ws=morningSheetOnDemand(book,sheet);
  const range=ws['!ref']?XLSX.utils.decode_range(ws['!ref']):null;
  const rows=range?range.e.r-range.s.r+1:0;
  const cols=range?range.e.c-range.s.c+1:0;
  el.textContent='Исходный Excel получен. Лист за '+formatted+': «'+sheet+'». Размер: '+rows+' строк, '+cols+' столбцов. Акты за эту дату — в блоке ниже.';
}
function planBridgeDownload() {
  if(!planBridgeBytes)return;
  const blob=new Blob([planBridgeBytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=planBridgeFileName;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
async function planBridgeImportDownload(url,label,jobId,sourceReadyAt=null){
  if(!url||!jobId)throw Error('Сервер не предоставил адрес и номер Excel.');
  const bytes=await planGuestDownloadExcel(url,jobId,text=>planBridgeStatus(text));
  // The downloaded file remains available even if the chosen date cannot be
  // parsed; never confuse a sheet-selection error with a failed download.
  planBridgeBytes=bytes;
  planBridgeFileName='ПЛАН ПРОИЗВОДСТВА.xlsx';
  const download=document.getElementById('planBridgeDownloadBtn');
  if(download)download.hidden=false;
  if(typeof currentWorkbookUploadFile==='function'){
    const saved=await currentWorkbookUploadFile({name:planBridgeFileName,size:bytes.byteLength,arrayBuffer:async()=>bytes});
    planBridgeStatus(saved?'Получен и сохранён общий актуальный Excel.':'Общий Excel не сохранён. Проверьте статус в верхнем блоке.',!saved);
    return;
  }
  planBridgeStatus('Excel получен ('+(bytes.byteLength/1048576).toFixed(1)+' МБ). Открываю выбранный день…');
  await new Promise(resolve=>setTimeout(resolve,0));
  const sourceDate=sourceReadyAt?new Date(sourceReadyAt):null;
  const isOld=sourceDate&&Number.isFinite(sourceDate.getTime())&&
    Date.now()-sourceDate.getTime()>48*60*60*1000;
  try{
    planBridgePreview(bytes);
    planBridgeStatus(label+(isOld?' Внимание: файлу больше 2 суток; нужной даты может не быть.':'')+
      ' В iiko ничего не передавалось.',Boolean(isOld));
  }catch(e){
    planBridgeStatus('Excel с MAIN получен и доступен для скачивания, но выбранный день не прочитан: '+
      String(e.message||e)+'. Выберите другой лист/дату, не создавая повторного задания.',true);
  }finally{
    if(typeof morningSetSource==='function'&&typeof morningState!=='undefined'&&morningState.book)
      morningSetSource('Последний сохранённый план с MAIN',sourceReadyAt);
  }
}
async function planBridgeLoadLatest(){
  if(typeof currentWorkbookOpen==='function')return await currentWorkbookOpen();
  if(planBridgeBusy)return;
  planBridgeBusy=true;
  const btn=document.getElementById('planBridgeLatestBtn');
  if(btn)btn.disabled=true;
  planBridgeBytes=null;
  if(typeof morningState!=='undefined'){morningState.book=null;morningState.bytes=null;morningState.result=null;}
  if(typeof iikoDraftInvalidate==='function')iikoDraftInvalidate('Загружаю последний готовый Excel. Предыдущие акты сняты с подготовки.');
  const download=document.getElementById('planBridgeDownloadBtn');
  if(download)download.hidden=true;
  const preview=document.getElementById('planBridgePreview');
  if(preview)preview.textContent='';
  try{
    planBridgeStatus('Проверяю основной и резервный серверы. Ищу последний готовый Excel без нового задания…');
    const latest=await planBridgeCall('latest');
    if(!latest.available){
      const connected=await planGuestCheckConnection(false);
      throw Error(!connected.last?
        'Сохранённый код относится к регистрации MAIN без файлов и без подключений. Переподключите действующий код MAIN.':
        'У этого подключения MAIN нет готовых файлов. Если другой MAIN уже создал Excel, переподключите его действующий код.');
    }
    const finished=latest.finished_at?new Date(latest.finished_at)
      .toLocaleString('ru-RU',{timeZone:'Europe/Moscow',hour12:false}):'время не указано';
    await planBridgeImportDownload(latest.download_url,'Открыт последний готовый файл MAIN от '+finished+' (Москва).',latest.job_id,latest.finished_at);
  }catch(e){planBridgeStatus('Ошибка получения готового файла: '+(e.message||e),true)}
  finally{planBridgeBusy=false;if(btn)btn.disabled=false;}
}
async function planBridgeRequest() {
  if(planBridgeBusy)return;
  planBridgeBusy=true;
  const btn=document.getElementById('planBridgeRequestBtn');
  if(btn)btn.disabled=true;
  planBridgeBytes=null;
  // A fresh MAIN request replaces the old plan; do not keep previous acts exportable if it fails.
  if(typeof morningState!=='undefined'){morningState.book=null;morningState.bytes=null;morningState.result=null;}
  if(typeof iikoDraftInvalidate==='function')iikoDraftInvalidate('Запросили новый план с MAIN. Предыдущая проверка снята.');
  document.getElementById('planBridgeDownloadBtn').hidden=true;
  document.getElementById('planBridgePreview').textContent='';
  try {
    planBridgeStatus('Проверяю действующее подключение MAIN…');
    await planGuestCheckConnection(true);
    planBridgeStatus('Создаю задание на сервере (ответ до 12 секунд)…');
    const job=await planBridgeCall('request');
    planBridgeStatus('Задание создано. Жду выполнения на MAIN…');
    for(let attempt=0;attempt<35;attempt++){
      const r=await planBridgeCall('status',{job_id:job.job_id});
      if(r.status==='failed')throw new Error('MAIN: '+(r.error||'Ошибка чтения файла'));
      if(r.status==='completed'){
        await planBridgeImportDownload(r.download_url,'Готово: свежий Excel получен с MAIN.',job.job_id,r.finished_at||new Date().toISOString());
        await planBridgeDeviceStatus();
        return;
      }
      planBridgeStatus(r.status==='processing'?'MAIN читает и передаёт Excel…':'Задание в очереди MAIN. Жду ответа…');
      await new Promise(resolve=>setTimeout(resolve,2000));
    }
    throw new Error('MAIN не ответил за время проверки. Попробуй позже; запрос остался в очереди.');
  }catch(e){
    planBridgeStatus('Ошибка: '+(e.message||e),true);
  }finally{
    planBridgeBusy=false;
    if(btn)btn.disabled=false;
  }
}
// Local Excel is the normal mode. Preserve any previously paired iiko
// credentials but do not contact MAIN on page load or on tab navigation:
// its old 30+45-second health checks could run in parallel with iiko lookups.
document.addEventListener('DOMContentLoaded',()=>{
  // Ordinary staff never see the legacy MAIN code inputs. Maintenance mode
  // is a display-only toggle, not authentication or a security bypass.
  // Existing iiko permissions remain validated by the server.
  const maintenance=new URLSearchParams(location.search).get('setup')==='1';
  if(maintenance){
    for(const id of ['planBridgeOptional','transferMainOptional']){
      const el=document.getElementById(id);
      if(el)el.hidden=false;
    }
  }
  planBridgeRestoreSavedCode();
});
