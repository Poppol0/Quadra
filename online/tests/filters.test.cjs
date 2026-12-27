const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {JSDOM}=require('jsdom');
function setup(t){
 const dom=new JSDOM('<div id="app"></div>',{runScripts:'outside-only',url:'https://quadra.test/#movements'});
 t.after(()=>dom.window.close());
 const run=code=>vm.runInContext(code,dom.getInternalVMContext());
 const doc=dom.window.document;
 const find=selector=>doc.querySelector(selector);
 const change=(selector,value,event='change')=>{
  const el=find(selector);
  if(el.type==='checkbox')el.checked=value;else el.value=value;
  el.dispatchEvent(new dom.window.Event(event,{bubbles:true}));
 };
 for(const name of ['accounting','payments','schedule','finance','app']){
  run(fs.readFileSync(path.resolve(__dirname,'../../desktop/assets',name+'.js'),'utf8').replace(/\ninit\(\);\s*$/,''));
 }
 run(`state.members=[{name:'Ada'},{name:'Leo'}];
 state.categories=[{id:'food',name:'Spesa',group:'Casa'}];
 state.accounts=state.members.map(({name},i)=>({id:'c'+i,type:'bank',owner:name,label:'Banca '+i,opening_on:'2026-01-01',opening_cents:10000}));
 const tx=(i,name)=>({id:'t'+i,owner:state.members[i].name,account_id:'c'+i,kind:'expense',amount_cents:123450,occurred_on:'2026-02-05',merchant:name,category:'food'});
 state.transactions=[{...tx(0,'Caffè'),attachments:[{id:'a'}]},tx(1,'Mercato')];
 setPeriodMonth('2026-02');ui.periodMode='month';
 render=()=>document.querySelector('#app').innerHTML=renderPage();
 document.addEventListener('change',onChange);
 document.addEventListener('click',onClick);
 document.addEventListener('input',onInput);
 render();`);
 return {doc,find,run,change};
}
test('month names appear once without a second year, arrows cross years and sync quarters',t=>{
 const {find,run,change}=setup(t);
 const names=Array.from(find('[data-period-month]').options,o=>o.text);
 assert.equal(names.length,12);assert.equal(names[1],'Febbraio');
 assert.ok(names.every(m=>!/\d/.test(m)));
 change('[data-period-month]','12');
 assert.equal(run('ui.quarter'),4);
 find('[data-month="1"]').click();
 assert.equal(find('[data-period-year]').value,'2027');
 assert.equal(find('[data-period-month]').value,'1');
 find('[data-month="-1"]').click();
 change('[data-period-format]','quarter');change('[data-period-quarter]','2');
 assert.equal(run('selectedPeriod().start'),'2026-04-01');
 find('[data-period-mode="month"]').click();
 assert.equal(find('[data-period-month]').value,'4');
 change('[data-period-year]','2025');assert.equal(run('selectedPeriod().start'),'2025-04-01');
});
test('combined search, amount and reset preserve the selected month and input focus',t=>{
 const {find,doc,run,change}=setup(t);
 const original=run('JSON.stringify(state)');
 assert.equal(find('[data-field=category]').options.length,2);
 find('[data-owner=Ada]').click();
 change('[data-field=kind]','expense');change('[data-field=category]','food');
 change('[data-account-filter]','c0');change('[data-field=attachments-only]',true);
 const search=find('[data-field=search]');search.focus();
 change('[data-field=search]','05/02 CAFFE 1.234,50 uscita','input');
 assert.equal(doc.activeElement,search);
 assert.match(find('.movement-summary').textContent,/1 movimento · 6 filtri attivi/);
 assert.equal(find('[data-edit-tx]').dataset.editTx,'t0');
 change('[data-field=search]','nessuno','input');
 assert.equal(find('[data-edit-tx]'),null);
 find('[data-action=clear-movement-filters]').click();
 assert.equal(doc.querySelectorAll('[data-edit-tx]').length,2);
 assert.equal(run('movementFilterCount()'),0);assert.equal(run('ui.month'),'2026-02');
 assert.equal(run('JSON.stringify(state)'),original);
});
test('a transfer is visible once from either account, including an incoming leg',t=>{
 const {run,change,doc}=setup(t);
 run(`state.transactions=[{...tx(0,'Giroconto'),kind:'transfer',account_direction:'in',counterparty_account_id:'c1'}];render()`);
 for(const id of ['all','c0','c1','unassigned']){
  change('[data-account-filter]',id);
  assert.equal(doc.querySelectorAll('[data-edit-tx]').length,id==='unassigned'?0:1);
 }
});
test('search filters scheduled rows too and never includes them in the transaction count',t=>{
 const {run,find,change}=setup(t);
 run(`state.payment_plans=[{id:'p',title:'Caffè',category:'food',amount_cents:123450,account_id:'c0',owner:'Ada',first_due_on:'2026-02-05',installment_count:2}];render()`);
 change('[data-field=search]','caffe 1234,50','input');
 assert.ok(find('.pending-row'));assert.match(find('.movement-summary').textContent,/1 movimento ·/);
 change('[data-field=attachments-only]',true);assert.equal(find('.pending-row'),null);
});
test('pagination clamps after deletion and partial results respect session revocation',t=>{
 const {run,find,change}=setup(t);
 run("ui.pageIndex=5;render()");
 assert.equal(run('ui.pageIndex'),0);
 assert.ok(find('.movement-edit'));
 run('window.QuadraAccountGuard=()=>false;state.transactions=[]');
 change('[data-field=search]','x','input');
 assert.ok(find('.movement-edit'));
});
test('year, month and quarter counts follow the member and open the correct overview',t=>{
 const {run,find}=setup(t);
 run("ui.page='exercises';ui.owner='Ada';render()");
 assert.equal(find('[data-period-mode]'),null);
 assert.match(find('[data-open-quarter="1"]').textContent,/1 moviment/);
 assert.equal(find('tbody tr:nth-child(2) td:nth-child(5)').textContent,'1');
 assert.equal(find('tfoot tr td:nth-child(5)').textContent,'1');
 find('[data-open-quarter="2"]').click();
 assert.equal(run('ui.month'),'2026-04');assert.equal(run('ui.owner'),'Ada');
});
test('statements are selected by overlap, including periods across years',t=>{
 const {run,doc,change}=setup(t);
 run(`ui.page='accounts';state.statements=[['2025-12-01','2026-02-01'],['2026-02-28','2026-03-05'],['2026-03-01','2026-03-31']].map(([period_start,period_end],i)=>({id:'s'+i,period_start,period_end,account_id:'c'+i%2,opening_cents:0,closing_cents:0}));render()`);
 assert.deepEqual(Array.from(doc.querySelectorAll('[data-stmt-edit]'),e=>e.dataset.stmtEdit),['s1','s0']);
 change('[data-stmt-filter]','c1');
 assert.equal(doc.querySelectorAll('[data-stmt-edit]').length,1);
});
test('today is distinct from future payments and completed goals are excluded',t=>{
 const {run}=setup(t);
 assert.match(run("scheduleEventRow({date:today,status:'upcoming',confirmable:true})"),/Oggi · da confermare/);
 assert.match(run("scheduleEventRow({date:today,status:'confirmed'})"),/Confermato/);
 assert.match(run("state.goals=[{target_cents:100,current_cents:100},{target_cents:200,current_cents:50}];renderGoals()"),/Raggiunti sul totale · 1 di 2/);
});
test('calendar uses a single month and year control independent of the register',t=>{
 const {run,find,change}=setup(t);
 run("ui.page='recurring';render()");
 assert.equal(find('.qs-month-title'),null);
 change('[data-schedule-jump]','2027-01');
 assert.equal(run('ui.scheduleMonth'),'2027-01');
 assert.equal(run('ui.month'),'2026-02');
 find('[data-schedule-month="-1"]').click();
 assert.equal(find('[data-schedule-jump]').value,'2026-12');
});
