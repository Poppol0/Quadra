import {initializeApp} from 'firebase/app';
import {getAuth,setPersistence,browserLocalPersistence,browserSessionPersistence,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,GoogleAuthProvider,signInWithPopup,signInWithRedirect,getRedirectResult,sendEmailVerification,sendPasswordResetEmail,reload,signOut} from 'firebase/auth';
import {Drive} from './drive.mjs';
import {automaticFolders} from './onboarding.mjs';
import {createLongDriveClient} from './long-drive.mjs';
import {cachedArchiveExists} from './resume.mjs';
import {renderAccountPanel} from './account-panel.mjs';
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
let queue=Promise.resolve(),timer=null,interval=null,dirty=false,syncBusy=false,autoQueued=false,statusText='Non sincronizzato',activeUser=null;
const errText=authError;
let redirectError=null,freshLogin=false;
const longDrive=createLongDriveClient(window.fetch.bind(window));
const rememberKey='quadra-remember-device-v1',setupKey='quadra-drive-setup-v1';
const rememberDevice=()=>localStorage.getItem(rememberKey)!=='0';
let renewal=null,renewAfter=0,longConnected=false,longEnabled=false;
const callbackResult=new URL(location.href).searchParams.get('drive');
if(callbackResult){const u=new URL(location.href);u.searchParams.delete('drive');history.replaceState(null,'',u.href);}
async function logout(){sessionStorage.removeItem(setupKey);drive.clear();clearDriveSessions(sessionStorage);localStorage.setItem('quadra-drive-logout-v1','1');await longDrive.forget();await signOut(auth);}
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
    const target=e?.submitter||e?.currentTarget;
    if(target?.tagName==='BUTTON')target.setAttribute('aria-busy','true');
    const controls=[...root.querySelectorAll('button,input,select')].filter(el=>!el.disabled);
    controls.forEach(el=>el.disabled=true);
    try{await fn(e);}catch(err){failure(err);}finally{loading=false;target?.removeAttribute?.('aria-busy');controls.forEach(el=>{if(el.isConnected)el.disabled=false;});}
  };
}
function login(){
  freshLogin=true;
  opened=false;uid=null;activeUser=null;drive.clear();clearDriveSessions(sessionStorage);
  root.innerHTML=baseHTML('PASSAGGIO 1 DI 3','Accedi al tuo spazio',
    '<p>Accedi con Google oppure con email e password. Poi scegli dove conservare i tuoi conti.</p><form class="welcome-actions" id="account-login"><label>Email<input name="email" type="email" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><label class="account-check"><input type="checkbox" name="remember" checked> Rimani connesso su questo dispositivo</label><button type="submit" class="btn primary">Accedi</button><button type="button" class="btn" data-create>Crea account</button><button type="button" class="btn ghost" data-reset>Recupera password</button><div class="welcome-divider">oppure</div><button type="button" class="btn" data-google>Continua con Google</button></form><p class="welcome-note">Quadra è in collaudo. Utilizza solo dati fittizi.</p>');
  const form=root.querySelector('form'),email=()=>form.elements.email.value.trim(),password=()=>form.elements.password.value;
  form.onsubmit=e=>{e.preventDefault();void busyUI(async()=>{await setRemember(form.elements.remember.checked);await signInWithEmailAndPassword(auth,email(),password());})(e);};
  button('create',()=>{if(!loading)register(email(),form.elements.remember.checked);});
  button('reset',busyUI(async()=>{
    if(!email()||!email().includes('@'))throw Error('Inserisci un indirizzo email valido');
    await sendPasswordResetEmail(auth,email());message('Se l’account esiste, riceverai le istruzioni per reimpostare la password.');
  }));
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
    '<p>Scegli come conservare il tuo archivio e se hai già dati da recuperare.</p><form class="welcome-actions" id="storage-choice"><label>Archiviazione<select name="storage"><option value="drive">Google Drive</option><option value="local">Browser (solo questo dispositivo)</option><option value="db" disabled>Database cloud — non ancora disponibile</option></select></label><label>Dati da recuperare<select name="existing"><option value="yes">Sì, ho già dati</option><option value="no">No, inizio da zero</option></select></label><p data-storage-note class="welcome-note"></p><button type="submit" class="btn primary">Continua</button><button type="button" class="btn ghost" data-advanced>Configurazione avanzata</button><button type="button" class="btn ghost" data-logout>Esci</button></form>');
  const form=root.querySelector('form'),note=root.querySelector('[data-storage-note]');
  form.elements.storage.value=old?.mode==='local'?'local':'drive';
  form.elements.existing.value=old?'yes':'no';
  function describe(){note.textContent=form.elements.storage.value==='drive'?'Quadra cercherà le cartelle dati e backup. Google può chiederti il consenso; solo se le cartelle non sono identificabili servirà una selezione manuale.':'I dati restano nel browser. Puoi recuperare un backup ZIP o iniziare un archivio nuovo.';}
  form.onchange=describe;describe();
  form.onsubmit=e=>{e.preventDefault();void busyUI(async()=>{
    const recover=form.elements.existing.value==='yes';
    if(form.elements.storage.value==='local'){await localSetup(user,old,recover);return;}
    if(form.elements.storage.value==='drive'){await driveSetup(user,old,recover);return;}
    throw Error('Database cloud non ancora disponibile.');
  })(e);};
  button('advanced',()=>{if(!loading)advancedStorage(user,old);});
  button('logout',busyUI(()=>logout()));
}
function advancedStorage(user,old){
  root.innerHTML=baseHTML('CONFIGURAZIONE AVANZATA','Configura un archivio',
    '<p>Usa questa schermata solo per scegliere cartelle personalizzate o autorizzare file Drive che Quadra non riesce a individuare.</p><div class="welcome-actions"><button class="btn" data-drive>Seleziona cartelle Google Drive</button><button class="btn" data-folder>Scegli cartelle del dispositivo</button><button class="btn ghost" data-back>Indietro</button></div>');
  button('drive',()=>void folderWizard(user,old));
  button('folder',()=>folderLocalWizard(user,old)).disabled=!supportsFolders();
  button('back',()=>chooseStorage(user,old));
}
async function localSetup(user,old,recover){
  const stamp=epoch,s={mode:'local'},cached=await cachedArchiveExists(indexedDB,archiveNamespace(config.projectId,user.uid,s)).catch(()=>false);
  if(!current(user,stamp))return;
  if(!recover){
    if(cached){if(!(await ask('Archivio già presente','In questo browser esiste già una copia. Aprila senza cancellare i dati.',[['Indietro',false],['Apri archivio',true]])))return;}
    await openArchive(user,s,{connect:false});return;
  }
  root.innerHTML=baseHTML('RECUPERA DATI','Recupera il tuo archivio',
    '<p>Scegli un backup ZIP di Quadra oppure apri i dati già presenti nel browser.</p><form class="welcome-actions"><label>Backup ZIP<input type="file" name="archive" accept=".zip,application/zip"></label><button class="btn primary" type="submit">Recupera backup</button><button type="button" class="btn" data-existing>Usa dati del browser</button><button type="button" class="btn ghost" data-back>Indietro</button></form>');
  const form=root.querySelector('form');
  form.onsubmit=e=>{e.preventDefault();void busyUI(async()=>{
    const archive=form.elements.archive.files[0];if(!archive)throw Error('Seleziona un backup ZIP.');
    if(cached&&!(await ask('Ripristinare il backup?','La copia precedente sarà conservata per il recupero.',[['Annulla',false],['Ripristina',true]])))return;
    await openArchive(user,s,{connect:false,archive});
  })(e);};
  button('existing',busyUI(()=>openArchive(user,s,{connect:false,requireCache:true}))).disabled=!cached;
  button('back',()=>{if(!loading)chooseStorage(user,old);});
}
async function driveSetup(user,old,recover,{callback=false}={}){
  const stamp=epoch;
  if(!callback&&longEnabled){
    sessionStorage.setItem(setupKey,JSON.stringify({uid:user.uid,recover,at:Date.now()}));
    const url=await longDrive.beginSetup(user,rememberDevice());
    if(current(user,stamp))location.assign(url);
    return;
  }
  root.innerHTML=baseHTML('GOOGLE DRIVE','Collega il tuo archivio',
    '<p>Quadra individua automaticamente le cartelle dati e backup che può utilizzare.</p><div class="welcome-actions"><button class="btn primary" data-auto-drive disabled>Collega e cerca cartelle</button><p data-discovery role="status" aria-live="polite"></p><button class="btn ghost" data-advanced>Configurazione avanzata</button><button class="btn ghost" data-back>Indietro</button></div>');
  const discovery=root.querySelector('[data-discovery]'),connect=root.querySelector('[data-auto-drive]');
  const discover=async()=>{
    if(!current(user,stamp))return;
    discovery.textContent='Ricerca delle cartelle in corso…';connect.setAttribute('aria-busy','true');connect.disabled=true;
    try{
      const pair=await automaticFolders(drive,old,recover,()=>current(user,stamp));
      if(!current(user,stamp))return;
      const s=validSettings({mode:'drive',account:drive.identity.permissionId,accountEmail:drive.identity.emailAddress,...pair,auto:true});
      const graph=await drive.graph(s.data.id);
      if(!current(user,stamp))return;
      if(recover&&graph.heads.length!==1)throw Error('Nessun archivio univoco recuperabile. Usa la configurazione avanzata per autorizzare o verificare i file.');
      if(!recover&&graph.heads.length)throw Error('La cartella contiene già dati. Nessun archivio è stato sovrascritto.');
      const cached=await cachedArchiveExists(indexedDB,archiveNamespace(config.projectId,user.uid,s)).catch(()=>false);
      discovery.textContent='Dati: '+s.data.name+' · Backup: '+s.backup.name;
      await openArchive(user,s,{connect:true,connectMode:cached?'startup':recover?'recover':'initialize',strict:true});
    }finally{if(connect.isConnected){connect.removeAttribute('aria-busy');connect.disabled=false;}}
  };
  button('advanced',()=>{if(!loading)advancedStorage(user,old);});
  button('back',()=>{if(!loading)chooseStorage(user,old);});
  button('auto-drive',busyUI(async()=>{
    await drive.authorize({guard:()=>current(user,stamp)});await discover();
  }));
  if(callback){
    connect.setAttribute('aria-busy','true');discovery.textContent='Verifica autorizzazione Google Drive…';
    try{
      const record=await longDrive.renewSetup(user);
      if(!record||!await drive.restore(record,{account:record.account},()=>current(user,stamp)))throw Error('Autorizzazione non disponibile. Riprova il collegamento.');
      localStorage.removeItem('quadra-drive-logout-v1');longConnected=true;await discover();
    }catch(e){failure(e);}finally{connect.removeAttribute('aria-busy');}
  }
  if(connect.isConnected){
    connect.setAttribute('aria-busy','true');
    try{await drive.prepareToken();if(current(user,stamp)&&connect.isConnected)connect.disabled=false;}catch(e){failure(e);}finally{connect.removeAttribute('aria-busy');}
  }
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
  if(cached||callbackResult==='linked'||!freshLogin){
    if(callbackResult==='linked'){localStorage.removeItem('quadra-drive-logout-v1');renewAfter=0;}
    const connected=await restoreDriveSession(user,s,stamp);
    if(!current(user,stamp))return;
    if(cached||connected){await openArchive(user,s,{connect:!cached,requireCache:cached,connectMode:cached?'startup':'recover',strict:!cached});return;}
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
    await openArchive(user,{...s,accountEmail:identity.emailAddress||s.accountEmail},{connect:true,connectMode:cached?'startup':'recover',strict:!cached});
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
  if(kind==='rolling-choice')return ask('Sono disponibili due copie','Le modifiche non possono essere unite automaticamente. Puoi conservare la copia locale ed esportarla, oppure recuperare Drive mantenendo una copia di recupero sul dispositivo. Nessuna sovrascrittura automatica.',[['Conserva copia locale',null],['Usa Drive','pull']]);
  if(kind==='choice')return ask('Sono disponibili due copie','Le copie sono diverse. Usare Drive conserva una copia di recupero locale. Usare i dati locali crea una nuova revisione su Drive senza cancellare la precedente. Controlla i dati prima di scegliere.',[['Annulla',null],['Usa Drive','pull'],['Pubblica copia locale','push']]);
  return ask('Aggiornare dalla copia Drive?','Salva o annulla eventuali modifiche non ancora confermate. La copia locale precedente viene conservata per il recupero.',[['Annulla',false],['Aggiorna',true]]);
}
const statuses={'write-busy':'Un altro dispositivo sta aggiornando Drive, oppure un precedente invio non è concluso. Le modifiche locali sono conservate. Riprova Sincronizza.',synced:'Sincronizzato',multiple:'Conflitto: più revisioni su Drive. Nessuna copia è stata eliminata. Esporta i dati e verifica le revisioni.',missing:'Archivio o revisione non più visibile. Nessun dato sovrascritto.',choice:'Copie diverse: premi Sincronizza per scegliere esplicitamente.',new:'Archivio Drive non inizializzato: premi Sincronizza per confermare.', 'remote-pending':'Aggiornamento in attesa: chiudi eventuali finestre di modifica o premi Sincronizza.', 'local-pending':'Modifiche locali in attesa di invio.'};
const driveConnected=()=>!!(activeSettings?.mode==='drive'&&drive.valid()&&drive.identity?.permissionId===activeSettings.account);
function refreshIndicators(){
  for(const n of document.querySelectorAll('[data-account-status]'))if(n.textContent!==statusText)n.textContent=statusText;
  for(const n of document.querySelectorAll('[data-account-drive],[data-account-sync]')){
    if(n.getAttribute('aria-busy')!==String(syncBusy))n.setAttribute('aria-busy',String(syncBusy));
    if(n.textContent!=='Sincronizza')n.textContent='Sincronizza';
    const title=driveConnected()?statusText:'Sincronizza: rinnova il collegamento Drive se necessario. '+statusText;
    if(n.title!==title)n.title=title;
  }
}
function setStatus(text){statusText=text;refreshIndicators();}
const statusObserver=new MutationObserver(()=>{refreshIndicators();if(dirty&&!timer&&!autoQueued&&!document.querySelector('.modal-backdrop'))armSync();});
function serial(fn){const next=queue.catch(()=>{}).then(fn);queue=next.catch(()=>{});return next;}
function sync(mode='manual'){
  return serial(async()=>{
    if(!engine)return {status:'local'};
    if(mode==='auto'&&document.querySelector('.modal-backdrop'))return {status:'remote-pending'};
    syncBusy=true;refreshIndicators();
    try{
    if(!driveConnected()&&!(activeSettings?.mode==='drive'&&await restoreDriveSession(activeUser,activeSettings,epoch))){setStatus('Cartelle Drive memorizzate. Copia locale attiva; premi Sincronizza per ricollegarti.');return {status:'offline'};}
    setStatus('Sincronizzazione in corso…');
      const result=await engine.sync(mode,confirmation);
      setStatus(result.merged?'Sincronizzato: movimenti indipendenti unificati.':statuses[result.status]||result.status);
      if(result.pulled&&!['startup','resume','initialize','recover'].includes(mode))await window.QuadraOnlineReload?.();
      if(result.status==='synced'&&activeSettings.auto&&!['startup','resume','initialize','recover'].includes(mode)){
        try{await engine.backup({automatic:true});}catch(e){setStatus('Dati sincronizzati; backup non riuscito: '+errText(e));}
      }
      if(result.status==='local-pending')schedule();
      return result;
    }catch(e){setStatus('Dati locali conservati. '+errText(e));if(['startup','initialize','recover'].includes(mode))throw e;return {status:'error'};}finally{syncBusy=false;refreshIndicators();}
  });
}
// A committed mutation requests a sync; never periodically poll Drive.
// A short debounce coalesces related writes (e.g. transaction plus receipt).
function requestAuto(){
  if(!opened||!engine||!activeSettings?.auto||!navigator.onLine||autoQueued||document.querySelector('.modal-backdrop'))return;
  autoQueued=true;dirty=false;
  void sync('auto').finally(()=>{autoQueued=false;if(dirty)armSync();});
}
function armSync(){
  clearTimeout(timer);
  if(!opened||autoQueued||!navigator.onLine||document.querySelector('.modal-backdrop'))return;
  timer=setTimeout(()=>{timer=null;requestAuto();},350);
}
function schedule(){
  if(folderEngine){clearTimeout(timer);timer=setTimeout(()=>{void flushFolder();},350);setStatus('Dati salvati nel browser; copia in cartella in attesa.');return;}
  if(!engine||!activeSettings.auto)return;
  dirty=true;setStatus('Modifiche salvate sul dispositivo; sincronizzazione in attesa.');armSync();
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
  window.QuadraDrive={startup:async()=>{},controls:()=>s.mode==='drive'?'<button type="button" class="btn sm" data-account-drive>Sincronizza</button>':''};
  window.QuadraLocalFolder={...window.QuadraLocalFolder,persist:async()=>{schedule();},controls:()=>renderAccountPanel(user,s,statusText)};
  window.QuadraAccountStorage=()=>({data_dir:s.mode==='drive'?'Google Drive / '+s.data.name+' (copia locale su questo dispositivo)':s.mode==='folder'?s.dataName+' (copia locale nel browser)':'Archivio privato del browser',backup_dir:s.mode==='drive'?'Google Drive / '+s.backup.name:s.mode==='folder'?s.backupName:'Download sul dispositivo',directory_picker_available:false,data_dir_locked:true});
  window.QuadraDriveBackup=s.mode==='drive'?()=>serial(async()=>{check();const file=await engine.backup();setStatus('Backup Drive verificato: '+file.name);return file.name;}):s.mode==='folder'?()=>serial(async()=>{check();const name=await folderEngine.snapshot('backup');setStatus('Backup verificato: '+name);return name;}):null;
  statusObserver.observe(root,{childList:true,subtree:true});
  let handling=false;
  document.addEventListener('click',async e=>{
    const el=e.target.closest('button');if(!el||handling)return;
    let cmd=['connect','keep','sync','backup','config','logout','permitdata','permitbackup','foldercopy'].find(k=>el.hasAttribute('data-account-'+k));
    if(el.hasAttribute('data-account-drive'))cmd=driveConnected()?'sync':'connect';
    if(!cmd)return;
    if(syncBusy&&(cmd==='sync'||cmd==='connect'))return;
    handling=true;el.disabled=true;el.setAttribute('aria-busy','true');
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
        if(!(longEnabled&&rememberDevice())&&!drive.tokenReady){await drive.prepareToken();notify('Premi di nuovo Sincronizza per autorizzare.');return;}
        if(document.querySelector('.modal-backdrop'))throw Error('Chiudi prima le finestre di modifica.');
        const identity=await connectRemembered(user,activeSettings,epoch);
        if(!identity||!opened||auth.currentUser?.uid!==user.uid)return;
        activeSettings=savePreference(localStorage,config.projectId,user.uid,{...activeSettings,accountEmail:identity.emailAddress||activeSettings.accountEmail});
        rememberDriveSession(user,activeSettings);
        setStatus('Google Drive collegato.');
        await sync();
      }else if(cmd==='sync'){
        if(!driveConnected()&&!(await restoreDriveSession(user,activeSettings,epoch))){notify('Premi Sincronizza nella barra in alto o Rinnova accesso Drive.',true);return;}
        if(document.querySelector('.modal-backdrop'))throw Error('Chiudi prima le finestre di modifica.');
        await sync();
      }else if(cmd==='backup'){await window.QuadraDriveBackup();notify('Backup Drive completato.');}
      else if(cmd==='config'||cmd==='logout'){
        if(!(await ask(cmd==='logout'?'Uscire da Quadra?':'Configurare un altro archivio?','Esporta un backup e controlla la sincronizzazione prima di cambiare archivio. I dati locali precedenti restano sul dispositivo.',[['Annulla',false],['Continua',true]])))return;
        clearTimeout(timer);timer=null;clearInterval(interval);await queue;drive.clear();
        if(cmd==='logout'){clearDriveSessions(sessionStorage);await logout();}
        else sessionStorage.setItem(preferenceKey(config.projectId,user.uid)+':configure','1');
        location.reload();
      }
    }catch(e){notify(errText(e),true);setStatus(errText(e));}finally{handling=false;if(el.isConnected){el.disabled=false;el.removeAttribute('aria-busy');}refreshIndicators();}
  });
  window.addEventListener('online',()=>{if(s.auto){if(folderEngine)void flushFolder();else requestAuto();}});
  window.addEventListener('offline',()=>setStatus('Offline: le modifiche restano sul dispositivo.'));
  if(s.mode==='drive'){
    const refreshConnection=()=>{
      if(document.visibilityState!=='visible')return;
      if(s.auto)requestAuto();
      else if(!driveConnected())refreshIndicators();
    };
    window.addEventListener('focus',refreshConnection);
    document.addEventListener('visibilitychange',refreshConnection);
    if(!drive.tokenReady&&navigator.onLine)void drive.prepareToken().catch(()=>{});
  }
}
async function openArchive(user,raw,{connect,requireCache=false,pair=null,archive=null,connectMode='startup',strict=false}){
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
      engine=new ArchiveSync({drive,store,codec:window.QuadraData,settings:s,guard:()=>current(user,stamp),canApply:()=>!document.querySelector('.modal-backdrop')});
      if(connect){
        const result=await sync(connectMode);
        if(strict&&result.status!=='synced')throw Error('Archivio non aperto: '+(statuses[result.status]||statusText));
        if(result.status!=='synced'&&!(await ask('Sincronizzazione non completata',statuses[result.status]||statusText,[['Riprova configurazione',false],['Apri solo copia locale',true]])))throw Error('Apertura annullata. Nessun archivio Drive sovrascritto.');
      }else{
        setStatus(driveConnected()?'Archivio aperto. Connessione Drive ripristinata.':'Cartelle Drive memorizzate. Copia locale attiva; premi Sincronizza per ricollegarti.');
        if(driveConnected()&&s.auto)await sync('resume');
      }
    }else if(s.mode==='folder'){
      engine=null;
      const handles=pair||await store.read('folder-handles');
      await checkHandles(handles);
      if(pair){await store.write('folder-handles',handles);if(archive){const restored=await window.QuadraData.restore(archive,archive.name);const record=await store.current();await store.checkpoint();await store.replace(restored,record.revision);}}
      folderEngine=new FolderArchive({pair:handles,store,codec:window.QuadraData,guard:()=>current(user,stamp)});
      setStatus('Archivio locale con cartelle selezionate.');
    }else{engine=null;if(archive){const restored=await window.QuadraData.restore(archive,archive.name);const record=await store.current();await store.checkpoint();await store.replace(restored,record.revision);}setStatus('Dati salvati nel browser');}
    if(!current(user,stamp))throw Error('Sessione cambiata');
    savePreference(localStorage,config.projectId,user.uid,s);
    const familyAdded=await familyWizard(user,stamp);
    if(!current(user,stamp))return;
    installControls(user,s);
    opened=true;
    if(familyAdded)location.hash='overview';
    await scriptLoad('/app.js');
    if(folderEngine)void flushFolder();
    else if(engine&&s.auto){if(familyAdded)schedule();else requestAuto();}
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
  let setup=null;try{setup=JSON.parse(sessionStorage.getItem(setupKey)||'null');}catch(_){}
  sessionStorage.removeItem(setupKey);
  if(callbackResult==='linked'&&setup?.uid===user.uid&&typeof setup.recover==='boolean'&&Date.now()-setup.at<15*60*1000){await driveSetup(user,s,setup.recover,{callback:true});return;}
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
