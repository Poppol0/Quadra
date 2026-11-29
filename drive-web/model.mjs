// Immutable Drive revisions. Never overwrite or delete user files.
export const PROTOCOL='quadra-drive-v3';
export const ROLLING_PROTOCOL='quadra-drive-rolling-v1';
export const ROLLING_NAME='Quadra-Archivio.zip';
export const isId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(id);
export const isHash=hash=>typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash);
export function parseGraph(files,folderId){
  if(!isId(folderId)||!Array.isArray(files))throw new Error('Cartella Drive non valida');
  const rolling=files.filter(f=>f.appProperties?.quadraProtocol===ROLLING_PROTOCOL);
  if(rolling.length){
    if(rolling.length!==1)throw Error('Più archivi correnti: verifica le copie prima di sincronizzare.');
    const f=rolling[0],p=f.appProperties;
    if(f.name!==ROLLING_NAME||!isId(f.id)||!f.parents?.includes(folderId)||f.trashed||!f.version||!isHash(p.quadraHash)||!isId(p.quadraLock)||p.quadraLock===f.id||typeof p.quadraOrigin!=='string'||(p.quadraOrigin!==''&&!isId(p.quadraOrigin))||!/^\d+$/.test(p.quadraOriginVersion||''))throw Error('Metadati archivio corrente non validi');
    const history=parseGraph(files.filter(x=>x!==f),folderId);
    if(history.heads.length&&(history.heads.length!==1||history.heads[0].id!==p.quadraOrigin||String(history.heads[0].version)!==p.quadraOriginVersion))throw Error('Sono comparse revisioni del vecchio formato: chiudi le versioni precedenti e verifica i dati. Nessuna sovrascrittura.');
    const current={...f,hash:p.quadraHash,rolling:true,lockId:p.quadraLock,origin:p.quadraOrigin,originVersion:p.quadraOriginVersion};
    history.byId.set(f.id,current);
    return {byId:history.byId,heads:[current],rolling:true};
  }
  const byId=new Map(),parents=new Set();
  for(const f of files){
    const p=f.appProperties||{};
    const marked=p.quadraProtocol===PROTOCOL;
    const named=/^Quadra(?:[-_. ].*)?\.zip$/i.test(f.name||'');
    if(!marked&&!named)continue;
    if(!isId(f.id)||!f.parents?.includes(folderId)||f.trashed||byId.has(f.id)||!f.version)throw new Error('Metadati archivio Drive non validi');
    if(marked){
      if(!/^Quadra-revisione-[A-Za-z0-9_-]+\.zip$/.test(f.name)||!isHash(p.quadraHash)||typeof p.quadraParent!=='string'||(p.quadraParent!==''&&!isId(p.quadraParent))||p.quadraParent===f.id)throw new Error('Revisione Drive non valida');
      if(p.quadraParent && !/^\d+$/.test(p.quadraParentVersion||''))throw new Error('Versione del predecessore mancante');
      const extra=p.quadraMergeParent,extraVersion=p.quadraMergeVersion;
      if((extra!==undefined||extraVersion!==undefined)&&(!p.quadraParent||!isId(extra)||extra===p.quadraParent||extra===f.id||typeof extraVersion!=='string'||!/^\d+$/.test(extraVersion)))throw Error('Secondo predecessore non valido');
      const revisionParents=p.quadraParent?[{id:p.quadraParent,version:p.quadraParentVersion}]:[];
      if(extra)revisionParents.push({id:extra,version:extraVersion});
      byId.set(f.id,{...f,hash:p.quadraHash,parent:p.quadraParent||null,parentVersion:p.quadraParentVersion||'0',revisionParents,legacy:false});
    }else{
      // A single old archive can be read explicitly; it is never modified.
      if(f.name!=='Quadra.zip')throw new Error('Archivio Quadra non riconosciuto: sposta manualmente le copie storiche in Backup o scegli una cartella dedicata.');
      byId.set(f.id,{...f,parent:null,revisionParents:[],legacy:true});
    }
  }
  const pending=new Map(),children=new Map();
  for(const node of byId.values()){
    pending.set(node.id,node.revisionParents.length);
    for(const p of node.revisionParents){
      if(!byId.has(p.id))throw new Error('Cronologia incompleta: una revisione precedente non è visibile. Nessuna scrittura.');
      if(String(byId.get(p.id).version)!==p.version)throw new Error('Revisione precedente modificata: cronologia non affidabile');
      parents.add(p.id);const list=children.get(p.id)||[];list.push(node.id);children.set(p.id,list);
    }
  }
  const ready=[...pending].filter(([,n])=>n===0).map(([id])=>id);let visited=0;
  for(let i=0;i<ready.length;i++){
    visited++;for(const id of children.get(ready[i])||[]){const n=pending.get(id)-1;pending.set(id,n);if(!n)ready.push(id);}
  }
  if(visited!==byId.size)throw Error('Cronologia Drive circolare');
  const heads=[...byId.values()].filter(f=>!parents.has(f.id));
  if(byId.size&&!heads.length)throw new Error('Cronologia Drive senza revisione corrente');
  return {byId,heads};
}
export function chooseAction({graph,base,localHash,remoteHash,mode}){
  if(graph.heads.length>1)return 'multiple';
  if(base){
    const original=graph.byId.get(base.id);
    if(!original||String(original.version)!==String(base.version)||(original.hash&&original.hash!==base.hash))return 'missing';
  }
  const remote=graph.heads[0];
  if(!remote)return base?'missing':mode==='initialize'?'push':'new';
  // A changed legacy source invalidates its descendants: do not infer compatibility.
  if(base&&base.id===remote.id&&String(base.version)!==String(remote.version))return 'missing';
  if(localHash===remoteHash)return 'equal';
  if(!base)return 'choice';
  if(localHash===base.hash&&remote.id!==base.id)return 'pull';
  if(remote.id===base.id&&remoteHash===base.hash)return 'push';
  return 'choice';
}
export function assertFolders(data,backup){
  if(!isId(data?.id)||!isId(backup?.id)||data.id===backup.id)throw new Error('Scegli due cartelle Drive distinte.');
}
