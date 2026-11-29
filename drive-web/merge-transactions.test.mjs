import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mergeTransactions} from './merge-transactions.mjs';
const tx=(id,amount=100,extra={})=>({id,amount_cents:amount,...extra});
const row=(transactions=[],extra={},documents={})=>({state:{format:'quadra-family-v1',version:5,transactions,statements:[],members:[{id:'a',name:'A'}],...extra},documents});
const codec={sha:async b=>createHash('sha256').update(new Uint8Array(b)).digest('hex'),fingerprint:async r=>JSON.stringify(r.state)};
const merge=(b,l,r)=>mergeTransactions(b,l,r,codec);
test('independent offline additions converge deterministically',async()=>{
  const b=row([tx('a')]),l=row([tx('a'),tx('c',300)]),r=row([tx('a'),tx('b',200)]);
  const result=await merge(b,l,r);assert.deepEqual(result.state.transactions,[tx('a'),tx('b',200),tx('c',300)]);
  assert.deepEqual((await merge(b,r,l)).state,result.state);
});
test('different transactions may be updated and deleted together',async()=>{
  const b=row([tx('a'),tx('b')]),l=row([tx('a',300),tx('b')]),r=row([tx('a')]);
  assert.deepEqual((await merge(b,l,r)).state.transactions,[tx('a',300)]);
});
test('same movement edited differently or deleted against edit is a conflict',async()=>{
  const b=row([tx('a')]);assert.equal(await merge(b,row([tx('a',200)]),row([tx('a',300)])),null);
  assert.equal(await merge(b,row([]),row([tx('a',300)])),null);
});
test('structural changes never merge against transaction edits',async()=>{
  assert.equal(await merge(row(),row([tx('a')]),row([],{members:[]})),null);
});
test('duplicate imported movement is not silently doubled',async()=>{
  assert.equal(await merge(row(),row([tx('a',100,{source_key:'same'})]),row([tx('b',100,{source_key:'same'})])),null);
});
test('attachment content is copied and byte conflicts detected',async()=>{
  const file={id:'doc',size:1};const b=row(),l=row([tx('a',100,{attachments:[file]})],{},{doc:new Blob(['a'])}),r=row([tx('b')]);
  const m=await merge(b,l,r);assert.equal(await m.documents.doc.text(),'a');
  const changed=row([tx('a',100,{attachments:[file]})],{},{doc:new Blob(['b'])});
  assert.equal(await merge(b,l,changed),null);
});
test('a rejected merged archive never leaves the merger',async()=>{
  assert.equal(await mergeTransactions(row(),row([tx('a')]),row([tx('b')]),{...codec,fingerprint:async()=>{throw Error('invalid')}}),null);
});
