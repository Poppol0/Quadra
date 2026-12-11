const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const fs=require('node:fs');
const vm=require('node:vm');
const accounts=[{id:'a',owner:'Andrea',label:'Banca',type:'bank'},{id:'b',owner:'Stefania',label:'Banca',type:'bank'},{id:'cash',owner:'Andrea',label:'Portafoglio',type:'cash'},{id:'old',owner:'Andrea',label:'Storico',type:'bank',active:false}];
function session(t,existing=null){
 const dom=new JSDOM('<form><select name="kind">'+['expense','income','transfer','withdrawal'].map(k=>'<option '+(k===t.kind?'selected ':'')+'value="'+k+'">'+k+'</option>').join('')+'</select></form>',{runScripts:'outside-only'});
 const ctx=dom.getInternalVMContext();Object.assign(ctx,{state:{accounts},esc:s=>String(s),wrapField:(label,inner)=>'<div class="field"><label>'+label+'</label>'+inner+'</div>'});
 vm.runInContext(fs.readFileSync('../desktop/assets/accounting.js','utf8'),ctx);
 const form=dom.window.document.querySelector('form');
 form.insertAdjacentHTML('beforeend',ctx.accountFields(t,existing));ctx.setupMovementAccountFields(form,existing);
 const change=(name,value)=>{const e=form.elements[name];e.value=value;e.dispatchEvent(new dom.window.Event('change',{bubbles:true}));};
 const values=()=>JSON.parse(JSON.stringify(ctx.movementAccountValues(form.elements.kind.value,form.elements.account_id.value,form.elements.counterparty_account_id?.value||'',form.elements.payment_method?.value,existing)));
 return {dom,form,change,values,ctx};
}
test('ordinary fields switch live to the two transfer fields and back without stale values',()=>{
 const {dom,form,change,values}=session({kind:'expense',account_id:'a',payment_method:'debit'});
 assert.match(form.textContent,/Conto di riferimento/);assert.ok(form.elements.payment_method);assert.equal(form.elements.counterparty_account_id,undefined);
 change('kind','transfer');assert.match(form.textContent,/Conto di partenza/);assert.doesNotMatch(form.textContent,/Conto di riferimento|Metodo di pagamento|Direzione sul conto/);
 assert.equal(form.elements.counterparty_account_id.querySelector('[value="a"]').disabled,true);
 assert.throws(values,/Seleziona/);change('counterparty_account_id','b');
 assert.deepEqual(values(),{account_id:'a',counterparty_account_id:'b',account_direction:'out',payment_method:'other'});
 change('kind','expense');assert.equal(form.elements.payment_method.value,'debit');assert.equal(values().counterparty_account_id,'');
 change('kind','transfer');assert.equal(form.elements.counterparty_account_id.value,'b');dom.window.close();
});
test('withdrawal lists cash destinations and preserves the total ledger balance',()=>{
 const {dom,form,change,values,ctx}=session({kind:'expense',account_id:'a',payment_method:'debit'});
 change('kind','withdrawal');assert.deepEqual([...form.elements.counterparty_account_id.options].map(o=>o.value),['','cash']);
 assert.equal(form.elements.account_id.querySelector('[value="cash"]'),null);change('counterparty_account_id','cash');
 const tx={...values(),kind:'withdrawal',amount_cents:5000};
 assert.equal(ctx.ledgerEffects(tx,'a'),-5000);assert.equal(ctx.ledgerEffects(tx,'cash'),5000);dom.window.close();
});
test('incoming unresolved imported transfer retains original direction on edit, can be reconciled',()=>{
 const t={kind:'transfer',account_id:'a',counterparty_account_id:'',account_direction:'in',payment_method:'bank_transfer'};
 const {dom,form,change,values,ctx}=session(t,t);
 assert.equal(form.elements.account_id.value,'');assert.equal(form.elements.counterparty_account_id.value,'a');
 assert.deepEqual(values(),{account_id:'a',counterparty_account_id:'',account_direction:'in',payment_method:'bank_transfer'});
 change('account_id','b');const tx={...values(),kind:'transfer',amount_cents:5000};assert.equal(ctx.ledgerEffects(tx,'a'),5000);assert.equal(ctx.ledgerEffects(tx,'b'),-5000);dom.window.close();
});
test('historical archived accounts remain selected and legacy withdrawal is not rewritten',()=>{
 const t={kind:'withdrawal',account_id:'old',counterparty_account_id:'',payment_method:'cash',account_direction:'out'};
 const {dom,form,values}=session(t,t);assert.equal(form.elements.account_id.value,'old');assert.equal(values().payment_method,'cash');assert.equal(values().counterparty_account_id,'');dom.window.close();
});
