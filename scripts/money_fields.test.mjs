import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const get=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
const path='../dist/web/beta/';
const app=get(path+'app.js');
const core=app.split('// BEGIN QUADRA MONEY EDITOR')[1].split('// END QUADRA MONEY EDITOR')[0];
const {moneyEditText:edit,moneyFormCents:cents,moneyFromCents:display,moneyInitial:initial,moneyPasteText:paste,moneyCaret:caret,requiredMoneyCents:required,moneyOnInput:onInput,moneyOnBlur:blur,moneyBeforeInput:before,moneyOnPaste:onPaste}=new Function(core+'\nreturn {moneyEditText,moneyFormCents,moneyFromCents,moneyInitial,moneyPasteText,moneyCaret,requiredMoneyCents,moneyOnInput,moneyOnBlur,moneyBeforeInput,moneyOnPaste};')();
test('live grouping preserves euros and typed cents',()=>{
  for(const [raw,formatted] of [['1','1'],['1234','1.234'],['10000000','10.000.000'],['10000000,','10.000.000,'],['1234,5','1.234,5'],['1234,56','1.234,56'],[',5','0,5'],['-1234,56','-1.234,56']])assert.equal(edit(raw,true),formatted);
  assert.equal(edit('',false),'');assert.equal(edit('-',true),'-');
  for(const raw of ['12,345','1,2,3','1a','-1','1,2.3'])assert.equal(edit(raw),null);
});
test('exact monetary round trips and signed balances',()=>{
  for(const n of [0,1,10,99,100,123456,1000000000,-123456,Number.MAX_SAFE_INTEGER])assert.equal(cents(display(n),true),n);
  assert.equal(cents('10.000.000'),1000000000);assert.equal(cents('1.234,56'),123456);
  assert.equal(cents('12,'),1200);assert.equal(cents('0,1'),10);
  assert.equal(cents('-12'),NaN);
  for(const raw of ['','1.2.3','1.23','12,345','1e3','1,234.56','Infinity','90071992547409,92'])assert.ok(Number.isNaN(cents(raw,true)));
  assert.throws(()=>required('1000000001,00',true),/grande/);
});
test('existing values and pasted Italian or plain decimal-dot amounts',()=>{
  assert.equal(initial('1234.56'),'1.234,56');assert.equal(initial('-12.00'),'-12,00');assert.equal(initial(''),'');
  assert.equal(paste('€ 1.234,56'),'1.234,56');assert.equal(paste('1234.56'),'1.234,56');assert.equal(paste('1.234'),'1.234');
  assert.equal(paste('1.2345'),null);assert.equal(paste('1,234.56'),null);assert.equal(paste('-50',true),'-50');
  assert.equal(caret('12.345,67',3),4);
});
function input(value,pos=value.length,name='amount_eur'){
  return {name,value,selectionStart:pos,selectionEnd:pos,validity:'',matches:()=>true,setCustomValidity(s){this.validity=s;},reportValidity(){return false;},setSelectionRange(a,b){this.selectionStart=a;this.selectionEnd=b;},setRangeText(s,a,b,mode){this.value=this.value.slice(0,a)+s+this.value.slice(b);this.setSelectionRange(mode==='start'?a:a+s.length,mode==='start'?a:a+s.length);}};
}
test('typing, decimal keyboard, backspace and blur retain a usable cursor',()=>{
  const el=input('1234');onInput({target:el,inputType:'insertText',data:'4'});assert.equal(el.value,'1.234');assert.equal(el.selectionStart,5);
  before({target:el,inputType:'insertText',data:'.',cancelable:true,preventDefault(){}});assert.equal(el.value,'1.234,');
  el.setRangeText('5',el.selectionStart,el.selectionEnd,'end');onInput({target:el,inputType:'insertText',data:'5'});assert.equal(el.value,'1.234,5');
  blur({target:el});assert.equal(el.value,'1.234,50');
  const b=input('1.234',2);before({target:b,inputType:'deleteContentBackward',cancelable:true,preventDefault(){}});assert.equal(b.value,'234');
  const p=input('');onPaste({target:p,clipboardData:{getData:()=> '1234.56'},preventDefault(){}});assert.equal(p.value,'1.234,56');
  const invalid=input('12,345');onInput({target:invalid,inputType:'insertText',data:'5'});assert.ok(invalid.validity);assert.equal(invalid.value,'12,345');
});
test('all monetary form submit paths share the parser; bank import unchanged',()=>{
  for(const prefix of ['../dist/web/','../dist/web/beta/']){
    const a=get(prefix+'app.js'),b=get(prefix+'accounting.js'),p=get(prefix+'payments.js');
    assert.match(a,/data-money-field/);assert.match(a,/cents=\(n\)=>requiredMoneyCents\(val\(n\)\)/);
    assert.match(b,/opening_cents:raw\?requiredMoneyCents\(raw,true\):null/);
    assert.match(b,/closing_cents:requiredMoneyCents\(fd.get\('closing_eur'\),true\)/);
    assert.match(b,/return signedCents\(v\)/);
    assert.equal((p.match(/moneyFormCents\(fd.get\('amount_eur'\)\)/g)||[]).length,3);
  }
});
