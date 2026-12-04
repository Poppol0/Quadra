// Cloud: one record per accounting entity; only encrypted Drive references, never binaries.
import {attachmentRef} from './cloud-attachment-model.mjs';
// Stable record IDs avoid rewriting a whole collection after a deletion.
export const SECTIONS=['transactions','recurring','payment_plans','budgets','goals','categories','accounts','statements','import_rules','members'];
export const MAX_WRITES=350;
const names=new Set(SECTIONS),idOK=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(id);
const bytes=s=>new TextEncoder().encode(s).length;
export function canonical(value){
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
  return value;
}
const encode=v=>JSON.stringify(canonical(v));
function fail(s){throw Error(s);}
function cleanMeta(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||value.format!=='quadra-family-v1')fail('Archivio Quadra non valido.');
  const result={};for(const [k,v] of Object.entries(value)){
    if(names.has(k))continue;
    if(!['format','version','created_at','source','accounts_initialized','exported_at'].includes(k))fail('Metadato cloud non supportato: '+k);
    result[k]=v;
  }
  if(bytes(encode(result))>30000)fail('Metadati troppo grandi.');
  return result;
}
function record(section,row){
  if(!names.has(section)||!row||!idOK(row.id))fail('Registrazione non valida.');
  if(row.attachments!=null){if(section!=='transactions'||!Array.isArray(row.attachments)||row.attachments.length>20)fail('Allegati cloud non validi.');for(const a of row.attachments)attachmentRef(a);}
  if(row.document!=null){if(section!=='statements'||row.document.mime_type!=='application/pdf')fail('Documento cloud non valido.');attachmentRef(row.document);}
  const json=encode(row);
  if(bytes(json)>30000)fail('Registrazione troppo grande.');
  return {collection:section,id:row.id,json};
}
export function splitCloud(state,documents={}){
  if(Object.keys(documents||{}).length)fail('Gli allegati non vengono trasferiti al database cloud.');
  const meta=encode(cleanMeta(state)),rows=new Map();
  for(const section of SECTIONS){
    if(!Array.isArray(state[section]))fail('Sezione mancante: '+section);
    for(const item of state[section]){
      const row=record(section,item),key=section+'~'+row.id;
      if(rows.has(key))fail('ID duplicato: '+key);rows.set(key,row);
    }
  }
  return {meta,rows};
}
export function joinCloud(meta,rows){
  const state=cleanMeta(JSON.parse(meta)),seen=new Set();
  for(const section of SECTIONS)state[section]=[];
  for(const raw of rows){
    if(!names.has(raw.collection)||!idOK(raw.id))fail('Record remoto non valido.');
    const item=JSON.parse(raw.json),row=record(raw.collection,item),key=raw.collection+'~'+raw.id;
    if(row.id!==raw.id||seen.has(key))fail('Record remoto incoerente.');
    seen.add(key);state[raw.collection].push(item);
  }
  for(const section of SECTIONS)state[section].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  splitCloud(state);return state;
}
export function diffCloud(before,after){
  const previous=before?splitCloud(before):{meta:null,rows:new Map()},next=splitCloud(after);
  const puts=[],removes=[];
  for(const [key,row] of next.rows)if(previous.rows.get(key)?.json!==row.json)puts.push({key,row});
  for(const key of previous.rows.keys())if(!next.rows.has(key))removes.push(key);
  if(puts.length+removes.length>MAX_WRITES)fail('Oltre 350 modifiche in una sola operazione: nessun dato è stato pubblicato. Conserva la copia locale.');
  return {meta:next.meta,metaChanged:previous.meta!==next.meta,puts,removes};
}
export function equivalentCloud(a,b){
  if(!a||!b)return a===b;
  const x=splitCloud(a),y=splitCloud(b);
  return x.meta===y.meta&&x.rows.size===y.rows.size&&[...x.rows].every(([k,r])=>y.rows.get(k)?.json===r.json);
}
export function mergeCloud(base,local,remote){
  const b=splitCloud(base),l=splitCloud(local),r=splitCloud(remote),rows=[];
  const conflicts=[];
  const select=(x,y,z,key)=>{if(y===z)return y;if(y===x)return z;if(z===x)return y;conflicts.push(key);return undefined;};
  const meta={};
  const bm=JSON.parse(b.meta),lm=JSON.parse(l.meta),rm=JSON.parse(r.meta);
  for(const k of new Set([...Object.keys(bm),...Object.keys(lm),...Object.keys(rm)])){
    const value=select(encode(bm[k]),encode(lm[k]),encode(rm[k]),'meta:'+k);if(value!==undefined)meta[k]=JSON.parse(value);
  }
  for(const key of new Set([...b.rows.keys(),...l.rows.keys(),...r.rows.keys()])){
    const value=select(b.rows.get(key)?.json,l.rows.get(key)?.json,r.rows.get(key)?.json,key);
    if(value!==undefined){const ref=l.rows.get(key)||r.rows.get(key)||b.rows.get(key);rows.push({...ref,json:value});}
  }
  return conflicts.length?{conflicts,state:null}:{conflicts:[],state:joinCloud(encode(meta),rows)};
}
