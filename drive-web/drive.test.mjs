import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Drive} from './drive.mjs';
const hash='a'.repeat(64),zipHash='b'.repeat(64);
const expected={id:'f1',folder:'backups',name:'Quadra_backup_test.zip',hash,zipHash,size:10};
const meta={id:expected.id,parents:[expected.folder],name:expected.name,version:'1',headRevisionId:'rev1',sha256Checksum:zipHash,mimeType:'application/zip',size:'10',appProperties:{quadraBackup:'v1',quadraHash:hash}};
function fixture(sequence,{badBytes=false}={}){
  const d=new Drive({}),blob={size:10};
  let count=0;
  d.file=async()=>({...sequence[Math.min(count++,sequence.length-1)]});
  d.request=async()=>({blob:async()=>blob});
  return {d,blob,digest:async()=>badBytes?'c'.repeat(64):zipHash,count:()=>count};
}
test('backup verifies despite changed metadata version',async()=>{
  const f=fixture([meta,{...meta,version:'2'}]);
  assert.equal(await f.d.downloadBackup(expected,f.digest),f.blob);
});
test('stable content revision suffices when Drive checksum is absent',async()=>{
  const a={...meta,sha256Checksum:undefined},f=fixture([a,{...a,version:'3'}]);
  assert.equal(await f.d.downloadBackup(expected,f.digest),f.blob);
});
test('reject changed bytes even when metadata agrees',async()=>{
  const f=fixture([meta,meta],{badBytes:true});
  await assert.rejects(()=>f.d.downloadBackup(expected,f.digest),/ZIP originale/);
});
test('reject changed server checksum',async()=>{
  const f=fixture([meta,{...meta,version:'2',sha256Checksum:'c'.repeat(64)}]);
  await assert.rejects(()=>f.d.downloadBackup(expected,f.digest),/modificato/);
});
test('reject moved or trashed backup',async()=>{
  for(const after of [{...meta,parents:['other']},{...meta,trashed:true}]){
    const f=fixture([meta,after]);await assert.rejects(()=>f.d.downloadBackup(expected,f.digest),/non corrisponde/);
  }
});
test('retry same file if only general version exists and changes',async()=>{
  const a={...meta,sha256Checksum:undefined,headRevisionId:undefined};
  const f=fixture([a,{...a,version:'2'},{...a,version:'3'},{...a,version:'3'}]);
  assert.equal(await f.d.downloadBackup(expected,f.digest),f.blob);
  assert.equal(f.count(),4);
});
test('unstable metadata without content identity stays unverified',async()=>{
  const seq=Array.from({length:6},(_,i)=>({...meta,version:String(i+1),sha256Checksum:undefined,headRevisionId:undefined}));
  const f=fixture(seq);await assert.rejects(()=>f.d.downloadBackup(expected,f.digest),/verifica non conclusa/);
});
test('strict download for synchronization is unchanged',async()=>{
  const f=fixture([meta,{...meta,version:'2'}]);
  await assert.rejects(()=>f.d.download({id:meta.id,version:'1'}),/modificato durante il download/);
});
