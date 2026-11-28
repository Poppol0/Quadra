// One Firestore document per accounting record, not one giant JSON or ZIP.
export const COLLECTIONS=['transactions','recurring','payment_plans','budgets','goals','categories','accounts','statements','import_rules','members'];
const allowed=new Set(COLLECTIONS);
const idOK=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(id);
export const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x));
export function splitState(state){
  if(!state||typeof state!=='object'||state.format!=='quadra-family-v1')throw new Error('Archivio Quadra non valido');
  const records=new Map(),meta={};
  for(const [key,value] of Object.entries(state))if(!allowed.has(key))meta[key]=value;
  for(const collection of COLLECTIONS){
    if(!Array.isArray(state[collection]))throw new Error('Sezione mancante: '+collection);
    state[collection].forEach((row,position)=>{
      if(!idOK(row?.id))throw new Error('ID non valido');
      if(row.attachments?.length||row.document)throw new Error('Gli allegati non sono sincronizzabili nel piano Spark');
      const key=collection+'~'+row.id;
      if(records.has(key))throw new Error('ID duplicato');
      const body=json(row);
      if(new TextEncoder().encode(body).length>180000)throw new Error('Registrazione oltre il limite della beta');
      records.set(key,{collection,id:row.id,position,json:body});
    });
  }
  if(new TextEncoder().encode(json(meta)).length>100000)throw new Error('Metadati troppo grandi');
  return {meta:json(meta),records};
}
export function joinState(meta,rows){
  const state=JSON.parse(meta),positions=new Map(),keys=new Set();
  if(!state||typeof state!=='object'||Array.isArray(state))throw new Error('Metadati cloud non validi');
  for(const k of COLLECTIONS){state[k]=[];positions.set(k,new Set());}
  for(const row of rows){
    if(!allowed.has(row.collection)||!idOK(row.id)||!Number.isSafeInteger(row.position)||row.position<0)throw new Error('Record remoto non valido');
    const key=row.collection+'~'+row.id,pos=positions.get(row.collection),value=JSON.parse(row.json);
    if(keys.has(key)||pos.has(row.position)||value?.id!==row.id)throw new Error('Record remoto duplicato o incoerente');
    keys.add(key);pos.add(row.position);state[row.collection].push({position:row.position,value});
  }
  for(const k of COLLECTIONS){
    state[k].sort((a,b)=>a.position-b.position);
    if(state[k].some((r,i)=>r.position!==i))throw new Error('Archivio remoto incompleto');
    state[k]=state[k].map(r=>r.value);
  }
  splitState(state);return state;
}
export function diffStates(previous,next){
  const before=previous?splitState(previous):{records:new Map(),meta:null},after=splitState(next);
  const put=[],remove=[];
  for(const [key,row] of after.records)if(json(before.records.get(key))!==json(row))put.push({key,row});
  for(const key of before.records.keys())if(!after.records.has(key))remove.push(key);
  return {meta:after.meta,metaChanged:before.meta!==after.meta,put,remove};
}
export function chooseSync({base,localHash,localRevision,remote,remoteHash,mode='manual'}){
  if(!remote)return base?'conflict':'push';
  if(localHash===remoteHash)return 'equal';
  if(!base)return localRevision===0&&mode!=='save'?'pull':'conflict';
  const localChanged=localHash!==base.hash,remoteChanged=remote.revision!==base.revision||remoteHash!==base.hash;
  if(localChanged&&remoteChanged)return 'conflict';
  if(remoteChanged)return mode==='save'?'conflict':'pull';
  return localChanged?'push':'equal';
}
