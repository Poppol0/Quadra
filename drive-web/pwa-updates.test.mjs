import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readWorkerRelease,installPwaUpdates} from './pwa-updates.mjs';
import {JSDOM} from '../online/node_modules/jsdom/lib/api.js';
const notes={version:'1.1.1',date:'2026-12-11',build:'abc',changes:['Novità del popup','Correzioni <b>sicure</b>']};
function worker(value){return {postMessage(message,ports){if(message.type==='QUADRA_RELEASE_NOTES')ports[0].postMessage(value);}};}
test('read release metadata directly from the selected waiting worker',async()=>{
 assert.deepEqual(await readWorkerRelease(worker(notes)),notes);
 assert.equal(await readWorkerRelease(worker({version:'invalid'})),null);
 assert.equal(await readWorkerRelease({postMessage(){}},{timeoutMs:10}),null);
});
test('popup displays notes as text; replacing worker updates notes; update still blocked during editing',async()=>{
 const dom=new JSDOM('<main id="root"></main>',{url:'https://quadra.test/',pretendToBeVisual:true});
 const {window}=dom,root=window.document.querySelector('main');
 const reg={waiting:worker(notes),addEventListener(){},update:async()=>{}};
 const sw={controller:worker(null),register:async()=>reg,addEventListener(){}};
 const old={window:globalThis.window,document:globalThis.document,navigator:Object.getOwnPropertyDescriptor(globalThis,'navigator'),setInterval:globalThis.setInterval};
 Object.defineProperty(globalThis,'navigator',{value:{serviceWorker:sw,onLine:true},configurable:true});
 globalThis.window=window;globalThis.document=window.document;globalThis.setInterval=()=>0;
 try{
  const ui=installPwaUpdates({workerUrl:'/sw.js',scope:'/',root,canApply:()=>false});
  await new Promise(r=>setTimeout(r,25));
  const popup=window.document.querySelector('dialog');assert.ok(popup.open);
  assert.match(popup.textContent,/Novità di Quadra 1.1.1/);
  assert.equal(popup.querySelectorAll('[data-release-changes] li').length,2);
  assert.equal(popup.querySelector('[data-release-changes] b'),null);
  popup.querySelector('[data-quadra-update-button]').click();assert.match(popup.textContent,/Salva o chiudi/);
  reg.waiting=worker({...notes,version:'1.2',build:'def',changes:['Nuova pianificazione']});ui.render();
  await new Promise(r=>setTimeout(r,25));
  assert.match(popup.textContent,/Novità di Quadra 1.2/);assert.match(popup.textContent,/Nuova pianificazione/);assert.doesNotMatch(popup.textContent,/Novità del popup/);
 }finally{globalThis.window=old.window;globalThis.document=old.document;globalThis.setInterval=old.setInterval;Object.defineProperty(globalThis,'navigator',old.navigator);dom.window.close();}
});
