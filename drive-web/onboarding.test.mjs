import {test} from 'node:test';
import assert from 'node:assert/strict';
import {automaticFolders,NAMES} from './onboarding.mjs';
function fake(data=[],backup=[]){
  let created=[];const drive={identity:{permissionId:'account'},findFolders:async name=>name===NAMES.data?data:backup,folder:async id=>({id,name:id}),createFolder:async name=>{created.push(name);return {id:String(created.length),name};}};
  return {drive,created};
}
test('recover chooses unique visible folders and creates none',async()=>{const f=fake([{id:'d'}],[{id:'b'}]);assert.deepEqual(await automaticFolders(f.drive,null,true),{data:{id:'d',name:'d'},backup:{id:'b',name:'b'}});assert.equal(f.created.length,0);});
test('remembered IDs take precedence over folder names',async()=>{const f=fake([{id:'other'}],[{id:'other2'}]);const p=await automaticFolders(f.drive,{mode:'drive',account:'account',data:{id:'saved1'},backup:{id:'saved2'}},true);assert.equal(p.data.id,'saved1');});
test('missing or ambiguous recovery never creates folders',async()=>{for(const f of [fake(),fake([{id:'a'},{id:'b'}],[{id:'c'}])]){await assert.rejects(()=>automaticFolders(f.drive,null,true),/certezza/);assert.equal(f.created.length,0);}});
test('new archive creates standard names only when no visible candidate exists',async()=>{const f=fake();await automaticFolders(f.drive,null,false);assert.deepEqual(f.created,[NAMES.data,NAMES.backup]);const g=fake([{id:'d'}],[]);await assert.rejects(()=>automaticFolders(g.drive,null,false),/presenti/);assert.equal(g.created.length,0);});
test('logout prevents the next create',async()=>{const f=fake();let active=true;const create=f.drive.createFolder;f.drive.createFolder=async n=>{const result=await create(n);active=false;return result;};await assert.rejects(()=>automaticFolders(f.drive,null,false,()=>active),/terminata/);assert.equal(f.created.length,1);});
