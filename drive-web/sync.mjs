import {chooseAction,assertFolders} from './model.mjs';
import {mergeTransactions} from './merge-transactions.mjs';
// Immutable writes; compare local revisions and verify ZIPs before and after upload.
export class ArchiveSync {
  constructor({drive,store,codec,settings,guard=()=>true,canApply=()=>true,uuid=()=>crypto.randomUUID(),today=()=>new Date().toISOString().slice(0,10)}) {
    Object.assign(this,{drive,store,codec,settings,guard,canApply,uuid,today});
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
  async apply(local,record,head,hash){
    await this.stable(local);
    if(!this.canApply())return {status:'remote-pending'};
    await this.store.checkpoint();
    await this.stable(local);
    if(!this.canApply())return {status:'remote-pending'};
    await this.store.replace(record,local.revision);
    this.check();
    await this.store.write('drive-base',{id:head.id,version:String(head.version),hash});
    return {status:'synced',pulled:true};
  }
  sameHeads(graph,heads){
    return graph.heads.length===heads.length&&heads.every(h=>graph.heads.some(n=>n.id===h.id&&String(n.version)===String(h.version)));
  }
  async publishMerged(local,record,heads){
    if(!this.canApply())return {status:'remote-pending'};
    const hash=await this.codec.fingerprint(record),blob=await this.pack(record,hash);
    await this.stable(local);
    const before=await this.drive.graph(this.settings.data.id);
    if(!this.sameHeads(before,heads))return {status:before.heads.length>1?'multiple':'remote-pending'};
    if(!this.canApply())return {status:'remote-pending'};
    this.check();
    const uploaded=await this.drive.publish(this.settings.data.id,blob,hash,heads[0],this.uuid(),heads[1]||null);
    const after=await this.drive.graph(this.settings.data.id);
    if(!this.sameHeads(after,[uploaded]))return {status:after.heads.length>1?'multiple':'remote-pending'};
    const checked=await this.remote(after.heads[0]);
    if(checked.hash!==hash)throw Error('Verifica revisione unificata non riuscita');
    // A new local edit during the upload must never be replaced. The merged
    // remote revision remains recoverable; retry against the old verified base.
    if((await this.store.current())?.revision!==local.revision)return {status:'local-pending'};
    const result=await this.apply(local,checked.record,after.heads[0],hash);
    return result.status==='synced'?{...result,merged:true}:result;
  }
  async fork(local,localHash,base,graph){
    if(!base||graph.heads.length!==2||!this.canApply())return {status:'multiple'};
    const known=graph.byId.get(base.id);
    if(!known||String(known.version)!==String(base.version)||(known.hash&&known.hash!==base.hash))return {status:'missing'};
    const heads=[...graph.heads].sort((a,b)=>a.id.localeCompare(b.id));
    // Automatically repair only two siblings with the same single parent.
    // More complicated histories remain available for explicit recovery.
    if(heads.some(h=>h.revisionParents?.length!==1)||heads[0].parent!==heads[1].parent||!heads[0].parent)return {status:'multiple'};
    const parent=graph.byId.get(heads[0].parent);
    if(![parent.id,...heads.map(h=>h.id)].includes(base.id))return {status:'multiple'};
    const [origin,a,b]=await Promise.all([parent,...heads].map(h=>this.remote(h)));
    const remoteMerged=await mergeTransactions(origin.record,a.record,b.record,this.codec);
    if(!remoteMerged)return {status:'multiple'};
    const baseRecord=base.id===parent.id?origin:base.id===heads[0].id?a:b;
    if(baseRecord.hash!==base.hash)return {status:'missing'};
    const merged=localHash===base.hash?remoteMerged:await mergeTransactions(baseRecord.record,local,remoteMerged,this.codec);
    if(!merged)return {status:'multiple'};
    return this.publishMerged(local,merged,heads);
  }
  async rollingBase(head,record,hash){
    this.check();
    await this.store.write('drive-base',{id:head.id,version:String(head.version),hash,snapshot:{state:record.state,documents:record.documents}});
  }
  async applyRolling(local,remote,head){
    await this.stable(local);
    if(!this.canApply())return {status:'remote-pending'};
    await this.store.checkpoint();
    await this.stable(local);
    if(!this.canApply())return {status:'remote-pending'};
    await this.store.replace(remote.record,local.revision);
    await this.rollingBase(head,remote.record,remote.hash);
    return {status:'synced',pulled:true};
  }
  async writeRolling(local,record,graph,merged=false){
    const head=graph.heads[0],hash=await this.codec.fingerprint(record),blob=await this.pack(record,hash);
    await this.stable(local);
    if(!this.canApply())return {status:'remote-pending'};
    const before=await this.drive.graph(this.settings.data.id);
    if(!before.rolling||!this.sameHeads(before,[head]))return {status:'remote-pending'};
    this.check();
    const uploaded=await this.drive.updateRolling(this.settings.data.id,head,blob,hash,()=>this.guard()&&this.canApply());
    if(!uploaded)return {status:'write-busy'};
    const after=await this.drive.graph(this.settings.data.id);
    if(!after.rolling||!this.sameHeads(after,[uploaded]))return {status:'remote-pending'};
    const checked=await this.remote(after.heads[0]);
    if(checked.hash!==hash)throw Error('Archivio corrente non verificabile');
    if(merged){
      if((await this.store.current())?.revision!==local.revision)return {status:'local-pending'};
      const result=await this.applyRolling(local,checked,after.heads[0]);
      return result.status==='synced'?{...result,merged:true}:result;
    }
    await this.rollingBase(after.heads[0],record,hash);
    return {status:(await this.store.current())?.revision===local.revision?'synced':'local-pending'};
  }
  async syncRolling(graph,mode,confirm){
    const local=await this.store.current(),base=await this.store.read('drive-base'),head=graph.heads[0];
    if(!local)throw Error('Archivio locale non inizializzato');
    if(mode==='initialize'||(mode==='recover'&&base))return {status:'choice'};
    const localHash=await this.codec.fingerprint(local);
    const remote=await this.remote(head);
    if(localHash===remote.hash){
      await this.stable(local);
      await this.rollingBase(head,remote.record,remote.hash);return {status:'synced'};
    }
    const old=base&&graph.byId.get(base.id);
    const validBase=base&&(base.id===head.id||(old&&!old.rolling&&String(old.version)===String(base.version)&&(!old.hash||old.hash===base.hash)));
    if(mode==='recover'||(validBase&&localHash===base.hash)){
      if(mode==='manual'&&!(await confirm('replace',{})))return {status:'choice'};
      const after=await this.drive.graph(this.settings.data.id);
      if(!after.rolling||!this.sameHeads(after,[head]))return {status:'remote-pending'};
      return this.applyRolling(local,remote,head);
    }
    if(validBase&&remote.hash===base.hash)return this.writeRolling(local,local,graph);
    if(validBase&&this.canApply()){
      let ancestor=base.snapshot;
      if(!ancestor&&old&&!old.rolling)ancestor=(await this.remote(old)).record;
      if(ancestor&&await this.codec.fingerprint(ancestor)===base.hash){
        const combined=await mergeTransactions(ancestor,local,remote.record,this.codec);
        if(combined)return this.writeRolling(local,combined,graph,true);
      }
    }
    // No last-writer-wins. Preserve local work and the remote copy when
    // a common verified ancestor is unavailable or edits overlap.
    if(mode==='auto'||mode==='resume')return {status:'choice'};
    if(await confirm('rolling-choice',{hasBase:!!validBase})!=='pull')return {status:'choice'};
    const after=await this.drive.graph(this.settings.data.id);
    if(!after.rolling||!this.sameHeads(after,[head]))return {status:'remote-pending'};
    return this.applyRolling(local,remote,head);
  }
  async migrateRolling(graph,local,origin){
    const hash=await this.codec.fingerprint(local),blob=await this.pack(local,hash);
    await this.stable(local);
    const before=await this.drive.graph(this.settings.data.id);
    if(before.rolling||!this.sameHeads(before,graph.heads))return {status:'remote-pending'};
    if(!this.canApply())return {status:'remote-pending'};
    this.check();
    const uploaded=await this.drive.createRolling(this.settings.data.id,blob,hash,origin,()=>this.guard()&&this.canApply());
    if(!uploaded)return {status:'remote-pending'};
    const after=await this.drive.graph(this.settings.data.id);
    if(!after.rolling||!this.sameHeads(after,[uploaded]))return {status:'remote-pending'};
    const checked=await this.remote(after.heads[0]);
    if(checked.hash!==hash)throw Error('Migrazione archivio non verificata');
    await this.rollingBase(after.heads[0],checked.record,hash);
    return {status:(await this.store.current())?.revision===local.revision?'synced':'local-pending',migrated:true};
  }
  async sync(mode='manual',confirm=async()=>false){
    this.check();
    const graph=await this.drive.graph(this.settings.data.id);
    if(graph.rolling)return this.syncRolling(graph,mode,confirm);
    if(typeof this.drive.createRolling!=='function')return this.syncLegacy(mode,confirm);
    // New archives are created directly in the single-file format.
    if(!graph.heads.length){
      const base=await this.store.read('drive-base');
      if(base||mode==='recover')return {status:'missing'};
      if(mode!=='initialize'&&(mode==='auto'||mode==='resume'||!(await confirm('new',{}))))return {status:'new'};
      const local=await this.store.current();if(!local)throw Error('Archivio locale non inizializzato');
      return this.migrateRolling(graph,local,null);
    }
    // Legacy migration must first resolve/verify the old immutable history.
    const result=await this.syncLegacy(mode,confirm);
    if(result.status!=='synced')return result;
    const after=await this.drive.graph(this.settings.data.id);
    if(after.rolling)return this.syncRolling(after,mode,confirm);
    const local=await this.store.current(),base=await this.store.read('drive-base'),head=after.heads[0];
    if(after.heads.length!==1||base?.id!==head.id||String(base.version)!==String(head.version)||base.hash!==await this.codec.fingerprint(local))return {status:'remote-pending'};
    const verified=await this.remote(head);
    if(verified.hash!==base.hash)throw Error('Revisione precedente non verificabile');
    const migrated=await this.migrateRolling(after,local,head);
    return {...migrated,pulled:result.pulled||false,merged:result.merged||false};
  }
  async syncLegacy(mode='manual',confirm=async()=>false){
    this.check();
    const local=await this.store.current();
    if(!local)throw new Error('Archivio locale non inizializzato');
    const base=await this.store.read('drive-base'),localHash=await this.codec.fingerprint(local);
    const graph=await this.drive.graph(this.settings.data.id);
    this.check();
    if(graph.rolling)return this.syncRolling(graph,mode,confirm);
    if(mode==='initialize'&&(graph.heads.length||base))return {status:'choice'};
    if(mode==='recover'&&(graph.heads.length!==1||base))return {status:graph.heads.length>1?'multiple':graph.heads.length?'choice':'missing'};
    if(graph.heads.length>1)return this.fork(local,localHash,base,graph);
    const head=graph.heads[0];
    let remote;
    const same=!!(head&&base&&head.id===base.id&&String(head.version)===String(base.version)&&(!head.hash||head.hash===base.hash));
    if(head&&!same)remote=await this.remote(head);
    const remoteHash=same?base.hash:remote?.hash;
    let action=mode==='recover'?'pull':chooseAction({graph,base,localHash,remoteHash,mode});
    if(action==='missing'||action==='remote-pending')return {status:action};
    if(action==='new'){
      if(mode==='auto'||mode==='resume'||!(await confirm('new',{})))return {status:'new'};
      action='push';
    }
    if(action==='choice'){
      if(base&&head&&remote&&this.canApply()){
        const old=graph.byId.get(base.id);
        if(old){
          const ancestor=await this.remote(old);
          if(ancestor.hash!==base.hash)return {status:'missing'};
          const combined=await mergeTransactions(ancestor.record,local,remote.record,this.codec);
          if(combined)return this.publishMerged(local,combined,[head]);
        }
      }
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
      return this.apply(local,remote.record,head,remote.hash);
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
