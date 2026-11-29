// Discover only Drive files visible under drive.file; no full-Drive permission.
export const NAMES={data:'Quadra - Dati',backup:'Quadra - Backup'};
export async function automaticFolders(drive,old,recover,guard=()=>true){
  const check=()=>{if(!guard())throw Error('Sessione terminata');};
  check();
  if(old?.mode==='drive'&&old.account===drive.identity?.permissionId){
    if(!recover)throw Error('Esiste già un archivio associato. Scegli Recupera dati oppure Configurazione avanzata.');
    const [data,backup]=await Promise.all([drive.folder(old.data.id),drive.folder(old.backup.id)]);
    check();return {data,backup};
  }
  const [data,backup]=await Promise.all([drive.findFolders(NAMES.data),drive.findFolders(NAMES.backup)]);
  check();
  if(recover){
    if(data.length!==1||backup.length!==1||data[0].id===backup[0].id)throw Error('Non è possibile identificare con certezza entrambe le cartelle. Usa la configurazione avanzata per autorizzare quelle esistenti.');
    return {data:await drive.folder(data[0].id),backup:await drive.folder(backup[0].id)};
  }
  if(data.length||backup.length)throw Error('Sono presenti cartelle Quadra. Scegli Recupera dati oppure Configurazione avanzata per evitare duplicati.');
  // Create only after an explicit "new archive" choice and an empty visible search.
  const first=await drive.createFolder(NAMES.data);check();
  const second=await drive.createFolder(NAMES.backup);check();
  if(first.id===second.id)throw Error('Cartelle non distinte');
  return {data:first,backup:second};
}
