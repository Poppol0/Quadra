import {initializeApp} from 'firebase/app';
import {getAuth,setPersistence,browserLocalPersistence,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,GoogleAuthProvider,signInWithPopup,sendEmailVerification,sendPasswordResetEmail,reload,signOut} from 'firebase/auth';
import {Drive} from './drive.mjs';
import {ArchiveSync} from './sync.mjs';
import {validSettings,archiveNamespace,readPreference,savePreference,preferenceKey} from './settings.mjs';

const config=__QUADRA_FIREBASE__,driveConfig=__QUADRA_DRIVE__,scripts=__QUADRA_SCRIPTS__,path=__QUADRA_PATH__;
const auth=getAuth(initializeApp(config)),root=document.getElementById('app'),drive=new Drive(driveConfig);
let uid=null,epoch=0,opened=false,loading=false,configuring=false,activeSettings=null,engine=null,store=null;
let queue=Promise.resolve(),timer=null,interval=null,dirty=false,statusText='Non sincronizzato',activeUser=null;
const errText=e=>e?.code?.startsWith('auth/')?'Accesso non riuscito ('+e.code+'). Controlla credenziali e configurazione.':String(e?.message||e);
const current=(user,stamp)=>auth.currentUser?.uid===user.uid&&epoch===stamp;
const check=()=>{if(!opened||!activeUser||auth.currentUser?.uid!==activeUser.uid)throw Error('Sessione terminata');};
const notify=(message,error=false)=>typeof window.toast==='function'?window.toast(message,error):console.info(message);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const baseHTML=(step,title,body)=>'<main class="online-welcome"><section class="welcome-card"><div class="welcome-brand"><img src="'+path+'/icon-192.png" width="48" height="48" alt=""><span>Quadra<small>I CONTI DI CASA, IN ORDINE.</small></span></div><p class="eyebrow">'+step+'</p><div class="welcome-copy"><h1>'+title+'</h1></div>'+body+'<p class="welcome-error" data-account-message role="status" aria-live="polite"></p></section></main>';
function message(s){const el=root.querySelector('[data-account-message]');if(el)el.textContent=s;}
function button(name,fn){const el=root.querySelector('[data-'+name+']');if(el)el.onclick=fn;return el;}
function failure(e){message(errText(e));}
function busyUI(fn){
  return async e=>{
    if(loading)return;
    loading=true;
    const controls=[...root.querySelectorAll('button,input,select')].filter(el=>!el.disabled);
    controls.forEach(el=>el.disabled=true);
    try{await fn(e);}catch(err){failure(err);}finally{loading=false;controls.forEach(el=>{if(el.isConnected)el.disabled=false;});}
  };
}
function login(){
  opened=false;uid=null;activeUser=null;drive.clear();
  root.innerHTML=baseHTML('PASSAGGIO 1 DI 3','Accedi al tuo spazio',
    '<p>I tuoi conti restano sul dispositivo o nel tuo Google Drive.</p><form class="welcome-actions" id="account-login"><label>Email<input name="email" type="email" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><button type="submit" class="btn primary">Accedi</button><button type="button" class="btn" data-create>Crea account</button><button type="button" class="btn ghost" data-reset>Recupera password</button><div class="welcome-divider">oppure</div><button type="button" class="btn" data-google>Continua con Google</button></form><p class="welcome-note">Quadra è in collaudo. Utilizza solo dati fittizi.</p>');
  const form=root.querySelector('form'),email=()=>form.elements.email.value.trim(),password=()=>form.elements.password.value;
  form.onsubmit=e=>{e.preventDefault();void busyUI(()=>signInWithEmailAndPassword(auth,email(),password()))();};
  button('create',busyUI(async()=>{
    if(!email()||!email().includes('@'))throw Error('Inserisci un indirizzo email valido');
    if(password().length<8)throw Error('Scegli una password di almeno 8 caratteri');
    const result=await createUserWithEmailAndPassword(auth,email(),password());
    if(!result.user.emailVerified){try{await sendEmailVerification(result.user);}catch(e){failure(e);}}
  }));
  button('reset',busyUI(async()=>{
    if(!email()||!email().includes('@'))throw Error('Inserisci un indirizzo email valido');
    await sendPasswordResetEmail(auth,email());message('Se l’account esiste, riceverai le istruzioni per reimpostare la password.');
  }));
  button('google',busyUI(()=>signInWithPopup(auth,new GoogleAuthProvider())));
}
function verify(user){
  root.innerHTML=baseHTML('PASSAGGIO 1 DI 3','Verifica la tua email',
    '<p>Conferma il tuo indirizzo prima di configurare l’archivio.</p><div class="welcome-actions"><button class="btn primary" data-send>Invia email di verifica</button><button class="btn" data-verified>Ho verificato</button><button class="btn ghost" data-logout>Esci</button></div>');
  button('send',busyUI(async()=>{await sendEmailVerification(user);message('Controlla la casella di posta.');}));
  button('verified',busyUI(async()=>{
    await reload(user);if(!user.emailVerified){message('Email non ancora verificata.');return;}
    await user.getIdToken(true);if(auth.currentUser?.uid===user.uid)await accountReady(user);
  }));
  button('logout',busyUI(()=>signOut(auth)));
}
function chooseStorage(user,old=null){
  configuring=true;
  root.innerHTML=baseHTML('PASSAGGIO 2 DI 3','Dove vuoi conservare i dati?',
    '<div class="welcome-options"><div><strong>Google Drive</strong><p>Conserva dati, documenti e backup nelle tue cartelle. Sincronizza i dispositivi quando sei online.</p></div><div><strong>Solo sul dispositivo</strong><p>Archivio nel browser. Esporta backup ZIP manualmente e conservali fuori dal browser.</p></div></div><div class="welcome-actions"><button class="btn primary" data-drive>Usa Google Drive</button><button class="btn" data-local>Solo sul dispositivo</button><button class="btn ghost" data-logout>Esci</button></div><p class="welcome-note">La scelta della cartella non trasferisce automaticamente archivi precedenti. Puoi ripristinare un backup ZIP completo dalle Impostazioni.</p>');
  button('drive',()=>void folderWizard(user,old));
  button('local',busyUI(()=>openArchive(user,{mode:'local'},{connect:false})));
  button('logout',busyUI(()=>signOut(auth)));
}
async function folderWizard(user,old=null){
  const stamp=epoch;drive.clear();
  let selected=old?.mode==='drive'?{data:old.data,backup:old.backup}: {data:null,backup:null};
  let authorized=false,prepared=false;
  root.innerHTML=baseHTML('PASSAGGIO 3 DI 3','Configura il tuo archivio',
    '<p>Autorizza Google Drive. Scegli due cartelle distinte o creane di nuove. I file saranno conservati nel tuo account.</p><div class="welcome-actions"><button class="btn primary" data-authorize disabled>Collega Google Drive</button><p data-drive-identity></p><section class="account-folder"><strong>Cartella dati e sincronizzazione</strong><p data-data-name>Nessuna cartella</p><button class="btn" data-pick-data disabled>Scegli cartella</button><button class="btn ghost" data-new-data disabled>Crea Quadra - Dati</button></section><section class="account-folder"><strong>Cartella backup</strong><p data-backup-name>Nessuna cartella</p><button class="btn" data-pick-backup disabled>Scegli cartella</button><button class="btn ghost" data-new-backup disabled>Crea Quadra - Backup</button></section><button class="btn" data-pick-existing disabled>Autorizza un archivio ZIP già esistente</button><p class="welcome-note">Se esistono archivi non ancora visibili a Quadra, seleziona il file ZIP. Non inizializzare una cartella già in uso ma apparentemente vuota.</p><label class="account-check"><input type="checkbox" data-auto checked> Sincronizzazione automatica e backup giornaliero</label><button class="btn primary" data-finish disabled>Apri archivio</button><button class="btn ghost" data-back>Indietro</button><button class="btn ghost" data-logout>Esci</button></div>');
  const ui=()=>{if(!current(user,stamp)||!root.querySelector('[data-authorize]'))return;
    root.querySelector('[data-data-name]').textContent=selected.data?.name||'Nessuna cartella';
    root.querySelector('[data-backup-name]').textContent=selected.backup?.name||'Nessuna cartella';
    root.querySelector('[data-authorize]').disabled=!prepared;
    for(const el of root.querySelectorAll('[data-pick-data],[data-new-data],[data-pick-backup],[data-new-backup],[data-pick-existing]'))el.disabled=!authorized;
    root.querySelector('[data-finish]').disabled=!(authorized&&selected.data&&selected.backup&&selected.data.id!==selected.backup.id);
  };
  root.querySelector('[data-auto]').checked=old?.auto!==false;
  const wrap=fn=>async()=>{if(loading||!current(user,stamp))return;loading=true;try{await fn();}catch(e){failure(e);}finally{loading=false;ui();}};
  button('authorize',wrap(async()=>{
    const identity=await drive.authorize();
    if(!current(user,stamp)){drive.clear();return;}
    if(old?.mode==='drive'&&identity.permissionId!==old.account)selected={data:null,backup:null};
    authorized=true;root.querySelector('[data-drive-identity]').textContent='Drive collegato: '+(identity.emailAddress||identity.displayName||'account Google');
    message('');
  }));
  for(const kind of ['data','backup']){
    button('pick-'+kind,wrap(async()=>{const f=await drive.pick('folder');if(f&&current(user,stamp))selected[kind]=f;}));
    button('new-'+kind,wrap(async()=>{const f=await drive.createFolder(kind==='data'?'Quadra - Dati':'Quadra - Backup');if(current(user,stamp))selected[kind]=f;}));
  }
  button('pick-existing',wrap(async()=>{
    const file=await drive.pick('zip');if(!file)return;
    if(!selected.data||!file.parents?.includes(selected.data.id)||!/^Quadra(?:[-_. ].*)?\.zip$/i.test(file.name))throw Error('Seleziona prima la cartella Dati, poi un archivio Quadra contenuto in quella cartella.');
    const selectedFile=await drive.file(file.id);
    if(!selectedFile.parents?.includes(selected.data.id))throw Error('Il file non appartiene alla cartella Dati');
    message('Archivio autorizzato: '+file.name+'. Sarà verificato all’apertura.');
  }));
  button('finish',wrap(async()=>{
    const s=validSettings({mode:'drive',account:drive.identity?.permissionId,data:selected.data,backup:selected.backup,auto:root.querySelector('[data-auto]').checked});
    await drive.folder(s.data.id);await drive.folder(s.backup.id);
    await openArchive(user,s,{connect:true});
  }));
  button('back',()=>{if(!loading)chooseStorage(user,old);});
  button('logout',wrap(()=>signOut(auth)));
  ui();
  try{await drive.prepare();if(current(user,stamp)){prepared=true;ui();}}catch(e){failure(e);message(errText(e)+'. Puoi tornare indietro e usare l’archivio locale.');}
}
function resume(user,s){
  configuring=false;
  if(s.mode==='local'){void openArchive(user,s,{connect:false}).catch(fatal);return;}
  const stamp=epoch;
  root.innerHTML=baseHTML('ARCHIVIO CONFIGURATO','Riparti dai tuoi conti',
    '<p data-resume-data></p><div class="welcome-actions"><button class="btn primary" data-connect disabled>Collega Drive e sincronizza</button><button class="btn" data-offline>Continua con copia locale</button><button class="btn ghost" data-config>Configura altre cartelle</button><button class="btn ghost" data-logout>Esci</button></div><p class="welcome-note">Per accedere a Drive, Google richiede un’autorizzazione. Se non esiste ancora una copia locale, collegati prima a Drive.</p>');
  root.querySelector('[data-resume-data]').textContent='Dati: '+s.data.name+' · Backup: '+s.backup.name;
  const connect=button('connect',busyUI(async()=>{
    const identity=await drive.authorize();
    if(identity.permissionId!==s.account){drive.clear();throw Error('Accedi con il Google Drive già associato.');}
    await openArchive(user,s,{connect:true});
  }));
  button('offline',busyUI(()=>openArchive(user,s,{connect:false,requireCache:true})));
  button('config',()=>{if(!loading)chooseStorage(user,s);});
  button('logout',busyUI(()=>signOut(auth)));
  if(navigator.onLine)drive.prepare().then(()=>{if(current(user,stamp)&&connect.isConnected)connect.disabled=false;}).catch(failure);
}
function scriptLoad(url){
  return new Promise((resolve,reject)=>{
    const el=document.createElement('script');el.src=path+url;
    el.onload=resolve;el.onerror=()=>reject(Error('Risorsa non disponibile: '+url));document.head.append(el);
  });
}
function ask(title,body,options){
  return new Promise(resolve=>{
    const overlay=document.createElement('div');overlay.className='modal-backdrop';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label',title);
    const modal=document.createElement('div');modal.className='modal';const h=document.createElement('h2'),p=document.createElement('p'),buttons=document.createElement('div');
    h.textContent=title;p.textContent=body;buttons.className='backup-actions';modal.append(h,p,buttons);overlay.append(modal);
    for(const [label,value] of options){const btn=document.createElement('button');btn.className='btn';btn.type='button';btn.textContent=label;btn.onclick=()=>{overlay.remove();resolve(value);};buttons.append(btn);}
    document.body.append(overlay);buttons.firstChild.focus();
  });
}
function confirmation(kind){
  if(kind==='new')return ask('Inizializzare la cartella dati?','Quadra non vede archivi nella cartella. Se contiene file già esistenti non ancora autorizzati, annulla e selezionali. Inizializza soltanto una cartella realmente vuota.',[['Annulla',false],['Crea archivio',true]]);
  if(kind==='choice')return ask('Sono disponibili due copie','Le copie sono diverse. Usare Drive conserva una copia di recupero locale. Usare i dati locali crea una nuova revisione su Drive senza cancellare la precedente. Controlla i dati prima di scegliere.',[['Annulla',null],['Usa Drive','pull'],['Pubblica copia locale','push']]);
  return ask('Aggiornare dalla copia Drive?','Salva o annulla eventuali modifiche non ancora confermate. La copia locale precedente viene conservata per il recupero.',[['Annulla',false],['Aggiorna',true]]);
}
const statuses={synced:'Sincronizzato',multiple:'Conflitto: più revisioni su Drive. Nessuna copia è stata eliminata. Esporta i dati e verifica le revisioni.',missing:'Archivio o revisione non più visibile. Nessun dato sovrascritto.',choice:'Copie diverse: premi Sincronizza per scegliere esplicitamente.',new:'Archivio Drive non inizializzato: premi Sincronizza per confermare.', 'remote-pending':'Nuove modifiche su Drive: premi Sincronizza per aggiornare.', 'local-pending':'Modifiche locali in attesa di invio.'};
function setStatus(text){statusText=text;for(const n of document.querySelectorAll('[data-account-status]'))if(n.textContent!==text)n.textContent=text;}
const statusObserver=new MutationObserver(()=>{for(const n of document.querySelectorAll('[data-account-status]'))if(n.textContent!==statusText)n.textContent=statusText;});
function serial(fn){const next=queue.catch(()=>{}).then(fn);queue=next.catch(()=>{});return next;}
function sync(mode='manual'){
  return serial(async()=>{
    if(!engine)return {status:'local'};
    if(!drive.valid()){setStatus('Copia locale. Ricollega Google Drive per sincronizzare.');return {status:'offline'};}
    setStatus('Sincronizzazione in corso…');
    try{
      const result=await engine.sync(mode,confirmation);
      setStatus(statuses[result.status]||result.status);
      if(result.pulled&&mode!=='startup')await window.QuadraOnlineReload?.();
      if(result.status==='synced'&&activeSettings.auto){
        try{await engine.backup({automatic:true});}catch(e){setStatus('Dati sincronizzati; backup non riuscito: '+errText(e));}
      }
      if(result.status==='local-pending')schedule();
      return result;
    }catch(e){setStatus('Dati locali conservati. '+errText(e));if(mode==='startup')throw e;return {status:'error'};}
  });
}
function schedule(){
  if(!engine||!activeSettings.auto)return;
  dirty=true;clearTimeout(timer);
  setStatus('Modifiche salvate sul dispositivo; sincronizzazione in attesa.');
  timer=setTimeout(()=>{dirty=false;void sync('auto');},10000);
}
function installControls(user,s){
  const localControls=window.QuadraLocalFolder.controls;
  window.QuadraDrive={startup:async()=>{},controls:()=>s.mode==='drive'?'<button type="button" class="btn" data-account-sync>Sincronizza</button>':''};
  window.QuadraLocalFolder={...window.QuadraLocalFolder,persist:async()=>{schedule();},controls:()=>'<article class="card"><h2>Account e sincronizzazione</h2><p>'+esc(user.email||'Account Quadra')+'</p><p data-account-status role="status">'+esc(statusText)+'</p>'+(s.mode==='drive'?'<p>Cartella dati: '+esc(s.data.name)+'</p><p>Cartella backup: '+esc(s.backup.name)+'</p><p>Sincronizzazione '+(s.auto?'automatica':'manuale')+'</p><div class="backup-actions"><button class="btn" data-account-connect>Ricollega Google Drive</button><button class="btn" data-account-sync>Sincronizza</button><button class="btn" data-account-backup>Backup su Drive</button></div>':'<p>Archivio sul dispositivo.</p>')+'<div class="backup-actions"><button class="btn" data-account-config>Configura altro archivio</button><button class="btn" data-account-logout>Esci</button></div></article>'+localControls()};
  window.QuadraAccountStorage=()=>({data_dir:s.mode==='drive'?'Google Drive / '+s.data.name+' (copia locale su questo dispositivo)':'Archivio privato del browser',backup_dir:s.mode==='drive'?'Google Drive / '+s.backup.name:'Download sul dispositivo',directory_picker_available:false,data_dir_locked:true});
  window.QuadraDriveBackup=s.mode==='drive'?()=>serial(async()=>{check();const file=await engine.backup();setStatus('Backup Drive verificato: '+file.name);return file.name;}):null;
  statusObserver.observe(root,{childList:true,subtree:true});
  let handling=false;
  document.addEventListener('click',async e=>{
    const el=e.target.closest('button');if(!el||handling)return;
    const cmd=['connect','sync','backup','config','logout'].find(k=>el.hasAttribute('data-account-'+k));
    if(!cmd)return;
    handling=true;el.disabled=true;
    try{
      if(cmd==='connect'){
        if(!drive.ready){await drive.prepare();notify('Premi di nuovo Ricollega Google Drive per autorizzare.');return;}
        if(document.querySelector('.modal-backdrop'))throw Error('Chiudi prima le finestre di modifica.');
        const identity=await drive.authorize();
        if(identity.permissionId!==s.account){drive.clear();throw Error('Account Drive diverso da quello associato');}
        await sync();
      }else if(cmd==='sync'){
        if(!drive.valid()){notify('Ricollega Google Drive dalle Impostazioni.',true);return;}
        if(document.querySelector('.modal-backdrop'))throw Error('Chiudi prima le finestre di modifica.');
        await sync();
      }else if(cmd==='backup'){await window.QuadraDriveBackup();notify('Backup Drive completato.');}
      else if(cmd==='config'||cmd==='logout'){
        if(!(await ask(cmd==='logout'?'Uscire da Quadra?':'Configurare un altro archivio?','Esporta un backup e controlla la sincronizzazione prima di cambiare archivio. I dati locali precedenti restano sul dispositivo.',[['Annulla',false],['Continua',true]])))return;
        clearTimeout(timer);clearInterval(interval);await queue;drive.clear();
        if(cmd==='logout')await signOut(auth);
        else sessionStorage.setItem(preferenceKey(config.projectId,user.uid)+':configure','1');
        location.reload();
      }
    }catch(e){notify(errText(e),true);setStatus(errText(e));}finally{handling=false;if(el.isConnected)el.disabled=false;}
  });
  window.addEventListener('online',()=>{if(s.auto)void sync('auto');});
  window.addEventListener('offline',()=>setStatus('Offline: le modifiche restano sul dispositivo.'));
  if(s.mode==='drive'&&s.auto)interval=setInterval(()=>{if(document.visibilityState==='visible'&&!dirty&&drive.valid()&&!document.querySelector('.modal-backdrop'))void sync('auto');},60000);
  if(s.mode==='drive'&&!drive.ready&&navigator.onLine)void drive.prepare().catch(()=>{});
}
async function openArchive(user,raw,{connect,requireCache=false}){
  if(opened)return;
  const s=validSettings(raw),stamp=epoch;
  if(!current(user,stamp))return;
  // Read cached presence before loading scripts or creating a default archive.
  const namespace=archiveNamespace(config.projectId,user.uid,s);
  const cacheExists=async()=>{
    const dbName='quadra-account-'+namespace;
    if(typeof indexedDB.databases==='function'){
      const list=await indexedDB.databases();if(!list.some(d=>d.name===dbName))return false;
    }
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open(dbName,1);let created=false;
      req.onupgradeneeded=()=>{created=true;req.transaction.abort();};
      req.onerror=()=>created?resolve(false):reject(req.error);
      req.onsuccess=()=>{const db=req.result;if(!db.objectStoreNames.contains('workspace')){db.close();resolve(false);return;}
        const tx=db.transaction('workspace','readonly'),r=tx.objectStore('workspace').get('current');
        r.onsuccess=()=>resolve(!!r.result);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();tx.onabort=()=>db.close();};
    });
  };
  if(requireCache&&!(await cacheExists()))throw Error('Su questo dispositivo non esiste ancora una copia: collega Google Drive.');
  if(!current(user,stamp))return;
  window.QuadraAccountNamespace=namespace;
  window.QuadraAccountGuard=()=>current(user,stamp);
  root.innerHTML='<div class="boot">Quadra <p>Verifica archivio…</p></div>';
  activeUser=user;activeSettings=s;configuring=false;
  try{
    for(const url of scripts.filter(x=>x!=='/app.js')){
      if(!current(user,stamp))throw Error('Sessione cambiata');await scriptLoad(url);
    }
    await window.QuadraBrowser.load();
    const browser=window.QuadraBrowser;
    store={current:()=>browser.current(),read:k=>browser.access('readonly',(st,done)=>{st.get(k).onsuccess=e=>done(e.target.result);}),write:(k,v)=>browser.access('readwrite',st=>st.put(v,k)),checkpoint:()=>browser.checkpoint(),replace:(r,rev)=>browser.save(r.state,{documents:r.documents},rev,{fromDisk:true})};
    if(s.mode==='drive'){
      engine=new ArchiveSync({drive,store,codec:window.QuadraData,settings:s,guard:()=>current(user,stamp)});
      if(connect){
        const result=await sync('startup');
        if(result.status!=='synced'&&!(await ask('Sincronizzazione non completata',statuses[result.status]||statusText,[['Riprova configurazione',false],['Apri solo copia locale',true]])))throw Error('Apertura annullata. Nessun archivio Drive sovrascritto.');
      }else setStatus('Copia locale: ricollega Google Drive.');
    }else{engine=null;setStatus('Archivio locale');}
    if(!current(user,stamp))throw Error('Sessione cambiata');
    savePreference(localStorage,config.projectId,user.uid,s);
    installControls(user,s);
    opened=true;
    await scriptLoad('/app.js');
  }catch(e){fatal(e);}
}
function fatal(e){
  clearTimeout(timer);clearInterval(interval);drive.clear();epoch++;opened=false;
  root.innerHTML=baseHTML('QUADRA','Impossibile aprire l’archivio','<p>Le copie esistenti sono conservate. Riprova senza cancellare i dati del browser.</p><div class="welcome-actions"><button class="btn primary" data-retry>Riprova</button><button class="btn" data-logout>Esci</button></div>');
  failure(e);button('retry',()=>location.reload());button('logout',async()=>{await signOut(auth);location.reload();});
}
async function accountReady(user){
  activeUser=user;uid=user.uid;
  if(!user.emailVerified){verify(user);return;}
  const s=readPreference(localStorage,config.projectId,user.uid);
  const key=preferenceKey(config.projectId,user.uid)+':configure',reconfigure=sessionStorage.getItem(key)==='1';sessionStorage.removeItem(key);
  if(reconfigure||!s)chooseStorage(user,s);else resume(user,s);
}
if('serviceWorker'in navigator)navigator.serviceWorker.register(path+'/sw.js',{scope:path+'/'}).then(reg=>{
  const notice=()=>{if(!reg.waiting)return;let el=document.getElementById('quadra-update-notice');if(!el){el=document.createElement('aside');el.id='quadra-update-notice';el.className='quadra-update-notice';document.body.append(el);}el.textContent='Aggiornamento disponibile. Salva il lavoro, chiudi tutte le finestre di Quadra e riapri l’app.';};
  notice();reg.addEventListener('updatefound',()=>{reg.installing?.addEventListener('statechange',notice);});
  window.addEventListener('focus',()=>void reg.update().catch(()=>{}));
}).catch(()=>{});
setPersistence(auth,browserLocalPersistence).then(()=>{
  onAuthStateChanged(auth,async user=>{
    if(opened||window.QuadraAccountNamespace){if(!user||user.uid!==uid){epoch++;clearTimeout(timer);clearInterval(interval);drive.clear();root.replaceChildren();location.reload();}return;}
    if(!user){epoch++;login();return;}
    if(uid&&uid!==user.uid){epoch++;drive.clear();}
    try{await accountReady(user);}catch(e){fatal(e);}
  });
}).catch(fatal);
