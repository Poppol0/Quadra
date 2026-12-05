import {doc,collection,getDocFromServer,getDocsFromServer,query,where,runTransaction,serverTimestamp,onSnapshot} from 'firebase/firestore';
import {familyId,newInviteToken} from './family-access-model.mjs';
import {splitCloud,joinCloud,diffCloud} from './cloud-model.mjs';
export class CloudArchive {
  constructor({db,user,space,validate=()=>{},guard=()=>true}){
    this.db=db;this.user=user;this.space=familyId(space);this.guard=guard;this.validate=validate;
    const root=doc(db,'quadraCloudSpaces',this.space);
    this.root=root;this.headRef=doc(collection(root,'heads'),'current');this.rows=collection(root,'records');this.audit=collection(root,'audit');
  }
  check(){if(!this.guard()||!this.user?.emailVerified)throw Error('Sessione terminata.');return familyId(this.user.uid);}
  async head(){this.check();const snap=await getDocFromServer(this.headRef);this.check();if(!snap.exists())return null;const h=snap.data();if(!Number.isSafeInteger(h.revision)||h.revision<1||typeof h.meta!=='string')throw Error('Indice cloud non valido.');return h;}
  async read(base=null){
    const before=await this.head();
    if(before&&base?.state&&Number.isSafeInteger(base.revision)&&base.revision>0&&base.revision<=before.revision){
      const cached=splitCloud(base.state);
      if(base.revision===before.revision){
        if(cached.meta!==before.meta||(base.commitId&&base.commitId!==before.commitId))throw Error('Base cloud incoerente: recupero necessario.');
        this.validate(base.state);this.check();
        return {revision:before.revision,commitId:before.commitId,state:base.state};
      }
      const events=await getDocsFromServer(query(this.audit,where('revision','>',base.revision),where('revision','<=',before.revision)));
      const ordered=events.docs.map(s=>({id:s.id,...s.data()})).sort((a,b)=>a.revision-b.revision);
      if(ordered.length!==before.revision-base.revision||ordered.some((e,i)=>e.revision!==base.revision+i+1)||ordered.at(-1)?.id!==before.commitId)throw Error('Registro cloud incompleto: recupero necessario.');
      const pending=new Map();
      for(const e of ordered){
        if(!Array.isArray(e.puts)||!Array.isArray(e.removes))throw Error('Registro cloud non valido.');
        for(const key of e.puts)pending.set(key,e.revision);
        for(const key of e.removes)pending.set(key,null);
      }
      for(const [key,revision] of pending){
        if(revision===null){
          this.check();
          const deleted=await getDocFromServer(doc(this.rows,key));
          if(deleted.exists())throw Error('Eliminazione cloud non coerente: riprova.');
          cached.rows.delete(key);continue;
        }
        this.check();
        const snap=await getDocFromServer(doc(this.rows,key)),row=snap.data();
        if(!snap.exists()||row.revision!==revision||key!==row.collection+'~'+row.id)throw Error('Record cloud incoerente: riprova.');
        cached.rows.set(key,row);
      }
      const after=await this.head();
      if(!after||after.revision!==before.revision||after.commitId!==before.commitId)throw Error('L’archivio è cambiato durante la lettura: riprova.');
      const state=joinCloud(after.meta,[...cached.rows.values()]);this.validate(state);this.check();
      return {revision:after.revision,commitId:after.commitId,state};
    }
    const rows=await getDocsFromServer(this.rows),after=await this.head();
    this.check();
    if(!before){if(after||!rows.empty)throw Error('Archivio cloud non inizializzato in modo coerente.');return null;}
    if(!after||after.revision!==before.revision||after.commitId!==before.commitId)throw Error('L’archivio è cambiato durante la lettura: riprova.');
    const records=rows.docs.map(s=>{const d=s.data();if(s.id!==d.collection+'~'+d.id||!Number.isSafeInteger(d.revision)||d.revision<1||d.revision>after.revision)throw Error('Record cloud incoerente.');return d;});
    const state=joinCloud(after.meta,records);this.validate(state);
    return {revision:after.revision,commitId:after.commitId,state};
  }
  async commit(expected,previous,next){
    const uid=this.check();this.validate(next);splitCloud(next);
    if(!Number.isSafeInteger(expected)||expected<0||(!expected)!==(!previous))throw Error('Base cloud non valida.');
    const changes=diffCloud(previous,next);
    if(expected&&!changes.metaChanged&&!changes.puts.length&&!changes.removes.length)return expected;
    const commitId=newInviteToken();
    return runTransaction(this.db,async tx=>{
      const snap=await tx.get(this.headRef);this.check();
      const revision=snap.exists()?snap.data().revision:0;
      if(revision!==expected)throw Error('Conflitto cloud: nessuna sovrascrittura.');
      if(!revision){const owner=await tx.get(this.root);this.check();if(!owner.exists()||owner.data().ownerUid!==uid)throw Error('Solo il proprietario può inizializzare.');}
      const nextRevision=revision+1;
      for(const {key,row} of changes.puts)tx.set(doc(this.rows,key),{...row,updatedBy:uid,revision:nextRevision});
      for(const key of changes.removes)tx.delete(doc(this.rows,key));
      tx.set(doc(this.audit,commitId),{revision:nextRevision,actorUid:uid,at:serverTimestamp(),puts:changes.puts.map(x=>x.key),removes:changes.removes});
      tx.set(this.headRef,{revision:nextRevision,meta:changes.meta,commitId,updatedBy:uid,updatedAt:serverTimestamp()});
      return nextRevision;
    });
  }
  watch(onRevision,onError){
    this.check();return onSnapshot(this.headRef,{includeMetadataChanges:true},snap=>{
      if(!this.guard()||snap.metadata.fromCache||snap.metadata.hasPendingWrites)return;
      onRevision(snap.exists()?snap.data().revision:0);
    },error=>{if(this.guard())onError(error);});
  }
}
