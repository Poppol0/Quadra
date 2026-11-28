import { cp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const target=process.argv[2];
if(!['android','web'].includes(target))throw new Error('Target non valido');
const original=resolve(root,'dist/online'),output=resolve(root,'dist',target);
await rm(original,{recursive:true,force:true});
await import('./build_online.mjs');
await rm(output,{recursive:true,force:true});
await cp(original,output,{recursive:true});
const read=name=>readFile(resolve(output,name),'utf8');
const write=(name,content)=>writeFile(resolve(output,name),content);
const replace=(s,a,b)=>{if(!s.includes(a))throw new Error('Adattamento non riuscito: '+a.slice(0,100));return s.replace(a,b);};
let html=await read('index.html');
for(const f of ['drive-sync.js','google-config.js','local-folder.js','iphone-backup.js']){
  html=replace(html,'<script defer src="/'+f+'"></script>\n','');
  await rm(resolve(output,f));
}
html=replace(html,'<script defer src="/dialogs.js"></script>','<script defer src="/dialogs.js"></script>\n<script defer src="/local-target.js"></script>');
html=html.replace('Contabilita familiare offline, senza cloud.','Contabilità familiare locale.');
// No third-party scripts or network synchronization in either local build.
html=html.replace('</head>','<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' blob: data:; connect-src \'self\' blob:; object-src \'none\'; base-uri \'none\'">\n</head>');
// Existing error UI uses an inline reload handler. Use an ordinary link instead.
let app=await read('app.js');
app=app.replace('<button class="btn" onclick="location.reload()">Riprova</button>','<a class="btn" href="/">Riprova</a>');
app=app.replace('Drive si sincronizza all’accesso e con il pulsante Sincronizza.','Nessuna sincronizzazione cloud in questa versione.');
app=app.replace('Drive solo durante la sincronizzazione.','Dati conservati sul dispositivo.');
app=app.replace('Il servizio resta locale su 127.0.0.1.','Il registro è conservato nella memoria privata dell’app.');
app=app.replace('Il selettore integrato è disponibile nell’app Desktop per Windows.','Per esportare una copia, usa il backup ZIP.');
app=app.replace('Salva ZIP nella cartella backup','Esporta ZIP');
app=app.replace('Salvalo nella cartella backup scelta oppure scaricane una copia manuale.','Esporta una copia fuori dall’app per proteggere i tuoi dati.');
app=app.replace("const blob=await response.blob();const url=URL.createObjectURL(blob);","const blob=await response.blob(); if(window.QuadraExport){await window.QuadraExport(blob,'Quadra_backup_completo.zip');return;} const url=URL.createObjectURL(blob);");
app=app.replace("toast('Backup completo ZIP scaricato: archivio, allegati e PDF.');","toast('Backup ZIP preparato.');");
await write('app.js',app);
let runtime=await read('browser-runtime.js');
runtime=runtime.replace("backup_dir: 'Download sul dispositivo'","backup_dir: 'Esportazione ZIP su richiesta'");
runtime=replace(runtime,"        const link = document.createElement('a'), href = URL.createObjectURL(blob);","        if(window.QuadraExport){await window.QuadraExport(blob,'Quadra_backup_completo.zip');return json({name:'Quadra_backup_completo.zip'});}\n        const link = document.createElement('a'), href = URL.createObjectURL(blob);");
// Preserve a record if a full-state edit removes references to documents.
await write('browser-runtime.js',runtime);
await cp(resolve(root,'online/local-target.js'),resolve(output,'local-target.js'));
const manifest=JSON.parse(await read('manifest.webmanifest'));
manifest.id='/quadra-local';manifest.name='Quadra';manifest.description='Contabilità familiare locale.';
manifest.icons=manifest.icons.map(x=>({...x,purpose:'any'}));
await write('manifest.webmanifest',JSON.stringify(manifest,null,2));
if(target==='android'){
  // Assets are already packaged in the APK, so no service worker is needed.
  await write('notifications.js',(await read('notifications.js')).replace("if(!window.isSecureContext||!('serviceWorker'in navigator))return;","return;"));
  html=html.replace('<link rel="manifest" href="/manifest.webmanifest">','');
  await rm(resolve(output,'sw.js'));
}else{
  const shell=['/','/index.html',...(await readdir(output)).filter(n=>/\.(js|css|json|png|svg|webmanifest)$/.test(n)).map(n=>'/'+n),'/vendor/fflate.js','/vendor/xlsx.js'];
  const hash=createHash('sha256');for(const file of shell.filter(p=>p!=='/'))hash.update(await readFile(resolve(output,'.'+file)));
  const version=hash.digest('hex').slice(0,16);
  await write('sw.js',"const CACHE='quadra-local-"+version+"'; const SHELL="+JSON.stringify(shell)+";\n"+
    "self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL))));\n"+
    "self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('quadra-local-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));\n"+
    "self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin||!SHELL.includes(u.pathname))return;e.respondWith(caches.open(CACHE).then(async c=>await c.match(u.pathname)||fetch(e.request)));});\n");
}
await write('index.html',html);
console.log('Build '+target+' pronta: '+output);
