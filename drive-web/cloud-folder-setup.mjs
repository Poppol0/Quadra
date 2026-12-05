import {sha256} from './cloud-backup-model.mjs';
import {CloudBackupDrive} from './cloud-backup-drive.mjs';
// New destinations must be dedicated private folders owned by this account.
// Tag them to prevent accidental re-use across archive or backup/attachment roles.
// The drive.file scope may not reveal all children: never claim it scans all Drive.
export async function verifyCloudFolder(drive,{folderId,space,kind,current=null,guard=()=>true}){
  if(!['backup','attachment'].includes(kind))throw Error('Tipo cartella non valido.');
  const check=()=>{if(!guard()||!drive.valid())throw Error('Sessione Drive terminata.');};
  check();
  const file=await drive.json('files/'+encodeURIComponent(folderId)+'?fields=id,name,mimeType,ownedByMe,trashed,appProperties,capabilities(canAddChildren)');
  check();
  if(file.trashed)throw Error('La cartella è nel cestino di Google Drive. Ripristinala o scegline una nuova.');
  if(file.ownedByMe!==true||file.mimeType!=='application/vnd.google-apps.folder'||file.capabilities?.canAddChildren!==true)throw Error('Scegli una cartella Drive di tua proprietà, accessibile in scrittura.');
  const hash=await sha256(new TextEncoder().encode(space)),p=file.appProperties||{};
  if((p.quadraFolderSpace&&p.quadraFolderSpace!==hash)||(p.quadraFolderKind&&p.quadraFolderKind!==kind))throw Error('Questa cartella è già destinata a un altro archivio o utilizzo Quadra.');
  const same=current?.folderId===folderId;
  if(kind==='backup'||!same)await new CloudBackupDrive(drive,guard).privateFolder(folderId);
  if(!same&&!p.quadraFolderSpace){
    const q=new URLSearchParams({q:"'"+folderId+"' in parents and trashed = false",fields:'nextPageToken,incompleteSearch,files(id)',pageSize:'1'});
    const children=await drive.json('files?'+q);
    if(children.incompleteSearch||children.nextPageToken||!Array.isArray(children.files)||children.files.length)throw Error('Scegli una nuova cartella dedicata e vuota. Non verranno modificati i file esistenti.');
  }
  check();
  if(p.quadraFolderSpace!==hash||p.quadraFolderKind!==kind){
    await drive.json('files/'+encodeURIComponent(folderId)+'?fields=id,appProperties',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({appProperties:{...p,quadraFolderSpace:hash,quadraFolderKind:kind}})});
  }
  check();
  return {id:file.id,name:file.name};
}
