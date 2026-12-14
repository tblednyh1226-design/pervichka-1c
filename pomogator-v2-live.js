/* V2 presentation layer only. Production calculations and sends remain shared with index.html. */
'use strict';
const v2Views={
 cooking:['Акты приготовления','Выберите дату, проверьте состав и отправьте каждый акт отдельно.'],
 transfers:['Перемещения','Выберите день из Excel, проверьте склады и отправьте нужные перемещения.'],
 invoices:['Расходные накладные','Выберите день плана и сформируйте накладные покупателям.'],
 mappings:['Сопоставления','Общие подтверждённые соответствия номенклатуры iiko.'],
 journal:['Журнал отправок','Результаты текущей работы и сохранённые отметки накладных.'],
 diagnostics:['Диагностика','Состояние обмена с iiko и отчёт для поддержки.']
};
let v2ActiveView='cooking';
const v2El=id=>document.getElementById(id);
function v2Set(id,value){const el=v2El(id);if(el&&el.textContent!==String(value))el.textContent=String(value)}
function v2Safe(value){
 return String(value??'').replace(/https?:\/\/[^\s<>"']+/gi,'[адрес скрыт]')
  .replace(/(?:Bearer\s+)[^\s]+/gi,'[скрыто]')
  .replace(/\b[a-f0-9]{32,64}\b/gi,'[скрыто]')
  .replace(/\b(sb_secret_|sb_publishable_)[A-Za-z0-9_.-]+\b/g,'[скрыто]');
}
function v2Navigate(view){
 if(!Object.prototype.hasOwnProperty.call(v2Views,view))return;
 v2ActiveView=view;document.body.dataset.view=view;
 show('iiko');
 if(view==='cooking')productionSwitchTab('cooking');
 if(view==='transfers'||view==='invoices')productionSwitchTab('transfers');
 v2Set('v2Title',v2Views[view][0]);v2Set('v2Subtitle',v2Views[view][1]);
 v2Set('v2Eyebrow',['cooking','transfers','invoices'].includes(view)?'ПРОИЗВОДСТВО / ДОКУМЕНТЫ':'ПРОИЗВОДСТВО / УПРАВЛЕНИЕ');
 for(const el of document.querySelectorAll('.side-nav button[data-view]')){
  el.classList.toggle('active',el.dataset.view===view);
  if(el.dataset.view===view)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
 }
 for(const [id,key] of [['v2MappingsCard','mappings'],['v2JournalCard','journal'],['v2DiagnosticsCard','diagnostics']])v2El(id).hidden=view!==key;
 const transferHeading=v2El('transferPreviewCard')?.querySelector('h3');
 if(transferHeading)transferHeading.textContent=view==='invoices'?'Дата накладных':'Проверка перемещений';
 if(view==='mappings'){
   if(!iikoDraftState.mappingLoaded&&!iikoDraftState.mappingLoading&&!iikoLiveState.busy)void iikoDraftLoadMappings();
   v2El('iikoDraftSavedMappings')?.querySelector('details')?.setAttribute('open','');
 }
 if(view==='journal')v2RefreshJournal();
 if(view==='diagnostics')v2RefreshDiagnostics();
 v2RefreshConnection();
}
function v2RefreshConnection(){
 const c=typeof iikoLiveState!=='undefined'?iikoLiveState:null;
 const pill=v2El('designConnection');
 if(!c||!pill)return;
 const pair=typeof planGuestStored==='function'?planGuestStored():null;
 const connected=Boolean(c.connected&&pair?.deviceId===c.mainDevice);
 pill.dataset.connected=String(connected&&!c.busy);
 v2Set('v2ConnectionText',c.busy?'iiko: выполняется запрос':connected?'iiko: подключено':c.lastCatalogError?'iiko: ошибка':'iiko: не проверено');
 v2Set('v2MappingStatus',iikoDraftState.mappingLoading?'Загружаются соответствия…':iikoDraftState.mappingLoaded?'Сохранено сопоставлений: '+iikoDraftState.mappings.size:v2Safe(iikoDraftState.mappingError||v2El('iikoLiveStatus')?.textContent||''));
}
function v2RefreshJournal(){
 const rows=[];
 if(typeof iikoLiveState!=='undefined')for(const r of iikoLiveState.receipts)rows.push([r.date,r.warehouseCode==='BK'?'Приготовление БК':'Приготовление ПК',r.ok?'Подтверждено':'Ошибка / неизвестно',r.ok?(r.number||'Номер не получен'):v2Safe(r.error)]);
 if(typeof productionDocuments!=='undefined'&&typeof transferLive!=='undefined')for(const [i,doc] of productionDocuments.entries()){
  try{const key=transferLockKey(doc,i),receipt=transferLive.receipts.get(key),lock=localStorage.getItem(key);
   if(receipt||lock)rows.push([v2El('prodDocDate')?.value||doc.date,doc.source+' → '+doc.target,receipt?.ok||String(lock||'').startsWith('confirmed:')?'Подтверждено':'Проверить в iiko',receipt?.number||v2Safe(receipt?.error||'')]);
  }catch(_){}
 }
 try{
  const device=planGuestStored().deviceId;
  if(device)for(let i=0;i<localStorage.length;i++){
   const k=localStorage.key(i);if(!k?.startsWith('pomogator:invoice:v1:'))continue;
   const [owner,date,buyer]=JSON.parse(k.slice('pomogator:invoice:v1:'.length));if(owner!==device)continue;
   rows.push([date,'Накладная · '+buyer,localStorage.getItem(k)==='confirmed'?'Подтверждено':'Проверить в iiko','Отметка этого браузера']);
  }
 }catch(_){}
 rows.sort((a,b)=>String(b[0]).localeCompare(String(a[0])));
 const body=v2El('v2JournalRows');if(!body)return;
 body.replaceChildren();
 if(!rows.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=4;td.textContent='В текущем сеансе нет зарегистрированных отправок.';tr.append(td);body.append(tr);return;}
 for(const r of rows){const tr=document.createElement('tr');for(const v of r){const td=document.createElement('td');td.textContent=v??'';tr.append(td)}body.append(tr)}
}
function v2RefreshDiagnostics(){
 const c=iikoLiveState, pair=planGuestStored();
 const lines=[
  'Помогатор · рабочая версия V2 (14.12.2026)',
  'Дата: '+new Date().toLocaleString('ru-RU'),
  'Браузер онлайн: '+(navigator.onLine?'да':'нет'),
  'Доступ MAIN сохранён: '+(pair?.deviceId&&pair?.token?'да':'нет'),
  'План: '+(currentWorkbookState.name||'не выбран'),
  'iiko: '+(c.busy?'запрос выполняется':c.connected?'подключено':'не подключено'),
  'Справочник: '+iikoDraftState.catalogCount+' позиций, складов: '+c.stores.length,
  'Сопоставления: '+(iikoDraftState.mappingLoaded?'проверены':'не подтверждены')+' ('+iikoDraftState.mappings.size+')',
  'Статус iiko: '+v2Safe(v2El('iikoLiveStatus')?.textContent),
  'Статус перемещений: '+v2Safe(v2El('prodLiveStatus')?.textContent),
  'Статус накладных: '+v2Safe(v2El('customerInvoicesStatus')?.textContent),
  'Ошибка справочника: '+v2Safe(c.lastCatalogError||'нет'),
  'Ошибка сопоставлений: '+v2Safe(iikoDraftState.mappingError||'нет')
 ];
 v2Set('v2DiagnosticsText',lines.join('\n'));
}
function v2DownloadDiagnostics(){
 v2RefreshDiagnostics();const url=URL.createObjectURL(new Blob([v2El('v2DiagnosticsText').textContent],{type:'text/plain;charset=utf-8'}));
 const a=document.createElement('a');a.href=url;a.download='Pomogator-diagnostics.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}

/* Presentation only: keep actual warning and readiness nodes unchanged. */
function v2SimplifyCopy(){
 const prefixes=[
  'Большие пироги:', 'Сначала сравнивается название до первой скобки',
  'Все блюда сопоставлены с текущим справочником iiko',
  'Объединены повторные строки в одном акте',
  'В памяти ', 'Общий справочник для приготовления и перемещений.',
  'Поиск, выбор блюда и кнопка', 'Перемещения отправляются в iiko в любом порядке',
  'Если название склада iiko отличается от названия в плане',
  'Сумма появится после подключения достоверной себестоимости.'
 ];
 for(const el of document.querySelectorAll('#morningPreview p:not([id]),#iikoDraftResult p:not([id]),#prodresult p:not([id])')){
  if(prefixes.some(prefix=>el.textContent.trim().startsWith(prefix)))el.classList.add('v2-tech-copy');
 }
 const info=v2El('morningWorkbookInfo')?.textContent||'';
 const warning=info.includes('ВНИМАНИЕ:')?info.slice(info.indexOf('ВНИМАНИЕ:')):info.includes('Названия вкладок не содержат дат')?'В Excel не найдены даты. Проверьте файл.':'';
 v2Set('v2WorkbookWarning',warning);
}

document.addEventListener('DOMContentLoaded',()=>{
 v2Set('v2Today',new Date().toLocaleDateString('ru-RU',{day:'numeric',month:'long',weekday:'long'}));
 v2Navigate('cooking');currentWorkbookEnter();v2SimplifyCopy();
 const observer=new MutationObserver(v2SimplifyCopy);
 for(const id of ['morningPreview','iikoDraftResult','prodresult','morningWorkbookInfo']){const el=v2El(id);if(el)observer.observe(el,{childList:true,subtree:true,characterData:true});}
 setInterval(()=>{v2RefreshConnection();if(v2ActiveView==='diagnostics')v2RefreshDiagnostics();},1000);
});
