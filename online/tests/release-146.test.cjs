const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.resolve(__dirname,'../../desktop/assets');
function setup(){
 let id=0;
 const ctx=vm.createContext({location:{hash:''},console,TextEncoder,structuredClone,crypto:{randomUUID:()=>String(++id)},
   clock:'2026-03-01T00:30:00+01:00',document:{querySelector:()=>null}});
 ctx.window=ctx;
 const run=s=>vm.runInContext(s,ctx);
 run('const Date=class extends globalThis.Date{constructor(...a){super(...(a.length?a:[clock]))}}');
 for(const name of ['accounting','payments','schedule','finance','app']){
  run(fs.readFileSync(path.join(root,name+'.js'),'utf8').replace(/\ninit\(\);\s*$/,''));
 }
 run(`state.members=[{name:'Ada'},{name:'Leo'}];
 state.categories=[{id:'food',name:'Spesa',group:'Casa'}];
 state.accounts=state.members.map(({name},i)=>({id:'c'+i,type:'bank',owner:name,label:name,opening_on:'2026-01-01',opening_cents:10000}));
 const move=(i,n)=>({id:'t'+i,kind:'expense',account_id:'c'+i,owner:state.members[i].name,merchant:'Market',amount_cents:n,category:'food',occurred_on:'2026-03-05'});
 const transfer={...move(0,3000),kind:'transfer',counterparty_account_id:'c1'};
 const forecast=o=>financialForecast(o,'2026-03-01','2026-03-31');
 `);
 const preview=(grid,sheet='Prova')=>{
  ctx.grid=grid;ctx.sheet=sheet;
  return run(`importSession={file:{name:'demo.csv'},accountId:'c0',parsed:{sheet,sheets:[sheet],rows:grid.map((cells,i)=>({cells,source_row:i+1}))}};
  importSession.mapping=inferHeader(importSession.parsed);buildCandidates();importSession.candidates`);
 };
 return {run,preview};
}
const head=['Data','Descrizione','Importo'],date='05/03/2026';
test('Dare/Avere and Uscite/Entrate use both columns, even with zero placeholders',()=>{
 for(const cols of [['Dare','Avere'],['Uscite','Entrate'],['Dare (EUR)','Avere (EUR)']]){
  const {preview}=setup();
  const rows=preview([['Data','Descrizione',...cols],[date,'Market','20,00',''],[date,'Stipendio','0','1.250,00']]);
  assert.deepEqual(Array.from(rows,t=>[t.kind,t.amount_cents]),[['expense',2000],['income',125000]]);
 }
});
test('signed amounts, operation dates, explicit description and manual mapping',()=>{
 const {preview,run}=setup();
 const rows=preview([['Data operazione','Descrizione','Importo'],[date,'Market','-20,00']]);
 assert.equal(rows[0].merchant,'Market');assert.equal(rows[0].kind,'expense');
 assert.equal(run("importSession.mapping.desc=0;buildCandidates();importSession.candidates.length"),0);
});
test('ambiguous two-sided entries are held for review, not netted',()=>{
 const {preview,run}=setup();
 assert.equal(preview([['Data','Descrizione','Dare','Avere'],[date,'Market','7','9']]).length,0);
 assert.equal(run('importSession.invalid'),1);
});
test('refund survives preview and final duplicate check without changing existing data',async()=>{
 const {preview,run}=setup();
 run("state.transactions=[move(0,2000)];const original=JSON.stringify(state.transactions[0])");
 const rows=preview([head,[date,'Market','20,00'],[date,'Market','-20,00']]);
 assert.equal(rows[0].selected,true);assert.equal(rows[1].selected,false);
 await run(`confirm=()=>true;fetchJSON=async()=>{};persistLocal=async()=>{};render=()=>{};toast=()=>{};
 document.createElement=()=>({addEventListener(){}});commitImport()`);
 assert.equal(run('JSON.stringify(state.transactions[0])===original'),true);
 assert.equal(run('state.transactions.length'),2);
 assert.equal(run("accountDelta('c0','2026-03-01','2026-03-31')"),0);
 assert.equal(preview([head,[date,'Market','20,00']])[0].selected,false);
});
test('opposite signs within a file and on legacy EC rows are distinct',()=>{
 const {preview,run}=setup();
 const r=preview([head,[date,'Market','-20,00'],[date,'Market','20,00']]);
 assert.equal(r[1].selected,true);
 run("state.transactions=[{...move(0,2000),source_key:'EC-Test:2'}]");
 assert.equal(preview([head,[date,'Market','20,00']],'EC-Test')[0].selected,true);
});
test('single unchecked withdrawal can enable and disable confirmation',()=>{
 const {preview,run}=setup();
 preview([head,[date,'Prelievo bancomat','-20,00']]);
 run(`const btn={disabled:true};document.querySelector=s=>s.includes('commit-bank-import')?btn:null;
 const toggle=checked=>handleAccountingChange({target:{matches:()=>false,closest:()=>({dataset:{importRow:0}}),dataset:{importCol:'selected'},checked}})`);
 assert.equal(run('toggle(true);btn.disabled'),false);assert.equal(run('toggle(false);btn.disabled'),true);
});
test('local dates including summer and year rollover, without reopening Quadra',()=>{
 const old=process.env.TZ;
 try{
  process.env.TZ='Europe/Rome';
  const {run}=setup();
  assert.equal(run('today'),'2026-03-01');
  assert.equal(run("clock='2026-07-01T01:30:00+02:00';refreshLocalDay();today"),'2026-07-01');
  assert.equal(run("clock='2027-01-01T00:05:00+01:00';refreshLocalDay();presentMonth"),'2027-01');
 }finally{if(old===undefined)delete process.env.TZ;else process.env.TZ=old;}
});
for(const [name,code] of [
 ['outgoing',"state.transactions=[transfer]"],
 ['incoming',"state.transactions=[{...transfer,owner:'Leo',account_id:'c1',account_direction:'in',counterparty_account_id:'c0'}]"],
 ['recurring',"state.recurring=[rec]"],
 ['linked',"state.recurring=[rec];state.transactions=[{...transfer,payment_ref_kind:'recurring',payment_ref_id:'r',payment_slot:'2026-03'}]"]
])test('both sides of '+name+' transfers, no double count or false warning',()=>{
 const {run}=setup();
 run("const rec={...transfer,id:'r',title:'Giroconto',schedule_type:'transfer',frequency:'monthly',due_day:5,start_on:'2026-03-01'};"+code);
 const before=run('JSON.stringify(state)');
 for(const [owner,total] of [['Ada',7000],['Leo',13000],['Famiglia',20000]]){
  const p=run("forecast('"+owner+"')");
  assert.equal(p.future,total);assert.equal(p.rows.reduce((s,r)=>s+r.future,0),total);
  assert.equal(p.events.length,1);assert.equal(p.incoming+p.outgoing,0);assert.equal(p.issues.unassigned,0);
 }
 assert.equal(run('JSON.stringify(state)'),before);
});
test('family budget stays global while personal budgets and month stay scoped',()=>{
 const {run}=setup();
 run(`state.transactions=[move(0,4000),move(1,8000),{...move(0,1500),occurred_on:'2026-02-01'}];
 state.budgets=['Famiglia','Ada','Leo'].map((owner,i)=>({id:'b'+i,category:'food',owner,amount_cents:10000}));
 ui.owner='Ada';ui.month='2026-02';ui.budgetMonth='2026-03'`);
 const s=run('renderBudgets()').replace(/\s+/g,' ');
 assert.match(s,/120,00 €/);assert.match(s,/40,00 €/);assert.match(s,/120%/);
 assert.doesNotMatch(s,/data-edit-budget="b2"/);assert.match(s,/Marzo 2026/);
 assert.equal(run("ui.budgetMonth='2026-02';renderBudgets().includes(fmt(1500))"),true);
 assert.equal(run("ui.month"),'2026-02');
});
test('a saved expense rule cannot reverse a refund',()=>{
 const {preview,run}=setup();
 run("state.import_rules=[{pattern:'market',category:'food',kind:'expense'}]");
 const rows=preview([head,[date,'Market','-20,00'],[date,'Market','20,00']]);
 assert.equal(rows[1].kind,'income');assert.equal(rows[1].selected,true);
});
test('manual column choices switch between signed amounts and debit/credit',()=>{
 const {preview,run}=setup();
 preview([['Data','Descrizione','Importo','A','B'],[date,'Market','20','20','0']]);
 run(`render=()=>{};
 const mapColumn=(key,value)=>handleAccountingChange({target:{matches:q=>q==='[data-import-map]',dataset:{importMap:key},value}});
 mapColumn('debit','3');mapColumn('credit','4')`);
 assert.equal(run('importSession.candidates[0].kind'),'expense');
 run("mapColumn('amount','2')");
 assert.equal(run('importSession.candidates[0].kind'),'income');
 assert.equal(run('importSession.mapping.credit'),-1);
});
