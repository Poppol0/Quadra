import {doc,getDocFromServer,runTransaction,serverTimestamp} from 'firebase/firestore';
import {requireCloudOwner} from './cloud-access.mjs';
import {familyId} from './family-access-model.mjs';
import {backupSettings,dailyReservation,validDay} from './cloud-backup-model.mjs';
import {isId} from './model.mjs';

// Owner-only shared coordination. Immutable date reservations use one Drive
// file ID across devices, including retries after an ambiguous upload.
export class CloudBackupCoordinator{
  constructor({db,user,space,guard=()=>true}){
    Object.assign(this,{db,user,space:familyId(space),guard});
    this.configRef=doc(db,'quadraCloudSpaces',this.space,'backupSettings','current');
  }
  check(){if(!this.guard()||!this.user?.emailVerified)throw Error('Solo il proprietario può gestire i backup cloud.');}
  async read(){this.check();const snap=await getDocFromServer(this.configRef);this.check();return snap.exists()?backupSettings(snap.data()):null;}
  async configure(raw,{replaceFolderId=null}={}){
    this.check();await requireCloudOwner(this.db,this.user,this.space,this.guard);const config=backupSettings(raw);
    return runTransaction(this.db,async tx=>{
      const old=await tx.get(this.configRef),attachments=await tx.get(doc(this.db,'quadraCloudSpaces',this.space,'attachmentSettings','current'));this.check();
      if(attachments.exists()&&attachments.data().folderId===config.folderId)throw Error('La cartella allegati deve restare separata.');
      if(old.exists()){
        const existing=backupSettings(old.data());
        if(existing.account===config.account&&existing.folderId===config.folderId)return existing;
        if(replaceFolderId!==existing.folderId)throw Error('La cartella backup è già configurata o è cambiata. Riprova la configurazione.');
        // Explicit replacement; no previous files or reservations are deleted.
      }
      tx.set(this.configRef,{...config,createdAt:serverTimestamp()});return config;
    });
  }
  async reserve(day,config,newFileId){
    this.check();if(!validDay(day))throw Error('Giorno backup non valido.');
    const legacy=doc(this.db,'quadraCloudSpaces',this.space,'backupDays',day);
    const scoped=doc(this.db,'quadraCloudSpaces',this.space,'backupDays',day+'~'+config.folderId);
    // Keep an old date reservation if it belongs to this folder. A new
    // folder has its own date reservation; switching back reuses its ID.
    const [old,scopedOld]=await Promise.all([getDocFromServer(legacy),getDocFromServer(scoped)]);this.check();
    const id=(old.exists()&&old.data().folderId===config.folderId)||scopedOld.exists()?null:await newFileId();
    if(id!==null&&!isId(id))throw Error('ID backup non valido.');
    return runTransaction(this.db,async tx=>{
      const settings=await tx.get(this.configRef),previous=await tx.get(legacy),existing=await tx.get(scoped);this.check();
      if(!settings.exists())throw Error('Configura prima la cartella backup.');
      const current=backupSettings(settings.data());
      if(current.account!==config.account||current.folderId!==config.folderId)throw Error('Cartella backup cambiata. Ricollega Drive.');
      if(previous.exists()&&previous.data().folderId===current.folderId)return dailyReservation(previous.data(),current);
      if(existing.exists())return dailyReservation(existing.data(),current);
      if(!id)throw Error('Prenotazione backup cambiata. Riprova.');
      const reservation={fileId:id,folderId:config.folderId};
      tx.set(previous.exists()?scoped:legacy,{...reservation,createdAt:serverTimestamp()});return reservation;
    });
  }
}
