import {collection,doc,getDocFromServer,getDocsFromServer,runTransaction,writeBatch,serverTimestamp,Timestamp,onSnapshot,query,where} from 'firebase/firestore';
import {familyId,normalizeInviteEmail,inviteCode,parseInviteCode,newInviteToken} from './family-access-model.mjs';
const space=(db,f)=>doc(db,'quadraCloudSpaces',familyId(f));
const child=(db,f,c,id)=>doc(collection(space(db,f),c),id);
const index=(db,u,f)=>doc(db,'quadraCloudIndex',familyId(u),'spaces',familyId(f));
const profileOK=p=>typeof p==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(p);
export async function requireCloudOwner(db,user,family,guard=()=>true){
  if(!guard()||!user?.emailVerified)throw Error('Sessione non valida.');
  const snap=await getDocFromServer(space(db,family));
  if(!guard()||!snap.exists()||snap.data().ownerUid!==user.uid)throw Error('Solo il proprietario dell’archivio può eseguire questa operazione.');
  return snap.data();
}
export function cloudAccess(db,user,guard=()=>true,selectedSpace=null){
  function check(){if(!guard()||!user?.emailVerified||!user.email)throw Error('Sessione non valida o email non verificata.');return familyId(user.uid);}
  const email=()=>normalizeInviteEmail(user.email);
  async function ownerSpace(){const uid=check(),f=familyId(selectedSpace||uid);await requireCloudOwner(db,user,f,guard);check();return f;}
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
      const uid=check(),[own,joined]=await Promise.all([getDocsFromServer(query(collection(db,'quadraCloudSpaces'),where('ownerUid','==',uid))),getDocsFromServer(collection(db,'quadraCloudIndex',uid,'spaces'))]);
      check();const spaces=[];
      for(const row of own.docs){if(row.data().ownerUid===uid)spaces.push({id:row.id,label:row.data().label,role:'owner',profileId:null});}
      spaces.sort((a,b)=>a.label.localeCompare(b.label,'it'));
      for(const row of joined.docs){
        try{
          const [f,m]=await Promise.all([getDocFromServer(space(db,row.id)),getDocFromServer(child(db,row.id,'members',uid))]);
          check();if(f.exists()&&m.exists()&&m.data().email===email()&&!spaces.some(x=>x.id===f.id))spaces.push({id:f.id,label:f.data().label,role:'editor',profileId:m.data().profileId});
        }catch(e){if(e.code!=='permission-denied')throw e;}
      }
      return spaces;
    },
    async create(label){
      const uid=check(),name=String(label??'').trim();
      if(!name||name.length>80)throw Error('Nome famiglia non valido.');
      const legacy=await getDocFromServer(space(db,uid));check();
      const f=legacy.exists()?'space_'+newInviteToken():uid;
      const data={ownerUid:uid,label:name,mode:'cloud-beta',createdAt:serverTimestamp()};
      if(f===uid){
        await runTransaction(db,async tx=>{const ref=space(db,f),old=await tx.get(ref);check();if(old.exists())throw Error('Un altro archivio è appena stato creato: riprova.');tx.set(ref,data);});
      }else{
        const batch=writeBatch(db);batch.set(space(db,f),data);check();await batch.commit();
      }
      return f;
    },
    async list(){
      const f=await ownerSpace(),[m,i]=await Promise.all([getDocsFromServer(collection(space(db,f),'members')),getDocsFromServer(collection(space(db,f),'invites'))]);check();
      return {members:m.docs.map(d=>({id:d.id,...d.data()})),invites:i.docs.map(d=>({id:d.id,...d.data()}))};
    },
    async invite(address,profileId){
      const f=await ownerSpace(),to=normalizeInviteEmail(address),token=newInviteToken();
      if(to===email()||!profileOK(profileId))throw Error('Seleziona un altro account e un componente esistente.');
      const ref=child(db,f,'invites',token);
      await runTransaction(db,async tx=>{
        const old=await tx.get(ref),profile=await tx.get(child(db,f,'records','members~'+profileId));check();
        if(old.exists()||!profile.exists())throw Error('Invito o profilo non disponibile.');
        const person=JSON.parse(profile.data().json);if(person.active===false)throw Error('Componente archiviato.');
        tx.set(ref,{email:to,role:'editor',profileId,createdAt:serverTimestamp(),expiresAt:Timestamp.fromMillis(Date.now()+7*86400000),acceptedBy:null,acceptedAt:null});
      });
      return inviteCode(f,token);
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
    async cancel(token){const f=await ownerSpace();inviteCode(f,token);const b=writeBatch(db);b.delete(child(db,f,'invites',token));await b.commit();},
    async revoke(target){const f=await ownerSpace(),uid=check();familyId(target);if(target===uid)throw Error('Il proprietario non può essere rimosso.');const b=writeBatch(db);b.delete(child(db,f,'members',target));b.delete(index(db,target,f));await b.commit();},
    async leave(family){const uid=check();familyId(family);if(family===uid)throw Error('Il proprietario non può uscire dal proprio spazio.');const b=writeBatch(db);b.delete(child(db,family,'members',uid));b.delete(index(db,uid,family));await b.commit();}
  };
}
