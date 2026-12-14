/* Date-selected production act preparation. Does not contact iiko or post documents. */
let morningState={book:null,bytes:null,fileName:'',result:null,selectedColumn:null,selectedSheet:'',sourceReadyAt:null,sourceLabel:'',manualImportSeq:0};

function morningNorm(v) {
  return String(v??'').toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim();
}
function morningEscape(v) {
  return typeof esc==='function'?esc(v):String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function morningTomorrowMoscow(now=new Date()) {
  const f=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric'}).formatToParts(now);
  const val=k=>Number(f.find(x=>x.type===k).value);
  const d=new Date(Date.UTC(val('year'),val('month')-1,val('day')+1));
  return {iso:d.toISOString().slice(0,10),day:String(d.getUTCDate()).padStart(2,'0'),month:String(d.getUTCMonth()+1).padStart(2,'0'),year:String(d.getUTCFullYear())};
}
// All dates refer to the production day in Moscow; never use browser-local UTC conversion.
function morningDateFromISO(iso) {
  const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso||''));
  if(!match)throw Error('Выберите дату приготовления.');
  const [year,month,day]=match.slice(1).map(Number);
  const parsed=new Date(Date.UTC(year,month-1,day));
  if(parsed.getUTCFullYear()!==year||parsed.getUTCMonth()+1!==month||parsed.getUTCDate()!==day){
    throw Error('Некорректная дата приготовления.');
  }
  return {iso:match[0],year:match[1],month:match[2],day:match[3]};
}
function morningInitDate() {
  const input=document.getElementById('morningDateInput');
  if(input&&!input.value)input.value=morningTomorrowMoscow().iso;
}
function morningSelectedDate() {
  morningInitDate();
  return morningDateFromISO(document.getElementById('morningDateInput')?.value);
}
function morningDateChanged() {
  // An explicit calendar-date change takes priority over an earlier sheet pick.
  morningState.selectedSheet='';
  if(morningState.book)morningSyncSheetPicker();
  if(!morningState.book){
    const status=document.getElementById('morningStatus');
    if(status)status.textContent='Дата выбрана. Загрузите Excel с компьютера и выберите нужный лист.';
    return;
  }
  morningBuildSelectedDate();
}
function morningBuildSelectedDate() {
  const status=document.getElementById('morningStatus');
  const area=document.getElementById('morningPreview');
  const picker=document.getElementById('morningColumnPicker');
  const exportBtn=document.getElementById('morningExportBtn');
  morningState.result=null;
  if(typeof iikoDraftInvalidate==='function')iikoDraftInvalidate('Дата изменена. Повтори проверку пакета iiko.');
  if(area)area.innerHTML='';
  for(const id of ['morningExportBtn','morningExportBKBtn','morningExportPKBtn']){
    const button=document.getElementById(id);
    if(button)button.hidden=true;
  }
  if(picker)picker.hidden=true;
  try{
    const date=morningSelectedDate();
    if(!morningState.book)throw Error('Сначала выберите Excel с компьютера через Проводник.');
    if(status)status.textContent='Ищу лист за '+date.day+'.'+date.month+'.'+date.year+' и столбец iiko…';
    morningState.result=morningAnalyze(morningState.book,date,null);
    morningPrintResult();
    morningSyncSheetPicker();
  }catch(e){
    if(status)status.textContent='Не удалось подготовить акты: '+(e.message||e);
    if(typeof iikoDraftInvalidate==='function')iikoDraftInvalidate('Акты не подготовлены: '+(e.message||e)+'. Сверка iiko не выполнена.');
    // Never leave the date picker unpopulated after an unsuccessful preview.
    if(morningState.book)morningSyncSheetPicker();
  }
}
document.addEventListener('DOMContentLoaded',morningInitDate);

// Read the date from a worksheet name, including common prefixes/suffixes.
// Names such as "02.12Ср", "План 02.12 Ср", "2.12.2026" and "2026-12-02"
// should all be selectable; summary tabs are not production dates.
function morningParseSheetDate(sheet){
  const label=String(sheet||'');
  const iso=/(?:^|[^\d])((?:19|20)\d{2})[-.\/](0?[1-9]|1[0-2])[-.\/](0?[1-9]|[12]\d|3[01])(?!\d)/.exec(label);
  const local=iso?null:/(?:^|[^\d])(0?[1-9]|[12]\d|3[01])\s*[.\/-]\s*(0?[1-9]|1[0-2])(?:(?:\s*[.\/-]\s*)(\d{4}|\d{2}))?(?!\d)/.exec(label);
  if(!iso&&!local)return null;
  const day=Number(iso?iso[3]:local[1]),month=Number(iso?iso[2]:local[2]);
  const rawYear=iso?Number(iso[1]):local[3]?Number(local[3]):null;
  const year=rawYear===null?null:rawYear<100?2000+rawYear:rawYear;
  // Yearless tab names can include 29 February; use a leap year to validate
  // their day/month combination, then resolve the real year on selection.
  const check=new Date(Date.UTC(year||2000,month-1,day));
  if(check.getUTCDate()!==day||check.getUTCMonth()+1!==month)return null;
  return {day,month,year};
}
function morningMatchSheet(name,date){
  const parsed=morningParseSheetDate(name);
  return Boolean(parsed&&parsed.day===Number(date.day)&&parsed.month===Number(date.month)&&
    (parsed.year===null||parsed.year===Number(date.year)));
}
// Always report which workbook is actually in memory. Selecting an Excel tab
// does not fetch a fresh plan from MAIN, so old files must be obvious.
function morningSetSource(label,readyAt){
  morningState.sourceLabel=String(label||'');
  morningState.sourceReadyAt=readyAt||null;
  morningRenderWorkbookInfo();
}
function morningRenderWorkbookInfo(){
  const el=document.getElementById('morningWorkbookInfo');
  if(!el)return;
  const book=morningState.book;
  if(!book?.SheetNames?.length){
    el.textContent='Excel ещё не загружен. Выберите файл через Проводник.';
    return;
  }
  const dated=book.SheetNames.filter(x=>morningParseSheetDate(x));
  const recent=dated.slice(-8);
  let txt='Загружен файл «'+morningState.fileName+'» — всего вкладок: '+book.SheetNames.length+
    ', с распознанной датой: '+dated.length+'.';
  if(recent.length)txt+=' Последние вкладки с датами: '+recent.join(' · ')+'.';
  else txt+=' Названия вкладок не содержат дат в распознаваемом формате.';
  if(morningState.sourceLabel)txt+=' Источник: '+morningState.sourceLabel+'.';
  if(morningState.sourceReadyAt){
    const stamp=new Date(morningState.sourceReadyAt);
    if(Number.isFinite(stamp.getTime())){
      txt+=' Файл создан: '+stamp.toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК.';
      if(Date.now()-stamp.getTime()>48*60*60*1000)
        txt+=' ВНИМАНИЕ: сохранённому файлу больше двух суток. Для актуальных дат нужен новый план.';
    }
  }
  el.textContent=txt;
}

function morningSyncSheetPicker(){
  const picker=document.getElementById('morningSheetSelect');
  if(!picker)return;
  const names=morningState.book?.SheetNames||[];
  const choices=names.filter(name=>morningParseSheetDate(name));
  if(!choices.length){
    // Show sheet names rather than an unusable disabled selector. Unknown
    // formats will be reported clearly on selection instead of hidden.
    picker.innerHTML='<option value="">Не распознаны даты: проверьте названия вкладок</option>'+
      names.map(n=>'<option value="'+morningEscape(n)+'">'+morningEscape(n)+'</option>').join('');
    picker.disabled=!names.length;
    morningState.selectedSheet='';
    morningRenderWorkbookInfo();
    return;
  }
  picker.disabled=false;
  // Always expose all actual workbook tabs. A strange date format must be
  // visible to the operator instead of silently vanishing from the list.
  // Non-date tabs are labelled and cannot be used to prepare a cooking act.
  picker.innerHTML='<option value="">Выберите день из Excel</option>'+names.map(name=>
    '<option value="'+morningEscape(name)+'">'+morningEscape(name)+
    (morningParseSheetDate(name)?'':' (дата не распознана)')+'</option>').join('');
  let date=null;
  try{date=morningSelectedDate()}catch(_e){}
  const matches=date?choices.filter(name=>morningMatchSheet(name,date)):[];
  const manual=morningState.selectedSheet;
  if(manual&&matches.includes(manual)){
    picker.value=manual;
  }else{
    morningState.selectedSheet='';
    picker.value=matches.length===1?matches[0]:'';
  }
  morningRenderWorkbookInfo();
}
function morningSelectSheet(){
  const picker=document.getElementById('morningSheetSelect');
  const chosen=String(picker?.value||'');
  if(!chosen||!morningState.book?.SheetNames.includes(chosen))return;
  const entry=morningParseSheetDate(chosen);
  if(!entry){
    // The operator selected a non-day sheet: invalidate any previous
    // prepared act to avoid exporting the wrong day by mistake.
    morningState.selectedSheet='';
    morningState.result=null;
    const preview=document.getElementById('morningPreview');
    if(preview)preview.innerHTML='';
    for(const id of ['morningExportBtn','morningExportBKBtn','morningExportPKBtn']){
      const button=document.getElementById(id);
      if(button)button.hidden=true;
    }
    if(typeof iikoDraftInvalidate==='function')
      iikoDraftInvalidate('Выбрана вкладка без даты — акты сняты с выгрузки.');
    const status=document.getElementById('morningStatus');
    if(status)status.textContent='Вкладка «'+chosen+'» есть в Excel, но в названии не удалось определить календарную дату. Выберите датированный лист.';
    return;
  }
  const dateInput=document.getElementById('morningDateInput');
  let reference=String(dateInput?.value||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(reference))reference=morningTomorrowMoscow().iso;
  let year=entry.year;
  if(year===null){
    const refYear=Number(reference.slice(0,4)),refTime=Date.parse(reference+'T12:00:00Z');
    // Yearless dates near New Year belong to the closest calendar year.
    const options=[refYear-2,refYear-1,refYear,refYear+1,refYear+2]
      .map(y=>({y,iso:y+'-'+String(entry.month).padStart(2,'0')+'-'+String(entry.day).padStart(2,'0')}))
      .filter(x=>{try{morningDateFromISO(x.iso);return true}catch(_e){return false}})
      .sort((a,b)=>Math.abs(Date.parse(a.iso+'T12:00:00Z')-refTime)-
                    Math.abs(Date.parse(b.iso+'T12:00:00Z')-refTime));
    if(!options.length)throw Error('Для выбранной вкладки не удалось определить год.');
    year=options[0].y;
  }
  const iso=String(year)+'-'+String(entry.month).padStart(2,'0')+'-'+String(entry.day).padStart(2,'0');
  morningDateFromISO(iso);
  morningState.selectedSheet=chosen;
  if(dateInput)dateInput.value=iso;
  morningBuildSelectedDate();
}

function morningRgb(color){
  if(!color||typeof color.rgb!=='string')return null;
  const raw=color.rgb.replace(/^#/,'').toUpperCase();
  const hex=raw.length===8?raw.slice(2):raw;
  if(!/^[0-9A-F]{6}$/.test(hex))return null;
  return [parseInt(hex.slice(0,2),16),parseInt(hex.slice(2,4),16),parseInt(hex.slice(4,6),16)];
}
function morningIsBlue(cell){
  const fill=cell&&cell.s&&cell.s.fill;
  if(!fill||fill.patternType==='none')return false;
  const rgb=morningRgb(fill.fgColor)||morningRgb(fill.bgColor);
  if(!rgb)return false;
  const [r,g,b]=rgb;
  // Neutral grey and green cells cannot match; allow both pale and saturated sky blue.
  return b-r>=13 && b-g>=4 && g-r>=-10 && b>=110;
}
function morningNumber(v){
  if(typeof v==='number')return Number.isFinite(v)?v:null;
  const s=String(v??'').replace(/\s/g,'').replace(',','.').trim();
  if(!/^\d+(?:\.\d+)?$/.test(s))return null;
  const n=Number(s);
  return Number.isFinite(n)?n:null;
}
function morningDateBook(book,date){
  // When the user explicitly picks an Excel tab, use that exact worksheet.
  // Never look for another similarly named tab and silently overwrite the pick.
  const manuallySelected=morningState.selectedSheet;
  if(manuallySelected&&book.SheetNames.includes(manuallySelected)&&morningMatchSheet(manuallySelected,date))
    return manuallySelected;
  const names=book.SheetNames.filter(n=>morningMatchSheet(n,date));
  if(!names.length)throw Error('Нет вкладки с датой '+date.day+'.'+date.month+'.'+date.year+'. Выберите дату из списка вкладок Excel ниже.');
  if(names.length!==1)throw Error('На эту дату найдено несколько вкладок: '+names.join(', ')+'. Выберите нужную непосредственно из списка Excel.');
  return names[0];
}
function morningGetHeader(rows){
  for(let r=0;r<Math.min(rows.length,55);r++){
    const row=rows[r]||[];
    for(let c=0;c<Math.min(row.length,12);c++){
      if(/^(наименование|наименование блюда|блюдо|название блюда)$/.test(morningNorm(row[c]))){
        return {row:r,nameCol:c,codeCol:c>0?c-1:null};
      }
    }
  }
  throw Error('Не найдена строка заголовка «Наименование». Не выбираю блюда по предположению.');
}
// Quantities come exclusively from the column headed "iiko" on the selected date sheet.
function morningIikoColumn(ws,rows,header){
  const range=ws['!ref']?XLSX.utils.decode_range(ws['!ref']):null;
  if(!range)throw Error('Лист Excel пуст.');
  const matches=new Map();
  // Plan headers can span multiple lines. Scan around the header, not throughout dishes.
  const from=Math.max(0,header.row-6),to=Math.min(rows.length-1,header.row+1);
  for(let r=from;r<=to;r++){
    for(let c=range.s.c;c<=range.e.c;c++){
      const title=morningNorm(rows[r]?.[c]).replace(/[:.]$/,'').trim();
      if(title==='iiko'&&!matches.has(c)){
        matches.set(c,{col:c,label:XLSX.utils.encode_col(c),name:'iiko',headerRow:r});
      }
    }
  }
  if(!matches.size)throw Error('На листе не найден столбец «iiko». Количества из других столбцов не используются.');
  if(matches.size!==1)throw Error('На листе найдено несколько столбцов «iiko»: '+
    [...matches.values()].map(x=>x.label).join(', ')+'. Оставьте один столбец для выгрузки.');
  const selected=[...matches.values()][0];
  selected.numeric=0;
  for(let r=header.row+1;r<rows.length;r++){
    const value=morningNumber(rows[r]?.[selected.col]);
    if(value!==null&&value>0)selected.numeric++;
  }
  if(!selected.numeric)throw Error('Столбец «iiko» ('+selected.label+') найден, но в нём нет положительных количеств.');
  return selected;
}
function morningIsGroup(txt){
  return /^(выпечка|кондитерские изделия|холодные закуски|первые блюда|вторые блюда|гарниры|напитки|компоты|десерты|салаты|блюда для завтраков|завтраки|завтрак|допы|дополнительный ассортимент|дополнительные товары|хлеб|комплексные обеды|комплексный обед|прочее)(\s*[:.]?)$/i.test(morningNorm(txt));
}
function morningFindSections(rows,header){
  let pastryStart=-1,compoteLast=-1,extrasStart=-1,nextAfterPastry=rows.length;
  for(let i=header.row+1;i<rows.length;i++){
    const row=rows[i]||[];
    const n=morningNorm(row[header.nameCol]);
    const first=morningNorm(row[0]);
    const text=[n,first];
    const isPastry=text.some(t=>/^(выпечка|кондитерская выпечка|булочные изделия|хлебобулочные изделия)\s*:?\s*$/.test(t));
    if(isPastry&&pastryStart<0){pastryStart=i;continue}
    if(pastryStart<0){
      // "Допы" between compotes and pastry are not food for production or
      // transfer documents. Once the extras section begins, never accept
      // more compote-looking names as part of the primary kitchen list.
      if(extrasStart<0&&text.some(t=>/^(допы|дополнительный ассортимент|дополнительные товары)(\s*[:.]?)$/.test(t)))
        extrasStart=i;
      if(extrasStart<0&&text.some(t=>/^компот(?:ы|\s|$|[:.])/.test(t)))compoteLast=i;
    }else if(i>pastryStart && (morningIsGroup(n)||morningIsGroup(first))){
      nextAfterPastry=i;break;
    }
  }
  if(pastryStart<0)throw Error('Не найден заголовок раздела «Выпечка». Нельзя надёжно распределить блюда на БК и ПК.');
  if(compoteLast>=pastryStart)throw Error('Компоты расположены после выпечки — проверьте структуру листа.');
  return {pastryStart,compoteLast,extrasStart,nextAfterPastry};
}
function morningLargePieInPieces(name,weight){
  // Plan quantities for large pies are whole pies, even when the
  // source unit is labelled "кус.". Convert raw quantities to 8 slices.
  const dish=morningNorm(name);
  if(!/(?:^|[^а-я])пирог(?:и|ов|а|ом)?(?=$|[^а-я])/u.test(dish))return false;
  if(/пирож|мини[\s-]*пирог|маленьк|песочн/u.test(dish))return false;
  return true;
}
function morningExtract(rows,header,col,from,to,warnings,convertLargePies=false){
  const result=[];
  for(let r=from;r<to;r++){
    const row=rows[r]||[];
    const name=String(row[header.nameCol]??'').trim();
    if(!name||morningIsGroup(name)||morningIsGroup(row[0])||/^(всего|итого|остаток|сумма|план|дата|заказ)/i.test(morningNorm(name)))continue;
    const raw=row[col];
    if(raw===null||raw===undefined||raw==='')continue;
    const quantity=morningNumber(raw);
    if(quantity===null){
      if(/[0-9]/.test(String(raw)))warnings.push('Строка '+(r+1)+': количество «'+String(raw)+'» не распознано ('+name+')');
      continue;
    }
    if(quantity<=0)continue;
    const code=header.codeCol===null?'':String(row[header.codeCol]??'').trim();
    const weight=String(row[header.nameCol+1]??'').trim();
    const slices=convertLargePies&&morningLargePieInPieces(name,weight);
    const finalQuantity=slices?quantity*8:quantity;
    result.push({
      name,quantity:finalQuantity,code,weight,sourceRow:r+1,
      ...(slices?{sourceQuantity:quantity,conversionFactor:8,quantityUnit:'кус.'}:{})
    });
  }
  return result;
}
// Parse only the selected day. The original Excel bytes remain in memory for changing dates.
function morningSheetOnDemand(book,name){
  if(book.Sheets&&book.Sheets[name])return book.Sheets[name];
  if(!morningState.bytes)throw Error('Для выбранного листа требуется повторно загрузить Excel.');
  const partial=XLSX.read(morningState.bytes,{
    type:'array',sheets:name,cellDates:true,cellStyles:false,
    cellFormula:false,cellHTML:false,cellText:false
  });
  const worksheet=partial.Sheets?.[name];
  if(!worksheet)throw Error('Не удалось прочитать лист «'+name+'».');
  if(!book.Sheets)book.Sheets={};
  book.Sheets[name]=worksheet;
  return worksheet;
}
function morningAnalyze(book,date){
  if(typeof XLSX==='undefined')throw Error('Модуль Excel не загружен');
  const sheet=morningDateBook(book,date);
  const ws=morningSheetOnDemand(book,sheet);
  const rows=XLSX.utils.sheet_to_json(ws,{header:1,defval:'',raw:true});
  const header=morningGetHeader(rows);
  const chosen=morningIikoColumn(ws,rows,header);
  const columns={iiko:chosen,candidates:[chosen]};
  const bounds=morningFindSections(rows,header);
  const warnings=[];
  // Do not include "допы" in the kitchen if the compote boundary cannot
  // be detected. Better stop than silently send the wrong nomenclature.
  if(bounds.compoteLast<0)throw Error('Не найдена последняя строка компота до «Допы/Выпечка». Чтобы не включить допы в документы, формирование остановлено. Проверьте лист Excel.');
  const breakfastEnd=bounds.compoteLast+1;
  if(bounds.compoteLast>=0&&breakfastEnd<bounds.pastryStart){
    const extra=morningExtract(rows,header,chosen.col,breakfastEnd,bounds.pastryStart,[]);
    if(extra.length)warnings.push('После последней строки компота и до выпечки есть ещё '+extra.length+' строк с количеством: они не включены в БК.');
  }
  const bk=morningExtract(rows,header,chosen.col,header.row+1,breakfastEnd,warnings);
  const pk=morningExtract(rows,header,chosen.col,bounds.pastryStart+1,bounds.nextAfterPastry,warnings,true);
  if(!bk.length)warnings.push('На Бухара кухня не найдено блюд с положительным количеством.');
  if(!pk.length)warnings.push('На Правда кухня не найдено выпечки с положительным количеством.');
  const documents=[
    {type:'production',date:date.iso,warehouse:'Бухара кухня',posted:false,items:bk},
    {type:'production',date:date.iso,warehouse:'Правда кухня',posted:false,items:pk}
  ];
  return {sheet,date,header,columns,selected:chosen,bounds,documents,warnings,needsColumn:false};
}
// Preview status must not confuse a missing catalogue item with a lost
// correspondence. Live send readiness is still validated separately.
function morningMappedStatus(name){
  const state=typeof iikoDraftState!=='undefined'?iikoDraftState:null;
  const device=typeof planGuestStored==='function'?planGuestStored()?.deviceId:'';
  const matchingDevice=Boolean(state?.mappingDevice===device&&device);
  const key=typeof iikoDraftSourceKey==='function'?iikoDraftSourceKey(name):morningNorm(name);
  const saved=matchingDevice?state?.mappings?.get(key):null;
  const live=typeof iikoLiveState!=='undefined'?iikoLiveState:null;
  const catalogVerified=Boolean(state?.mappingLoaded&&state.catalogCount&&
    live?.connected&&live.mainDevice===device&&
    typeof iikoDraftResolveProduct==='function');
  if(!catalogVerified){
    if(saved?.target_name)
      return {label:'Сохранено в MAIN: '+saved.target_name+' (ожидает проверки iiko)',state:'saved'};
    if(live?.lastCatalogError)
      return {label:'Не проверено: справочник iiko недоступен',state:'pending'};
    return {label:'Ожидает загрузки справочника iiko',state:'pending'};
  }
  const found=iikoDraftResolveProduct({name});
  if(found.product)return {label:found.product.name,state:'matched'};
  if(saved?.target_name){
    return {label:'Сохранено: '+saved.target_name+' — проверить в iiko',state:'saved'};
  }
  if(typeof iikoLiveState!=='undefined'&&iikoLiveState.catalogIsSubset&&
     !iikoLiveState.catalogScopeKeys?.has(key)){
    return {label:'Проверяю блюдо для выбранной даты',state:'pending'};
  }
  return {label:'Нет соответствия — выберите ниже',state:'missing'};
}
function morningMappedName(name){return morningMappedStatus(name).label}
function morningRefreshMatchLabels(){
  const nodes=[...document.querySelectorAll('[data-morning-match]')];
  let matched=0,saved=0,pending=0,missing=0;
  for(const el of nodes){
    const value=morningMappedStatus(el.dataset.morningMatch);
    el.textContent=value.label;
    el.dataset.morningState=value.state;
    if(value.state==='matched')matched++;
    else if(value.state==='saved')saved++;
    else if(value.state==='pending')pending++;
    else missing++;
  }
  const summary=document.getElementById('morningMatchingSummary');
  if(summary&&nodes.length){
    const detail=['Проверено '+matched+' из '+nodes.length+' позиций'];
    if(saved)detail.push(saved+' сохранено в MAIN, но ещё требует проверки актуального ID');
    if(pending)detail.push(pending+' ожидает загрузки справочника');
    if(missing)detail.push(missing+' без подтверждённого соответствия');
    const live=typeof iikoLiveState!=='undefined'?iikoLiveState:null;
    const failure=String(live?.lastCatalogError||'');
    summary.textContent=detail.join(' · ')+
      (failure?' · Справочник iiko не загрузился: '+failure.slice(0,240):
        '. Это предварительный просмотр; для отправки сверка выполняется ниже.');
    summary.style.color=failure?'#b42318':'';
    const retry=document.getElementById('morningRetryCatalogBtn');
    if(retry)retry.hidden=!failure;
  }
}
function morningPrintResult(){
  const area=document.getElementById('morningPreview');
  const status=document.getElementById('morningStatus');
  const picker=document.getElementById('morningColumnPicker');
  const exportBtn=document.getElementById('morningExportBtn');
  const r=morningState.result;
  if(!area||!status||!r)return;
  if(picker)picker.hidden=true; // No manual override: only the iiko column.
  if(exportBtn)exportBtn.hidden=Boolean(r.needsColumn);
  for(const [code,index] of [['BK',0],['PK',1]]){
    const button=document.getElementById('morningExport'+code+'Btn');
    if(button)button.hidden=Boolean(r.needsColumn||!r.documents?.[index]);
  }
  if(r.needsColumn)return;
  const cards=r.documents.map(d=>{
    const sum=d.items.reduce((s,x)=>s+x.quantity,0);
    // Weight is kept in the source records for validation, but not displayed in the act preview.
    const body=d.items.map(x=>{
      const match=morningMappedStatus(x.name);
      return '<tr><td>'+morningEscape(x.name)+'</td>'+
        '<td data-morning-match="'+morningEscape(x.name)+
        '" data-morning-state="'+morningEscape(match.state)+'">'+
        morningEscape(match.label)+'</td><td>'+morningEscape(x.quantity)+'</td></tr>';
    }).join('');
    return '<details open><summary><b>Акт приготовления · '+morningEscape(d.warehouse)+'</b> · '+d.items.length+' поз. · '+sum+' шт.</summary><div class="tablewrap"><table class="nomtable morning-acts-table"><thead><tr><th>Блюдо из плана</th><th>Номенклатура iiko (сверка)</th><th>Количество</th></tr></thead><tbody>'+body+'</tbody></table></div></details>'
  }).join('');
  const warnings=r.warnings.length?'<p style="color:#9d4b17"><b>Проверить:</b> '+r.warnings.map(morningEscape).join('; ')+'</p>':'';
  const slices=r.documents.flatMap(d=>d.items.filter(x=>x.conversionFactor===8));
  const convertedPies=slices.reduce((n,x)=>n+x.sourceQuantity,0);
  const convertedPieces=slices.reduce((n,x)=>n+x.quantity,0);
  const conversionNote=slices.length?'<p><b>Большие пироги:</b> '+morningEscape(convertedPies)+
    ' пирогов × 8 = '+morningEscape(convertedPieces)+' кусков. В акты включены куски.</p>':'';
  area.innerHTML='<p>Дата актов: <b>'+r.date.day+'.'+r.date.month+'.'+r.date.year+'</b>. Вкладка: <b>'+morningEscape(r.sheet)+'</b>. Источник количеств — iiko (столбец <b>'+morningEscape(r.selected.label)+'</b>).</p>'+warnings+conversionNote+
    '<p id="morningMatchingSummary" class="muted" role="status"></p>'+
    '<p id="morningCatalogConnectionStatus" class="muted" role="status">Начинаю проверку блюд и складов iiko…</p>'+
    '<button id="morningRetryCatalogBtn" type="button" hidden onclick="iikoLiveConnect()">Повторить проверку справочника iiko</button>'+cards;
  morningRefreshMatchLabels();
  status.textContent='Предпросмотр готов. Это НЕ документы iiko. Никаких перемещений, расходных и проведения.';
  if(typeof iikoDraftAutoCheck==='function')iikoDraftAutoCheck();
  if(typeof iikoLiveEnsureCatalog==='function')void iikoLiveEnsureCatalog();
}
function morningPrepareBook(book,name,bytes=null){
  morningState.selectedSheet='';
  morningState.sourceReadyAt=null;morningState.sourceLabel='';
  morningState.book=book;morningState.bytes=bytes;morningState.fileName=name||'План производства.xlsx';
  morningState.result=null;morningState.selectedColumn=null;
  if(typeof iikoDraftInvalidate==='function')iikoDraftInvalidate('Загружен другой Excel. Проверь акты перед выгрузкой.');
  morningSyncSheetPicker();
  // Prefer the calendar date only when that day really exists in this file.
  // Otherwise let the operator choose an actual Excel tab, not an old/default date.
  let date=null;
  try{date=morningSelectedDate()}catch(_e){}
  const matches=date?book.SheetNames.filter(n=>morningMatchSheet(n,date)):[];
  if(matches.length===1){
    morningBuildSelectedDate();
  }else{
    const preview=document.getElementById('morningPreview');
    const status=document.getElementById('morningStatus');
    if(preview)preview.innerHTML='';
    for(const id of ['morningExportBtn','morningExportBKBtn','morningExportPKBtn']){
      const button=document.getElementById(id);
      if(button)button.hidden=true;
    }
    const dated=book.SheetNames.filter(n=>morningParseSheetDate(n));
    if(status)status.textContent=matches.length>1?
      'В Excel несколько листов на эту дату. Выберите нужную вкладку в списке.':
      dated.length?
      'Excel загружен. Выберите день из списка вкладок Excel и сформируйте акты. MAIN не требуется.':
      'Excel загружен, но вкладки с датами не найдены. Проверьте, что выбран именно план производства.';
  }
}
function morningPrepareFromBytes(bytes,name){
  if(typeof XLSX==='undefined')throw Error('Модуль Excel не загружен');
  const metadata=XLSX.read(bytes,{type:'array',bookSheets:true});
  if(!metadata.SheetNames?.length)throw Error('В Excel нет листов');
  const book={SheetNames:metadata.SheetNames,Sheets:{}};
  morningPrepareBook(book,name,bytes);
  return book;
}
function morningExportPreview(which='ALL'){
  const r=morningState.result;
  if(!['ALL','BK','PK'].includes(which))throw Error('Неизвестный акт приготовления');
  if(!r||r.needsColumn||!Array.isArray(r.documents)||r.documents.length!==2){
    const status=document.getElementById('morningStatus');
    if(status)status.textContent='Сначала сформируйте два акта приготовления за выбранную дату.';
    return;
  }
  if(typeof XLSX==='undefined'||!XLSX.utils?.aoa_to_sheet||!XLSX.writeFile){
    const status=document.getElementById('morningStatus');
    if(status)status.textContent='Не загружен модуль Excel. Обновите страницу и повторите скачивание.';
    return;
  }
  const book=XLSX.utils.book_new();
  const selected=which==='ALL'?r.documents.map((doc,index)=>({doc,index})):
    [{doc:r.documents[which==='BK'?0:1],index:which==='BK'?0:1}];
  const palette={header:'155EEF',light:'EAF2FF',dark:'101828',muted:'667085',border:'D0D5DD'};
  for(const {doc,index} of selected){
    const name=index===0?'Бухара кухня':'Правда кухня';
    const items=doc.items||[];
    const total=items.reduce((sum,item)=>sum+Number(item.quantity||0),0);
    const rows=[
      ['АКТ ПРИГОТОВЛЕНИЯ — '+name,''],
      ['Дата приготовления',r.date.iso],
      ['Вкладка плана',r.sheet],
      ['Столбец количеств iiko',r.selected.label],
      ['Статус',items.some(item=>item.conversionFactor===8)
        ?'Для проверки: большие пироги ×8 (куски). В iiko не отправлено'
        :'Для проверки, в iiko не отправлено'],
      ['Блюдо','Количество'],
      ...items.map(item=>[String(item.name||''),Number(item.quantity)||0]),
      ['ИТОГО',total]
    ];
    const sheet=XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols']=[{wch:56},{wch:25}];
    sheet['!rows']=[{hpt:30},{hpt:22},{hpt:22},{hpt:22},{hpt:22},{hpt:26}];
    sheet['!merges']=[{s:{r:0,c:0},e:{r:0,c:1}}];
    sheet['!autofilter']={ref:'A6:B'+(items.length+6)};
    for(let row=0;row<rows.length;row++){
      for(let col=0;col<2;col++){
        const ref=XLSX.utils.encode_cell({r:row,c:col});
        const cell=sheet[ref];if(!cell)continue;
        if(row===0)cell.s={font:{bold:true,color:{rgb:'FFFFFF'},sz:15},fill:{fgColor:{rgb:palette.header}},alignment:{vertical:'center'}};
        else if(row===5)cell.s={font:{bold:true,color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:palette.header}},alignment:{vertical:'center'},border:{bottom:{style:'thin',color:{rgb:palette.border}}}};
        else if(row===rows.length-1)cell.s={font:{bold:true,color:{rgb:palette.dark}},fill:{fgColor:{rgb:palette.light}},border:{top:{style:'thin',color:{rgb:palette.border}}}};
        else if(row>=6)cell.s={font:{color:{rgb:palette.dark}},alignment:{vertical:'center',wrapText:true},border:{bottom:{style:'hair',color:{rgb:'E5E7EB'}}}};
        else cell.s={font:{color:{rgb:col===0?palette.muted:palette.dark},bold:col===0},alignment:{vertical:'center',wrapText:col===1}};
        if(col===1&&row>=6&&typeof cell.v==='number')cell.z='0.##';
      }
    }
    XLSX.utils.book_append_sheet(book,sheet,name);
  }
  if((r.warnings||[]).length){
    const rows=[['ЗАМЕЧАНИЯ К ПЛАНУ'],['Дата приготовления',r.date.iso],['Лист Excel',r.sheet],['Причина для проверки'],...r.warnings.map(x=>[String(x)])];
    const notes=XLSX.utils.aoa_to_sheet(rows);
    notes['!cols']=[{wch:105},{wch:24}];
    notes['!merges']=[{s:{r:0,c:0},e:{r:0,c:1}}];
    for(let row=0;row<rows.length;row++){
      const cell=notes['A'+(row+1)];if(!cell)continue;
      cell.s=row===0?{font:{bold:true,color:{rgb:'FFFFFF'},sz:14},fill:{fgColor:{rgb:palette.header}}}:
        {alignment:{vertical:'top',wrapText:true},font:{color:{rgb:palette.dark}}};
    }
    notes['!rows']=rows.map((_,i)=>({hpt:i>=4?50:24}));
    XLSX.utils.book_append_sheet(book,notes,'Замечания');
  }
  const filename=which==='ALL'?
    'Акты приготовления '+r.date.iso+' БК и ПК.xlsx':
    'Акт приготовления '+r.date.iso+' '+which+'.xlsx';
  XLSX.writeFile(book,filename,{bookType:'xlsx',compression:true});
}

// Manual file selection does not require the MAIN agent to be online.
async function morningLoadManualBlob(file){
  if(typeof currentWorkbookUploadFile==='function')return await currentWorkbookUploadFile(file);
  if(!file)return;
  const requestId=++morningState.manualImportSeq;
  const status=document.getElementById('morningStatus');
  const fileStatus=document.getElementById('morningManualFileStatus');
  // Block exports from a previous file immediately, even while a large XLSX
  // is being read. Late completion of an older read cannot overwrite a new file.
  morningState.result=null;
  morningState.book=null;morningState.bytes=null;
  morningState.fileName='';morningState.selectedSheet='';
  morningState.sourceLabel='';morningState.sourceReadyAt=null;
  morningSyncSheetPicker();
  if(typeof iikoDraftInvalidate==='function')iikoDraftInvalidate('Загружается новый Excel. Предыдущие акты сняты с выгрузки.');
  const preview=document.getElementById('morningPreview');
  if(preview)preview.innerHTML='';
  for(const id of ['morningExportBtn','morningExportBKBtn','morningExportPKBtn']){
    const button=document.getElementById(id);
    if(button)button.hidden=true;
  }
  try{
    if(!/\.xlsx?$/i.test(String(file.name||'')))throw Error('Выберите план производства в формате .xlsx или .xls.');
    if(file.size>35*1024*1024)throw Error('Excel больше 35 МБ. Проверьте выбранный файл.');
    if(fileStatus)fileStatus.textContent='Открываю: '+file.name+'…';
    if(status)status.textContent='Читаю листы Excel. MAIN не нужен.';
    const bytes=await file.arrayBuffer();
    if(requestId!==morningState.manualImportSeq)return;
    morningPrepareFromBytes(bytes,file.name);
    morningSetSource('Загружен вручную через Проводник',file.lastModified||null);
    const count=morningState.book.SheetNames.filter(n=>morningParseSheetDate(n)).length;
    if(fileStatus)fileStatus.textContent='Файл загружен: '+file.name+'. Листов: '+
      morningState.book.SheetNames.length+', с датами: '+count+'. '+
      (morningState.result?'Акты сформированы; проверьте БК и ПК.':'Теперь выберите день из Excel ниже.');
    try{
      await morningSaveLocalWorkbook(bytes,file.name);
    }catch(error){
      // A local IndexedDB quota/private-mode error must not break file imports.
      console.warn('POMOGATOR_LOCAL_EXCEL_CACHE_FAILED',String(error?.message||error));
    }
  }catch(err){
    if(requestId!==morningState.manualImportSeq)return;
    const message='Ошибка ручной загрузки: '+(err?.message||err);
    if(status)status.textContent=message;
    if(fileStatus)fileStatus.textContent=message;
  }
}
async function morningLoadManualFile(input){
  const file=input?.files?.[0];
  if(!file)return;
  await morningLoadManualBlob(file);
  input.value='';
}
function morningDropManualFile(event){
  event.preventDefault();
  const file=event.dataTransfer?.files?.[0];
  if(file)void morningLoadManualBlob(file);
}


// Keep the last manually selected workbook in this browser, without sending it to a server.
function morningLocalDb(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('pomogator-manual-production',1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('files'))req.result.createObjectStore('files');};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function morningSaveLocalWorkbook(bytes,name){
  const db=await morningLocalDb();
  try{
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('files','readwrite');
      tx.objectStore('files').put({bytes,name,savedAt:Date.now()},'latest');
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
    });
  }finally{db.close();}
}
async function morningLoadSavedWorkbook(){
  const db=await morningLocalDb();
  let item;
  try{
    item=await new Promise((resolve,reject)=>{
      const req=db.transaction('files','readonly').objectStore('files').get('latest');
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
  }finally{db.close();}
  if(!item)return false;
  morningPrepareFromBytes(item.bytes,item.name);
  morningSetSource('Последняя локальная копия',item.savedAt||null);
  const el=document.getElementById('morningManualFileStatus');
  if(el)el.textContent='Открыт сохранённый файл: '+item.name;
  return true;
}
async function morningOpenLastAvailable(){
  if(typeof currentWorkbookOpen==='function')return await currentWorkbookOpen();
  try{
    if(await morningLoadSavedWorkbook())return;
  }catch(e){
    const el=document.getElementById('morningManualFileStatus');
    if(el)el.textContent='Локальный файл не открылся: '+(e.message||e);
  }
  if(typeof planBridgeLoadLatest==='function')await planBridgeLoadLatest();
}
