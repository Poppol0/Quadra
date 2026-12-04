import {backupDay,backupSettings,backupName,makeCloudBackup,retentionPlan,sha256} from './cloud-backup-model.mjs';
import {splitCloud} from './cloud-model.mjs';
import {familyId} from './family-access-model.mjs';

export class CloudBackup{
  constructor({drive,coordinator,settings,space,snapshot,validate=()=>{},guard=()=>true,today=backupDay}){
    Object.assign(this,{drive,coordinator,settings:backupSettings(settings),space:familyId(space),snapshot,validate,guard,today});
  }
  check(){if(!this.guard()||!this.drive.drive.valid()||this.drive.drive.identity?.permissionId!==this.settings.account)throw Error('Ricollega il Drive privato del proprietario.');}
  async run({automatic=false}={}){
    this.check();
    const day=this.today(),kind=automatic?'auto':'manual',familyKey=await sha256(new TextEncoder().encode(this.space)),config={...this.settings,familyKey};
    await this.drive.privateFolder(config.folderId);this.check();
    const id=automatic?(await this.coordinator.reserve(day,this.settings,()=>this.drive.drive.nextFileId())).fileId:await this.drive.drive.nextFileId();
    this.check();
    const verify=()=>this.drive.verify(id,config,day,kind,state=>{this.validate(state);splitCloud(state);});
    let existing=await this.drive.get(id),file;
    if(existing)file=await verify();
    else{
      const pack=await makeCloudBackup(await this.snapshot(),this.validate);
      this.check();
      const p={quadraCloudBackup:'v1',quadraFamily:familyKey,quadraDay:day,quadraKind:kind,quadraSha:pack.sha,quadraRevision:String(pack.revision)};
      try{await this.drive.upload(id,config.folderId,backupName(day,kind,id),pack.blob,p);}
      catch(e){
        // The same pre-generated ID is used by every retry and every device.
        // If another device won, only accept the verified existing file.
        this.check();if(!(await this.drive.get(id)))throw e;
      }
      file=await verify();
    }
    this.check();
    let warning='',removed=0;
    if(automatic){
      try{
        const list=await this.drive.list(config);
        if(!list.some(f=>f.id===id))throw Error('Backup non ancora visibile: conservazione rinviata.');
        await this.drive.privateFolder(config.folderId);
        for(const candidate of retentionPlan(list,config,day)){
          this.check();await this.drive.trash(candidate,config);removed++;
        }
      }catch(e){warning='Backup verificato; pulizia storico non conclusa: '+e.message;}
    }
    let quota=null;try{quota=await this.drive.quota();}catch(_){}
    return {...file,removed,quota,warning};
  }
}
