'use strict';
const $ = (id) => document.getElementById(id);
const SUPABASE_URL = 'https://dwdunpyzcfdwokoczenl.supabase.co';
const SUPABASE_KEY = 'sb_publishable_6sFPuw3W1Zfqv9viN41TcQ_xeRhOEzw';
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const GUEST_ORG_ID='3d89b13c-28e9-4cb8-a439-407c6ecaac22';
const GUEST_JOURNAL_KEY='kolhoz_writeoffs_local_journal_v1';
const GUEST_CATALOG_URL=SUPABASE_URL+'/functions/v1/kolhoz-writeoffs-catalog';
const STAFF_WRITE_API=SUPABASE_URL+'/functions/v1/kolhoz-staff-writeoffs';
const STAFF_ACCESS_STORAGE='kolhoz_staff_access_v1';
const STAFF_WRITER_PREFIX='kolhoz_staff_writer_v1_';
let staffAccessKey='',writerSecret='';
const STAFF_NAMES=['Шильников С.','Кононов П.','Петкау И.','Бородина А.','Щека М.'];
const REASONS=['Порча','Бракераж','Брак','Служебное питание','Возврат от покупателя','Прочее','Срок годности','Проработка продукции','Переходящий остаток готовой продукции'];
let userId = '', workspaceId = '', orgId = '';
let catalog = [], catalogByName = new Map(), currentId = null, revision = null, currentStatus = 'draft';
let entries = [], journalData = [];
let dirty = false, busy = false, loading = true, viewOnly = false, guestMode = false;

const blank = () => ({key: crypto.randomUUID(), nomenclature_id:null, code:'', name:'', qty:'', unit:'', reason:''});
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function today() {
 // Dates for Kolhoz accounting are always interpreted in the St Petersburg (MSK) timezone.
 const parts=new Intl.DateTimeFormat('en-GB',{
  timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'
 }).formatToParts(new Date());
 const values=Object.fromEntries(parts.map(p=>[p.type,p.value]));
 return values.year+'-'+values.month+'-'+values.day;
}
function niceDate(s) {if(!s)return '—';const a=s.split('-');return a.length===3 ? a[2]+'.'+a[1]+'.'+a[0] : s}
function say(message,kind='') {const top=$('notice');top.textContent=message;top.className='notice'+(kind?' '+kind:'');const beside=$('actionStatus');if(beside){beside.textContent=message;beside.className='notice'+(kind?' '+kind:'')}}
function storeKey(){return 'kolhoz_writeoffs_unsaved_v2_'+userId+'_'+orgId}

function resetEntries(){entries=Array.from({length:10},()=>blank())}
function repaintCounts(){
 const filled=entries.filter(r=>String(r.name||'').trim()).length;
 $('itemCount').textContent='· '+filled+' заполнено / '+entries.length+' строк';
}
function updateMode(){
 $('docDate').min=today();
 const sent=currentStatus==='submitted'||viewOnly;
 $('editorFields').disabled=sent;
 $('itemsFields').disabled=sent;
 const needsStaffLink=guestMode&&!staffAccessKey;
 $('saveBtn').disabled=sent||busy||needsStaffLink;
 $('submitBtn').disabled=sent||busy||needsStaffLink;
 $('submitBtn').textContent=sent?'Уже отправлено':'Отправить в журнал';
 $('stateBadge').textContent=(guestMode?(staffAccessKey?'Общая база · ':'Нужна ссылка · '):'')+(viewOnly?'Черновик · просмотр':(currentStatus==='submitted'?'Отправлено':(currentId?'Черновик в журнале':'Новый черновик')));
 $('catalogStatus').textContent='Поиск по названию от 2 букв';
 repaintCounts();
}

function draftSnapshot(){
 return {id:currentId,revision,status:currentStatus,date:$('docDate').value,shift:$('shift').value,warehouse:$('warehouse').value,staff_name:$('staffName').value,
         entries:entries.map(x=>({...x}))};
}
function persist(){
 if(loading||currentStatus==='submitted'||!userId||!orgId)return;
 dirty=true;
 try{localStorage.setItem(storeKey(),JSON.stringify(draftSnapshot()))}catch(e){console.warn('Локальная копия не сохранена',e)}
 repaintCounts();
}
function clearLocal(){try{localStorage.removeItem(storeKey())}catch(_){}}


const searchKey=v=>String(v||'').trim().toLocaleLowerCase('ru').replace(/ё/g,'е');
let searchMenu=null,searchInput=null,searchRow=null,searchLine=null,searchMatches=[],searchIndex=-1;
let searchDebounce=null,searchController=null,searchToken=0;
const searchCache=new Map();
function cancelSearchRequest(){
 if(searchDebounce!==null){clearTimeout(searchDebounce);searchDebounce=null}
 if(searchController){searchController.abort();searchController=null}
}
function closeSearchMenu(){
 cancelSearchRequest();searchToken++;
 if(searchMenu)searchMenu.hidden=true;
 searchInput=null;searchRow=null;searchLine=null;searchMatches=[];searchIndex=-1;
}
function positionSearchMenu(){
 if(!searchMenu||searchMenu.hidden||!searchInput)return;
 const r=searchInput.getBoundingClientRect();
 const w=Math.min(Math.max(r.width,310),window.innerWidth-16);
 searchMenu.style.width=w+'px';
 searchMenu.style.left=Math.max(8,Math.min(r.left,window.innerWidth-w-8))+'px';
 const h=Math.min(searchMenu.scrollHeight,280),below=window.innerHeight-r.bottom;
 searchMenu.style.top=(below<h+8&&r.top>below?Math.max(8,r.top-h-4):r.bottom+4)+'px';
}
function useSearchMatch(index){
 const found=searchMatches[index],input=searchInput,line=searchLine,tr=searchRow;
 if(!found||!input||!line||!tr)return;
 input.value=found.name;
 line.name=found.name;line.nomenclature_id=found.id||null;line.code='';
 line.unit=found.unit||'';
 tr.querySelector('[data-field="unit"]').value=line.unit;
 input.title='';
 persist();closeSearchMenu();input.focus();
}
function drawSearchMatches(rows,term){
 searchMatches=[...rows].sort((a,b)=>
  Number(searchKey(b.name).startsWith(searchKey(term)))-
  Number(searchKey(a.name).startsWith(searchKey(term)))||
  a.name.localeCompare(b.name,'ru')).slice(0,30);
 searchIndex=-1;
 if(!searchMatches.length){
  searchMenu.innerHTML='<div class="search-menu-info">Совпадений не найдено</div>';
 }else{
  searchMenu.innerHTML=searchMatches.map((x,i)=>
   '<button type="button" class="search-menu-option" role="option" aria-selected="false" data-search-index="'+i+'"><span>'+
   esc(x.name)+'</span><small>'+esc(x.unit||'')+'</small></button>').join('')+
   (rows.length>30?'<div class="search-menu-info">Есть и другие результаты — уточните название.</div>':'');
  // Cache exact matches for manual unit edits, without downloading 1538 items.
  for(const item of rows){
   const key=searchKey(item.name),same=catalogByName.get(key)||[];
   if(!same.some(x=>x.id===item.id))catalogByName.set(key,[...same,item]);
  }
 }
 positionSearchMenu();
}
function openSearchMenu(input,line,tr){
 if(input.disabled||viewOnly||currentStatus==='submitted'){closeSearchMenu();return}
 const term=String(input.value||'').trim(),q=searchKey(term);
 if(!q){closeSearchMenu();return}
 if(!searchMenu){
  searchMenu=document.createElement('div');
  searchMenu.id='nomenclatureSearchMenu';searchMenu.className='search-menu';
  searchMenu.setAttribute('role','listbox');searchMenu.hidden=true;
  searchMenu.addEventListener('mousedown',e=>e.preventDefault());
  searchMenu.addEventListener('click',e=>{
   const btn=e.target.closest('[data-search-index]');
   if(btn)useSearchMatch(Number(btn.dataset.searchIndex));
  });
  document.body.appendChild(searchMenu);
 }
 cancelSearchRequest();
 const token=++searchToken;
 searchInput=input;searchLine=line;searchRow=tr;searchIndex=-1;searchMatches=[];
 searchMenu.hidden=false;
 if(term.length<2){
  searchMenu.innerHTML='<div class="search-menu-info">Введите минимум 2 буквы</div>';
  positionSearchMenu();return;
 }
 const cached=searchCache.get(q);
 if(cached && Date.now()-cached.at<60000){
  drawSearchMatches(cached.rows,term);return;
 }
 searchMenu.innerHTML='<div class="search-menu-info">Ищу номенклатуру…</div>';
 positionSearchMenu();
 searchDebounce=setTimeout(async()=>{
  searchDebounce=null;
  const controller=new AbortController();
  searchController=controller;
  const deadline=setTimeout(()=>controller.abort(),8000);
  try{
   const url=GUEST_CATALOG_URL+'?q='+encodeURIComponent(term);
   const response=await fetch(url,{method:'GET',cache:'no-store',signal:controller.signal,
    headers:{Accept:'application/json'}});
   const result=await response.json();
   if(!response.ok||!result.ok||!Array.isArray(result.rows))throw new Error(result.error||'Сервер не ответил');
   if(token!==searchToken||searchInput!==input||searchKey(input.value)!==q)return;
   searchCache.set(q,{rows:result.rows,at:Date.now()});
   drawSearchMatches(result.rows,term);
  }catch(error){
   if(token!==searchToken||searchInput!==input||controller.signal.aborted&&error?.name==='AbortError'&&searchKey(input.value)!==q)return;
   searchMenu.innerHTML='<div class="search-menu-info">Поиск недоступен. Нажмите в поле ещё раз, чтобы повторить.</div>';
   positionSearchMenu();
   console.warn('Ошибка поиска номенклатуры',error);
  }finally{
   clearTimeout(deadline);
   if(searchController===controller)searchController=null;
  }
 },180);
}
function searchMenuKeydown(e){
 if(!searchMenu||searchMenu.hidden)return;
 if(e.key==='Escape'){e.preventDefault();closeSearchMenu();return}
 if(!searchMatches.length)return;
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){
  e.preventDefault();searchIndex=(searchIndex+(e.key==='ArrowDown'?1:-1)+searchMatches.length)%searchMatches.length;
  searchMenu.querySelectorAll('[data-search-index]').forEach((b,i)=>{
   b.classList.toggle('selected',i===searchIndex);b.setAttribute('aria-selected',String(i===searchIndex));
  });
  searchMenu.querySelector('[data-search-index="'+searchIndex+'"]')?.scrollIntoView({block:'nearest'});
 }else if(e.key==='Enter'&&searchIndex>=0){e.preventDefault();useSearchMatch(searchIndex)}
}
document.addEventListener('pointerdown',e=>{
 if(searchMenu&&!searchMenu.hidden&&!searchMenu.contains(e.target)&&e.target!==searchInput)closeSearchMenu();
});
document.addEventListener('scroll',()=>{if(searchInput)positionSearchMenu()},true);
window.addEventListener('resize',()=>{if(searchInput)positionSearchMenu()});

function applyCatalogMatch(line,tr){
  line.nomenclature_id=null;line.code='';
  const matches=catalogByName.get(line.name.trim().toLocaleLowerCase('ru').replace(/ё/g,'е'))||[];
  if(!matches.length){line.unit='';tr.querySelector('[data-field="unit"]').value='';return}
  const units=[...new Set(matches.map(x=>x.unit||''))];
  if(units.length===1){
    line.nomenclature_id=matches[0].id;
    line.unit=units[0];
    tr.querySelector('[data-field="unit"]').value=line.unit;
    tr.querySelector('[data-field="name"]').title='';
  }else{
    const currentUnit=line.unit;
    const selected=matches.find(x=>x.unit===currentUnit);
    line.nomenclature_id=selected?.id||null;
    line.unit=selected?.unit||'';
    tr.querySelector('[data-field="unit"]').value=line.unit;
    tr.querySelector('[data-field="name"]').title='Есть одинаковые названия с разными единицами: '+units.join(', ')+'. Уточните единицу измерения.';
  }
}
function paintRows(){
 closeSearchMenu();
 const tbody=$('rows-all');tbody.replaceChildren();
 entries.forEach((line)=>{
  const tr=document.createElement('tr');
  tr.innerHTML='<td><input class="item-name" data-field="name" placeholder="Начните вводить название" autocomplete="off"></td>'
   +'<td><input class="item-qty" data-field="qty" type="text" inputmode="decimal" placeholder="0,000"></td>'
   +'<td><input class="item-unit" data-field="unit" placeholder="Ед."></td>'
   +'<td><select class="item-reason" data-field="reason"><option value="">Выберите причину</option>'+REASONS.map(r=>'<option value="'+esc(r)+'">'+esc(r)+'</option>').join('')+'</select></td>'
   +'<td><button type="button" class="remove" title="Удалить строку" aria-label="Удалить строку">✕</button></td>';
  for(const field of ['name','qty','unit','reason']){
   const input=tr.querySelector('[data-field="'+field+'"]');
   if(field==='reason'&&line.reason&&!REASONS.includes(line.reason)){
     const oldOption=document.createElement('option');oldOption.value=line.reason;oldOption.textContent=line.reason+' (ранее сохранено)';input.appendChild(oldOption);
   }
   input.value=line[field]??'';
   input.addEventListener(field==='reason'?'change':'input',()=>{
    line[field]=input.value;
    if(field==='name')applyCatalogMatch(line,tr);
    if(field==='unit'){
      const matches=catalogByName.get(line.name.trim().toLocaleLowerCase('ru').replace(/ё/g,'е'))||[];
      line.nomenclature_id=matches.find(x=>x.unit.trim()===line.unit.trim())?.id||null;
    }
    persist();
    if(field==='name')openSearchMenu(input,line,tr);
   });
   if(field==='name'){
    input.addEventListener('focus',()=>openSearchMenu(input,line,tr));
    input.addEventListener('keydown',searchMenuKeydown);
   }
  }
  tr.querySelector('.remove').addEventListener('click',()=>{
    entries=entries.filter(r=>r.key!==line.key);paintRows();persist();
  });
  tbody.appendChild(tr);
 });
 repaintCounts();
}
function paintAll(){paintRows();updateMode()}
function newForm(ask=true){
 if(ask&&dirty&&!confirm('Есть несохранённые изменения. Создать новый документ?'))return;
 if(ask||!loading)clearLocal();loading=true;
 currentId=null;revision=null;writerSecret='';currentStatus='draft';viewOnly=false;dirty=false;
 $('docDate').min=today();$('docDate').value=today();$('shift').value='';$('warehouse').value='';$('staffName').value='';
 resetEntries();paintAll();loading=false;
 say('Новый документ. Можно заполнять постепенно; изменения временно сохраняются и в этом браузере.');
 window.scrollTo({top:0,behavior:'smooth'});
}

function collectRows(strict){
 const out=[];
 for(const r of entries){
  const name=String(r.name||'').trim(),reason=String(r.reason||'').trim(),unit=String(r.unit||'').trim(),qtyText=String(r.qty||'').trim();
  const touched=name||reason||unit||qtyText;
  if(!touched)continue;
  const quantity=Number(qtyText.replace(',','.'));
  if(strict){
   if(!name)throw new Error('Укажите наименование в строке списания.');
   if(!qtyText||!Number.isFinite(quantity)||quantity<=0)throw new Error('Для «'+name+'» укажите количество больше нуля.');
   if(!unit)throw new Error('Для «'+name+'» укажите единицу измерения.');
   if(!reason)throw new Error('Для «'+name+'» укажите причину списания.');
  }
  out.push({nomenclature_id:r.nomenclature_id||null,code:r.code||'',name,qty:qtyText,unit,reason});
 }
 return out;
}
function headerPayload(strict){
 const date=$('docDate').value,warehouse=$('warehouse').value,staffName=$('staffName').value;
 if(strict&&!STAFF_NAMES.includes(staffName))throw new Error('Выберите ФИО сотрудника.');
 if(staffName&&!STAFF_NAMES.includes(staffName))throw new Error('Недопустимое ФИО сотрудника.');
 if(!date)throw new Error('Выберите дату списания.');
 $('docDate').min=today();
 if(date<today())throw new Error('Нельзя создавать списание задним числом. Выберите сегодняшнюю или будущую дату.');
 if(!warehouse)throw new Error('Выберите склад: Кулинария или Кондитерский цех.');
 const items=collectRows(strict);
 if(strict&&!items.length)throw new Error('Нельзя отправить пустое списание.');
 return {doc_date:date,shift:$('shift').value||null,warehouse,staff_name:staffName||null,items};
}
async function withBusy(fn){
 if(busy)return;
 busy=true;updateMode();
 try{await fn()}catch(e){console.error(e);say('Ошибка: '+(e.message||e),'error')}
 finally{busy=false;updateMode()}
}

function readStaffAccessKey(){
 const raw=new URLSearchParams(location.hash.slice(1)).get('staff')||'';
 if(/^[A-Za-z0-9_-]{40,100}$/.test(raw)){
  try{localStorage.setItem(STAFF_ACCESS_STORAGE,raw)}catch(_){}
  return raw;
 }
 let saved='';
 try{saved=localStorage.getItem(STAFF_ACCESS_STORAGE)||''}catch(_){}
 return /^[A-Za-z0-9_-]{40,100}$/.test(saved)?saved:'';
}
function getStaffWriter(id){
 if(!id)return '';
 try{return localStorage.getItem(STAFF_WRITER_PREFIX+id)||''}catch(_){return ''}
}
function makeStaffWriter(){
 const bytes=crypto.getRandomValues(new Uint8Array(32));
 return Array.from(bytes).map(n=>n.toString(16).padStart(2,'0')).join('');
}
async function writeStaffToCloud(payload,status){
 if(!staffAccessKey)throw Error('Для сохранения в общую базу нужна новая ссылка сотрудника. Обратитесь к администратору.');
 if(!writerSecret)writerSecret=currentId?getStaffWriter(currentId):'';
 if(!writerSecret)writerSecret=makeStaffWriter();
 const olderId=currentId;
 const cloudId=currentId&&getStaffWriter(currentId)?currentId:null;
 const ctl=new AbortController();
 const timer=setTimeout(()=>ctl.abort(),18000);
 let response;
 try {
  response=await fetch(STAFF_WRITE_API,{
   method:'POST',signal:ctl.signal,
   headers:{'Content-Type':'application/json','apikey':SUPABASE_KEY},
   body:JSON.stringify({access_key:staffAccessKey,writer_secret:writerSecret,document_id:cloudId,
     revision:cloudId?revision:null,payload:{...payload,status}})
  });
 }finally{clearTimeout(timer)}
 const reply=await response.json().catch(()=>({ok:false,error:'Неверный ответ сервера'}));
 if(!response.ok||!reply.ok)throw Error(reply.error||('Ошибка сохранения: HTTP '+response.status));
 const data=reply.document;
 if(!data?.id||!data?.updated_at)throw Error('Сервер не подтвердил сохранение документа');
 try{
  localStorage.setItem(STAFF_WRITER_PREFIX+data.id,writerSecret);
  const docs=readLocalJournal().filter(d=>d.id!==olderId&&d.id!==data.id);
  docs.push({id:data.id,organization_id:orgId,created_by:'guest',...data});
  localStorage.setItem(GUEST_JOURNAL_KEY,JSON.stringify(docs));
 }catch(e){console.warn('Документ есть в облаке, но локальная копия не сохранилась',e)}
 return data;
}

function readLocalJournal(){
 try{const docs=JSON.parse(localStorage.getItem(GUEST_JOURNAL_KEY)||'[]');return Array.isArray(docs)?docs:[]}
 catch(e){console.warn('Локальный журнал недоступен',e);return []}
}
function upsertLocalDocument(payload,status){
 const journal=readLocalJournal(),stamp=new Date().toISOString();
 let doc;
 if(currentId){
  const index=journal.findIndex(x=>x.id===currentId);
  if(index<0)throw new Error('Локальный черновик не найден. Создайте копию.');
  const prev=journal[index];
  if(prev.status!=='draft'||prev.updated_at!==revision)throw new Error('Черновик уже изменён или отправлен.');
  doc={...prev,...payload,status,updated_at:stamp,submitted_at:status==='submitted'?stamp:null};
  journal[index]=doc;
 }else{
  doc={id:crypto.randomUUID(),workspace_id:null,organization_id:orgId,
    created_by:userId,created_at:stamp,updated_at:stamp,
    submitted_at:status==='submitted'?stamp:null,...payload,status};
  journal.push(doc);
 }
 localStorage.setItem(GUEST_JOURNAL_KEY,JSON.stringify(journal));
 return doc;
}
function deleteLocalDocument(id){
 const docs=readLocalJournal(),doc=docs.find(d=>d.id===id);
 if(!doc||doc.status!=='draft')throw new Error('Можно удалить только локальный черновик.');
 localStorage.setItem(GUEST_JOURNAL_KEY,JSON.stringify(docs.filter(d=>d.id!==id)));
}
async function saveDraft(){
 if(currentStatus==='submitted'||viewOnly)return;
 await withBusy(async()=>{
  const payload=headerPayload(false);
  let data;
  if(guestMode){
   data=await writeStaffToCloud(payload,'draft');
  }else{
   const result=currentId
    ? await sb.from('kolhoz_writeoffs').update(payload).eq('id',currentId).eq('status','draft').eq('updated_at',revision).select('*').single()
    : await sb.from('kolhoz_writeoffs').insert({...payload,workspace_id:workspaceId,organization_id:orgId,created_by:userId,status:'draft'}).select('*').single();
   if(result.error)throw new Error(result.error.code==='PGRST116'?'Черновик уже изменён или отправлен. Обновите журнал.':result.error.message);
   data=result.data;
  }
  currentId=data.id;revision=data.updated_at;dirty=false;clearLocal();
  say('Черновик сохранён в общей базе. Он доступен администратору в Помогаторе.','success');
  await loadJournal();
 });
}
async function submit(){
 if(currentStatus==='submitted'||viewOnly)return;
 let payload;
 try{payload=headerPayload(true)}catch(e){say(e.message,'error');return}
 const localMessage=guestMode?' Списание появится в общем журнале администратора.':'';
 if(!confirm('Отправить списание в журнал? После отправки его нельзя редактировать. В 1С документ не отправляется.'+localMessage))return;
 await withBusy(async()=>{
  let data;
  if(guestMode){
   data=await writeStaffToCloud(payload,'submitted');
  }else{
   const result=currentId
    ? await sb.from('kolhoz_writeoffs').update({...payload,status:'submitted'}).eq('id',currentId).eq('status','draft').eq('updated_at',revision).select('*').single()
    : await sb.from('kolhoz_writeoffs').insert({...payload,status:'submitted',workspace_id:workspaceId,organization_id:orgId,created_by:userId}).select('*').single();
   if(result.error)throw new Error(result.error.code==='PGRST116'?'Документ уже изменён или отправлен. Обновите журнал.':result.error.message);
   data=result.data;
  }
  currentId=data.id;revision=data.updated_at;currentStatus='submitted';dirty=false;clearLocal();
  say('Списание отправлено в общий журнал и защищено от изменений.','success');
  await loadJournal();
 });
}

function fillDocument(doc,copy=false,preserveLocalDraft=false){
 if(!preserveLocalDraft)clearLocal();loading=true;
 currentId=copy?null:doc.id;revision=copy?null:doc.updated_at;writerSecret=copy?'':getStaffWriter(doc.id);currentStatus=copy?'draft':doc.status;
 viewOnly=!copy&&doc.status==='draft'&&doc.created_by!==userId;dirty=false;
 $('docDate').value=doc.doc_date||today();$('shift').value=doc.shift||'';$('warehouse').value=doc.warehouse||'';$('staffName').value=doc.staff_name||'';
 entries=(Array.isArray(doc.items)?doc.items:[]).map(item=>({...blank(),...item,key:crypto.randomUUID()}));
 if(currentStatus==='draft')while(entries.length<10)entries.push(blank());
 paintAll();loading=false;
 if(copy){persist();say('Создана редактируемая копия документа. Сохраните её как новый черновик.');}
 else say(currentStatus==='submitted'?'Просмотр отправленного списания (только чтение).':'Черновик открыт для редактирования.');
 window.scrollTo({top:0,behavior:'smooth'});
}
function maybeLeave(){
 if(dirty&&!confirm('Есть несохранённые изменения. Открыть другой документ?'))return false;
 return true;
}

function exportXlsx(doc){
 if(typeof XLSX==='undefined'){say('Не загружена библиотека Excel. Обновите страницу.','error');return}
 let items;
 try{items=doc?doc.items:collectRows(false)}catch(e){say(e.message,'error');return}
 const info=doc||{doc_date:$('docDate').value,shift:$('shift').value,warehouse:$('warehouse').value,staff_name:$('staffName').value,status:currentStatus};
 const rows=[['Дата','Смена','Склад','ФИО','Номенклатура','Код 1С','Количество','Ед. изм.','Причина','Статус']];
 for(const item of (items||[]))rows.push([niceDate(info.doc_date),info.shift||'',info.warehouse||'',info.staff_name||'',item.name,item.code||'',String(item.qty).replace(',','.'),item.unit,item.reason,info.status==='submitted'?'Отправлено':'Черновик']);
 const wb=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet(rows);
 ws['!cols']=[{wch:14},{wch:12},{wch:21},{wch:20},{wch:49},{wch:14},{wch:14},{wch:13},{wch:23},{wch:14}];
 XLSX.utils.book_append_sheet(wb,ws,'Списание');
 XLSX.writeFile(wb,'Списание_Колхоз_'+(info.doc_date||today())+'.xlsx');
}
function drawJournal(){
 const status=$('statusFilter').value,from=$('dateFrom').value,to=$('dateTo').value;
 const data=journalData.filter(d=>(!status||d.status===status)&&(!from||d.doc_date>=from)&&(!to||d.doc_date<=to));
 $('journalCount').textContent='Показано документов: '+data.length+(journalData.length===100?' (первые 100; уточните диапазон дат)':'');
 if(!data.length){$('journal').innerHTML='<p class="empty">По выбранным условиям списаний нет.</p>';return}
 $('journal').innerHTML=data.map(d=>{
  const sent=d.status==='submitted',rows=Array.isArray(d.items)?d.items:[];
  const summary=rows.filter(x=>x.name&&Number(String(x.qty||'0').replace(',','.'))>0).length;
  const auth=d.created_by===userId;
  return '<div class="journal-row"><div><b>'+niceDate(d.doc_date)+' · '+esc(d.warehouse)
   +' <span class="tag '+(sent?'sent':'')+'">'+(sent?'Отправлено':'Черновик')+'</span>'+(sent?' · '+esc(({pending:'Ожидает согласования',accepted:'Акцептовано',rejected:'Отклонено',legacy:'Без согласования'}[d.approval_status]||'Без согласования')):'')+'</b>'
   +'<small>'+(d.shift?esc(d.shift)+' · ':'')+(d.staff_name?esc(d.staff_name)+' · ':'')+summary+' поз. · создано '+new Date(d.created_at).toLocaleString('ru-RU')+'</small></div>'
   +'<div class="actions"><button data-action="open" data-id="'+esc(d.id)+'">'+(sent?'Посмотреть':(auth?'Открыть':'Посмотреть'))+'</button>'
   +'<button data-action="copy" data-id="'+esc(d.id)+'">Создать копию</button>'
   +'<button data-action="excel" data-id="'+esc(d.id)+'">Excel</button>'
   +'<button data-action="print" data-id="'+esc(d.id)+'">Печать</button>'
   +(!guestMode&&!sent&&auth?'<button class="danger" data-action="delete" data-id="'+esc(d.id)+'">Удалить</button>':'')
   +'</div></div>';
 }).join('');
}

async function loadJournal(){
 if(!orgId)return;
 if(guestMode){
  if(!staffAccessKey){
   journalData=[];drawJournal();
   $('journal').innerHTML='<p class="empty">Журнал доступен по ссылке сотрудника «Колхоза». Откройте ссылку, предоставленную администратором.</p>';
   return;
  }
  $('journal').textContent='Получаю отправленные списания из общей базы…';
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),16000);
  let response;
  try{
   response=await fetch(STAFF_WRITE_API,{
    method:'POST',signal:controller.signal,
    headers:{'Content-Type':'application/json','apikey':SUPABASE_KEY},
    body:JSON.stringify({action:'list',access_key:staffAccessKey})
   });
  }finally{clearTimeout(timeout)}
  const result=await response.json().catch(()=>({ok:false,error:'Неверный ответ сервера'}));
  if(!response.ok||!result.ok)throw Error(result.error||('Ошибка журнала: '+response.status));
  const sent=(Array.isArray(result.documents)?result.documents:[])
   .filter(d=>d.status==='submitted').map(d=>({...d,created_by:null}));
  const ownDrafts=readLocalJournal().filter(d=>d.status==='draft'&&getStaffWriter(d.id));
  const rows=[...sent,...ownDrafts];
  journalData=[...new Map(rows.map(d=>[d.id,d])).values()]
   .sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||''))).slice(0,150);
  drawJournal();
  return;
 }
 let query=sb.from('kolhoz_writeoffs').select('id,workspace_id,organization_id,doc_date,shift,warehouse,staff_name,items,status,created_by,created_at,updated_at,submitted_at').eq('organization_id',orgId);
 if($('statusFilter').value)query=query.eq('status',$('statusFilter').value);
 if($('dateFrom').value)query=query.gte('doc_date',$('dateFrom').value);
 if($('dateTo').value)query=query.lte('doc_date',$('dateTo').value);
 const r=await query.order('doc_date',{ascending:false}).order('created_at',{ascending:false}).limit(100);
 if(r.error)throw r.error;
 journalData=r.data||[];drawJournal();
}

async function onJournalClick(e){
 const b=e.target.closest('button[data-action]');if(!b||busy)return;
 const doc=journalData.find(x=>x.id===b.dataset.id);if(!doc)return;
 if(b.dataset.action==='excel'){exportWriteoffStyled(doc);return}
 if(b.dataset.action==='print'){printWriteoff(doc);return}
 if(b.dataset.action==='open'){
  if(!maybeLeave())return;
  fillDocument(doc);
  if(viewOnly)say('Это черновик другого пользователя. Доступен просмотр или создание собственной копии.');
 }
 if(b.dataset.action==='copy'){if(!maybeLeave())return;fillDocument(doc,true)}
 if(b.dataset.action==='delete'){
  if(!confirm('Удалить черновик от '+niceDate(doc.doc_date)+'? Действие необратимо.'))return;
  await withBusy(async()=>{
   if(guestMode){deleteLocalDocument(doc.id)}
   else {const r=await sb.from('kolhoz_writeoffs').delete().eq('id',doc.id).eq('status','draft');if(r.error)throw r.error;}
   if(currentId===doc.id)newForm(false);
   say('Черновик удалён из журнала.','success');await loadJournal();
  });
 }
}

async function loadCatalog(){
 catalog=[];let from=0;
 while(from<15000){
  if(guestMode){
   const response=await fetch(GUEST_CATALOG_URL,{method:'GET',cache:'no-store',headers:{Accept:'application/json'}});
   const data=await response.json();
   if(!response.ok||!data.ok)throw new Error(data.error||'Не удалось загрузить справочник');
   catalog.push(...data.rows);break;
  }
  const r=await sb.from('kolhoz_writeoff_nomenclature').select('id,source_row,name,unit').eq('organization_id',orgId).order('source_row').range(from,from+999);
  if(r.error)throw r.error;
  catalog.push(...(r.data||[]));
  if((r.data||[]).length<1000)break;
  from+=1000;
 }
 catalogByName=new Map();
 for(const n of catalog){
  const key=n.name.trim().toLocaleLowerCase('ru').replace(/ё/g,'е');
  const matches=catalogByName.get(key)||[];
  matches.push(n);
  catalogByName.set(key,matches);
 }
 const list=$('catalog');list.replaceChildren();
 for(const n of catalog){
  const opt=document.createElement('option');
  opt.value=n.name;if(n.unit)opt.label='Ед. изм.: '+n.unit;
  list.appendChild(opt);
 }
 updateMode();
 if(searchInput&&searchLine&&searchRow)openSearchMenu(searchInput,searchLine,searchRow);
}

function restore(){
 let raw=null;
 try{raw=JSON.parse(localStorage.getItem(storeKey())||'null')}catch(_){}
 if(!raw||!raw.entries)return false;
 loading=true;
 currentId=raw.id||null;revision=raw.revision||null;writerSecret=currentId?getStaffWriter(currentId):'';currentStatus='draft';viewOnly=false;
 $('docDate').value=raw.date||today();$('shift').value=raw.shift||'';$('warehouse').value=raw.warehouse||'';$('staffName').value=raw.staff_name||'';
 let saved=[];
 if(Array.isArray(raw.entries))saved=raw.entries;
 else if(typeof raw.entries==='object'){
   for(const g of ['raw','semi','dish'])if(Array.isArray(raw.entries[g]))saved.push(...raw.entries[g]);
 }
 entries=saved.map(x=>({...blank(),...x,key:crypto.randomUUID()}));
 while(entries.length<10)entries.push(blank());
 dirty=true;paintAll();loading=false;
 say('Восстановлен незавершённый черновик, в том числе записи из прежних трёх блоков. Сохраните его в журнал.');
 return true;
}

async function openStaffDocumentFromLink(documentId){
 guestMode=true;userId='guest';workspaceId='';orgId=GUEST_ORG_ID;
 $('orgLabel').value='ИП Здобникова С. С.';
 $('screen').hidden=true;
 $('stateBadge').textContent='Загрузка документа';
 say('Загружаю списание из журнала…');
 if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(documentId))
  throw new Error('Некорректная ссылка на списание.');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 let response;
 try{
  response=await fetch(SUPABASE_URL+'/functions/v1/pomogator-internal-journal',{
   method:'POST',signal:controller.signal,headers:{'Content-Type':'text/plain'},
   body:JSON.stringify({action:'detail',source:'staff',id:documentId})
  });
 }finally{clearTimeout(timer)}
 const result=await response.json().catch(()=>({error:'Сервер вернул некорректный ответ.'}));
 if(!response.ok||!result.document||result.document.id!==documentId)
  throw new Error(result.error||'Списание не найдено в журнале.');
 $('screen').hidden=false;
 fillDocument({...result.document,created_by:null},false,true);
 viewOnly=true;
 updateMode();
 $('stateBadge').textContent='Списание · просмотр';
 $('storageModeNotice').textContent='Документ загружен из журнала. Доступны просмотр, печать и Excel. Данные изменять нельзя.';
 $('newBtn').hidden=true;
 $('saveBtn').hidden=true;
 $('submitBtn').hidden=true;
 $('addRowBtn').hidden=true;
 $('employeeJournalSection').hidden=true;
 $('jumpJournalBtn').hidden=true;
 $('catalogStatus').textContent='';
 say('Списание загружено из журнала. Доступны печать и Excel.','success');
}
async function init(){
 const login=$('loginCard');if(login)login.hidden=true;
 try{
  const requestedStaffDoc=new URLSearchParams(location.search).get('staffdoc');
  // A direct link is a read-only document viewer, not the staff entry form.
  // Do not wait for authorization, the nomenclature catalog or the journal:
  // those independent calls can hang and leave an empty "new draft" on screen.
  if(requestedStaffDoc){
   await openStaffDocumentFromLink(requestedStaffDoc);
   return;
  }
  staffAccessKey=requestedStaffDoc?'':readStaffAccessKey();
  let session=null;
  if(!staffAccessKey){
   try{
    const auth=await Promise.race([
     sb.auth.getSession(),
     new Promise(resolve=>setTimeout(()=>resolve({data:{session:null}}),3000))
    ]);
    session=auth.data?.session||null;
   }catch(error){console.warn('Сессия недоступна, доступен локальный режим',error)}
  }
  if(session&&!staffAccessKey){
   try{
    userId=session.user.id;
    const mr=await sb.from('workspace_members').select('workspace_id').eq('user_id',userId);
    if(mr.error||!mr.data?.length)throw new Error('Нет рабочего пространства');
    let cached={};try{cached=JSON.parse(localStorage.getItem('pervichka_workspace_v1')||'{}')}catch(_){}
    workspaceId=(mr.data.find(x=>x.workspace_id===cached.id)||mr.data[0]).workspace_id;
    const or=await sb.from('organizations').select('id,name').eq('workspace_id',workspaceId);
    if(or.error)throw or.error;
    const target=(or.data||[]).find(x=>/здобников|колхоз/i.test(x.name));
    if(!target)throw new Error('Не найдена организация Колхоз');
    orgId=target.id;$('orgLabel').value=target.name;
    guestMode=false;
   }catch(error){console.warn('Общий журнал недоступен, открываю локальный режим',error)}
  }
  if(!orgId){
   guestMode=true;userId='guest';workspaceId='';orgId=GUEST_ORG_ID;
   $('orgLabel').value='ИП Здобникова С. С.';
  }
  $('storageModeNotice').textContent=guestMode
   ? (staffAccessKey?'Форма для сотрудников. Черновики и отправленные списания сохраняются в общей базе и сразу доступны администратору.'
     :'Для сохранения в общую базу откройте персональную ссылку, которую предоставил администратор.')
   : 'Документы сохраняются в общем облачном журнале.';
  $('screen').hidden=false;
  newForm(false);
  // The editor works immediately; neither the full catalog nor journal fetch
  // may block search, draft recovery or entering a writeoff.
  const issues=[];
  loadJournal().catch(e=>{
   console.warn('Не удалось открыть журнал списаний',e);
   const holder=$('journal');if(holder)holder.textContent='Журнал временно недоступен. Нажмите «Обновить».';
  });
  const requestId=new URLSearchParams(location.search).get('writeoff');
  if(requestId){
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)){
    say('Некорректная ссылка на списание.','error');
   }else{
    let linked=journalData.find(x=>x.id===requestId);
    if(!linked&&guestMode)linked=readLocalJournal().find(x=>x.id===requestId);
    if(!linked&&!guestMode){
     const reply=await sb.from('kolhoz_writeoffs').select('id,workspace_id,organization_id,doc_date,shift,warehouse,staff_name,items,status,created_by,created_at,updated_at,submitted_at')
      .eq('organization_id',orgId).eq('id',requestId).maybeSingle();
     if(reply.error)throw reply.error;
     linked=reply.data;
    }
    if(linked){fillDocument(linked);say('Документ открыт из общего журнала. Доступны печать и Excel.','success')}
    else say('Документ не найден. Возможно, он удалён или недоступен вашему аккаунту.','error');
   }
  }else if(!restore()){
   const lastStaffDraft=guestMode&&staffAccessKey
    ?readLocalJournal().filter(x=>x.status==='draft'&&getStaffWriter(x.id))
      .sort((a,b)=>String(b.updated_at||'').localeCompare(String(a.updated_at||'')))[0]
    :null;
   if(lastStaffDraft){
    fillDocument(lastStaffDraft);
    say('Восстановлен последний сохранённый в общей базе черновик. Можно продолжать заполнение.','success');
   }else say(issues.length?'Форма открыта. '+issues.join('; '):'Страница готова: '+(guestMode?'передача в общий журнал '+(staffAccessKey?'подключена.':'ожидает ссылку сотрудника.'):'подключён общий журнал.'),issues.length?'error':'success');
  }
 }catch(e){console.error(e);say('Не удалось открыть списания: '+(e?.name==='AbortError'?'сервер не ответил за 15 секунд':(e.message||e)),'error');$('stateBadge').textContent='Ошибка'}
}
$('addRowBtn').addEventListener('click',()=>{entries.push(blank());paintRows();persist()});
for(const field of ['docDate','shift','warehouse','staffName'])$(field).addEventListener('change',persist);
$('docDate').addEventListener('focus',()=>{$('docDate').min=today()});
window.addEventListener('focus',()=>{$('docDate').min=today()});
window.addEventListener('pageshow',()=>{$('docDate').min=today()});
$('newBtn').addEventListener('click',()=>newForm());
$('saveBtn').addEventListener('click',saveDraft);
$('submitBtn').addEventListener('click',submit);
$('excelBtn').addEventListener('click',()=>exportWriteoffStyled());
$('printBtn').addEventListener('click',()=>printWriteoff());
$('reloadBtn').addEventListener('click',()=>loadJournal().catch(e=>say('Ошибка журнала: '+e.message,'error')));
for(const id of ['statusFilter','dateFrom','dateTo'])$(id).addEventListener('change',()=>loadJournal().catch(e=>say('Ошибка журнала: '+e.message,'error')));
$('journal').addEventListener('click',onJournalClick);
$('jumpJournalBtn').addEventListener('click',()=>document.getElementById('employeeJournalSection').scrollIntoView({behavior:'smooth',block:'start'}));
init();