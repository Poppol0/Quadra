import {after,before,beforeEach,test} from 'node:test';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {collection,doc,getDoc,getDocs,setDoc,updateDoc,deleteDoc,writeBatch,serverTimestamp,Timestamp} from 'firebase/firestore';
import {familyAccess} from '../family-access.mjs';
const projectId='demo-quadra-family';let env;
const ownerId='owner',memberId='member',email='member@example.test',token='a'.repeat(32);
const user=(uid,address,verified=true)=>({uid,email:address,emailVerified:verified});
const db=(uid,address=uid+'@example.test',verified=true)=>env.authenticatedContext(uid,{email:address,email_verified:verified}).firestore();
const f=d=>doc(d,'quadraFamilies',ownerId);
const i=(d,t=token)=>doc(d,'quadraFamilies',ownerId,'invites',t);
const m=(d,u=memberId)=>doc(d,'quadraFamilies',ownerId,'members',u);
const ix=(d,u=memberId)=>doc(d,'quadraFamilyIndex',u,'families',ownerId);
const directory={ownerUid:ownerId,label:'Famiglia test',dataFolderId:'data',backupFolderId:'backup',mode:'directory-beta'};
const invite=(overrides={})=>({email,role:'editor',createdAt:serverTimestamp(),expiresAt:Timestamp.fromMillis(Date.now()+6*86400000),acceptedBy:null,acceptedAt:null,...overrides});
const owner=()=>db(ownerId);
const recipient=()=>db(memberId,email);
async function seed(){
  const o=owner();await assertSucceeds(setDoc(f(o),{...directory,createdAt:serverTimestamp()}));await assertSucceeds(setDoc(i(o),invite()));
}
function join(d,u=memberId,mail=email,t=token,role='editor'){
  const b=writeBatch(d);b.update(i(d,t),{acceptedBy:u,acceptedAt:serverTimestamp()});
  b.set(m(d,u),{uid:u,email:mail,role,inviteId:t,joinedAt:serverTimestamp()});
  b.set(ix(d,u),{familyId:ownerId,joinedAt:serverTimestamp()});return b.commit();
}
before(async()=>{if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use the Firestore emulator only');env=await initializeTestEnvironment({projectId,firestore:{rules:readFileSync(new URL('../../firestore.family.rules',import.meta.url),'utf8')}});});
beforeEach(async()=>env.clearFirestore());
after(async()=>env?.cleanup());
test('owner creates private family, other accounts cannot create or list it',async()=>{
  await seed();const stranger=db('stranger'),anonymous=env.unauthenticatedContext().firestore();
  await assertFails(getDoc(f(stranger)));await assertFails(getDoc(f(anonymous)));await assertFails(getDocs(collection(owner(),'quadraFamilies')));
  await assertFails(updateDoc(f(owner()),{ownerUid:'stranger'}));
  await assertFails(setDoc(doc(stranger,'quadraFamilies','other'),{...directory,ownerUid:'other',createdAt:serverTimestamp()}));
  await assertFails(setDoc(doc(db('bad','bad@example.test',false),'quadraFamilies','bad'),{...directory,ownerUid:'bad',createdAt:serverTimestamp()}));
  await assertFails(setDoc(doc(owner(),'transactions','tx'),{amount:123}));
});
test('invite only readable by verified matching email and owner; not publicly listable',async()=>{
  await seed();await assertSucceeds(getDoc(i(recipient())));await assertFails(getDoc(i(db('other'))));await assertFails(getDoc(i(db(memberId,email,false))));
  await assertFails(getDocs(collection(recipient(),'quadraFamilies',ownerId,'invites')));
  await assertFails(setDoc(i(recipient(),'b'.repeat(32)),invite()));
});
test('atomic acceptance creates member and private index; no role escalation',async()=>{
  await seed();const d=recipient();
  await assertFails(setDoc(m(d),{uid:memberId,email,role:'editor',inviteId:token,joinedAt:serverTimestamp()}));
  await assertFails(updateDoc(i(d),{acceptedBy:memberId,acceptedAt:serverTimestamp()}));
  await assertFails(join(db('other'),'other','other@example.test'));
  await assertFails(join(d,memberId,email,token,'owner'));
  await assertSucceeds(join(d));await assertSucceeds(getDoc(f(d)));await assertSucceeds(getDoc(ix(d)));
  await assertFails(updateDoc(m(d),{role:'owner'}));await assertFails(getDocs(collection(d,'quadraFamilies',ownerId,'members')));
  await assertFails(getDoc(ix(db('other'))));
});
test('revocation removes membership and index atomically, consumed invite cannot be replayed',async()=>{
  await seed();const d=recipient(),o=owner();await assertSucceeds(join(d));
  await assertFails(deleteDoc(m(o)));await assertFails(deleteDoc(ix(o)));
  const b=writeBatch(o);b.delete(m(o));b.delete(ix(o));await assertSucceeds(b.commit());
  await assertFails(getDoc(f(d)));await assertFails(join(d));await assertFails(deleteDoc(i(o)));
});
test('expired invite cannot be accepted and owner can cancel pending invite',async()=>{
  await seed();const expired='b'.repeat(32);
  await env.withSecurityRulesDisabled(async c=>setDoc(i(c.firestore(),expired),{...invite(),createdAt:Timestamp.fromMillis(Date.now()-86400000),expiresAt:Timestamp.fromMillis(Date.now()-1000)}));
  await assertFails(getDoc(i(recipient(),expired)));await assertFails(join(recipient(),memberId,email,expired));
  await assertSucceeds(deleteDoc(i(owner())));await assertFails(join(recipient()));
});
test('client end-to-end directory lifecycle uses only rules-authorized operations',async()=>{
  const o=familyAccess(owner(),user(ownerId,'owner@example.test')),r=familyAccess(recipient(),user(memberId,email));
  await o.create('Famiglia test',{mode:'drive',data:{id:'data'},backup:{id:'backup'}});
  const code=await o.invite(email);await r.accept(code);
  const own=await o.read(),joined=await r.read();
  if(own.members.length!==1||joined.joined[0]?.id!==ownerId)throw Error('Membership not visible');
  await o.revoke(memberId);if((await r.read()).joined.length)throw Error('Revocation not applied');
});
