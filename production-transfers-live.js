/* Transfer-only UI and iikoServer NEW internal transfer submission.
   Cooking acts, their data and their API remain untouched. */
const TRANSFER_ENDPOINT='https://rgluzdxikpagugpmusbp.supabase.co/functions/v1/stolovaya-iiko-pomogator-transfers';
const transferLive={connected:false,busy:false,stores:[],catalog:[],catalogById:new Map(),catalogByName:new Map(),
 mapped:new Map(),warehouse:new Map(),sending:new Set(),locks:new Set(),receipts:new Map(),sig:'',mappingEntries:[],editKeys:new Set(),mappingQueries:new Map(),savedRows:[]};
const transferEscape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const transferNorm=v=>String(v??'').toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim();
const transferPrefix=v=>String(v??'').split(/[（(]/,1)[0].trim();
const transferUUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function transferStatus(message,bad=false){
 const e=document.getElementById('prodLiveStatus');
 if(e){e.textContent=message;e.style.color=bad?'#b42318':''}
}
function transferSignature(){
 const origin=typeof productionFileName!=='undefined'?productionFileName:'';
 const sheet=typeof productionSheetName!=='undefined'?productionSheetName:'';
 const docs=typeof productionDocuments!=='undefined'?productionDocuments:[];
 const text=JSON.stringify({origin,sheet,docs});
 let hash=2166136261;
 for(let i=0;i<text.length;i++){hash^=text.charCodeAt(i);hash=Math.imul(hash,16777619)}
 return (hash>>>0).toString(16);
}
function transferHash(text){
 let h=2166136261;
 for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619)}
 return (h>>>0).toString(16).padStart(8,'0');
}
function transferLockKey(doc,i){
 const device=typeof planGuestStored==='function'?planGuestStored().deviceId:'';
 // Stable per-document identity: opening the SAME Excel by another button
 // or filename must never reactivate an already confirmed transfer.
 const ref=document.getElementById('prodDocDate')?.value||'';
 const date=typeof productionSheetISO==='function'?
   productionSheetISO(doc.date,ref)||String(doc.date||''):String(doc.date||'');
 const items=transferAllItems(doc).map(x=>({
   name:transferNorm(x.name),weight:transferNorm(x.weight),
   quantity:Number(x.quantity)
 })).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 const identity=transferHash(JSON.stringify({date,from:doc.source,to:doc.target,items}));
 const key='pomogator-transfer-once:v2:'+device+':'+identity;
 // Preserve earlier sent/uncertain results from the old filename-based keys.
 const legacy='pomogator-transfer-once:'+device+':'+transferLive.sig+':'+i+':'+doc.source+':'+doc.target;
 const old=localStorage.getItem(legacy);
 if(old&&!localStorage.getItem(key))localStorage.setItem(key,old);
 return key;
}
function transferDate(){
 const input=document.getElementById('prodDocDate');
 const value=String(input?.value||'');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('Выберите дату перемещений');
 const day=typeof productionSheetISO==='function'?productionSheetISO(productionSheetName,value):'';
 if(day!==value)throw Error('Дата документа и день Excel должны совпадать. Выберите день заново.');
 return value+'T16:00:00';
}
function transferAllItems(doc){
 return (doc?.items||[]).filter(x=>Number(x.quantity)>0);
}
// Sum plan flavours mapped to the same iiko SKU without losing the source rows.
// A weight/volume mismatch is not automatically combined.
function transferUploadLines(doc,di){
 const lines=[],grouped=new Map(),errors=[];let merged=0;
 for(const [index,item] of transferAllItems(doc).entries()){
   const product=transferFindProduct(item,di,index);
   if(!product?.id){errors.push('Не сопоставлено: '+item.name);continue}
   const amount=Number(item.quantity),weight=transferNorm(item.weight);
   if(!Number.isFinite(amount)||amount<=0){errors.push('Некорректное количество: '+item.name);continue}
   const previous=grouped.get(product.id);
   if(previous){
     if(previous.weight!==weight){
       errors.push('Разный вес/объём одного товара iiko: '+previous.sourceName+' и '+item.name);
       continue;
     }
     previous.line.amount=Number((previous.line.amount+amount).toFixed(6));
     merged++;
   }else{
     const line={productId:product.id,amount};
     grouped.set(product.id,{weight,sourceName:item.name,line});
     lines.push(line);
   }
 }
 if(!lines.length)errors.push('Нет сопоставленных товаров для отправки');
 if(lines.length>250)errors.push('В перемещении больше 250 позиций');
 for(const line of lines)if(!Number.isFinite(line.amount)||line.amount<=0||line.amount>50000)
   errors.push('Количество товара превышает 50000: '+line.productId);
 return {items:lines,merged,errors};
}
function transferFindProduct(item,di,li){
 if(typeof iikoDraftResolveProduct!=='function')return null;
 const result=iikoDraftResolveProduct(item);
 const id=String(result.product?.id||'');
 return id?(transferLive.catalogById.get(id)||iikoDraftState.catalogList.find(p=>p.id===id)||null):null;
}
function transferMatchCandidates(query,allTypes=false){
 const source=typeof iikoDraftState!=='undefined'?iikoDraftState.catalogList:[];
 const score=typeof iikoDraftChoiceScore==='function'?iikoDraftChoiceScore:()=>0;
 return source.filter(p=>allTypes||!p.type||['DISH','PREPARED'].includes(String(p.type).toUpperCase()))
   .map(p=>({p,rank:score(p,query)})).filter(x=>x.rank>0)
   .sort((a,b)=>b.rank-a.rank||a.p.name.localeCompare(b.p.name,'ru'))
   .slice(0,30).map(x=>x.p);
}
// One list of unique source names for ALL transfer documents. It shares the
// cooking-act resolver and the same persistent MAIN mapping rows.
function transferMappingEntries(){
 const entries=new Map();
 for(const doc of typeof productionDocuments!=='undefined'?productionDocuments:[]){
   for(const item of transferAllItems(doc)){
     const key=iikoDraftSourceKey(item.name);
     if(!key||entries.has(key))continue;
     const resolved=iikoDraftResolveProduct(item);
     entries.set(key,{key,name:item.name,product:resolved.product||null,
       source:resolved.source||'',reason:resolved.error||''});
   }
 }
 return [...entries.values()].sort((a,b)=>
   Number(Boolean(a.product))-Number(Boolean(b.product))||
   a.name.localeCompare(b.name,'ru'));
}
function transferMappingCard(entry,index){
 const search=transferLive.mappingQueries.get(entry.key)||iikoDraftPrefix(entry.name);
 const allTypes=false;
 const picker=transferMatchCandidates(search,allTypes);
 const open=!entry.product||transferLive.editKeys.has(entry.key);
 return '<div class="iiko-mapping-card" id="transferMappingEntry-'+index+'">'+
   '<div><b>'+transferEscape(entry.name)+'</b></div>'+
   '<div class="muted">До скобок: '+transferEscape(entry.key)+'</div>'+
   (entry.product?
     '<div>Сопоставлено с iiko: <b>'+transferEscape(entry.product.name)+'</b>'+
     (entry.source==='saved'?' (запомнено в MAIN)':' (по названию)')+'</div>':
     '<div class="muted">'+transferEscape(entry.reason||'Не сопоставлено')+'</div>')+
   '<div id="transferMappingControls-'+index+'"'+(open?'':' hidden')+'>'+
   '<input type="search" id="transferSearch-'+index+'" value="'+transferEscape(search)+
      '" placeholder="Введите название или артикул" oninput="transferFilterProduct('+index+')">'+
   '<label style="display:flex;align-items:center;gap:8px;font-size:14px">'+
    '<input type="checkbox" id="transferAllTypes-'+index+
    '" style="width:16px;min-width:16px;max-width:16px;height:16px" onchange="transferFilterProduct('+index+')">'+
    'Все типы номенклатуры (не только блюда)</label>'+
   '<select id="transferProduct-'+index+'">'+
      '<option value="">Выберите блюдо iiko</option>'+
      picker.map(p=>'<option value="'+transferEscape(p.id)+'">'+transferEscape(p.name)+
        (p.article?' · '+transferEscape(p.article):'')+
        (p.type?' · '+transferEscape(p.type):'')+'</option>').join('')+
    '</select>'+
   '<small class="muted" id="transferChoiceNote-'+index+'">'+
     (picker.length?'Найдено '+picker.length+' подходящих позиций. Выберите правильную.':
       'Совпадений не найдено — уточните название или выберите «Все типы».')+
   '</small>'+
   '<button type="button" onclick="transferSaveMapping('+index+')">Подтвердить и запомнить</button></div>'+
   (entry.product&&!open?'<button class="transfer-map-button" type="button" onclick="transferEditMapping('+index+')">Изменить соответствие</button>':'')+
 '</div>';
}
// An unresolved network request is NOT missing correspondences.
// Do not display matching counts or editing controls until both the MAIN
// mapping list and the live iiko catalogue have been verified.
function transferMappingReady(){
 const pair=typeof planGuestStored==='function'?planGuestStored():null;
 return Boolean(pair?.deviceId&&transferLive.connected&&!transferLive.busy&&
   typeof iikoDraftState!=='undefined'&&iikoDraftState.mappingLoaded&&
   !iikoDraftState.mappingLoading&&iikoDraftState.mappingDevice===pair.deviceId&&
   iikoDraftState.catalogCount>0&&transferLive.catalog.length&&transferLive.stores.length);
}
function transferUnverifiedMappingSummary(){
 const keys=new Set();
 for(const doc of typeof productionDocuments!=='undefined'?productionDocuments:[]){
   for(const item of transferAllItems(doc)){
     const key=iikoDraftSourceKey(item.name);
     if(key)keys.add(key);
   }
 }
 const state=typeof iikoDraftState!=='undefined'?iikoDraftState:null;
 const pair=typeof planGuestStored==='function'?planGuestStored():null;
 const validPair=Boolean(pair?.deviceId&&/^[0-9a-f]{32}$/i.test(String(pair.token||'')));
 const cached=state?.mappingDevice===pair?.deviceId?state.mappings.size:0;
 let reason='';
 if(!validPair)reason='На этом браузере не настроен доступ к iiko. Ранее подтверждённые соответствия сохранены на сервере. Обратитесь к администратору.';
 else if(state?.mappingLoading||transferLive.busy)
   reason='Загружаю и сверяю сохранённые соответствия и номенклатуру iiko…';
 else if(state?.mappingError)reason=state.mappingError;
 else if(!state?.mappingLoaded)reason='Сохранённые соответствия ещё не проверены на сервере.';
 else reason=(transferLive.lastConnectionError?
   'Проверка завершилась ошибкой: '+transferLive.lastConnectionError+'. ':
   'Справочник iiko ещё не подключён. ')+
   'Нажмите «Обновить склады и номенклатуру iiko».';
 return '<section id="transferMappingPanel"><h3>Сопоставление номенклатуры iiko</h3>'+
   '<p><b>В Excel '+keys.size+' различных наименований. Проверка соответствий ещё не завершена.</b></p>'+
   (cached?'<p class="muted">В памяти '+cached+' ранее загруженных соответствий; повторная проверка не завершена.</p>':'')+
   '<p class="muted">'+transferEscape(reason)+'</p>'+
   '<p class="muted">Не сопоставляйте блюда заново, пока загрузка не завершится. Ранее сохранённые соответствия не удалены.</p></section>';
}
function transferRenderMappingPanel(){
 if(!transferMappingReady()){
   transferLive.mappingEntries=[];
   transferLive.savedRows=[];
   return transferUnverifiedMappingSummary();
 }
 const entries=transferLive.mappingEntries=transferMappingEntries();
 const saved=typeof iikoDraftState!=='undefined'?iikoDraftState.mappings:new Map();
 const matched=entries.filter(x=>x.product).length;
 const missing=entries.length-matched;
 const remembered=entries.filter(x=>x.product&&x.source==='saved').length;
 const missingList=entries.map((entry,i)=>({entry,i})).filter(x=>!x.entry.product||
   transferLive.editKeys.has(x.entry.key));
 const savedRows=transferLive.savedRows=[...saved.entries()].sort((a,b)=>a[0].localeCompare(b[0],'ru'));
 const savedHtml='<details class="transfer-saved-mappings"><summary>Запомненные соответствия MAIN ('+
   savedRows.length+')</summary>'+
  '<p class="muted">Общий справочник для приготовления и перемещений.</p>'+
  (savedRows.length?'<div class="tablewrap"><table class="nomtable"><thead>'+
   '<tr><th>Блюдо из плана</th><th>Номенклатура iiko</th><th>Артикул</th><th></th></tr></thead><tbody>'+
   savedRows.map(([key,row],i)=>'<tr><td>'+transferEscape(key)+'</td><td>'+
     transferEscape(row.target_name)+'</td><td>'+
     transferEscape(row.target_article||row.target_id||'')+'</td><td>'+
     '<button type="button" onclick="transferDeleteSavedMapping('+i+')">Удалить</button></td></tr>').join('')+
   '</tbody></table></div>':'<p>Пока нет подтверждённых соответствий.</p>')+
  '</details>';
 const pending=!transferLive.connected?
   '<p class="muted">Для сопоставления сначала загрузите склады и номенклатуру iiko. '+
   'Если MAIN подключён, справочник загрузится автоматически.</p>':'';
 const stateError=typeof iikoDraftState!=='undefined'?
   (iikoDraftState.mappingError||''):'';
 const errors=stateError?'<p class="muted">'+transferEscape(stateError)+'</p>':'';
 const summary='<h3>Сопоставление номенклатуры iiko</h3>'+
   '<p><b>Сопоставлено: '+matched+' из '+entries.length+'</b>'+
   ' · по сохранённым соответствиям: '+remembered+
   ' · требуется сопоставить: '+missing+'</p>';
 const unresolved=missingList.length?
  '<h4>Требуется проверить / сопоставить ('+missingList.length+')</h4>'+
  '<p class="muted">Поиск, выбор блюда и кнопка «Подтвердить и запомнить» работают точно так же, '+
    'как в актах приготовления. Сохраняются для обеих вкладок.</p>'+
  '<div class="iiko-mapping-list">'+missingList.map(x=>transferMappingCard(x.entry,x.i)).join('')+'</div>':
  '<p>Все позиции из плана сопоставлены. Проверьте блюда и количества перед отправкой.</p>';
 const matchedRows=entries.map((entry,i)=>({entry,i})).filter(x=>x.entry.product);
 const matchedHTML='<details><summary>Посмотреть все подобранные блюда ('+matchedRows.length+')</summary>'+
   (matchedRows.length?'<div class="tablewrap"><table class="nomtable"><thead>'+
     '<tr><th>Название в плане</th><th>Номенклатура iiko</th><th>Источник</th><th></th></tr></thead><tbody>'+
     matchedRows.map(({entry,i})=>'<tr><td>'+transferEscape(entry.name)+
       '</td><td>'+transferEscape(entry.product.name)+'</td><td>'+
       (entry.source==='saved'?'Запомнено в MAIN':'Точное название')+'</td><td>'+
       '<button type="button" onclick="transferEditMapping('+i+')">Изменить</button></td></tr>').join('')+
     '</tbody></table></div>':'<p>Пока нет совпадений.</p>')+'</details>';
 return '<section id="transferMappingPanel">'+summary+pending+errors+unresolved+
   matchedHTML+savedHtml+'</section>';
}
function transferEditMapping(index){
 const entry=transferLive.mappingEntries[index];
 if(!entry)return;
 transferLive.editKeys.add(entry.key);
 transferRender();
 const el=document.getElementById('transferMappingEntry-'+
   transferLive.mappingEntries.findIndex(x=>x.key===entry.key));
 if(el)el.scrollIntoView({block:'center',behavior:'smooth'});
}
function transferFocusMapping(di,li){
 const item=transferAllItems(productionDocuments?.[di])[li];
 if(!item)return;
 const key=iikoDraftSourceKey(item.name);
 const index=transferLive.mappingEntries.findIndex(x=>x.key===key);
 if(index>=0)transferEditMapping(index);
}
async function transferDeleteSavedMapping(index){
 const row=transferLive.savedRows[index];
 if(!row)return;
 const [key,product]=row;
 if(!window.confirm('Удалить сохранённое соответствие «'+key+
   '» → «'+product.target_name+'» для обеих вкладок?'))return;
 if(transferLive.busy)return;
 transferLive.busy=true;
 transferRefreshSendButtons();
 transferStatus('Удаляю сохранённое соответствие из MAIN…');
 try{
   const device=typeof planGuestStored==='function'?planGuestStored():null;
   if(!device?.token||iikoDraftState.mappingDevice!==device.deviceId)
     throw Error('Нет действующей привязки MAIN');
   await planGuestFetch('iiko_map_delete',{source_key:key});
   if(planGuestStored().deviceId!==device.deviceId)
     throw Error('Привязка MAIN изменилась, обновите справочник');
   iikoDraftState.mappings.delete(key);
   iikoDraftRenderSaved();
   iikoDraftAutoCheck();
   transferStatus('Соответствие «'+key+'» удалено из общего справочника MAIN.');
 }catch(e){
   transferStatus('Не удалось удалить соответствие: '+String(e.message||e),true);
 }finally{
   transferLive.busy=false;
   transferRender();
 }
}
function transferFilterProduct(index){
 const entry=transferLive.mappingEntries[index];
 const input=document.getElementById('transferSearch-'+index);
 const picker=document.getElementById('transferProduct-'+index);
 const note=document.getElementById('transferChoiceNote-'+index);
 if(!entry||!picker)return;
 const query=String(input?.value||'').trim();
 transferLive.mappingQueries.set(entry.key,query);
 const allTypes=Boolean(document.getElementById('transferAllTypes-'+index)?.checked);
 const products=query?transferMatchCandidates(query,allTypes):[];
 picker.innerHTML='<option value="">'+
   (query?'Выберите позицию iiko':'Введите название или артикул')+'</option>'+
   products.map(p=>'<option value="'+transferEscape(p.id)+'">'+transferEscape(p.name)+
     (p.article?' · '+transferEscape(p.article):'')+
     (p.type?' · '+transferEscape(p.type):'')+'</option>').join('');
 picker.value='';
 if(note)note.textContent=products.length?'Найдено '+products.length+' позиций — выберите нужную.':
   allTypes?'Ничего не найдено, уточните название или артикул.':
   'Среди блюд совпадений нет. Попробуйте «Все типы».';
}
async function transferSaveMapping(index){
 const entry=transferLive.mappingEntries[index];
 const field=document.getElementById('transferProduct-'+index);
 const id=String(field?.value||'');
 const product=iikoDraftState.catalogList.find(p=>p.id===id);
 if(!entry||!product){transferStatus('Выберите конкретную позицию iiko из списка.',true);return}
 if(transferLive.busy)return;
 if(product.type&&!['DISH','PREPARED'].includes(String(product.type).toUpperCase())){
   if(!window.confirm('Вы выбрали '+product.type+' — не готовое блюдо. Запомнить?'))return;
 }
 transferLive.busy=true;
 transferRefreshSendButtons();
 transferStatus('Сохраняю общее сопоставление MAIN для приготовления и перемещений…');
 try{
   await iikoDraftSaveMapping(entry.name,product);
   transferLive.editKeys.delete(entry.key);
   transferLive.mappingQueries.delete(entry.key);
   transferStatus('Запомнено: «'+entry.name+'» → «'+product.name+
     '». Соответствие применяется в обеих вкладках.');
 }catch(e){
   transferStatus('Не удалось сохранить соответствие: '+String(e.message||e),true);
 }finally{
   transferLive.busy=false;
   transferRender();
 }
}
function transferStoreOptions(routeName,selectedId){
 const options=transferLive.stores.map(s=>'<option value="'+transferEscape(s.id)+'"'+
   (s.id===selectedId?' selected':'')+'>'+transferEscape(s.name)+'</option>').join('');
 return '<option value="">'+(transferLive.connected?'Выберите склад iiko':'Сначала загрузите склады iiko')+'</option>'+options;
}
function transferExactStore(name){
 // The production plan uses «Рэдмонд», while iiko names the store «Редмонд».
 // Canonicalize this known alias; accept only a unique warehouse match.
 const short=v=>transferNorm(v).replace(/[«»"']/g,'').replace(/[._-]+/g,' ')
   .replace(/\s+/g,' ').replace(/рэдмонд/g,'редмонд').trim();
 const needle=short(name);
 if(!needle)return '';
 const exact=transferLive.stores.filter(store=>short(store.name)===needle);
 if(exact.length===1)return exact[0].id;
 if(exact.length>1)return '';
 const matches=transferLive.stores.filter(store=>short(store.name).startsWith(needle+' '));
 return matches.length===1?matches[0].id:'';
}
function transferStore(di,kind){
 const doc=productionDocuments?.[di];if(!doc)return '';
 const k=di+':'+kind,stored=transferLive.warehouse.get(k);
 const name=kind==='from'?doc.source:doc.target;
 // Explicit manual choice wins; otherwise resolve from the loaded iiko stores.
 return transferLive.stores.some(s=>s.id===stored)?stored:transferExactStore(name);
}
// Only one automatic connection per loaded set of transfer documents.
// Re-rendering a failed connection must never start another network request.
// A user can always retry explicitly with the "Обновить ..." button.
function transferEnsureCatalog(){
 if(typeof currentWorkbookApplying!=='undefined'&&currentWorkbookApplying)return;
 if(typeof productionDocuments==='undefined'||!productionDocuments.length||
    transferLive.connected||transferLive.busy)return;
 const pair=typeof planGuestStored==='function'?planGuestStored():null;
 if(!pair?.deviceId||!/^[0-9a-f]{32}$/i.test(String(pair.token||'')))return;
 const key=pair.deviceId+':'+transferSignature();
 if(transferLive.autoConnectKey===key)return;
 transferLive.autoConnectKey=key;
 void transferConnect(true);
}
function transferRememberStore(di,kind,value){
 transferLive.warehouse.set(di+':'+kind,String(value||''));
 transferRefreshSendButtons();
}
// Date alignment belongs to productionSelectSheet/productionSelectDate.
function transferRowDate(){
 if(typeof productionSyncTransferDate==='function')productionSyncTransferDate();
}
function transferDetailItems(doc,di){
 if(!transferMappingReady()){
   return '<div class="tablewrap"><table class="nomtable"><thead><tr>'+
     '<th>Блюдо из Excel</th><th>Количество</th><th>Статус соответствия</th></tr></thead><tbody>'+
     transferAllItems(doc).map(item=>'<tr><td>'+transferEscape(item.name)+
       '</td><td class="numeric">'+transferEscape(item.quantity)+
       '</td><td>Ожидает проверки справочника iiko</td></tr>').join('')+
     '</tbody></table></div>';
 }
 return '<div class="tablewrap"><table class="nomtable"><thead><tr>'+
   '<th>Блюдо из Excel</th><th>Количество</th><th>Номенклатура iiko</th></tr></thead><tbody>'+
   transferAllItems(doc).map((item,li)=>{
     const result=typeof iikoDraftResolveProduct==='function'?
       iikoDraftResolveProduct(item):{error:'Справочник недоступен'};
     const product=result.product||null;
     return '<tr><td>'+transferEscape(item.name)+'</td><td class="numeric">'+
       transferEscape(item.quantity)+
       (item.conversionFactor===8?'<small class="muted"> ('+
         transferEscape(item.sourceQuantity)+' пирог × 8 = '+
         transferEscape(item.quantity)+' кус.)</small>':'')+
       '</td><td>'+
       (product?'<b>'+transferEscape(product.name)+'</b>'+
         (result.source==='saved'?' · Запомнено':''):
         '<strong>Не сопоставлено</strong> · '+transferEscape(result.error||''))+
       ' <button class="transfer-map-button" type="button" onclick="transferFocusMapping('+di+','+li+')">'+
       (product?'Изменить':'Сопоставить')+'</button></td></tr>';
   }).join('')+'</tbody></table></div>';
}
function transferRender(){
 transferEnsureCatalog();
 const area=document.getElementById('prodresult');
 if(!area||typeof productionDocuments==='undefined'||!productionDocuments.length)return;
 const nextSig=transferSignature();
 if(nextSig!==transferLive.sig){
   transferLive.sig=nextSig;transferLive.mapped.clear();transferLive.warehouse.clear();
   transferLive.mappingQueries.clear();transferLive.editKeys.clear();
 }
 const docs=productionDocuments;
 const totalQty=doc=>transferAllItems(doc).reduce((n,x)=>n+Number(x.quantity),0);
 const items=docs.map((doc,i)=>{
  const lock=transferLockKey(doc,i);
  const from=transferStore(i,'from'),to=transferStore(i,'to');
  const blocked=transferDisabledReason(doc,i,lock);
  const disabled=Boolean(blocked);
  return '<article class="transfer-document" data-index="'+i+'">'+
   '<div class="transfer-summary-row">'+
    '<div><span class="transfer-label">Отправитель</span><strong>'+transferEscape(doc.source)+'</strong></div>'+
    '<div><span class="transfer-label">Получатель</span><strong>'+transferEscape(doc.target)+'</strong></div>'+
    '<div><span class="transfer-label">Количество</span><strong>'+totalQty(doc).toLocaleString('ru-RU')+'</strong></div>'+
    '<div><span class="transfer-label">Сумма, ₽</span><strong title="Себестоимость пока не загружена">—</strong></div>'+
    '<div><button type="button" class="primary transfer-send" id="transferSend-'+i+'"'+(disabled?' disabled':'')+
      ' onclick="transferSend('+i+')">'+transferButtonLabel(lock)+'</button></div>'+
   '</div>'+
   '<details class="transfer-detail" id="transferDetail-'+i+'"><summary>Проверить блюда и количество ('+
     doc.items.length+' поз.)</summary>'+
     '<div class="transfer-warehouse"><label>Склад-отправитель iiko'+
       '<select id="transferFrom-'+i+'" onchange="transferRememberStore('+i+',\'from\',this.value)">'+
       transferStoreOptions(doc.source,from)+'</select></label>'+
     '<label>Склад-получатель iiko'+
       '<select id="transferTo-'+i+'" onchange="transferRememberStore('+i+',\'to\',this.value)">'+
       transferStoreOptions(doc.target,to)+'</select></label></div>'+
      transferDetailItems(doc,i)+
      '<p class="muted">Сумма появится после подключения достоверной себестоимости. Ноль не подставляется.</p>'+
   '</details>'+
   (transferUploadLines(doc,i).merged?'<p class="transfer-receipt">При выгрузке объединены строки одного товара iiko: '+transferUploadLines(doc,i).merged+'. Количество суммировано.</p>':'')+
   '<p class="transfer-receipt" id="transferBlocker-'+i+'" role="status">'+
     (blocked?'Причина блокировки: '+transferEscape(blocked):'Готово к отправке. Проверьте склады и количества.')+
   '</p>'+
   (transferLive.receipts.has(lock)?
     '<p class="transfer-receipt">'+
     (transferLive.receipts.get(lock).ok?
       'iiko подтвердила создание документа NEW'+
         (transferLive.receipts.get(lock).number?', № '+transferEscape(transferLive.receipts.get(lock).number):''):
       'Ошибка ответа сервера: '+transferEscape(transferLive.receipts.get(lock).error||'Неизвестная ошибка')+
         '. Кнопка остаётся заблокированной.')+'</p>':'')+
  '</article>';
 }).join('');
 area.hidden=false;
 area.innerHTML=transferRenderMappingPanel()+'<h3>Документы перемещений — '+transferEscape(productionSheetName)+'</h3>'+
 '<p id="transferReadinessSummary" class="muted" role="status">Проверяю готовность документов…</p>'+
 '<p id="transferDiagnosticStatus" class="muted" role="status"></p>'+
 '<button type="button" onclick="transferCopyDiagnostic()">Скопировать диагностику перемещений</button>'+
 '<p id="transferDiagnosticCopyStatus" class="muted"></p>'+
 '<textarea id="transferDiagnosticText" hidden readonly rows="8" style="width:100%" aria-label="Диагностика Помогатора"></textarea>'+
 '<p class="muted">Перемещения отправляются в iiko в любом порядке, независимо друг от друга. '+
 'Кнопка блокируется сразу при запуске отправки, без проверки журнала iiko. '+
 'Большие пироги пересчитаны в куски ×8. Документы NEW, без проведения. '+
 'Перед отправкой проверьте склад, блюда и количество.</p>'+
 '<p class="muted">Если название склада iiko отличается от названия в плане, выберите его внутри документа.</p>'+
 items;
 transferRefreshSendButtons();
}
function transferButtonLabel(key){
 if(transferLive.sending.has(key))return 'Отправляется…';
 const stored=String(localStorage.getItem(key)||'');
 if(stored.startsWith('confirmed:')||transferLive.receipts.get(key)?.ok)return 'Отправлено';
 if(stored==='unknown')return 'Результат не подтверждён';
 if(stored==='rejected')return 'Ошибка отправки';
 // Dispatch has started; don't rely on iiko status checks or unlock later.
 if(stored||transferLive.locks.has(key))return 'Отправка запущена';
 return 'Отправить в iiko';
}
function transferDisabledReason(doc,i,key){
 if(transferLive.sending.has(key))return 'Запрос сейчас отправляется в iiko';
 const stored=String(localStorage.getItem(key)||'');
 if(stored.startsWith('confirmed:')||transferLive.receipts.get(key)?.ok)
   return 'Перемещение уже отправлено и подтверждено iiko. Повторная отправка запрещена.';
 if(stored==='unknown')
   return 'Результат предыдущей отправки неизвестен. Проверьте документ в iiko, не создавайте дубль.';
 if(stored==='rejected')
   return 'Предыдущая отправка была отклонена. Повтор заблокирован до проверки причины.';
 if(stored||transferLive.locks.has(key))
   return 'Отправка уже запускалась. Проверьте документ в iiko перед повтором.';
 if(transferLive.busy)return 'Загружаются справочник iiko и сохранённые соответствия.';
 if(!transferLive.connected)return (transferLive.lastConnectionError?
   'Не удалось подключиться: '+transferLive.lastConnectionError+'. ':'Нет подключения к iiko. ')+
   'Нажмите «Обновить склады и номенклатуру iiko» над таблицей.';
 if(!transferMappingReady())
   return (typeof iikoDraftState!=='undefined'&&iikoDraftState.mappingError)||
     'Сохранённые соответствия ещё не проверены на сервере.';
 const from=transferStore(i,'from'),to=transferStore(i,'to');
 if(!from)return 'Не выбран склад-отправитель iiko (раскройте документ и выберите склад).';
 if(!to)return 'Не выбран склад-получатель iiko (раскройте документ и выберите склад).';
 if(from===to)return 'Склад отправителя совпадает со складом получателя.';
 const report=transferUploadLines(doc,i);
 if(report.errors.length)return 'Не готовы позиции: '+report.errors.length+'. '+
   report.errors.slice(0,3).join('; ')+'. Нажмите «Сопоставить» у этих блюд.';
 try{transferDate()}catch(error){return 'Проверьте дату документа: '+String(error.message||error)}
 const pair=typeof planGuestStored==='function'?planGuestStored():null;
 if(!pair?.deviceId||!/^[0-9a-f]{32}$/i.test(String(pair.token||'')))
   return 'На этом браузере нет действующего разрешения на отправку в iiko.';
 return '';
}
// Visible, non-secret connection diagnostics for staff and developers.
// Never print the 32-character MAIN token or unrelated browser storage.
function transferDiagnosticStatus(){
  const pair=typeof planGuestStored==='function'?planGuestStored():null;
  const device=String(pair?.deviceId||'');
  const st=typeof iikoDraftState!=='undefined'?iikoDraftState:null;
  const current=st?.mappingDevice===device;
  const saved=current?st.mappings.size:0;
  let text='Привязка MAIN: '+(device?'…'+device.slice(-6):'не найдена')+
    '; подключение iiko: '+(transferLive.connected?'установлено':'отсутствует')+
    '; проверка: '+(transferLive.busy?'выполняется':st?.mappingLoading?'сопоставления загружаются':'завершена')+
    '; номенклатура iiko: '+(st?.catalogCount||0)+
    '; склады: '+transferLive.stores.length+
    '; подтверждённые соответствия этого MAIN: '+
    (current&&st.mappingLoaded?saved:'не проверены')+'.';
  if(current&&st.mappingLoaded&&saved===0)
    text+=' ВНИМАНИЕ: для этой регистрации MAIN нет сохранённых соответствий. Проверьте прежний код MAIN, а не сопоставляйте всё заново.';
  if(st?.mappingError)text+=' Ошибка соответствий: '+st.mappingError;
  if(transferLive.lastConnectionError)text+=' Ошибка iiko: '+transferLive.lastConnectionError;
  return text;
}
async function transferCopyDiagnostic(){
  const lines=[
    'Проверка Помогатора / перемещения',
    transferDiagnosticStatus(),
    'Файл: '+String(typeof productionFileName!=='undefined'?productionFileName:''),
    'Лист: '+String(typeof productionSheetName!=='undefined'?productionSheetName:''),
    'Дата документа: '+String(document.getElementById('prodDocDate')?.value||''),
    ...((typeof productionDocuments!=='undefined'?productionDocuments:[]).map((doc,i)=>
      (i+1)+'. '+doc.source+' → '+doc.target+': '+
      (transferDisabledReason(doc,i,transferLockKey(doc,i))||'готов к отправке')))
  ];
  const payload=lines.join('\n');
  const status=document.getElementById('transferDiagnosticCopyStatus');
  try{
    if(!navigator.clipboard?.writeText)throw Error('Clipboard API недоступен');
    await navigator.clipboard.writeText(payload);
    if(status)status.textContent='Диагностика скопирована. В ней нет кода MAIN.';
  }catch(e){
    // For browsers without clipboard permission, show a selectable readonly
    // field. No action silently posts internal data to any endpoint.
    const textarea=document.getElementById('transferDiagnosticText');
    if(textarea){textarea.hidden=false;textarea.value=payload;textarea.select();}
    if(status)status.textContent='Диагностика показана ниже. Выделите текст и скопируйте.';
  }
}

function transferRefreshSendButtons(){
 if(typeof productionDocuments==='undefined')return;
 let readyCount=0,blockedCount=0,confirmedCount=0;
 const blockerSamples=[];
 for(let i=0;i<productionDocuments.length;i++){
   const doc=productionDocuments[i],btn=document.getElementById('transferSend-'+i);
   const key=transferLockKey(doc,i);
   const reason=transferDisabledReason(doc,i,key);
   const blocker=document.getElementById('transferBlocker-'+i);
   if(blocker)blocker.textContent=reason?'Причина блокировки: '+reason:
     'Готово к отправке. Проверьте склады и количества.';
   if(btn){
     btn.disabled=Boolean(reason);
     btn.textContent=transferButtonLabel(key);
   }
   if(!reason)readyCount++;
   else{
     blockedCount++;
     if(String(localStorage.getItem(key)||'').startsWith('confirmed:')||transferLive.receipts.get(key)?.ok)
       confirmedCount++;
     if(blockerSamples.length<3)blockerSamples.push(doc.source+' → '+doc.target+': '+reason);
   }
 }
 const diagnostic=document.getElementById('transferDiagnosticStatus');
 if(diagnostic)diagnostic.textContent=transferDiagnosticStatus();
 const summary=document.getElementById('transferReadinessSummary');
 if(summary)summary.textContent='Готово к отправке: '+readyCount+
   ' из '+productionDocuments.length+' документов. Заблокировано: '+blockedCount+
   (confirmedCount?' (уже отправлено: '+confirmedCount+').':'.')+
   (blockerSamples.length?' Проверьте причины под документами: '+blockerSamples.join(' | '):'');
}
// One coordinated, read-only catalogue/mapping connection per attempt.
// Rendering while busy used to leave disabled controls on screen if the final
// (full, mapped) preview failed. Always clear busy BEFORE rendering.
async function transferConnect(isAutomatic=false){
 if(transferLive.busy){
   if(!isAutomatic)transferStatus('Проверка iiko уже выполняется. Дождитесь её завершения.');
   return;
 }
 const pair=typeof planGuestStored==='function'?planGuestStored():null;
 if(pair?.deviceId&&typeof productionDocuments!=='undefined'&&productionDocuments.length)
   transferLive.autoConnectKey=pair.deviceId+':'+transferSignature();
 transferLive.busy=true;
 const button=document.getElementById('prodConnectIikoBtn');
 if(button)button.disabled=true;
 transferStatus('Проверяю справочник iiko и ранее сохранённые соответствия…');
 let failure=null,renderFailed=false;
 try{
   if(typeof iikoLiveConnect!=='function'||typeof iikoDraftLoadMappings!=='function')
     throw Error('Общий модуль сопоставлений не загружен.');
   if(!pair?.deviceId||!/^[0-9a-f]{32}$/i.test(String(pair.token||'')))
     throw Error('Этот браузер не подключён к сохранённой регистрации MAIN. Агент MAIN для ручной выгрузки не нужен.');
   // Reuse a verified read-only catalogue from the cooking tab if available.
   // Manual refresh explicitly re-fetches it, but a normal Excel import does
   // not repeat successful requests merely because another tab was opened.
   if(!isAutomatic||!iikoLiveState.connected||
      (iikoLiveState.catalogIsSubset&&typeof iikoLiveCurrentSourceKeys==='function'&&[...iikoLiveCurrentSourceKeys()].some(key=>!iikoLiveState.catalogScopeKeys.has(key)))||
      iikoLiveState.mainDevice!==pair.deviceId||
      !iikoDraftState.catalogCount||!iikoLiveState.stores.length){
     await iikoLiveConnect();
   }
   if(!iikoLiveState.connected||iikoLiveState.mainDevice!==pair.deviceId)
     throw Error('Подключение iiko не завершено. '+String(document.getElementById('iikoLiveStatus')?.textContent||'Проверьте соединение.'));
   // iikoLiveConnect already retrieves mappings when needed. Refreshing
   // them again immediately after success reset mappingLoaded=false and
   // could keep every send button in a false "loading" state.
   // Preserve the verified snapshot for this exact MAIN registration.
   const alreadyMapped=iikoDraftState.mappingLoaded&&
     iikoDraftState.mappingDevice===pair.deviceId;
   if(!alreadyMapped)await iikoDraftLoadMappings();
   if(!iikoDraftState.mappingLoaded||iikoDraftState.mappingDevice!==pair.deviceId)
     throw Error(iikoDraftState.mappingError||'Не удалось проверить сохранённые соответствия.');
   // Validate all client state before claiming successful connection.
   const catalog=iikoDraftState.catalogList.filter(p=>transferUUID.test(String(p.id||'')));
   const stores=iikoLiveState.stores.filter(p=>transferUUID.test(String(p.id||'')));
   if(!catalog.length||!stores.length)
     throw Error('Справочник iiko не содержит доступных блюд или складов.');
   if(planGuestStored()?.deviceId!==pair.deviceId)
     throw Error('Код MAIN изменился во время подключения. Справочник необходимо обновить.');
   transferLive.catalog=catalog;
   transferLive.catalogById=new Map(catalog.map(p=>[p.id,p]));
   transferLive.stores=stores;
   transferLive.connected=true;
   transferLive.lastConnectionError='';
   transferStatus('iiko подключена: '+catalog.length+' позиций, '+stores.length+
     ' складов, '+iikoDraftState.mappings.size+
     ' сохранённых соответствий. Проверяю готовность каждого перемещения…');
 }catch(error){
   failure=error;
   transferLive.connected=false;
   transferLive.lastConnectionError=String(error?.message||error);
   transferStatus('Проверка iiko не завершена: '+transferLive.lastConnectionError+
     '. Повторите вручную кнопкой «Обновить склады и номенклатуру iiko».',true);
 }finally{
   // Crucial ordering: buttons must never be rendered with a stale busy flag.
   transferLive.busy=false;
   if(button)button.disabled=false;
   if(typeof productionDocuments!=='undefined'&&productionDocuments.length){
     try{
       transferRender();
     }catch(error){
       renderFailed=true;
       console.error('TRANSFER_FINAL_RENDER_FAILED',error);
       transferStatus('Ошибка обновления документов после проверки iiko: '+
         String(error?.message||error)+
         '. Сохранённые соответствия не изменены; попробуйте обновить страницу.',true);
       // Even a failed document preview must not leave the old "loading"
       // status permanently. Refresh existing controls and visible summary.
       try{transferRefreshSendButtons()}catch(e){
         console.error('TRANSFER_BUTTON_REFRESH_FAILED',e);
       }
     }
   }else{
     try{transferRefreshSendButtons()}catch(error){console.warn('TRANSFER_REFRESH_FAILED',error)}
   }
   if(!failure&&!renderFailed&&transferLive.connected){
     const n=typeof productionDocuments!=='undefined'?productionDocuments.length:0;
     const ready=(typeof productionDocuments!=='undefined'?
       productionDocuments.filter((doc,i)=>
         !transferDisabledReason(doc,i,transferLockKey(doc,i))).length:0);
     transferStatus('iiko подключена; готово к отправке: '+ready+' из '+n+
       '. Если есть блокировки, причины указаны под каждым перемещением.');
   }
 }
}

async function transferPost(doc){
 const pair=typeof planGuestStored==='function'?planGuestStored():null;
 if(!pair?.deviceId||!/^[0-9a-f]{32}$/i.test(pair.token||''))
  throw Error('На этом браузере не настроен доступ к iiko');
 const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),90000);
 try{
  const response=await fetch(TRANSFER_ENDPOINT,{method:'POST',cache:'no-store',
   headers:{'Content-Type':'application/json','x-device-id':pair.deviceId,'x-browser-token':pair.token},
   body:JSON.stringify({action:'upload_transfer',document:doc}),signal:ac.signal});
  const result=await response.json().catch(()=>({ok:false,error:'Непонятный ответ сервера iiko'}));
  if(!response.ok||!result.ok||!result.accepted){
    const error=new Error(result.error||'iiko не подтвердила перемещение');
    error.transferState=result.state||'unknown';
    throw error;
  }
  return result;
 }catch(e){
  if(e?.name==='AbortError')throw Error('Истекло время ожидания подтверждения. Отправка уже запускалась');
  throw e;
 }finally{clearTimeout(timer)}
}
async function transferSend(index){
 const doc=productionDocuments[index];
 if(!doc||!doc.items?.length)return;
 const key=transferLockKey(doc,index);
 const blocker=transferDisabledReason(doc,index,key);
 if(blocker){
   transferStatus('Отправка не началась: '+doc.source+' → '+doc.target+'. '+blocker,true);
   transferRefreshSendButtons();
   return;
 }
 if(transferLive.sending.has(key)||transferLive.locks.has(key)||localStorage.getItem(key)){
   transferStatus('Отправка перемещения уже запускалась. Кнопка заблокирована.',true);return;
 }
 const from=transferStore(index,'from'),to=transferStore(index,'to');
 if(!from||!to||from===to){transferStatus('Выберите два разных склада из iiko.',true);return}
 const grouped=transferUploadLines(doc,index);
 if(grouped.errors.length){
   transferStatus('Перемещение не готово: '+grouped.errors.slice(0,3).join('; '),true);return;
 }
 const list=grouped.items;
 let date;try{date=transferDate()}catch(e){transferStatus(e.message,true);return}
 const message='Отправить РЕАЛЬНОЕ внутреннее перемещение в iiko?\n'+
    doc.source+' → '+doc.target+'\nДата: '+date.slice(0,10)+
    '\nПозиций: '+list.length+', количество: '+list.reduce((a,x)=>a+x.amount,0)+
    (grouped.merged?'\nОбъединены повторные строки: '+grouped.merged:'')+
    '\nСтатус NEW, без проведения. Номер генерирует iiko. Повтор создаст дубль.';
 if(!window.confirm(message))return;
 // Only lock after prerequisites have passed and a real network send can start.
 const pair=typeof planGuestStored==='function'?planGuestStored():null;
 if(!pair?.deviceId||!/^[0-9a-f]{32}$/i.test(pair.token||'')){
   transferStatus('Нет разрешения на отправку в iiko. Отправка не начиналась.',true);
   return;
 }
 // One-attempt lock: starts at dispatch, remains blocked whatever the response.
 transferLive.locks.add(key);
 transferLive.sending.add(key);
 localStorage.setItem(key,'pending');
 // Independent in-flight state: other documents remain clickable immediately.
 transferRefreshSendButtons();
 transferStatus('Отправляю перемещение '+doc.source+' → '+doc.target+' в iiko (NEW)…');
 try{
  const payload={type:'transfer',status:'NEW',dateIncoming:date,
    storeFromId:from,storeToId:to,items:list};
  const result=await transferPost(payload);
  localStorage.setItem(key,'confirmed:'+result.id);
  transferLive.receipts.set(key,{ok:true,number:result.number||'',id:result.id});
  transferStatus('iiko приняла перемещение '+doc.source+' → '+doc.target+
    ' (NEW, без проведения). '+(result.number?'Номер '+result.number:'ID '+result.id)+
    (result.verifiedByLookup?' (подтверждено проверкой по отметке)':'')+'.');
 }catch(e){
   const state=e?.transferState==='rejected'?'rejected':'unknown';
   localStorage.setItem(key,state);
   transferLive.receipts.set(key,{ok:false,error:String(e.message||e),state});
   transferStatus('Перемещение '+doc.source+' → '+doc.target+': '+String(e.message||e)+
      (state==='unknown'?'. Результат неизвестен; повтор заблокирован.':
       '. Запрос отклонён; повтор заблокирован до проверки.'),true);
 }finally{
  transferLive.sending.delete(key);
  transferRender();
 }
}
