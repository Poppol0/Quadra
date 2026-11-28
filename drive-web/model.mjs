// Immutable Drive revisions. Never overwrite or delete user files.
export const PROTOCOL='quadra-drive-v3';
export const isId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(id);
export const isHash=hash=>typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash);
export function parseGraph(files,folderId){
  if(!isId(folderId)||!Array.isArray(files))throw new Error('Cartella Drive non valida');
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
      byId.set(f.id,{...f,hash:p.quadraHash,parent:p.quadraParent||null,parentVersion:p.quadraParentVersion||'0',legacy:false});
    }else{
      // A single old archive can be read explicitly; it is never modified.
      if(f.name!=='Quadra.zip')throw new Error('Archivio Quadra non riconosciuto: sposta manualmente le copie storiche in Backup o scegli una cartella dedicata.');
      byId.set(f.id,{...f,parent:null,legacy:true});
    }
  }
  for(const node of byId.values()){
    if(node.parent){
      if(!byId.has(node.parent))throw new Error('Cronologia incompleta: una revisione precedente non è visibile. Nessuna scrittura.');
      if(String(byId.get(node.parent).version)!==node.parentVersion)throw new Error('Revisione precedente modificata: cronologia non affidabile');
      parents.add(node.parent);
    }
  }
  for(const node of byId.values()){
    const seen=new Set();let n=node;
    while(n){if(seen.has(n.id))throw new Error('Cronologia Drive circolare');seen.add(n.id);n=n.parent?byId.get(n.parent):null;}
  }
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
  if(localHash===base.hash&&remote.id!==base.id)return mode==='auto'?'remote-pending':'pull';
  if(remote.id===base.id&&remoteHash===base.hash)return 'push';
  return 'choice';
}
export function assertFolders(data,backup){
  if(!isId(data?.id)||!isId(backup?.id)||data.id===backup.id)throw new Error('Scegli due cartelle Drive distinte.');
}
