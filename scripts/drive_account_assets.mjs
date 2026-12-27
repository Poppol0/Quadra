// Adapt only generated web assets. Desktop and Android offline sources stay unchanged.
import {adaptAccountUI} from './drive_account_ui.mjs';
export function required(s,a,b){
  if(!s.includes(a))throw new Error('Adattamento Quadra non riuscito: '+a.slice(0,120));
  return s.replace(a,b);
}
export function adaptAccountAssets({html,runtime,app,notifications,manifest},config,prefix=''){
  const swap=required;
  const scripts=[...html.matchAll(/<script defer src="([^"]+)"><\/script>/g)].map(m=>m[1]);
  if(scripts.at(-1)!=='/app.js'||!scripts.includes('/browser-runtime.js')||!scripts.includes('/local-target.js'))throw new Error('Ordine script Quadra non valido');
  html=html.replace(/<script defer src="[^"]+"><\/script>\s*/g,'');
  if(!/<meta http-equiv="Content-Security-Policy"[^>]+>/.test(html))throw new Error('CSP originale mancante');
  const policy=["default-src 'self'","script-src 'self' https://accounts.google.com https://apis.google.com https://www.gstatic.com https://*.googleapis.com","style-src 'self' 'unsafe-inline' https://accounts.google.com","img-src 'self' blob: data: https://*.googleusercontent.com https://www.gstatic.com","connect-src 'self' blob: https://accounts.google.com https://*.googleapis.com https://apis.google.com https://"+config.authDomain,"frame-src 'self' https://accounts.google.com https://docs.google.com https://drive.google.com https://"+config.authDomain,"object-src 'none'","base-uri 'none'","form-action 'self'"].join('; ');
  html=html.replace(/<meta http-equiv="Content-Security-Policy"[^>]+>/,'<meta http-equiv="Content-Security-Policy" content="'+policy+'">');
  html=swap(html,'</head>','<link rel="stylesheet" href="/account.css">\n<script defer src="/startup-recovery.js"></script>\n<script type="module" src="/account-start.js"></script>\n</head>');
  html=html.replace('Contabilita familiare offline, senza cloud.','Contabilità familiare con archivio personale.').replace('Contabilità familiare locale.','Contabilità familiare con archivio personale.');
  runtime=swap(runtime,"const request = indexedDB.open('quadra-online', 1);","if(!window.QuadraAccountNamespace||window.QuadraAccountGuard?.()!==true) { reject(new Error('Sessione Quadra assente')); return; }\n    const request = indexedDB.open('quadra-account-'+window.QuadraAccountNamespace, 1);");
  runtime=swap(runtime,"    validate(value);\n    let conflict","    validate(value);\n    await window.QuadraCloudValidateWrite?.(value,changes,options);\n    let conflict");
  runtime=swap(runtime,"    const db = await database;\n    return new Promise","    if(window.QuadraAccountGuard?.()!==true)throw new Error('Sessione terminata');\n    const db = await database;\n    if(window.QuadraAccountGuard?.()!==true)throw new Error('Sessione terminata');\n    return new Promise");
  runtime=swap(runtime,"        const current = event.target.result;\n        if (!current || current.revision !== expectedRevision)","        const current = event.target.result;\n        if (window.QuadraAccountGuard?.()!==true || !current || current.revision !== expectedRevision)");
  runtime=swap(runtime,"          const current = event.target.result || { revision: 0, state: initial, documents: {} };","          if(window.QuadraAccountGuard?.()!==true){store.transaction.abort();return;}\n          const current = event.target.result || { revision: 0, state: initial, documents: {} };");
  runtime=swap(runtime,"  document.addEventListener('DOMContentLoaded', () => {","  const observeDocuments = () => {");
  runtime=swap(runtime,"    hydrateFiles();\n  });\n  window.addEventListener('pagehide'","    hydrateFiles().catch(()=>{});\n  };\n  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',observeDocuments,{once:true});else observeDocuments();\n  window.addEventListener('pagehide'");
  runtime=swap(runtime,"  window.fetch = async (input, options = {}) => {","  let pendingOperations=0;\n  window.QuadraPendingOperations=()=>pendingOperations;\n  window.fetch = async (input, options = {}) => {");
  runtime=swap(runtime,"    try {\n      if (url.pathname === '/api/state'","    pendingOperations++;\n    try {\n      if (url.pathname === '/api/state'");
  runtime=swap(runtime,"    } catch (error) { return json({ error: error.message }, 409); }","    } catch (error) { return json({ error: error.message }, 409); } finally { pendingOperations--; }");
  runtime=swap(runtime,"new URL(typeof input === 'string' ? input : input.url, location.href)","new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)");
  runtime=swap(runtime,"    try {\n      if (url.pathname === '/api/state'","    try {\n      if(window.QuadraAccountGuard?.()!==true)return json({error:'Sessione terminata'},401);\n      if (url.pathname === '/api/state'");
  runtime=swap(runtime,"      if (url.pathname === '/api/state' && method === 'GET')", "      if(window.QuadraCloudPilot && method==='POST' && url.pathname==='/api/archives/restore')return json({error:'Ripristino non disponibile nello spazio cloud Beta'},409);\n      if (url.pathname === '/api/state' && method === 'GET')");
  runtime=swap(runtime,"          blob = new Blob([blob], { type: mime });","          blob = new Blob([blob], { type: mime });\n          if(window.QuadraCloudPilot){if(!window.QuadraCloudPutFile)throw Error('Collega il Drive allegati');meta=await window.QuadraCloudPutFile(meta,blob);}");
  runtime=swap(runtime,"record.documents[meta.id] = blob;","if(!window.QuadraCloudPilot)record.documents[meta.id] = blob;");
  runtime=swap(runtime,"item.attachments.push(meta); record.documents[meta.id] = blob;","item.attachments.push(meta); if(!window.QuadraCloudPilot)record.documents[meta.id] = blob;");
  runtime=swap(runtime,"const blob = record.documents?.[id];","if(window.QuadraCloudPilot)continue;\n      const blob = record.documents?.[id];");
  runtime=swap(runtime,"await QuadraData.backup(await current())","await QuadraData.backup(window.QuadraCloudPortable?await window.QuadraCloudPortable(await current()):await current())");
  runtime=swap(runtime,"const blob = await QuadraData.backup(await current());","const blob = await QuadraData.backup(window.QuadraCloudPortable?await window.QuadraCloudPortable(await current()):await current());");
  runtime=swap(runtime,"return QuadraData.backup(value);","return QuadraData.backup(window.QuadraCloudPortable?await window.QuadraCloudPortable(value):value);");
  runtime=swap(runtime,"if (url.pathname === '/api/storage') return json({","if (url.pathname === '/api/storage') return json(window.QuadraAccountStorage?.() || {");
  runtime=swap(runtime,"      if (url.pathname === '/api/backup/save-to-folder' && method === 'POST') {\n        const blob","      if (url.pathname === '/api/backup/save-to-folder' && method === 'POST') {\n        if(window.QuadraDriveBackup)return json({name:await window.QuadraDriveBackup()});\n        const blob");
  app=swap(app,'Nessuna sincronizzazione cloud in questa versione.','Se hai collegato Google Drive, la sincronizzazione e i backup usano le cartelle da te scelte.');
  app=app.replace('Dati conservati sul dispositivo.','Archivio personale sul dispositivo e, se collegato, su Drive.');
  app=app.replace('Esporta ZIP</button>','Salva backup</button>');
  // A selected family profile is a default payer, not a permission or an audit identity.
  app=swap(app,"owner:familyMembers()[0]?.name||'Famiglia'","owner:(familyMembers().find(m=>m.id===window.QuadraActiveMemberId)||familyMembers()[0])?.name||'Famiglia'");
  app=swap(app,"a.owner===familyMembers()[0]?.name","a.owner===(familyMembers().find(m=>m.id===window.QuadraActiveMemberId)||familyMembers()[0])?.name");
  // Fix only generated account/PWA UI; keep the standalone desktop source.
  app=swap(app,"async function persistLocal(){\n  await fetchJSON","async function persistLocal(){\n  window.QuadraData.normalizeCategories(state);\n  await fetchJSON");
  app=swap(app,"function defaultCategory(name){return (state.categories||[]).find(c=>c.name===name)?.id||'Da classificare';}","function defaultCategory(name){return (state.categories||[]).find(c=>c.name===name)?.id||(state.categories||[]).find(c=>c.name==='Da classificare')?.id||'Da classificare';}");
  const oldCatalogStart=app.indexOf("async function addMissingLegacyCategories(){"),oldCatalogEnd=app.indexOf("async function ensureCategoryCatalog(){",oldCatalogStart);
  if(oldCatalogStart<0||oldCatalogEnd<oldCatalogStart)throw Error('Legacy category adapter missing');
  app=app.slice(0,oldCatalogStart)+"async function addMissingLegacyCategories(){return window.QuadraData.normalizeCategories(state);}\n"+app.slice(oldCatalogEnd);
  app=adaptAccountUI(app);
  // Cloud files are retrieved only on an explicit click, never as background thumbnails.
  app=swap(app,"a.mime_type.startsWith('image/')?`<img loading=","a.mime_type.startsWith('image/')&&!window.QuadraCloudPilot?`<img loading=");
  // Late UI events and hash changes must not redraw a closed or revoked account.
  app=swap(app,'function render(){','function render(){\n if(window.QuadraAccountGuard?.()!==true)return;');
  // Per-account notification preferences and deduplication. Theme can remain device-wide.
  notifications=notifications.replace(/localStorage\.getItem\((NOTIFY_KEY|key)\)/g,"localStorage.getItem(window.QuadraAccountNamespace+':'+$1)").replace(/localStorage\.setItem\((NOTIFY_KEY|key),/g,"localStorage.setItem(window.QuadraAccountNamespace+':'+$1,");
  manifest=JSON.parse(manifest);
  // Preserve the installed web app's identity and origin.
  manifest.name='Quadra';manifest.description='Contabilità familiare con archivio personale.';
  if(prefix){
    if(prefix!=='/beta')throw new Error('Percorso di collaudo non valido');
    html=html.replace(/\b(src|href)="\/(?!\/)/g,'$1="'+prefix+'/');
    runtime=swap(runtime,"network('/initial-state.json')","network('"+prefix+"/initial-state.json')");
    app=app.replace('href="/"','href="'+prefix+'/index.html"');
    notifications=swap(notifications,"register('/sw.js',{scope:'/'})","register('"+prefix+"/sw.js',{scope:'"+prefix+"/'})");
    notifications=notifications.replace("url:'/#recurring'","url:'"+prefix+"/index.html#recurring'");
    manifest.id=prefix+'/quadra-account';
    manifest.name='Quadra Beta';manifest.short_name='Quadra Beta';
    manifest.start_url=prefix+'/index.html#overview';manifest.scope=prefix+'/';
    manifest.icons=manifest.icons.map(icon=>({...icon,src:prefix+icon.src}));
  }
  return {html,runtime,app,notifications,manifest:JSON.stringify(manifest,null,2),scripts};
}
export function releaseNotes(value){
  if(!value||typeof value.version!=='string'||!/^\d+\.\d+(?:\.\d+)?(?:[-.][a-z0-9]+)?$/i.test(value.version)||typeof value.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value.date)||!Array.isArray(value.changes)||value.changes.length<1||value.changes.length>5||value.changes.some(x=>typeof x!=='string'||!x.trim()||x.length>240))throw Error('Note di rilascio mancanti o non valide: aggiorna drive-web/release-notes.json.');
  return {version:value.version,date:value.date,changes:value.changes.map(x=>x.trim())};
}
export function makeWorker(shell,version,prefix='',notes=null){
  if(prefix!==''&&prefix!=='/beta')throw Error('Scope non valido');
  const family=prefix?'quadra-beta-shell-':'quadra-account-shell-';
  const info=notes?{...releaseNotes(notes),build:version}:null;
  return "const CACHE="+JSON.stringify(family+version)+"; const SHELL="+JSON.stringify(shell)+"; const PREFIX="+JSON.stringify(prefix)+"; const RELEASE="+JSON.stringify(info)+";\n"+
    "self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL.map(p=>new Request(p,{cache:'reload'}))))));\n"+
    "self.addEventListener('message',e=>{if(!e.source?.url)return;const u=new URL(e.source.url);if(u.origin!==location.origin||!u.pathname.startsWith(PREFIX+'/'))return;if(e.data?.type==='QUADRA_RELEASE_NOTES'){e.ports?.[0]?.postMessage(RELEASE);return;}if(e.data?.type==='QUADRA_ACTIVATE_UPDATE')e.waitUntil(self.skipWaiting());});\n"+
    "self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("+JSON.stringify(family)+")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));\n"+
    "self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin||!u.pathname.startsWith(PREFIX+'/'))return;const p=u.pathname===PREFIX+'/'?PREFIX+'/index.html':u.pathname;if(!SHELL.includes(p)||(e.request.mode==='navigate'&&p!==PREFIX+'/index.html'))return;e.respondWith(caches.open(CACHE).then(async c=>(await c.match(p))||fetch(e.request)));});\n";
}
export function configFromEnv(env){
  const names={apiKey:'QUADRA_FIREBASE_API_KEY',authDomain:'QUADRA_FIREBASE_AUTH_DOMAIN',projectId:'QUADRA_FIREBASE_PROJECT_ID',appId:'QUADRA_FIREBASE_APP_ID'};
  const read=k=>{const v=env[k]?.trim();if(!v)throw new Error('Variabile Vercel mancante: '+k);return v;};
  const firebase=Object.fromEntries(Object.entries(names).map(([k,v])=>[k,read(v)]));
  const drive={clientId:read('QUADRA_DRIVE_CLIENT_ID'),apiKey:read('QUADRA_PICKER_API_KEY'),appId:read('QUADRA_GOOGLE_PROJECT_NUMBER')};
  if(!/^[a-z0-9-]+$/.test(firebase.projectId)||!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(firebase.authDomain)||!/^\d+$/.test(drive.appId)||!new RegExp('^'+drive.appId+'-[a-zA-Z0-9_-]+\\.apps\\.googleusercontent\\.com$').test(drive.clientId))throw new Error('Configurazione Firebase/Google non valida: verifica dominio, ID e numero progetto.');
  return {firebase,drive};
}
