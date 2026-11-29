import {chooseAction,assertFolders} from './model.mjs';
// Immutable writes; compare local revisions and verify ZIPs before and after upload.
export class ArchiveSync {
  constructor({drive,store,codec,settings,guard=()=>true,uuid=()=>crypto.randomUUID(),today=()=>new Date().toISOString().slice(0,10)}) {
    Object.assign(this,{drive,store,codec,settings,guard,uuid,today});
  }
  check(){
    if(!this.guard())throw new Error('Sessione terminata');
    assertFolders(this.settings.data,this.settings.backup);
    if(!this.drive.valid()||this.drive.identity?.permissionId!==this.settings.account)throw new Error('Ricollega il Google Drive associato a questo archivio');
  }
  async stable(local){
    this.check();
    if((await this.store.current())?.revision!==local.revision)throw new Error('Archivio locale cambiato durante la sincronizzazione. Riprova.');
  }
  async remote(head){
    this.check();
    const blob=await this.drive.download(head);
    const record=await this.codec.restore(blob,'Quadra.zip');
    const hash=await this.codec.fingerprint(record);
    if(head.hash&&head.hash!==hash)throw new Error('Contenuto revisione Drive non corrispondente alla firma');
    return {record,hash,blob};
  }
  async pack(record,hash){
    const blob=await this.codec.backup(record);
    const reopened=await this.codec.restore(blob,'Quadra.zip');
    if(await this.codec.fingerprint(reopened)!==hash)throw new Error('ZIP di sincronizzazione non verificabile');
    return blob;
  }
  async sync(mode='manual',confirm=async()=>false){
    this.check();
    const local=await this.store.current();
    if(!local)throw new Error('Archivio locale non inizializzato');
    const base=await this.store.read('drive-base'),localHash=await this.codec.fingerprint(local);
    const graph=await this.drive.graph(this.settings.data.id);
    this.check();
    if(graph.heads.length>1)return {status:'multiple',heads:graph.heads};
    const head=graph.heads[0];
    let remote;
    const same=!!(head&&base&&head.id===base.id&&String(head.version)===String(base.version)&&(!head.hash||head.hash===base.hash));
    if(head&&!same)remote=await this.remote(head);
    const remoteHash=same?base.hash:remote?.hash;
    let action=chooseAction({graph,base,localHash,remoteHash,mode});
    if(action==='missing'||action==='remote-pending')return {status:action};
    if(action==='new'){
      if(mode==='auto'||mode==='resume'||!(await confirm('new',{})))return {status:'new'};
      action='push';
    }
    if(action==='choice'){
      if(mode==='auto'||mode==='resume')return {status:'choice'};
      const choice=await confirm('choice',{hasBase:!!base});
      if(choice!=='pull'&&choice!=='push')return {status:'choice'};
      action=choice;
    }
    if(action==='pull'){
      if(mode==='manual'&&!(await confirm('replace',{})))return {status:'choice'};
      remote||=await this.remote(head);
      await this.stable(local);
      const after=await this.drive.graph(this.settings.data.id);
      if(after.heads.length!==1||after.heads[0].id!==head.id||String(after.heads[0].version)!==String(head.version))return {status:'remote-pending'};
      await this.store.checkpoint();
      await this.stable(local);
      await this.store.replace(remote.record,local.revision);
      this.check();
      await this.store.write('drive-base',{id:head.id,version:String(head.version),hash:remote.hash});
      return {status:'synced',pulled:true};
    }
    if(action==='equal'){
      await this.stable(local);
      await this.store.write('drive-base',{id:head.id,version:String(head.version),hash:localHash});
      return {status:'synced'};
    }
    if(action!=='push')throw new Error('Azione sincronizzazione non riconosciuta');
    const blob=await this.pack(local,localHash);
    await this.stable(local);
    const before=await this.drive.graph(this.settings.data.id);
    if(before.heads.length!==(head?1:0)||(head&&(before.heads[0].id!==head.id||String(before.heads[0].version)!==String(head.version))))return {status:'remote-pending'};
    this.check();
    const uploaded=await this.drive.publish(this.settings.data.id,blob,localHash,head,this.uuid());
    const after=await this.drive.graph(this.settings.data.id);
    if(after.heads.length!==1||after.heads[0].id!==uploaded.id||String(after.heads[0].version)!==String(uploaded.version))return {status:after.heads.length>1?'multiple':'remote-pending',heads:after.heads};
    const checked=await this.remote(after.heads[0]);
    if(checked.hash!==localHash)throw new Error('Verifica dopo caricamento non riuscita');
    this.check();
    await this.store.write('drive-base',{id:uploaded.id,version:String(uploaded.version),hash:localHash});
    const current=await this.store.current();
    return {status:current.revision===local.revision?'synced':'local-pending'};
  }
  async backup({automatic=false}={}){
    this.check();
    const folder=this.settings.backup.id,key='drive-backup-pending:'+folder;
    const previous=await this.store.read('drive-backup');
    let pending=await this.store.read(key);
    if(!pending&&automatic&&previous?.day===this.today()&&previous.folder===folder)return null;
    if(!pending){
      const record=await this.store.current(),hash=await this.codec.fingerprint(record);
      const blob=await this.pack(record,hash);
      const zipHash=await this.codec.sha(await blob.arrayBuffer());
      this.check();
      const file=await this.drive.backup(folder,blob,hash);
      pending={id:file.id,name:file.name,folder,hash,zipHash,size:blob.size,day:this.today()};
      // Remember the uploaded file before verifying; retry this exact file
      // instead of uploading a new ZIP on each automatic sync.
      this.check();await this.store.write(key,pending);
    }
    if(pending.folder!==folder)throw Error('Cartella backup cambiata');
    this.check();
    const downloaded=await this.drive.downloadBackup(pending,async blob=>this.codec.sha(await blob.arrayBuffer()));
    const reopened=await this.codec.restore(downloaded,'Quadra.zip');
    if(await this.codec.fingerprint(reopened)!==pending.hash)throw Error('Archivio del backup Drive non verificabile');
    this.check();
    await this.store.write('drive-backup',{day:pending.day,hash:pending.hash,id:pending.id,folder});
    await this.store.write(key,null);
    return pending;
  }
}
