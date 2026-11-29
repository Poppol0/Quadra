import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readDriveSession,saveDriveSession,clearDriveSessions,validDriveSession,sessionKey,resumeAction} from './tab-session.mjs';
function storage(){
  const data=new Map();
  return {get length(){return data.size;},key:i=>[...data.keys()][i],getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
}
const now=100000,entry={account:'drive1',token:'access-only',expires:now+300000};
test('tab reload restores only the exact account and archive',()=>{
  const s=storage();assert.equal(saveDriveSession(s,'alice-data','drive1',entry,now),true);
  assert.deepEqual(readDriveSession(s,'alice-data','drive1',now),entry);
  assert.equal(readDriveSession(s,'bob-data','drive1',now),null);
  assert.equal(readDriveSession(s,'alice-other','drive1',now),null);
  assert.equal(readDriveSession(s,'alice-data','drive2',now),null);
});
test('expired token deleted, never extends Google expiry',()=>{
  const s=storage();saveDriveSession(s,'a','drive1',entry,now);
  assert.equal(readDriveSession(s,'a','drive1',entry.expires),null);
  assert.equal(s.getItem(sessionKey('a')),null);
  assert.equal(validDriveSession({...entry,expires:now+86400000},'drive1',now),null);
});
test('session record excludes refresh tokens and password',()=>{
  const s=storage();saveDriveSession(s,'a','drive1',{...entry,refresh_token:'secret',password:'secret'},now);
  assert.deepEqual(JSON.parse(s.getItem(sessionKey('a'))),entry);
});
test('logout clears all Drive sessions, not account preferences',()=>{
  const s=storage();s.setItem('preference','kept');saveDriveSession(s,'a','drive1',entry,now);saveDriveSession(s,'b','drive1',entry,now);
  clearDriveSessions(s);assert.equal(s.length,1);assert.equal(s.getItem('preference'),'kept');
});
test('refresh bypasses choice, explicit login shows choice, missing cache never opens empty archive',()=>{
  assert.equal(resumeAction({cached:true,freshLogin:false}),'open');
  assert.equal(resumeAction({cached:true,freshLogin:true}),'choose');
  assert.equal(resumeAction({cached:false,freshLogin:false}),'choose');
});
test('blocked storage degrades safely',()=>{
  const s={getItem(){throw Error('blocked');},setItem(){throw Error('blocked');},removeItem(){throw Error('blocked');}};
  assert.equal(readDriveSession(s,'a','drive1',now),null);assert.equal(saveDriveSession(s,'a','drive1',entry,now),false);
});
