/* Production draft upload to the existing, privately configured iikoServer.
   Each click sends ONE NEW unposted act. No automatic retries or document-number lookups. */
const IIKO_LIVE_ENDPOINT='https://rgluzdxikpagugpmusbp.supabase.co/functions/v1/stolovaya-iiko-pomogator-drafts';
const iikoLiveState={busy:false,pendingConnect:null,resolveConnect:null,stores:[],connected:false,mainDevice:'',receipts:[],submitted:new Set(),catalogIsSubset:false,catalogScopeKeys:new Set(),lastCatalogError:''};
function iikoLiveStatus(text,isError=false){
  const el=document.getElementById('iikoLiveStatus');
  if(el){el.textContent=text;el.style.color=isError?'#b42318':''}
  // The cooking preview is above the iiko controls: show live connection
  // progress beside the 39 rows rather than leaving "0 checked" unexplained.
  const preview=document.getElementById('morningCatalogConnectionStatus');
  if(preview){preview.textContent=text;preview.style.color=isError?'#b42318':'#475467'}
}
// The paired MAIN code is the only credential needed for this guest workflow.
// The server validates this 32-character secret on EVERY catalog/upload request.
// Read-only catalogue requests can be retried if a proxy/browser supplies an
// incomplete or non-JSON body. NEVER retry a document upload: it may have
// created a document even when the response cannot be read.
// Read-only catalogue transport: small pages via POST. The upload action
// always uses its original single request, never a fallback or automatic retry.
function iikoLiveReadViaXHR(action,extra,main,timeoutMs=60000,endpoint=IIKO_LIVE_ENDPOINT){
  return new Promise((resolve,reject)=>{
    if(typeof XMLHttpRequest==='undefined'){
      reject(Error('Резервный HTTP-транспорт недоступен в этом браузере.'));
      return;
    }
    const xhr=new XMLHttpRequest();
    xhr.open('POST',endpoint,true);
    // The guest relay is accessed through the existing authenticated POM
    // project. Never send these credentials to an arbitrary endpoint.
    if(endpoint===((typeof planGuestApi==='string')?planGuestApi:null)&&
       typeof SUPABASE_KEY==='string')xhr.setRequestHeader('apikey',SUPABASE_KEY);
    if(typeof planGuestBackupApi==='string'&&endpoint===planGuestBackupApi&&typeof planGuestBackupKey==='string')xhr.setRequestHeader('apikey',planGuestBackupKey);
    xhr.timeout=Math.max(1000,Math.min(90000,Number(timeoutMs)||60000));
    xhr.responseType='text';
    xhr.setRequestHeader('Content-Type','application/json');
    xhr.setRequestHeader('Accept','application/json');
    xhr.setRequestHeader('x-device-id',main.deviceId);
    xhr.setRequestHeader('x-browser-token',main.token);
    xhr.onload=()=>{
      let result;
      try{result=JSON.parse(String(xhr.responseText||'').replace(/^\uFEFF/,'').trim())}
      catch(e){
        reject(Error('Резервный запрос получил повреждённый JSON (HTTP '+
          xhr.status+', размер '+String(xhr.responseText||'').length+').'));
        return;
      }
      if(!result||!result.ok||xhr.status<200||xhr.status>=300){
        reject(Error(result?.error||'Резервный запрос iiko вернул HTTP '+xhr.status));
        return;
      }
      resolve(result);
    };
    xhr.onerror=()=>reject(Error('Резервное соединение с iiko прервано.'));
    xhr.ontimeout=()=>reject(Error('Резервное соединение с iiko превысило время ожидания.'));
    xhr.onabort=()=>reject(Error('Резервное соединение с iiko отменено.'));
    try{xhr.send(JSON.stringify({action,...extra}))}
    catch(e){reject(Error('Не удалось запустить резервный запрос: '+String(e?.message||e)))}
  });
}
async function iikoLiveCall(action,extra={},readTimeoutMs=60000){
  const main=typeof planGuestStored==='function'?planGuestStored():null;
  if(!main?.deviceId||!/^[0-9a-f]{32}$/i.test(String(main.token||'')))
    throw Error('На этом браузере нет действующего разрешения на обмен с iiko. Обратитесь к администратору.');
  const readonly=action==='catalog'||action==='catalog_page';
  // Catalog page XHR has already failed before this fetch fallback.
  // Retrying the same slow browser stream again causes prolonged hangs.
  const attempts=action==='catalog_page'?1:readonly?2:1;
  for(let attempt=0;attempt<attempts;attempt++){
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),readonly?Math.max(1000,Math.min(60000,readTimeoutMs)):90000);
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
        if(readonly&&action!=='catalog_page'){
          try{return await iikoLiveReadViaXHR(action,extra,main)}
          catch(x){
            const error=new Error('Не удалось получить тело ответа iiko (HTTP '+
              response.status+'); резервный способ тоже не сработал: '+
              String(x?.message||x));
            error.catalogRetryable=true;
            throw error;
          }
        }
        throw Error(readonly?
          'Не удалось прочитать часть справочника iiko (HTTP '+response.status+').':
          'Результат отправки в iiko не подтверждён: ошибка чтения HTTP '+
          response.status+'. Проверьте документ в iiko до повторной попытки.');
      }
      let result;
      try{
        result=JSON.parse(raw.replace(/^\uFEFF/,'').trim());
      }catch(e){
        const error=new Error('iiko вернула нечитаемый JSON (HTTP '+
          response.status+', тип '+contentType+', размер '+raw.length+').');
        if(readonly&&action!=='catalog_page'){
          try{return await iikoLiveReadViaXHR(action,extra,main)}
          catch(x){error.message+=' Резервный запрос: '+String(x?.message||x)}
        }
        error.catalogRetryable=readonly;
        throw error;
      }
      if(!result||typeof result!=='object'||!result.ok){
        throw Error(result?.error||'Ошибка соединения с сервером iiko (HTTP '+response.status+')');
      }
      if(!response.ok)
        throw Error(result.error||'Сервер подключения iiko вернул HTTP '+response.status);
      return result;
    }catch(e){
      if(e?.name==='AbortError'){
        const error=new Error(readonly?'Превышено время ожидания части справочника iiko.':
          'Результат отправки неизвестен: истекло время ожидания. Проверьте акт в iiko перед повтором.');
        error.catalogRetryable=readonly;
        e=error;
      }
      if(readonly&&attempt+1<attempts&&(e?.catalogRetryable||e instanceof TypeError)){
        iikoLiveStatus('Ошибка чтения справочника. Повторяю только запрос чтения…');
        await new Promise(resolve=>setTimeout(resolve,500));
        continue;
      }
      throw e;
    }finally{clearTimeout(timeout)}
  }
  throw Error('Не удалось получить справочник iiko.');
}
// First try small pages instead of a single 39.8 KB HTTP response.
// Check counts, offsets and unique IDs. An incomplete catalogue must never
// be treated as ready for sending cooking acts or transfers.
// Prefer ONE read-only XHR for the 40 KB iiko catalogue: this browser was
// spending ~20-25 seconds between successive fetch() body reads despite the
// server answering in 1-2 seconds. XMLHttpRequest bypasses that stream path.
// Fall back to smaller validated XHR pages only when the full XHR fails.
// No fallback, duplication or retry is EVER applied to document uploads.
// Keep the catalogue scope tied to names in both modules. Transfer and
// cooking-act dates can differ, so their available items must not be confused.
function iikoLiveCurrentSourceKeys(){
  const keys=new Set();
  if(typeof iikoDraftSourceKey!=='function')return keys;
  const collect=docs=>{
    for(const doc of Array.isArray(docs)?docs:[]){
      for(const item of doc?.items||[]){
        if(!(Number(item.quantity)>0))continue;
        const key=iikoDraftSourceKey(item.name);
        if(key)keys.add(key);
      }
    }
  };
  if(typeof productionDocuments!=='undefined')collect(productionDocuments);
  if(typeof morningState!=='undefined')collect(morningState.result?.documents);
  if(typeof customerInvoiceSourceKeys==='function')for(const key of customerInvoiceSourceKeys())keys.add(key);
  return keys;
}
async function iikoLiveGetCatalog(){
  const main=typeof planGuestStored==='function'?planGuestStored():null;
  if(!main?.deviceId||!/^[0-9a-f]{32}$/i.test(String(main.token||'')))
    throw Error('На этом браузере нет действующего разрешения на обмен с iiko. Обратитесь к администратору.');
  const validFull=(result)=>{
    if(!Array.isArray(result?.catalog)||!result.catalog.length||
       !Array.isArray(result?.stores)||!result.stores.length)
      throw Error('Неполный список складов или номенклатуры iiko.');
    if(result.count!==undefined&&Number(result.count)!==result.catalog.length)
      throw Error('Ответ iiko содержит неполное количество номенклатуры.');
    const ids=new Set();
    for(const product of result.catalog){
      if(!product?.id||ids.has(product.id))
        throw Error('В справочнике iiko найден повторяющийся или пустой ID.');
      ids.add(product.id);
    }
    return result;
  };
  // Transfers: the worker's Yandex Browser reads HTTP 200 headers from the
  // iiko domain, but cannot reliably read the body. Prefer a short response
  // through the Pomogator project, which already serves saved correspondences.
  // The relay verifies the MAIN token and the current LIVE iiko catalogue,
  // then returns ONLY IDs used by the current Excel + plausible name matches.
  const catalogueDeadline=Date.now()+900000; // 15 minutes for all read channels together
  const remainingTime=()=>Math.max(0,catalogueDeadline-Date.now());
  const sourceKeys=iikoLiveCurrentSourceKeys();
  if(sourceKeys.size&&typeof planGuestApi==='string'){
    // Start with tiny responses: server logs show successful fast requests,
    // but some browsers fail to receive larger response bodies. Retry only
    // individual READ requests, never the document submission.
    const source_keys=[...sourceKeys],max=20000,limit=6;
    const deadline=Math.min(catalogueDeadline,Date.now()+600000);
    const pageRead=async(offset)=>{
      const extra={source_keys,page:true,offset,limit};
      let lastError;
      for(let attempt=0;attempt<3;attempt++){
        const remaining=deadline-Date.now();
        if(remaining<1000)throw Error('Истекло время проверки через Помогатор');
        try{
          if(attempt!==1){
            return await iikoLiveReadViaXHR('iiko_catalog_bridge',extra,main,
              Math.min(60000,remaining),attempt===2&&typeof planGuestBackupApi==='string'?planGuestBackupApi:planGuestApi);
          }
          const ac=new AbortController();
          const timer=setTimeout(()=>ac.abort(),Math.min(60000,remaining));
          try{
            const headers={'Content-Type':'application/json','Accept':'application/json',
              'x-device-id':main.deviceId,'x-browser-token':main.token};
            if(typeof SUPABASE_KEY==='string')headers.apikey=SUPABASE_KEY;
            const response=await fetch(planGuestApi,{method:'POST',cache:'no-store',
              headers,body:JSON.stringify({action:'iiko_catalog_bridge',...extra}),signal:ac.signal});
            const data=await response.json();
            if(!response.ok||!data?.ok)throw Error(data?.error||'HTTP '+response.status);
            return data;
          }finally{clearTimeout(timer)}
        }catch(error){lastError=error}
      }
      throw Error('Не получена часть '+(Math.floor(offset/limit)+1)+': '+String(lastError?.message||lastError));
    };
    try{
      iikoLiveStatus('Проверяю блюда Excel через Помогатор небольшими частями…');
      const first=await pageRead(0);
      const total=first.total;
      if(!Number.isSafeInteger(total)||total<1||total>max||
         !Array.isArray(first.stores)||!first.stores.length)
        throw Error('Не получено количество блюд или склады iiko');
      const stores=first.stores.map(row=>{
        if(!Array.isArray(row)||row.length!==3||!row[0])throw Error('Некорректная запись склада');
        return {id:row[0],name:row[1],code:row[2]};
      });
      const pages=[],ids=new Set();
      const append=(page,offset)=>{
        if(page.format!=='rows-v1'||page.total!==total||page.offset!==offset||
           !Array.isArray(page.catalog)||page.catalog.length!==Math.min(limit,total-offset))
          throw Error('Неполная или неверная часть справочника iiko');
        for(const row of page.catalog){
          if(!Array.isArray(row)||row.length!==4||!row[0]||ids.has(row[0]))
            throw Error('Пустой или повторяющийся ID блюда');
          ids.add(row[0]);pages.push({id:row[0],name:row[1],article:row[2],type:row[3]});
        }
      };
      append(first,0);
      // A stalled page no longer discards successful neighbouring pages.
      // Limit concurrency to three read-only requests.
      for(let offset=limit;offset<total;offset+=limit*3){
        const offsets=[offset,offset+limit,offset+limit*2].filter(n=>n<total);
        const batch=await Promise.all(offsets.map(pageRead));
        batch.forEach((page,i)=>append(page,offsets[i]));
        iikoLiveStatus('Через Помогатор проверено '+pages.length+' из '+total+' блюд iiko…');
      }
      if(pages.length!==total)throw Error('Справочник получен не полностью');
      return validFull({ok:true,source:'iikoServer/pomogator-bridge',
        catalog:pages,stores,count:total});
    }catch(error){
      iikoLiveStatus('Проверка через Помогатор: '+String(error?.message||error)+
        '. Проверяю резервный прямой канал…');
    }
  }
  // Primary path: one compact response with all IDs, names, articles, types
  // and stores. It avoids the second page that times out in Yandex Browser.
  // Validate the entire result before exposing any item to sending logic.
  iikoLiveStatus('Получаю компактный справочник iiko одним запросом…');
  let compactError=null;
  try{
    if(remainingTime()<1000)throw Error('Истёк общий лимит загрузки справочника (15 минут)');
    const compact=await iikoLiveReadViaXHR('catalog_compact',{},main,Math.min(60000,remainingTime()));
    if(compact.format!=='rows-v1'||!Array.isArray(compact.catalog)||
       !Array.isArray(compact.stores))
      throw Error('Неверный формат компактного справочника iiko.');
    const expanded={
      ok:true,source:'iikoServer/compact',count:compact.count,
      catalog:compact.catalog.map(row=>{
        if(!Array.isArray(row)||row.length!==4)
          throw Error('Некорректная строка номенклатуры iiko.');
        return {id:row[0],name:row[1],article:row[2],type:row[3]};
      }),
      stores:compact.stores.map(row=>{
        if(!Array.isArray(row)||row.length!==3)
          throw Error('Некорректная строка склада iiko.');
        return {id:row[0],name:row[1],code:row[2]};
      })
    };
    return validFull(expanded);
  }catch(error){
    compactError=String(error?.message||error);
    iikoLiveStatus('Компактный справочник не получен ('+compactError+
      '). Пробую резервный запрос…');
  }
  let fullError=null;
  try{
    // One fast request with a hard browser timeout, instead of many long
    // fetch() reads. The full response is read-only and can be retried safely.
    if(remainingTime()<1000)throw Error('Истёк общий лимит загрузки справочника (15 минут)');
    return validFull(await iikoLiveReadViaXHR('catalog',{},main,Math.min(60000,remainingTime())));
  }catch(error){
    fullError=String(error?.message||error);
    iikoLiveStatus('Полный справочник не прочитан ('+fullError+
      '). Перехожу на небольшие части…');
  }
  // Bound the entire read-only fallback. If the browser/network keeps
  // dropping responses, stop with an actionable error instead of spinning.
  const deadline=catalogueDeadline;
  const limit=120,maximum=20000,stores=[];
  const products=[],ids=new Set();
  let total=null;
  for(let offset=0;offset<maximum;offset+=limit){
    if(Date.now()>=deadline)
      throw Error('Превышено время проверки справочника iiko. Попробуйте обновить подключение. Записи в iiko не менялись.');
    let page;
    try{
      // XHR first avoids the delayed fetch Response.text() stream. Only on
      // XHR failure do we use the pre-existing fetch-based read-only fallback.
      page=await iikoLiveReadViaXHR('catalog_page',{offset,limit},main,
        Math.min(60000,Math.max(1000,deadline-Date.now())));
    }catch(xhrError){
      try{
        if(Date.now()>=deadline)
          throw Error('Время ожидания справочника истекло.');
        page=await iikoLiveCall('catalog_page',{offset,limit},Math.max(1000,deadline-Date.now()));
      }catch(fetchError){
        // Retry only this read-only page, retaining all validated earlier pages.
        // Never repeat an iiko document submission.
        iikoLiveStatus('Повторяю часть '+Math.floor(offset/limit+1)+' справочника. Уже получено '+products.length+' позиций…');
        try{
          if(Date.now()>=deadline)throw Error('Общий лимит ожидания истёк');
          page=await iikoLiveReadViaXHR('catalog_page',{offset,limit},main,
            Math.min(60000,Math.max(1000,deadline-Date.now())));
        }catch(lastError){
          throw Error('Не удалось получить часть '+Math.floor(offset/limit+1)+
            ' справочника iiko после трёх попыток. '+String(lastError?.message||lastError)+'.');
        }
      }
    }
    // Compatibility with local fixtures serving the older full response.
    if(offset===0&&page.total===undefined&&Array.isArray(page.catalog)&&Array.isArray(page.stores))
      return validFull(page);
    if(!Number.isSafeInteger(page.total)||page.total<0||page.total>maximum||
       page.offset!==offset||!Array.isArray(page.catalog))
      throw Error('Сервер вернул неполную или неверно упорядоченную часть справочника.');
    if(total!==null&&page.total!==total)
      throw Error('Справочник iiko изменился во время загрузки. Повторите проверку.');
    total=page.total;
    if(offset===0){
      if(!Array.isArray(page.stores)||!page.stores.length)
        throw Error('В первой части справочника не найдены склады iiko.');
      stores.push(...page.stores);
    }
    if(!page.catalog.length&&offset<total)
      throw Error('Сервер вернул пустую часть справочника iiko.');
    for(const product of page.catalog){
      if(!product?.id||ids.has(product.id))
        throw Error('Повторяющийся или пустой ID в частях справочника iiko.');
      ids.add(product.id);products.push(product);
    }
    if(products.length>total)
      throw Error('Получено больше позиций, чем указано в справочнике iiko.');
    if(products.length===total){
      if(!products.length)throw Error('Справочник iiko пуст.');
      return {ok:true,catalog:products,stores,count:products.length,source:'iikoServer/pages'};
    }
    iikoLiveStatus('Справочник iiko: загружено '+products.length+
      ' из '+total+' позиций…');
  }
  throw Error('Не удалось завершить загрузку справочника iiko ('+products.length+
    '/'+(total||'неизвестно')+').');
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
    // Capture exact dish scope BEFORE the asynchronous request. A cooking
    // date change during loading must trigger a new scoped check, not be
    // incorrectly marked as included in the old response.
    const requestScope=iikoLiveCurrentSourceKeys();
    const result=await iikoLiveGetCatalog();
    iikoLiveState.lastCatalogError='';
    if(!result.catalog?.length||!result.stores?.length)throw Error('iiko не вернула номенклатуру или список складов');
    iikoLiveSetCatalog(result.catalog);
    iikoLiveState.stores=result.stores;
    iikoLiveState.mainDevice=planGuestStored().deviceId;
    iikoLiveState.catalogIsSubset=result.source==='iikoServer/pomogator-bridge';
    iikoLiveState.catalogScopeKeys=requestScope;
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
    iikoLiveState.lastCatalogError=String(e?.message||e);
    if(typeof transferLive!=='undefined')transferLive.connected=false;
    iikoLiveStatus('Не удалось подключить iiko: '+(e.message||e),true);
  }finally{
    iikoLiveState.busy=false;
    if(btn)btn.disabled=false;
    if(typeof morningRefreshMatchLabels==='function')morningRefreshMatchLabels();
    iikoLiveRefreshButtons();
    iikoLiveState.resolveConnect?.();
    iikoLiveState.resolveConnect=null;
    iikoLiveState.pendingConnect=null;
  }
}
// A cooking-act preview can request the live catalogue automatically (READ ONLY).
// No act is ever sent or posted without the administrator's separate action.
async function iikoLiveEnsureCatalog(){
 if(typeof currentWorkbookApplying!=='undefined'&&currentWorkbookApplying)return;
 const pair=typeof planGuestStored==='function'?planGuestStored():null;
 if(!pair?.deviceId||!/^[a-f0-9]{32}$/i.test(String(pair?.token||''))){
   const explanation='На этом браузере нет сохранённого разрешения на обмен с iiko. Excel можно читать и формировать без подключения. Для сверки и отправки документов доступ должен быть настроен администратором.';
   iikoLiveState.lastCatalogError=explanation;
   iikoLiveStatus(explanation,true);
   if(typeof morningRefreshMatchLabels==='function')morningRefreshMatchLabels();
   return;
 }
 if(iikoLiveState.busy){
   await iikoLiveState.pendingConnect;
   // A concurrent attempt already checked the same connection. Never start
   // a second full chain immediately after a failed attempt.
   if(!iikoLiveState.connected){
     if(typeof morningRefreshMatchLabels==='function')morningRefreshMatchLabels();
     return;
   }
 }
 if(iikoLiveState.connected&&iikoLiveState.mainDevice===pair.deviceId&&iikoDraftState.catalogCount){
   const missingScope=iikoLiveState.catalogIsSubset&&
     [...iikoLiveCurrentSourceKeys()].some(key=>!iikoLiveState.catalogScopeKeys.has(key));
   if(!missingScope){
     if(!iikoDraftState.mappingLoaded||iikoDraftState.mappingDevice!==pair.deviceId)
       await iikoDraftLoadMappings();
     iikoDraftAutoCheck();
     return;
   }
   iikoLiveStatus('В Excel появились новые блюда. Проверяю их в iiko…');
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
// Production writes use the authenticated Pomogator relay. PostgreSQL
// reserves the act fingerprint before the single upstream iiko POST, so
// uncertain network outcomes cannot create automatic duplicates.
function iikoLiveUploadViaRelay(doc){
 const pair=typeof planGuestStored==='function'?planGuestStored():null;
 if(!pair?.deviceId||!/^[0-9a-f]{32}$/i.test(String(pair.token||''))||
    typeof planGuestApi!=='string'||typeof SUPABASE_KEY!=='string')
   return Promise.reject(Error('На этом браузере не настроено разрешение на отправку в iiko.'));
 return new Promise((resolve,reject)=>{
   if(typeof XMLHttpRequest==='undefined'){
     reject(Error('Браузер не поддерживает отправку через сервер Помогатора.'));return;
   }
   const xhr=new XMLHttpRequest();
   xhr.open('POST',planGuestApi,true);
   xhr.timeout=105000;
   xhr.responseType='text';
   xhr.setRequestHeader('Content-Type','application/json');
   xhr.setRequestHeader('Accept','application/json');
   xhr.setRequestHeader('apikey',SUPABASE_KEY);
   xhr.setRequestHeader('x-device-id',pair.deviceId);
   xhr.setRequestHeader('x-browser-token',pair.token);
   xhr.onload=()=>{
     let result;
     try{result=JSON.parse(String(xhr.responseText||'').trim())}
     catch(e){
       reject(Error('Сервер отправки не вернул читаемый ответ. Результат неизвестен — проверьте документ в iiko.'));
       return;
     }
     if(!result?.ok||!result?.accepted||xhr.status<200||xhr.status>=300){
       reject(Error(result?.error||'Акт не подтверждён сервером Помогатора. Проверяйте iiko перед любой повторной попыткой.'));
       return;
     }
     resolve(result);
   };
   xhr.onerror=()=>reject(Error('Соединение с сервером Помогатора прервалось. Результат НЕИЗВЕСТЕН; повторно не отправляйте акт.'));
   xhr.ontimeout=()=>reject(Error('Время ожидания отправки истекло. Результат НЕИЗВЕСТЕН; проверьте акт в iiko.'));
   xhr.onabort=()=>reject(Error('Соединение отменено. Результат отправки неизвестен; проверьте документ в iiko.'));
   try{xhr.send(JSON.stringify({action:'iiko_production_upload',document:doc}))}
   catch(e){reject(Error('Не удалось передать запрос отправки: '+String(e?.message||e)))}
 });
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
  iikoLiveStatus('Отправляю акт '+which+' через сервер Помогатора (NEW, без номера и проведения)…');
  try{
    const r=await iikoLiveUploadViaRelay(doc);
    iikoLiveState.submitted.add(key);
    iikoLiveState.receipts.unshift({warehouseCode:which,date,ok:true,number:r.number||'',error:''});
    iikoLiveStatus('iiko приняла акт '+which+' за '+date+' (NEW, не проведён). '+
      (r.number?'Номер: '+r.number+'.':'Номер в ответе не указан.')+
      ' Проверьте документ в iiko перед отправкой следующего.');
  }catch(e){
    // Once requested, an upstream write may have succeeded even when the
    // response is lost. No further send of this act in this browser session.
    // The durable server fingerprint also blocks retries after page reload.
    iikoLiveState.submitted.add(key);
    const error=String(e.message||e);
    iikoLiveState.receipts.unshift({warehouseCode:which,date,ok:false,number:'',error});
    iikoLiveStatus('Акт '+which+': '+error+' Автоматическая повторная отправка отключена.',true);
  }finally{iikoLiveState.busy=false;iikoLiveRenderReceipts();iikoLiveRefreshButtons()}
}
document.addEventListener('DOMContentLoaded',()=>iikoLiveRefreshButtons());
