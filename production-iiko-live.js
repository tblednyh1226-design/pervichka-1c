/* Production draft upload to the existing, privately configured iikoServer.
   Each click sends ONE NEW unposted act. No automatic retries or document-number lookups. */
const IIKO_LIVE_ENDPOINT='https://rgluzdxikpagugpmusbp.supabase.co/functions/v1/stolovaya-iiko-pomogator-drafts';
const iikoLiveState={busy:false,pendingConnect:null,resolveConnect:null,stores:[],connected:false,mainDevice:'',receipts:[],submitted:new Set()};
function iikoLiveStatus(text,isError=false){
  const el=document.getElementById('iikoLiveStatus');
  if(el){el.textContent=text;el.style.color=isError?'#b42318':''}
}
// The paired MAIN code is the only credential needed for this guest workflow.
// The server validates this 32-character secret on EVERY catalog/upload request.
// Read-only catalogue requests can be retried if a proxy/browser supplies an
// incomplete or non-JSON body. NEVER retry a document upload: it may have
// created a document even when the response cannot be read.
async function iikoLiveCall(action,extra={}){
  const main=typeof planGuestStored==='function'?planGuestStored():null;
  if(!main?.deviceId||!/^[0-9a-f]{32}$/i.test(String(main.token||'')))
    throw Error('Подключите MAIN с сохранённым 32-символьным кодом.');
  const attempts=action==='catalog'?2:1;
  for(let attempt=0;attempt<attempts;attempt++){
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),90000);
    try{
      const response=await fetch(IIKO_LIVE_ENDPOINT,{
        method:'POST',cache:'no-store',redirect:'error',
        headers:{'Content-Type':'application/json','Accept':'application/json',
          'x-device-id':main.deviceId,'x-browser-token':main.token},
        body:JSON.stringify({action,...extra}),signal:controller.signal
      });
      const contentType=String(response.headers?.get('content-type')||'не указан');
      let raw='';
      try{
        raw=await response.text();
      }catch(e){
        // No write retries, even for a failed response-body read.
        const error=new Error('Не удалось прочитать ответ сервера iiko (HTTP '+
          response.status+'). '+(action==='upload'?'Проверьте, не создан ли акт в iiko.':''));
        error.catalogRetryable=true;
        throw error;
      }
      let result;
      try{
        result=JSON.parse(raw.replace(/^\uFEFF/,'').trim());
      }catch(e){
        const error=new Error('Помогатор получил нечитаемый ответ от сервера подключения iiko: HTTP '+
          response.status+', тип '+contentType+', размер '+raw.length+' символов. '+
          'Ответ не является корректным JSON. '+
          (action==='upload'?'Не повторяйте выгрузку без проверки документа в iiko.':
          'Проверьте подключение или сообщите эти данные разработчику.'));
        error.catalogRetryable=true;
        throw error;
      }
      if(!result||typeof result!=='object'||!result.ok){
        throw Error(result?.error||'Ошибка соединения с сервером iiko (HTTP '+response.status+')');
      }
      if(!response.ok){
        throw Error(result.error||'Сервер подключения iiko вернул HTTP '+response.status);
      }
      return result;
    }catch(e){
      if(e?.name==='AbortError'){
        const error=new Error(action==='upload'?
          'Результат отправки неизвестен: истекло время ожидания. Проверьте акт в iiko перед повтором.':
          'Превышено время ожидания справочника iiko.');
        error.catalogRetryable=action==='catalog';
        e=error;
      }
      if(action==='catalog'&&attempt+1<attempts&&
         (e?.catalogRetryable||e instanceof TypeError)){
        iikoLiveStatus('Сервер вернул некорректный ответ справочника. Повторяю безопасный запрос чтения…');
        await new Promise(resolve=>setTimeout(resolve,500));
        continue;
      }
      throw e;
    }finally{clearTimeout(timeout)}
  }
  throw Error('Не удалось получить справочник iiko.');
}
function iikoLiveSelectedStore(id){
  const el=document.getElementById(id);
  return String(el?.value||'');
}
// Persist only explicitly selected warehouse IDs, per paired MAIN device.
function iikoLiveSavedStoreKey(id){
  const device=typeof planGuestStored==='function'?planGuestStored()?.deviceId:'';
  return device?'pomogator:iiko-production-store:v1:'+device+':'+id:'';
}
function iikoLiveStoreChanged(id){
  const field=document.getElementById('iikoDraft'+id),key=iikoLiveSavedStoreKey(id);
  if(key&&field){
    try{
      if(field.value)localStorage.setItem(key,field.value);
      else localStorage.removeItem(key);
    }catch(_e){}
  }
  if(typeof iikoDraftAutoCheck==='function')iikoDraftAutoCheck();
}
function iikoLiveRenderStores(){
  const options=iikoLiveState.stores.map(s=>'<option value="'+iikoDraftHtml(s.id)+'">'+
    iikoDraftHtml(s.name)+(s.code?' ('+iikoDraftHtml(s.code)+')':'')+'</option>').join('');
  for(const id of ['iikoDraftBKFrom','iikoDraftBKTo','iikoDraftPKFrom','iikoDraftPKTo']){
    const field=document.getElementById(id);
    if(!field)continue;
    const previous=String(field.value||''),key=iikoLiveSavedStoreKey(id.replace(/^iikoDraft/,''));
    let saved='';
    if(key)try{saved=String(localStorage.getItem(key)||'')}catch(_e){}
    field.innerHTML='<option value="">Выберите склад iiko</option>'+options;
    const selected=[previous,saved].find(value=>iikoLiveState.stores.some(store=>store.id===value));
    if(selected)field.value=selected;
  }
}
function iikoLiveSetCatalog(catalog){
  const map=new Map(),values=[],seenIds=new Set();
  for(const p of catalog||[]){
    const name=String(p.name||'').trim(),id=String(p.id||'').trim(),article=String(p.article||'').trim();
    if(!name||(!id&&!article))continue;
    if(!/^[0-9a-f-]{36}$/i.test(id))continue;
    if(seenIds.has(id))continue;
    seenIds.add(id);
    const item={name,id,article,type:String(p.type||p.productType||'').toUpperCase()},key=iikoDraftExact(name);
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(item);values.push(item);
  }
  iikoDraftState.catalog=map;
  iikoDraftState.catalogList=values;
  iikoDraftState.catalogCount=values.length;
}
async function iikoLiveConnect(){
  if(iikoLiveState.busy)return await iikoLiveState.pendingConnect;
  iikoLiveState.busy=true;
  iikoLiveState.pendingConnect=new Promise(resolve=>{iikoLiveState.resolveConnect=resolve});
  const btn=document.getElementById('iikoLiveConnectBtn');
  if(btn)btn.disabled=true;
  iikoLiveStatus('Подключаюсь к iikoServer, загружаю номенклатуру и склады…');
  try{
    const result=await iikoLiveCall('catalog');
    if(!result.catalog?.length||!result.stores?.length)throw Error('iiko не вернула номенклатуру или список складов');
    iikoLiveSetCatalog(result.catalog);
    iikoLiveState.stores=result.stores;
    iikoLiveState.mainDevice=planGuestStored().deviceId;
    iikoLiveState.connected=true;
    iikoLiveRenderStores();
    if(!iikoDraftState.mappingLoaded||iikoDraftState.mappingDevice!==iikoLiveState.mainDevice)
      await iikoDraftLoadMappings();
    if(!iikoDraftState.mappingLoaded)
      throw Error(iikoDraftState.mappingError||'Не удалось получить общие соответствия MAIN');
    iikoDraftAutoCheck();
    if(typeof transferLive!=='undefined'){
      transferLive.catalog=iikoDraftState.catalogList.filter(p=>transferUUID.test(String(p.id||'')));
      transferLive.catalogById=new Map(transferLive.catalog.map(p=>[p.id,p]));
      transferLive.stores=iikoLiveState.stores.filter(p=>transferUUID.test(String(p.id||'')));
      transferLive.connected=true;
      if(typeof productionDocuments!=='undefined'&&productionDocuments.length){
        // A transfer preview error must not disconnect the cooking-act flow.
        try{transferRender()}catch(error){console.warn('TRANSFER_PREVIEW_UNAVAILABLE',String(error?.message||error))}
      }
    }
    iikoLiveStatus('Подключение установлено. Получено '+iikoDraftState.catalogCount+
      ' позиций iiko и '+result.stores.length+' складов. Выберите склады БК и ПК. При несовпадениях подтвердите номенклатуру.');
  }catch(e){
    iikoLiveState.connected=false;
    iikoLiveState.mainDevice='';
    if(typeof transferLive!=='undefined')transferLive.connected=false;
    iikoLiveStatus('Не удалось подключить iiko: '+(e.message||e),true);
  }finally{
    iikoLiveState.busy=false;
    if(btn)btn.disabled=false;
    iikoLiveRefreshButtons();
    iikoLiveState.resolveConnect?.();
    iikoLiveState.resolveConnect=null;
    iikoLiveState.pendingConnect=null;
  }
}
// A cooking-act preview can request the live catalogue automatically (READ ONLY).
// No act is ever sent or posted without the administrator's separate action.
async function iikoLiveEnsureCatalog(){
 const pair=typeof planGuestStored==='function'?planGuestStored():null;
 if(!pair?.deviceId||!pair?.token)return;
 if(iikoLiveState.busy){await iikoLiveState.pendingConnect;return}
 if(iikoLiveState.connected&&iikoLiveState.mainDevice===pair.deviceId&&iikoDraftState.catalogCount){
   if(!iikoDraftState.mappingLoaded||iikoDraftState.mappingDevice!==pair.deviceId)
     await iikoDraftLoadMappings();
   iikoDraftAutoCheck();
   return;
 }
 await iikoLiveConnect();
}
function iikoLiveReceiptKey(doc,signature){
  return [doc.warehouseCode,doc.dateIncoming,signature].join('|');
}
function iikoLiveReadiness(which){
  if(iikoLiveState.busy)return 'Загружается справочник iiko.';
  if(!iikoLiveState.connected)return 'Не подключено к iiko. Нажмите «Подключиться к iiko».';
  if(!iikoDraftState.catalogCount)return 'Номенклатура iiko ещё не загружена.';
  if(!iikoDraftState.mappingLoaded)return iikoDraftState.mappingError||
    'Загружаются сохранённые соответствия MAIN.';
  const plan=typeof morningState!=='undefined'?morningState.result:null;
  if(!plan||plan.needsColumn||!Array.isArray(plan.documents)||plan.documents.length!==2)
    return 'Сначала сформируйте акты из плана за выбранную дату.';
  const from=iikoDraftStore(which,'from'),to=iikoDraftStore(which,'to');
  if(!from||!to)return 'Выберите для '+which+
    (!from?' склад списания сырья':'')+(!from&&!to?' и':'')+
    (!to?' склад выпуска':'')+'.';
  const doc=iikoDraftState.documents.find(x=>x.warehouseCode===which);
  if(!doc||!doc.items?.length)return 'Нет готовых строк. Проверьте дату и количества iiko.';
  const warehouse=which==='BK'?'Бухара кухня':'Правда кухня';
  const missing=iikoDraftState.mismatches.filter(x=>x.kitchen===warehouse);
  if(missing.length)return 'Не сопоставлено '+missing.length+' строк: '+
    missing.slice(0,3).map(x=>x.name).join('; ')+'. Исправьте соответствия ниже.';
  if(!iikoDraftState.readyByDoc?.[which])
    return 'Акт пока не готов. Проверьте предупреждения внизу блока.';
  const key=iikoLiveReceiptKey(doc,iikoDraftState.signature);
  if(iikoLiveState.submitted.has(key))return 'Этот вариант акта уже отправлен в текущем сеансе.';
  return 'Готов к отправке: '+doc.items.length+' позиций, '+
    Number(doc.items.reduce((sum,x)=>sum+Number(x.amount||0),0).toFixed(3))+
    ' шт. Статус NEW, без проведения.';
}
function iikoLiveRefreshButtons(){
  const prepared=iikoDraftState.documents.length===2&&iikoLiveState.connected;
  for(const which of ['BK','PK']){
    const btn=document.getElementById('iikoLiveSend'+which);
    if(!btn)continue;
    const doc=iikoDraftState.documents.find(x=>x.warehouseCode===which);
    const key=doc?iikoLiveReceiptKey(doc,iikoDraftState.signature):'';
    const enabled=!iikoLiveState.busy&&prepared&&doc&&iikoDraftState.readyByDoc?.[which]&&
      !iikoLiveState.submitted.has(key);
    btn.disabled=!enabled;
    const indicator=document.getElementById('iikoLiveReady'+which);
    if(indicator){
      indicator.textContent=iikoLiveReadiness(which);
      indicator.style.color=enabled?'#166534':'';
    }
  }
}
function iikoLiveRenderReceipts(){
  const el=document.getElementById('iikoLiveReceipts');if(!el)return;
  el.innerHTML=iikoLiveState.receipts.map(x=>
    '<div><b>'+iikoDraftHtml(x.warehouseCode)+' · '+iikoDraftHtml(x.date)+'</b> — '+
    (x.ok?'iiko приняла акт NEW':'Ошибка или результат неизвестен')+
    (x.number?', номер: '+iikoDraftHtml(x.number):'')+
    (x.error?', '+iikoDraftHtml(x.error):'')+'</div>').join('');
}
async function iikoLiveSend(which){
  if(iikoLiveState.busy)return;
  if(!iikoLiveState.connected){iikoLiveStatus('Сначала загрузите справочник и склады прямо из iiko.',true);return}
  // Always rebuild using current plan, mappings, quantities and warehouse selections.
  const result=iikoDraftCheck();
  if(!iikoDraftState.readyByDoc?.[which]){
    iikoLiveStatus('Акт '+which+': '+iikoLiveReadiness(which)+' Отправка не выполнена.',true);
    return;
  }
  const doc=iikoDraftState.documents.find(x=>x.warehouseCode===which);
  if(!doc){iikoLiveStatus('Не найден акт '+which,true);return}
  const key=iikoLiveReceiptKey(doc,iikoDraftState.signature);
  if(iikoLiveState.submitted.has(key)){iikoLiveStatus('Этот вариант акта уже отправлен в текущем сеансе.',true);return}
  const warehouses=iikoLiveState.stores;
  const from=warehouses.find(s=>s.id===doc.storeFrom),to=warehouses.find(s=>s.id===doc.storeTo);
  if(!from||!to){iikoLiveStatus('Выберите склады из загруженного справочника iiko.',true);return}
  const date=doc.dateIncoming.slice(0,10);
  const message='Создать РЕАЛЬНЫЙ НЕПРОВЕДЁННЫЙ акт '+which+' в iiko за '+date+
    '?\nПозиций: '+doc.items.length+
    '.\nСписание: '+from.name+'. Выпуск: '+to.name+
    '.\nСтатус: NEW, проведение отключено. Номер не передаётся. Повторный запрос может создать дубль.';
  if(!window.confirm(message))return;
  iikoLiveState.busy=true;iikoLiveRefreshButtons();
  iikoLiveStatus('Отправляю акт '+which+' в iiko со статусом NEW, без номера и проведения…');
  try{
    const r=await iikoLiveCall('upload',{document:doc});
    iikoLiveState.submitted.add(key);
    iikoLiveState.receipts.unshift({warehouseCode:which,date,ok:true,number:r.number||'',error:''});
    iikoLiveStatus('iiko приняла акт '+which+' за '+date+' (NEW, не проведён). '+
      (r.number?'Номер: '+r.number+'.':'Номер в ответе не указан.')+
      ' Проверьте документ в iiko перед отправкой следующего.');
  }catch(e){
    const error=String(e.message||e);
    iikoLiveState.receipts.unshift({warehouseCode:which,date,ok:false,number:'',error});
    iikoLiveStatus('Акт '+which+': '+error+' Автоматическая повторная отправка отключена.',true);
  }finally{iikoLiveState.busy=false;iikoLiveRenderReceipts();iikoLiveRefreshButtons()}
}
document.addEventListener('DOMContentLoaded',()=>iikoLiveRefreshButtons());
