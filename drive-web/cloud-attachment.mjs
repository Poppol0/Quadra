import {collection,doc,getDocFromServer,getDocsFromServer,runTransaction,serverTimestamp} from 'firebase/firestore';
import {requireCloudOwner} from './cloud-access.mjs';
import {familyId,normalizeInviteEmail} from './family-access-model.mjs';
import {isId} from './model.mjs';
import {attachmentSettings,attachmentRef,encryptAttachment,decryptAttachment} from './cloud-attachment-model.mjs';
const folderMime='application/vnd.google-apps.folder';
const fields='id,name,mimeType,parents,ownedByMe,trashed,size,sha256Checksum,appProperties,capabilities(canAddChildren,canDownload,canShare)';
export class CloudAttachmentDirectory{
  constructor({db,user,space,guard=()=>true}){Object.assign(this,{db,user,space:familyId(space),guard});this.ref=doc(db,'quadraCloudSpaces',this.space,'attachmentSettings','current');}
  check(){if(!this.guard()||!this.user.emailVerified)throw Error('Sessione terminata.');}
  async read(){this.check();const snap=await getDocFromServer(this.ref);this.check();return snap.exists()?attachmentSettings(snap.data()):null;}
  async history(){this.check();await requireCloudOwner(this.db,this.user,this.space,this.guard);const rows=await getDocsFromServer(collection(this.db,'quadraCloudSpaces',this.space,'attachmentFolders'));this.check();return rows.docs.map(row=>attachmentSettings(row.data()));}
  async configure(value,{replaceFolderId=null}={}){
    this.check();await requireCloudOwner(this.db,this.user,this.space,this.guard);
    const config=attachmentSettings(value);
    return runTransaction(this.db,async tx=>{
      const old=await tx.get(this.ref),backup=await tx.get(doc(this.db,'quadraCloudSpaces',this.space,'backupSettings','current'));this.check();
      if(backup.exists()&&backup.data().folderId===config.folderId)throw Error('La cartella backup deve restare separata.');
      if(old.exists()){
        const v=attachmentSettings(old.data());
        if(v.folderId===config.folderId&&v.account===config.account)return v;
        if(replaceFolderId!==v.folderId||v.folderId===config.folderId)throw Error('Cartella allegati già configurata o cambiata. Riprova.');
        const history=doc(this.db,'quadraCloudSpaces',this.space,'attachmentFolders',v.folderId),previous=await tx.get(history);this.check();
        if(!previous.exists())tx.set(history,old.data());
      }
      tx.set(this.ref,{...config,createdAt:serverTimestamp()});return config;
    });
  }
}
export class CloudAttachments{
  constructor({drive,space,config,user,guard=()=>true,authorize=async()=>{},authorizeUpload=async()=>{},authorizeOwner=async()=>{throw Error('Proprietà archivio non verificata.');}}){Object.assign(this,{drive,space:familyId(space),config:attachmentSettings(config),user,guard,authorize,authorizeUpload,authorizeOwner});}
  check(){if(!this.guard()||!this.drive.valid()||normalizeInviteEmail(this.drive.identity?.emailAddress)!==normalizeInviteEmail(this.user.email))throw Error('Collega Google Drive con la stessa email di Quadra.');}
  async file(id){
    this.check();if(!isId(id))throw Error('ID Drive non valido.');
    return this.drive.json('files/'+encodeURIComponent(id)+'?fields='+encodeURIComponent(fields));
  }
  async permissions(id){
    this.check();const r=await this.drive.json('files/'+encodeURIComponent(id)+'/permissions?'+new URLSearchParams({fields:'nextPageToken,permissions(id,type,role,emailAddress,deleted)',pageSize:'100'}));
    if(r.nextPageToken||!Array.isArray(r.permissions)||r.permissions.some(p=>p.deleted||p.type!=='user'||!p.emailAddress||!isId(p.id)||!['owner','writer','reader'].includes(p.role)))throw Error('La cartella deve avere esclusivamente accessi personali, senza link pubblici o gruppi.');
    return r.permissions;
  }
  async folder({owner=false}={}){
    const f=await this.file(this.config.folderId);
    if(f.trashed)throw Error('Cartella allegati nel cestino di Drive. Il proprietario può ripristinarla o riconfigurarla.');
    if(f.mimeType!==folderMime||f.capabilities?.canAddChildren!==true||(owner&&(!f.ownedByMe||this.drive.identity.permissionId!==this.config.account)))throw Error('Cartella allegati non accessibile in scrittura. Controlla la condivisione o riconfigura la cartella.');
    if(owner)await this.permissions(f.id);
    return f;
  }
  async reconcile(emails){
    this.check();await this.authorizeOwner();this.check();
    const folder=await this.folder({owner:true}),desired=new Set(emails.map(normalizeInviteEmail));
    desired.delete(normalizeInviteEmail(this.user.email));
    const permissions=await this.permissions(folder.id);
    const needsChanges=permissions.some(p=>p.role!=='owner'&&(!desired.has(normalizeInviteEmail(p.emailAddress))||p.role!=='writer'))||[...desired].some(email=>!permissions.some(p=>p.role==='writer'&&normalizeInviteEmail(p.emailAddress)===email));
    if(needsChanges&&folder.capabilities?.canShare===false)throw Error('Google Drive non consente di modificare le condivisioni di questa cartella. Verifica la proprietà e le autorizzazioni direttamente in Drive.');
    for(const p of permissions){
      if(p.role==='owner')continue;
      this.check();
      if(!desired.has(normalizeInviteEmail(p.emailAddress)))await this.drive.request('files/'+folder.id+'/permissions/'+p.id,{method:'DELETE'});
      else if(p.role!=='writer')await this.drive.json('files/'+folder.id+'/permissions/'+p.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({role:'writer'})});
    }
    for(const email of desired){
      if(permissions.some(p=>p.role!=='owner'&&normalizeInviteEmail(p.emailAddress)===email))continue;
      this.check();await this.drive.json('files/'+folder.id+'/permissions?sendNotificationEmail=false',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'user',role:'writer',emailAddress:email})});
    }
    const final=await this.permissions(folder.id);
    if(final.filter(p=>p.role!=='owner').length!==desired.size||final.some(p=>p.role!=='owner'&&(p.role!=='writer'||!desired.has(normalizeInviteEmail(p.emailAddress)))))throw Error('Condivisioni Drive non ancora allineate.');
    return final.length-1;
  }
  async put(meta,blob){
    this.check();await this.authorize();await this.authorizeUpload();await this.folder();
    const id=await this.drive.nextFileId(),packed=await encryptAttachment(this.space,this.config.folderId,id,meta,blob);
    this.check();
    const metadata={id,name:'Quadra-'+meta.id+'.qdoc',mimeType:'application/octet-stream',parents:[this.config.folderId],appProperties:{quadraAttachment:'v1',quadraCipher:packed.ref.cipher_sha256},writersCanShare:false};
    const r=await this.drive.request('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields='+encodeURIComponent(fields),{method:'POST',headers:{'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':'application/octet-stream','X-Upload-Content-Length':String(packed.blob.size)},body:JSON.stringify(metadata)});
    const url=r.headers.get('Location');if(!url||new URL(url).origin!=='https://www.googleapis.com')throw Error('Sessione upload non valida.');
    this.check();await this.drive.request(url,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:packed.blob});
    await this.get(packed.ref);await this.authorizeUpload();this.check();
    return packed.ref;
  }
  async get(ref){
    this.check();attachmentRef(ref);
    // Historical references remain bound to their original folder by AES-GCM.
    // This method only reads, and callers take refs from the authorized archive.
    await this.authorize();this.check();
    let f;try{f=await this.file(ref.drive_file_id);}catch(e){if([403,404].includes(e.status))throw Error('File Drive non autorizzato: selezionalo con il selettore Google Drive o verifica la condivisione.');throw e;}
    if(f.trashed||f.mimeType!=='application/octet-stream'||!f.parents?.includes(ref.drive_folder_id)||Number(f.size)!==ref.size+16||f.appProperties?.quadraAttachment!=='v1'||f.appProperties?.quadraCipher!==ref.cipher_sha256||f.capabilities?.canDownload===false)throw Error('Metadati allegato Drive non corrispondenti.');
    this.check();const blob=await (await this.drive.request('files/'+encodeURIComponent(f.id)+'?alt=media')).blob();
    const plain=await decryptAttachment(this.space,ref,blob);
    await this.authorize();this.check();return plain;
  }
}
