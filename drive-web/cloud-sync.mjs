import {splitCloud,equivalentCloud,mergeCloud} from './cloud-model.mjs';
// Adapter for the current browser runtime. Call in a serialized queue.
// Never push on first recovery, never silently resolve overlapping edits.
export class CloudSync {
  constructor({archive,store,validate=()=>{},guard=()=>true,canApply=()=>true}){
    Object.assign(this,{archive,store,validate,guard,canApply});
  }
  check(){if(!this.guard())throw Error('Sessione terminata.');}
  async apply(local,remote){
    this.check();if(!this.canApply())return {status:'remote-pending'};
    await this.store.checkpoint();this.check();
    if((await this.store.current()).revision!==local.revision||!this.canApply())return {status:'local-pending'};
    await this.store.replace({state:remote.state,documents:{}},local.revision);
    await this.store.write('cloud-base',remote);
    return {status:'synced',pulled:true};
  }
  async sync(mode='auto'){
    this.check();
    const local=await this.store.current(),base=await this.store.read('cloud-base'),remote=await this.archive.read(['recover','restore-remote'].includes(mode)?null:base);
    this.check();if(!local)throw Error('Copia locale non disponibile.');
    splitCloud(local.state,local.documents);
    if(!remote){
      if(base||mode!=='initialize')return {status:'missing'};
      const revision=await this.archive.commit(0,null,local.state);
      await this.store.write('cloud-base',{revision,state:local.state});return {status:'synced'};
    }
    if(mode==='initialize')return {status:'choice'};
    if(mode==='restore-remote')return this.apply(local,remote);
    if(equivalentCloud(local.state,remote.state)){await this.store.write('cloud-base',remote);return {status:'synced'};}
    if(mode==='recover'&&!base)return this.apply(local,remote);
    if(!base)return {status:'choice'};
    if(equivalentCloud(local.state,base.state))return this.apply(local,remote);
    let next=local.state,merged=false;
    if(!equivalentCloud(base.state,remote.state)){
      const result=mergeCloud(base.state,local.state,remote.state);
      if(result.conflicts.length)return {status:'choice',conflicts:result.conflicts};
      next=result.state;merged=true;
    }
    this.validate(next);this.check();
    if((await this.store.current()).revision!==local.revision||!this.canApply())return {status:'local-pending'};
    const revision=await this.archive.commit(remote.revision,remote.state,next);
    if(merged){
      if((await this.store.current()).revision!==local.revision)return {status:'local-pending'};
      const applied=await this.apply(local,{revision,state:next});return {...applied,merged:applied.status==='synced'};
    }
    await this.store.write('cloud-base',{revision,state:next});
    return {status:(await this.store.current()).revision===local.revision?'synced':'local-pending'};
  }
}
