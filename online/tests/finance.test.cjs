const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../..');
function context(){const c=vm.createContext({location:{hash:''},console,TextEncoder,TextDecoder});c.window=c;for(const name of ['accounting','payments','schedule','finance','app'])vm.runInContext(fs.readFileSync(path.join(root,'desktop/assets',name+'.js'),'utf8').replace(/\ninit\(\);\s*$/,''),c);return c;}
function evalJson(c,expr){return JSON.parse(vm.runInContext('JSON.stringify('+expr+')',c));}
test('CSV italiano, intestazione, residui e date',()=>{
 const c=context(),read=s=>evalJson(c,'financeRows('+JSON.stringify(s)+')');
 assert.deepEqual(read('Data;cap;int;res\n01/06/2027;600;200;59.400\n2027-07-01;602;198;58.798'),[['2027-06-01',60000,20000,5940000],['2027-07-01',60200,19800,5879800]]);
 for(const s of ['2027-02-29;1;2;3','2027-01-01;1;2;3\n2027-02-01;1;2;3','2027-06-01;-1;2;3','2027-06-01;1;2'])assert.throws(()=>read(s));
});
test('giugno e luglio, PAC e rata finale senza nuovi movimenti',()=>{
 const c=context();
 vm.runInContext(`
 ui.page='finance';ui.financeMonth='2027-06';state.members=[{name:'Andrea'},{name:'Stefania'}];
 state.recurring=[{id:'m',owner:'Andrea',title:'Casa',amount_cents:80000,schedule_type:'mortgage',frequency:'monthly',due_day:1,start_on:'2026-01-01',finance14:{type:'loan',balance:6000000,asOf:'2026-12-01',rows:[['2027-06-01',60000,20000,5940000]]}},{id:'pac',owner:'Andrea',title:'PAC',schedule_type:'savings',amount_cents:20000,frequency:'monthly',due_day:10,start_on:'2027-01-01'}];
 state.payment_plans=[{id:'a',title:'Auto',schedule_type:'financing',owner:'Stefania',first_due_on:'2027-05-01',installment_count:2,amount_cents:24000}];
 `,c);
 const before=evalJson(c,'state'),month=m=>evalJson(c,'financeMonth(financeItems(),"2027-'+m+'")');
 assert.deepEqual(month('06'),{loan:104000,pac:20000,ending:['Auto'],unknown:0});
 assert.equal(month('07').loan,80000);
 assert.match(vm.runInContext('renderPage()',c),/Piano di ammortamento/);
 vm.runInContext("ui.owner='Andrea'",c);assert.equal(month('06').loan,80000);
 assert.deepEqual(evalJson(c,'state'),before);
});
test('PayPal resta nelle previsioni, nelle scadenze e nei movimenti previsti',()=>{
 const c=context();
 vm.runInContext(`
 state.payment_plans=[{id:'p',title:'PayPal',owner:'Andrea',first_due_on:'2027-01-03',installment_count:3,amount_cents:5000,paid_before:0,account_id:'a'}];
 state.accounts=[{id:'a',label:'Conto',owner:'Andrea',type:'bank',opening_on:'2026-01-01',opening_cents:50000}];
 `,c);
 const forecast=()=>evalJson(c,"financialForecast('Famiglia','2027-01-01','2027-03-31')");
 const initial=forecast();assert.equal(initial.outgoing,15000);
 assert.equal(evalJson(c,'financeItems().length'),0);
 assert.equal(evalJson(c,"scheduleEvents('2027-01-01','2027-03-31').length"),3);
 assert.equal(evalJson(c,"pendingPaymentSlots('2027-01-01','2027-03-31').length"),3);
 vm.runInContext('state.payment_plans[0].monitor_finance=true',c);
 assert.equal(evalJson(c,'financeItems().length'),1);assert.deepEqual(forecast(),initial);
 vm.runInContext('state.payment_plans[0].monitor_finance=false',c);
 assert.equal(evalJson(c,'financeItems().length'),0);assert.deepEqual(forecast(),initial);
});
test('mutui, finanziamenti e piani già compilati: prevale la scelta esplicita',()=>{
 const c=context();
 vm.runInContext(`state.recurring=[
 {id:'m',schedule_type:'mortgage'},{id:'f',schedule_type:'financing'},
 {id:'off',schedule_type:'mortgage',monitor_finance:false,finance14:{type:'loan',rate:3}},
 {id:'rate',schedule_type:'installment',finance14:{type:'loan',rate:4}},
 {id:'plan',schedule_type:'installment',finance14:{type:'loan',rows:[['2027-01-01',100,0,0]]}},
 {id:'zero',schedule_type:'installment',finance14:{type:'loan',rate:0}},
 {id:'pac',schedule_type:'savings',monitor_finance:false}]`,c);
 assert.deepEqual(evalJson(c,'financeItems().map(x=>x.r.id)'),['m','f','rate','plan','pac']);
});
test('modulo: cambio tipo, scelta manuale e ritorno al tipo iniziale',()=>{
 const c=context();
 vm.runInContext(`const area={},type={value:'installment',addEventListener(_,fn){this.update=fn}},box={addEventListener(_,fn){this.update=fn}};
 bindFinanceToggle({elements:{schedule_type:type,monitor_finance:box},querySelector:()=>area},{});`,c);
 assert.equal(evalJson(c,'box.checked'),false);
 vm.runInContext("type.value='financing';type.update()",c);assert.equal(evalJson(c,'box.checked'),true);
 vm.runInContext("box.checked=false;box.update();type.value='income';type.update()",c);assert.equal(evalJson(c,'area.hidden&&box.disabled'),true);
 vm.runInContext("type.value='financing';type.update()",c);assert.equal(evalJson(c,'box.checked||box.disabled'),false);
});
