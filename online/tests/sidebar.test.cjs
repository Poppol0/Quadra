const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../..');
const files=['accounting','payments','schedule','app'];
function load(context){
 for(const name of files)vm.runInContext(fs.readFileSync(path.join(root,'desktop/assets',name+'.js'),'utf8').replace(/\ninit\(\);\s*$/,''),context);
 return context;
}
function context(width=1440){
 const stored=new Map(),c=vm.createContext({location:{hash:''},console,TextEncoder,TextDecoder,innerWidth:width,localStorage:{getItem:key=>stored.get(key)||null,setItem:(key,value)=>stored.set(key,value)}});
 c.window=c;return load(c);
}
const evaluate=(c,code)=>JSON.parse(vm.runInContext('JSON.stringify('+code+')',c));
test('all sections appear exactly once in the desktop nav, including planning and import',()=>{
 const c=context(),pages=evaluate(c,'PAGES.map(p=>p.id)'),grouped=evaluate(c,'SIDEBAR_GROUPS.flatMap(g=>g.pages)');
 assert.deepEqual([...grouped].sort(),[...pages].sort());
 vm.runInContext("ui.page='planning'",c);
 const html=vm.runInContext('navigation()',c);
 assert.match(html,/data-nav="planning"[^>]*aria-current="page"/);
 assert.equal((html.match(/data-sidebar-page=/g)||[]).length,pages.length);
 assert.match(html,/aria-label="Navigazione principale"/);
 assert.match(html,/data-sidebar-toggle/);
});
test('desktop mode defaults by window size and user preference overrides automatic mode',()=>{
 for(const [width,compact] of [[1440,false],[1100,true],[900,false]])assert.equal(vm.runInContext('sidebarCompact()',context(width)),compact);
 const c=context(1100);
 vm.runInContext("localStorage.setItem(SIDEBAR_PREFERENCE,'expanded')",c);
 assert.equal(vm.runInContext('sidebarCompact()',c),false);
 vm.runInContext("sidebarPreference='compact';innerWidth=1600",c);
 assert.equal(vm.runInContext('sidebarCompact()',c),true);
});
test('section search is accent-insensitive, supports synonyms and gets cleared when navigating',()=>{
 const c=context();
 assert.equal(vm.runInContext("sidebarPageMatches(PAGES.find(p=>p.id==='planning'),'liquidita saldo futuro')",c),true);
 assert.equal(vm.runInContext("sidebarPageMatches(PAGES.find(p=>p.id==='file-import'),'csv')",c),true);
 assert.equal(vm.runInContext("sidebarPageMatches(PAGES.find(p=>p.id==='settings'),'zzzzzz')",c),false);
 vm.runInContext("sidebarQuery='conto';sidebarClosedGroups.add('planning');sidebarRevealPage('planning')",c);
 assert.equal(vm.runInContext("sidebarQuery===''&&!sidebarClosedGroups.has('planning')",c),true);
});
test('notification counts reflect records, not invented totals, and labels escape HTML',()=>{
 const c=context();
 assert.deepEqual(evaluate(c,'Object.values(sidebarAlerts()).map(x=>x.count)'),[0,0]);
 vm.runInContext(`
 state.members=[{name:'<Test>'}];state.transactions=[{id:'review',confidence:'da verificare'},{id:'valid',owner:'Famiglia',confidence:'verificato'}];
 state.recurring=[{id:'r',title:'Test',owner:'Famiglia',schedule_type:'income',frequency:'monthly',due_day:Number(today.slice(8)),start_on:today,amount_cents:10000,track_payments:1}];
 `,c);
 const html=vm.runInContext('navigation()',c);
 assert.equal(evaluate(c,'controlData().review.length'),1);
 assert.equal(evaluate(c,'sidebarAlerts().control.count'),6);
 assert.match(html,/6 segnalazioni da verificare/);
 assert.match(html,/&lt;Test&gt;/);
 assert.doesNotMatch(html,/<Test>/);
 assert.equal(evaluate(c,'sidebarAlerts().recurring.count'),1);
});
test('mobile menu remains independent of desktop mode and all page IDs are reachable',()=>{
 const c=context(390);
 const html=vm.runInContext('bottomNav()',c);
 assert.match(html,/data-action="mobile-menu"/);
 assert.match(html,/data-action="add-tx"/);
 assert.match(html,/data-nav="recurring"/);
 const css=fs.readFileSync(path.join(root,'desktop/assets/styles.css'),'utf8');
 assert.match(css,/@media\(max-width:900px\)\{[^}]*\.layout\{display:block\}\.sidebar\{display:none\}/);
 assert.match(css,/\.layout\.sidebar-compact\{grid-template-columns:84px/);
 assert.match(css,/prefers-reduced-motion:reduce/);
});
test('sidebar partial updates respect the online account revocation guard',()=>{
 const c=context();
 assert.equal(vm.runInContext('sidebarCanRender()',c),true);
 vm.runInContext("window.QuadraAccountGuard=()=>false",c);
 assert.equal(vm.runInContext('sidebarCanRender()',c),false);
 assert.doesNotThrow(()=>vm.runInContext('changeSidebarMode(true);syncSidebarViewport();refreshSidebarFilter();focusSidebarSearch()',c));
 assert.equal(vm.runInContext('localStorage.getItem(SIDEBAR_PREFERENCE)',c),null);
});
let JSDOM;
try{({JSDOM}=require('jsdom'));}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e;}
test('DOM interactions: collapse, groups, search, keyboard, persisted preference and unchanged page content', {skip:!JSDOM?'jsdom dependency not installed':false},()=>{
 const dom=new JSDOM('<body><div id="app"></div></body>',{url:'https://quadra.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,d=w.document,c=load(dom.getInternalVMContext());
 Object.defineProperty(w,'innerWidth',{value:1440,writable:true});
 w.scrollTo=()=>{};
 vm.runInContext(`renderPage=()=>'<div id="workspace">'+ui.page+'</div>';document.addEventListener('click',onClick);document.addEventListener('input',onInput);document.addEventListener('keydown',handleSidebarKeydown);render();`,c);
 const workspace=d.getElementById('workspace');
 d.querySelector('[data-sidebar-toggle]').click();
 assert.ok(d.querySelector('.layout').classList.contains('sidebar-compact'));
 assert.equal(w.localStorage.getItem('quadra-sidebar-mode'),'compact');
 assert.equal(d.getElementById('workspace'),workspace);
 d.querySelector('[data-sidebar-toggle]').click();
 assert.equal(d.querySelector('.layout').classList.contains('sidebar-compact'),false);
 const group=d.querySelector('[data-sidebar-group="planning"]');
 group.click();assert.equal(group.getAttribute('aria-expanded'),'false');assert.ok(d.getElementById('sidebar-group-planning').hidden);
 group.click();assert.equal(group.getAttribute('aria-expanded'),'true');
 d.querySelector('[data-sidebar-toggle]').click();
 d.body.dispatchEvent(new w.KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true,cancelable:true}));
 const search=d.getElementById('quadra-sidebar-search');
 assert.equal(d.activeElement,search);
 search.value='liquidita';search.dispatchEvent(new w.Event('input',{bubbles:true}));
 assert.deepEqual([...d.querySelectorAll('[data-sidebar-page]:not([hidden])')].map(e=>e.dataset.sidebarPage),['planning']);
 search.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
 assert.equal(d.querySelector('[data-sidebar-page="planning"]').getAttribute('aria-current'),'page');
 assert.equal(d.getElementById('workspace').textContent,'planning');
 assert.equal(w.localStorage.getItem('quadra-sidebar-mode'),'expanded');
 dom.window.close();
});
