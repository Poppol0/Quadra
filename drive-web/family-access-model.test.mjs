import {test} from 'node:test';
import assert from 'node:assert/strict';
import {familyDirectory,normalizeInviteEmail,inviteCode,parseInviteCode,newInviteToken} from './family-access-model.mjs';
test('invite codes have strict UID and 128-bit random token format',()=>{
  const token=newInviteToken({getRandomValues:b=>{b.fill(0xab);return b;}});
  assert.equal(token,'ab'.repeat(16));assert.deepEqual(parseInviteCode(inviteCode('owner1',token)),{family:'owner1',token});
  for(const s of ['owner/one.'+token,'owner.'+token+'.x','owner.abc','../'+token,''])assert.throws(()=>parseInviteCode(s));
});
test('email normalization preserves address, rejects malformed addresses',()=>{
  assert.equal(normalizeInviteEmail('  Person+Family@Example.com  '),'person+family@example.com');
  for(const s of ['','a','a @b.com','a@b','a@b@c.com'])assert.throws(()=>normalizeInviteEmail(s));
});
test('directory refers only to two distinct existing settings IDs, not tokens',()=>{
  const value=familyDirectory('owner',' Family ',{mode:'drive',data:{id:'data'},backup:{id:'backup'},token:'secret'});
  assert.deepEqual(value,{ownerUid:'owner',label:'Family',dataFolderId:'data',backupFolderId:'backup',mode:'directory-beta'});
  assert.throws(()=>familyDirectory('owner','Family',{mode:'local'}));
  assert.throws(()=>familyDirectory('owner','Family',{mode:'drive',data:{id:'same'},backup:{id:'same'}}));
});
