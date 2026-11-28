import {isId,assertFolders} from './model.mjs';
const textId=v=>typeof v==='string'&&v.length>0&&v.length<=200;
export function validSettings(value){
  if(!value||typeof value!=='object')throw new Error('Configurazione archivio non valida');
  if(value.mode==='local')return {mode:'local'};
  if(value.mode!=='drive'||!isId(value.account))throw new Error('Configurazione Drive non valida');
  assertFolders(value.data,value.backup);
  const folder=f=>{if(typeof f.name!=='string'||!f.name.length||f.name.length>1024)throw new Error('Nome cartella non valido');return {id:f.id,name:f.name};};
  return {mode:'drive',account:value.account,data:folder(value.data),backup:folder(value.backup),auto:value.auto!==false};
}
export function preferenceKey(project,uid){
  if(!textId(project)||!textId(uid))throw new Error('Identità Quadra non valida');
  return 'quadra-account-v1:'+encodeURIComponent(JSON.stringify([project,uid]));
}
export function archiveNamespace(project,uid,settings){
  const s=validSettings(settings);preferenceKey(project,uid);
  return encodeURIComponent(JSON.stringify([project,uid,s.mode,...(s.mode==='drive'?[s.account,s.data.id]:[])]));
}
export function readPreference(storage,project,uid){
  const raw=storage.getItem(preferenceKey(project,uid));
  return raw===null?null:validSettings(JSON.parse(raw));
}
export function savePreference(storage,project,uid,value){
  const normalized=validSettings(value);
  storage.setItem(preferenceKey(project,uid),JSON.stringify(normalized));
  return normalized;
}
