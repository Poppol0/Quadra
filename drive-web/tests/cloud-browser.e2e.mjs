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
try{
 await writeFile(source,testSource);
 execFileSync(process.execPath,[resolve(root,'scripts/build_drive_account.mjs'),'--beta'],{cwd:root,stdio:'inherit',env:{...process.env,QUADRA_FIREBASE_API_KEY:cfg.apiKey,QUADRA_FIREBASE_AUTH_DOMAIN:cfg.authDomain,QUADRA_FIREBASE_PROJECT_ID:project,QUADRA_FIREBASE_APP_ID:cfg.appId,QUADRA_DRIVE_CLIENT_ID:'123456789-demo.apps.googleusercontent.com',QUADRA_PICKER_API_KEY:'fake-picker-key',QUADRA_GOOGLE_PROJECT_NUMBER:'123456789'}});
}finally{await writeFile(source,original);}
const htmlPath=resolve(webRoot,'beta/index.html');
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
async function session(email){
 const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:1000}});
 // Prevent any request to real Firebase or Google accounts during the test.
 await ctx.route('**/*',route=>{const u=new URL(route.request().url());return u.protocol==='http:'&&u.hostname==='127.0.0.1'?route.continue():route.abort();});
 const page=await ctx.newPage();page.setDefaultTimeout(30000);
 page.on('pageerror',e=>console.error('Browser error:',e.message));
 await page.goto(origin+'/beta/');
 await page.locator('#account-login input[name=email]').fill(email);
 await page.locator('#account-login input[name=password]').fill(password);
 await page.locator('#account-login button[type=submit]').click();
 await page.locator('label.storage-option').filter({hasText:'Archivio familiare cloud (Beta)'}).click();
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
 await owner.getByRole('button',{name:'Crea archivio di prova',exact:true}).click();
 await owner.locator('#family-setup input[name=member]').first().fill('Proprietario Test');
 await owner.locator('[data-add-person]').click();
 await owner.locator('#family-setup input[name=member]').nth(1).fill('Collaboratore Test');
 await owner.locator('#family-setup button[type=submit]').click();
 await owner.locator('[data-account-drive]').waitFor();
 await waitSynced(owner,{initial:true});
 assert.equal((await current(owner)).state.members.length,2);
 console.log('PASS: owner initializes real application template and family');
 await owner.evaluate(()=>{location.hash='settings';});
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
 await setAmount(owner,tx.id,null);
 await waitSynced(owner,{id:tx.id,missing:true});
 await waitSynced(member,{id:tx.id,missing:true});
 console.log('PASS: deletion reaches both browsers');
 // A collaborator must be blocked even while an edit is open and without
 // manually syncing or changing any accounting records after revocation.
 await member.locator('.desktop-add[data-action=add-tx]').click();
 await member.locator('#record-form').waitFor({state:'visible'});
 await owner.locator('[data-account-family-access]').click();
 await owner.getByRole('button',{name:'Revoca accesso',exact:true}).click();
 await owner.getByRole('button',{name:'Conferma',exact:true}).click();
 await owner.locator('[data-cloud-members]').getByText('Nessuno',{exact:true}).waitFor();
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
 console.log('Cloud browser end-to-end test passed in local emulators.');
}catch(e){
 for(const [name,page] of [['owner',owner],['member',member]])if(page){
   console.error(name+' visible state:',(await page.locator('body').innerText().catch(()=>'' )).slice(0,2000));
 }
 throw e;
}finally{await browser?.close();await new Promise(r=>server.close(r));}
