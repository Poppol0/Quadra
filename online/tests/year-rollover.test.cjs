const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {JSDOM}=require('jsdom');
const decemberArchive=require('./fixtures/year-rollover.cjs');

async function boot(t,{archive=decemberArchive(),clock='2027-01-01T00:30:00',afterLoad}={}){
  const dom=new JSDOM('<div id="app"></div>',{runScripts:'outside-only',pretendToBeVisual:true,url:'http://localhost/#overview'});
  t.after(()=>dom.window.close());
  const win=dom.window;
  Object.assign(win,{TextEncoder,TextDecoder,structuredClone});
  const run=code=>vm.runInContext(code,dom.getInternalVMContext());
  const read=expr=>JSON.parse(run('JSON.stringify('+expr+')'));
  const root=path.resolve(__dirname,'../..');
  win.Date=class extends Date{
    constructor(...args){super(...(args.length?args:[clock]));}
    static now(){return Date.parse(clock);}
  };
  const writes=[];
  win.fetch=async (url,options)=>{
    if(options.method&&options.method!=='GET')writes.push(url);
    if(url==='/api/storage'&&afterLoad)clock=afterLoad;
    return Response.json(url==='/api/state'?archive:{});
  };
  run(fs.readFileSync(path.join(root,'online/data-tools.js'),'utf8'));
  win.QuadraData.validate(archive);
  for(const name of ['accounting','payments','schedule','finance','notifications','app']){
    const js=fs.readFileSync(path.join(root,'desktop/assets',name+'.js'),'utf8');
    run(js.replace(/\ninit\(\);\s*$/,''));
  }
  await run('init()');
  assert.ok(win.document.querySelector('.layout'),win.document.body.textContent.slice(0,100));
  assert.deepEqual(writes,[]);
  assert.deepEqual(read('state'),archive);
  const setTime=value=>{clock=value;};
  const signal=name=>{
    const target=['focus','pageshow'].includes(name)?win:win.document;
    target.dispatchEvent(new win.Event(name));
  };
  return {run,read,doc:win.document,setTime,signal,writes};
}

test('January opens year 2027, Q1 and January even if the last entry was in December',async t=>{
  const {doc,read,run}=await boot(t);
  assert.deepEqual(read('[ui.year,ui.quarter,ui.month,ui.scheduleMonth,ui.periodMode]'),
    [2027,1,'2027-01','2027-01','year']);
  assert.equal(doc.querySelector('[data-period-year]').value,'2027');
  assert.deepEqual(read('[selectedPeriod().start,selectedPeriod().end,periodTx().length]'),
    ['2027-01-01','2027-12-31',0]);
  doc.querySelector('[data-period-mode="month"]').click();
  assert.equal(doc.querySelector('[data-period-month]').value,'1');
  doc.querySelector('[data-month="-1"]').click();
  run('render()');
  assert.deepEqual(read('[ui.year,ui.quarter,ui.month,periodTx().length]'),[2026,4,'2026-12',3]);
  doc.querySelector('[data-month="1"]').click();
  assert.equal(run('ui.month'),'2027-01');
});

test('the local date at the end of startup wins even when loading crosses midnight',async t=>{
  const {read}=await boot(t,{clock:'2026-12-31T23:59:59',afterLoad:'2027-01-01T00:00:01'});
  assert.deepEqual(read('[today,ui.year,ui.quarter,ui.month,ui.scheduleMonth]'),
    ['2027-01-01',2027,1,'2027-01','2027-01']);
});

for(const [name,day] of [['no transactions',null],['future entry','2028-04-15'],['earlier month','2027-01-20']]){
  test('local month at startup with '+name,async t=>{
    const archive=decemberArchive();
    archive.transactions=day?[{...archive.transactions[0],occurred_on:day}]:[];
    const {read}=await boot(t,{archive,clock:'2027-07-01T00:30:00'});
    assert.deepEqual(read('[ui.year,ui.month,ui.quarter]'),[2027,'2027-07',3]);
  });
}

test('closing balance becomes opening balance with or without a statement; unknown stays unknown',async t=>{
  const {read,run}=await boot(t);
  assert.deepEqual(read('reconciliation(state.statements[0])'),{calculated:250000,diff:0});
  assert.equal(run("previousClosing('bank','2027-01-01')"),250000);
  for(const withStatement of [true,false]){
    if(!withStatement)run('state.statements=[]');
    assert.deepEqual(read("[balanceAt('bank','2026-12-31'),balanceBefore('bank','2027-01-01'),balanceAt('bank','2027-01-01')]"),
      [250000,250000,250000]);
  }
  run('delete state.accounts[0].opening_cents');
  assert.equal(run("balanceAt('bank','2027-01-01')"),null);
});

test('January entries do not leak into December or count twice against a statement',async t=>{
  const archive=decemberArchive();
  archive.transactions.push({id:'food',kind:'expense',account_id:'bank',owner:'Ada',
    category:'test',amount_cents:5000,merchant:'Spesa',occurred_on:'2027-01-01'});
  const {read}=await boot(t,{archive});
  assert.deepEqual(read("[balanceBefore('bank','2027-01-01'),balanceAt('bank','2027-01-01'),periodTx().map(x=>x.id)]"),
    [250000,245000,['food']]);
});

test('monthly, quarterly, annual and expiring recurrences respect the boundary and linked payments',async t=>{
  const {run,read}=await boot(t);
  assert.deepEqual(read("pendingPaymentSlots('2026-12-01','2027-01-31').map(s=>[s.id,s.slot])"),
    [['salary','2027-01'],['rent','2027-01'],['loan','2']]);
  run("const dates=r=>getCalendarOccurrences({...state.recurring[1],...r},'2026-12-01','2027-02-28')");
  assert.deepEqual(read("dates({due_day:31})"),['2026-12-31','2027-01-31','2027-02-28']);
  assert.deepEqual(read("dates({frequency:'quarterly',start_on:'2026-10-15'})"),['2027-01-15']);
  assert.deepEqual(read("dates({frequency:'yearly',start_on:'2026-01-15'})"),['2027-01-15']);
  assert.deepEqual(read("dates({end_on:'2026-12-31'})"),['2026-12-15']);
});

test('financing keeps the second installment, principal and last payment date across years',async t=>{
  const {read,run}=await boot(t);
  const status=read('paymentPlanStatus(state.payment_plans[0])');
  assert.equal(status.settled,1);
  assert.deepEqual(status.next,{number:2,date:'2027-01-28'});
  assert.deepEqual(read("['2026-12','2027-01','2027-02','2027-03'].map(m=>financeMonth(financeItems(),m).loan)"),
    [20000,20000,20000,0]);
  assert.deepEqual(read("financeMonth(financeItems(),'2027-02').ending"),['Prestito']);
  const card=run('financeCard(financeItems()[0],0)').replace(/\s+/g,' ');
  assert.match(card,/Rata da piano · 28\/01\/2027/);
  assert.match(card,/Residuo previsto dopo la rata.*190,00 €/);
  assert.equal(run('state.payment_plans[0].finance14.balance'),38000);
});

test('30-day forecasts on either side agree, including after a future payment is linked',async t=>{
  const {run,read}=await boot(t);
  run("const forecast=d=>financialForecast('Famiglia',d,forecastEnd(d,'30'))");
  const check=day=>{
    const p=read("forecast('"+day+"')");
    assert.deepEqual([p.current,p.incoming,p.outgoing,p.future,p.minimum,p.events.length],
      [250000,200000,50000,400000,250000,3]);
  };
  check('2026-12-31');check('2027-01-01');
  assert.deepEqual(read('state'),decemberArchive());
  run("state.transactions.push({...state.transactions[2],id:'jan-loan',occurred_on:'2027-01-28',payment_slot:'2'})");
  check('2027-01-01');
  assert.equal(run("pendingPaymentSlots('2027-01-01','2027-01-31').length"),2);
});

test('all planning horizons cross New Year and stop counting installments after February',async t=>{
  const {run,read}=await boot(t);
  const from='2026-12-31';
  for(const [period,end,events,future] of [
    ['30','2027-01-30',3,400000],
    ['60','2027-03-01',6,550000],
    ['90','2027-03-31',8,720000],
    ['6m','2027-06-30',14,1230000],
    ['12m','2027-12-31',26,2250000]
  ]){
    assert.equal(run(`forecastEnd('${from}','${period}')`),end);
    const p=read(`financialForecast('Famiglia','${from}','${end}')`);
    assert.deepEqual([p.events.length,p.future,p.rows[0].future],[events,future,future]);
  }
  assert.deepEqual(read('state'),decemberArchive());
});

test('a negative bank balance and cross-year transfer do not create household income',async t=>{
  const archive=decemberArchive();
  archive.accounts.push({...archive.accounts[0],id:'second',label:'Secondo conto',opening_cents:-15000});
  archive.transactions.push({id:'transfer',owner:'Ada',account_id:'bank',counterparty_account_id:'second',
    merchant:'Giroconto',category:'test',kind:'transfer',occurred_on:'2027-01-01',amount_cents:20000});
  const {read}=await boot(t,{archive});
  const p=read("financialForecast('Famiglia','2026-12-31','2027-01-01')");
  assert.deepEqual([p.current,p.future,p.incoming,p.outgoing],[235000,235000,0,0]);
  assert.deepEqual(p.rows.map(r=>r.future),[230000,5000]);
  assert.deepEqual(read("state.accounts.map(a=>balanceAt(a.id,'2027-01-01'))"),[230000,5000]);
});

test('yearly confirmations stay in their own year and January dates use the original anchor',async t=>{
  const archive=decemberArchive();
  archive.recurring.push({...archive.recurring[1],id:'policy',title:'Polizza',frequency:'yearly',
    start_on:'2026-01-31',due_day:31,amount_cents:10000});
  archive.transactions.push({...archive.transactions[1],id:'policy-2026',merchant:'Polizza',
    occurred_on:'2026-01-31',amount_cents:10000,payment_ref_id:'policy',payment_slot:'2026'});
  const {read}=await boot(t,{archive});
  assert.deepEqual(read("pendingPaymentSlots('2026-01-01','2027-01-31').filter(s=>s.id==='policy').map(s=>[s.slot,s.date])"),
    [['2027','2027-01-31']]);
  assert.deepEqual(read("planDates({...state.payment_plans[0],first_due_on:'2026-12-31',installment_count:4}).map(d=>d.date)"),
    ['2026-12-31','2027-01-31','2027-02-28','2027-03-31']);
});

const december='2026-12-31T23:59:58';
const january='2027-01-01T00:00:02';

for(const event of ['focus','pageshow','visibilitychange','resume']){
  test(event+' catches up once after sleep even if another action already read the date',async t=>{
    const {doc,read,run,setTime,signal,writes}=await boot(t,{clock:december});
    setTime('2027-04-04T11:30:00');
    run('refreshLocalDay()');
    signal(event);
    assert.deepEqual(read('[today,ui.year,ui.month,ui.quarter,ui.scheduleMonth]'),
      ['2027-04-04',2027,'2027-04',2,'2027-04']);
    const year=doc.querySelector('[data-period-year]');
    assert.equal(year.value,'2027');
    signal('focus');
    signal('visibilitychange');
    assert.equal(doc.querySelector('[data-period-year]'),year);
    assert.deepEqual(writes,[]);
    assert.deepEqual(read('state'),decemberArchive());
  });
}

test('hidden planning view redraws on return even within a month, keeping its horizon',async t=>{
  const {doc,run,setTime,signal}=await boot(t);
  run("ui.page='planning';render()");
  doc.querySelector('[data-forecast-period="60"]').click();
  const range=()=>doc.querySelector('[data-forecast-period] ~ .eyebrow').textContent;
  Object.defineProperty(doc,'visibilityState',{configurable:true,value:'hidden'});
  signal('visibilitychange');
  setTime('2027-01-03T08:00:00');
  signal('resume');
  assert.equal(range(),'01/01/2027 – 02/03/2027');
  Object.defineProperty(doc,'visibilityState',{value:'visible'});
  signal('visibilitychange');
  assert.equal(range(),'03/01/2027 – 04/03/2027');
});

test('manual December stays selected even after stepping away and back, calendar follows today',async t=>{
  const {doc,read,setTime,signal}=await boot(t,{clock:december});
  doc.querySelector('[data-period-mode="month"]').click();
  for(const n of [-1,1])doc.querySelector('[data-month="'+n+'"]').click();
  setTime(january);
  signal('focus');
  assert.deepEqual(read('[ui.year,ui.quarter,ui.month,ui.periodMode,ui.scheduleMonth,periodTx().length]'),
    [2026,4,'2026-12','month','2027-01',3]);
  assert.equal(doc.querySelector('[data-period-month]').value,'12');
});

test('explicit year and quarter survive a year change',async t=>{
  const {doc,read,setTime,signal}=await boot(t,{clock:december});
  doc.querySelector('[data-period-mode="quarter"]').click();
  for(const [name,value] of [['year','2025'],['quarter','2']]){
    const field=doc.querySelector('[data-period-'+name+']');
    field.value=value;
    field.dispatchEvent(new doc.defaultView.Event('change',{bubbles:true}));
  }
  setTime(january);
  signal('pageshow');
  assert.deepEqual(read('[ui.year,ui.quarter,ui.periodMode,selectedPeriod().start]'),[2025,2,'quarter','2025-04-01']);
});

test('calendar day stays pinned independently of ledger, Today resumes tracking',async t=>{
  const {doc,read,run,setTime,signal}=await boot(t,{clock:december});
  run("ui.page='recurring';render()");
  doc.querySelector('[data-schedule-day="2026-12-31"]').click();
  setTime(january);
  signal('focus');
  assert.deepEqual(read('[ui.month,ui.scheduleMonth,ui.scheduleSelectedDay]'),['2027-01','2026-12','2026-12-31']);
  assert.equal(doc.querySelector('.qs-selected').dataset.scheduleDay,'2026-12-31');
  doc.querySelector('[data-schedule-today]').click();
  setTime('2027-02-01T09:00:00');
  signal('resume');
  assert.equal(doc.querySelector('.qs-selected.qs-today').dataset.scheduleDay,'2027-02-01');
});

test('budget and finance navigation stay independent of the automatic ledger',async t=>{
  const {doc,read,run,setTime,signal}=await boot(t,{clock:december});
  run("ui.page='budgets';render()");
  for(const n of [-1,1])doc.querySelector('[data-budget-shift="'+n+'"]').click();
  run("ui.page='finance';render()");
  doc.querySelector('[data-fin="prev"]').click();
  setTime(january);
  signal('focus');
  assert.deepEqual(read('[ui.month,ui.budgetMonth,ui.financeMonth]'),['2027-01','2026-12','2026-11']);
});

test('focused search keeps its caret and text until blur, then catches up',async t=>{
  const {doc,run,setTime,signal}=await boot(t,{clock:december});
  run("ui.page='movements';render()");
  const search=()=>doc.querySelector('[data-field="search"]');
  const field=search();
  field.focus();
  field.value='Stipendio';
  field.dispatchEvent(new doc.defaultView.Event('input',{bubbles:true}));
  field.setSelectionRange(2,4);
  setTime(january);
  signal('focus');
  assert.equal(doc.activeElement,field);
  assert.deepEqual([field.selectionStart,field.selectionEnd],[2,4]);
  field.blur();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(search().value,'Stipendio');
  assert.equal(doc.querySelector('[data-period-year]').value,'2027');
});

test('file selection survives a wake and the ledger updates on navigation',async t=>{
  const {doc,run,setTime,signal}=await boot(t,{clock:december});
  run("ui.page='file-import';render()");
  const input=doc.querySelector('#bank-file');
  assert.ok(input);
  setTime(january);
  signal('resume');
  assert.equal(doc.querySelector('#bank-file'),input);
  run("ui.page='overview';render()");
  assert.equal(doc.querySelector('[data-period-year]').value,'2027');
});
