const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const XLSX=require('xlsx');
const fflate=require('fflate');
const root=path.resolve(__dirname,'../..');
const DAY=86400000;
function context(){
  let id=0;
  const ctx=vm.createContext({Blob,TextDecoder,TextEncoder,Uint8Array,XLSX,fflate,
    state:{accounts:[{id:'bank',owner:'Test',type:'bank'}],transactions:[],categories:[],import_rules:[]},
    uniqueId:()=>String(++id),normMerchant:s=>String(s??'').toLowerCase().trim(),
    defaultCategory:()=> 'category'});
  ctx.window=ctx;
  vm.runInContext(fs.readFileSync(path.join(root,'online/data-tools.js'),'utf8'),ctx);
  vm.runInContext(fs.readFileSync(path.join(root,'desktop/assets/accounting.js'),'utf8'),ctx);
  return ctx;
}
function serial(y,m,d,date1904=false){
  return (Date.UTC(y,m-1,d)-Date.UTC(date1904?1904:1899,date1904?0:11,date1904?1:30))/DAY;
}
function workbook(rows,{format='mm-dd-yy',date1904=false}={}){
  const book=XLSX.utils.book_new();
  book.Workbook={WBProps:{date1904}};
  const ws=XLSX.utils.aoa_to_sheet(rows);
  for(let r=1;r<rows.length;r++){
    const c=ws['A'+(r+1)];if(c?.t==='n')c.z=format;
  }
  XLSX.utils.book_append_sheet(book,ws,'Movimenti');
  return new Blob([XLSX.write(book,{type:'array',bookType:'xlsx'})]);
}
function candidates(ctx,parsed){
  ctx.parsed=parsed;
  return JSON.parse(vm.runInContext("importSession={file:{name:'test.xlsx'},parsed,accountId:'bank',mapping:inferHeader(parsed),candidates:[],invalid:0};buildCandidates();JSON.stringify({rows:importSession.candidates,invalid:importSession.invalid})",ctx));
}
test('all 74 movements are recognized with original October dates; no 30-row cutoff',async()=>{
  const ctx=context();
  const days=[...Array.from({length:30},(_,i)=>1+Math.floor(i*12/30)),...Array.from({length:44},(_,i)=>13+Math.floor(i*19/44))];
  const rows=[['Data','Operazione','Dettagli','Categoria','Importo'],...days.map((d,i)=>[serial(2026,10,d),'Esercente fittizio '+i,'','',''+(-i-1)+',50'])];
  // Numeric amounts, as in a bank XLSX. No real customer records are used.
  rows.slice(1).forEach((r,i)=>r[4]=-i-1.5);
  const parsed=await ctx.QuadraData.parseImport(workbook(rows),'test.xlsx','');
  assert.equal(parsed.rows.length,75);
  const result=candidates(ctx,parsed);
  assert.equal(result.invalid,0);
  assert.equal(result.rows.length,74);
  assert.deepEqual(result.rows.map(t=>t.occurred_on),days.map(d=>'2026-10-'+String(d).padStart(2,'0')));
  assert.equal(result.rows[0].amount_cents,150);
  assert.equal(result.rows.at(-1).amount_cents,7450);
  assert.equal(result.rows.at(-1).source_row,75);
});
test('custom date formats, time fractions, leap days and the 1904 epoch preserve calendar dates',async()=>{
  for(const date1904 of [false,true]){
    const ctx=context();
    const rows=[['Data','Operazione','Importo'],[serial(2028,2,29,date1904)+.99,'Test 1',12.34],[serial(2026,10,13,date1904),'Test 2',-50]];
    const parsed=await ctx.QuadraData.parseImport(workbook(rows,{date1904,format:'dd/mm/yyyy hh:mm'}),'test.xlsx','');
    const result=candidates(ctx,parsed);
    assert.equal(result.invalid,0);
    assert.deepEqual(result.rows.map(t=>t.occurred_on),['2028-02-29','2026-10-13']);
    assert.deepEqual(result.rows.map(t=>t.amount_cents),[1234,5000]);
  }
});
test('Italian text dates in XLSX and CSV remain day-first; invalid dates stay invalid',async()=>{
  const ctx=context(),rows=[['Data','Operazione','Importo'],['01/10/2026','Test 1','-12,34'],['31/10/2026','Test 2','20,00'],['31/02/2026','Invalid','-1']];
  for(const [blob,name] of [[workbook(rows),'test.xlsx'],[new Blob([rows.map(r=>r.join(';')).join('\n')]),'test.csv']]){
    const parsed=await ctx.QuadraData.parseImport(blob,name,'');
    const result=candidates(ctx,parsed);
    assert.deepEqual(result.rows.map(t=>t.occurred_on),['2026-10-01','2026-10-31']);
    assert.equal(result.invalid,1);
    assert.equal(result.rows[0].amount_cents,1234);
  }
});
test('source row and date lookup respect the worksheet starting cell',async()=>{
  const ctx=context(),book=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet([['Data','Operazione','Importo'],[serial(2026,10,31),'Test',-12]],{origin:'B3'});
  ws.B4.z='mm-dd-yy';XLSX.utils.book_append_sheet(book,ws,'Offset');
  const parsed=await ctx.QuadraData.parseImport(new Blob([XLSX.write(book,{type:'array',bookType:'xlsx'})]),'test.xlsx','');
  assert.equal(parsed.rows[0].source_row,3);
  assert.equal(parsed.rows[1].source_row,4);
  const result=candidates(ctx,parsed);
  assert.equal(result.rows[0].occurred_on,'2026-10-31');
});
test('bank debit and credit in XLSX and CSV preserve descriptions, signs and refunds',async()=>{
 const rows=[['Data operazione','Descrizione','Dare','Avere'],['05/03/2026','Market',20,0],['05/03/2026','Market',0,20],['06/03/2026','Stipendio','',1250]];
 const ctx=context();
 for(const [file,name] of [[workbook(rows),'bank.xlsx'],[new Blob([rows.map(r=>r.join(';')).join('\n')]),'bank.csv']]){
   const parsed=await ctx.QuadraData.parseImport(file,name,'');
   const result=candidates(ctx,parsed);
   assert.equal(result.invalid,0);
   assert.deepEqual(result.rows.map(t=>[t.merchant,t.kind,t.amount_cents,t.selected]),[
     ['Market','expense',2000,true],['Market','income',2000,true],['Stipendio','income',125000,true]
   ]);
 }
});
