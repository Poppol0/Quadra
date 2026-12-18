import releaseInfo from './release-notes.json' with {type:'json'};
import {googleCode} from './google-code.mjs';
import {restoreAttachmentSession} from './attachment-session.mjs';
import {installCalendar} from './calendar-ui.mjs';
import {initializeApp} from 'firebase/app';
import {getFirestore} from 'firebase/firestore';
import {cloudAccess} from './cloud-access.mjs';
import {verifyCloudFolder} from './cloud-folder-setup.mjs';
import {CloudArchive} from './cloud-archive.mjs';
import {CloudSync} from './cloud-sync.mjs';
import {installPwaUpdates} from './pwa-updates.mjs';
import {resetQuadraDevice} from './reset-device.mjs';
import {CloudAttachmentDirectory,CloudAttachments} from './cloud-attachment.mjs';
import {cloudDocuments,portableState} from './cloud-attachment-model.mjs';
import {CloudBackupCoordinator} from './cloud-backup-coordinator.mjs';
import {CloudBackupDrive} from './cloud-backup-drive.mjs';
import {CloudBackup} from './cloud-backup.mjs';
import {backupDay} from './cloud-backup-model.mjs';
import {splitCloud,diffCloud} from './cloud-model.mjs';
import {getAuth,setPersistence,browserLocalPersistence,browserSessionPersistence,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,GoogleAuthProvider,signInWithPopup,signInWithRedirect,getRedirectResult,sendEmailVerification,sendPasswordResetEmail,reload,signOut} from 'firebase/auth';
import {Drive} from './drive.mjs';
import {readDraft,writeDraft,driveArchiveAction,localArchiveAction,activeMembers,rememberedMember,profileKey,stepProgress} from './onboarding-flow.mjs';
import {createLongDriveClient} from './long-drive.mjs';
import {cachedArchiveExists} from './resume.mjs';
import {installSettings} from './settings-layout.mjs';
import {renderAccountPanel} from './account-panel.mjs';
import {readDriveSession,saveDriveSession,removeDriveSession,clearDriveSessions,resumeAction} from './tab-session.mjs';
import {googleMode,googleAuthConfig,authError,PRODUCTION_HOST} from './auth-flow.mjs';
import {ArchiveSync} from './sync.mjs';
import {needsFamily,makeMembers} from './family.mjs';
import {supportsFolders,checkHandles,archivesIn,FolderArchive} from './folder.mjs';
import {validSettings,archiveNamespace,readPreference,savePreference,preferenceKey} from './settings.mjs';

const config=__QUADRA_FIREBASE__,driveConfig=__QUADRA_DRIVE__,scripts=__QUADRA_SCRIPTS__,path=__QUADRA_PATH__;
const mode=googleMode({protocol:location.protocol,hostname:location.hostname,search:location.search,userAgent:navigator.userAgent,platform:navigator.platform,maxTouchPoints:navigator.maxTouchPoints});
const firebaseApp=initializeApp(googleAuthConfig(config,mode));
const auth=getAuth(firebaseApp),root=document.getElementById('app'),drive=new Drive(driveConfig);
// Cloud pilot is only exposed by the isolated Beta build.
const cloudPilot=path==='/beta'||__QUADRA_RELEASE__;
let cloudSession=null,cloudUnwatch=null;
const backupDrive=new Drive(driveConfig),attachmentDrive=new Drive(driveConfig);
let cloudFilesConfig=null,cloudFilesDirectory=null;
let cloudFilesView={status:'Collega Google Drive per gli allegati.',folderName:'',historyStatus:''};
let cloudBackupConfig=null,cloudBackupCoordinator=null,cloudBackupPromise=null,cloudBackupLastDay=null,cloudBackupAttemptDay=null;
let cloudBackupView={status:'Configura una cartella privata per il backup.',folderName:'',quota:''};
let uid=null,epoch=0,opened=false,loading=false,configuring=false,activeSettings=null,engine=null,store=null,folderEngine=null;
let queue=Promise.resolve(),timer=null,interval=null,dirty=false,syncBusy=false,autoQueued=false,statusText='Non sincronizzato',activeUser=null;
let pendingSerial=0,handlingAccount=false,pendingDocument=0,pwaUpdates=null;
const errText=authError;
let redirectError=null,freshLogin=false;
const longDrive=createLongDriveClient(window.fetch.bind(window));
const rememberKey='quadra-remember-device-v1',setupKey='quadra-drive-setup-v1';
const rememberDevice=()=>localStorage.getItem(rememberKey)!=='0';
let renewal=null,renewAfter=0,longConnected=false,longEnabled=false,activeProfile=null;
let resetOwner=false,resetInProgress=false;
const callbackResult=new URL(location.href).searchParams.get('drive');
if(callbackResult){const u=new URL(location.href);u.searchParams.delete('drive');history.replaceState(null,'',u.href);}
async function logout(){if(auth.currentUser)writeDraft(localStorage,config.projectId,auth.currentUser.uid,null);sessionStorage.removeItem(setupKey);drive.clear();backupDrive.clear();attachmentDrive.clear();clearDriveSessions(sessionStorage);localStorage.setItem('quadra-drive-logout-v1','1');await longDrive.forget();await signOut(auth);}
async function setRemember(remember){localStorage.setItem(rememberKey,remember?'1':'0');await setPersistence(auth,remember?browserLocalPersistence:browserSessionPersistence);if(!remember)await longDrive.forget();}
const current=(user,stamp)=>auth.currentUser?.uid===user.uid&&epoch===stamp;
const check=()=>{if(!opened||!activeUser||auth.currentUser?.uid!==activeUser.uid)throw Error('Sessione terminata');};
const notify=(message,error=false)=>typeof window.toast==='function'?window.toast(message,error):console.info(message);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const baseHTML=(step,title,body)=>{
  const n=stepProgress(step);
  return '<main class="online-welcome q-entry"><section class="welcome-card'+(n?' q-setup':' q-return')+'" aria-labelledby="q-entry-title">'+
    '<header class="q-rail"><div class="welcome-brand"><img src="'+path+'/icon-192.png" width="44" height="44" alt=""><span>Quadra<small>I conti di casa, in ordine.</small></span></div>'+
    (n?progressHTML(step):'')+'</header>'+
    '<div class="q-stage">'+(n?'':'<p class="eyebrow">'+step+'</p>')+
    '<div class="welcome-copy"><h1 id="q-entry-title">'+title+'</h1></div>'+body+
    '<p class="welcome-error" data-account-message role="status" aria-live="polite"></p>'+
    '<footer class="q-legal"><span>Quadra '+esc(releaseInfo.version)+'</span><a href="/informazioni/privacy.html" target="_blank" rel="noopener">Privacy</a><a href="/informazioni/termini.html" target="_blank" rel="noopener">Condizioni d’uso</a></footer></div></section></main>';
};
function progressHTML(step){
  const n=stepProgress(step);if(!n)return '';
  const labels=['Accesso','Salvataggio','Archivio','Famiglia'];
  return '<div class="q-path"><span class="setup-sr">'+step+'</span><ol aria-label="Configurazione Quadra">'+labels.map((label,i)=>
   '<li'+(i+1===n?' aria-current="step"':i+1<n?' class="q-done"':'')+'><span aria-hidden="true">'+(i+1<n?'✓':i+1)+'</span>'+label+'</li>').join('')+'</ol></div>';
}
const draftFor=user=>readDraft(localStorage,config.projectId,user.uid);
const saveDraft=(user,value)=>writeDraft(localStorage,config.projectId,user.uid,value);
function rememberProfile(member){
  activeProfile=member;
  window.QuadraActiveMemberId=member.id;
  localStorage.setItem(profileKey(window.QuadraAccountNamespace),member.id);
}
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
  root.innerHTML=baseHTML('PASSAGGIO 1 DI 4','Accedi al tuo spazio',
    '<form class="welcome-actions" id="account-login">'+
    '<button type="button" class="btn q-google" data-google>Continua con Google</button><div class="welcome-divider">oppure usa la tua email</div>'+
    '<label>Email<input name="email" type="email" placeholder="nome@esempio.it" autocomplete="username" required></label>'+
    '<label>Password<input name="password" type="password" autocomplete="current-password" required></label>'+
    '<label class="account-check"><input type="checkbox" name="remember" checked> Rimani connesso su questo dispositivo</label>'+
    '<button type="submit" class="btn primary">Accedi</button>'+
    '<div class="q-links"><button type="button" data-reset>Recupera password</button><button type="button" data-create>Crea account</button></div></form>');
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
  root.innerHTML=baseHTML('PASSAGGIO 1 DI 4','Crea il tuo account',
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
  root.innerHTML=baseHTML('PASSAGGIO 1 DI 4','Verifica la tua email',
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
  const draft=draftFor(user);
  root.innerHTML=baseHTML('PASSAGGIO 2 DI 4','Dove vuoi conservare i dati?',
    '<p>Nel prossimo passaggio cercheremo un archivio esistente nella destinazione scelta.</p><form class="welcome-actions" id="storage-choice"><fieldset class="storage-options"><legend class="setup-sr">Modalità di archiviazione</legend><label class="storage-option"><input type="radio" name="storage" value="drive"><span><strong>Google Drive</strong><small>Accedi ai tuoi conti da più dispositivi.</small></span></label><label class="storage-option"><input type="radio" name="storage" value="local"><span><strong>Browser / dispositivo</strong><small>Conserva i dati sul dispositivo, senza sincronizzazione cloud.</small></span></label>'+(cloudPilot?'<label class="storage-option"><input type="radio" name="storage" value="cloud"><span><strong>Archivio familiare cloud</strong><small>Dati sincronizzati tra i familiari; allegati e backup su Google Drive.</small></span></label>':'<label class="storage-option storage-unavailable"><input type="radio" name="storage" value="db" disabled><span><strong>Database cloud</strong><small>In preparazione</small></span></label>')+'</fieldset><button type="submit" class="btn primary">Continua</button><button type="button" class="btn ghost" data-logout>Esci</button></form>');
  const form=root.querySelector('form');
  const selected=draft?.mode||(old?.mode==='cloud'&&cloudPilot?'cloud':old?.mode==='local'||old?.mode==='folder'?'local':old?.mode==='drive'?'drive':'cloud');
  form.elements.storage.value=selected;
  form.onchange=()=>{const mode=form.elements.storage.value;if(['drive','local',...(cloudPilot?['cloud']:[])].includes(mode))saveDraft(user,{...(draftFor(user)?.mode===mode?draftFor(user):{}),mode,step:2});};
  form.onsubmit=e=>{
    e.preventDefault();if(loading)return;
    const mode=form.elements.storage.value;
    if(!['drive','local',...(cloudPilot?['cloud']:[])].includes(mode))return;
    saveDraft(user,{...(draftFor(user)?.mode===mode?draftFor(user):{}),mode,step:3});
    if(mode==='drive')void folderWizard(user,old);else if(mode==='cloud')void cloudWizard(user,old);else void localSetup(user,old);
  };
  button('logout',busyUI(()=>logout()));
}
async function cloudWizard(user,old=null){
  if(!cloudPilot){chooseStorage(user,old);return;}
  const stamp=epoch,guard=()=>current(user,stamp),api=cloudAccess(getFirestore(firebaseApp),user,guard);
  configuring=true;
  root.innerHTML=baseHTML('PASSAGGIO 3 DI 4','Archivio familiare cloud',
    '<p>Apri uno spazio esistente, creane uno o usa un invito. Gli altri archivi restano separati. Potrai collegare allegati e backup a Google Drive dalle Impostazioni.</p><div class="welcome-actions"><p data-cloud-status role="status">Verifica spazi disponibili…</p><div data-cloud-spaces></div><form data-cloud-create><label>Nome nuovo spazio<input name="label" maxlength="80" required></label><button class="btn primary" type="submit">Crea spazio familiare</button></form><form data-cloud-join><label>Codice invito<input name="invite" autocomplete="off" required maxlength="200"></label><button class="btn" type="submit">Accetta invito</button></form><button class="btn ghost" data-back>Indietro</button><button class="btn ghost" data-logout>Esci</button></div>');
  const list=root.querySelector('[data-cloud-spaces]'),status=root.querySelector('[data-cloud-status]'),create=root.querySelector('[data-cloud-create]'),join=root.querySelector('[data-cloud-join]');
  const open=(id,acceptedInvite=false)=>openArchive(user,{mode:'cloud',spaceId:id},{connect:true,setup:true,strict:true,acceptedInvite});
  async function refresh(){
    if(!guard()||!list.isConnected)return;
    const spaces=await api.read();
    if(!guard()||!list.isConnected)return;
    list.replaceChildren();status.textContent=spaces.length?'Scegli uno spazio autorizzato.':'Non ci sono ancora spazi familiari.';
    create.hidden=false;
    for(const s of spaces){
      const b=document.createElement('button');b.type='button';b.className='btn';b.textContent=s.label+' · '+(s.role==='owner'?'Proprietario':'Collaboratore');b.onclick=busyUI(()=>open(s.id));list.append(b);
    }
  }
  create.onsubmit=e=>{e.preventDefault();void busyUI(async()=>{if(!guard())throw Error('Sessione terminata.');const id=await api.create(create.elements.label.value);await open(id);})(e);};
  join.onsubmit=e=>{e.preventDefault();void busyUI(async()=>{if(!guard())throw Error('Sessione terminata.');const id=await api.accept(join.elements.invite.value);join.elements.invite.value='';await open(id,true);})(e);};
  button('back',()=>{if(!loading)setupBack(user,old,'cloud');});
  button('logout',busyUI(()=>logout()));
  try{await refresh();}catch(e){if(guard()&&list.isConnected){status.textContent='Spazi cloud non disponibili. Verifica le regole Firebase e la connessione.';failure(e);create.hidden=true;join.hidden=true;}}
}
function setupBack(user,old,mode){
  saveDraft(user,{...(draftFor(user)||{}),mode,step:2});chooseStorage(user,old);
}
async function localSetup(user,old,{browserOnly=false}={}){
  if(supportsFolders()&&!browserOnly){folderLocalWizard(user,old);return;}
  const stamp=epoch,s={mode:'local'};
  root.innerHTML=baseHTML('PASSAGGIO 3 DI 4','Configura il tuo archivio',
    '<p>I dati restano nel browser su questo dispositivo e non vengono sincronizzati.</p><div class="welcome-actions"><p data-local-summary role="status">Verifica dei dati presenti…</p><label>Recupera un backup ZIP (facoltativo)<input type="file" data-local-file accept=".zip,application/zip"></label><button class="btn primary" data-local-finish disabled>Verifica archivio…</button><button class="btn ghost" data-back>Indietro</button><button class="btn ghost" data-logout>Esci</button></div><p class="welcome-note">Esporta periodicamente un backup ZIP fuori dal browser. '+(!supportsFolders()?'Questo browser non permette di collegare cartelle locali in modo persistente.':'')+'</p>');
  const file=root.querySelector('[data-local-file]'),finish=root.querySelector('[data-local-finish]'),summary=root.querySelector('[data-local-summary]');
  let cached=false,ready=false;
  const valid=()=>current(user,stamp)&&finish.isConnected;
  const refresh=()=>{
    if(!valid())return;
    const action=localArchiveAction({ready,cached,archive:!!file.files[0]});
    finish.textContent=action==='recover'?'Recupera archivio':action==='open'?'Apri archivio':action==='initialize'?'Genera archivio':'Verifica archivio…';
    finish.disabled=action==='blocked';
    summary.textContent=!ready?'Verifica dei dati presenti…':file.files[0]?'Backup selezionato: '+file.files[0].name:cached?'Archivio esistente rilevato nel browser.':'Nessun archivio rilevato nel browser.';
  };
  file.onchange=refresh;
  button('local-finish',busyUI(async()=>{
    if(!ready||!valid())return;
    const archive=file.files[0]||null;
    if(archive&&cached&&!(await ask('Recuperare il backup?','La copia precedente sarà conservata per il recupero.',[['Annulla',false],['Recupera',true]])))return;
    if(valid())await openArchive(user,s,{connect:false,archive,requireCache:!archive&&cached});
  }));
  button('back',()=>{if(!loading)setupBack(user,old,'local');});
  button('logout',busyUI(()=>logout()));
  finish.setAttribute('aria-busy','true');
  try{cached=await cachedArchiveExists(indexedDB,archiveNamespace(config.projectId,user.uid,s));ready=true;refresh();}catch(e){if(valid())failure(e);}finally{finish.removeAttribute('aria-busy');}
}
async function folderWizard(user,old=null,{callback=false}={}){
  const stamp=epoch;
  let selected={data:null,backup:null},authorized=false,prepared=false,checked=false,graph=null;
  root.innerHTML=baseHTML('PASSAGGIO 3 DI 4','Configura il tuo archivio',
    '<p>Collega Google Drive per cercare le cartelle e l’archivio esistenti. Puoi anche scegliere nuove cartelle.</p><div class="welcome-actions"><button class="btn primary" data-authorize disabled>Collega Google Drive</button><p data-drive-identity role="status"></p><section class="account-folder"><strong>Cartella dati e sincronizzazione</strong><p data-data-name>Nessuna cartella</p><button class="btn" data-pick-data disabled>Scegli cartella</button><button class="btn ghost" data-new-data disabled>Crea Quadra - Dati</button></section><section class="account-folder"><strong>Cartella backup</strong><p data-backup-name>Nessuna cartella</p><button class="btn" data-pick-backup disabled>Scegli cartella</button><button class="btn ghost" data-new-backup disabled>Crea Quadra - Backup</button></section><section class="account-folder"><strong>Archivio</strong><p data-discovery role="status" aria-live="polite">Collega Drive per verificare l’archivio.</p><button class="btn" data-pick-existing disabled>Seleziona un archivio ZIP esistente</button><button class="btn ghost" data-check-archive disabled>Verifica di nuovo</button></section><button class="btn primary" data-finish disabled>Verifica archivio…</button><button class="btn ghost" data-back>Indietro</button><button class="btn ghost" data-logout>Esci</button></div><p class="welcome-note">Sincronizzazione automatica e backup giornaliero. Non inizializzare una cartella che contiene file non ancora autorizzati.</p>');
  const connect=root.querySelector('[data-authorize]'),finish=root.querySelector('[data-finish]'),discovery=root.querySelector('[data-discovery]');
  const valid=()=>current(user,stamp)&&connect.isConnected;
  const action=()=>driveArchiveAction({authorized,pair:selected,graph,checked});
  const ui=()=>{
    if(!valid())return;
    root.querySelector('[data-data-name]').textContent=selected.data?.name||'Nessuna cartella';
    root.querySelector('[data-backup-name]').textContent=selected.backup?.name||'Nessuna cartella';
    connect.textContent=authorized?'Google Drive collegato':'Collega Google Drive';
    connect.disabled=loading||authorized||!prepared;
    for(const el of root.querySelectorAll('[data-pick-data],[data-new-data],[data-pick-backup],[data-new-backup]'))el.disabled=loading||!authorized;
    root.querySelector('[data-pick-existing]').disabled=loading||!authorized||!selected.data;
    root.querySelector('[data-check-archive]').disabled=loading||!authorized||!selected.data||!selected.backup;
    const next=action();
    finish.textContent=next==='recover'?'Sincronizza archivio':next==='initialize'?'Genera archivio':next==='conflict'?'Archivio da verificare':'Verifica archivio…';
    finish.disabled=loading||!['initialize','recover'].includes(next);
    for(const el of root.querySelectorAll('[data-back],[data-logout]'))el.disabled=loading;
  };
  function persist(){
    if(valid()&&authorized)saveDraft(user,{mode:'drive',step:3,account:drive.identity.permissionId,...selected});
  }
  async function inspect(){
    checked=false;graph=null;ui();
    if(!valid()||!authorized||!selected.data||!selected.backup){discovery.textContent='Seleziona entrambe le cartelle per verificare l’archivio.';return;}
    if(selected.data.id===selected.backup.id){discovery.textContent='Scegli due cartelle distinte.';return;}
    discovery.textContent='Ricerca e verifica dell’archivio in corso…';finish.setAttribute('aria-busy','true');
    try{
      const found=await drive.graph(selected.data.id);
      if(!valid())return;graph=found;checked=true;
      discovery.textContent=graph.heads.length===1?'Archivio rilevato: '+graph.heads[0].name+' — pronto per la sincronizzazione.':graph.heads.length===0?'Nessun archivio visibile. Puoi generarlo solo se la cartella è nuova o realmente vuota. Se esiste già, seleziona il file ZIP.':'Sono presenti più revisioni incompatibili. Nessuna sovrascrittura: verifica la cartella.';
    }catch(e){if(valid()){discovery.textContent='Impossibile verificare l’archivio. Seleziona o autorizza i file mancanti.';failure(e);}}
    finally{finish.removeAttribute('aria-busy');ui();}
  }
  async function discover(identity){
    if(!valid())return;
    authorized=true;
    root.querySelector('[data-drive-identity]').textContent='Drive collegato: '+(identity.emailAddress||identity.displayName||'account Google');
    discovery.textContent='Ricerca delle cartelle in corso…';ui();
    const draft=draftFor(user);
    const previous=draft?.account===identity.permissionId?draft:old?.mode==='drive'&&old.account===identity.permissionId?old:null;
    const results=await Promise.all(['data','backup'].map(async kind=>{
      const saved=previous?.[kind];if(saved){try{return await drive.folder(saved.id);}catch(_){/* Missing or unauthorized: require selection. */return null;}}
      const candidates=await drive.findFolders(kind==='data'?'Quadra - Dati':'Quadra - Backup');
      return candidates.length===1?drive.folder(candidates[0].id):null;
    }));
    if(!valid())return;
    selected={data:results[0],backup:results[1]};
    if(selected.data?.id===selected.backup?.id)selected.backup=null;
    persist();await inspect();
  }
  const wrap=fn=>async e=>{
    if(loading||!valid())return;
    loading=true;const el=e?.currentTarget;el?.setAttribute('aria-busy','true');message('');ui();
    try{await fn();}catch(error){if(valid())failure(error);}
    finally{loading=false;el?.removeAttribute('aria-busy');ui();}
  };
  button('authorize',wrap(async()=>{
    if(longEnabled){
      sessionStorage.setItem(setupKey,JSON.stringify({uid:user.uid,wizard:2,at:Date.now()}));
      const url=await longDrive.beginSetup(user,rememberDevice());if(valid())location.assign(url);return;
    }
    const identity=await drive.authorize({guard:valid});if(valid())await discover(identity);
  }));
  for(const kind of ['data','backup']){
    button('pick-'+kind,wrap(async()=>{await drive.prepare();const f=await drive.pick('folder');if(f&&valid()){selected[kind]=f;persist();await inspect();}}));
    button('new-'+kind,wrap(async()=>{
      if(selected[kind]&&!(await ask('Creare un’altra cartella?','La cartella precedente resterà invariata.',[['Annulla',false],['Crea',true]])))return;
      if(!valid())return;const f=await drive.createFolder(kind==='data'?'Quadra - Dati':'Quadra - Backup');if(valid()){selected[kind]=f;persist();await inspect();}
    }));
  }
  button('pick-existing',wrap(async()=>{
    await drive.prepare();const file=await drive.pick('zip');if(!file||!valid())return;
    if(!selected.data||!file.parents?.includes(selected.data.id)||!/^Quadra(?:[-_. ].*)?\.zip$/i.test(file.name))throw Error('Seleziona un archivio Quadra contenuto nella cartella Dati.');
    await inspect();
  }));
  button('check-archive',wrap(inspect));
  button('finish',wrap(async()=>{
    const initial=action();
    if(!['initialize','recover'].includes(initial))return;
    if(initial==='initialize'&&!(await confirmation('new')))return;
    if(!valid())return;
    const settings=validSettings({mode:'drive',account:drive.identity.permissionId,accountEmail:drive.identity.emailAddress,...selected,auto:true});
    await drive.folder(settings.data.id);await drive.folder(settings.backup.id);await inspect();
    if(!valid()||action()!==initial)throw Error('L’archivio è cambiato durante la verifica. Controlla e riprova.');
    await openArchive(user,settings,{connect:true,connectMode:initial,strict:true,setup:true});
  }));
  button('back',()=>{if(!loading)setupBack(user,old,'drive');});
  button('logout',wrap(()=>logout()));
  // Restore saved authorization when possible; no popup is initiated without a click.
  loading=true;connect.setAttribute('aria-busy','true');ui();
  try{
    if(callback){
      const record=await longDrive.renewSetup(user);
      if(!record||!await drive.restore(record,{account:record.account},valid))throw Error('Autorizzazione Drive non disponibile. Riprova il collegamento.');
      localStorage.removeItem('quadra-drive-logout-v1');longConnected=true;
    }else if(!drive.valid()&&rememberDevice()){
      const draft=draftFor(user),account=draft?.account||old?.account;
      if(account&&localStorage.getItem('quadra-drive-logout-v1')!=='1'){
        try{const record=await longDrive.renew(user,{account});if(record&&await drive.restore(record,{account},valid))longConnected=true;}catch(_){}
      }
    }
    if(!valid())return;
    if(drive.valid()&&drive.identity)await discover(drive.identity);
    if(!longEnabled)await drive.prepareToken();
    prepared=true;
  }catch(e){if(valid())failure(e);prepared=longEnabled||drive.tokenReady;}
  finally{loading=false;connect.removeAttribute('aria-busy');ui();}
}
function folderLocalWizard(user,old){
  const pair={data:null,backup:null},stamp=epoch;
  let files=[],selectedArchive=null,scanned=false;
  root.innerHTML=baseHTML('PASSAGGIO 3 DI 4','Configura il tuo archivio',
    '<p>Le cartelle locali ricevono copie ZIP verificate. Non c’è sincronizzazione tra dispositivi.</p><div class="welcome-actions"><section class="account-folder"><strong>Cartella dati</strong><p data-local-data>Nessuna</p><button class="btn" data-local-pick-data>Scegli cartella dati</button></section><section class="account-folder"><strong>Cartella backup</strong><p data-local-backup>Nessuna</p><button class="btn" data-local-pick-backup>Scegli cartella backup</button></section><label>Archivio rilevato<select data-local-existing disabled></select></label><p data-local-summary role="status"></p><button class="btn primary" data-local-finish disabled>Verifica archivio…</button><button class="btn ghost" data-browser-only>Usa solo la memoria del browser</button><button class="btn ghost" data-back>Indietro</button><button class="btn ghost" data-logout>Esci</button></div><p class="welcome-note">Nessun file esistente verrà sovrascritto.</p>');
  const list=root.querySelector('[data-local-existing]'),finish=root.querySelector('[data-local-finish]');
  const valid=()=>current(user,stamp)&&finish.isConnected;
  const action=()=>localArchiveAction({ready:scanned&&!!pair.data&&!!pair.backup,existing:files.length>0,archive:!!selectedArchive});
  function ui(){
    if(!valid())return;
    root.querySelector('[data-local-data]').textContent=pair.data?.name||'Nessuna';
    root.querySelector('[data-local-backup]').textContent=pair.backup?.name||'Nessuna';
    list.disabled=loading||!files.length;
    const next=action();
    finish.textContent=next==='recover'?'Recupera archivio':next==='initialize'?'Genera archivio':'Verifica archivio…';
    finish.disabled=loading||next==='blocked';
    for(const el of root.querySelectorAll('[data-local-pick-data],[data-local-pick-backup],[data-back],[data-browser-only],[data-logout]'))el.disabled=loading;
    root.querySelector('[data-local-summary]').textContent=!scanned?'Seleziona la cartella dati.':files.length?'Seleziona lo ZIP da recuperare.':'Nessun archivio Quadra rilevato.';
  }
  function populate(){
    list.replaceChildren();const first=document.createElement('option');first.value='';first.textContent=files.length?'Seleziona lo ZIP da recuperare':'Nessun archivio esistente';list.append(first);
    for(const [i,f] of files.entries()){const option=document.createElement('option');option.value=String(i);option.textContent=f.name;list.append(option);}
    if(files.length===1){list.value='0';selectedArchive=files[0];}else selectedArchive=null;
  }
  const wrap=fn=>async e=>{
    if(loading||!valid())return;
    loading=true;const el=e?.currentTarget;el?.setAttribute('aria-busy','true');ui();
    try{await fn();}catch(error){if(error.name!=='AbortError'&&valid())failure(error);}
    finally{loading=false;el?.removeAttribute('aria-busy');ui();}
  };
  for(const kind of ['data','backup'])button('local-pick-'+kind,wrap(async()=>{
    const handle=await window.showDirectoryPicker({id:'quadra-'+kind,mode:'readwrite'});if(!valid())return;
    const next={...pair,[kind]:handle};if(next.data&&next.backup)await checkHandles(next);
    if(kind==='data'){const found=await archivesIn(handle);if(!valid())return;files=found;scanned=true;populate();}
    pair[kind]=handle;message('');
  }));
  list.onchange=()=>{selectedArchive=list.value===''?null:files[Number(list.value)];ui();};
  button('local-finish',wrap(async()=>{
    const initial=action();if(!['recover','initialize'].includes(initial))return;
    await checkHandles(pair);
    const found=await archivesIn(pair.data);
    if(found.map(f=>f.name).join('\n')!==files.map(f=>f.name).join('\n'))throw Error('Le copie nella cartella sono cambiate. Seleziona di nuovo la cartella dati.');
    if(initial==='initialize'&&!(await ask('Generare un nuovo archivio?','Conferma che la cartella dati non contiene un archivio da recuperare.',[['Annulla',false],['Genera',true]])))return;
    if(!valid())return;
    const archive=selectedArchive?await selectedArchive.getFile():null;
    const settings={mode:'folder',folderId:crypto.randomUUID(),dataName:pair.data.name,backupName:pair.backup.name,auto:true};
    await openArchive(user,settings,{connect:false,pair,archive});
  }));
  button('browser-only',()=>{if(!loading)void localSetup(user,old,{browserOnly:true});});
  button('back',()=>{if(!loading)setupBack(user,old,'local');});
  button('logout',wrap(()=>logout()));
  populate();ui();
}
async function profileWizard(user,stamp,record){
  const previous=rememberedMember(record.state,localStorage.getItem(profileKey(window.QuadraAccountNamespace)));
  if(previous){rememberProfile(previous);return false;}
  const members=activeMembers(record.state);
  root.innerHTML=baseHTML('PASSAGGIO 4 DI 4','Chi sei nella famiglia?',
    '<p>Scegli il tuo profilo nell’archivio recuperato. Non verranno creati nuovi componenti.</p><form class="welcome-actions"><fieldset class="storage-options"><legend class="setup-sr">Componenti della famiglia</legend>'+members.map((m,i)=>'<label class="storage-option"><input type="radio" name="profile" value="'+esc(m.id)+'" '+(members.length===1?'checked':'')+' required><span><strong>'+esc(m.name)+'</strong></span></label>').join('')+'</fieldset><button class="btn primary" type="submit">Inizia a utilizzare Quadra</button><button class="btn ghost" type="button" data-family-exit>Esci</button></form><p class="welcome-note">Questo profilo è una preferenza del dispositivo, non un’autorizzazione per un altro account.</p>');
  const form=root.querySelector('form');
  return new Promise((resolve,reject)=>{
    let saving=false;
    form.onsubmit=async e=>{
      e.preventDefault();if(saving)return;saving=true;
      const btn=form.querySelector('[type=submit]');btn.setAttribute('aria-busy','true');
      try{
        const id=new FormData(form).get('profile'),latest=await store.current();
        if(!current(user,stamp))throw Error('Sessione terminata');
        const member=rememberedMember(latest.state,id);
        if(!member)throw Error('Componente non disponibile. Riprova.');
        rememberProfile(member);resolve(false);
      }catch(e){failure(e);}finally{saving=false;btn.removeAttribute('aria-busy');}
    };
    button('family-exit',async()=>{if(saving)return;try{await logout();location.reload();resolve(false);}catch(e){reject(e);}});
  });
}
async function familyWizard(user,stamp){
  let record=await store.current();
  if(!needsFamily(record.state))return profileWizard(user,stamp,record);
  root.innerHTML=baseHTML('PASSAGGIO 4 DI 4','Chi fa parte della famiglia?',
    '<p>Inizia dal tuo nome. Puoi aggiungere gli altri componenti adesso o più tardi in Famiglia.</p><form class="welcome-actions" id="family-setup"><div data-family-inputs></div><button class="btn" type="button" data-add-person>+ Aggiungi componente</button><button class="btn primary" type="submit">Inizia a utilizzare Quadra</button><button class="btn ghost" type="button" data-family-exit>Esci e completa più tardi</button></form>');
  const form=root.querySelector('form'),list=root.querySelector('[data-family-inputs]');
  function add(){
    if(list.children.length+(record.state.members?.length||0)>=30){message('Massimo 30 componenti.');return;}
    const row=document.createElement('div');row.className='family-setup-row';
    const label=document.createElement('label');label.textContent=list.children.length?'Nome componente':'Il tuo nome';
    const input=document.createElement('input');input.type='text';input.name='member';input.placeholder='Es. Anna';input.maxLength=70;input.minLength=2;input.required=true;input.autocomplete='off';
    label.append(input);row.append(label);
    const remove=document.createElement('button');remove.type='button';remove.className='btn ghost';remove.textContent='Rimuovi';remove.onclick=()=>{if(list.children.length>1){row.remove();list.firstElementChild.querySelector('label').firstChild.textContent='Il tuo nome';}else message('Mantieni almeno un componente.');};row.append(remove);list.append(row);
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
        if(!needsFamily(latest.state)){resolve(await profileWizard(user,stamp,latest));return;}
        if(latest.revision!==record.revision){record=latest;throw Error('L’archivio è cambiato in un’altra finestra. Controlla e riprova.');}
        const members=makeMembers(record.state,inputs.map(el=>el.value));
        const state={...record.state,members};
        window.QuadraData.validate(state);
        await store.replace({state,documents:record.documents},record.revision);
        rememberProfile(members.find(m=>m.active!==false));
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
  if(s.mode==='cloud'){if(!cloudPilot){chooseStorage(user,null);return;}await openArchive(user,s,{connect:true,strict:true});return;}
  if(s.mode!=='drive'){
    const cached=await cachedArchiveExists(indexedDB,archiveNamespace(config.projectId,user.uid,s));
    if(!cached){saveDraft(user,{mode:'local',step:3});await localSetup(user,s,{browserOnly:s.mode==='local'});return;}
    await openArchive(user,s,{connect:false,requireCache:true});return;
  }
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
  pwaUpdates?.render();
  const serviceValues={
    archive:statusText,
    files:activeSettings?.mode==='cloud'?cloudFilesView.status:activeSettings?.mode==='drive'?(driveConnected()?'Archivio Drive collegato.':'Accesso Drive da verificare.'):'Allegati conservati nell’archivio locale.',
    backup:activeSettings?.mode==='cloud'?(cloudSession?.role==='owner'?cloudBackupView.status+' Ultimo giorno verificato: '+(cloudBackupLastDay||'non disponibile')+'.':'Backup gestito dal proprietario dello spazio.'):activeSettings?.mode==='drive'?'Backup nella cartella Drive configurata. Verifica l’esito in Impostazioni.':'Backup locale: verifica le copie in Impostazioni.',
    calendar:window.QuadraCalendar?.status||'Disponibile in Impostazioni.'
  };
  for(const [key,value] of Object.entries(serviceValues))for(const n of document.querySelectorAll('[data-control-service="'+key+'"]'))if(n.textContent!==value)n.textContent=value;

  for(const n of document.querySelectorAll('[data-account-device-reset]')){const hidden=!resetOwner||(activeSettings?.mode==='drive'&&!driveConnected());if(n.hidden!==hidden)n.hidden=hidden;}
  for(const n of document.querySelectorAll('[data-account-cloud-backup-config]')){if(n.hidden===!!cloudBackupConfig)n.hidden=!cloudBackupConfig;}
  for(const n of document.querySelectorAll('[data-account-cloud-files-keep],[data-account-cloud-files-config]')){const hidden=!cloudFilesConfig||(n.hasAttribute('data-account-cloud-files-keep')&&!longEnabled);if(n.hidden!==hidden)n.hidden=hidden;}
  for(const [selector,value] of [['[data-cloud-files-status]',cloudFilesView.status],['[data-cloud-files-history-status]',cloudFilesView.historyStatus],['[data-cloud-files-folder]',cloudFilesView.folderName||'Da configurare']])for(const n of document.querySelectorAll(selector))if(n.textContent!==value)n.textContent=value;
  for(const [selector,value] of [['[data-cloud-backup-status]',cloudBackupView.status],['[data-cloud-backup-folder]',cloudBackupView.folderName||'Drive privato da configurare'],['[data-cloud-backup-quota]',cloudBackupView.quota]])for(const n of document.querySelectorAll(selector))if(n.textContent!==value)n.textContent=value;
  for(const [selector,folder] of [['[data-cloud-files-link]',cloudFilesConfig],['[data-cloud-backup-link]',cloudBackupConfig]])for(const n of document.querySelectorAll(selector)){const href=folder?'https://drive.google.com/drive/folders/'+encodeURIComponent(folder.folderId):'';if(n.hidden!==!href)n.hidden=!href;if(href&&n.getAttribute('href')!==href)n.setAttribute('href',href);}
  for(const n of document.querySelectorAll('[data-account-status]'))if(n.textContent!==statusText)n.textContent=statusText;
  for(const n of document.querySelectorAll('[data-account-drive],[data-account-sync]')){
    if(n.getAttribute('aria-busy')!==String(syncBusy))n.setAttribute('aria-busy',String(syncBusy));
    if(n.textContent!=='Sincronizza')n.textContent='Sincronizza';
    const title=activeSettings?.mode==='cloud'||driveConnected()?statusText:'Sincronizza: rinnova il collegamento Drive se necessario. '+statusText;
    if(n.title!==title)n.title=title;
  }
}
function setStatus(text){statusText=text;refreshIndicators();}
const statusObserver=new MutationObserver(()=>{refreshIndicators();if(dirty&&!timer&&!autoQueued&&!document.querySelector('.modal-backdrop'))armSync();});
function serial(fn){pendingSerial++;const next=queue.catch(()=>{}).then(fn).finally(()=>{pendingSerial--;});queue=next.catch(()=>{});return next;}
function sync(mode='manual'){
  return serial(async()=>{
    if(!engine)return {status:'local'};
    if(mode==='auto'&&document.querySelector('.modal-backdrop'))return {status:'remote-pending'};
    syncBusy=true;refreshIndicators();
    try{
    const isCloud=activeSettings?.mode==='cloud';
    if(!isCloud&&!driveConnected()&&!(activeSettings?.mode==='drive'&&await restoreDriveSession(activeUser,activeSettings,epoch))){setStatus('Cartelle Drive memorizzate. Copia locale attiva; premi Sincronizza per ricollegarti.');return {status:'offline'};}
    setStatus('Sincronizzazione in corso…');
      let result=await engine.sync(mode,confirmation);
      if(isCloud&&mode==='manual'&&result.status==='choice'){
        const recover=await ask('Conflitto tra copie','Le modifiche locali sono conservate. Esporta la copia locale prima di recuperare il cloud. Il recupero crea una copia di sicurezza locale e non scrive sul server.',[['Conserva copia locale',false],['Recupera cloud',true]]);
        if(recover)result=await engine.sync('restore-remote');
      }
      setStatus(result.merged?'Sincronizzato: movimenti indipendenti unificati.':statuses[result.status]||result.status);
      if(result.pulled&&!['startup','resume','initialize','recover'].includes(mode))await window.QuadraOnlineReload?.();
      if(!isCloud&&result.status==='synced'&&activeSettings.auto&&!['startup','resume','initialize','recover'].includes(mode)){
        try{await engine.backup({automatic:true});}catch(e){setStatus('Dati sincronizzati; backup non riuscito: '+errText(e));}
      }
      if(isCloud&&result.status==='synced')void automaticCloudBackup();
      if(result.status==='local-pending')schedule();
      return result;
    }catch(e){if(activeSettings?.mode==='cloud'&&e?.code==='permission-denied'){if(window.QuadraAccountGuard?.()===true)fatal(e);return {status:'error'};}setStatus('Dati locali conservati. '+errText(e));if(['startup','initialize','recover'].includes(mode))throw e;return {status:'error'};}finally{syncBusy=false;refreshIndicators();}
  });
}
// A committed mutation requests a sync; never periodically poll Drive.
// A short debounce coalesces related writes (e.g. transaction plus receipt).
function requestAuto(){
  if(pwaUpdates?.applying||!opened||!engine||!activeSettings?.auto||!navigator.onLine||autoQueued||document.querySelector('.modal-backdrop'))return;
  autoQueued=true;dirty=false;
  void sync('auto').then(result=>{if(result.status==='remote-pending')dirty=true;}).finally(()=>{autoQueued=false;if(dirty)armSync();});
}
function armSync(){
  clearTimeout(timer);timer=null;
  if(pwaUpdates?.applying||!opened||autoQueued||!navigator.onLine||document.querySelector('.modal-backdrop'))return;
  timer=setTimeout(()=>{timer=null;requestAuto();},350);
}
function schedule(){
  if(folderEngine){clearTimeout(timer);timer=setTimeout(()=>{timer=null;void flushFolder();},350);setStatus('Dati salvati nel browser; copia in cartella in attesa.');return;}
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
async function cloudMembersDialog(user){
  if(activeSettings?.mode!=='cloud'||cloudSession?.role!=='owner')throw Error('Solo il proprietario può gestire gli inviti.');
  const stamp=epoch,api=cloudAccess(getFirestore(firebaseApp),user,()=>current(user,stamp),activeSettings.spaceId);
  const {members,invites}=await api.list(),record=await store.current();
  const overlay=document.createElement('div');overlay.className='modal-backdrop';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','Accessi familiari');
  const box=document.createElement('div');box.className='modal cloud-members-modal';
  box.innerHTML=`
    <header class="cloud-members-header">
      <div class="cloud-members-heading"><h2>Accessi familiari</h2></div>
      <p>Invita una persona con email verificata e associala a un componente della famiglia.</p>
    </header>
    <section class="cloud-members-section cloud-members-create">
      <h3>Nuovo invito</h3>
      <form class="welcome-actions cloud-members-form">
        <label>Email del destinatario<input type="email" name="email" autocomplete="off" placeholder="nome@esempio.it" required></label>
        <label>Componente<select name="profile" required><option value="">Seleziona</option>${activeMembers(record.state).map(m=>'<option value="'+esc(m.id)+'">'+esc(m.name)+'</option>').join('')}</select></label>
        <button class="btn primary" type="submit">Genera invito</button>
      </form>
      <p class="cloud-members-result" data-cloud-invite-result role="status" aria-live="polite"></p>
      <div class="cloud-members-code" data-cloud-code-panel hidden>
        <label for="cloud-invite-code">Codice di invito</label>
        <div class="cloud-members-code-row">
          <input id="cloud-invite-code" data-cloud-invite-code readonly hidden aria-label="Codice invito" spellcheck="false" autocomplete="off">
          <button class="btn" type="button" data-cloud-copy>Copia codice</button>
        </div>
        <small>Condividi il codice soltanto con il destinatario. Valido per 7 giorni.</small>
        <p data-cloud-copy-status class="cloud-members-copy-status" role="status" aria-live="polite"></p>
      </div>
    </section>
    <section class="cloud-members-section">
      <h3>Collaboratori</h3><p class="cloud-members-hint">Persone che possono accedere all’archivio.</p>
      <div class="cloud-members-list" data-cloud-members></div>
    </section>
    <section class="cloud-members-section">
      <h3>Inviti in attesa</h3><p class="cloud-members-hint">Inviti non ancora accettati.</p>
      <div class="cloud-members-list" data-cloud-invites></div>
    </section>
    <footer class="cloud-members-footer"><button class="btn" type="button" data-cloud-close>Chiudi</button></footer>`;

  overlay.append(box);document.body.append(overlay);
  const close=()=>overlay.remove(),form=box.querySelector('form'),result=box.querySelector('[data-cloud-invite-result]'),code=box.querySelector('[data-cloud-invite-code]');
  const codePanel=box.querySelector('[data-cloud-code-panel]'),copyStatus=box.querySelector('[data-cloud-copy-status]');
  box.querySelector('[data-cloud-copy]').onclick=async()=>{
    try{if(!navigator.clipboard?.writeText)throw Error('Clipboard non disponibile');await navigator.clipboard.writeText(code.value);copyStatus.textContent='Codice copiato.';}
    catch(e){code.focus();code.select();copyStatus.textContent='Copia manualmente il codice selezionato.';}
  };
  let busy=false;
  async function run(fn){if(busy)return;busy=true;try{await fn();}catch(e){result.textContent=errText(e);}finally{busy=false;}}
  const list=(items,node,render,action,label)=>{
    node.replaceChildren();if(!items.length){const empty=document.createElement('p');empty.className='cloud-members-empty';empty.textContent='Nessuno';node.append(empty);return;}
    for(const item of items){
      const row=document.createElement('div'),p=document.createElement('p');row.className='cloud-members-row';p.textContent=render(item);row.append(p);
      if(action){const b=document.createElement('button');b.type='button';b.className='btn ghost sm';b.textContent=label;b.onclick=()=>void run(async()=>{if(await ask(label+'?','L’operazione modifica soltanto gli accessi allo spazio cloud.',[['Annulla',false],['Conferma',true]])){await action(item);await refresh();}});row.append(b);}node.append(row);
    }
  };
  function render(m,i){
    list(m,box.querySelector('[data-cloud-members]'),x=>x.email,async x=>{await api.revoke(x.id);if(cloudFilesConfig){try{await shareCloudFiles(user,{strictHistory:true});}catch(e){result.textContent='Accesso Quadra revocato; condivisione Drive da aggiornare nelle Impostazioni. '+errText(e);}}},'Revoca accesso');
    list(i.filter(x=>x.acceptedBy===null),box.querySelector('[data-cloud-invites]'),x=>x.email,x=>api.cancel(x.id),'Annulla invito');
  }
  async function refresh(){const r=await api.list();if(overlay.isConnected)render(r.members,r.invites);}
  form.onsubmit=e=>{e.preventDefault();void run(async()=>{const token=await api.invite(form.elements.email.value,form.elements.profile.value);code.value=token;code.hidden=false;codePanel.hidden=false;copyStatus.textContent='';result.textContent='Invito creato correttamente.';await refresh();});};
  box.querySelector('[data-cloud-close]').onclick=close;render(members,invites);
}
function backupOwner(){return opened&&activeSettings?.mode==='cloud'&&cloudSession?.role==='owner'&&window.QuadraAccountGuard?.()===true;}
function backupStatus(message){cloudBackupView.status=message;refreshIndicators();}
function backupQuota(quota){
  if(!quota)return;
  const fmt=n=>(n/1e9).toLocaleString('it-IT',{maximumFractionDigits:2});
  cloudBackupView.quota=(quota.level==='critical'?'Attenzione: quota quasi esaurita. ':quota.level==='warning'?'Attenzione: oltre l’80% della quota. ':'')+'Spazio Google complessivo: '+fmt(quota.usage)+' / '+fmt(quota.limit)+' GB ('+Math.round(quota.percent)+'%). Il cestino occupa spazio fino allo svuotamento.';
  refreshIndicators();
}
function backupNamespace(){return window.QuadraAccountNamespace+':cloud-backup';}
function backupConnected(){return backupOwner()&&cloudBackupConfig&&backupDrive.valid()&&backupDrive.identity?.permissionId===cloudBackupConfig.account;}
// Both cloud destinations use the identical OAuth client and drive.file
// scope. Reuse only a live token of the same verified owner, and validate
// the private backup folder before showing a connected state.
async function reuseCloudBackupToken(user,stamp){
  if(!backupOwner()||!current(user,stamp)||!cloudBackupConfig||backupConnected()||!attachmentDrive.valid()||attachmentDrive.identity?.permissionId!==cloudBackupConfig.account||attachmentDrive.identity?.emailAddress?.toLowerCase()!==user.email?.toLowerCase())return false;
  const guard=()=>current(user,stamp)&&backupOwner(),selected=cloudBackupConfig;
  const record={account:selected.account,token:attachmentDrive.token,expires:attachmentDrive.expires};
  if(!await backupDrive.restore(record,selected,guard))return false;
  try{
    await new CloudBackupDrive(backupDrive,guard).privateFolder(selected.folderId);
    if(!guard()||cloudBackupConfig?.folderId!==selected.folderId){backupDrive.clear();return false;}
    backupDrive.onClear=()=>removeDriveSession(sessionStorage,backupNamespace());
    saveDriveSession(sessionStorage,backupNamespace(),selected.account,record);
    cloudBackupAttemptDay=null;
    backupStatus('Drive privato collegato. Ultimo backup verificato: '+(cloudBackupLastDay||'nessuno')+'.');
    return true;
  }catch(e){backupDrive.clear();if(guard())backupStatus('Cartella backup da verificare: '+errText(e)+' Usa Configura / collega Drive.');return false;}
}
let backupRenewal=null,backupRetryAfter=0;
async function restoreCloudBackup(user=activeUser,stamp=epoch,{force=false}={}){
  if(!backupOwner()||!cloudBackupConfig||!navigator.onLine||!current(user,stamp))return false;
  if(backupConnected())return true;
  if(backupRenewal)return backupRenewal;
  if(!force&&Date.now()<backupRetryAfter)return false;
  const guard=()=>current(user,stamp)&&backupOwner(),selected=cloudBackupConfig;
  backupRenewal=(async()=>{
    backupDrive.onClear=()=>removeDriveSession(sessionStorage,backupNamespace());
    const cached=readDriveSession(sessionStorage,backupNamespace(),selected.account);
    let restored=!!(cached&&await backupDrive.restore(cached,selected,guard));
    if(!restored&&rememberDevice()&&longEnabled&&guard()){
      const record=await longDrive.renew(user,selected);
      restored=!!(record&&await backupDrive.restore(record,selected,guard));
    }
    if(!restored)return reuseCloudBackupToken(user,stamp);
    if(!guard()||backupDrive.identity?.emailAddress?.toLowerCase()!==user.email?.toLowerCase()||cloudBackupConfig?.folderId!==selected.folderId)throw Error('Account o cartella backup cambiati.');
    await new CloudBackupDrive(backupDrive,guard).privateFolder(selected.folderId);
    if(!guard())return false;
    saveDriveSession(sessionStorage,backupNamespace(),selected.account,{account:selected.account,token:backupDrive.token,expires:backupDrive.expires});
    backupStatus('Drive privato collegato. Ultimo backup verificato: '+(cloudBackupLastDay||'nessuno')+'.');
    return true;
  })().catch(()=>{if(guard())backupDrive.clear();return false;}).finally(()=>{backupRenewal=null;backupRetryAfter=Date.now()+60000;});
  return backupRenewal;
}
async function loadCloudBackup(user,s,stamp){
  if(s.mode!=='cloud'||cloudSession?.role!=='owner'||!current(user,stamp))return;
  cloudBackupCoordinator=new CloudBackupCoordinator({db:getFirestore(firebaseApp),user,space:s.spaceId,guard:()=>current(user,stamp)});
  // Backup authorization is independent from accounting synchronization.
  try{
    cloudBackupConfig=await cloudBackupCoordinator.read();
    if(!current(user,stamp))return;
    if(cloudBackupConfig){
      cloudBackupView.folderName=cloudBackupConfig.folderName;
      cloudBackupLastDay=(await store.read('cloud-backup-verified:'+cloudBackupConfig.folderId))?.day||null;
      if(await restoreCloudBackup(user,stamp,{force:true})){void automaticCloudBackup();}
      else backupStatus('Ricollega Google Drive per i backup. Ultimo backup verificato su questo dispositivo: '+(cloudBackupLastDay||'nessuno')+'.');
    }else backupStatus('Seleziona o crea una cartella privata per i backup JSON.');
  }catch(e){if(current(user,stamp))backupStatus(e.code==='permission-denied'?'Backup non ancora abilitato: aggiorna le regole Firestore.':errText(e));}
  if(current(user,stamp)&&navigator.onLine)void backupDrive.prepareToken().catch(()=>{});
}
async function connectCloudBackup(user,s,{configure=false}={}){
  if(!backupOwner())throw Error('Solo il proprietario può configurare il backup.');
  const stamp=epoch,guard=()=>current(user,stamp)&&backupOwner();
  const coordinator=cloudBackupCoordinator||new CloudBackupCoordinator({db:getFirestore(firebaseApp),user,space:s.spaceId,guard});
  cloudBackupCoordinator=coordinator;
  if(cloudBackupConfig&&!configure&&rememberDevice()&&longEnabled){
    if(await restoreCloudBackup(user,stamp,{force:true}))return;
    if(guard())await keepDriveAuthorization(user,{account:cloudBackupConfig.account,accountEmail:user.email},'backup');
    return;
  }
  // Preload GIS; request the OAuth popup directly from a user click.
  if(!backupDrive.tokenReady){await backupDrive.prepareToken();backupStatus('Premi nuovamente Configura / collega Drive per autorizzare.');return;}
  if(cloudBackupPromise)throw Error('Attendi il completamento del backup in corso.');
  const identity=await backupDrive.authorize({guard});
  if(identity.emailAddress?.toLowerCase()!==user.email?.toLowerCase()){backupDrive.clear();throw Error('Accedi a Drive con la stessa email di Quadra.');}
  const driveFiles=new CloudBackupDrive(backupDrive,guard);
  cloudBackupConfig=await coordinator.read();
  if(!guard())throw Error('Sessione terminata.');
  const previous=cloudBackupConfig;
  const choice=await ask('Cartella privata dei backup',
    (previous?'Cartella attuale: '+previous.folderName+'. Puoi ricollegarla o scegliere una nuova destinazione. I vecchi backup restano dove sono. ':'')+
    'Seleziona una cartella privata dedicata o creane una nuova. Chiudi le altre istanze di Quadra prima di cambiare cartella.',
    [['Annulla',null],...(previous?[['Ricollega cartella attuale','current']]:[]),['Crea cartella privata','create'],['Scegli cartella','pick']]);
  if(!choice||!guard())return;
  let folder;
  if(choice==='current')folder={id:previous.folderId};
  else if(choice==='create')folder=await backupDrive.createFolder(previous||s.spaceId!==user.uid?'Quadra - Backup cloud - '+cloudSession.label:'Quadra - Backup cloud');
  else{await backupDrive.prepare();folder=await backupDrive.pick('folder');}
  if(!folder||!guard())return;
  if(previous&&folder.id!==previous.folderId&&!(await ask('Cambiare cartella backup?','I prossimi backup saranno salvati nella nuova cartella. Nessuna copia precedente viene spostata o cancellata.',[['No',false],['Sì',true]])))return;
  if(!guard()||cloudBackupPromise)throw Error('Operazione in corso o sessione terminata.');
  if(cloudFilesConfig?.folderId===folder.id)throw Error('La cartella backup deve restare separata dagli allegati.');
  const verified=await verifyCloudFolder(backupDrive,{folderId:folder.id,space:s.spaceId,kind:'backup',current:previous,guard});
  cloudBackupConfig=await coordinator.configure({account:identity.permissionId,folderId:verified.id,folderName:verified.name},{replaceFolderId:previous?.folderId});
  if(!guard())return;
  cloudBackupView.folderName=cloudBackupConfig.folderName;
  backupDrive.onClear=()=>removeDriveSession(sessionStorage,backupNamespace());
  saveDriveSession(sessionStorage,backupNamespace(),cloudBackupConfig.account,{account:cloudBackupConfig.account,token:backupDrive.token,expires:backupDrive.expires});
  cloudBackupLastDay=(await store.read('cloud-backup-verified:'+cloudBackupConfig.folderId))?.day||null;
  cloudBackupAttemptDay=null;
  backupStatus('Drive privato collegato.');
  try{backupQuota(await driveFiles.quota());}catch(_){}
  setTimeout(()=>void automaticCloudBackup(),0);
}
async function runCloudBackup(automatic){
  if(!backupConnected())await restoreCloudBackup();
  if(!backupConnected())throw Error('Collega il Drive privato del proprietario nelle Impostazioni.');
  if(cloudBackupPromise){if(automatic)return cloudBackupPromise;await cloudBackupPromise.catch(()=>{});}
  if(!backupConnected())throw Error('Ricollega Google Drive.');
  const stamp=epoch,user=activeUser,guard=()=>current(user,stamp)&&backupOwner();
  const config=cloudBackupConfig,archive=engine.archive,localStore=store;
  const day=backupDay();
  if(automatic&&cloudBackupLastDay===day)return null;
  const service=new CloudBackup({drive:new CloudBackupDrive(backupDrive,guard),coordinator:cloudBackupCoordinator,settings:config,space:activeSettings.spaceId,guard,validate:window.QuadraData.validate,snapshot:async()=>{
    const snapshot=await archive.read(await localStore.read('cloud-base'));
    if(!snapshot)throw Error('Archivio cloud non inizializzato.');
    return snapshot;
  }});
  backupStatus('Backup JSON dei dati sincronizzati in corso…');
  const promise=(async()=>{
    const result=await service.run({automatic});
    if(!guard())throw Error('Sessione terminata.');
    if(automatic){await localStore.write('cloud-backup-verified:'+config.folderId,{day:result.day,id:result.id,revision:result.revision});cloudBackupLastDay=result.day;}
    backupQuota(result.quota);
    backupStatus('Backup verificato: '+result.name+(result.warning?' · '+result.warning:'')+'.');
    return result;
  })();
  cloudBackupPromise=promise;
  try{return await promise;}
  finally{if(cloudBackupPromise===promise)cloudBackupPromise=null;}
}
async function automaticCloudBackup(){
  if(pwaUpdates?.applying||handlingAccount||!backupOwner()||!cloudBackupConfig)return;
  if(!backupConnected()&&!await restoreCloudBackup()){backupStatus('Cartella backup memorizzata. Accesso Drive da rinnovare.');return;}
  const day=backupDay();if(cloudBackupLastDay===day||cloudBackupAttemptDay===day||cloudBackupPromise)return;
  cloudBackupAttemptDay=day;
  try{await runCloudBackup(true);}catch(e){if(backupOwner())backupStatus('Backup giornaliero non completato: '+errText(e)+' Ricollega Drive o esegui il backup manuale.');}
}
function filesStatus(text){cloudFilesView.status=text;refreshIndicators();}
function filesGuard(){return opened&&activeSettings?.mode==='cloud'&&window.QuadraAccountGuard?.()===true;}
function filesNamespace(){return window.QuadraAccountNamespace+':cloud-files';}
function filesConnected(){return filesGuard()&&cloudFilesConfig&&attachmentDrive.valid()&&attachmentDrive.identity?.emailAddress?.toLowerCase()===activeUser.email?.toLowerCase();}
function filesService(selectedConfig=cloudFilesConfig){
  if(!filesConnected())throw Error('Collega il Drive degli allegati nelle Impostazioni.');
  const stamp=epoch,user=activeUser,archive=engine.archive;
  return new CloudAttachments({drive:attachmentDrive,space:activeSettings.spaceId,config:selectedConfig,user,guard:()=>current(user,stamp)&&filesGuard(),authorizeUpload:async()=>{const live=await cloudFilesDirectory.read();if(live?.folderId!==selectedConfig.folderId)throw Error('Cartella allegati cambiata: ricollega Drive.');},authorize:async()=>{if(!await archive.head())throw Error('Archivio non autorizzato.');},authorizeOwner:async()=>{if(!await verifyResetOwner(user,activeSettings,{fresh:true}))throw Error('Solo il proprietario può gestire gli allegati.');}});
}
// The folder lives in Firestore; only the narrow, verified Drive authorization
// is renewed. Never reselect or reconfigure a folder during startup.
let filesRenewal=null,filesRetryAfter=0;
async function restoreCloudFiles(user=activeUser,stamp=epoch,{force=false}={}){
  if(!filesGuard()||!cloudFilesConfig||!navigator.onLine||!current(user,stamp))return false;
  if(filesConnected()&&!force)return true;
  if(filesRenewal)return filesRenewal;
  if(!force&&Date.now()<filesRetryAfter)return false;
  const guard=()=>current(user,stamp)&&filesGuard(),selected=cloudFilesConfig;
  filesRenewal=(async()=>{
    const local=(await store.read('cloud-files-account'))||(cloudSession.role==='owner'?{account:selected.account,accountEmail:user.email}:null);
    if(!guard())return false;
    attachmentDrive.onClear=()=>removeDriveSession(sessionStorage,filesNamespace());
    const restored=await restoreAttachmentSession({local,user,guard,drive:attachmentDrive,
      read:account=>readDriveSession(sessionStorage,filesNamespace(),account),
      renew:(u,record)=>longDrive.renew(u,record),allowRenew:rememberDevice()&&longEnabled,
      verify:async()=>{if(!filesConnected()||cloudFilesConfig?.folderId!==selected.folderId)throw Error('Cartella allegati cambiata.');await filesService().folder({owner:cloudSession.role==='owner'});},
      save:(account,record)=>saveDriveSession(sessionStorage,filesNamespace(),account,record)});
    if(!restored||!guard()){if(guard()){attachmentDrive.clear();filesStatus('Cartella memorizzata. Accesso Drive da rinnovare.');}return false;}
    await store.write('cloud-files-account',local);
    filesStatus('Drive allegati collegato. Cartella memorizzata.');
    return true;
  })().catch(()=>{if(guard())attachmentDrive.clear();return false;}).finally(()=>{filesRenewal=null;filesRetryAfter=Date.now()+60000;});
  return filesRenewal;
}
const driveOAuthScope='https://www.googleapis.com/auth/drive.file';
async function keepDriveAuthorization(user,local,kind){
  const stamp=epoch,guard=()=>current(user,stamp)&&filesGuard();
  if(!rememberDevice()||!longEnabled)throw Error('Seleziona Rimani connesso per mantenere l’accesso Google.');
  if(!local?.account||local.accountEmail?.toLowerCase()!==user.email?.toLowerCase())throw Error('Account Google non associato.');
  try{
    await attachmentDrive.prepareToken();
    const code=await googleCode(driveConfig.clientId,driveOAuthScope,user.email);
    const record=await longDrive.exchange(user,'drive',code,local.account,true);
    if(!guard())return;
    // The persistent cookie was set by a same-origin POST in this PWA.
    localStorage.removeItem('quadra-drive-logout-v1');
    const target=kind==='backup'?backupDrive:attachmentDrive;
    if(!await target.restore(record,local,guard))throw Error('Account Drive non verificato.');
    if(kind==='backup'){
      await new CloudBackupDrive(backupDrive,guard).privateFolder(cloudBackupConfig.folderId);
      saveDriveSession(sessionStorage,backupNamespace(),local.account,record);backupStatus('Drive privato collegato con rinnovo automatico.');
    }else{
      await filesService().folder({owner:cloudSession.role==='owner'});
      saveDriveSession(sessionStorage,filesNamespace(),local.account,record);filesStatus('Drive allegati collegato con rinnovo automatico.');
    }
    filesRetryAfter=0;backupRetryAfter=0;
    if(cloudBackupConfig&&backupOwner())void restoreCloudBackup(user,stamp,{force:true}).then(ok=>{if(ok)void automaticCloudBackup();});
    if(cloudFilesConfig&&!filesConnected())void restoreCloudFiles(user,stamp,{force:true});
  }catch(e){
    if(!guard())return;
    // Redirect PKCE is needed when Google declines to return an offline refresh credential.
    if(!await ask('Autorizzazione Google','Il collegamento nella finestra non è riuscito. Vuoi usare il collegamento Google a pagina intera? La cartella non cambia.',[['Annulla',false],['Continua',true]]))throw e;
    const url=await longDrive.begin(user,local,true);
    if(url&&guard()){sessionStorage.setItem('quadra-files-oauth-return',user.uid);localStorage.removeItem('quadra-drive-logout-v1');location.assign(url);}
  }
}
async function keepCloudFiles(user,s){
  if(!filesGuard()||!cloudFilesConfig)throw Error('Configura prima una cartella allegati.');
  if(!rememberDevice())throw Error('Per mantenere il collegamento, accedi a Quadra selezionando Rimani connesso.');
  if(!longEnabled)throw Error('Il rinnovo duraturo del Drive non è disponibile.');
  const stamp=epoch,local=(await store.read('cloud-files-account'))||(cloudSession.role==='owner'?{account:cloudFilesConfig.account,accountEmail:user.email}:null);
  if(!local?.account||local.accountEmail?.toLowerCase()!==user.email?.toLowerCase())throw Error('Collega prima Google Drive con la stessa email di Quadra.');
  if(!current(user,stamp))return;
  await keepDriveAuthorization(user,local,'files');
}
async function loadCloudFiles(user,s,stamp){
  cloudFilesDirectory=new CloudAttachmentDirectory({db:getFirestore(firebaseApp),user,space:s.spaceId,guard:()=>current(user,stamp)});
  try{
    cloudFilesConfig=await cloudFilesDirectory.read();if(!current(user,stamp))return;
    if(cloudFilesConfig){
      cloudFilesView.folderName=cloudFilesConfig.folderName;
      if(await restoreCloudFiles(user,stamp,{force:true})){
        if(current(user,stamp))void reconnectBackupFromFiles(user,stamp).catch(()=>{});
      }else if(current(user,stamp))filesStatus('Cartella memorizzata. Ricollega l’accesso Google; non occorre selezionarla di nuovo. Per il rinnovo automatico usa Mantieni collegamento.');
    }else filesStatus(cloudSession.role==='owner'?'Crea una cartella dedicata agli allegati.':'Il proprietario deve configurare la cartella allegati.');
  }catch(e){if(current(user,stamp))filesStatus(e.code==='permission-denied'?'Allegati non ancora abilitati: aggiorna le regole Firestore.':errText(e));}
  if(current(user,stamp)&&navigator.onLine)void attachmentDrive.prepareToken().catch(()=>{});
}
async function connectCloudFiles(user,s,{configure=false}={}){
  if(!filesGuard())throw Error('Sessione terminata.');
  const stamp=epoch,guard=()=>current(user,stamp)&&filesGuard(),owner=cloudSession.role==='owner';
  // Ordinary reconnection does not reopen the folder chooser.
  if(!configure&&cloudFilesConfig&&filesConnected())return;
  if(!configure&&cloudFilesConfig&&rememberDevice()&&longEnabled){
    const local=(await store.read('cloud-files-account'))||(owner?{account:cloudFilesConfig.account,accountEmail:user.email}:null);
    if(local?.account&&local.accountEmail?.toLowerCase()===user.email?.toLowerCase()){
      if(await restoreCloudFiles(user,stamp,{force:true}))return;
      if(guard())await keepCloudFiles(user,s);return;
    }
  }
  if(!attachmentDrive.tokenReady){await attachmentDrive.prepareToken();filesStatus('Premi nuovamente Configura / collega allegati.');return;}
  const identity=await attachmentDrive.authorize({guard});
  if(identity.emailAddress?.toLowerCase()!==user.email?.toLowerCase()){attachmentDrive.clear();throw Error('Accedi a Drive con la stessa email di Quadra.');}
  cloudFilesConfig=await cloudFilesDirectory.read();if(!guard())return;
  if(cloudFilesConfig&&!configure){
    try{
      await filesService().folder({owner});
      if(!guard())return;
      const local={account:identity.permissionId,accountEmail:identity.emailAddress};
      attachmentDrive.onClear=()=>removeDriveSession(sessionStorage,filesNamespace());
      await store.write('cloud-files-account',local);
      saveDriveSession(sessionStorage,filesNamespace(),local.account,{account:local.account,token:attachmentDrive.token,expires:attachmentDrive.expires});
      filesStatus('Drive allegati collegato. Cartella memorizzata. Per il rinnovo automatico usa Mantieni collegamento.');
      if(owner)void reconnectBackupFromFiles(user,stamp).catch(()=>{});
      return;
    }catch(error){if(![403,404].includes(error.status))throw error;}
  }
  if(owner){
    const previous=cloudFilesConfig;
    const choice=await ask(previous?'Cartella allegati':'Creare la cartella allegati?',
      (previous?'Cartella attuale: '+previous.folderName+'. Ricollegala o seleziona una destinazione nuova. I riferimenti ai documenti precedenti saranno conservati. ':'')+
      'Usa una cartella dedicata di tua proprietà. I nuovi documenti saranno cifrati; la cartella verrà condivisa solo con i collaboratori autorizzati.',
      [['Annulla',null],...(previous?[['Ricollega cartella attuale','current']]:[]),['Crea cartella','create'],['Scegli cartella','pick']]);
    if(!choice||!guard())return;
    let folder;
    if(choice==='current')folder={id:previous.folderId};
    else if(choice==='create')folder=await attachmentDrive.createFolder(previous||s.spaceId!==user.uid?'Quadra - Allegati cloud - '+cloudSession.label:'Quadra - Allegati cloud');
    else{await attachmentDrive.prepare();folder=await attachmentDrive.pick('folder');}
    if(!folder||!guard())return;
    if(previous&&folder.id!==previous.folderId){
      if(pendingDocument||window.QuadraPendingOperations?.())throw Error('Attendi il completamento delle operazioni sugli allegati.');
      if(!await ask('Cambiare cartella allegati?','I nuovi allegati andranno nella nuova cartella. I precedenti rimarranno nella cartella originale e potranno essere aperti soltanto se ancora disponibili. Nessun documento viene cancellato o recuperato automaticamente.',[['No',false],['Sì',true]]))return;
    }
    if(!guard())return;
    if(cloudBackupConfig?.folderId===folder.id)throw Error('La cartella allegati deve restare separata dai backup.');
    const verify=()=>verifyCloudFolder(attachmentDrive,{folderId:folder.id,space:s.spaceId,kind:'attachment',current:previous,guard});
    let verified;
    try{verified=await verify();}
    catch(e){
      if(choice!=='current'||![403,404].includes(e.status))throw e;
      if(!guard()||!await ask('Autorizza la cartella attuale','Google Drive non rende accessibile la cartella memorizzata. Se esiste ancora, selezionala nel selettore Google Drive. In alternativa annulla e scegli una nuova cartella.',[['Annulla',false],['Seleziona cartella',true]]))throw e;
      await attachmentDrive.prepare();const selected=await attachmentDrive.pick('folder');
      if(!selected||!guard())return;
      if(selected.id!==folder.id)throw Error('Seleziona la cartella attuale oppure scegli esplicitamente una nuova destinazione.');
      verified=await verify();
    }
    await attachmentDrive.json('files/'+encodeURIComponent(folder.id)+'?fields=id,writersCanShare',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({writersCanShare:false})});
    cloudFilesConfig=await cloudFilesDirectory.configure({folderId:verified.id,folderName:verified.name,account:identity.permissionId},{replaceFolderId:previous?.folderId});
  }else{
    if(!cloudFilesConfig)throw Error('Il proprietario deve prima creare la cartella allegati.');
    // Reuse an existing drive.file authorization when possible. A new
    // collaborator may still need Picker to grant access to this folder.
    try{await filesService().folder();}
    catch(error){
      if(![403,404].includes(error.status))throw error;
      if(!guard())return;
      filesStatus('Autorizza la cartella condivisa nel selettore Google Drive.');
      await attachmentDrive.prepare();
      const picked=await attachmentDrive.pick('folder');
      if(!picked||!guard()){if(guard())filesStatus('Selezione annullata. Riprova il collegamento.');return;}
      if(picked.id!==cloudFilesConfig.folderId)throw Error('Seleziona la cartella condivisa dal proprietario: '+cloudFilesConfig.folderName);
    }
  }
  if(!guard())return;
  await filesService().folder({owner});if(!guard())return;
  cloudFilesView.folderName=cloudFilesConfig.folderName;
  attachmentDrive.onClear=()=>removeDriveSession(sessionStorage,filesNamespace());
  const local={account:identity.permissionId,accountEmail:identity.emailAddress};
  await store.write('cloud-files-account',local);
  saveDriveSession(sessionStorage,filesNamespace(),local.account,{account:local.account,token:attachmentDrive.token,expires:attachmentDrive.expires});
  filesStatus('Drive allegati collegato.');
  if(owner){
    try{await shareCloudFiles(user);}
    finally{await reconnectBackupFromFiles(user,stamp);}
  }
}
async function reconnectBackupFromFiles(user,stamp){
  // Backup authorization is independent of sharing reconciliation. A
  // refused collaborator permission must not prevent a private backup.
  try{
    if(await reuseCloudBackupToken(user,stamp))setTimeout(()=>void automaticCloudBackup(),0);
  }catch(e){if(current(user,stamp)&&backupOwner())backupStatus('Cartella backup da verificare: '+errText(e));}
}
// Routine connection/reconciliation only touches the active destination.
 // Old folders remain available for explicit review and for security checks
 // during revocation; an unavailable old folder never prevents current use.
async function shareCloudFiles(user,{strictHistory=false}={}){
  if(cloudSession?.role!=='owner')throw Error('Solo il proprietario gestisce gli accessi.');
  const stamp=epoch,api=cloudAccess(getFirestore(firebaseApp),user,()=>current(user,stamp),activeSettings.spaceId);
  const latest=await cloudFilesDirectory.read();
  if(!current(user,stamp)||!filesGuard())throw Error('Sessione terminata.');
  if(!latest)throw Error('Configura prima la cartella allegati.');
  cloudFilesConfig=latest;cloudFilesView.folderName=latest.folderName;
  const {members}=await api.list(),emails=members.map(m=>m.email);
  let currentFailure=null;
  try{
    const count=await filesService(latest).reconcile(emails);
    filesStatus('Condivisioni Drive verificate: '+count+' collaboratori.');
  }catch(e){currentFailure=e;filesStatus('Cartella attuale: '+errText(e));}
  if(strictHistory){
    const warnings=await reconcileHistoricalFolders(user,latest,emails);
    if(warnings.length)throw Error((currentFailure?'Cartella attuale: '+errText(currentFailure)+'. ':'')+'Cartelle precedenti da controllare: '+warnings.length+'. Apri Controlla cartelle precedenti nelle Impostazioni.');
  }
  // Preserve the active-folder context through the outer click handler.
  if(currentFailure)throw new Error('Cartella attuale: '+errText(currentFailure),{cause:currentFailure});
}
async function reconcileHistoricalFolders(user,latest,emails){
  const stamp=epoch,guard=()=>current(user,stamp)&&filesGuard();
  const warnings=[];
  try{
    const history=await cloudFilesDirectory.history();
    for(const entry of history.filter(x=>x.folderId!==latest.folderId)){
      if(!guard())throw Error('Sessione terminata.');
      try{await filesService(entry).reconcile(emails);}
      catch(e){warnings.push({entry,message:errText(e)});}
    }
  }catch(e){warnings.push({entry:null,message:errText(e)});}
  if(!guard())throw Error('Sessione terminata.');
  cloudFilesView.historyStatus=warnings.length?'Accessi delle cartelle precedenti da verificare: '+warnings.length+'. Apri Controlla cartelle precedenti.':'Accessi delle cartelle precedenti verificati.';
  refreshIndicators();return warnings;
}
async function reviewHistoricalFolders(user){
  if(cloudSession?.role!=='owner')throw Error('Solo il proprietario gestisce gli accessi.');
  const stamp=epoch,guard=()=>current(user,stamp)&&filesGuard(),latest=await cloudFilesDirectory.read();
  if(!guard()||!latest)throw Error('Configura prima la cartella allegati.');
  const entries=(await cloudFilesDirectory.history()).filter(x=>x.folderId!==latest.folderId);
  if(!guard())throw Error('Sessione terminata.');
  const overlay=document.createElement('div');overlay.className='modal-backdrop';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','Cartelle allegati precedenti');
  const box=document.createElement('div');box.className='modal cloud-members-modal';
  box.innerHTML='<header class="cloud-members-header"><h2>Cartelle allegati precedenti</h2><p>Non sono più usate per i nuovi documenti. Gli accessi storici possono essere controllati separatamente. La cartella attuale non viene modificata.</p></header><section class="cloud-members-section" data-history-list></section><p role="status" data-history-result></p><footer class="cloud-members-footer"><button type="button" class="btn" data-history-close>Chiudi</button><button type="button" class="btn primary" data-history-check>Verifica accessi precedenti</button></footer>';
  const list=box.querySelector('[data-history-list]'),result=box.querySelector('[data-history-result]'),check=box.querySelector('[data-history-check]');
  function render(warnings=null){
    list.replaceChildren();
    for(const entry of entries){
      const section=document.createElement('div');section.className='cloud-history-row';
      const title=document.createElement('strong');title.textContent=entry.folderName;
      const link=document.createElement('a');link.textContent='Apri in Google Drive';link.href='https://drive.google.com/drive/folders/'+encodeURIComponent(entry.folderId);link.target='_blank';link.rel='noopener noreferrer';
      section.append(title,link);
      const message=warnings?.find(x=>x.entry?.folderId===entry.folderId)?.message;
      if(warnings){const note=document.createElement('p');note.textContent=message||(warnings.some(x=>!x.entry)?'Verifica non completata.':'Accessi verificati.');section.append(note);}
      list.append(section);
    }
    if(!entries.length)list.textContent='Non ci sono cartelle precedenti.';
    check.disabled=!entries.length;
  }
  box.querySelector('[data-history-close]').onclick=()=>overlay.remove();
  check.onclick=async()=>{
    check.disabled=true;result.textContent='Verifica in corso…';
    try{
      if(!filesConnected())throw Error('Collega prima Google Drive per gli allegati.');
      const api=cloudAccess(getFirestore(firebaseApp),user,guard,activeSettings.spaceId);
      const {members}=await api.list();
      const warnings=await reconcileHistoricalFolders(user,latest,members.map(m=>m.email));
      if(!overlay.isConnected)return;
      render(warnings);result.textContent=warnings.length?'Le cartelle non verificabili vanno controllate direttamente in Drive. Se il permesso è ereditato, verifica la cartella superiore. Nessun permesso di altre cartelle è stato modificato.':'Verifica completata.';
    }catch(e){result.textContent=errText(e);}
    finally{check.disabled=!entries.length;}
  };
  render();overlay.append(box);document.body.append(overlay);
}
async function openCloudDocument(id){
  await restoreCloudFiles();
  const service=filesService(),record=await store.current();
  const meta=cloudDocuments(record.state).find(a=>a.id===id);if(!meta)throw Error('Documento non presente nell’archivio.');
  let blob;
  try{blob=await service.get(meta);}
  catch(e){
    if(!/File Drive non autorizzato/.test(e.message))throw e;
    if(!await ask('Autorizza il documento Drive','Google richiede l’autorizzazione per questo file. Seleziona Quadra-'+meta.id+'.qdoc nella cartella condivisa.',[['Annulla',false],['Seleziona file',true]]))return;
    await attachmentDrive.prepare();
    const picked=await attachmentDrive.pick('cloud-file');if(!picked||picked.id!==meta.drive_file_id)throw Error('File diverso dal documento richiesto.');
    blob=await service.get(meta);
  }
  if(!filesGuard())return;
  const href=URL.createObjectURL(blob),a=document.createElement('a');a.href=href;a.download=meta.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),30000);
}
async function verifyResetOwner(user,s,{fresh=false}={}){
  const stamp=epoch;
  if(!current(user,stamp)||!user.emailVerified)return false;
  if(s.mode==='cloud'){
    if(cloudSession?.role!=='owner'||cloudSession.id!==s.spaceId)return false;
    if(fresh){
      const spaces=await cloudAccess(getFirestore(firebaseApp),user,()=>current(user,stamp)).read();
      return current(user,stamp)&&spaces.some(x=>x.id===s.spaceId&&x.role==='owner');
    }
    return true;
  }
  // An individual archive has no family collaborator role. A Drive archive
  // is eligible only if the connected account actually owns its data folder.
  if(s.mode==='drive'){
    if(!drive.valid()||drive.identity?.permissionId!==s.account)return false;
    try{
      const data=await drive.json('files/'+encodeURIComponent(s.data.id)+'?fields=id,ownedByMe,trashed');
      return current(user,stamp)&&drive.valid()&&drive.identity?.permissionId===s.account&&data.id===s.data.id&&data.ownedByMe===true&&!data.trashed;
    }catch(_){return false;}
  }
  return s.mode==='local'||s.mode==='folder';
}
async function refreshResetOwner(user,s){
  const stamp=epoch;
  const allowed=await verifyResetOwner(user,s);
  if(current(user,stamp)){resetOwner=allowed;refreshIndicators();}
}
function resetBusy(){
  return syncBusy||pendingSerial||dirty||timer||autoQueued||cloudBackupPromise||pendingDocument||window.QuadraPendingOperations?.()||document.querySelector('.modal-backdrop');
}
async function restartOwnerSetup(user,s){
  if(resetBusy())throw Error('Attendi il completamento delle operazioni e chiudi le finestre di modifica.');
  if(!await verifyResetOwner(user,s,{fresh:true}))throw Error('Solo il proprietario dell’archivio può ripetere la configurazione.');
  if(!await ask('Vuoi davvero ripartire da zero?','Ripeterai l’accesso e la scelta dell’archivio e del profilo. I dati, i documenti, gli inviti e i backup esistenti non vengono cancellati.',[['No',false],['Sì',true]]))return;
  if(resetBusy())throw Error('Attendi la conclusione delle operazioni e riprova.');
  if(!await verifyResetOwner(user,s,{fresh:true}))throw Error('Autorizzazione del proprietario non disponibile.');
  if(resetBusy())throw Error('È iniziata un’altra operazione. Riprova.');
  resetInProgress=true;root.inert=true;
  clearTimeout(timer);timer=null;clearInterval(interval);cloudUnwatch?.();cloudUnwatch=null;
  statusObserver.disconnect();epoch++;opened=false;
  try{
    await resetQuadraDevice({local:localStorage,session:sessionStorage,disconnect:logout});
    location.replace(path+'/');
  }catch(error){root.inert=false;resetInProgress=false;fatal(error);}
}
function installControls(user,s){
  window.QuadraControlServices=()=>'<div class="control-services">'+[['archive','Archivio e sincronizzazione'],['files','Google Drive · allegati'],['backup','Backup'],['calendar','Google Calendar']].map(([key,label])=>'<div class="control-service"><strong>'+label+'</strong><p role="status" data-control-service="'+key+'" '+(key==='calendar'?'data-control-calendar':'')+'>Stato in verifica…</p></div>').join('')+'</div>';

  resetOwner=s.mode==='cloud'?cloudSession?.role==='owner'&&cloudSession.id===s.spaceId:s.mode==='local'||s.mode==='folder';
  window.QuadraDrive={startup:async()=>{},controls:()=>['drive','cloud'].includes(s.mode)?'<button type="button" class="btn sm" data-account-drive>Sincronizza</button>':''};
  window.QuadraLocalFolder={...window.QuadraLocalFolder,persist:async()=>{schedule();},controls:()=>renderAccountPanel(user,s,statusText,activeProfile,cloudSession,cloudBackupView,cloudFilesView,resetOwner)};
  window.QuadraAccountStorage=()=>({data_dir:s.mode==='cloud'?'Firestore / spazio familiare':s.mode==='drive'?'Google Drive / '+s.data.name+' (copia locale su questo dispositivo)':s.mode==='folder'?s.dataName+' (copia locale nel browser)':'Archivio privato del browser',backup_dir:s.mode==='drive'?'Google Drive / '+s.backup.name:s.mode==='folder'?s.backupName:'Download sul dispositivo',directory_picker_available:false,data_dir_locked:true});
  window.QuadraDriveBackup=s.mode==='drive'?()=>serial(async()=>{check();const file=await engine.backup();setStatus('Backup Drive verificato: '+file.name);return file.name;}):s.mode==='folder'?()=>serial(async()=>{check();const name=await folderEngine.snapshot('backup');setStatus('Backup verificato: '+name);return name;}):null;
  window.QuadraSettings=installSettings(root,s.mode,pwaUpdates,callbackResult==='calendar-linked'?'alerts':callbackResult?'data':'account');
  statusObserver.observe(root,{childList:true,subtree:true});
  document.addEventListener('click',async e=>{
    const el=e.target.closest('button');if(!el||handlingAccount||pwaUpdates?.applying)return;
    let cmd=['connect','keep','sync','backup','config','logout','permitdata','permitbackup','foldercopy','profile','family-access','cloud-backup-connect','cloud-backup-config','cloud-backup-now','cloud-files-connect','cloud-files-keep','cloud-files-config','cloud-files-share','cloud-files-history','device-reset'].find(k=>el.hasAttribute('data-account-'+k));
    if(el.hasAttribute('data-account-drive'))cmd=s.mode==='cloud'||driveConnected()?'sync':'connect';
    if(!cmd)return;
    if(syncBusy&&(cmd==='sync'||cmd==='connect'))return;
    handlingAccount=true;el.disabled=true;el.setAttribute('aria-busy','true');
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
        void refreshResetOwner(user,activeSettings);
      }else if(cmd==='sync'){
        if(s.mode!=='cloud'&&!driveConnected()&&!(await restoreDriveSession(user,activeSettings,epoch))){notify('Premi Sincronizza nella barra in alto o Rinnova accesso Drive.',true);return;}
        if(document.querySelector('.modal-backdrop'))throw Error('Chiudi prima le finestre di modifica.');
        await sync();
        if(s.mode==='drive')void refreshResetOwner(user,activeSettings);
      }else if(cmd==='cloud-files-connect'){
        await connectCloudFiles(user,s);
      }else if(cmd==='cloud-files-keep'){
        await keepCloudFiles(user,s);
      }else if(cmd==='cloud-files-config'){
        await connectCloudFiles(user,s,{configure:true});
      }else if(cmd==='cloud-files-share'){
        const stamp=epoch;
        try{await shareCloudFiles(user);}
        finally{await reconnectBackupFromFiles(user,stamp);}
      }else if(cmd==='cloud-files-history'){
        await reviewHistoricalFolders(user);
      }else if(cmd==='cloud-backup-connect'){
        await connectCloudBackup(user,s);
      }else if(cmd==='cloud-backup-config'){
        await connectCloudBackup(user,s,{configure:true});
      }else if(cmd==='cloud-backup-now'){
        await runCloudBackup(false);notify('Backup JSON verificato.');
      }else if(cmd==='family-access'){
        await cloudMembersDialog(user);
      }else if(cmd==='device-reset'){
        await restartOwnerSetup(user,activeSettings);
      }else if(cmd==='profile'){
        localStorage.removeItem(profileKey(window.QuadraAccountNamespace));location.reload();
      }else if(cmd==='backup'){await window.QuadraDriveBackup();notify('Backup Drive completato.');}
      else if(cmd==='config'||cmd==='logout'){
        if(!(await ask(cmd==='logout'?'Uscire da Quadra?':'Configurare un altro archivio?','Esporta un backup e controlla la sincronizzazione prima di cambiare archivio. I dati locali precedenti restano sul dispositivo.',[['Annulla',false],['Continua',true]])))return;
        clearTimeout(timer);timer=null;clearInterval(interval);await queue;drive.clear();attachmentDrive.clear();backupDrive.clear();
        if(cmd==='logout'){clearDriveSessions(sessionStorage);await logout();}
        else sessionStorage.setItem(preferenceKey(config.projectId,user.uid)+':configure','1');
        location.reload();
      }
    }catch(e){notify(errText(e),true);if(cmd==='cloud-files-history'){cloudFilesView.historyStatus=errText(e);refreshIndicators();}else if(cmd.startsWith('cloud-files-'))filesStatus(errText(e));else if(cmd.startsWith('cloud-backup-'))backupStatus(errText(e));else setStatus(errText(e));}finally{handlingAccount=false;if(el.isConnected){el.disabled=false;el.removeAttribute('aria-busy');}refreshIndicators();}
  });
  if(s.mode==='cloud'){
    window.QuadraCloudPutFile=async(meta,blob)=>{await restoreCloudFiles();return filesService().put(meta,blob);};
    window.QuadraCloudPortable=async record=>{
      await restoreCloudFiles();const docs={};for(const meta of cloudDocuments(record.state))docs[meta.id]=await filesService().get(meta);
      return {state:portableState(record.state),documents:docs};
    };
    document.addEventListener('click',e=>{
      const link=e.target.closest('a[href^="/api/attachments/"],a[href^="/api/statement-documents/"]');if(!link)return;
      e.preventDefault();e.stopPropagation();
      const id=new URL(link.href).pathname.split('/').pop();pendingDocument++;void openCloudDocument(id).catch(error=>notify(errText(error),true)).finally(()=>{pendingDocument--;});
    },true);
  }
  window.addEventListener('online',()=>{if(!pwaUpdates?.applying&&s.auto){if(folderEngine)void flushFolder();else requestAuto();}});
  window.addEventListener('offline',()=>setStatus('Offline: le modifiche restano sul dispositivo.'));
  if(s.mode==='cloud'){
    const refreshFiles=()=>{if(document.visibilityState==='visible'&&cloudFilesConfig&&!filesConnected())void restoreCloudFiles();};
    window.addEventListener('focus',refreshFiles);window.addEventListener('online',refreshFiles);document.addEventListener('visibilitychange',refreshFiles);
    const filesInterval=setInterval(()=>{if(!current(user,epoch)||!filesGuard()){clearInterval(filesInterval);return;}refreshFiles();},60000);
  }
  if(s.mode==='cloud'&&cloudSession?.role==='owner'){
    const checkBackup=()=>{if(document.visibilityState==='visible')void automaticCloudBackup();};
    window.addEventListener('focus',checkBackup);document.addEventListener('visibilitychange',checkBackup);window.addEventListener('online',checkBackup);
    // A local clock check only; no repeated archive downloads or backup uploads.
    interval=setInterval(checkBackup,60*60*1000);
  }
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
async function openArchive(user,raw,{connect,requireCache=false,pair=null,archive=null,connectMode='startup',strict=false,setup=false,acceptedInvite=false}){
  if(opened)return;
  const s=validSettings(raw),stamp=epoch;
  if(!current(user,stamp))return;
  // Read cached presence before loading scripts or creating a default archive.
  const namespace=archiveNamespace(config.projectId,user.uid,s);
  const hadCache=(requireCache||setup||s.mode==='cloud')?await cachedArchiveExists(indexedDB,namespace):false;
  if(s.mode==='cloud'){
    if(!cloudPilot)throw Error('Archivio cloud non disponibile in questa build.');
    const spaces=await cloudAccess(getFirestore(firebaseApp),user,()=>current(user,stamp)).read();
    cloudSession=spaces.find(x=>x.id===s.spaceId)||null;
    if(!cloudSession)throw Object.assign(Error('Accesso allo spazio familiare non autorizzato.'),{code:'quadra/cloud-access-revoked'});
  }
  if(requireCache&&!hadCache)throw Error('Su questo dispositivo non esiste ancora una copia: collega Google Drive.');
  if(!current(user,stamp))return;
  window.QuadraAccountNamespace=namespace;
  window.QuadraCloudPilot=s.mode==='cloud';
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
    let cloudFamilyPrepared=false;
    if(s.mode==='cloud'){
      const db=getFirestore(firebaseApp),guard=()=>current(user,stamp);
      const cloud=new CloudArchive({db,user,space:s.spaceId,validate:window.QuadraData.validate,guard});
      engine=new CloudSync({archive:cloud,store,validate:window.QuadraData.validate,guard,canApply:()=>!document.querySelector('.modal-backdrop')});
      const head=await cloud.head(),base=await store.read('cloud-base');
      if(!head){
        if(base||cloudSession.role!=='owner')throw Error('Archivio cloud non inizializzato o non disponibile.');
        if(!(await ask('Inizializzare il tuo archivio familiare?','Verrà creato un archivio familiare vuoto. Nessun archivio Drive o locale sarà migrato.',[['Annulla',false],['Crea archivio familiare',true]])))throw Error('Inizializzazione annullata.');
        await familyWizard(user,stamp);cloudFamilyPrepared=true;
        const result=await engine.sync('initialize');
        if(result.status!=='synced')throw Error('Inizializzazione cloud non riuscita.');
      }else{
        if(!acceptedInvite&&!base&&hadCache&&!(await ask('Recuperare lo spazio cloud?','La copia locale precedente verrà conservata per il recupero.',[['Annulla',false],['Recupera',true]])))throw Error('Recupero annullato.');
        // A newly accepted invitation must recover from the authorized server,
        // never publish changes from a cache belonging to the former membership.
        // CloudSync checkpoints the old local record before replacing it.
        const result=await engine.sync(acceptedInvite&&hadCache?'restore-remote':base?'startup':'recover');
        if(result.status!=='synced')throw Error('Archivio cloud non aperto: '+(statuses[result.status]||result.status));
      }
      const record=await store.current();
      if(cloudSession.role==='editor'){
        const member=rememberedMember(record.state,cloudSession.profileId);
        if(!member)throw Error('Profilo associato non disponibile. Contatta il proprietario.');
        rememberProfile(member);cloudFamilyPrepared=true;
      }
      window.QuadraCloudValidateWrite=async(value,changes,options)=>{
        if(!guard())throw Error('Sessione terminata.');
        if(options.fromDisk)return;
        const local=await store.current(),baseline=await store.read('cloud-base');
        splitCloud(value,changes.documents??local.documents);
        const delta=diffCloud(baseline?.state??local.state,value);
        if(cloudSession.role==='editor'&&delta.puts.some(x=>x.row.collection==='members')||cloudSession.role==='editor'&&delta.removes.some(k=>k.startsWith('members~')))throw Error('Solo il proprietario può modificare i componenti.');
      };
      setStatus('Archivio familiare sincronizzato.');
    }else if(s.mode==='drive'){
      rememberDriveSession(user,s);
      engine=new ArchiveSync({drive,store,codec:window.QuadraData,settings:s,guard:()=>current(user,stamp),canApply:()=>!document.querySelector('.modal-backdrop')});
      if(connect){
        // Existing local revisions must not be discarded silently. A verified
        // base uses the normal conflict-aware resume; a first recovery only
        // downloads, with a checkpoint and explicit consent if local data exists.
        if(setup&&connectMode==='recover'&&hadCache){
          const base=await store.read('drive-base');
          if(base)connectMode='resume';
          else if(!(await ask('Recuperare l’archivio Drive?','Esiste già una copia nel browser. Verrà conservata come copia di recupero.',[['Annulla',false],['Recupera',true]])))throw Error('Recupero annullato.');
        }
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
    saveDraft(user,null);
    const familyAdded=cloudFamilyPrepared?false:await familyWizard(user,stamp);
    if(!current(user,stamp))return;
    installControls(user,s);
    opened=true;
    if(callbackResult&&sessionStorage.getItem('quadra-files-oauth-return')===user.uid){sessionStorage.removeItem('quadra-files-oauth-return');location.hash='settings';}
    if(familyAdded)location.hash='overview';
    window.QuadraCalendar=installCalendar({namespace,clientId:driveConfig.clientId,longDrive,user,remember:rememberDevice,callbackResult,guard:()=>opened&&current(user,stamp),snapshot:async()=>(await store.current()).state,prepare:()=>drive.prepareToken(),model:{occurrences:(...a)=>window.getCalendarOccurrences(...a),slot:(...a)=>window.recurrenceSlot(...a),planDates:(...a)=>window.planDates(...a)}});
    await scriptLoad('/app.js');
    if(callbackResult==='calendar-linked')location.hash='settings';
    void window.QuadraCalendar.start();
    if(s.mode==='drive')void refreshResetOwner(user,s);
    if(s.mode==='cloud'){
      let seen=(await store.read('cloud-base'))?.revision||0;
      const onCloudError=error=>{
        if(!current(user,stamp))return;
        if(error?.code==='permission-denied')fatal(error);
        else setStatus('Ascolto cloud non disponibile. '+errText(error));
      };
      const stopHead=engine.archive.watch(revision=>{if(revision!==seen){seen=revision;schedule();}},onCloudError);
      cloudUnwatch=stopHead;
      if(cloudSession.role==='editor'){
        const stopMember=cloudAccess(getFirestore(firebaseApp),user,()=>current(user,stamp))
          .watchMembership(s.spaceId,cloudSession.profileId,onCloudError,onCloudError);
        cloudUnwatch=()=>{stopHead();stopMember();};
      }
      void loadCloudFiles(user,s,stamp);
      if(cloudSession.role==='owner')void loadCloudBackup(user,s,stamp);
      if(familyAdded)schedule();
    }else if(folderEngine)void flushFolder();
    else if(engine&&s.auto){if(familyAdded)schedule();else requestAuto();}
  }catch(e){fatal(e);}
}
function fatal(e){
  // Invalidate the account guard before touching the DOM, so in-flight work cannot reopen the archive.
  epoch++;opened=false;dirty=false;clearTimeout(timer);timer=null;clearInterval(interval);cloudUnwatch?.();cloudUnwatch=null;statusObserver.disconnect();drive.clear();backupDrive.clear();attachmentDrive.clear();
  document.querySelectorAll('.modal-backdrop').forEach(el=>el.remove());
  const canRejoin=cloudPilot&&!!auth.currentUser?.emailVerified&&(e?.code==='quadra/cloud-access-revoked'||(e?.code==='permission-denied'&&activeSettings?.mode==='cloud'));
  root.innerHTML=baseHTML('QUADRA','Impossibile aprire l’archivio','<p>Le copie esistenti sono conservate. Riprova senza cancellare i dati del browser.</p>'+(canRejoin?'<p class="welcome-note">Se il proprietario ti ha inviato un nuovo codice, accettalo per riattivare l’accesso. Nessun dato del dispositivo verrà cancellato.</p>':'')+'<div class="welcome-actions"><button class="btn primary" data-retry>Riprova</button>'+(canRejoin?'<button class="btn" data-cloud-rejoin>Accetta nuovo invito</button>':'')+'<button class="btn" data-logout>Esci</button></div>');
  failure(e);button('retry',()=>location.reload());button('logout',async()=>{await logout();location.reload();});
  if(canRejoin)button('cloud-rejoin',()=>{const user=auth.currentUser;if(!user?.emailVerified)return;saveDraft(user,{mode:'cloud',step:3});location.reload();});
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
  if(callbackResult==='linked'&&setup?.uid===user.uid&&(setup.wizard===2||typeof setup.recover==='boolean')&&Date.now()-setup.at<15*60*1000){await folderWizard(user,s,{callback:true});return;}
  const draft=draftFor(user);
  if(reconfigure){saveDraft(user,null);chooseStorage(user,s);return;}
  if(draft?.step===3){if(draft.mode==='drive')await folderWizard(user,s);else if(draft.mode==='cloud'&&cloudPilot)await cloudWizard(user,s);else await localSetup(user,s);return;}
  if(draft||!s)chooseStorage(user,s);else await resume(user,s,{freshLogin:explicit});
}
// Check only the static service worker script; no Firestore quota consumed.
pwaUpdates=installPwaUpdates({workerUrl:path+'/sw.js',scope:path+'/',root,
  canApply:()=>opened&&!resetInProgress&&!loading&&!handlingAccount&&!pendingSerial&&!syncBusy&&!autoQueued&&!timer&&!dirty&&!cloudBackupPromise&&!pendingDocument&&!filesRenewal&&!backupRenewal&&!window.QuadraCalendar?.busy&&!window.QuadraPendingOperations?.()&&!document.querySelector('.modal-backdrop'),
  onUnlock:()=>{if(dirty)armSync();}
});
auth.authStateReady().then(async()=>{
  if(mode==='redirect'){try{if(await getRedirectResult(auth))freshLogin=true;}catch(e){redirectError=e;}}

  onAuthStateChanged(auth,async user=>{
    if(resetInProgress)return;
    if(opened||window.QuadraAccountNamespace){if(!user||user.uid!==uid){epoch++;clearTimeout(timer);clearInterval(interval);cloudUnwatch?.();cloudUnwatch=null;drive.clear();backupDrive.clear();attachmentDrive.clear();clearDriveSessions(sessionStorage);root.replaceChildren();location.reload();}return;}
    if(!user){epoch++;login();return;}
    if(uid&&uid!==user.uid){epoch++;drive.clear();clearDriveSessions(sessionStorage);localStorage.setItem('quadra-drive-logout-v1','1');}
    try{await accountReady(user);}catch(e){fatal(e);}
  });
}).catch(fatal);
