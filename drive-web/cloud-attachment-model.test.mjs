import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encryptAttachment,decryptAttachment,attachmentRef,portableState} from './cloud-attachment-model.mjs';
import {SECTIONS,splitCloud,joinCloud} from './cloud-model.mjs';
test('encrypted file roundtrip, unique keys, tamper detection and family binding',async()=>{
 const blob=new Blob(['%PDF-fake'],{type:'application/pdf'}),meta={id:'a'.repeat(32),mime_type:blob.type,size:blob.size,name:'test.pdf',tag:'documento'};
 const a=await encryptAttachment('owner','folder','file1',meta,blob),b=await encryptAttachment('owner','folder','file2',meta,blob);
 assert.notEqual(a.ref.file_key,b.ref.file_key);assert.equal(a.blob.size,blob.size+16);assert.equal(await (await decryptAttachment('owner',a.ref,a.blob)).text(),await blob.text());
 await assert.rejects(()=>decryptAttachment('other',a.ref,a.blob));
 await assert.rejects(()=>decryptAttachment('owner',a.ref,b.blob));
 const state={format:'quadra-family-v1',version:5,...Object.fromEntries(SECTIONS.map(k=>[k,k==='transactions'?[{id:'tx',attachments:[a.ref]}]:[]]))};
 const split=splitCloud(state);assert.deepEqual(joinCloud(split.meta,[...split.rows.values()]).transactions[0].attachments[0],a.ref);
 assert.equal(portableState(state).transactions[0].attachments[0].file_key,undefined);
 assert.throws(()=>attachmentRef({...a.ref,file_key:'bad'}));assert.throws(()=>splitCloud(state,{file:blob}));
});
