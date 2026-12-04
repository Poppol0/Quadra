import {isId,isHash} from './model.mjs';
import {familyId} from './family-access-model.mjs';
export const ATTACHMENT_STORAGE='drive-encrypted-v1';
export const MAX_ATTACHMENT_BYTES=12*1024*1024;
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const fromHex=s=>Uint8Array.from(s.match(/../g)||[],v=>parseInt(v,16));
const sha=async b=>hex(await crypto.subtle.digest('SHA-256',b));
const idOK=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
const mimes=new Set(['image/jpeg','image/png','image/webp','application/pdf']);
export function attachmentRef(m){
  if(!m||m.storage!==ATTACHMENT_STORAGE||!idOK(m.id)||!isId(m.drive_file_id)||!isId(m.drive_folder_id)||!mimes.has(m.mime_type)||!Number.isSafeInteger(m.size)||m.size<1||m.size>MAX_ATTACHMENT_BYTES||!isHash(m.sha256)||!isHash(m.cipher_sha256)||!isHash(m.file_key)||typeof m.iv!=='string'||!/^[a-f0-9]{24}$/.test(m.iv)||typeof m.name!=='string'||!m.name||m.name.length>255)throw Error('Riferimento allegato cloud non valido.');
  return m;
}
export function attachmentSettings(raw){
  if(!raw||!isId(raw.folderId)||!isId(raw.account)||typeof raw.folderName!=='string'||!raw.folderName||raw.folderName.length>200)throw Error('Configurazione cartella allegati non valida.');
  return {folderId:raw.folderId,folderName:raw.folderName,account:raw.account};
}
const aad=(space,m)=>new TextEncoder().encode(JSON.stringify([familyId(space),m.id,m.drive_folder_id,m.drive_file_id,m.mime_type,m.size]));
export async function encryptAttachment(space,folderId,fileId,meta,blob){
  if(!idOK(meta?.id)||!isId(folderId)||!isId(fileId)||!mimes.has(meta.mime_type)||meta.size!==blob.size||blob.size<1||blob.size>MAX_ATTACHMENT_BYTES)throw Error('Documento non valido.');
  const raw=crypto.getRandomValues(new Uint8Array(32)),iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt']);
  const plain=await blob.arrayBuffer();
  const ref={...meta,storage:ATTACHMENT_STORAGE,drive_file_id:fileId,drive_folder_id:folderId,file_key:hex(raw),iv:hex(iv),sha256:await sha(plain)};
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(space,ref)},key,plain);
  ref.cipher_sha256=await sha(cipher);attachmentRef(ref);
  return {ref,blob:new Blob([cipher],{type:'application/octet-stream'})};
}
export async function decryptAttachment(space,ref,blob){
  attachmentRef(ref);
  if(blob.size!==ref.size+16)throw Error('Dimensione allegato cifrato non valida.');
  const bytes=await blob.arrayBuffer();
  if(await sha(bytes)!==ref.cipher_sha256)throw Error('Allegato Drive modificato o danneggiato.');
  const key=await crypto.subtle.importKey('raw',fromHex(ref.file_key),'AES-GCM',false,['decrypt']);
  let plain;try{plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:fromHex(ref.iv),additionalData:aad(space,ref)},key,bytes);}catch(_){throw Error('Allegato non decifrabile per questa famiglia.');}
  if(plain.byteLength!==ref.size||await sha(plain)!==ref.sha256)throw Error('Checksum documento non valido.');
  return new Blob([plain],{type:ref.mime_type});
}
export function cloudDocuments(state){
  return [...state.transactions.flatMap(t=>t.attachments||[]),...state.statements.flatMap(s=>s.document?[s.document]:[])];
}
export function portableMeta(meta){
  const {storage,drive_file_id,drive_folder_id,file_key,iv,sha256,cipher_sha256,...plain}=meta;return plain;
}
export function portableState(state){
  const copy=structuredClone(state);
  for(const t of copy.transactions)if(t.attachments)t.attachments=t.attachments.map(portableMeta);
  for(const s of copy.statements)if(s.document)s.document=portableMeta(s.document);
  return copy;
}
