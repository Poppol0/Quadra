import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cachedArchiveExists,drivePrompt,driveButton} from './resume.mjs';
function fake({exists=true,record,enumerate=true,workspace=true}={}){
  let opens=0,aborts=0,closes=0,openedName;
  const factory={open(name){
    opens++;openedName=name;const req={};
    Promise.resolve().then(()=>{
      if(!exists){req.transaction={abort(){aborts++;Promise.resolve().then(()=>req.onerror());}};req.onupgradeneeded();return;}
      req.result={objectStoreNames:{contains:()=>workspace},close(){closes++;},transaction(){
        const tx={objectStore(){return {get(key){assert.equal(key,'current');const r={result:record};Promise.resolve().then(()=>{r.onsuccess();tx.oncomplete();});return r;}}}};return tx;
      }};req.onsuccess();
    });return req;
  }};
  if(enumerate)factory.databases=async()=>exists?[{name:'quadra-account-uid-folder'}]:[];
  return {factory,stats:()=>({opens,aborts,closes,openedName})};
}
test('remembered archive opens only the exact account namespace',async()=>{
  const f=fake({record:{revision:2,state:{members:[]},documents:{}}});
  assert.equal(await cachedArchiveExists(f.factory,'uid-folder'),true);
  assert.equal(f.stats().openedName,'quadra-account-uid-folder');
  assert.equal(f.stats().closes,1);
  assert.equal(await cachedArchiveExists(f.factory,'other-user'),false);
  assert.equal(f.stats().opens,1);
});
test('missing database is not created on first device',async()=>{
  const f=fake({exists:false});assert.equal(await cachedArchiveExists(f.factory,'uid-folder'),false);assert.equal(f.stats().opens,0);
});
test('fallback aborts new database when enumeration unavailable',async()=>{
  const f=fake({exists:false,enumerate:false});assert.equal(await cachedArchiveExists(f.factory,'uid-folder'),false);assert.equal(f.stats().aborts,1);
});
test('empty or invalid record is not considered an existing archive',async()=>{
  for(const record of [undefined,{}, {revision:1,state:{}}]){
    const f=fake({record});assert.equal(await cachedArchiveExists(f.factory,'uid-folder'),false);
  }
});
test('no repeated account chooser after a verified Drive identity',()=>{
  assert.deepEqual(drivePrompt({account:'id',accountEmail:'test@example.com'}),{prompt:'',login_hint:'test@example.com'});
  assert.deepEqual(drivePrompt({account:'id'}),{prompt:'select_account'});
  assert.deepEqual(drivePrompt(null),{prompt:'select_account'});
});
test('toolbar never describes expired token as connected',()=>{
  assert.equal(driveButton(false),'Collega Drive');assert.equal(driveButton(true),'Sincronizza');
});
