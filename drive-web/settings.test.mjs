import {test} from 'node:test';
import assert from 'node:assert/strict';
import {archiveNamespace,readPreference,savePreference,validSettings} from './settings.mjs';
const drive={mode:'drive',account:'g1',data:{id:'d1',name:'Dati'},backup:{id:'b1',name:'Backup'},auto:true};
test('UID isolation',()=>assert.notEqual(archiveNamespace('p','alice',drive),archiveNamespace('p','bob',drive)));
test('Drive identity and folder isolation',()=>{
  assert.notEqual(archiveNamespace('p','a',drive),archiveNamespace('p','a',{...drive,account:'g2'}));
  assert.notEqual(archiveNamespace('p','a',drive),archiveNamespace('p','a',{...drive,data:{id:'d2',name:'Dati'}}));
  assert.notEqual(archiveNamespace('p','a',drive),archiveNamespace('p','a',{mode:'local'}));
});
test('backup change does not change working archive',()=>assert.equal(archiveNamespace('p','a',drive),archiveNamespace('p','a',{...drive,backup:{id:'b2',name:'new'}})));
test('same folder rejected and extra fields discarded',()=>{
  assert.throws(()=>validSettings({...drive,backup:drive.data}));
  assert.equal(validSettings({...drive,token:'secret'}).token,undefined);
});
test('preferences isolated by project and uid',()=>{
  const m=new Map(),storage={getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,v)};
  savePreference(storage,'p','a',drive);
  assert.equal(readPreference(storage,'p','b'),null);
  assert.equal(readPreference(storage,'q','a'),null);
  assert.equal(readPreference(storage,'p','a').data.id,'d1');
});

test('local folder archives isolated by selected folder ID and account',()=>{
  const f={mode:'folder',folderId:'one',dataName:'Dati',backupName:'Backup',auto:true};
  assert.notEqual(archiveNamespace('p','a',f),archiveNamespace('p','a',{...f,folderId:'two'}));
  assert.notEqual(archiveNamespace('p','a',f),archiveNamespace('p','b',f));
  assert.notEqual(archiveNamespace('p','a',f),archiveNamespace('p','a',{mode:'local'}));
  assert.equal(validSettings({...f,handle:'not serialized'}).handle,undefined);
});

test('remember verified Drive email without changing archive identity or storing tokens',()=>{
  const saved=validSettings({...drive,accountEmail:'test@example.com',access_token:'secret',refresh_token:'secret'});
  assert.equal(saved.accountEmail,'test@example.com');
  assert.equal(saved.access_token,undefined);assert.equal(saved.refresh_token,undefined);
  assert.equal(archiveNamespace('p','a',drive),archiveNamespace('p','a',saved));
  assert.equal(validSettings({...drive,accountEmail:'invalid'}).accountEmail,undefined);
});

test('cloud cache isolates project, user and family; never trusts stored role or profile',()=>{
 const s={mode:'cloud',spaceId:'family1',role:'owner',profileId:'fake',token:'secret'};
 assert.deepEqual(validSettings(s),{mode:'cloud',spaceId:'family1',auto:true});
 assert.notEqual(archiveNamespace('p','a',s),archiveNamespace('p','b',s));
 assert.notEqual(archiveNamespace('p','a',s),archiveNamespace('p','a',{...s,spaceId:'family2'}));
 assert.notEqual(archiveNamespace('p','a',s),archiveNamespace('p','a',{mode:'local'}));
 assert.throws(()=>validSettings({...s,spaceId:'../wrong'}));
});
