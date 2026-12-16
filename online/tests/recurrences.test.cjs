const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname,'../..');
function context(){
  const c=vm.createContext({location:{hash:''},TextEncoder,TextDecoder,console});
  c.window=c;
  for(const name of ['accounting','payments','schedule','app']){
    const source=fs.readFileSync(path.join(root,'desktop/assets',name+'.js'),'utf8').replace(/\ninit\(\);\s*$/,'');
    vm.runInContext(source,c);
  }
  vm.runInContext(fs.readFileSync(path.join(root,'online/data-tools.js'),'utf8'),c);
  return c;
}
function evaluate(c,expr){return JSON.parse(vm.runInContext('JSON.stringify('+expr+')',c));}
test('all twelve types, legacy aliases and unchanged original record',()=>{
 const c=context();
 assert.equal(evaluate(c,'Object.keys(SCHEDULE_TYPES)').length,12);
 assert.equal(evaluate(c,"scheduleType({schedule_type:'dilazione di pagamento'})"),'installment');
 assert.equal(evaluate(c,"scheduleType({schedule_type:'financing',title:'Mutuo'})"),'financing');
 assert.equal(evaluate(c,"scheduleType({title:'Mutuo'})"),'mortgage');
 assert.equal(evaluate(c,"scheduleType({schedule_type:'other',title:'Netflix'})"),'other');
 assert.equal(evaluate(c,"scheduleType({schedule_type:'utility',title:'Netflix'})"),'utility');
 assert.equal(evaluate(c,"scheduleType({is_subscription:1,title:'Netflix'})"),'subscription');
});
test('calendar periods, leap day, weekly slots and legacy links remain stable',()=>{
 const c=context();
 const dates=(freq,extra='')=>evaluate(c,`getCalendarOccurrences({frequency:'${freq}',start_on:'2026-01-31',due_day:31,${extra}},'2026-01-01','2026-06-30')`);
 assert.deepEqual(dates('monthly'),['2026-01-31','2026-02-28','2026-03-31','2026-04-30','2026-05-31','2026-06-30']);
 assert.deepEqual(dates('bimonthly'),['2026-01-31','2026-03-31','2026-05-31']);
 assert.deepEqual(dates('quarterly'),['2026-01-31','2026-04-30']);
 assert.deepEqual(dates('semiannual'),['2026-01-31']);
 assert.deepEqual(dates('custom','interval_months:4'),['2026-01-31','2026-05-31']);
 assert.deepEqual(dates('yearly'),['2026-01-31']);
 assert.deepEqual(dates('weekly').slice(0,3),['2026-01-31','2026-02-07','2026-02-14']);
 assert.deepEqual(evaluate(c,"getCalendarOccurrences({frequency:'monthly',due_day:31,start_on:'2028-01-31',end_on:'2028-02-29'},'2028-01-01','2028-03-31')"),['2028-01-31','2028-02-29']);
 assert.equal(evaluate(c,"recurrenceSlot({frequency:'monthly'},'2026-02-28')"),'2026-02');
 assert.equal(evaluate(c,"recurrenceSlot({frequency:'yearly'},'2026-02-28')"),'2026');
 assert.equal(evaluate(c,"recurrenceSlot({frequency:'weekly'},'2026-02-28')"),'2026-02-28');
 vm.runInContext(`state.recurring=[{id:'old',title:'Test',owner:'Famiglia',category:'base-060',amount_cents:1000,frequency:'monthly',due_day:31,start_on:'2026-01-01',track_payments:1}];
 state.transactions=[{payment_ref_kind:'recurring',payment_ref_id:'old',payment_slot:'2026-02'}];`,c);
 assert.equal(evaluate(c,"pendingPaymentSlots('2026-02-01','2026-02-28').length"),0);
 assert.equal(evaluate(c,"scheduleEvents('2026-02-01','2026-02-28')[0].status"),'confirmed');
 assert.equal(evaluate(c,"monthlyAmount({amount_cents:1200,frequency:'quarterly'})"),400);
 assert.equal(evaluate(c,"recurrenceMovementKind({schedule_type:'transfer'})"),'transfer');
 assert.equal(evaluate(c,"recurrenceMovementKind({schedule_type:'savings'})"),'investment');
});
test('archive validation accepts old and new recurrence fields without mutation',()=>{
 const c=context();
 const archive=JSON.parse(fs.readFileSync(path.join(root,'desktop/assets/templates/archivio_iniziale.json'),'utf8'));
 archive.recurring=[
  {id:'old',title:'Vecchio',amount_cents:1000,frequency:'monthly',schedule_type:'dilazione'},
  {id:'new',title:'Nuovo',amount_cents:2000,frequency:'custom',interval_months:4,schedule_type:'utility',amount_type:'variable'},
  {id:'income',title:'Stipendio',amount_cents:200000,frequency:'monthly',schedule_type:'income',income_type:'salary',account_id:'',due_day:27}
 ];
 c.archive=archive;
 assert.deepEqual(evaluate(c,'QuadraData.validate(archive).recurring'),archive.recurring);
 archive.recurring[1].interval_months=0;
 assert.throws(()=>vm.runInContext('QuadraData.validate(archive)',c),/Intervallo/);
});

test('recurrence editor exposes types, custom cadence and estimated amount and saves a legacy row with same ID',async()=>{
 const {JSDOM}=require('jsdom');
 const dom=new JSDOM('<body></body>',{url:'https://quadra.test/',runScripts:'outside-only'});
 const c=dom.getInternalVMContext();
 for(const name of ['accounting','payments','schedule','app']){
  vm.runInContext(fs.readFileSync(path.join(root,'desktop/assets',name+'.js'),'utf8').replace(/\ninit\(\);\s*$/,''),c);
 }
 c.archive=JSON.parse(fs.readFileSync(path.join(root,'desktop/assets/templates/archivio_iniziale.json'),'utf8'));
 vm.runInContext(`state=archive;state.recurring=[{id:'legacy',title:'Vecchia utenza',owner:'Famiglia',category:'base-004',amount_cents:1200,frequency:'monthly',due_day:10,confidence:'verificato',start_on:'2026-01-10',active:1,track_payments:1}];
 saveRecord=async(table,item,id)=>{window.saved={table,item,id};};render=()=>{};closeModal=()=>{};toast=(message,error)=>{window.lastToast={message,error};};
 openModal('recurring','legacy');`,c);
 const form=dom.window.document.getElementById('record-form');
 assert.equal(form.elements.schedule_type.options.length,12);
 assert.equal(form.elements.frequency.options.length,7);
 form.elements.schedule_type.value='utility';
 form.elements.amount_type.value='Variabile';
 form.elements.frequency.value='custom';
 form.elements.frequency.dispatchEvent(new dom.window.Event('change'));
 assert.equal(form.elements.interval_months.disabled,false);
 form.elements.interval_months.value='4';
 form.dispatchEvent(new dom.window.Event('submit',{cancelable:true}));
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.ok(dom.window.saved,JSON.stringify(dom.window.lastToast));
 assert.equal(dom.window.saved.id,'legacy');
 assert.equal(dom.window.saved.item.schedule_type,'utility');
 assert.equal(dom.window.saved.item.amount_type,'variable');
 assert.equal(dom.window.saved.item.interval_months,4);
 assert.equal(dom.window.saved.item.amount_cents,1200);
 dom.window.close();
});
test('fixed installment plans keep their numeric payment references and can be filtered by mortgage or finance',()=>{
 const c=context();
 vm.runInContext(`state.payment_plans=[{id:'p',title:'Vecchio piano',owner:'Famiglia',category:'base-017',amount_cents:1000,installment_count:3,paid_before:0,first_due_on:'2026-01-31',interval_months:1},{id:'m',title:'Mutuo',owner:'Famiglia',category:'base-002',schedule_type:'mortgage',amount_cents:1000,installment_count:3,paid_before:0,first_due_on:'2026-01-31',interval_months:1}];
 state.transactions=[{payment_ref_kind:'payment_plan',payment_ref_id:'p',payment_slot:'2'}];ui.scheduleFilter='installment';`,c);
 assert.equal(evaluate(c,"scheduleEvents('2026-02-01','2026-02-28')[0].status"),'confirmed');
 assert.equal(evaluate(c,"scheduleEvents('2026-02-01','2026-02-28')[0].slot"),'2');
 vm.runInContext("ui.scheduleFilter='mortgage'",c);
 assert.equal(evaluate(c,"scheduleEvents('2026-02-01','2026-02-28')[0].id"),'m');
});
