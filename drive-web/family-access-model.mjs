const uidPattern=/^[A-Za-z0-9_-]{1,128}$/;
const driveId=/^[A-Za-z0-9_-]{1,200}$/;
export function familyId(value){if(typeof value!=='string'||!uidPattern.test(value))throw Error('Identità famiglia non valida.');return value;}
export function normalizeInviteEmail(value){
  const email=String(value??'').trim().toLowerCase();
  if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Inserisci un indirizzo email valido.');
  return email;
}
export function inviteCode(family,token){
  familyId(family);
  if(typeof token!=='string'||!/^[a-f0-9]{32}$/.test(token))throw Error('Codice invito non valido.');
  return family+'.'+token;
}
export function parseInviteCode(value){
  const parts=String(value??'').trim().split('.');
  if(parts.length!==2)throw Error('Codice invito non valido.');
  inviteCode(parts[0],parts[1]);return {family:parts[0],token:parts[1]};
}
export function newInviteToken(cryptoApi=globalThis.crypto){
  const bytes=new Uint8Array(16);cryptoApi.getRandomValues(bytes);
  return [...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
}
export function familyDirectory(uid,label,settings){
  familyId(uid);const name=String(label??'').trim();
  if(name.length<1||name.length>80)throw Error('Il nome della famiglia deve contenere da 1 a 80 caratteri.');
  if(settings?.mode!=='drive'||!driveId.test(settings.data?.id??'')||!driveId.test(settings.backup?.id??'')||settings.data.id===settings.backup.id)throw Error('Collega due cartelle Drive distinte prima di creare lo spazio famiglia.');
  return {ownerUid:uid,label:name,dataFolderId:settings.data.id,backupFolderId:settings.backup.id,mode:'directory-beta'};
}
