const test=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
function setup(t){
 const dom=new JSDOM('<div id="app"></div>',{runScripts:'outside-only',url:'https://quadra.test'});
 t.after(()=>dom.window.close());
 const run=code=>vm.runInContext(code,dom.getInternalVMContext());
 Object.assign(dom.window,{TextEncoder,TextDecoder,structuredClone});
 for(const name of ['accounting','payments','schedule','finance','app'])run(readFileSync('../desktop/assets/'+name+'.js','utf8').replace(/\ninit\(\);\s*$/,''));
 run(`state.members=[{name:'Andrea'},{name:'Stefania'}];
 state.categories=[{id:'food',name:'Spesa',group:'Casa'},{id:'other',name:'Da classificare',group:'Altro'}];
 state.accounts=['Andrea','Stefania'].map((owner,i)=>({id:'c'+i,type:'bank',owner,label:'Banca',opening_on:'2020-01-01',opening_cents:10000}));`);
 const change=(input,value,type='change')=>{input.value=value;input.dispatchEvent(new dom.window.Event(type,{bubbles:true}));};
 return {run,doc:dom.window.document,change};
}
test('statement opening is consecutive, same-account, signed and manually overridable',t=>{
 const {run,doc,change}=setup(t);
 run(`state.statements=[{account_id:'c0',period_end:'2024-02-29',closing_cents:-123456}];openStatementEditor(null,'c0','2024-03')`);
 const f=doc.querySelector('#statement-form').elements;
 assert.equal(f.period_end.value,'2024-03-31');
 assert.equal(f.opening_eur.value,'-1.234,56');
 change(f.account_id,'c1');assert.equal(f.opening_eur.value,'');
 change(f.account_id,'c0');change(f.period_start,'2024-03-02');assert.equal(f.opening_eur.value,'');
 change(f.opening_eur,'0,00','input');change(f.period_start,'2024-03-01');assert.equal(f.opening_eur.value,'0,00');
 assert.equal(run("previousClosing('c0','2024-03-01')"),-123456);
});
test('movement suggests personal owner and category, respects overrides and payment method',t=>{
 const {run,doc,change}=setup(t);
 run("state.import_rules=[{pattern:'market',category:'food'}];openModal('transactions')");
 const f=doc.querySelector('#record-form').elements;
 change(f.payment_method,'bank_transfer');change(f.account_id,'c1');
 assert.equal(f.owner.value,'Stefania');assert.equal(f.payment_method.value,'bank_transfer');
 change(f.merchant,'Market');assert.equal(f.category.value,'food');
 change(f.owner,'Andrea');change(f.kind,'income');
 assert.equal(f.owner.value,'Andrea');assert.match(doc.body.textContent,/Ricevuto da/);
 assert.equal(f.payment_method.value,'bank_transfer');
 assert.equal(f.description,undefined);
});
test('historical descriptions and details remain accessible and separate',t=>{
 const {run,doc}=setup(t);
 run("state.transactions=[{id:'old',owner:'Stefania',account_id:'c0',kind:'expense',description:'Originale',details:'Dettaglio',category:'food',amount_cents:100,occurred_on:today}];openModal('transactions','old')");
 const f=doc.querySelector('#record-form').elements;
 assert.equal(f.description.value,'Originale');assert.equal(f.details.value,'Dettaglio');assert.equal(f.owner.value,'Stefania');
});
test('overview uses current liquidity once and hides empty controls',t=>{
 const {run}=setup(t);
 const html=run("state.accounts.forEach(a=>a.opening_on=today);renderOverview()");
 assert.match(html,/Prossimi 30 giorni/);assert.match(html,/Liquidità attuale/);assert.doesNotMatch(html,/Impegni di casa|Ricorrenti mensili|Apri centro di controllo/);
});
test('payment selection uses the same unique match as controls, never auto-posts',t=>{
 const {run,doc,change}=setup(t);
 run(`state.recurring=[{id:'r',title:'Internet',owner:'Andrea',account_id:'c0',schedule_type:'other',amount_cents:2500,frequency:'monthly',due_day:Number(today.slice(8)),start_on:today,track_payments:1}];
 state.transactions=[{id:'paid',merchant:'Internet',account_id:'c0',amount_cents:2500,owner:'Andrea',kind:'expense',occurred_on:today}];
 openPaymentConfirmation(controlSlotKey(controlData().payments[0].slot))`);
 const f=doc.querySelector('#confirm-payment-form').elements;
 assert.equal(f.link_mode.value,'paid');assert.equal(f.amount_eur.disabled,true);
 change(f.link_mode,'new');assert.equal(f.amount_eur.disabled,false);
 assert.equal(run('state.transactions[0].payment_ref_id'),undefined);
});
test('unordered import offers latest month on the correct account, without creating a statement',async t=>{
 const {run,doc}=setup(t);
 await run(`window.confirm=()=>true;fetchJSON=async()=>{};persistLocal=async()=>{};
 toast=(msg,err)=>{if(err)throw Error(msg)};
 render=()=>document.body.innerHTML='<div id="page-content"><div class="page-head"></div></div>';
 importSession.accountId='c1';
 importSession.candidates=['2026-11-05','2026-10-30'].map((occurred_on,i)=>({id:'m'+i,kind:'expense',account_id:'c1',occurred_on,selected:true}));
 commitImport()`);
 doc.querySelector('#page-content button').click();
 const f=doc.querySelector('#statement-form').elements;
 assert.equal(f.account_id.value,'c1');assert.equal(f.period_start.value,'2026-11-01');
 assert.equal(f.period_end.value,'2026-11-30');assert.equal(run('state.statements.length'),0);
});
test('a payment shared by multiple possible slots is never suggested',t=>{
 const {run}=setup(t);
 assert.equal(run(`(()=>{
 const row={id:'a',merchant:'Internet',occurred_on:today,kind:'expense',amount_cents:1000};
 const slot={owner:'Famiglia',date:today,title:'Internet',amount_cents:1000};
 return controlPaymentSuggestions([slot,{...slot,amount_type:'variable'}],[row,{...row,id:'b',amount_cents:2100}]).length;
 })()`),0);
});
test('opening a movement after midnight defaults to the new local day and preserves saved dates',t=>{
 const {run,doc}=setup(t);
 run(`let tick=new Date(2026,11,31,23,59);
 const NativeDate=Date;window.Date=class extends NativeDate{constructor(...a){super(...(a.length?a:[tick]))}};
 refreshLocalDay();
 state.transactions=[{id:'old',owner:'Andrea',account_id:'c0',kind:'expense',category:'food',amount_cents:100,occurred_on:today}];
 tick=new Date(2027,0,1,0,5);openModal('transactions')`);
 const field=()=>doc.querySelector('#record-form').elements.occurred_on.value;
 assert.equal(field(),'2027-01-01');
 run("document.querySelector('.modal-backdrop').remove();openModal('transactions','old')");
 assert.equal(field(),'2026-12-31');
});
test('budget month navigation does not change the ledger period or current alerts',t=>{
 const {run,doc}=setup(t);
 run(`ui.page='budgets';ui.owner='Andrea';ui.month='2020-03';
 state.budgets=[{id:'house',owner:'Famiglia',category:'food',amount_cents:10000}];
 state.transactions=state.members.map(({name},i)=>({id:'m'+i,owner:name,account_id:'c'+i,kind:'expense',merchant:'Market',amount_cents:(i+1)*4000,category:'food',occurred_on:today}));
 render=()=>document.querySelector('#app').innerHTML=renderBudgets();render();document.addEventListener('click',onClick)`);
 const click=n=>doc.querySelector('[data-budget-shift="'+n+'"]').click();
 assert.match(doc.body.textContent,/Di cui Andrea.*40,00/);
 assert.match(doc.body.textContent,/20,00\s*€ oltre il limite/);
 click(-1);
 assert.equal(run("ui.budgetMonth===monthShift(presentMonth,-1)"),true);
 assert.doesNotMatch(doc.body.textContent,/oltre il limite/);
 assert.equal(run('controlData().budgets[0].id'),'house');
 click(0);
 assert.match(doc.body.textContent,/120%/);
 assert.equal(run('ui.month'),'2020-03');
});
