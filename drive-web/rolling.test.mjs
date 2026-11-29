import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ArchiveSync} from './sync.mjs';
import {Drive} from './drive.mjs';
import {parseGraph,ROLLING_PROTOCOL,ROLLING_NAME,PROTOCOL} from './model.mjs';
const h=c=>c.repeat(64),clone=x=>structuredClone(x),folder='data';
const props=(hash,lock,origin='',version='0')=>({quadraProtocol:ROLLING_PROTOCOL,quadraHash:hash,quadraLock:lock,quadraOrigin:origin,quadraOriginVersion:version});
const old=(id,value,parent='')=>({id,name:'Quadra-revisione-'+id+'.zip',parents:[folder],version:'1',appProperties:{quadraProtocol:PROTOCOL,quadraHash:h(value),quadraParent:parent,quadraParentVersion:parent?'1':'0'}});
const rolling=(value,version='1',origin='',originVersion='0')=>({id:'archive',name:ROLLING_NAME,parents:[folder],version,appProperties:props(h(value),'lock'+version,origin,originVersion)});
function fixture({value='a',legacy=false,remote=null,base=null}={}){
  let current={revision:1,state:{hash:h(value)},documents:{}},files=[],records={},meta={'drive-base':base},creates=0,updates=0;
  const record=v=>({state:{hash:h(v)},documents:{}});
  if(remote){const f=legacy?old('r1',remote):rolling(remote);files.push(f);records[f.id]=record(remote);}
  const codec={fingerprint:async r=>r.state.hash,backup:async r=>new Blob([JSON.stringify(r)]),restore:async b=>JSON.parse(await b.text())};
  const store={current:async()=>clone(current),read:async k=>clone(meta[k]),write:async(k,v)=>{meta[k]=clone(v);},checkpoint:async()=>{},replace:async(r,rev)=>{assert.equal(rev,current.revision);current={...r,revision:rev+1};}};
  const drive={valid:()=>true,identity:{permissionId:'account'},graph:async()=>parseGraph(clone(files),folder),download:async f=>codec.backup(records[f.id]),createRolling:async(f,b,hash,origin)=>{creates++;const file=rolling(hash[0],'1',origin?.id||'',origin?.version||'0');files.push(file);records.archive=await codec.restore(b);return file;},updateRolling:async(f,head,b,hash)=>{updates++;const file=rolling(hash[0],String(Number(head.version)+1),head.origin,head.originVersion);files=files.map(x=>x.id===file.id?file:x);records.archive=await codec.restore(b);return file;}};
  const sync=new ArchiveSync({drive,store,codec,settings:{data:{id:folder},backup:{id:'backup'},account:'account'}});
  return {sync,drive,store,meta,files:()=>files,stats:()=>({creates,updates}),edit:v=>{current={...record(v),revision:current.revision+1};},remoteEdit:v=>{const f=files.find(x=>x.id==='archive');files=files.map(x=>x===f?rolling(v,String(Number(f.version)+1),f.appProperties.quadraOrigin,f.appProperties.quadraOriginVersion):x);records.archive=record(v);}};
}
test('one archive ID across many synchronizations',async()=>{
  const f=fixture();assert.equal((await f.sync.sync('initialize')).status,'synced');
  for(const v of ['b','c','d','e']){f.edit(v);assert.equal((await f.sync.sync('auto')).status,'synced');}
  assert.equal(f.files().length,1);assert.equal(f.files()[0].id,'archive');assert.deepEqual(f.stats(),{creates:1,updates:4});
  assert.equal((await f.sync.sync('auto')).status,'synced');assert.equal(f.stats().updates,4);
});
test('migration creates one current file and preserves legacy history',async()=>{
  const f=fixture({legacy:true,remote:'a',base:{id:'r1',version:'1',hash:h('a')}});
  assert.equal((await f.sync.sync('auto')).migrated,true);assert.equal(f.files().length,2);
  f.edit('b');assert.equal((await f.sync.sync('auto')).status,'synced');assert.equal(f.files().length,2);
  assert.equal(f.files()[0].appProperties.quadraHash,h('a'));
});
test('clean second device pulls current revision without uploading',async()=>{
  const f=fixture({remote:'a'});await f.sync.sync('recover');f.remoteEdit('b');
  assert.equal((await f.sync.sync('auto')).pulled,true);assert.equal((await f.store.current()).state.hash,h('b'));assert.equal(f.stats().updates,0);
});
test('overlapping or unverifiable changes are never overwritten',async()=>{
  const f=fixture({remote:'a'});await f.sync.sync('recover');f.edit('b');f.remoteEdit('c');
  assert.equal((await f.sync.sync('auto')).status,'choice');assert.equal((await f.sync.sync('manual',async()=> 'push')).status,'choice');assert.equal(f.stats().updates,0);
});
test('busy lock preserves local edits',async()=>{
  const f=fixture({remote:'a'});await f.sync.sync('recover');f.edit('b');f.drive.updateRolling=async()=>null;
  assert.equal((await f.sync.sync('auto')).status,'write-busy');assert.equal((await f.store.current()).state.hash,h('b'));assert.equal(f.meta['drive-base'].hash,h('a'));
});
test('legacy concurrent append and duplicate current files are rejected',()=>{
  const a=old('r1','a'),b=rolling('a','1','r1','1');
  assert.equal(parseGraph([a,b],folder).heads[0].id,'archive');
  assert.throws(()=>parseGraph([a,b,old('r2','b','r1')],folder),/vecchio formato/);
  assert.throws(()=>parseGraph([b,{...b,id:'other'}],folder),/Più archivi/);
});
function lockFixture({busy=false,fail=false,changed=false}={}){
  const d=new Drive({}),head=parseGraph([rolling('a')],folder).heads[0],calls=[];
  d.nextFileId=async()=> 'next';
  d.json=async(p,o)=>{calls.push(['create',JSON.parse(o.body)]);if(busy){const e=Error('Conflict');e.status=409;throw e;}return {id:head.lockId,version:'1'};};
  d.file=async()=>({...head,version:changed?'2':head.version});
  d.graph=async()=>parseGraph([rolling('a')],folder);
  d.upload=async(...args)=>{calls.push(['update',args[4]]);if(fail)throw Error('network');return {...head,version:'2',appProperties:args[3]};};
  d.releaseRollingLock=async()=>{calls.push(['release']);};
  return {d,head,calls};
}
test('lock uses the expected generated ID and updates existing file',async()=>{
  const f=lockFixture();await f.d.updateRolling(folder,f.head,new Blob(['zip']),h('b'));
  assert.equal(f.calls[0][1].id,f.head.lockId);assert.deepEqual(f.calls.slice(1),[['update','archive'],['release']]);
});
test('only lock winner writes, stale metadata does not write, uncertain upload retains lock',async()=>{
  const busy=lockFixture({busy:true});assert.equal(await busy.d.updateRolling(folder,busy.head,new Blob(['zip']),h('b')),null);assert.equal(busy.calls.length,1);
  const stale=lockFixture({changed:true});assert.equal(await stale.d.updateRolling(folder,stale.head,new Blob(['zip']),h('b')),null);assert.deepEqual(stale.calls.slice(1),[['release']]);
  const fail=lockFixture({fail:true});await assert.rejects(()=>fail.d.updateRolling(folder,fail.head,new Blob(['zip']),h('b')),/network/);assert.deepEqual(fail.calls.slice(1),[['update','archive']]);
});
