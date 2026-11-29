import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkHandles,archivesIn,FolderArchive} from './folder.mjs';
function mock(){
  let sequence=0;const meta=new Map();
  const create=name=>{const files=new Map();return {name,kind:'directory',files,queryPermission:async()=> 'granted',isSameEntry:async other=>other.name===name,async *values(){for(const [name] of files)yield {name,kind:'file'};},async getFileHandle(name,opts={}){
    if(!files.has(name)&&!opts.create){const e=Error();e.name='NotFoundError';throw e;}
    if(!files.has(name))files.set(name,null);
    return {getFile:async()=>files.get(name),createWritable:async()=>({write:async blob=>files.set(name,blob),close:async()=>{},abort:async()=>{}})};
  }}};
  const pair={data:create('Dati'),backup:create('Backup')};
  const store={current:async()=>({state:{hash:'x'}}),read:async k=>meta.get(k),write:async(k,v)=>meta.set(k,v)};
  const codec={fingerprint:async r=>r.state.hash,backup:async r=>JSON.stringify(r),restore:async r=>JSON.parse(r)};
  return {pair,engine:new FolderArchive({pair,store,codec,guard:()=>true,uuid:()=>String(++sequence),now:()=>new Date('2026-11-29T10:00:00Z')})};
}
test('two distinct folders required',async()=>{const f=mock();await checkHandles(f.pair);await assert.rejects(()=>checkHandles({data:f.pair.data,backup:f.pair.data}));});
test('immutable data snapshots and separate daily backup',async()=>{const f=mock();assert.ok(await f.engine.snapshot('data',{automatic:true}));assert.equal(await f.engine.snapshot('data',{automatic:true}),null);assert.ok(await f.engine.snapshot('backup',{automatic:true}));assert.equal(await f.engine.snapshot('backup',{automatic:true}),null);assert.equal(f.pair.data.files.size,1);assert.equal(f.pair.backup.files.size,1);assert.equal((await archivesIn(f.pair.data)).length,1);});
test('permission refusal prevents writes',async()=>{const f=mock();f.pair.data.queryPermission=async()=> 'denied';await assert.rejects(()=>f.engine.snapshot('data'),/Autorizza/);assert.equal(f.pair.data.files.size,0);});
test('never overwrite same name',async()=>{const f=mock();f.engine.uuid=()=> 'fixed';await f.engine.snapshot('data');await assert.rejects(()=>f.engine.snapshot('data'),/sovrascrittura/);assert.equal(f.pair.data.files.size,1);});
test('session guard prevents writes',async()=>{const f=mock();f.engine.guard=()=>false;await assert.rejects(()=>f.engine.snapshot('backup'),/terminata/);assert.equal(f.pair.backup.files.size,0);});
