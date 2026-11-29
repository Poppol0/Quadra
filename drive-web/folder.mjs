// Browser directory export. Each snapshot is immutable. This is not a cloud sync protocol.
export const supportsFolders=()=>typeof window.showDirectoryPicker==='function';
export async function checkHandles(pair){
  if(pair?.data?.kind!=='directory'||pair?.backup?.kind!=='directory')throw Error('Seleziona due cartelle valide.');
  if(await pair.data.isSameEntry(pair.backup))throw Error('Scegli due cartelle diverse per dati e backup.');
}
export async function archivesIn(handle){
  const result=[];
  for await(const entry of handle.values()){
    if(entry.kind==='file'&&/^Quadra(?:[-_. ].*)?\.zip$/i.test(entry.name))result.push(entry);
    if(result.length>300)throw Error('Troppe copie nella cartella: seleziona una cartella nuova e ripristina uno ZIP dalle Impostazioni.');
  }
  return result.sort((a,b)=>b.name.localeCompare(a.name));
}
export class FolderArchive {
  constructor({pair,store,codec,guard,uuid=()=>crypto.randomUUID(),now=()=>new Date()}){
    Object.assign(this,{pair,store,codec,guard,uuid,now});
  }
  check(){if(!this.guard())throw Error('Sessione terminata');}
  async permission(kind){
    this.check();
    return this.pair[kind].queryPermission({mode:'readwrite'});
  }
  async snapshot(kind,{automatic=false}={}){
    this.check();
    if(!['data','backup'].includes(kind))throw Error('Cartella non valida');
    if(await this.permission(kind)!=='granted')throw Error('Autorizza nuovamente la cartella '+(kind==='data'?'dati':'backup')+'.');
    const record=await this.store.current();
    const hash=await this.codec.fingerprint(record),key='folder-last-'+kind;
    const prev=await this.store.read(key),date=this.now().toISOString(),day=date.slice(0,10);
    if(automatic&&(kind==='data'?prev?.hash===hash:prev?.day===day))return null;
    const blob=await this.codec.backup(record);
    if(await this.codec.fingerprint(await this.codec.restore(blob,'Quadra.zip'))!==hash)throw Error('ZIP locale non verificabile');
    this.check();
    const name='Quadra-'+(kind==='data'?'dati':'backup')+'-'+date.replace(/[:.]/g,'-')+'-'+this.uuid()+'.zip';
    const handle=this.pair[kind];
    try{await handle.getFileHandle(name);throw Error('Nome archivio già esistente. Nessuna sovrascrittura.');}catch(e){if(e.name!=='NotFoundError')throw e;}
    this.check();
    const file=await handle.getFileHandle(name,{create:true});
    const stream=await file.createWritable();
    try{await stream.write(blob);this.check();await stream.close();}catch(e){await stream.abort().catch(()=>{});throw e;}
    if(await this.codec.fingerprint(await this.codec.restore(await file.getFile(),'Quadra.zip'))!==hash)throw Error('Copia nella cartella non verificabile');
    this.check();await this.store.write(key,{day,hash,name});return name;
  }
}
