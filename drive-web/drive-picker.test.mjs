import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Drive} from './drive.mjs';
function pickerFixture(action){
 let closed=false;
 const globals={google:globalThis.google,location:globalThis.location};
 class View{setIncludeFolders(){return this;}setSelectFolderEnabled(){return this;}setMode(){return this;}setMimeTypes(){return this;}}
 class Builder{setDeveloperKey(){return this;}setAppId(){return this;}setOAuthToken(){return this;}setOrigin(){return this;}addView(){return this;}setTitle(){return this;}setCallback(cb){this.cb=cb;return this;}build(){const cb=this.cb;return {setVisible(value){if(value)queueMicrotask(()=>cb(action));},dispose(){closed=true;}};}}
 globalThis.google={picker:{DocsView:View,PickerBuilder:Builder,ViewId:{DOCS:'docs'},DocsViewMode:{LIST:'list'},Action:{CANCEL:'cancel',PICKED:'picked',ERROR:'error'}}};
 globalThis.location={origin:'https://test.example'};
 const drive=new Drive({clientId:'test',apiKey:'test',appId:'123'});drive.token='fake';drive.expires=Date.now()+10000;
 drive.folder=async id=>({id,name:'Test folder'});
 return {drive,closed:()=>closed,restore:()=>{globalThis.google=globals.google;globalThis.location=globals.location;}};
}
test('Picker error releases dialog and rejects clearly',async()=>{const f=pickerFixture({action:'error'});try{await assert.rejects(()=>f.drive.pick('folder'),/chiave API/);assert.equal(f.closed(),true);}finally{f.restore();}});
test('Picker cancellation releases dialog without selecting a folder',async()=>{const f=pickerFixture({action:'cancel'});try{assert.equal(await f.drive.pick('folder'),null);assert.equal(f.closed(),true);}finally{f.restore();}});
test('Picker success returns only verified folder',async()=>{const f=pickerFixture({action:'picked',docs:[{id:'folder-1'}]});try{assert.deepEqual(await f.drive.pick('folder'),{id:'folder-1',name:'Test folder'});assert.equal(f.closed(),true);}finally{f.restore();}});
