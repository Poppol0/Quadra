import {initializeApp} from 'firebase/app';
import {getAuth,setPersistence,browserLocalPersistence,browserSessionPersistence,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,GoogleAuthProvider,signInWithPopup,signInWithRedirect,getRedirectResult,sendEmailVerification,sendPasswordResetEmail,reload,signOut} from 'firebase/auth';
import {Drive} from './drive.mjs';
import {createLongDriveClient} from './long-drive.mjs';
import {cachedArchiveExists,driveButton} from './resume.mjs';
import {readDriveSession,saveDriveSession,removeDriveSession,clearDriveSessions,resumeAction} from './tab-session.mjs';
import {googleMode,googleAuthConfig,authError,PRODUCTION_HOST} from './auth-flow.mjs';
import {ArchiveSync} from './sync.mjs';
import {needsFamily,makeMembers} from './family.mjs';
import {supportsFolders,checkHandles,archivesIn,FolderArchive} from './folder.mjs';
import {validSettings,archiveNamespace,readPreference,savePreference,preferenceKey} from './settings.mjs';

const config=__QUADRA_FIREBASE__,driveConfig=__QUADRA_DRIVE__,scripts=__QUADRA_SCRIPTS__,path=__QUADRA_PATH__;
const mode=googleMode({protocol:location.protocol,hostname:location.hostname,search:location.search,userAgent:navigator.userAgent,platform:navigator.platform,maxTouchPoints:navigator.maxTouchPoints});
const auth=getAuth(initializeApp(googleAuthConfig(config,mode))),root=document.getElementById('app'),drive=new Drive(driveConfig);
let uid=null,epoch=0,opened=false,loading=false,configuring=false,activeSettings=null,engine=null,store=null,folderEngine=null;
let queue=Promise.resolve(),timer=null,interval=null,dirty=false,statusText='Non sincronizzato',activeUser=null;
const errText=authError;
let redirectError=null,freshLogin=false;
const longDrive=createLongDriveClient(window.fetch.bind(window));
const rememberKey='quadra-remember-device-v1';
const rememberDevice=()=>localStorage.getItem(rememberKey)!=='0';
let renewal=null,renewAfter=0,longConnected=false,longEnabled=false;
const callbackResult=new URL(location.href).searchParams.get('drive');
if(callbackResult){const u=new URL(location.href);u.searchParams.delete('drive');history.replaceState(null,'',u.href);}
async function logout(){drive.clear();clearDriveSessions(sessionStorage);localStorage.setItem('quadra-drive-logout-v1','1');await longDrive.forget();await signOut(auth);}
async function setRemember(remember){localStorage.setItem(rememberKey,remember?'1':'0');await setPersistence(auth,remember?browserLocalPersistence:browserSessionPersistence);if(!remember)await longDrive.forget();}
const current=(user,stamp)=>auth.currentUser?.uid===user.uid&&epoch===stamp;
const check=()=>{if(!opened||!activeUser||auth.currentUser?.uid!==activeUser.uid)throw Error('Sessione terminata');};
const notify=(message,error=false)=>typeof window.toast==='function'?window.toast(message,error):console.info(message);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const baseHTML=(step,title,body)=>'<main class="online-welcome"><section class="welcome-card"><div class="welcome-brand"><img src="'+path+'/icon-192.png" width="48" height="48" alt=""><span>Quadra<small>I CONTI DI CASA, IN ORDINE.</small></span></div><p class="eyebrow">'+step+'</p><div class="welcome-copy"><h1>'+title+'</h1></div>'+body+'<p class="welcome-note"><a href="/informazioni/privacy.html" target="_blank" rel="noopener">Privacy</a> · <a href="/informazioni/termini.html" target="_blank" rel="noopener">Condizioni d’uso</a></p><p class="welcome-error" data-account-message role="status" aria-live="polite"></p></section></main>';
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
  freshLogin=true;
  opened=false;uid=null;activeUser=null;drive.clear();clearDriveSessions(sessionStorage);
  root.innerHTML=baseHTML('PASSAGGIO 1 DI 3','Accedi al tuo spazio',
    '<p>I tuoi conti restano sul dispositivo o nel tuo Google Drive.</p><form class="welcome-actions" id="account-login"><label>Email<input name="email" type="email" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><label class="account-check"><input type="checkbox" name="remember" checked> Rimani connesso su questo dispositivo</label><button type="submit" class="btn primary">Accedi</button><button type="button" class="btn" data-create>Crea account</button><button type="button" class="btn ghost" data-reset>Recupera password</button><div class="welcome-divider">oppure</div><button type="button" class="btn" data-google>Continua con Google</button><button type="button" class="btn ghost" data-google-alternate hidden></button><p class="welcome-note" data-google-help></p></form><p class="welcome-note">Quadra è in collaudo. Utilizza solo dati fittizi.</p>');
  const form=root.querySelector('form'),email=()=>form.elements.email.value.trim(),password=()=>form.elements.password.value;
  form.onsubmit=e=>{e.preventDefault();void busyUI(async()=>{await setRemember(form.elements.remember.checked);await signInWithEmailAndPassword(auth,email(),password());})();};
  button('create',()=>{if(!loading)register(email(),form.elements.remember.checked);});
  button('reset',busyUI(async()=>{
    if(!email()||!email().includes('@'))throw Error('Inserisci un indirizzo email valido');
    await sendPasswordResetEmail(auth,email());message('Se l’account esiste, riceverai le istruzioni per reimpostare la password.');
  }));
  const alt=root.querySelector('[data-google-alternate]'),help=root.querySelector('[data-google-help]');
  if(location.protocol==='https:'&&location.hostname===PRODUCTION_HOST){
    alt.hidden=false;alt.textContent=mode==='redirect'?'Usa finestra popup':'Accesso Google senza popup';
    alt.onclick=()=>{if(loading)return;const url=new URL(location.href);url.searchParams.set('google',mode==='redirect'?'popup':'redirect');location.assign(url.href);};
  }
  help.textContent=mode==='redirect'?'Accedi nella pagina Google e torna a Quadra. Se hai aperto il link dentro un’altra app, aprilo direttamente in Safari o Chrome.':'Se Google non si apre, usa Safari o Chrome e prova l’accesso senza popup.';
  button('google',busyUI(async()=>{
    await setRemember(form.elements.remember.checked);
    const provider=new GoogleAuthProvider();
    if(mode==='redirect')await signInWithRedirect(auth,provider);
    else await signInWithPopup(auth,provider);
  }));
  if(redirectError){failure(redirectError);redirectError=null;}
}
function register(initialEmail='',remember=true){
  root.innerHTML=baseHTML('PASSAGGIO 1 DI 3','Crea il tuo account',
    '<form class="welcome-actions" id="account-register"><label>Email<input name="email" type="email" required autocomplete="username"></label><label>Password<input name="password" type="password" required minlength="8" autocomplete="new-password"></label><label>Conferma password<input name="confirm" type="password" required minlength="8" autocomplete="new-password"></label><p class="welcome-note">Almeno 8 caratteri. Verifica il tuo indirizzo email prima di configurare l’archivio.</p><label class="account-check"><input type="checkbox" name="remember" checked> Rimani connesso su questo dispositivo</label><button class="btn primary" type="submit">Registrati</button><button class="btn ghost" type="button" data-back>Torna all’accesso</button></form>');
  const form=root.querySelector('form');form.elements.email.value=initialEmail;form.elements.remember.checked=remember;
  form.onsubmit=e=>{e.preventDefault();void busyUI(async()=>{
    if(form.elements.password.value!==form.elements.confirm.value)throw Error('Le password non coincidono.');
    await setRemember(form.elements.remember.checked);
    const result=await createUserWithEmailAndPassword(auth,form.elements.email.value.trim(),form.elements.password.value);
    if(!result.user.emailVerified)try{await sendEmailVerification(result.user);}catch(e){failure(e);}
  })();};
  button('back',()=>{if(!loading)login();});
}
function verify(user){
  root.innerHTML=baseHTML('PASSAGGIO 1 DI 3','Verifica la tua email',
    '<p>Conferma il tuo indirizzo prima di configurare l’archivio.</p><div class="welcome-actions"><button class="btn primary" data-send>Invia email di verifica</button><button class="btn" data-verified>Ho verificato</button><button class="btn ghost" data-logout>Esci</button></div>');
  button('send',busyUI(async()=>{await sendEmailVerification(user);message('Controlla la casella di posta.');}));
  button('verified',busyUI(async()=>{
    await reload(user);if(!user.emailVerified){message('Email non ancora verificata.');return;}
    await user.getIdToken(true);if(auth.currentUser?.uid===user.uid)await accountReady(user);
  }));
  button('logout',busyUI(()=>logout()));
}
function chooseStorage(user,old=null){
  configuring=true;
  root.innerHTML=baseHTML('PASSAGGIO 2 DI 3','Dove vuoi conservare i dati?',
    '<div class="welcome-options"><div><strong>Google Drive</strong><p>Conserva dati, documenti e backup nelle tue cartelle. Sincronizza i dispositivi quando sei online.</p></div><div><strong>Cartelle del dispositivo</strong><p>Scegli cartelle dati e backup se il browser consente l’accesso ai file. Altrimenti usa la memoria privata del browser ed esporta ZIP.</p></div></div><div class="welcome-actions"><button class="btn primary" data-drive>Usa Google Drive</button><button class="btn" data-folder>Scegli cartelle del dispositivo</button><button class="btn" data-local>Solo memoria del browser</button><button class="btn ghost" data-logout>Esci</button></div><p class="welcome-note">La scelta della cartella non trasferisce automaticamente archivi precedenti. Puoi ripristinare un backup ZIP completo dalle Impostazioni.</p>');
  button('drive',()=>void folderWizard(user,old));
  button('folder',()=>{if(!loading)folderLocalWizard(user,old);});
  if(!supportsFolders()){button('folder',()=>{}).disabled=true;const note=document.createElement('p');note.className='welcome-note';note.textContent='Questo browser non permette di scegliere cartelle in scrittura. Usa Google Drive oppure esporta ZIP manualmente tramite il gestore file.';root.querySelector('.welcome-actions').prepend(note);}
  button('local',busyUI(()=>openArchive(user,{mode:'local'},{connect:false})));
  button('logout',busyUI(()=>logout()));
}
async function folderWizard(user,old=null){
  const stamp=epoch;drive.clear();
  let selected=old?.mode==='drive'?{data:old.data,backup:old.backup}: {data:null,backup:null};
  let authorized=false,prepared=false;
  root.innerHTML=baseHTML('PASSAGGIO 2 DI 3','Configura il tuo archivio',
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
    const identity=await drive.authorize({guard:()=>current(user,stamp)});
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
    const s=validSettings({mode:'drive',account:drive.identity?.permissionId,accountEmail:drive.identity?.emailAddress,data:selected.data,backup:selected.backup,auto:root.querySelector('[data-auto]').checked});
    await drive.folder(s.data.id);await drive.folder(s.backup.id);
    await openArchive(user,s,{connect:true});
  }));
  button('back',()=>{if(!loading)chooseStorage(user,old);});
  button('logout',wrap(()=>logout()));
  ui();
  try{await drive.prepare();if(current(user,stamp)){prepared=true;ui();}}catch(e){failure(e);message(errText(e)+'. Puoi tornare indietro e usare l’archivio locale.');}
}
function folderLocalWizard(user,old){
  const pair={data:null,backup:null},stamp=epoch;
  let selectedArchive=null;
  root.innerHTML=baseHTML('PASSAGGIO 2 DI 3','Scegli le cartelle del dispositivo',
    '<p>Le cartelle ricevono copie ZIP verificate. La memoria del browser resta la copia di lavoro. Questa modalità non sincronizza altri dispositivi.</p><div class="welcome-actions"><section class="account-folder"><strong>Cartella dati</strong><p data-local-data>Nessuna</p><button class="btn" data-local-pick-data>Scegli cartella dati</button></section><section class="account-folder"><strong>Cartella backup</strong><p data-local-backup>Nessuna</p><button class="btn" data-local-pick-backup>Scegli cartella backup</button></section><label>Archivio esistente, se presente<select data-local-existing disabled></select></label><button class="btn primary" data-local-finish disabled>Continua</button><button class="btn ghost" data-back>Indietro</button><button class="btn ghost" data-logout>Esci</button></div><p class="welcome-note">Nessun file esistente verrà sovrascritto. Le copie storiche consumano spazio sul dispositivo.</p>');
  const list=root.querySelector('[data-local-existing]');let files=[];
  async function renderChoices(){
    list.replaceChildren();
    const first=document.createElement('option');first.value='';first.textContent=files.length?'Seleziona lo ZIP da recuperare':'Nessun archivio esistente';list.append(first);
    for(const [i,f] of files.entries()){const option=document.createElement('option');option.value=String(i);option.textContent=f.name;list.append(option);}
    list.disabled=!files.length;
    root.querySelector('[data-local-data]').textContent=pair.data?.name||'Nessuna';
    root.querySelector('[data-local-backup]').textContent=pair.backup?.name||'Nessuna';
    root.querySelector('[data-local-finish]').disabled=!pair.data||!pair.backup||(files.length>0&&list.value==='');
  }
  for(const kind of ['data','backup'])button('local-pick-'+kind,async()=>{
    if(loading)return;loading=true;
    try{
      const handle=await window.showDirectoryPicker({id:'quadra-'+kind,mode:'readwrite'});
      if(!current(user,stamp))return;
      const next={...pair,[kind]:handle};
      if(next.data&&next.backup)await checkHandles(next);
      if(kind==='data'){files=await archivesIn(handle);selectedArchive=null;}
      pair[kind]=handle;await renderChoices();message('');
    }catch(e){if(e.name!=='AbortError')failure(e);}finally{loading=false;}
  });
  list.onchange=()=>{selectedArchive=list.value===''?null:files[Number(list.value)];root.querySelector('[data-local-finish]').disabled=!pair.data||!pair.backup||(files.length>0&&!selectedArchive);};
  button('local-finish',busyUI(async()=>{
    await checkHandles(pair);
    const archive=selectedArchive?await selectedArchive.getFile():null;
    const s={mode:'folder',folderId:crypto.randomUUID(),dataName:pair.data.name,backupName:pair.backup.name,auto:true};
    await openArchive(user,s,{connect:false,pair,archive});
  }));
  button('back',()=>{if(!loading)chooseStorage(user,old);});
  button('logout',busyUI(()=>logout()));
  void renderChoices();
}
async function familyWizard(user,stamp){
  let record=await store.current();
  if(!needsFamily(record.state))return false;
  root.innerHTML=baseHTML('PASSAGGIO 3 DI 3','Chi fa parte della famiglia?',
    '<p>Inserisci te stesso e gli altri componenti. Potrai aggiungerne o gestirli in seguito nella sezione Famiglia.</p><form class="welcome-actions" id="family-setup"><div data-family-inputs></div><button class="btn" type="button" data-add-person>+ Aggiungi componente</button><button class="btn primary" type="submit">Inizia a utilizzare Quadra</button><button class="btn ghost" type="button" data-family-exit>Esci e completa più tardi</button></form>');
  const form=root.querySelector('form'),list=root.querySelector('[data-family-inputs]');
  function add(){
    if(list.children.length+(record.state.members?.length||0)>=30){message('Massimo 30 componenti.');return;}
    const row=document.createElement('div');row.className='family-setup-row';
    const label=document.createElement('label');label.textContent='Nome componente';
    const input=document.createElement('input');input.type='text';input.name='member';input.placeholder='Es. Anna';input.maxLength=70;input.minLength=2;input.required=true;input.autocomplete='off';
    label.append(input);row.append(label);
    const remove=document.createElement('button');remove.type='button';remove.className='btn ghost';remove.textContent='Rimuovi';remove.onclick=()=>{if(list.children.length>1)row.remove();else message('Mantieni almeno un componente.');};row.append(remove);list.append(row);
    input.focus();
  }
  add();button('add-person',add);
  return new Promise((resolve,reject)=>{
    let saving=false;
    form.onsubmit=async e=>{
      e.preventDefault();if(saving)return;saving=true;
      const inputs=[...form.querySelectorAll('input[name="member"]')],controls=[...form.querySelectorAll('button,input')];
      controls.forEach(el=>el.disabled=true);
      try{
        if(!current(user,stamp))throw Error('Sessione terminata');
        const latest=await store.current();
        if(!needsFamily(latest.state)){resolve(false);return;}
        if(latest.revision!==record.revision){record=latest;throw Error('L’archivio è cambiato in un’altra finestra. Controlla e riprova.');}
        const members=makeMembers(record.state,inputs.map(el=>el.value));
        const state={...record.state,members};
        window.QuadraData.validate(state);
        await store.replace({state,documents:record.documents},record.revision);
        resolve(true);
      }catch(e){failure(e);}finally{saving=false;controls.forEach(el=>{if(el.isConnected)el.disabled=false;});}
    };
    button('family-exit',async()=>{if(saving)return;try{await logout();location.reload();resolve(false);}catch(e){reject(e);}});
  });
}
function bindDriveSession(user,s){
  const namespace=archiveNamespace(config.projectId,user.uid,s);
  drive.onClear=()=>removeDriveSession(sessionStorage,namespace);
  return namespace;
}
function rememberDriveSession(user,s){
  const namespace=bindDriveSession(user,s);
  if(drive.valid()&&drive.identity?.permissionId===s.account)saveDriveSession(sessionStorage,namespace,s.account,{account:s.account,token:drive.token,expires:drive.expires});
}
async function restoreDriveSession(user,s,stamp,{server=true}={}){
  const namespace=bindDriveSession(user,s);
  if(!navigator.onLine||!current(user,stamp))return false;
  if(drive.valid()&&drive.identity?.permissionId===s.account)return true;
  if(renewal)return renewal;
  renewal=(async()=>{
    const guard=()=>current(user,stamp);
    const record=readDriveSession(sessionStorage,namespace,s.account);
    if(record&&await drive.restore(record,s,guard))return true;
    if(!server||!rememberDevice()||localStorage.getItem('quadra-drive-logout-v1')==='1'||Date.now()<renewAfter||!guard())return false;
    try{
      const saved=await longDrive.renew(user,s);
      if(!saved||!guard()){longConnected=false;renewAfter=Date.now()+60000;return false;}
      if(!await drive.restore(saved,s,guard)){longConnected=false;renewAfter=Date.now()+60000;return false;}
      longConnected=true;rememberDriveSession(user,s);return true;
    }catch(_){renewAfter=Date.now()+60000;return false;}
  })().finally(()=>{renewal=null;});
  return renewal;
}
async function connectRemembered(user,s,stamp,{temporary=false}={}){
  localStorage.removeItem('quadra-drive-logout-v1');renewAfter=0;
  if(!temporary&&rememberDevice()&&longEnabled){
    if(await restoreDriveSession(user,s,stamp))return drive.identity;
    const url=await longDrive.begin(user,s,true);
    if(url&&current(user,stamp)){location.assign(url);return null;}
  }
  const identity=await drive.authorize({settings:s,guard:()=>current(user,stamp)});
  return identity;
}
async function resume(user,s,{freshLogin=false}={}){
  configuring=false;
  if(s.mode!=='drive'){await openArchive(user,s,{connect:false});return;}
  const stamp=epoch;
  const namespace=archiveNamespace(config.projectId,user.uid,s);
  root.innerHTML='<div class="boot">Quadra <p>Apertura del tuo archivio…</p></div>';
  const cached=await cachedArchiveExists(indexedDB,namespace).catch(()=>false);
  if(!current(user,stamp))return;
  if(resumeAction({cached,freshLogin})==='open'||callbackResult==='linked'){
    if(callbackResult==='linked'){localStorage.removeItem('quadra-drive-logout-v1');renewAfter=0;}
    const connected=await restoreDriveSession(user,s,stamp);
    if(!current(user,stamp))return;
    if(cached||connected){await openArchive(user,s,{connect:!cached,requireCache:cached});return;}
  }
  // An explicit login gets the requested choice; without a cached copy the user must recover Drive first.
  root.innerHTML=baseHTML('ARCHIVIO CONFIGURATO','Riparti dai tuoi conti',
    '<p class="welcome-note" data-resume-email></p><p data-resume-data></p><div class="welcome-actions"><button class="btn primary" data-connect disabled>Accedi e sincronizza</button><button class="btn" data-logout>Esci</button><div class="resume-secondary"><button class="btn ghost" data-offline>Continua con copia locale</button><button class="btn ghost" data-config>Configura altre cartelle</button></div></div><p class="welcome-note" data-resume-note></p>');
  root.querySelector('[data-resume-email]').textContent=user.email||'Account Quadra';
  root.querySelector('[data-resume-data]').textContent='Dati: '+s.data.name+' · Backup: '+s.backup.name;
  root.querySelector('[data-resume-note]').textContent=cached?'Le cartelle sono già memorizzate. Google può richiedere il rinnovo dell’autorizzazione.':'Su questo dispositivo non c’è ancora una copia locale: accedi e sincronizza per recuperare i dati.';
  const connect=button('connect',busyUI(async()=>{
    // This action is a deliberate user gesture; reuse the saved account hint.
    const identity=await connectRemembered(user,s,stamp);
    if(!identity||!current(user,stamp))return;
    await openArchive(user,{...s,accountEmail:identity.emailAddress||s.accountEmail},{connect:true});
  }));
  button('offline',busyUI(()=>openArchive(user,s,{connect:false,requireCache:true}))).disabled=!cached;
  button('config',()=>{if(!loading)chooseStorage(user,s);});
  button('logout',busyUI(async()=>{drive.clear();clearDriveSessions(sessionStorage);await logout();}));
  if(callbackResult&&callbackResult!=='linked')message('Il collegamento duraturo non è stato completato. Riprova con il Drive associato oppure continua con la copia locale.');
  if(navigator.onLine){if(longEnabled&&rememberDevice())connect.disabled=false;void drive.prepareToken().then(()=>{if(current(user,stamp)&&connect.isConnected)connect.disabled=false;}).catch(()=>{});}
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
const driveConnected=()=>!!(activeSettings?.mode==='drive'&&drive.valid()&&drive.identity?.permissionId===activeSettings.account);
function refreshIndicators(){
  for(const n of document.querySelectorAll('[data-account-status]'))if(n.textContent!==statusText)n.textContent=statusText;
  for(const n of document.querySelectorAll('[data-account-drive]')){
    const label=driveButton(driveConnected());
    if(n.textContent!==label)n.textContent=label;
    if(n.title!==statusText)n.title=statusText;
  }
}
function setStatus(text){statusText=text;refreshIndicators();}
const statusObserver=new MutationObserver(refreshIndicators);
function serial(fn){const next=queue.catch(()=>{}).then(fn);queue=next.catch(()=>{});return next;}
function sync(mode='manual'){
  return serial(async()=>{
    if(!engine)return {status:'local'};
    if(!driveConnected()&&!(activeSettings?.mode==='drive'&&await restoreDriveSession(activeUser,activeSettings,epoch))){setStatus('Cartelle Drive memorizzate. Copia locale attiva; premi Collega Drive per sincronizzare.');return {status:'offline'};}
    setStatus('Sincronizzazione in corso…');
    try{
      const result=await engine.sync(mode,confirmation);
      setStatus(statuses[result.status]||result.status);
      if(result.pulled&&mode!=='startup'&&mode!=='resume')await window.QuadraOnlineReload?.();
      if(result.status==='synced'&&activeSettings.auto&&mode!=='startup'&&mode!=='resume'){
        try{await engine.backup({automatic:true});}catch(e){setStatus('Dati sincronizzati; backup non riuscito: '+errText(e));}
      }
      if(result.status==='local-pending')schedule();
      return result;
    }catch(e){setStatus('Dati locali conservati. '+errText(e));if(mode==='startup')throw e;return {status:'error'};}
  });
}
function schedule(){
  if(folderEngine){clearTimeout(timer);timer=setTimeout(()=>{void flushFolder();},3000);setStatus('Dati salvati nel browser; copia in cartella in attesa.');return;}
  if(!engine||!activeSettings.auto)return;
  dirty=true;clearTimeout(timer);
  setStatus('Modifiche salvate sul dispositivo; sincronizzazione in attesa.');
  timer=setTimeout(()=>{dirty=false;void sync('auto');},10000);
}
function flushFolder(manual=false){
  return serial(async()=>{
    if(!folderEngine)return;
    try{
      await folderEngine.snapshot('data',{automatic:true});
      await folderEngine.snapshot('backup',{automatic:!manual});
      setStatus('Copie nelle cartelle verificate.');
    }catch(e){setStatus('Copia nel browser conservata. '+errText(e));if(manual)throw e;}
  });
}
function installControls(user,s){
  const localControls=window.QuadraLocalFolder.controls;
  window.QuadraDrive={startup:async()=>{},controls:()=>s.mode==='drive'?'<button type="button" class="btn sm" data-account-drive>'+driveButton(driveConnected())+'</button>':''};
  window.QuadraLocalFolder={...window.QuadraLocalFolder,persist:async()=>{schedule();},controls:()=>'<article class="card"><h2>Account e sincronizzazione</h2><p>'+esc(user.email||'Account Quadra')+'</p><p data-account-status role="status">'+esc(statusText)+'</p>'+(s.mode==='drive'?'<p>Cartella dati: '+esc(s.data.name)+'</p><p>Cartella backup: '+esc(s.backup.name)+'</p><p>Sincronizzazione '+(s.auto?'automatica':'manuale')+'</p><div class="backup-actions"><button class="btn" data-account-connect>Accedi e sincronizza</button><button class="btn" data-account-keep>Attiva accesso duraturo a Drive</button><button class="btn" data-account-sync>Sincronizza</button><button class="btn" data-account-backup>Backup su Drive</button></div>':s.mode==='folder'?'<p>Cartella dati: '+esc(s.dataName)+'</p><p>Cartella backup: '+esc(s.backupName)+'</p><div class="backup-actions"><button class="btn" data-account-permitdata>Autorizza cartella dati</button><button class="btn" data-account-permitbackup>Autorizza cartella backup</button><button class="btn" data-account-foldercopy>Salva copie nelle cartelle</button></div>':'<p>Archivio sul dispositivo.</p>')+'<div class="backup-actions"><button class="btn" data-account-config>Configura altro archivio</button><button class="btn" data-account-logout>Esci</button></div><p class="welcome-note"><a href="/informazioni/privacy.html" target="_blank" rel="noopener">Privacy</a> · <a href="/informazioni/termini.html" target="_blank" rel="noopener">Condizioni d’uso</a></p></article>'+localControls()};
  window.QuadraAccountStorage=()=>({data_dir:s.mode==='drive'?'Google Drive / '+s.data.name+' (copia locale su questo dispositivo)':s.mode==='folder'?s.dataName+' (copia locale nel browser)':'Archivio privato del browser',backup_dir:s.mode==='drive'?'Google Drive / '+s.backup.name:s.mode==='folder'?s.backupName:'Download sul dispositivo',directory_picker_available:false,data_dir_locked:true});
  window.QuadraDriveBackup=s.mode==='drive'?()=>serial(async()=>{check();const file=await engine.backup();setStatus('Backup Drive verificato: '+file.name);return file.name;}):s.mode==='folder'?()=>serial(async()=>{check();const name=await folderEngine.snapshot('backup');setStatus('Backup verificato: '+name);return name;}):null;
  statusObserver.observe(root,{childList:true,subtree:true});
  let handling=false;
  document.addEventListener('click',async e=>{
    const el=e.target.closest('button');if(!el||handling)return;
    let cmd=['connect','keep','sync','backup','config','logout','permitdata','permitbackup','foldercopy'].find(k=>el.hasAttribute('data-account-'+k));
    if(el.hasAttribute('data-account-drive'))cmd=driveConnected()?'sync':'connect';
    if(!cmd)return;
    handling=true;el.disabled=true;
    try{
      if(cmd==='permitdata'||cmd==='permitbackup'){
        const kind=cmd==='permitdata'?'data':'backup';
        if(await folderEngine.pair[kind].requestPermission({mode:'readwrite'})!=='granted')throw Error('Permesso non concesso');
        await flushFolder();
      }else if(cmd==='foldercopy'){await flushFolder(true);notify('Copie verificate.');}
      else if(cmd==='keep'){
        if(!longEnabled)throw Error('Accesso duraturo non ancora configurato sul server.');
        if(!rememberDevice())throw Error('Per attivare l’accesso duraturo, accedi selezionando Rimani connesso.');
        if(document.querySelector('.modal-backdrop'))throw Error('Chiudi prima le finestre di modifica.');
        const url=await longDrive.begin(user,activeSettings,true);if(url&&opened&&auth.currentUser?.uid===user.uid)location.assign(url);
      }else if(cmd==='connect'){
        if(!(longEnabled&&rememberDevice())&&!drive.tokenReady){await drive.prepareToken();notify('Premi di nuovo Collega Drive per autorizzare.');return;}
        if(document.querySelector('.modal-backdrop'))throw Error('Chiudi prima le finestre di modifica.');
        const identity=await connectRemembered(user,activeSettings,epoch);
        if(!identity||!opened||auth.currentUser?.uid!==user.uid)return;
        activeSettings=savePreference(localStorage,config.projectId,user.uid,{...activeSettings,accountEmail:identity.emailAddress||activeSettings.accountEmail});
        rememberDriveSession(user,activeSettings);
        setStatus('Google Drive collegato.');
        await sync();
      }else if(cmd==='sync'){
        if(!driveConnected()&&!(await restoreDriveSession(user,activeSettings,epoch))){notify('Premi Collega Drive per rinnovare l’accesso.',true);return;}
        if(document.querySelector('.modal-backdrop'))throw Error('Chiudi prima le finestre di modifica.');
        await sync();
      }else if(cmd==='backup'){await window.QuadraDriveBackup();notify('Backup Drive completato.');}
      else if(cmd==='config'||cmd==='logout'){
        if(!(await ask(cmd==='logout'?'Uscire da Quadra?':'Configurare un altro archivio?','Esporta un backup e controlla la sincronizzazione prima di cambiare archivio. I dati locali precedenti restano sul dispositivo.',[['Annulla',false],['Continua',true]])))return;
        clearTimeout(timer);clearInterval(interval);await queue;drive.clear();
        if(cmd==='logout'){clearDriveSessions(sessionStorage);await logout();}
        else sessionStorage.setItem(preferenceKey(config.projectId,user.uid)+':configure','1');
        location.reload();
      }
    }catch(e){notify(errText(e),true);setStatus(errText(e));}finally{handling=false;if(el.isConnected)el.disabled=false;}
  });
  window.addEventListener('online',()=>{if(s.auto)void sync('auto');});
  window.addEventListener('offline',()=>setStatus('Offline: le modifiche restano sul dispositivo.'));
  if(s.mode==='drive'){
    const refreshConnection=()=>{
      if(document.visibilityState!=='visible')return;
      if(s.auto&&!dirty&&!document.querySelector('.modal-backdrop'))void sync('auto');
      else if(!driveConnected())refreshIndicators();
    };
    interval=setInterval(refreshConnection,60000);
    document.addEventListener('visibilitychange',refreshConnection);
    if(!drive.tokenReady&&navigator.onLine)void drive.prepareToken().catch(()=>{});
  }
}
async function openArchive(user,raw,{connect,requireCache=false,pair=null,archive=null}){
  if(opened)return;
  const s=validSettings(raw),stamp=epoch;
  if(!current(user,stamp))return;
  // Read cached presence before loading scripts or creating a default archive.
  const namespace=archiveNamespace(config.projectId,user.uid,s);
  if(requireCache&&!(await cachedArchiveExists(indexedDB,namespace)))throw Error('Su questo dispositivo non esiste ancora una copia: collega Google Drive.');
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
      rememberDriveSession(user,s);
      engine=new ArchiveSync({drive,store,codec:window.QuadraData,settings:s,guard:()=>current(user,stamp)});
      if(connect){
        const result=await sync('startup');
        if(result.status!=='synced'&&!(await ask('Sincronizzazione non completata',statuses[result.status]||statusText,[['Riprova configurazione',false],['Apri solo copia locale',true]])))throw Error('Apertura annullata. Nessun archivio Drive sovrascritto.');
      }else{
        setStatus(driveConnected()?'Archivio aperto. Connessione Drive ripristinata.':'Cartelle Drive memorizzate. Copia locale attiva; premi Collega Drive per sincronizzare.');
        if(driveConnected()&&s.auto)await sync('resume');
      }
    }else if(s.mode==='folder'){
      engine=null;
      const handles=pair||await store.read('folder-handles');
      await checkHandles(handles);
      if(pair){await store.write('folder-handles',handles);if(archive){const restored=await window.QuadraData.restore(archive,archive.name);const record=await store.current();await store.checkpoint();await store.replace(restored,record.revision);}}
      folderEngine=new FolderArchive({pair:handles,store,codec:window.QuadraData,guard:()=>current(user,stamp)});
      setStatus('Archivio locale con cartelle selezionate.');
    }else{engine=null;setStatus('Archivio locale');}
    if(!current(user,stamp))throw Error('Sessione cambiata');
    savePreference(localStorage,config.projectId,user.uid,s);
    const familyAdded=await familyWizard(user,stamp);
    if(!current(user,stamp))return;
    installControls(user,s);
    opened=true;
    if(familyAdded)location.hash='overview';
    await scriptLoad('/app.js');
    if(folderEngine)void flushFolder();
    else if(engine&&driveConnected()&&s.auto){if(familyAdded)schedule();else void sync('auto');}
  }catch(e){fatal(e);}
}
function fatal(e){
  clearTimeout(timer);clearInterval(interval);drive.clear();epoch++;opened=false;
  root.innerHTML=baseHTML('QUADRA','Impossibile aprire l’archivio','<p>Le copie esistenti sono conservate. Riprova senza cancellare i dati del browser.</p><div class="welcome-actions"><button class="btn primary" data-retry>Riprova</button><button class="btn" data-logout>Esci</button></div>');
  failure(e);button('retry',()=>location.reload());button('logout',async()=>{await logout();location.reload();});
}
async function accountReady(user){
  activeUser=user;uid=user.uid;
  if(!user.emailVerified){verify(user);return;}
  longEnabled=await longDrive.enabled();
  if(auth.currentUser?.uid!==user.uid)return;
  const s=readPreference(localStorage,config.projectId,user.uid);
  const key=preferenceKey(config.projectId,user.uid)+':configure',reconfigure=sessionStorage.getItem(key)==='1';sessionStorage.removeItem(key);
  const explicit=freshLogin;freshLogin=false;
  if(reconfigure||!s)chooseStorage(user,s);else await resume(user,s,{freshLogin:explicit});
}
if('serviceWorker'in navigator)navigator.serviceWorker.register(path+'/sw.js',{scope:path+'/'}).then(reg=>{
  const notice=()=>{if(!reg.waiting)return;let el=document.getElementById('quadra-update-notice');if(!el){el=document.createElement('aside');el.id='quadra-update-notice';el.className='quadra-update-notice';document.body.append(el);}el.textContent='Aggiornamento disponibile. Salva il lavoro, chiudi tutte le finestre di Quadra e riapri l’app.';};
  notice();reg.addEventListener('updatefound',()=>{reg.installing?.addEventListener('statechange',notice);});
  window.addEventListener('focus',()=>void reg.update().catch(()=>{}));
}).catch(()=>{});
auth.authStateReady().then(async()=>{
  if(mode==='redirect'){try{if(await getRedirectResult(auth))freshLogin=true;}catch(e){redirectError=e;}}

  onAuthStateChanged(auth,async user=>{
    if(opened||window.QuadraAccountNamespace){if(!user||user.uid!==uid){epoch++;clearTimeout(timer);clearInterval(interval);drive.clear();clearDriveSessions(sessionStorage);root.replaceChildren();location.reload();}return;}
    if(!user){epoch++;login();return;}
    if(uid&&uid!==user.uid){epoch++;drive.clear();clearDriveSessions(sessionStorage);localStorage.setItem('quadra-drive-logout-v1','1');}
    try{await accountReady(user);}catch(e){fatal(e);}
  });
}).catch(fatal);
