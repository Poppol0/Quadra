import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from '../online/node_modules/jsdom/lib/api.js';
import {renderAccountPanel} from './account-panel.mjs';
import {installSettings} from './settings-layout.mjs';

test('settings preserve controls, restrict cloud restore and isolate the selected pane',async t=>{
 const {window}=new JSDOM('<main></main>');
 const root=window.document.querySelector('main');
 const oldWindow=globalThis.window,oldDoc=globalThis.document;
 globalThis.window=window;globalThis.document=window.document;
 t.after(()=>{globalThis.window=oldWindow;globalThis.document=oldDoc;window.close();});
 for(const mode of ['local','cloud','folder','drive']){
  const host=window.document.createElement('div');root.replaceChildren(host);
  const settings=installSettings(host,mode,{manualCheck:async()=>({version:'1.4.2',message:'Ok'})});
  const account=renderAccountPanel({email:'unit@example.test'},{mode,data:{name:'A'},backup:{name:'B'}},'OK',null,{role:'owner'});
  host.innerHTML=settings(account+'<article class="notification-settings"><p class="subheading"></p><p class="explain"></p></article><article><input id="seed-file"><p class="explain"></p></article><article><input id="restore-file"></article><button data-action="export-zip"></button><button data-action="save-backup-folder">Salva backup</button>');
  const count=s=>host.querySelectorAll(s).length;
  assert.equal(count('#restore-file'),mode==='cloud'?0:1);
  assert.equal(count('[data-account-backup]'),mode==='drive'?1:0);
  assert.equal(count('[data-action="save-backup-folder"]'),mode==='folder'?1:0);
  assert.equal(count('[data-account-cloud-backup-now]'),mode==='cloud'?1:0);
  assert.equal(count('[data-action="export-zip"]'),1);
  assert.equal(count('[data-recovery-local]'),1);
  assert.equal(count('#settings-panel-theme [data-set-theme]'),4);
  assert.equal(count('#settings-panel-theme [aria-pressed="true"]'),1);
  assert.equal(count('#settings-panel-export [data-nav="file-import"]'),1);
  assert.equal(count('#settings-panel-advanced .q-merge #seed-file'),1);
  assert.equal(count('#settings-panel-advanced .upload-zone'),0);
  const file=host.querySelector('#seed-file');
  host.querySelector('[data-settings-open="about"]').click();
  assert.equal(count('.settings-pane:not([hidden])'),1);
  assert.equal(host.querySelector('#settings-panel-about').hidden,false);
  host.querySelector('[data-settings-check]').click();await Promise.resolve();
  assert.equal(host.querySelector('[data-settings-latest]').textContent,'1.4.2');
  assert.equal(host.querySelector('#seed-file'),file);
 }
});
