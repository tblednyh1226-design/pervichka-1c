// Regression: manual Excel through the file chooser, independent of MAIN.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const src=fs.readFileSync('production-morning.js','utf8');
class Select{
  constructor(){this._value='';this.values=[];this.disabled=true}
  set innerHTML(markup){this.values=[...String(markup).matchAll(/<option value="([^"]*)"/g)].map(x=>x[1]);this._value=''}
  get innerHTML(){return this.values.join('|')}
  set value(v){this._value=this.values.includes(String(v))?String(v):''}
  get value(){return this._value}
}
const ids=[
  'morningSheetSelect','morningDateInput','morningStatus','morningPreview',
  'morningColumnPicker','morningExportBtn','morningExportBKBtn',
  'morningExportPKBtn','morningWorkbookInfo','morningManualFileStatus'
];
const elements=new Map(ids.map(id=>[id,id==='morningSheetSelect'?new Select():{value:'',textContent:'',hidden:true,innerHTML:''}]));
const document={getElementById:id=>elements.get(id)||null,addEventListener(){},querySelectorAll(){return []}};
const workbookTabs={
  first:['Свод','09.12Ср','10.12Чт'],
  second:['11.12Пт','12.12Сб'],
  newfile:['13.12Вс','14.12Пн']
};
const readCalls=[];
const XLSX={
  read(bytes,opts){
    readCalls.push({tag:bytes.tag,options:opts});
    const names=workbookTabs[bytes.tag];
    if(!names)throw Error('Unknown fixture workbook');
    if(opts.bookSheets)return {SheetNames:names};
    if(opts.sheets)return {SheetNames:names,Sheets:{[opts.sheets]:{'!ref':'A1:D20'}}};
    throw Error('Unexpected non-lazy XLSX read');
  }
};
let invalidations=0,localSaves=0;
const ctx=vm.createContext({
  document,XLSX,console,Date,Intl,setTimeout,clearTimeout,
  iikoDraftInvalidate:()=>invalidations++
});
vm.runInContext(src,ctx,{filename:'production-morning.js'});
ctx.morningSaveLocalWorkbook=async()=>{localSaves++};
ctx.morningAnalyze=(book,date)=>{
  const sheet=ctx.morningDateBook(book,date);
  const ws=ctx.morningSheetOnDemand(book,sheet);
  assert.equal(ws['!ref'],'A1:D20');
  return {sheet,date,needsColumn:false,selected:{label:'iiko'},warnings:[],documents:[
    {warehouse:'Бухара кухня',items:[{name:'Блюдо',quantity:2}]},
    {warehouse:'Правда кухня',items:[{name:'Пирог',quantity:3}]}
  ]};
};
ctx.morningPrintResult=()=>{
  ctx.morningSyncSheetPicker();
  elements.get('morningExportBKBtn').hidden=false;
  elements.get('morningExportPKBtn').hidden=false;
};
const state=vm.runInContext('morningState',ctx);
const date=elements.get('morningDateInput');
const picker=elements.get('morningSheetSelect');
const file=(tag)=>({
  name:'ПЛАН ПРОИЗВОДСТВА.xlsx',
  size:9000000,
  lastModified:Date.parse('2026-12-11T00:00:00Z'),
  arrayBuffer:async()=>({tag,byteLength:9000000})
});
(async()=>{
  assert.ok(html.indexOf('id="manualMorningPlan"')<html.indexOf('id="planBridge"'),'Manual importer must appear before MAIN');
  assert.match(html,/id="morningManualBrowseBtn"/);
  assert.match(html,/id="morningManualFile"[^>]*accept="\.xlsx,\.xls/);
  assert.match(html,/id="planBridgeOptional"/);
  assert.match(html,/production-morning\.js\?v=[0-9a-z-]+/);

  // The chosen calendar day does not exist in the file; the selector must
  // still show its actual tabs instead of producing an error/blocking MAIN.
  date.value='2026-12-11';
  const input={files:[file('first')],value:'C:\\fakepath\\plan.xlsx'};
  await ctx.morningLoadManualFile(input);
  assert.equal(input.value,'','Selecting the same file again must be possible');
  assert.equal(state.result,null,'No false default-date act');
  assert.equal(picker.disabled,false);
  assert.ok(picker.values.includes('10.12Чт'));
  assert.match(elements.get('morningStatus').textContent,/Выберите день из списка/);
  assert.match(elements.get('morningManualFileStatus').textContent,/Файл загружен/);
  picker.value='10.12Чт';ctx.morningSelectSheet();
  assert.equal(date.value,'2026-12-10');
  assert.equal(state.result.sheet,'10.12Чт');
  assert.equal(elements.get('morningExportBKBtn').hidden,false);

  // Selecting a replacement Excel must immediately clear old exportable acts.
  date.value='2026-12-10';
  await ctx.morningLoadManualBlob(file('second'));
  assert.equal(state.result,null);
  assert.equal(elements.get('morningExportBKBtn').hidden,true);
  assert.ok(!picker.values.includes('10.12Чт'));
  picker.value='12.12Сб';ctx.morningSelectSheet();
  assert.equal(state.result.sheet,'12.12Сб');
  assert.equal(date.value,'2026-12-12');

  // An invalid replacement also invalidates old acts, not only the UI.
  await ctx.morningLoadManualBlob({name:'wrong.pdf',size:100,arrayBuffer:async()=>({tag:'first'})});
  assert.equal(state.result,null);
  assert.equal(state.book,null);
  assert.equal(picker.disabled,true);
  assert.match(elements.get('morningStatus').textContent,/Ошибка ручной загрузки/);

  // Competing file reads: the first result must not overwrite the second.
  let finishOld;
  const slow={name:'old.xlsx',size:100,arrayBuffer:()=>new Promise(resolve=>{finishOld=resolve})};
  const oldUpload=ctx.morningLoadManualBlob(slow);
  const newUpload=ctx.morningLoadManualBlob(file('newfile'));
  await newUpload;
  finishOld({tag:'first',byteLength:100});
  await oldUpload;
  assert.ok(picker.values.includes('14.12Пн'));
  assert.ok(!picker.values.includes('10.12Чт'));
  assert.equal(state.fileName,'ПЛАН ПРОИЗВОДСТВА.xlsx');
  assert.ok(readCalls.some(call=>call.options.bookSheets));
  assert.ok(readCalls.some(call=>call.options.sheets==='10.12Чт'));
  assert.ok(invalidations>=4);
  assert.equal(localSaves,3);
  console.log('Manual Excel uploader: all tests passed (no MAIN or iiko requests)');
})().catch(err=>{console.error(err);process.exitCode=1});
