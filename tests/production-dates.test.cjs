// Production date-picker regression tests. Run with:
//   node tests/production-dates.test.cjs
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const source=fs.readFileSync('production-morning.js','utf8');
const bridge=fs.readFileSync('production-bridge.js','utf8');

class Select{
  constructor(){this._value='';this.disabled=true;this.values=[]}
  set innerHTML(markup){
    this.values=[...String(markup).matchAll(/<option value="([^"]*)"/g)].map(x=>x[1]);
    this._value='';
  }
  get innerHTML(){return this.values.join('|')}
  set value(v){this._value=this.values.includes(v)?v:''}
  get value(){return this._value}
}
const ids=[
  'morningSheetSelect','morningDateInput','morningStatus','morningPreview',
  'morningColumnPicker','morningExportBtn','morningExportBKBtn',
  'morningExportPKBtn','morningWorkbookInfo','morningManualFileStatus'
];
const elements=new Map(ids.map(id=>[id,id==='morningSheetSelect'?new Select():
  {value:'',textContent:'',innerHTML:'',hidden:true}]));
const document={
  addEventListener(){},
  getElementById(id){return elements.get(id)||null},
  querySelectorAll(){return []}
};
const sandbox={document,console,Date,Intl,setTimeout,clearTimeout};
const ctx=vm.createContext(sandbox);
vm.runInContext(source,ctx,{filename:'production-morning.js'});
ctx.morningAnalyze=(book,date)=>({
  sheet:ctx.morningDateBook(book,date),date,
  documents:[{items:[],warehouse:'Бухара кухня'},{items:[],warehouse:'Правда кухня'}],
  warnings:[],selected:{label:'iiko'},needsColumn:false
});
ctx.morningPrintResult=()=>ctx.morningSyncSheetPicker();
const state=vm.runInContext('morningState',ctx);
const selection=elements.get('morningSheetSelect'),date=elements.get('morningDateInput');

const cases={
  '02.12Ср':[2,12,null],
  '2.12.2026':[2,12,2026],
  'План 02.12 Пт':[2,12,null],
  '2026-12-02':[2,12,2026],
  'ИТОГО':null
};
for(const [name,expected] of Object.entries(cases)){
  const got=ctx.morningParseSheetDate(name);
  if(expected===null)assert.equal(got,null,name);
  else assert.deepEqual([got.day,got.month,got.year],expected,name);
}

date.value='2026-12-01';
ctx.morningPrepareBook({SheetNames:['Свод','01.12Вт','02.12Ср','План 04.12 Пт','02.01Сб'],Sheets:{}},'ПЛАН ПРОИЗВОДСТВА.xlsx');
assert.equal(selection.disabled,false);
assert.equal(state.result.sheet,'01.12Вт');
assert.equal(selection.values.length,6,'All actual Excel tabs are visible, including summary tabs');
selection.value='02.12Ср';ctx.morningSelectSheet();
assert.equal(date.value,'2026-12-02');
assert.equal(state.selectedSheet,'02.12Ср');
assert.equal(state.result.sheet,'02.12Ср');
assert.equal(selection.value,'02.12Ср');
date.value='2026-12-04';ctx.morningDateChanged();
assert.equal(state.result.sheet,'План 04.12 Пт');
assert.equal(state.selectedSheet,'');
date.value='2026-12-31';
selection.value='02.01Сб';ctx.morningSelectSheet();
assert.equal(date.value,'2027-01-02','Yearless dates resolve across New Year');
assert.equal(state.result.sheet,'02.01Сб');

const oldDataDate='2026-11-11T11:41:43.261Z';
ctx.morningSetSource('Последний сохранённый план с MAIN',oldDataDate);
assert.match(elements.get('morningWorkbookInfo').textContent,/2026/);
assert.match(elements.get('morningWorkbookInfo').textContent,/ВНИМАНИЕ/);

date.value='2026-12-01';
ctx.morningPrepareBook({SheetNames:['Свод','Проверка'],Sheets:{}},'another.xlsx');
assert.equal(selection.disabled,false,'Undated workbook still allows inspecting sheet names');
assert.equal(selection.values.length,3);
selection.value='Свод';ctx.morningSelectSheet();
assert.match(elements.get('morningStatus').textContent,/не удалось определить календарную дату/);

date.value='2026-12-02';
ctx.morningPrepareBook({SheetNames:['02.12Ср','Свод'],Sheets:{}},'with-summary.xlsx');
assert.ok(state.result,'A dated sheet should prepare an act');
selection.value='Свод';ctx.morningSelectSheet();
assert.equal(state.result,null,'Choosing an undated tab must clear previous acts');
assert.equal(elements.get('morningExportBKBtn').hidden,true);

date.value='2026-12-02';
ctx.morningPrepareBook({SheetNames:['02.12Ср','03.12Чт'],Sheets:{}},'plan.xlsx');
ctx.morningAnalyze=()=>{throw Error('An Excel row has an unexpected layout')};
ctx.morningBuildSelectedDate();
assert.equal(selection.disabled,false,'A preview parse failure never disables the date selector');
assert.ok(selection.values.includes('03.12Чт'));

assert.match(html,/id="morningWorkbookInfo"/);
assert.match(html,/production-morning\.js\?v=20261201-stable-date-source4/);
assert.match(html,/production-bridge\.js\?v=20261201-stale-source-check2/);
assert.match(bridge,/morningSetSource\('Последний сохранённый план с MAIN'/);
assert.match(bridge,/const ws=morningSheetOnDemand\(book,sheet\)/);

(async()=>{
  ctx.morningPrepareFromBytes=()=>{state.book={SheetNames:['02.12Ср'],Sheets:{}}};
  ctx.morningSaveLocalWorkbook=async()=>{throw Error('storage is full')};
  const file={name:'plan.xlsx',lastModified:Date.parse('2026-12-01'),arrayBuffer:async()=>new ArrayBuffer(4)};
  await ctx.morningLoadManualBlob(file);
  assert.match(elements.get('morningManualFileStatus').textContent,/Файл выбран/);
  console.log('Production date selection: all regression tests passed');
})().catch(err=>{console.error(err);process.exitCode=1});
