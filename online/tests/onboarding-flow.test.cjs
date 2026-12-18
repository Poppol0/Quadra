const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const path=require('node:path');
const src=fs.readFileSync(path.resolve(__dirname,'../../drive-web/start.mjs'),'utf8');
test('storage step has only the mode and navigation; cloud remains disabled outside beta and release',async()=>{
 const dom=new JSDOM('<div id="app"></div>',{url:'https://quadra.test'});
 const root=dom.window.document.getElementById('app'),calls=[];
 const code=src.slice(src.indexOf('function chooseStorage('),src.indexOf('function setupBack('));
 const render=new Function('root','draftFor','saveDraft','baseHTML','button','busyUI','logout','folderWizard','localSetup','state', 'const cloudPilot=false;let configuring=false,loading=false;'+code+'\nreturn chooseStorage;')(root,()=>null,(u,d)=>calls.push(d),(step,title,body)=>'<h1>'+title+'</h1>'+body,(name,fn)=>root.querySelector('[data-'+name+']').onclick=fn,f=>f,()=>{},()=>calls.push('drive'),()=>calls.push('local'),{});
 render({uid:'u'});
 assert.equal(root.querySelectorAll('input[type=radio]').length,3);assert.equal(root.querySelector('[value=db]').disabled,true);
 assert.equal(root.querySelector('[name=existing]'),null);assert.equal(root.querySelector('[data-advanced]'),null);
 const form=root.querySelector('form');form.elements.storage.value='local';form.dispatchEvent(new dom.window.Event('submit',{cancelable:true}));
 assert.deepEqual(calls,[{mode:'local',step:3},'local']);
 dom.window.close();
});
test('all four steps, deliberate generation, strict recovery and remembered family are wired',()=>{
 for(let i=1;i<=4;i++)assert.ok(src.includes('PASSAGGIO '+i+' DI 4'));
 assert.match(src,/initial==='initialize'&&!\(await confirmation\('new'\)\)/);
 assert.match(src,/action\(\)!==initial/);
 assert.match(src,/connectMode:initial,strict:true,setup:true/);
 assert.match(src,/if\(base\)connectMode='resume'/);
 assert.match(src,/if\(!needsFamily\(record.state\)\)return profileWizard/);
 assert.match(src,/if\(previous\)\{rememberProfile\(previous\);return false;\}/);
 assert.doesNotMatch(src,/function advancedStorage/);
});
