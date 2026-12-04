import {isId} from './model.mjs';
import {MAX_BACKUP_BYTES,validBackupFile,quotaInfo,sha256} from './cloud-backup-model.mjs';
const fields='id,name,mimeType,parents,ownedByMe,trashed,size,sha256Checksum,appProperties,capabilities(canAddChildren,canDownload,canTrash)';
const folderMime='application/vnd.google-apps.folder';
export class CloudBackupDrive{
  constructor(drive,guard=()=>true){this.drive=drive;this.guard=guard;}
  check(){if(!this.guard()||!this.drive.valid())throw Error('Collega il Drive privato del proprietario.');}
  async get(id){
    this.check();if(!isId(id))throw Error('ID Drive non valido.');
    try{return await this.drive.json('files/'+encodeURIComponent(id)+'?fields='+encodeURIComponent(fields));}
    catch(e){if(e.status===404)return null;throw e;}
  }
  async privateItem(id){
    const f=await this.get(id);
    if(!f||f.trashed||f.ownedByMe!==true)throw Error('Scegli una cartella o un file di cui sei proprietario.');
    this.check();
    const p=await this.drive.json('files/'+encodeURIComponent(id)+'/permissions?'+new URLSearchParams({fields:'nextPageToken,permissions(id,type,role,deleted)',pageSize:'100'}));
    if(p.nextPageToken||!Array.isArray(p.permissions)||p.permissions.length!==1||p.permissions[0].role!=='owner'||p.permissions[0].type!=='user'||p.permissions[0].deleted||p.permissions[0].id!==this.drive.identity?.permissionId)throw Error('La cartella backup deve essere privata e non condivisa.');
    return f;
  }
  async privateFolder(id){
    const f=await this.privateItem(id);
    if(f.mimeType!==folderMime||f.capabilities?.canAddChildren!==true)throw Error('Cartella privata non scrivibile.');
    return {id:f.id,name:f.name};
  }
  async upload(id,folder,name,blob,appProperties){
    this.check();
    if(!isId(id)||!isId(folder)||blob.type!=='application/json'||!blob.size||blob.size>MAX_BACKUP_BYTES)throw Error('Backup JSON non valido.');
    await this.privateFolder(folder);this.check();
    const metadata={id,name,mimeType:'application/json',parents:[folder],appProperties};
    const r=await this.drive.request('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields='+encodeURIComponent(fields),{method:'POST',headers:{'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':'application/json','X-Upload-Content-Length':String(blob.size)},body:JSON.stringify(metadata)});
    const url=r.headers.get('Location');
    if(!url||new URL(url).origin!=='https://www.googleapis.com')throw Error('Sessione upload non valida.');
    this.check();
    return (await this.drive.request(url,{method:'PUT',headers:{'Content-Type':'application/json'},body:blob})).json();
  }
  async verify(id,config,day,kind,validate){
    const f=await this.privateItem(id),p=f.appProperties||{};
    if(!validBackupFile(f,config)||p.quadraDay!==day||p.quadraKind!==kind||f.capabilities?.canDownload===false)throw Error('File backup non corrispondente alla prenotazione.');
    this.check();const blob=await (await this.drive.request('files/'+encodeURIComponent(id)+'?alt=media')).blob();
    if(blob.size!==Number(f.size)||await sha256(await blob.arrayBuffer())!==p.quadraSha)throw Error('Checksum backup non valido.');
    const state=JSON.parse(await blob.text());validate(state);
    this.check();const after=await this.get(id);
    if(!validBackupFile(after,config)||after.appProperties.quadraSha!==p.quadraSha||(after.sha256Checksum&&after.sha256Checksum.toLowerCase()!==p.quadraSha))throw Error('Backup modificato durante la verifica.');
    return {id:f.id,name:f.name,revision:Number(p.quadraRevision),day,kind};
  }
  async list(config){
    this.check();const files=[];let page;
    do{
      const q=new URLSearchParams({q:"'"+config.folderId+"' in parents and trashed = false and appProperties has { key='quadraCloudBackup' and value='v1' }",fields:'nextPageToken,incompleteSearch,files('+fields+')',pageSize:'1000'});
      if(page)q.set('pageToken',page);
      const res=await this.drive.json('files?'+q);
      if(res.incompleteSearch||!Array.isArray(res.files))throw Error('Ricerca backup incompleta. Nessun file rimosso.');
      files.push(...res.files);page=res.nextPageToken;
      if(files.length>10000)throw Error('Troppi backup da verificare.');
    }while(page);
    return files;
  }
  async trash(candidate,config){
    this.check();const f=await this.privateItem(candidate.id);
    if(!validBackupFile(f,config)||f.appProperties.quadraKind!=='auto'||f.appProperties.quadraSha!==candidate.appProperties.quadraSha||f.sha256Checksum?.toLowerCase()!==f.appProperties.quadraSha||f.capabilities?.canTrash!==true)throw Error('Backup da conservare: metadati non verificati.');
    this.check();await this.drive.json('files/'+encodeURIComponent(f.id)+'?fields=id,trashed',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({trashed:true})});
  }
  async quota(){this.check();return quotaInfo((await this.drive.json('about?fields=storageQuota(limit,usage)')).storageQuota);}
}
