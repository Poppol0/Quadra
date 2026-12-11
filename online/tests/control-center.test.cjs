const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('../desktop/assets/accounting.js','utf8');
const ctx=vm.createContext({structuredClone,TextEncoder});
vm.runInContext(source,ctx);
const tx=(id,kind,account_id,extra={})=>({id,kind,account_id,occurred_on:'2026-12-01',amount_cents:5000,merchant:'Giroconto famiglia',owner:'Andrea',...extra});
const out=()=>tx('a','transfer','bank1');
const incoming=()=>tx('b','income','bank2',{owner:'Stefania'});
test('unambiguous opposite movements become one transfer and preserve per-account ledger effects',()=>{
 const a=out(),b=incoming(),pairs=ctx.controlTransferPairs([a,b]);
 assert.equal(pairs.length,1);const merged=ctx.controlMergedTransfer(a,b);
 for(const id of ['bank1','bank2','other'])assert.equal(ctx.ledgerEffects(merged,id),ctx.ledgerEffects(a,id)+ctx.ledgerEffects(b,id));
 assert.equal(merged.kind,'transfer');assert.equal(merged.reconciliation_originals.length,2);
 assert.equal(merged.counterparty_account_id,'bank2');
 assert.equal(ctx.controlTransferPairs([merged,b]).length,0);
});
test('ambiguous, different dates, unrelated same amounts and attached movements never auto-pair',()=>{
 for(const rows of [[out(),incoming(),tx('c','income','bank3')],[out(),{...incoming(),occurred_on:'2026-12-02'}],[out(),{...incoming(),merchant:'Stipendio'}],[{...out(),attachments:[{id:'doc'}]},incoming()],[out(),{...incoming(),payment_ref_id:'p'}],[out(),{...incoming(),account_id:'bank1'}]])assert.equal(ctx.controlTransferPairs(rows).length,0);
});
test('both imported originals are checked for duplicates after reconciliation',()=>{
 const a={...out(),source_key:'foo'},b={...incoming(),source_key:'bar'},merged=ctx.controlMergedTransfer(a,b);
 assert.ok(ctx.candidateIsDuplicate(a,merged));assert.ok(ctx.candidateIsDuplicate(b,merged));
 assert.equal(ctx.controlDuplicatePairs([a,{...a,id:'duplicate'}]).length,1);
 assert.equal(ctx.controlDuplicatePairs([a,{...a,id:'other',account_id:'bank3'}]).length,0);
});
test('payment suggestions require name, direction, owner, account, date and amount; never reuse one transaction',()=>{
 const s={id:'rec',slot:'2026-12',kind:'recurring',date:'2026-12-03',title:'Energia Casa',owner:'Andrea',amount_cents:5000,account_id:'bank1'};
 const t=tx('x','expense','bank1',{merchant:'Energia Casa addebito'});
 assert.equal(ctx.controlPaymentSuggestions([s],[t]).length,1);
 for(const change of [{merchant:'Altro'},{amount_cents:6000},{owner:'Stefania'},{account_id:'bank2'},{occurred_on:'2026-11-20'},{kind:'income'},{payment_ref_id:'done'}])assert.equal(ctx.controlPaymentSuggestions([s],[{...t,...change}]).length,0);
 assert.equal(ctx.controlPaymentSuggestions([s,{...s,id:'rec2'}],[t]).length,0);
 assert.equal(ctx.controlPaymentSuggestions([s],[t,{...t,id:'other'}]).length,0);
 assert.equal(ctx.controlPaymentSuggestions([{...s,amount_type:'variable'}],[{...t,amount_cents:6000}]).length,1);
});
test('control center presents actionable checks and service status without changing stored rows',()=>{
 const state={transactions:[tx('x','expense','',{category:'unknown',confidence:'da verificare'})],recurring:[],payment_plans:[],statements:[],budgets:[],accounts:[]};
 Object.assign(ctx,{state,today:'2026-12-11',paymentDateShift:()=> '2026-01-01',pendingPaymentSlots:()=>[],categoryById:()=>null,categoryLabel:()=> 'Da classificare',pageHead:(x)=>x,icon:()=>'',esc:x=>String(x),fmt:x=>String(x),formatDate:x=>x,window:{QuadraControlServices:()=>'<p>Google Drive · allegati</p>'}});
 const before=JSON.stringify(state);
 const html=ctx.renderControl();
 assert.match(html,/Centro di controllo/);assert.match(html,/Google Drive · allegati/);
 assert.match(html,/Movimenti senza conto/);assert.match(html,/data-edit-tx="x"/);
 assert.equal(JSON.stringify(state),before);
});
test('reconciliation takes checkpoint before writing and rolls back state on failure',async()=>{
 const state={transactions:[out(),incoming()]};
 const original=state.transactions;const trace=[];
 Object.assign(ctx,{state,fetchJSON:async()=>trace.push('backup'),persistLocal:async()=>{trace.push('save');throw Error('offline');},render:()=>{},toast:()=>{}});
 await ctx.controlCommit(rows=>[ctx.controlMergedTransfer(rows[0],rows[1])]);
 assert.equal(state.transactions,original);assert.deepEqual(trace,['backup','save']);
});
test('confirmed legitimate duplicates disappear after reload without editing any accounting fields',()=>{
 const first=tx('one','expense','bank1'),second=tx('two','expense','bank1'),before=[first,second];
 const saved=ctx.controlAcknowledgeDuplicate(before,'one','two');
 const reloaded=JSON.parse(JSON.stringify(saved));
 assert.equal(ctx.controlDuplicatePairs(reloaded).length,0);
 assert.equal(JSON.stringify(before),JSON.stringify([first,second]));
 const {duplicate_reviews,...rest}=reloaded[1];assert.deepEqual(rest,second);
 assert.ok(duplicate_reviews.length);
 assert.equal(ctx.ledgerEffects(reloaded[0],'bank1')+ctx.ledgerEffects(reloaded[1],'bank1'),-10000);
 assert.equal(ctx.controlDuplicatePairs([...reloaded,tx('three','expense','bank1')]).length,2);
 assert.equal(ctx.controlDuplicatePairs([reloaded[0],{...reloaded[1],owner:'Stefania'}]).length,1);
 assert.equal(ctx.controlDuplicatePairs([...reloaded].reverse()).length,0);
});
test('duplicate row exposes only confirm and correct actions and shows the comparison',()=>{
 Object.assign(ctx,{state:{accounts:[]},esc:x=>String(x),fmt:x=>String(x),formatDate:x=>x,categoryLabel:()=>''});
 const html=ctx.controlItem('duplicates',{first:tx('one','expense','bank1'),second:tx('two','expense','bank1')});
 assert.match(html,/data-control-duplicate="one\|two">Conferma/);
 assert.match(html,/data-edit-tx="two">Correggi/);
 assert.doesNotMatch(html,/>Primo<|>Secondo</);
 assert.match(html,/Da confrontare con:/);
});
