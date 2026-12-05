import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isQuadraDatabase,isQuadraPreference,resetQuadraDevice} from './reset-device.mjs';
function storage(values){
 const m=new Map(Object.entries(values));return {get length(){return m.size;},key:i=>[...m.keys()][i],removeItem:k=>m.delete(k),setItem:(k,v)=>m.set(k,v),getItem:k=>m.get(k)??null};
}
test('reset recognizes only Quadra-owned data and preserves auth SDK storage',()=>{
 assert.ok(isQuadraDatabase('quadra-account-test'));assert.ok(isQuadraDatabase('quadra-online'));
 assert.equal(isQuadraDatabase('firebaseLocalStorageDb'),false);
 for(const key of ['quadra-theme','quadra-account-v1:x','nido-theme','%5B%22x%22%5D:quadra-notify-local-v1','%5B%22x%22%5D:quadra-notified-2026-12-05-7'])assert.ok(isQuadraPreference(key),key);
 assert.equal(isQuadraPreference('unrelated'),false);
});
test('disconnect before deleting, verify all known copies removed, keep unrelated data',async()=>{
 const names=new Set(['quadra-account-test','quadra-online','firebaseLocalStorageDb']);
 let disconnected=false;
 const factory={databases:async()=>[...names].map(name=>({name})),deleteDatabase(name){
  assert.ok(disconnected);const req={};queueMicrotask(()=>{names.delete(name);req.onsuccess();});return req;
 }};
 const local=storage({'quadra-theme':'dark','unrelated':'keep'}),session=storage({'quadra-drive-tab-v1:x':'token'});
 assert.equal(await resetQuadraDevice({factory,local,session,disconnect:async()=>{disconnected=true;}}),2);
 assert.deepEqual([...names],['firebaseLocalStorageDb']);
 assert.equal(local.getItem('quadra-theme'),null);assert.equal(local.getItem('unrelated'),'keep');assert.equal(local.getItem('quadra-drive-logout-v1'),'1');assert.equal(session.length,0);
});
test('unsupported enumeration aborts before disconnect or deletion',async()=>{
 let disconnected=false;await assert.rejects(()=>resetQuadraDevice({factory:{},local:storage({}),session:storage({}),disconnect:async()=>{disconnected=true;}}),/non permette/);assert.equal(disconnected,false);
});
test('blocked deletion reports failure and keeps preferences for retry',async()=>{
 const local=storage({'quadra-theme':'dark'}),factory={databases:async()=>[{name:'quadra-account-test'}],deleteDatabase(){const req={};queueMicrotask(()=>req.onblocked());return req;}};
 await assert.rejects(()=>resetQuadraDevice({factory,local,session:storage({}),disconnect:async()=>{}}),/Chiudila/);
 assert.equal(local.getItem('quadra-theme'),'dark');
});
