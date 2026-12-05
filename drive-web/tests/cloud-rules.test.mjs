import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,getDoc,getDocs,collection,setDoc,updateDoc,deleteDoc,writeBatch,serverTimestamp} from 'firebase/firestore';
import {cloudAccess} from '../cloud-access.mjs';
import {CloudArchive} from '../cloud-archive.mjs';
import {SECTIONS} from '../cloud-model.mjs';
const projectId='demo-quadra-family';let env;
const user=(uid,verified=true)=>({uid,email:uid+'@example.test',emailVerified:verified});
const db=(uid,verified=true)=>env.authenticatedContext(uid,{email:user(uid).email,email_verified:verified}).firestore();
const root=d=>doc(d,'quadraCloudSpaces','owner');
const child=(d,c,k)=>doc(collection(root(d),c),k);
const record=(id,amount_cents=100)=>({id,amount_cents});
const state=(rows=[])=>({format:'quadra-family-v1',version:5,...Object.fromEntries(SECTIONS.map(k=>[k,k==='transactions'?rows:k==='members'?[{id:'profile',name:'Persona',active:true}]:[]]))});
const service=(d,u)=>cloudAccess(d,user(u));
const archive=(d,u)=>new CloudArchive({db:d,user:user(u),space:'owner'});
async function seed(){
 const o=db('owner'),a=archive(o,'owner'),s=state([record('a')]);
 await service(o,'owner').create('Famiglia test');await a.commit(0,null,s);return {o,a,s};
}
before(async()=>{if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use emulator only');env=await initializeTestEnvironment({projectId,firestore:{rules:readFileSync(new URL('../../firestore.family.rules',import.meta.url),'utf8')}});});
beforeEach(async()=>env.clearFirestore());
after(async()=>env?.cleanup());
test('owner can initialize; outsider and unverified user cannot read cloud',async()=>{
 const {o,a,s}=await seed();assert.equal((await a.read()).revision,1);
 for(const d of [db('outsider'),db('owner',false),env.unauthenticatedContext().firestore()]){
   await assertFails(getDoc(root(d)));await assertFails(getDocs(collection(root(d),'records')));
 }
 await assertFails(setDoc(child(o,'records','transactions~bad'),{collection:'transactions',id:'bad',json:'{}',updatedBy:'owner',revision:2}));
 await assertFails(updateDoc(child(o,'heads','current'),{revision:2}));
 await assertFails(setDoc(doc(o,'unrelated','x'),{value:1}));
 assert.equal((await a.read()).state.transactions[0].id,s.transactions[0].id);
});
test('invite is bound to an existing profile and verified recipient; revoked access is denied',async()=>{
 const {o,a,s}=await seed(),m=db('member'),recipient=service(m,'member');
 await assert.rejects(()=>service(o,'owner').invite('member@example.test','missing'));
 const code=await service(o,'owner').invite('member@example.test','profile');
 await assert.rejects(()=>service(db('outsider'),'outsider').accept(code));
 await recipient.accept(code);assert.equal((await recipient.read())[0].profileId,'profile');
 const ca=archive(m,'member'),base=await ca.read();
 const next=state([...s.transactions,record('b')]);await ca.commit(base.revision,base.state,next);
 assert.deepEqual((await a.read()).state.transactions.map(x=>x.id),['a','b']);
 const audits=await getDocs(collection(root(o),'audit'));assert.equal(audits.size,2);
 const audit=audits.docs.find(x=>x.data().revision===2);assert.equal(audit.data().actorUid,'member');
 await assertFails(updateDoc(audit.ref,{actorUid:'owner'}));await assertFails(deleteDoc(audit.ref));
 const member=child(m,'members','member');await assertFails(updateDoc(member,{profileId:'other'}));
 await assert.rejects(()=>ca.commit(2,next,{...next,members:[{id:'profile',name:'Altro'}]}));
 await service(o,'owner').revoke('member');await assertFails(getDoc(child(m,'heads','current')));
 await assertFails(getDocs(collection(root(m),'records')));
 await assert.rejects(()=>ca.commit(2,next,state([record('x')])));await assert.rejects(()=>recipient.accept(code));
});
test('stale concurrent writer cannot overwrite newer records; deletion is audited',async()=>{
 const {o,a,s}=await seed(),second=archive(db('owner'),'owner');
 const before=await second.read();const next=state([record('a',200),record('b')]);
 await a.commit(1,s,next);await assert.rejects(()=>second.commit(before.revision,before.state,state([record('a',300)])),/Conflitto/);
 await a.commit(2,next,state([record('b')]));
 const end=await a.read();assert.equal(end.revision,3);assert.deepEqual(end.state.transactions.map(x=>x.id),['b']);
 const audits=await getDocs(collection(root(o),'audit'));assert.deepEqual(audits.docs.find(x=>x.data().revision===3).data().removes,['transactions~a']);
});
test('collaborator cannot change anagrafica or forge audit actor',async()=>{
 const {o}=await seed(),m=db('member');await service(m,'member').accept(await service(o,'owner').invite('member@example.test','profile'));
 const commit='a'.repeat(32),b=writeBatch(m);
 b.set(child(m,'audit',commit),{revision:2,actorUid:'owner',at:serverTimestamp(),puts:[],removes:[]});
 b.update(child(m,'heads','current'),{revision:2,commitId:commit,updatedBy:'owner',updatedAt:serverTimestamp()});
 await assertFails(b.commit());
});


test('incremental archive read keeps unchanged records, applies updates, additions and deletions',async()=>{
 const {o,a,s}=await seed(),m=db('member');
 await service(m,'member').accept(await service(o,'owner').invite('member@example.test','profile'));
 const ca=archive(m,'member'),base=await ca.read();
 assert.deepEqual(await ca.read(base),base);
 const next=state([record('a',200),record('b'),record('c')]);
 await a.commit(1,s,next);
 const newer=state([record('b',300),record('c'),record('d')]);
 await a.commit(2,next,newer);
 const delta=await ca.read(base),full=await ca.read();
 assert.deepEqual(delta,full);
 assert.equal(delta.revision,3);
 assert.deepEqual(delta.state.transactions,[record('b',300),record('c'),record('d')]);
 assert.deepEqual(await ca.read(delta),delta);
 await service(o,'owner').revoke('member');
 await assert.rejects(()=>ca.read(delta));
});
test('incremental archive handles metadata-only revisions and rejects inconsistent baseline',async()=>{
 const {a,s}=await seed(),base=await a.read(),next={...s,version:6};
 await a.commit(1,s,next);
 const delta=await a.read(base);
 assert.deepEqual(delta,await a.read());
 assert.equal(delta.state.version,6);
 await assert.rejects(()=>a.read({...delta,commitId:'invalid'}),/Base cloud incoerente/);
});

test('membership listener detects revocation without changing archive revision', {timeout:20000}, async()=>{
 const {o,a}=await seed(),m=db('member'),recipient=service(m,'member');
 await recipient.accept(await service(o,'owner').invite('member@example.test','profile'));
 const head=(await a.head()).revision;
 let stop;
 const revoked=new Promise((resolve,reject)=>{
   stop=recipient.watchMembership('owner','profile',resolve,reject);
 });
 try{
   await service(o,'owner').revoke('member');
   const err=await revoked;
   assert.equal(err.code,'permission-denied');
   assert.equal((await a.head()).revision,head);
   await assertFails(getDoc(child(m,'heads','current')));
 }finally{stop?.();}
});

test('backup configuration changes require owner consent; daily reservations remain immutable',async()=>{
 const {o}=await seed(),m=db('member');
 await service(m,'member').accept(await service(o,'owner').invite('member@example.test','profile'));
 const {CloudBackupCoordinator}=await import('../cloud-backup-coordinator.mjs');
 const config={account:'drive-owner',folderId:'private-folder',folderName:'Backup Test'};
 const owner=new CloudBackupCoordinator({db:o,user:user('owner'),space:'owner'});
 assert.equal(await owner.read(),null);
 await owner.configure(config);assert.deepEqual(await owner.read(),config);
 const a=new CloudBackupCoordinator({db:db('owner'),user:user('owner'),space:'owner'});
 const [first,second]=await Promise.all([owner.reserve('2026-12-04',config,async()=> 'file-a'),a.reserve('2026-12-04',config,async()=> 'file-b')]);
 assert.deepEqual(first,second);
 await assert.rejects(()=>a.configure({...config,folderId:'other'}));
 for(const actor of [m,db('outsider'),db('owner',false)]){
   await assertFails(getDoc(child(actor,'backupSettings','current')));
   await assertFails(getDoc(child(actor,'backupDays','2026-12-04')));
   await assertFails(setDoc(child(actor,'backupDays','2026-12-05'),{fileId:'fake',folderId:config.folderId,createdAt:serverTimestamp()}));
 }
 await assertFails(updateDoc(child(o,'backupDays','2026-12-04'),{fileId:'other'}));
 await assertFails(deleteDoc(child(o,'backupSettings','current')));
});

test('attachment folder is member-readable, owner-created and separate from backup',async()=>{
 const {o}=await seed(),m=db('member');await service(m,'member').accept(await service(o,'owner').invite('member@example.test','profile'));
 const {CloudAttachmentDirectory}=await import('../cloud-attachment.mjs');
 const config={account:'drive-owner',folderId:'attachments-folder',folderName:'Attachments Test'};
 const directory=new CloudAttachmentDirectory({db:o,user:user('owner'),space:'owner'});
 await directory.configure(config);
 const member=new CloudAttachmentDirectory({db:m,user:user('member'),space:'owner'});assert.deepEqual(await member.read(),config);
 await assertFails(getDoc(child(db('outsider'),'attachmentSettings','current')));
 await assertFails(updateDoc(child(m,'attachmentSettings','current'),{folderName:'modified'}));
 await assertFails(setDoc(child(o,'backupSettings','current'),{...config,createdAt:serverTimestamp()}));
 await service(o,'owner').revoke('member');await assert.rejects(()=>member.read());
});

test('multiple owned spaces isolate records, invitations, settings and membership',async()=>{
 const {o,a,s}=await seed(),second=await service(o,'owner').create('Nuovo archivio');
 assert.match(second,/^space_[a-f0-9]{32}$/);assert.notEqual(second,'owner');
 const owned=await service(o,'owner').read();assert.deepEqual(new Set(owned.map(x=>x.id)),new Set(['owner',second]));
 const isolated=new CloudArchive({db:o,user:user('owner'),space:second});
 const empty=state();await isolated.commit(0,null,empty);assert.deepEqual((await isolated.read()).state.transactions,[]);assert.deepEqual((await a.read()).state.transactions,s.transactions);
 const api=cloudAccess(o,user('owner'),()=>true,second),m=db('member');
 const code=await api.invite('member@example.test','profile');assert.ok(code.startsWith(second+'.'));
 await service(m,'member').accept(code);assert.equal((await api.list()).members.length,1);assert.equal((await service(o,'owner').list()).members.length,0);
 await assertFails(getDoc(child(m,'heads','current')));
 const memberArchive=new CloudArchive({db:m,user:user('member'),space:second});assert.equal((await memberArchive.read()).revision,1);
 await assert.rejects(()=>cloudAccess(m,user('member'),()=>true,second).invite('outsider@example.test','profile'));
 await assertFails(getDocs(collection(db('outsider'),'quadraCloudSpaces')));
 await assertFails(updateDoc(doc(o,'quadraCloudSpaces',second),{ownerUid:'outsider'}));
 const {CloudBackupCoordinator}=await import('../cloud-backup-coordinator.mjs');
 const backup=new CloudBackupCoordinator({db:o,user:user('owner'),space:second});await backup.configure({account:'drive-owner',folderId:'second-backup',folderName:'Backup secondo'});
 assert.equal((await backup.read()).folderId,'second-backup');
 await api.revoke('member');await assert.rejects(()=>memberArchive.read());assert.deepEqual((await a.read()).state.transactions,s.transactions);
});

test('owner can replace missing Drive destinations without deleting old data; collaborators cannot',async()=>{
 const {o,a,s}=await seed(),m=db('member');await service(m,'member').accept(await service(o,'owner').invite('member@example.test','profile'));
 const {CloudBackupCoordinator}=await import('../cloud-backup-coordinator.mjs');
 const {CloudAttachmentDirectory}=await import('../cloud-attachment.mjs');
 const backup=new CloudBackupCoordinator({db:o,user:user('owner'),space:'owner'}),attachment=new CloudAttachmentDirectory({db:o,user:user('owner'),space:'owner'});
 const config=id=>({account:'drive-owner',folderId:id,folderName:id});
 const b1=config('backup1'),b2=config('backup2'),a1=config('attach1'),a2=config('attach2');
 await backup.configure(b1);await attachment.configure(a1);
 const first=await backup.reserve('2026-12-05',b1,async()=> 'file-one');
 await assert.rejects(()=>backup.configure(a1,{replaceFolderId:b1.folderId}));
 await assert.rejects(()=>attachment.configure(b1,{replaceFolderId:a1.folderId}));
 await assert.rejects(()=>attachment.configure(a2));
 await assertFails(setDoc(child(o,'attachmentSettings','current'),{...a2,createdAt:serverTimestamp()}));
 await attachment.configure(a2,{replaceFolderId:a1.folderId});assert.deepEqual(await attachment.history(),[a1]);
 await backup.configure(b2,{replaceFolderId:b1.folderId});
 const second=await backup.reserve('2026-12-05',b2,async()=> 'file-two');assert.notEqual(first.fileId,second.fileId);
 assert.deepEqual(await backup.reserve('2026-12-05',b2,async()=> 'unused'),second);
 await assert.rejects(()=>backup.reserve('2026-12-05',b1,async()=> 'unused'));
 await backup.configure(b1,{replaceFolderId:b2.folderId});assert.deepEqual(await backup.reserve('2026-12-05',b1,async()=> 'unused'),first);
 await assertFails(setDoc(child(m,'backupSettings','current'),{...b2,createdAt:serverTimestamp()}));
 await assertFails(setDoc(child(m,'attachmentSettings','current'),{...a1,createdAt:serverTimestamp()}));
 await assertFails(getDoc(child(m,'attachmentFolders','attach1')));
 assert.deepEqual((await a.read()).state,s);
});
