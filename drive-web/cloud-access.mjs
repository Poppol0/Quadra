import {collection,doc,getDocFromServer,getDocsFromServer,runTransaction,writeBatch,serverTimestamp,Timestamp,onSnapshot} from 'firebase/firestore';
import {familyId,normalizeInviteEmail,inviteCode,parseInviteCode,newInviteToken} from './family-access-model.mjs';
const space=(db,f)=>doc(db,'quadraCloudSpaces',familyId(f));
const child=(db,f,c,id)=>doc(collection(space(db,f),c),id);
const index=(db,u,f)=>doc(db,'quadraCloudIndex',familyId(u),'spaces',familyId(f));
const profileOK=p=>typeof p==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(p);
export function cloudAccess(db,user,guard=()=>true){
  function check(){if(!guard()||!user?.emailVerified||!user.email)throw Error('Sessione non valida o email non verificata.');return familyId(user.uid);}
  const email=()=>normalizeInviteEmail(user.email);
  return {
    // Listen to the authorization document itself. Revoking a member does
    // not modify the accounting head, so a head listener alone is insufficient.
    // The existing rules allow a verified user to read their own member doc,
    // including the server-confirmed absence of a deleted doc.
    watchMembership(family,profileId,onRevoked,onError){
      const uid=check(),f=familyId(family);
      if(f===uid||!profileOK(profileId))throw Error('Profilo collaboratore non valido.');
      return onSnapshot(child(db,f,'members',uid),{includeMetadataChanges:true},snap=>{
        if(!guard()||snap.metadata.fromCache||snap.metadata.hasPendingWrites)return;
        const m=snap.data();
        if(!snap.exists()||m.uid!==uid||m.role!=='editor'||m.email!==email()||m.profileId!==profileId){
          onRevoked(Object.assign(Error('Accesso allo spazio familiare revocato.'),{code:'permission-denied'}));
        }
      },error=>{if(guard())onError(error);});
    },
    async read(){
      const uid=check(),[own,joined]=await Promise.all([getDocFromServer(space(db,uid)),getDocsFromServer(collection(db,'quadraCloudIndex',uid,'spaces'))]);
      check();const spaces=[];
      if(own.exists())spaces.push({id:uid,label:own.data().label,role:'owner',profileId:null});
      for(const row of joined.docs){
        try{
          const [f,m]=await Promise.all([getDocFromServer(space(db,row.id)),getDocFromServer(child(db,row.id,'members',uid))]);
          check();if(f.exists()&&m.exists()&&m.data().email===email())spaces.push({id:f.id,label:f.data().label,role:'editor',profileId:m.data().profileId});
        }catch(e){if(e.code!=='permission-denied')throw e;}
      }
      return spaces;
    },
    async create(label){
      const uid=check(),name=String(label??'').trim();
      if(!name||name.length>80)throw Error('Nome famiglia non valido.');
      await runTransaction(db,async tx=>{const ref=space(db,uid),old=await tx.get(ref);check();if(old.exists())throw Error('Hai già uno spazio cloud.');tx.set(ref,{ownerUid:uid,label:name,mode:'cloud-beta',createdAt:serverTimestamp()});});
      return uid;
    },
    async list(){
      const uid=check(),[m,i]=await Promise.all([getDocsFromServer(collection(space(db,uid),'members')),getDocsFromServer(collection(space(db,uid),'invites'))]);check();
      return {members:m.docs.map(d=>({id:d.id,...d.data()})),invites:i.docs.map(d=>({id:d.id,...d.data()}))};
    },
    async invite(address,profileId){
      const uid=check(),to=normalizeInviteEmail(address),token=newInviteToken();
      if(to===email()||!profileOK(profileId))throw Error('Seleziona un altro account e un componente esistente.');
      const ref=child(db,uid,'invites',token);
      await runTransaction(db,async tx=>{
        const old=await tx.get(ref),profile=await tx.get(child(db,uid,'records','members~'+profileId));check();
        if(old.exists()||!profile.exists())throw Error('Invito o profilo non disponibile.');
        const person=JSON.parse(profile.data().json);if(person.active===false)throw Error('Componente archiviato.');
        tx.set(ref,{email:to,role:'editor',profileId,createdAt:serverTimestamp(),expiresAt:Timestamp.fromMillis(Date.now()+7*86400000),acceptedBy:null,acceptedAt:null});
      });
      return inviteCode(uid,token);
    },
    async accept(code){
      const uid=check(),{family,token}=parseInviteCode(code);
      if(family===uid)throw Error('Questo è il tuo spazio.');
      const i=child(db,family,'invites',token),m=child(db,family,'members',uid),idx=index(db,uid,family);
      await runTransaction(db,async tx=>{
        const snap=await tx.get(i);check();if(!snap.exists())throw Error('Invito non disponibile.');
        const v=snap.data();if(v.email!==email()||v.acceptedBy!==null||v.expiresAt.toMillis()<=Date.now()||!profileOK(v.profileId))throw Error('Invito non valido.');
        tx.update(i,{acceptedBy:uid,acceptedAt:serverTimestamp()});
        tx.set(m,{uid,email:email(),role:'editor',profileId:v.profileId,inviteId:token,joinedAt:serverTimestamp()});
        tx.set(idx,{spaceId:family,joinedAt:serverTimestamp()});
      });
      return family;
    },
    async cancel(token){const uid=check();inviteCode(uid,token);const b=writeBatch(db);b.delete(child(db,uid,'invites',token));await b.commit();},
    async revoke(target){const uid=check();familyId(target);if(target===uid)throw Error('Il proprietario non può essere rimosso.');const b=writeBatch(db);b.delete(child(db,uid,'members',target));b.delete(index(db,target,uid));await b.commit();},
    async leave(family){const uid=check();familyId(family);if(family===uid)throw Error('Il proprietario non può uscire dal proprio spazio.');const b=writeBatch(db);b.delete(child(db,family,'members',uid));b.delete(index(db,uid,family));await b.commit();}
  };
}
