import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isQuadraPreference,resetQuadraDevice} from './reset-device.mjs';
function storage(values){
 const m=new Map(Object.entries(values));return {get length(){return m.size;},key:i=>[...m.keys()][i],removeItem:k=>m.delete(k),setItem:(k,v)=>m.set(k,v),getItem:k=>m.get(k)??null};
}
test('reset recognizes only login and onboarding preferences',()=>{
 for(const key of ['quadra-account-v1:x','quadra-account-v1:x:setup-v2','quadra-profile-v1:x','quadra-drive-tab-v1:x','quadra-remember-device-v1','quadra-drive-setup-v1','quadra-drive-logout-v1'])assert.ok(isQuadraPreference(key),key);
 for(const key of ['quadra-theme','quadra-notify-local-v1','quadra-notified-2026-12-05-7','quadra-other-data','nido-theme','unrelated','firebase:authUser:x'])assert.equal(isQuadraPreference(key),false,key);
});
test('sign out before resetting config; no database access or deletion',async()=>{
 const local=storage({'quadra-account-v1:x':'cloud','quadra-profile-v1:x':'profile','quadra-theme':'dark','unrelated':'keep'}),session=storage({'quadra-drive-tab-v1:x':'token','quadra-drive-setup-v1':'draft'});
 let disconnected=false;
 await resetQuadraDevice({local,session,disconnect:async()=>{assert.equal(local.getItem('quadra-account-v1:x'),'cloud');disconnected=true;}});
 assert.ok(disconnected);
 assert.equal(local.getItem('quadra-account-v1:x'),null);assert.equal(local.getItem('quadra-profile-v1:x'),null);
 assert.equal(local.getItem('quadra-theme'),'dark');assert.equal(local.getItem('unrelated'),'keep');assert.equal(local.getItem('quadra-drive-logout-v1'),'1');assert.equal(session.length,0);
});
test('failed sign out leaves preferences intact',async()=>{
 const local=storage({'quadra-account-v1:x':'cloud'}),session=storage({});
 await assert.rejects(()=>resetQuadraDevice({local,session,disconnect:async()=>{throw Error('signout failed');}}),/signout failed/);
 assert.equal(local.getItem('quadra-account-v1:x'),'cloud');
});
