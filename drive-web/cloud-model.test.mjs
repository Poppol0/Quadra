import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SECTIONS,splitCloud,joinCloud,diffCloud,equivalentCloud,mergeCloud} from './cloud-model.mjs';
import {CloudSync} from './cloud-sync.mjs';
const state=(rows=[])=>({format:'quadra-family-v1',version:5,...Object.fromEntries(SECTIONS.map(k=>[k,k==='transactions'?rows:[]]))});
const tx=(id,amount_cents=100)=>({id,amount_cents});
test('records round trip with stable IDs, ordering is not a change',()=>{
 const s=state([tx('b'),tx('a')]),p=splitCloud(s);const rebuilt=joinCloud(p.meta,[...p.rows.values()]);
 assert.ok(equivalentCloud(s,rebuilt));assert.equal(diffCloud(s,rebuilt).puts.length,0);
 assert.equal(diffCloud(s,state([tx('b')])).removes.length,1);
});
test('binary documents and oversize batches never silently pass',()=>{
 assert.throws(()=>splitCloud(state(),{file:{}}),/allegati/i);
 assert.throws(()=>splitCloud(state([{id:'a',attachments:[{id:'x'}]}])),/allegati/i);
 assert.throws(()=>diffCloud(null,state(Array.from({length:351},(_,i)=>tx('a'+i)))),/350/);
});
test('merge preserves independent records and rejects overlapping changes',()=>{
 const b=state([tx('a')]),l=state([tx('a'),tx('b')]),r=state([tx('a'),tx('c')]);
 const m=mergeCloud(b,l,r);assert.deepEqual(m.state.transactions.map(x=>x.id),['a','b','c']);
 assert.deepEqual(mergeCloud(b,state([tx('a',200)]),state([tx('a',300)])).conflicts,['transactions~a']);
 assert.deepEqual(mergeCloud(b,state([]),state([tx('a',300)])).conflicts,['transactions~a']);
});
function fixture(remote=null,base=null){
 let local={revision:1,state:state([tx('a')]),documents:{}},checkpoints=0,writes=0;
 const store={current:async()=>structuredClone(local),read:async()=>base,write:async(k,v)=>{base=v;},checkpoint:async()=>{checkpoints++;},replace:async(r,rev)=>{assert.equal(rev,local.revision);local={...r,revision:rev+1};}};
 const archive={read:async()=>remote,commit:async(rev,old,next)=>{assert.equal(rev,remote?.revision||0);remote={revision:rev+1,state:next};writes++;return rev+1;}};
 return {sync:new CloudSync({archive,store}),store,stats:()=>({writes,checkpoints}),edit:s=>{local={...local,revision:local.revision+1,state:s};},remote:s=>{remote={revision:remote.revision+1,state:s};}};
}
test('initial recovery never uploads, new archive requires explicit initialize',async()=>{
 const f=fixture({revision:1,state:state([tx('remote')])});
 assert.equal((await f.sync.sync('auto')).status,'choice');assert.equal((await f.sync.sync('recover')).pulled,true);
 assert.deepEqual(f.stats(),{writes:0,checkpoints:1});
 const g=fixture();assert.equal((await g.sync.sync()).status,'missing');assert.equal((await g.sync.sync('initialize')).status,'synced');assert.equal(g.stats().writes,1);
});
test('concurrent independent operations merge, conflicting modifications stay local',async()=>{
 const b={revision:1,state:state([tx('a')])},f=fixture(b,b);
 f.edit(state([tx('a'),tx('b')]));f.remote(state([tx('a'),tx('c')]));
 assert.equal((await f.sync.sync()).merged,true);assert.equal(f.stats().writes,1);
 assert.deepEqual((await f.store.current()).state.transactions.map(x=>x.id),['a','b','c']);
 f.edit(state([tx('a',200),tx('b'),tx('c')]));f.remote(state([tx('a',300),tx('b'),tx('c')]));
 assert.equal((await f.sync.sync()).status,'choice');assert.equal(f.stats().writes,1);
});

test('explicit remote recovery checkpoints and never publishes local conflicts',async()=>{
 const b={revision:1,state:state([tx('a')])},f=fixture(b,b);
 f.edit(state([tx('a',200)]));f.remote(state([tx('a',300)]));
 assert.equal((await f.sync.sync('auto')).status,'choice');
 assert.equal((await f.sync.sync('restore-remote')).pulled,true);
 assert.equal((await f.store.current()).state.transactions[0].amount_cents,300);
 assert.deepEqual(f.stats(),{writes:0,checkpoints:1});
});
