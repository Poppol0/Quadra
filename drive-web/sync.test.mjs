import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ArchiveSync} from './sync.mjs';
import {parseGraph,PROTOCOL} from './model.mjs';
const h=c=>c.repeat(64),clone=o=>JSON.parse(JSON.stringify(o));
function fixture({value='a',remote=null,base=null}={}){
  const settings={data:{id:'data'},backup:{id:'backup'},account:'account'};
  let current={revision:1,state:{hash:h(value)},documents:{}},meta={'drive-base':base},files=[],payloads={},copies=0,uploads=0,backups=0;
  function add(id,value,parent=null,version='1'){
    const file={id,name:'Quadra-revisione-'+id+'.zip',version,parents:['data'],appProperties:{quadraProtocol:PROTOCOL,quadraHash:h(value),quadraParent:parent?.id||'',quadraParentVersion:parent?.version||'0'}};
    files.push(file);payloads[id]={state:{hash:h(value)},documents:{}};return file;
  }
  if(remote)add('r1',remote);
  const store={current:async()=>clone(current),read:async k=>meta[k],write:async(k,v)=>{meta[k]=v;},checkpoint:async()=>{copies++;},replace:async(record,rev)=>{if(rev!==current.revision)throw Error('CAS');current={...record,revision:rev+1};}};
  // Deliberately simulate codec output; ZIP format has separate existing tests.
  const codec={fingerprint:async r=>r.state.hash,backup:async r=>new Blob([JSON.stringify(r)]),restore:async blob=>JSON.parse(await blob.text()),sha:async bytes=>createHash('sha256').update(new Uint8Array(bytes)).digest('hex')};
  const drive={identity:{permissionId:'account'},valid:()=>true,graph:async()=>parseGraph(files,'data'),download:async f=>codec.backup(payloads[f.id]),downloadBackup:async f=>codec.backup(payloads[f.id]),publish:async(folder,blob,hash,parent)=>{uploads++;const r=await codec.restore(blob);return add('u'+uploads,r.state.hash[0],parent);},backup:async(folder,blob,hash)=>{backups++;const id='b'+backups;payloads[id]=await codec.restore(blob);return {id,version:'1',name:'backup.zip'};}};
  const sync=new ArchiveSync({drive,store,codec,settings,uuid:()=> 'uuid',today:()=> '2026-11-29'});
  return {sync,store,codec,drive,add,files,payloads,meta,edit:v=>{current={...current,revision:current.revision+1,state:{hash:h(v)}};},stats:()=>({copies,uploads,backups})};
}
test('empty folder is never initialized automatically',async()=>{const f=fixture();assert.equal((await f.sync.sync('auto')).status,'new');assert.equal(f.stats().uploads,0);});
test('explicit first upload is verified and remembered',async()=>{const f=fixture();assert.equal((await f.sync.sync('manual',async kind=>kind==='new')).status,'synced');assert.equal(f.meta['drive-base'].hash,h('a'));assert.equal(f.stats().uploads,1);});
test('first contact does not overwrite another archive',async()=>{const f=fixture({remote:'b'});assert.equal((await f.sync.sync('auto')).status,'choice');assert.equal(f.stats().uploads,0);assert.equal((await f.store.current()).state.hash,h('a'));});
test('explicit remote restore checkpoints local archive',async()=>{const f=fixture({remote:'b'});const r=await f.sync.sync('startup',async kind=>kind==='choice'?'pull':true);assert.equal(r.pulled,true);assert.equal(f.stats().copies,1);assert.equal((await f.store.current()).state.hash,h('b'));});
test('local change appends revision without altering parent',async()=>{const f=fixture({value:'b',remote:'a',base:{id:'r1',version:'1',hash:h('a')}});assert.equal((await f.sync.sync('auto')).status,'synced');assert.equal(f.files.length,2);assert.equal(f.files[1].appProperties.quadraParent,'r1');});
test('multiple heads stop writes',async()=>{const f=fixture({remote:'a'});f.add('r2','b');assert.equal((await f.sync.sync('manual')).status,'multiple');assert.equal(f.stats().uploads,0);});
test('remote changed during upload keeps both heads',async()=>{const f=fixture({value:'b',remote:'a',base:{id:'r1',version:'1',hash:h('a')}});const orig=f.drive.publish;f.drive.publish=async(...args)=>{const r=await orig(...args);f.add('concurrent','c',f.files[0]);return r;};assert.equal((await f.sync.sync('auto')).status,'multiple');assert.equal(f.meta['drive-base'].id,'r1');assert.equal(f.files.length,3);});
test('wrong Drive account rejected',async()=>{const f=fixture();f.drive.identity.permissionId='wrong';await assert.rejects(()=>f.sync.sync(),/associato/);assert.equal(f.stats().uploads,0);});
test('corrupt remote content rejected',async()=>{const f=fixture({remote:'b'});f.payloads.r1.state.hash=h('c');await assert.rejects(()=>f.sync.sync(),/firma/);assert.equal(f.stats().uploads,0);});
test('local edit during download rejects replacement',async()=>{const f=fixture({remote:'b'});const orig=f.drive.download;f.drive.download=async f0=>{const b=await orig(f0);f.edit('c');return b;};await assert.rejects(()=>f.sync.sync('startup',async()=> 'pull'),/cambiato/);assert.equal((await f.store.current()).state.hash,h('c'));});
test('daily backup is separate and not duplicated',async()=>{const f=fixture();assert.ok(await f.sync.backup({automatic:true}));assert.equal(await f.sync.backup({automatic:true}),null);assert.equal(f.stats().backups,1);assert.equal(f.stats().uploads,0);});
test('manual backup can be repeated',async()=>{const f=fixture();await f.sync.backup();await f.sync.backup();assert.equal(f.stats().backups,2);});
test('logout prevents upload',async()=>{const f=fixture();f.sync.guard=()=>false;await assert.rejects(()=>f.sync.sync(),/terminata/);assert.equal(f.stats().uploads,0);});

test('backup verification retry does not create another file',async()=>{
  const f=fixture(),original=f.drive.downloadBackup;
  f.drive.downloadBackup=async()=>{throw Error('Verifica temporaneamente non riuscita');};
  await assert.rejects(()=>f.sync.backup({automatic:true}),/temporaneamente/);
  assert.equal(f.stats().backups,1);
  assert.equal(f.meta['drive-backup-pending:backup'].id,'b1');
  f.drive.downloadBackup=original;
  assert.equal((await f.sync.backup({automatic:true})).id,'b1');
  assert.equal(f.stats().backups,1);
  assert.equal(f.meta['drive-backup-pending:backup'],null);
});
test('backup folder change requires a new backup',async()=>{
  const f=fixture();await f.sync.backup({automatic:true});
  f.sync.settings.backup={id:'another'};
  await f.sync.backup({automatic:true});
  assert.equal(f.stats().backups,2);
});
test('backup content mismatch is never marked verified',async()=>{
  const f=fixture();f.drive.downloadBackup=async()=>f.codec.backup({state:{hash:h('b')}});
  await assert.rejects(()=>f.sync.backup(),/non verificabile/);
  assert.equal(f.meta['drive-backup'],undefined);
  assert.ok(f.meta['drive-backup-pending:backup']);
});

test('resume never initializes an empty Drive automatically',async()=>{const f=fixture();assert.equal((await f.sync.sync('resume')).status,'new');assert.equal(f.stats().uploads,0);});
test('resume never overwrites another archive without a common base',async()=>{const f=fixture({remote:'b'});assert.equal((await f.sync.sync('resume')).status,'choice');assert.equal(f.stats().uploads,0);});

test('automatic download checkpoints a clean local copy',async()=>{
  const f=fixture({remote:'a',base:{id:'r1',version:'1',hash:h('a')}});f.add('r2','b',f.files[0]);
  const r=await f.sync.sync('auto');assert.equal(r.status,'synced');assert.equal(r.pulled,true);assert.equal(f.stats().copies,1);
});
test('background pull never replaces data with an open editor',async()=>{
  const f=fixture({remote:'a',base:{id:'r1',version:'1',hash:h('a')}});f.add('r2','b',f.files[0]);f.sync.canApply=()=>false;
  assert.equal((await f.sync.sync('auto')).status,'remote-pending');assert.equal(f.stats().copies,0);
});

test('explicit new archive never overwrites a folder with data',async()=>{const f=fixture({remote:'b'});assert.equal((await f.sync.sync('initialize')).status,'choice');assert.equal(f.stats().uploads,0);});
test('explicit recovery does not initialize an empty folder',async()=>{const f=fixture();assert.equal((await f.sync.sync('recover')).status,'missing');assert.equal(f.stats().uploads,0);});
test('explicit recovery reads existing head without uploading blank archive',async()=>{const f=fixture({remote:'b'});assert.equal((await f.sync.sync('recover')).pulled,true);assert.equal(f.stats().uploads,0);assert.equal((await f.store.current()).state.hash,h('b'));});
