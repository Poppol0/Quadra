import {doc,getDocFromServer,runTransaction,serverTimestamp} from 'firebase/firestore';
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
  check(){if(!this.guard()||!this.user?.emailVerified||this.user.uid!==this.space)throw Error('Solo il proprietario può gestire i backup cloud.');}
  async read(){this.check();const snap=await getDocFromServer(this.configRef);this.check();return snap.exists()?backupSettings(snap.data()):null;}
  async configure(raw){
    this.check();const config=backupSettings(raw);
    return runTransaction(this.db,async tx=>{
      const old=await tx.get(this.configRef),attachments=await tx.get(doc(this.db,'quadraCloudSpaces',this.space,'attachmentSettings','current'));this.check();
      if(attachments.exists()&&attachments.data().folderId===config.folderId)throw Error('La cartella allegati deve restare separata.');
      if(old.exists()){
        const existing=backupSettings(old.data());
        if(existing.account!==config.account||existing.folderId!==config.folderId)throw Error('La famiglia ha già una cartella backup configurata. Ricollega quella cartella.');
        return existing;
      }
      tx.set(this.configRef,{...config,createdAt:serverTimestamp()});return config;
    });
  }
  async reserve(day,config,newFileId){
    this.check();if(!validDay(day))throw Error('Giorno backup non valido.');
    const ref=doc(this.db,'quadraCloudSpaces',this.space,'backupDays',day);
    const old=await getDocFromServer(ref);this.check();
    if(old.exists())return dailyReservation(old.data(),config);
    const id=await newFileId();if(!isId(id))throw Error('ID backup non valido.');
    return runTransaction(this.db,async tx=>{
      const existing=await tx.get(ref),settings=await tx.get(this.configRef);this.check();
      if(!settings.exists())throw Error('Configura prima la cartella backup.');
      const current=backupSettings(settings.data());
      if(current.account!==config.account||current.folderId!==config.folderId)throw Error('Cartella backup cambiata.');
      if(existing.exists())return dailyReservation(existing.data(),current);
      const reservation={fileId:id,folderId:config.folderId};
      tx.set(ref,{...reservation,createdAt:serverTimestamp()});return reservation;
    });
  }
}
