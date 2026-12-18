// End-to-end test: the production source is built with fake configuration,
// wired to local emulators in this CI checkout only, then restored.
// No production Firebase credentials, accounts, or Drive contents are used.
import assert from 'node:assert/strict';
import {readFile,writeFile,stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,extname,sep} from 'node:path';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {initializeApp,deleteApp} from 'firebase/app';
import {getAuth,connectAuthEmulator,createUserWithEmailAndPassword,sendEmailVerification,applyActionCode,signOut} from 'firebase/auth';
import {chromium} from 'playwright';
import {MockDrive} from './mock-drive.mjs';
const project='demo-quadra-family';
const authHost='127.0.0.1:9099',firestoreHost='127.0.0.1:8089';
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,authHost);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,firestoreHost);
const root=fileURLToPath(new URL('../../',import.meta.url));
const webRoot=resolve(root,'dist/web');
const cfg={apiKey:'fake-api-key',authDomain:project+'.firebaseapp.com',projectId:project,appId:'1:123456789:web:0123456789abcdef'};
const ownerEmail='owner@example.test',memberEmail='member@example.test',password='Quadra-emulator-only-2026!';
const seedApp=initializeApp(cfg,'browser-test-seed'),seedAuth=getAuth(seedApp);
connectAuthEmulator(seedAuth,'http://'+authHost,{disableWarnings:true});
try{
  for(const email of [ownerEmail,memberEmail]){
    const {user}=await createUserWithEmailAndPassword(seedAuth,email,password);
    await sendEmailVerification(user);
    const res=await fetch('http://'+authHost+'/emulator/v1/projects/'+project+'/oobCodes');
    assert.ok(res.ok,'Read local email-verification code');
    const codes=(await res.json()).oobCodes;
    const code=codes.findLast(x=>x.email===email)?.oobCode;
    assert.ok(code,'Email-verification code available in emulator');
    await applyActionCode(seedAuth,code);
    await signOut(seedAuth);
  }
}finally{await deleteApp(seedApp);}
const source=resolve(root,'drive-web/start.mjs'),original=await readFile(source,'utf8');
function swap(s,a,b){assert.ok(s.includes(a),'Required test build hook: '+a);return s.replace(a,b);}
let testSource=swap(original,"import {getFirestore} from 'firebase/firestore';","import {getFirestore,connectFirestoreEmulator} from 'firebase/firestore';");
testSource=swap(testSource,"import {getAuth,setPersistence","import {connectAuthEmulator,getAuth,setPersistence");
testSource=swap(testSource,"// Cloud pilot is only exposed by the isolated Beta build.","connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});\nconnectFirestoreEmulator(getFirestore(firebaseApp),'127.0.0.1',8089);\n// Cloud pilot is only exposed by the isolated Beta build.");
// Only in this temporary emulator build, bypass the interactive OAuth/picker UI.
// All actual attachment/backup code still uses Drive.request against the mock API.
testSource=swap(testSource,"// Cloud pilot is only exposed by the isolated Beta build.",`
Drive.prototype.prepareToken=async function(){this.tokenReady=true;};
Drive.prototype.prepare=async function(){this.ready=true;this.tokenReady=true;};
Drive.prototype.authorize=async function({settings=null,guard=()=>true}={}){
 this.token='mock:'+auth.currentUser.email;this.expires=Date.now()+3600000;
 return this.identify(settings,guard);
};
Drive.prototype.pick=async function(kind){
 const rows=await this.json('files?fields=files(id,name,mimeType)');
 const file=rows.files.find(f=>kind==='folder'?f.name==='Quadra - Allegati cloud':f.mimeType==='application/octet-stream');
 return file?(kind==='folder'?this.folder(file.id):this.file(file.id)):null;
};
// Cloud pilot is only exposed by the isolated Beta build.`);
try{
 await writeFile(source,testSource);
 execFileSync(process.execPath,[resolve(root,'scripts/build_drive_account.mjs'),'--release'],{cwd:root,stdio:'inherit',env:{...process.env,QUADRA_FIREBASE_API_KEY:cfg.apiKey,QUADRA_FIREBASE_AUTH_DOMAIN:cfg.authDomain,QUADRA_FIREBASE_PROJECT_ID:project,QUADRA_FIREBASE_APP_ID:cfg.appId,QUADRA_DRIVE_CLIENT_ID:'123456789-demo.apps.googleusercontent.com',QUADRA_PICKER_API_KEY:'fake-picker-key',QUADRA_GOOGLE_PROJECT_NUMBER:'123456789'}});
}finally{await writeFile(source,original);}
const htmlPath=resolve(webRoot,'index.html');
const html=await readFile(htmlPath,'utf8');
await writeFile(htmlPath,swap(html,"connect-src 'self' blob:","connect-src 'self' blob: http://127.0.0.1:9099 http://127.0.0.1:8089"));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
 try{
   const url=new URL(req.url,'http://127.0.0.1');
   if(url.pathname==='/api/drive-session'){res.writeHead(200,{'content-type':'application/json'});res.end('{"enabled":false}');return;}
   let path=resolve(webRoot,'.'+decodeURIComponent(url.pathname));
   if(path!==webRoot&&!path.startsWith(webRoot+sep)){res.writeHead(403);res.end();return;}
   if((await stat(path)).isDirectory())path=resolve(path,'index.html');
   res.writeHead(200,{'content-type':types[extname(path)]||'application/octet-stream','cache-control':'no-store'});
   res.end(await readFile(path));
 }catch(e){if(!res.headersSent)res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser,owner,member;
const mockDrive=new MockDrive();
const waitUntil=async(predicate,label)=>{const end=Date.now()+45000;do{if(await predicate())return;await new Promise(r=>setTimeout(r,200));}while(Date.now()<end);assert.fail(label);};
async function openSettings(page,section){
 await page.evaluate(()=>{location.hash='settings';});
 const button=page.locator('[data-settings-open="'+section+'"]');
 await button.waitFor({state:'visible'});
 if(await button.getAttribute('aria-expanded')!=='true')await button.click();
 await page.locator('#settings-panel-'+section).waitFor({state:'visible'});
}
async function session(email){
 const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:1000}});
 // Prevent any request to real Firebase or Google accounts during the test.
 await ctx.route('**/*',route=>{const u=new URL(route.request().url());return u.origin==='https://www.googleapis.com'?mockDrive.route(route):u.protocol==='http:'&&u.hostname==='127.0.0.1'?route.continue():route.abort();});
 const page=await ctx.newPage();page.setDefaultTimeout(30000);
 page.on('pageerror',e=>console.error('Browser error:',e.message));
 await page.goto(origin+'/');
 await page.locator('#account-login input[name=email]').fill(email);
 await page.locator('#account-login input[name=password]').fill(password);
 await page.locator('#account-login button[type=submit]').click();
 await page.locator('label.storage-option').filter({hasText:'Archivio familiare cloud'}).click();
 await page.locator('#storage-choice button[type=submit]').click();
 await page.getByText('Non ci sono ancora spazi familiari.',{exact:true}).waitFor();
 return page;
}
const current=page=>page.evaluate(()=>window.QuadraBrowser.current());
// Poll the resolved boolean explicitly. An async predicate passed to
// waitForFunction can resolve the wait on a truthy Promise before the
// IndexedDB reads have returned true.
async function waitSynced(page,condition){
 const deadline=Date.now()+45000;
 let last=null;
 do{
   last=await page.evaluate(async condition=>{
     if(!window.QuadraBrowser||!window.QuadraOnlineReload)return {ready:false,reason:'runtime not loaded'};
     const [c,b]=await window.QuadraBrowser.access('readonly',(s,done)=>{
       const values=new Array(2);let pending=2;
       ['current','cloud-base'].forEach((key,i)=>{
         s.get(key).onsuccess=e=>{values[i]=e.target.result;if(--pending===0)done(values);};
       });
     });
     const status=document.querySelector('[data-account-status]')?.textContent||document.querySelector('[data-account-message]')?.textContent||'';
     if(!c||!b)return {ready:false,reason:'missing local record or cloud baseline',status};
     const selected=s=>s.transactions.find(t=>t.id===condition.id);
     const local=selected(c.state),remote=selected(b.state);
     const ready=condition.initial?b.state.accounts_initialized===true&&c.state.accounts_initialized===true:
       condition.missing?!local&&!remote:
       !!local&&!!remote&&local.amount_cents===condition.cents&&remote.amount_cents===condition.cents;
     return {ready,localRevision:c.revision,cloudRevision:b.revision,localAmount:local?.amount_cents??null,cloudAmount:remote?.amount_cents??null,localCount:c.state.transactions.length,cloudCount:b.state.transactions.length,status};
   },condition);
   if(last.ready===true)return last;
   await new Promise(resolve=>setTimeout(resolve,200));
 }while(Date.now()<deadline);
 assert.fail('Synchronization did not reach expected state: '+JSON.stringify({condition,last}));
}
async function setAmount(page,id,cents){
 const result=await page.evaluate(async({id,cents})=>{
   const state=await window.QuadraBrowser.load();
   if(cents===null)state.transactions=state.transactions.filter(t=>t.id!==id);
   else {
     const tx=state.transactions.find(t=>t.id===id);
     if(!tx)throw Error('Movement missing from local archive after synchronization: '+id);
     tx.amount_cents=cents;
   }
   const res=await fetch('/api/state',{method:'PUT',body:JSON.stringify(state)});
   return {ok:res.ok,message:(await res.json()).error};
 },{id,cents});
 assert.ok(result.ok,result.message);
 await page.evaluate(()=>window.QuadraOnlineReload());
}
try{
 browser=await chromium.launch({headless:true});
 owner=await session(ownerEmail);
 await owner.locator('[data-cloud-create] input[name=label]').fill('Famiglia collaudo');
 await owner.locator('[data-cloud-create] button[type=submit]').click();
 await owner.getByRole('button',{name:'Crea archivio familiare',exact:true}).click();
 await owner.locator('#family-setup input[name=member]').first().fill('Proprietario Test');
 await owner.locator('[data-add-person]').click();
 await owner.locator('#family-setup input[name=member]').nth(1).fill('Collaboratore Test');
 await owner.locator('#family-setup button[type=submit]').click();
 await owner.locator('[data-account-drive]').waitFor();
 await waitSynced(owner,{initial:true});
 assert.equal((await current(owner)).state.members.length,2);
 console.log('PASS: owner initializes real application template and family');
 // Older releases allowed a textual category reference in a transaction.
 // Reopen that valid historical archive, then create a bank account exactly
 // as a user would, with no initial balance or date.
 const oldId='legacy-catalog-test',rawCategory='Spese di prova / casa';
 const legacySaved=await owner.evaluate(async({oldId,rawCategory})=>{
   const s=await window.QuadraBrowser.load();
   s.transactions.push({id:oldId,occurred_on:'2026-12-05',amount_cents:100,kind:'expense',owner:'Proprietario Test',merchant:'Categoria storica',category:rawCategory});
   const r=await fetch('/api/state',{method:'PUT',body:JSON.stringify(s)});return {ok:r.ok,error:(await r.json()).error};
 },{oldId,rawCategory});
 assert.ok(legacySaved.ok,legacySaved.error);
 await waitSynced(owner,{id:oldId,cents:100});
 await owner.reload();await owner.locator('[data-account-drive]').waitFor();
 await waitUntil(async()=>owner.evaluate(async({oldId,rawCategory})=>{
   const c=await window.QuadraBrowser.current();
   const t=c.state.transactions.find(x=>x.id===oldId);
   return !!t&&t.category!==rawCategory&&c.state.categories.some(x=>x.id===t.category&&x.name===rawCategory);
 },{oldId,rawCategory}),'Legacy category not repaired');
 await owner.evaluate(()=>{location.hash='accounts';});
 await owner.getByRole('button',{name:'Nuovo conto',exact:true}).click();
 await owner.locator('#account-edit-form input[name=label]').fill('Conto prova');
 await owner.locator('#account-edit-form button[type=submit]').click();
 await owner.locator('#account-edit-form').waitFor({state:'hidden'});
 await waitUntil(async()=>owner.evaluate(async()=>{
   const base=await window.QuadraBrowser.access('readonly',(s,done)=>{s.get('cloud-base').onsuccess=e=>done(e.target.result);});
   return !!base?.state.accounts.some(x=>x.label==='Conto prova'&&x.opening_on===''&&x.opening_cents===null);
 }),'Account not synchronized after category repair');
 const repaired=(await current(owner)).state;
 assert.equal(repaired.accounts.filter(x=>x.label==='Conto prova').length,1);
 assert.equal(repaired.transactions.find(x=>x.id===oldId).amount_cents,100);
 console.log('PASS: legacy category repair and real account creation with empty optional initial balance');
 // A recorded balance dated within the selected year must not be described
 // as unset; keep the accounting anchor and the period opening distinct.
 await owner.evaluate(()=>{location.hash='accounts';});
 const savedCard=owner.locator('.account-card').filter({hasText:'Conto prova'});
 await savedCard.getByRole('button',{name:'Modifica',exact:true}).click();
 await owner.locator('#account-edit-form input[name=opening_on]').fill('2026-12-01');
 await owner.locator('#account-edit-form input[name=opening_eur]').fill('2131,22');
 await owner.locator('#account-edit-form button[type=submit]').click();
 await owner.locator('#account-edit-form').waitFor({state:'hidden'});
 await owner.locator('[data-period-year]').selectOption('2026');
 await owner.locator('[data-period-mode=year]').click();
 await savedCard.getByText('Saldo iniziale registrato',{exact:true}).waitFor();
 assert.match(await savedCard.locator('.account-stats').innerText(),/2\.131,22\s*€/);
 assert.match(await savedCard.innerText(),/Saldo di apertura al/);
 assert.equal(await savedCard.getByText('Da impostare',{exact:true}).count(),0);
 await waitUntil(async()=>owner.evaluate(async()=>{
   const base=await window.QuadraBrowser.access('readonly',(s,done)=>{s.get('cloud-base').onsuccess=e=>done(e.target.result);});
   return !!base?.state.accounts.some(x=>x.label==='Conto prova'&&x.opening_on==='2026-12-01'&&x.opening_cents===213122);
 }),'Recorded opening balance not synchronized');
 console.log('PASS: Italian thousands grouping and mid-period initial balance shown correctly');
 await openSettings(owner,'account');
 await owner.locator('[data-account-family-access]').click();
 const form=owner.locator('.modal-backdrop form');
 await form.locator('input[name=email]').fill(memberEmail);
 await form.locator('select[name=profile]').selectOption({label:'Collaboratore Test'});
 await form.locator('button[type=submit]').click();
 await owner.locator('[data-cloud-invite-code]').waitFor({state:'visible'});
 const invite=await owner.locator('[data-cloud-invite-code]').inputValue();
 // The invitation dialog remains readable at phone width, including a long code.
 await owner.setViewportSize({width:390,height:844});
 const familyDialog=owner.locator('.cloud-members-modal');
 await familyDialog.locator('[data-cloud-copy]').waitFor({state:'visible'});
 assert.equal(await familyDialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,'No horizontal overflow in family dialog');
 await owner.setViewportSize({width:1440,height:1000});
 assert.match(invite,/^[A-Za-z0-9_-]+\.[a-f0-9]{32}$/);
 await owner.locator('[data-cloud-close]').click();
 member=await session(memberEmail);
 await member.locator('[data-cloud-join] input[name=invite]').fill(invite);
 await member.locator('[data-cloud-join] button[type=submit]').click();
 await member.locator('[data-account-drive]').waitFor();
 await waitSynced(member,{initial:true});
 const memberState=(await current(member)).state;
 assert.equal(await member.evaluate(()=>window.QuadraActiveMemberId),memberState.members.find(m=>m.name==='Collaboratore Test').id);
 assert.notEqual(await owner.evaluate(()=>window.QuadraAccountNamespace),await member.evaluate(()=>window.QuadraAccountNamespace));
 console.log('PASS: invitation accepted, associated profile and cache isolation');
 await owner.locator('.desktop-add[data-action=add-tx]').click();
 await owner.locator('#record-form input[name=merchant]').fill('Movimento fittizio E2E');
 await owner.locator('#record-form input[name=amount_eur]').fill('10,00');
 await owner.locator('#record-form button[type=submit]').click();
 await owner.locator('#record-form').waitFor({state:'hidden'});
 const tx=(await current(owner)).state.transactions.find(t=>t.merchant==='Movimento fittizio E2E');
 assert.ok(tx,'Created a transaction through the user interface');
 assert.equal(tx.amount_cents,1000);
 await waitSynced(owner,{id:tx.id,cents:1000});
 await waitSynced(member,{id:tx.id,cents:1000});
 console.log('PASS: automatic owner-to-member synchronization');
 await setAmount(member,tx.id,1250);
 await waitSynced(member,{id:tx.id,cents:1250});
 await waitSynced(owner,{id:tx.id,cents:1250});
 console.log('PASS: automatic member-to-owner update');
 // Exercise the real settings UI and storage API against the test Drive.
 await openSettings(owner,'data');
 await owner.locator('[data-account-cloud-files-connect]').click();
 await owner.getByRole('button',{name:'Crea cartella',exact:true}).click();
 await owner.locator('[data-cloud-files-status]').getByText('Condivisioni Drive verificate: 1 collaboratori.',{exact:true}).waitFor();
 const shared=[...mockDrive.files.values()].find(f=>f.name==='Quadra - Allegati cloud');
 assert.ok(shared&&shared.permissions.some(p=>p.emailAddress===memberEmail&&p.role==='writer'));
 await openSettings(member,'data');
 await member.locator('[data-account-cloud-files-connect]').click();
 await member.locator('[data-cloud-files-status]').getByText(/^Drive allegati collegato[.](?: Cartella memorizzata[.].*)?$/).waitFor();
 const pdf='%PDF-1.4 fake receipt bytes, unchanged';
 const upload=await member.evaluate(async({id,pdf})=>{
   await window.QuadraBrowser.load();
   const res=await fetch('/api/transactions/'+encodeURIComponent(id)+'/attachments',{method:'POST',headers:{'X-Quadra-Filename':'test.pdf','X-Quadra-Tag':'scontrino','Content-Type':'application/pdf'},body:new Blob([pdf],{type:'application/pdf'})});
   return {ok:res.ok,data:await res.json()};
 },{id:tx.id,pdf});
 assert.ok(upload.ok,JSON.stringify(upload.data));
 const ref=upload.data.attachment;
 assert.equal(ref.storage,'drive-encrypted-v1');
 assert.equal(ref.size,pdf.length);
 assert.equal(mockDrive.files.get(ref.drive_file_id).bytes.includes(Buffer.from(pdf)),false);
 await waitUntil(async()=>Boolean((await current(owner)).state.transactions.find(t=>t.id===tx.id)?.attachments?.some(a=>a.id===ref.id)),'Attachment reference not received on second device');
 assert.deepEqual((await current(owner)).documents,{});
 assert.deepEqual((await current(member)).documents,{});
 const exported=await owner.evaluate(async(id)=>{
   const res=await fetch('/api/backup-completo.zip');
   if(!res.ok)throw Error((await res.json()).error);
   const archive=await window.QuadraData.restore(await res.blob(),'Quadra.zip');
   const meta=archive.state.transactions.flatMap(t=>t.attachments||[]).find(a=>a.id===id);
   return {text:await archive.documents[id].text(),storage:meta.storage||null};
 },ref.id);
 assert.deepEqual(exported,{text:pdf,storage:null});
 console.log('PASS: encrypted upload, reference-only sync, cross-account download and verified portable ZIP');
 await openSettings(owner,'backup');
 await owner.locator('[data-account-cloud-backup-connect]').click();
 await owner.getByRole('button',{name:'Crea cartella privata',exact:true}).click();
 await waitUntil(async()=> (await owner.locator('[data-cloud-backup-status]').textContent()).startsWith('Backup verificato:'),'Automatic backup not verified');
 const backups=()=>[...mockDrive.files.values()].filter(f=>f.appProperties?.quadraCloudBackup==='v1');
 assert.equal(backups().filter(f=>f.appProperties.quadraKind==='auto').length,1);
 const backupFolder=[...mockDrive.files.values()].find(f=>f.name==='Quadra - Backup cloud');
 assert.equal(backupFolder.permissions.length,1);
 assert.match(await owner.locator('[data-cloud-backup-quota]').textContent(),/85%/);
 await owner.locator('[data-account-cloud-backup-now]').click();
 await waitUntil(()=>backups().some(f=>f.appProperties.quadraKind==='manual'),'Manual backup not created');
 await waitUntil(async()=> (await owner.locator('[data-cloud-backup-status]').textContent()).includes('-manuale-'),'Manual backup not verified');
 assert.equal(backups().length,2);
 const backup=JSON.parse(backups().find(f=>f.appProperties.quadraKind==='auto').bytes.toString());
 assert.equal(backup.transactions.find(t=>t.id===tx.id).attachments[0].drive_file_id,ref.drive_file_id);
 await openSettings(owner,'data');
 await owner.locator('[data-account-sync]').click();
 await waitUntil(async()=>!(await owner.locator('[data-account-sync]').getAttribute('aria-busy')==='true'),'Sync not finished');
 assert.equal(backups().filter(f=>f.appProperties.quadraKind==='auto').length,1);
 console.log('PASS: verified private automatic and manual backups, quota warning and no duplicate daily backup');
 await setAmount(owner,tx.id,null);
 await waitSynced(owner,{id:tx.id,missing:true});
 await waitSynced(member,{id:tx.id,missing:true});
 console.log('PASS: deletion reaches both browsers');
 // A collaborator must be blocked even while an edit is open and without
 // manually syncing or changing any accounting records after revocation.
 await member.locator('.desktop-add[data-action=add-tx]').click();
 await member.locator('#record-form').waitFor({state:'visible'});
 await openSettings(owner,'account');
 await owner.locator('[data-account-family-access]').click();
 await owner.getByRole('button',{name:'Revoca accesso',exact:true}).click();
 await owner.getByRole('button',{name:'Conferma',exact:true}).click();
 await owner.locator('[data-cloud-members]').getByText('Nessuno',{exact:true}).waitFor();
 assert.ok(!shared.permissions.some(p=>p.emailAddress===memberEmail),'Drive folder permission removed');
 await owner.locator('[data-cloud-close]').click();
 const blocked=member.getByRole('heading',{name:'Impossibile aprire l’archivio'});
 await blocked.waitFor();
 assert.equal(await member.locator('#record-form').count(),0,'Revocation closes active edit modal');
 assert.equal(await member.evaluate(()=>window.QuadraAccountGuard()),false);
 assert.equal(await member.evaluate(async()=> (await fetch('/api/state')).status),401,'Revoked account cannot use the app local API');
 await member.evaluate(()=>{location.hash='settings';});
 await blocked.waitFor();
 assert.equal(await member.locator('.desktop-add[data-action=add-tx]').count(),0,'Navigation cannot restore the revoked interface');
 await member.reload();
 await blocked.waitFor();
 assert.equal(await member.locator('.desktop-add[data-action=add-tx]').count(),0,'Revoked account cannot reopen its cached archive');
 console.log('PASS: passive revocation, local API lock and blocked reopen');
 // Re-invitation must be reachable directly from the blocked screen.
 await owner.locator('[data-account-family-access]').click();
 const newForm=owner.locator('.modal-backdrop form');
 await newForm.locator('input[name=email]').fill(memberEmail);
 await newForm.locator('select[name=profile]').selectOption({label:'Collaboratore Test'});
 await newForm.locator('button[type=submit]').click();
 const newInvite=owner.locator('[data-cloud-invite-code]');
 await newInvite.waitFor({state:'visible'});
 const newCode=await newInvite.inputValue();assert.notEqual(newCode,invite);
 await owner.locator('[data-cloud-close]').click();
 await member.locator('[data-cloud-rejoin]').click();
 await member.locator('[data-cloud-join] input[name=invite]').fill(newCode);
 await member.locator('[data-cloud-join] button[type=submit]').click();
 await member.locator('[data-account-drive]').waitFor();
 await waitSynced(member,{id:tx.id,missing:true});
 assert.equal(await member.evaluate(()=>window.QuadraAccountGuard()),true);
 assert.equal(await member.evaluate(()=>window.QuadraActiveMemberId),memberState.members.find(m=>m.name==='Collaboratore Test').id);
 await openSettings(owner,'data');
 await owner.locator('[data-account-cloud-files-share]').click();
 await owner.locator('[data-cloud-files-status]').getByText('Condivisioni Drive verificate: 1 collaboratori.',{exact:true}).waitFor();
 assert.ok(shared.permissions.some(p=>p.emailAddress===memberEmail&&p.role==='writer'));
 await openSettings(member,'data');
 await member.locator('[data-account-cloud-files-connect]').click();
 await member.locator('[data-cloud-files-status]').getByText(/^Drive allegati collegato[.](?: Cartella memorizzata[.].*)?$/).waitFor();
 console.log('PASS: new invitation after revocation, preserved archive and restored Drive sharing');
 // Restart setup without deleting any local or cloud data.
 await owner.evaluate(()=>{localStorage.setItem('unrelated-fixture','keep');localStorage.setItem('quadra-theme','dark');});
 const beforeReset=await current(member),ownerBefore=await current(owner);
 const databasesBefore=await owner.evaluate(async()=> (await indexedDB.databases()).map(x=>x.name).filter(x=>x?.startsWith('quadra-account-')).sort());
 assert.ok(databasesBefore.length);
 await openSettings(member,'advanced');
 await member.locator('[data-account-config]').waitFor();
 assert.equal(await member.locator('[data-account-device-reset]').count(),0,'Collaborator must not see owner reset');
 await openSettings(owner,'security');
 const restart=owner.locator('[data-account-device-reset]');
 await restart.waitFor({state:'visible'});
 await restart.click();
 const confirm=owner.getByRole('dialog',{name:'Vuoi davvero ripartire da zero?',exact:true});
 await confirm.getByRole('button',{name:'No',exact:true}).click();
 await confirm.waitFor({state:'hidden'});
 assert.deepEqual((await current(owner)).state,ownerBefore.state);
 await restart.click();
 await confirm.getByRole('button',{name:'Sì',exact:true}).click();
 await owner.locator('#account-login').waitFor();
 assert.deepEqual(await owner.evaluate(async()=> (await indexedDB.databases()).map(x=>x.name).filter(x=>x?.startsWith('quadra-account-')).sort()),databasesBefore);
 assert.equal(await owner.evaluate(()=>localStorage.getItem('unrelated-fixture')),'keep');
 assert.equal(await owner.evaluate(()=>localStorage.getItem('quadra-theme')),'dark');
 assert.equal(await owner.evaluate(()=>Object.keys(localStorage).some(x=>x.startsWith('quadra-account-v1:')||x.startsWith('quadra-profile-v1:'))),false);
 await owner.locator('#account-login input[name=email]').fill(ownerEmail);
 await owner.locator('#account-login input[name=password]').fill(password);
 await owner.locator('#account-login button[type=submit]').click();
 await owner.locator('#storage-choice').waitFor();
 await owner.locator('label.storage-option').filter({hasText:'Archivio familiare cloud'}).click();
 await owner.locator('#storage-choice button[type=submit]').click();
 await owner.getByRole('button',{name:'Famiglia collaudo · Proprietario',exact:true}).click();
 await owner.getByRole('heading',{name:'Chi sei nella famiglia?'}).waitFor();
 await owner.locator('label.storage-option').filter({hasText:'Proprietario Test'}).click();
 await owner.getByRole('button',{name:'Inizia a utilizzare Quadra',exact:true}).click();
 await owner.locator('[data-account-drive]').waitFor();
 assert.deepEqual((await current(owner)).state,ownerBefore.state);
 assert.deepEqual((await current(member)).state,beforeReset.state);
 await openSettings(owner,'account');
 await owner.locator('[data-account-family-access]').click();
 await owner.locator('[data-cloud-members]').getByText(memberEmail,{exact:false}).waitFor({state:'visible'});
 await owner.locator('[data-cloud-close]').click();
 console.log('PASS: restart onboarding, reselect existing space and profile, preserve local archives, cloud data and members');
 // Simulate the exact combination reported after replacing a test folder:
 // old folder 404, current folder sharing 403. The current folder must work
 // after the sharing problem is resolved, while history remains a warning.
 shared.trashed=true;
 mockDrive.nextShareError='insufficientFilePermissions';
 await openSettings(owner,'data');
 await owner.locator('[data-account-cloud-files-connect]').click();
 await owner.getByRole('button',{name:'Crea cartella',exact:true}).click();
 const replacementConfirm=owner.getByRole('dialog',{name:'Cambiare cartella allegati?',exact:true});
 await replacementConfirm.getByRole('button',{name:'Sì',exact:true}).click();
 await owner.locator('[data-cloud-files-status]').getByText(/Cartella attuale:.*403.*insufficientFilePermissions/).waitFor();
 assert.doesNotMatch(await owner.locator('[data-cloud-files-status]').innerText(),/precedenti|404/);
 assert.ok(!(await owner.locator('[data-cloud-files-status]').innerText()).includes('private fixture detail'));
 // A failed sharing operation must not invalidate an independent private
 // backup folder, and the same verified owner session may reconnect it.
 await openSettings(owner,'backup');
 await owner.locator('[data-cloud-backup-status]').getByText(/Drive privato collegato|Backup verificato:/).waitFor();
 assert.equal(backupFolder.permissions.length,1);
 assert.equal(backups().filter(f=>f.appProperties.quadraKind==='auto').length,1);
 const replacement=[...mockDrive.files.values()].find(x=>x.name==='Quadra - Allegati cloud - Famiglia collaudo');
 assert.ok(replacement&&!replacement.trashed);
 await openSettings(owner,'data');
 await owner.locator('[data-account-cloud-files-share]').click();
 await owner.locator('[data-cloud-files-status]').getByText('Condivisioni Drive verificate: 1 collaboratori.',{exact:true}).waitFor();
 assert.ok(replacement.permissions.some(p=>p.emailAddress===memberEmail&&p.role==='writer'));
 const manualCount=backups().filter(f=>f.appProperties.quadraKind==='manual').length;
 await openSettings(owner,'backup');
 await owner.locator('[data-account-cloud-backup-now]').click();
 await waitUntil(()=>backups().filter(f=>f.appProperties.quadraKind==='manual').length===manualCount+1,'Manual backup after reusing attachment authorization not created');
 await waitUntil(async()=> (await owner.locator('[data-cloud-backup-status]').textContent()).includes('-manuale-'),'Reconnected backup not verified');
 assert.equal(backups().filter(f=>f.appProperties.quadraKind==='auto').length,1);
 console.log('PASS: private backup reconnects using verified owner authorization even when attachment sharing is refused');
 await openSettings(owner,'data');
 await owner.locator('[data-account-cloud-files-history]').click();
 const oldFolders=owner.getByRole('dialog',{name:'Cartelle allegati precedenti'});
 await oldFolders.getByRole('button',{name:'Verifica accessi precedenti'}).click();
 await oldFolders.getByText(/404/).waitFor();
 assert.equal(await owner.locator('[data-cloud-files-status]').innerText(),'Condivisioni Drive verificate: 1 collaboratori.');
 assert.match(await owner.locator('[data-cloud-files-history-status]').innerText(),/da verificare/);
 await oldFolders.getByRole('button',{name:'Chiudi',exact:true}).click();
 // Restore a historical folder with an extra direct permission and simulate
 // the exact Google refusal shown by the user. Routine current-folder
 // verification must not attempt that deletion, but explicit review must.
 shared.trashed=false;shared.permissions.push(mockDrive.permission('former@example.test','writer'));
 mockDrive.nextDeleteError='cannotDeletePermission';
 await owner.locator('[data-account-cloud-files-share]').click();
 await owner.locator('[data-cloud-files-status]').getByText('Condivisioni Drive verificate: 1 collaboratori.',{exact:true}).waitFor();
 await waitUntil(async()=>!(await owner.locator('[data-account-cloud-files-share]').isDisabled()),'Current folder verification not finished');
 assert.equal(mockDrive.nextDeleteError,'cannotDeletePermission');
 await owner.locator('[data-account-cloud-files-history]').click();
 await oldFolders.getByRole('button',{name:'Verifica accessi precedenti'}).click();
 await oldFolders.getByText(/cannotDeletePermission/).waitFor();
 assert.equal(await owner.locator('[data-cloud-files-status]').innerText(),'Condivisioni Drive verificate: 1 collaboratori.');
 await oldFolders.getByRole('button',{name:'Chiudi',exact:true}).click();
 console.log('PASS: current folder independent of historical 404 and cannotDeletePermission; owner-only explicit historical review');
 console.log('Cloud browser end-to-end test passed in local emulators.');
}catch(e){
 for(const [name,page] of [['owner',owner],['member',member]])if(page){
   console.error(name+' visible state:',(await page.locator('body').innerText().catch(()=>'' )).slice(0,2000));
 }
 throw e;
}finally{await browser?.close();await new Promise(r=>server.close(r));}
