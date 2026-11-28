import { initializeApp } from 'firebase/app';
import { initializeAuth, browserSessionPersistence, onAuthStateChanged, signInWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, reload, signOut } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import { FirestoreArchive } from './firestore-archive.mjs';
import { chooseSync } from './archive-model.mjs';
const config=__QUADRA_CONFIG__,scripts=__QUADRA_SCRIPTS__;
const firebase=initializeApp(config);
const auth=initializeAuth(firebase,{persistence:browserSessionPersistence}),db=getFirestore(firebase);
const root=document.getElementById('app');
let launched=false,loginBusy=false;
const scriptLoad=src=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=()=>reject(new Error('Risorsa mancante: '+src));document.head.append(s);});
function errorText(e){const code=e?.code||'';if(code.startsWith('auth/'))return 'Accesso non riuscito ('+code+'). Controlla credenziali, connessione e configurazione Firebase.';return e?.message||'Errore imprevisto';}
function login(message=''){
  root.innerHTML='<main class="online-welcome"><section class="welcome-card"><div class="welcome-brand"><img src="/icon-192.png" width="48" height="48" alt=""> Quadra</div><h1>Accedi al tuo archivio</h1><p>Beta cloud privata: solo account autorizzati. Usa dati fittizi durante il collaudo.</p><form id="cloud-login" class="welcome-actions"><label>Email<input name="email" type="email" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><button class="btn primary" type="submit">Accedi</button><button class="btn" type="button" data-reset>Reimposta password</button></form><p data-cloud-message role="status"></p></section></main>';
  const form=root.querySelector('form'),status=root.querySelector('[data-cloud-message]');status.textContent=message;
  form.onsubmit=async event=>{event.preventDefault();if(loginBusy)return;loginBusy=true;try{await signInWithEmailAndPassword(auth,form.email.value.trim(),form.password.value);}catch(e){status.textContent=errorText(e);}finally{loginBusy=false;}};
  form.querySelector('[data-reset]').onclick=async()=>{if(!form.email.checkValidity()){form.email.reportValidity();return;}try{await sendPasswordResetEmail(auth,form.email.value.trim());status.textContent='Se l’account esiste, riceverai le istruzioni.';}catch(e){status.textContent=errorText(e);}};
}
function verification(user){
  root.innerHTML='<main class="online-welcome"><section class="welcome-card"><h1>Verifica la tua email</h1><p>Prima di aprire l’archivio devi confermare il tuo indirizzo.</p><div class="welcome-actions"><button class="btn primary" data-send>Invia email di verifica</button><button class="btn" data-check>Ho verificato</button><button class="btn" data-logout>Esci</button></div><p data-cloud-message role="status"></p></section></main>';
  const status=root.querySelector('[data-cloud-message]');
  root.querySelector('[data-send]').onclick=async()=>{try{await sendEmailVerification(user);status.textContent='Controlla la tua casella email.';}catch(e){status.textContent=errorText(e);}};
  root.querySelector('[data-check]').onclick=async()=>{try{await reload(user);if(!user.emailVerified){status.textContent='Email non ancora verificata.';return;}await user.getIdToken(true);await launch(user);}catch(e){status.textContent=errorText(e);}};
  root.querySelector('[data-logout]').onclick=()=>signOut(auth);
}
async function launch(user){
  if(launched)return;
  const allowed=await getDocFromServer(doc(db,'allowedUsers',user.uid));
  if(!allowed.exists()||allowed.data().enabled!==true){await signOut(auth);login('Account non autorizzato dal proprietario di Quadra.');return;}
  launched=true;window.QuadraCloudNamespace=config.projectId+'-'+user.uid;
  root.innerHTML='<div class="boot">Quadra <p>Caricamento archivio...</p></div>';
  const archive=new FirestoreArchive(db,user.uid),baseKey='firebase-base-v1';
  let running=Promise.resolve(),message='Archivio locale in attesa di sincronizzazione',conflict=false;
  const status=()=>{for(const n of document.querySelectorAll('[data-firebase-status]'))n.textContent=message;};
  const setStatus=(value,isConflict=false)=>{message=value;conflict=isConflict;status();};
  const base=()=>QuadraBrowser.access('readonly',(store,done)=>{store.get(baseKey).onsuccess=e=>done(e.target.result);});
  const remember=(state,revision,hash)=>QuadraBrowser.access('readwrite',store=>store.put({state,revision,hash},baseKey));
  async function perform(mode){
    const local=await QuadraBrowser.current(),previous=await base();
    const localHash=await QuadraData.fingerprint(local);
    const remote=await archive.read(await archive.head(),previous);
    if(remote)QuadraData.validate(remote.state);
    const remoteHash=remote?await QuadraData.fingerprint({state:remote.state,documents:{}}):null;
    let action=chooseSync({base:previous,localHash,localRevision:local.revision,remote,remoteHash,mode});
    if(mode==='force-local'||mode==='force-cloud'){
      if(!remote&&previous)throw new Error('Archivio cloud associato mancante: ripristino manuale richiesto');
      if(mode==='force-cloud'&&!remote)throw new Error('Nessun archivio cloud disponibile');
      action=mode==='force-local'?'push':'pull';
    }
    if(action==='conflict'){setStatus('Conflitto: copie conservate. Apri Impostazioni per scegliere quale usare.',true);return;}
    if(action==='equal'){await remember(local.state,remote.revision,localHash);setStatus('Sincronizzato');return;}
    if((await QuadraBrowser.current()).revision!==local.revision)throw new Error('Archivio locale cambiato. Riprova.');
    if(action==='pull'){
      await QuadraBrowser.checkpoint();
      await QuadraBrowser.save(remote.state,{documents:{}},local.revision,{fromDisk:true});
      await remember(remote.state,remote.revision,remoteHash);
      if(mode!=='open')await window.QuadraOnlineReload?.();
    }else{
      if(remote&&mode==='force-local')await QuadraBrowser.keepBackup({state:remote.state,documents:{},revision:remote.revision},'firebase');
      const revision=await archive.commit(remote?.revision||0,remote?.state||null,local.state);
      await remember(local.state,revision,localHash);
    }
    setStatus('Sincronizzato');
  }
  function sync(mode='manual'){
    running=running.catch(()=>{}).then(async()=>{
      setStatus('Sincronizzazione in corso…');
      try{await perform(mode);}catch(e){setStatus('Solo locale / sincronizzazione non riuscita: '+errorText(e),true);}
      status();
    });
    return running;
  }
  for(const src of scripts){
    if(src==='/app.js'){
      const localControls=window.QuadraLocalFolder.controls;
      window.QuadraDrive={startup:()=>sync('open'),controls:()=>'<button class="btn" data-firebase-sync>Sincronizza</button>'};
      window.QuadraLocalFolder={...window.QuadraLocalFolder,persist:()=>{void sync('save');},controls:()=>'<article class="card"><h2>Account e sincronizzazione</h2><p data-firebase-email></p><p data-firebase-status role="status"></p><p>Contabilità su Firestore. Foto e PDF non supportati nella beta Spark.</p><div class="backup-actions"><button class="btn" data-firebase-sync>Sincronizza</button><button class="btn" data-firebase-pull>Usa copia cloud</button><button class="btn" data-firebase-push>Usa copia locale</button><button class="btn" data-firebase-logout>Esci</button></div></article>'+localControls()};
      const observer=new MutationObserver(()=>{for(const n of document.querySelectorAll('[data-firebase-email]'))if(n.textContent!==user.email)n.textContent=user.email;for(const n of document.querySelectorAll('[data-firebase-status]'))if(n.textContent!==message)n.textContent=message;});
      observer.observe(root,{childList:true,subtree:true});
      document.addEventListener('click',async e=>{
        const el=e.target.closest('button');if(!el)return;
        if(el.hasAttribute('data-firebase-sync'))await sync();
        if(el.hasAttribute('data-firebase-pull')&&await QuadraDialog.confirm('Sostituire la copia locale con quella cloud? Verrà conservata una copia di recupero.'))await sync('force-cloud');
        if(el.hasAttribute('data-firebase-push')&&await QuadraDialog.confirm('Sostituire la copia cloud con quella locale? La copia remota sarà conservata su questo dispositivo.'))await sync('force-local');
        if(el.hasAttribute('data-firebase-logout')&&await QuadraDialog.confirm('Esci? Verifica che tutte le modifiche siano sincronizzate o esporta un backup.')){await running;root.textContent='Uscita…';await signOut(auth);location.reload();}
      });
    }
    await scriptLoad(src);
  }
}
onAuthStateChanged(auth,async user=>{
  try{
    if(launched){if(!user||window.QuadraCloudNamespace!==config.projectId+'-'+user.uid)location.reload();return;}
    if(!user){login();return;}
    if(!user.emailVerified){verification(user);return;}
    await launch(user);
  }catch(e){launched=false;root.innerHTML='<main class="welcome-card"><h1>Quadra non disponibile</h1><p data-error></p><button class="btn" data-retry>Riprova</button></main>';root.querySelector('[data-error]').textContent=errorText(e);root.querySelector('[data-retry]').onclick=()=>location.reload();}
});
