import {isId} from './model.mjs';
import {preferenceKey} from './settings.mjs';
// Device preferences are not authorization and contain no OAuth tokens.
export function setupKeyFor(project,uid){return preferenceKey(project,uid)+':setup-v2';}
export function normalizeDraft(value){
  if(!value||!['drive','local','cloud'].includes(value.mode))return null;
  const folder=f=>isId(f?.id)&&typeof f.name==='string'&&f.name.length<=1024&&f.name.length?{id:f.id,name:f.name}:null;
  return {mode:value.mode,step:value.step===3?3:2,...(value.mode==='drive'&&isId(value.account)?{account:value.account,data:folder(value.data),backup:folder(value.backup)}:{})};
}
export function readDraft(storage,project,uid){
  try{return normalizeDraft(JSON.parse(storage.getItem(setupKeyFor(project,uid))||'null'));}catch(_){return null;}
}
export function writeDraft(storage,project,uid,value){
  const key=setupKeyFor(project,uid),draft=normalizeDraft(value);
  if(draft)storage.setItem(key,JSON.stringify(draft));else storage.removeItem(key);
  return draft;
}
export function driveArchiveAction({authorized,pair,graph,checked=false}={}){
  if(!authorized||!isId(pair?.data?.id)||!isId(pair?.backup?.id)||pair.data.id===pair.backup.id||!checked||!Array.isArray(graph?.heads))return 'blocked';
  if(graph.heads.length===0)return 'initialize';
  if(graph.heads.length===1)return 'recover';
  return 'conflict';
}
export function localArchiveAction({cached=false,archive=false,ready=true,existing=false}={}){
  if(!ready||(existing&&!archive&&!cached))return 'blocked';
  return archive?'recover':cached?'open':'initialize';
}
export function activeMembers(state){return Array.isArray(state?.members)?state.members.filter(m=>m&&m.active!==false&&typeof m.id==='string'&&m.id&&typeof m.name==='string'&&m.name):[];}
export function rememberedMember(state,id){return activeMembers(state).find(m=>m.id===id)||null;}
export function profileKey(namespace){return 'quadra-profile-v1:'+namespace;}
export function stepProgress(step){
  const m=/^PASSAGGIO ([1-4]) DI 4$/.exec(step);
  return m?Number(m[1]):0;
}
