import {collection,doc,getDocFromServer,getDocsFromServer,runTransaction,writeBatch,serverTimestamp,Timestamp} from 'firebase/firestore';
import {familyId,normalizeInviteEmail,inviteCode,parseInviteCode,newInviteToken,familyDirectory} from './family-access-model.mjs';
const familyRef=(db,f)=>doc(db,'quadraFamilies',familyId(f));
const invitation=(db,f,i)=>doc(collection(familyRef(db,f),'invites'),i);
const membership=(db,f,u)=>doc(collection(familyRef(db,f),'members'),familyId(u));
const index=(db,u,f)=>doc(db,'quadraFamilyIndex',familyId(u),'families',familyId(f));
// This module manages identities only. No operation changes Drive permissions or financial data.
export function familyAccess(db,user,guard=()=>true){
  function check(){if(!guard()||!user?.emailVerified||!user.email)throw Error('Sessione non valida o email non verificata.');return familyId(user.uid);}
  const verifiedEmail=()=>normalizeInviteEmail(user.email);
  return {
    async read(){
      const uid=check(),[owned,indexes]=await Promise.all([getDocFromServer(familyRef(db,uid)),getDocsFromServer(collection(db,'quadraFamilyIndex',uid,'families'))]);
      check();const joined=[];
      for(const row of indexes.docs){
        try{
          const f=await getDocFromServer(familyRef(db,row.id));check();
          if(f.exists())joined.push({id:f.id,label:f.data().label});
        }catch(e){if(e.code!=='permission-denied')throw e;}
      }
      let invites=[],members=[];
      if(owned.exists()){
        const [i,m]=await Promise.all([getDocsFromServer(collection(owned.ref,'invites')),getDocsFromServer(collection(owned.ref,'members'))]);check();
        invites=i.docs.map(d=>({id:d.id,...d.data()}));members=m.docs.map(d=>({id:d.id,...d.data()}));
      }
      return {owned:owned.exists()?owned.data():null,joined,invites,members};
    },
    async create(label,settings){
      const uid=check(),value=familyDirectory(uid,label,settings),ref=familyRef(db,uid);
      await runTransaction(db,async tx=>{const old=await tx.get(ref);check();if(old.exists())throw Error('Hai già uno spazio famiglia.');tx.set(ref,{...value,createdAt:serverTimestamp()});});
    },
    async invite(email){
      const uid=check(),address=normalizeInviteEmail(email),token=newInviteToken();
      if(address===verifiedEmail())throw Error('Non puoi invitare il tuo stesso account.');
      const ref=invitation(db,uid,token);
      await runTransaction(db,async tx=>{const existing=await tx.get(ref);check();if(existing.exists())throw Error('Codice già utilizzato: riprova.');tx.set(ref,{email:address,role:'editor',createdAt:serverTimestamp(),expiresAt:Timestamp.fromMillis(Date.now()+7*86400000),acceptedBy:null,acceptedAt:null});});
      check();return inviteCode(uid,token);
    },
    async accept(code){
      const uid=check(),{family,token}=parseInviteCode(code);
      if(family===uid)throw Error('Questo è il tuo spazio famiglia.');
      const i=invitation(db,family,token),m=membership(db,family,uid),p=index(db,uid,family);
      // The rules verify the recipient, expiration, and all three writes atomically.
      await runTransaction(db,async tx=>{
        const old=await tx.get(i);check();
        if(!old.exists())throw Error('Invito non disponibile.');
        const d=old.data();
        if(d.email!==verifiedEmail()||d.acceptedBy!==null||d.expiresAt.toMillis()<=Date.now())throw Error('Invito non valido, scaduto o già utilizzato.');
        tx.update(i,{acceptedBy:uid,acceptedAt:serverTimestamp()});
        tx.set(m,{uid,email:verifiedEmail(),role:'editor',inviteId:token,joinedAt:serverTimestamp()});
        tx.set(p,{familyId:family,joinedAt:serverTimestamp()});
      });
      check();
    },
    async cancel(token){
      const uid=check();inviteCode(uid,token);
      const batch=writeBatch(db);batch.delete(invitation(db,uid,token));check();await batch.commit();
    },
    async revoke(memberUid){
      const uid=check(),target=familyId(memberUid);
      if(target===uid)throw Error('Il proprietario non può essere rimosso.');
      const batch=writeBatch(db);batch.delete(membership(db,uid,target));batch.delete(index(db,target,uid));check();await batch.commit();
    },
    async leave(family){
      const uid=check();familyId(family);if(family===uid)throw Error('Non puoi abbandonare il tuo spazio.');
      const batch=writeBatch(db);batch.delete(membership(db,family,uid));batch.delete(index(db,uid,family));check();await batch.commit();
    }
  };
}
