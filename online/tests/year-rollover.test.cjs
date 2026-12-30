const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {JSDOM}=require('jsdom');
const decemberArchive=require('./fixtures/year-rollover.cjs');

async function boot(t,{archive=decemberArchive(),clock='2027-01-01T00:30:00',afterLoad}={}){
  const dom=new JSDOM('<div id="app"></div>',{runScripts:'outside-only',url:'http://localhost/#overview'});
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
  return {run,read,doc:win.document};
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
