import { doc, collection, getDocFromServer, getDocsFromServer, runTransaction } from 'firebase/firestore';
import { splitState, joinState, diffStates } from './archive-model.mjs';
export class FirestoreArchive {
  constructor(db,uid){
    if(!uid)throw new Error('Account non autorizzato');
    this.db=db;this.uid=uid;this.meta=doc(db,'users',uid,'archive','meta');
    this.records=collection(db,'users',uid,'records');
  }
  async head(){
    const snap=await getDocFromServer(this.meta);
    if(!snap.exists())return null;
    const data=snap.data();
    if(!Number.isSafeInteger(data.revision)||data.revision<1||typeof data.meta!=='string')throw new Error('Revisione cloud non valida');
    return data;
  }
  async read(known=null,base=null){
    const head=known||await this.head();
    if(head&&base?.revision===head.revision&&base?.state)return {revision:head.revision,state:base.state};
    const rows=await getDocsFromServer(this.records);
    if(!head){if(!rows.empty)throw new Error('Archivio cloud senza indice: non viene sovrascritto');return null;}
    const check=await this.head();
    if(!check||check.revision!==head.revision)throw new Error('Archivio cloud modificato durante la lettura. Riprova.');
    for(const r of rows.docs){const v=r.data();if(r.id!==v.collection+'~'+v.id)throw new Error('ID documento cloud incoerente');}
    return {revision:head.revision,state:joinState(head.meta,rows.docs.map(r=>r.data()))};
  }
  async commit(expectedRevision,previous,next){
    const diff=diffStates(previous,next);
    const total=diff.put.length+diff.remove.length;
    if(total>450)throw new Error('Migrazione oltre 450 modifiche in una transazione: esporta il backup e usa il futuro importatore a lotti verificato.');
    if(expectedRevision&&!total&&!diff.metaChanged)return expectedRevision;
    return runTransaction(this.db,async tx=>{
      const current=await tx.get(this.meta);
      const revision=current.exists()?current.data().revision:0;
      if(revision!==expectedRevision)throw new Error('Conflitto: il cloud è stato modificato. Nessuna sovrascrittura.');
      const nextRevision=revision+1;
      for(const {key,row} of diff.put)tx.set(doc(this.records,key),row);
      for(const key of diff.remove)tx.delete(doc(this.records,key));
      tx.set(this.meta,{revision:nextRevision,meta:diff.meta,updatedAt:new Date().toISOString()});
      return nextRevision;
    });
  }
}
