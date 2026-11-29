import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderAccountPanel} from '../drive-web/account-panel.mjs';
const beta=readFileSync(new URL('../dist/web/beta/app.js',import.meta.url),'utf8');
const offline=readFileSync(new URL('../dist/web/app.js',import.meta.url),'utf8');
test('beta toolbar has sync and new movement, no archive badge or palette shortcut',()=>{
  const header=beta.slice(beta.indexOf('<header class="topbar">'),beta.indexOf('</header>',beta.indexOf('<header class="topbar">')));
  assert.ok(header.includes('window.QuadraDrive.controls()'));
  assert.ok(header.includes('data-action="add-tx"'));
  assert.ok(!header.includes('status-tag'));
  assert.ok(!header.includes('data-action="theme"'));
  assert.ok(!beta.includes('Archivio locale su questo dispositivo'));
  assert.ok(!beta.includes('function infoStrip()'));
  assert.ok(!beta.includes('side-footer'));
  assert.ok(offline.includes('Archivio locale su questo dispositivo'));
});
test('home icon in desktop and mobile nav, renamed themes retain original identifiers',()=>{
  assert.equal(beta.split("{id:'overview',label:'Panoramica',icon:'home'}").length,3);
  assert.ok(beta.includes("const THEME_NAMES={dark:'Night green',light:'Bright Light',oat:'Oat Milk',midnight:'Midnight black'};"));
  for(const key of ['dark','light','oat','midnight'])assert.ok(beta.includes("['"+key+"',THEME_NAMES."+key+","));
});
test('only one account settings card, theme remains available from settings',()=>{
  const settings=beta.slice(beta.indexOf('function renderSettings()'),beta.indexOf('async function chooseStorageFolder('));
  assert.ok(settings.includes('window.QuadraLocalFolder.controls()'));
  assert.ok(!settings.includes('renderStorageSettings()'));
  assert.equal((settings.match(/data-action="theme"/g)||[]).length,1);
});
test('categories begin closed; existing manually opened sections survive rendering',()=>{
  const fn=beta.slice(beta.indexOf('function renderCategoryManager()'),beta.indexOf('function categorySearchNorm('));
  const state={categories:[{id:'c1',group:'Casa & utenze',name:'Luce'},{id:'c2',group:'Banche',name:'Mutuo'}]};
  const escape=s=>String(s).replaceAll('&','&amp;');
  const render=opened=>new Function('state','ui','$$','esc','categoryUsage','icon',fn+'\nreturn renderCategoryManager();')(state,{categorySearch:''},()=>opened.map(categoryGroup=>({dataset:{categoryGroup}})),escape,()=>0,()=>'');
  assert.equal((render([]).match(/<details[^>]+ open>/g)||[]).length,0);
  assert.equal((render(['Banche']).match(/<details[^>]+ open>/g)||[]).length,1);
  assert.match(render(['Banche']),/data-category-group="Banche" open>/);
});
test('single account panel keeps all Drive actions, escapes names, and preserves recovery access',()=>{
  const html=renderAccountPanel({email:'<test>@example.com'},{mode:'drive',auto:true,data:{name:'Dati & famiglia'},backup:{name:'Backup'}},'Sincronizzato');
  assert.equal((html.match(/<article/g)||[]).length,1);
  assert.match(html,/Dove sono i dati/);assert.match(html,/Dati &amp; famiglia/);assert.match(html,/&lt;test&gt;/);
  for(const a of ['sync','connect','keep','backup','config','logout'])assert.ok(html.includes('data-account-'+a));
  assert.ok(html.includes('data-account-status'));assert.ok(html.includes('data-recovery-local'));
  assert.ok(!html.includes('data-action="pick-data-folder"'));
});
test('device folder and browser modes keep relevant controls without Drive commands',()=>{
  const folder=renderAccountPanel({}, {mode:'folder',dataName:'A',backupName:'B'},'Pronto');
  for(const a of ['permitdata','permitbackup','foldercopy','config','logout'])assert.ok(folder.includes('data-account-'+a));
  const local=renderAccountPanel({}, {mode:'local'},'Pronto');
  assert.ok(local.includes('Memoria del browser'));assert.ok(!local.includes('data-account-sync'));assert.ok(local.includes('data-recovery-local'));
});

test('calendar labels are accented and today marker fits inside narrow date cells',()=>{
  for(const prefix of ['../dist/web/','../dist/web/beta/']){
    const schedule=readFileSync(new URL(prefix+'schedule.js',import.meta.url),'utf8');
    const css=readFileSync(new URL(prefix+'styles.css',import.meta.url),'utf8');
    assert.match(schedule,/Già confermate/);
    assert.match(schedule,/Già pagata \(indicata\)/);
    assert.doesNotMatch(schedule,/\bGia (?:confermate|pagata)\b/);
    const date=css.match(/\.qs-date\{([^}]+)\}/)?.[1]||'';
    assert.match(date,/flex-wrap:wrap/);
    assert.match(date,/width:100%/);
    const marker=css.match(/\.qs-today \.qs-date>span\{([^}]+)\}/)?.[1]||'';
    assert.match(marker,/width:min\(24px,100%\)/);
    assert.match(marker,/aspect-ratio:1/);
    assert.match(marker,/flex:none/);
    assert.match(marker,/margin:0/);
    assert.match(css,/\.qs-today \.qs-date>span\{width:min\(22px,100%\)\}/);
  }
});
