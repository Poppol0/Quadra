// Real Chromium service worker lifecycle test. No production services.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium,webkit} from 'playwright';
import {makeWorker} from '../../scripts/drive_account_assets.mjs';
const moduleText=await readFile(new URL('../pwa-updates.mjs',import.meta.url),'utf8');
const recoveryText=await readFile(new URL('../startup-recovery.js',import.meta.url),'utf8');
let version='v1';
const server=createServer((req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 let type='text/html',body;
 if(url.pathname==='/sw.js'){type='text/javascript';body=makeWorker(['/','/index.html','/pwa-updates.mjs','/boot.js'],version);}
 else if(url.pathname==='/__/auth/iframe'||url.pathname==='/__/auth/handler'||url.pathname==='/informazioni/privacy.html'){body='<html><body><h1>network-only '+url.pathname+'</h1></body></html>';}
 else if(url.pathname==='/startup-recovery.js'){type='text/javascript';body=recoveryText;}
 else if(url.pathname==='/stalled.html'){body='<html><body><div id="app"><div class="boot">Quadra<span class="boot-dot"></span><p>Caricamento</p></div></div><script defer src="/startup-recovery.js"></script></body></html>';}
 else if(url.pathname==='/pwa-updates.mjs'){type='text/javascript';body=moduleText;}
 else if(url.pathname==='/boot.js'){type='text/javascript';body="import {installPwaUpdates} from '/pwa-updates.mjs'; window.blockUpdate=false; window.updates=installPwaUpdates({workerUrl:'/sw.js',scope:'/',root:document.getElementById('app'),canApply:()=>!window.blockUpdate});";}
 else if(url.pathname==='/'||url.pathname==='/index.html')body='<html><body><main id="app"><h1>'+version+'</h1><input aria-label="Bozza"><aside data-quadra-update-slot hidden></aside></main><script type="module" src="/boot.js"></script></body></html>';
 else{res.writeHead(404);res.end();return;}
 res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});res.end(body);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await (process.env.QUADRA_TEST_WEBKIT==='1'?webkit:chromium).launch({headless:true});
 const ctx=await browser.newContext(process.env.QUADRA_TEST_WEBKIT==='1'?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}:{});
 const first=await ctx.newPage();await first.goto(origin);
 await first.waitForFunction(()=>!!navigator.serviceWorker.controller&&!!window.updates);
 assert.equal(await first.locator('[data-quadra-update-slot]').isVisible(),false,'First install is not an update');
 // Firebase redirect helpers are real iframe/document navigations, not
 // app routes. A service worker must never answer them with the app shell.
 await first.evaluate(()=>{const frame=document.createElement('iframe');frame.src='/__/auth/iframe?test=1';document.body.append(frame);});
 await first.frameLocator('iframe').getByRole('heading',{name:'network-only /__/auth/iframe',exact:true}).waitFor();
 const helper=await ctx.newPage();await helper.goto(origin+'/__/auth/handler?test=1');
 await helper.getByRole('heading',{name:'network-only /__/auth/handler',exact:true}).waitFor();
 await helper.goto(origin+'/informazioni/privacy.html');
 await helper.getByRole('heading',{name:'network-only /informazioni/privacy.html',exact:true}).waitFor();
 await helper.goto(origin+'/stalled.html');
 await helper.locator('[data-startup-recovery]').waitFor({state:'visible',timeout:30000});
 assert.ok(await helper.getByRole('button',{name:'Riprova',exact:true}).isVisible());
 assert.match(await helper.getByRole('link',{name:'Prova modalità di accesso alternativa'}).getAttribute('href'),/google=popup/);
 await helper.close();
 console.log('PASS: auth iframe, redirect handler and privacy bypass cache; stalled startup recovery');
 const other=await ctx.newPage();await other.goto(origin);await other.waitForFunction(()=>!!window.updates);
 await other.getByRole('textbox',{name:'Bozza'}).fill('non ancora salvata');
 version='v2';
 await first.evaluate(async()=>{const reg=await navigator.serviceWorker.getRegistration();await reg.update();});
 const modal=first.locator('[data-quadra-update-popup]');
 await modal.waitFor({state:'visible'});
 assert.equal(await first.locator('[data-quadra-update-slot]').isVisible(),true);
 const button=modal.getByRole('button',{name:'Aggiorna ora',exact:true});
 await button.waitFor({state:'visible'});
 await first.evaluate(()=>{window.blockUpdate=true;});
 await button.click();
 assert.match(await modal.locator('[data-quadra-update-status]').textContent(),/Salva o chiudi/);
 assert.equal(await first.locator('h1').textContent(),'v1');
 await first.evaluate(()=>{window.blockUpdate=false;});
 await modal.getByRole('button',{name:'Più tardi',exact:true}).click();
 await modal.waitFor({state:'hidden'});
 await first.locator('[data-quadra-update-slot]').getByRole('button',{name:'Aggiorna ora',exact:true}).click();
 await first.getByRole('heading',{name:'v2',exact:true}).waitFor();
 await first.waitForFunction(()=>!!window.updates);
 assert.equal(await first.locator('[data-quadra-update-slot]').isVisible(),false);
 const otherModal=other.locator('[data-quadra-update-popup]');
 await otherModal.waitFor({state:'visible'});
 // The popup is not dependent on the home slot.
 await other.evaluate(()=>document.querySelector('[data-quadra-update-slot]').remove());
 assert.ok(await otherModal.isVisible());
 assert.equal(await other.locator('h1').textContent(),'v1','Other tab must not reload itself');
 assert.equal(await other.getByRole('textbox',{name:'Bozza'}).inputValue(),'non ancora salvata');
 await otherModal.getByRole('button',{name:'Aggiorna ora',exact:true}).click();
 await other.getByRole('heading',{name:'v2',exact:true}).waitFor();
 console.log('PASS: real service worker update, automatic popup, persistent home action, explicit activation, busy guard, no forced reload in other tabs');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
