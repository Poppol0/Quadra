// Real Chromium service worker lifecycle test. No production services.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {makeWorker} from '../../scripts/drive_account_assets.mjs';
const moduleText=await readFile(new URL('../pwa-updates.mjs',import.meta.url),'utf8');
let version='v1';
const server=createServer((req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 let type='text/html',body;
 if(url.pathname==='/sw.js'){type='text/javascript';body=makeWorker(['/','/index.html','/pwa-updates.mjs','/boot.js'],version);}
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
 browser=await chromium.launch({headless:true});
 const ctx=await browser.newContext();
 const first=await ctx.newPage();await first.goto(origin);
 await first.waitForFunction(()=>!!navigator.serviceWorker.controller&&!!window.updates);
 assert.equal(await first.locator('[data-quadra-update-slot]').isVisible(),false,'First install is not an update');
 const other=await ctx.newPage();await other.goto(origin);await other.waitForFunction(()=>!!window.updates);
 await other.getByRole('textbox',{name:'Bozza'}).fill('non ancora salvata');
 version='v2';
 await first.evaluate(async()=>{const reg=await navigator.serviceWorker.getRegistration();await reg.update();});
 const button=first.getByRole('button',{name:'Aggiorna ora'});
 await button.waitFor({state:'visible'});
 await first.evaluate(()=>{window.blockUpdate=true;});
 await button.click();
 assert.match(await first.locator('[data-quadra-update-status]').textContent(),/Salva o chiudi/);
 assert.equal(await first.locator('h1').textContent(),'v1');
 await first.evaluate(()=>{window.blockUpdate=false;});
 await button.click();
 await first.getByRole('heading',{name:'v2',exact:true}).waitFor();
 await first.waitForFunction(()=>!!window.updates);
 assert.equal(await first.locator('[data-quadra-update-slot]').isVisible(),false);
 await other.getByRole('button',{name:'Aggiorna ora'}).waitFor();
 assert.equal(await other.locator('h1').textContent(),'v1','Other tab must not reload itself');
 assert.equal(await other.getByRole('textbox',{name:'Bozza'}).inputValue(),'non ancora salvata');
 await other.getByRole('button',{name:'Aggiorna ora'}).click();
 await other.getByRole('heading',{name:'v2',exact:true}).waitFor();
 console.log('PASS: real service worker update, explicit activation, busy guard, no forced reload in other tabs');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
