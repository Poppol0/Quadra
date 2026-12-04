import {isId,isHash} from './model.mjs';
import {splitCloud} from './cloud-model.mjs';

export const MAX_BACKUP_BYTES=200*1024*1024;
export const BACKUP_ZONE='Europe/Rome';
export function backupDay(date=new Date()){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:BACKUP_ZONE,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
  const get=k=>parts.find(p=>p.type===k).value;
  return get('year')+'-'+get('month')+'-'+get('day');
}
export function validDay(day){
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;
  const date=new Date(day+'T00:00:00Z');
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===day;
}
export function backupSettings(raw){
  if(!raw||!isId(raw.account)||!isId(raw.folderId)||typeof raw.folderName!=='string'||!raw.folderName.trim()||raw.folderName.length>200)throw Error('Configurazione backup cloud non valida.');
  return {account:raw.account,folderId:raw.folderId,folderName:raw.folderName};
}
export function dailyReservation(raw,config){
  if(!raw||!isId(raw.fileId)||raw.folderId!==config.folderId)throw Error('Prenotazione backup non valida.');
  return {fileId:raw.fileId,folderId:raw.folderId};
}
export const sha256=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
export async function makeCloudBackup(snapshot,validate=()=>{}){
  if(!snapshot||!Number.isSafeInteger(snapshot.revision)||snapshot.revision<1)throw Error('Revisione cloud non disponibile.');
  validate(snapshot.state);splitCloud(snapshot.state);
  const blob=new Blob([JSON.stringify(snapshot.state)],{type:'application/json'});
  if(!blob.size||blob.size>MAX_BACKUP_BYTES)throw Error('Backup JSON oltre il limite di 200 MB.');
  return {blob,sha:await sha256(await blob.arrayBuffer()),revision:snapshot.revision};
}
export function backupName(day,kind,id){
  if(!validDay(day)||!['auto','manual'].includes(kind)||!isId(id))throw Error('Nome backup non valido.');
  return 'Quadra-cloud-'+day+(kind==='manual'?'-manuale-'+id:'')+'.json';
}
export function validBackupFile(file,{folderId,familyKey}){
  const p=file?.appProperties||{};
  return !!(file&&isId(file.id)&&file.ownedByMe===true&&!file.trashed&&file.parents?.includes(folderId)&&file.mimeType==='application/json'&&p.quadraCloudBackup==='v1'&&p.quadraFamily===familyKey&&validDay(p.quadraDay)&&['auto','manual'].includes(p.quadraKind)&&isHash(p.quadraSha)&&/^[1-9]\d{0,15}$/.test(p.quadraRevision)&&Number.isSafeInteger(Number(p.quadraRevision))&&file.name===backupName(p.quadraDay,p.quadraKind,file.id)&&Number.isSafeInteger(Number(file.size))&&Number(file.size)>0&&Number(file.size)<=MAX_BACKUP_BYTES);
}
// Keep the seven most recent successful automatic daily copies, plus
// one (the latest) for each of the current/previous eleven calendar months.
// Never include manual copies, unknown files, or unverified server checksums.
export function retentionPlan(files,config,today){
  if(!validDay(today))throw Error('Data backup non valida.');
  const automatic=files.filter(f=>validBackupFile(f,config)&&f.appProperties.quadraKind==='auto'&&f.sha256Checksum?.toLowerCase()===f.appProperties.quadraSha&&f.appProperties.quadraDay<=today);
  automatic.sort((a,b)=>b.appProperties.quadraDay.localeCompare(a.appProperties.quadraDay)||a.id.localeCompare(b.id));
  const keep=new Set(automatic.slice(0,7).map(f=>f.id));
  const months=new Set();const date=new Date(today.slice(0,7)+'-01T00:00:00Z');
  for(let i=0;i<12;i++){months.add(date.toISOString().slice(0,7));date.setUTCMonth(date.getUTCMonth()-1);}
  for(const file of automatic){const month=file.appProperties.quadraDay.slice(0,7);if(months.delete(month))keep.add(file.id);}
  return automatic.filter(f=>!keep.has(f.id));
}
export function quotaInfo(quota){
  const usage=Number(quota?.usage),limit=Number(quota?.limit);
  if(!Number.isFinite(usage)||usage<0||!Number.isFinite(limit)||limit<=0)return null;
  const percent=100*usage/limit;
  return {usage,limit,percent,level:percent>=95?'critical':percent>=80?'warning':'normal'};
}
