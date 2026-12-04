import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDraft,readDraft,writeDraft,driveArchiveAction,localArchiveAction,activeMembers,rememberedMember,profileKey,stepProgress} from './onboarding-flow.mjs';
const pair={data:{id:'data',name:'Dati'},backup:{id:'backup',name:'Backup'}};
test('storage draft resumes by verified account namespace, contains no secrets',()=>{
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 writeDraft(storage,'project','uid',{mode:'drive',step:3,account:'account',...pair,token:'secret'});
 assert.deepEqual(readDraft(storage,'project','uid'),{mode:'drive',step:3,account:'account',...pair});
 assert.equal(readDraft(storage,'project','different'),null);assert.ok(![...map.values()][0].includes('secret'));
 assert.equal(normalizeDraft({mode:'db'}),null);writeDraft(storage,'project','uid',null);assert.equal(readDraft(storage,'project','uid'),null);
});
test('drive creation or recovery is never enabled before both distinct folders and verified graph',()=>{
 const ready={authorized:true,pair,checked:true};
 assert.equal(driveArchiveAction({...ready,graph:{heads:[]}}),'initialize');
 assert.equal(driveArchiveAction({...ready,graph:{heads:[{id:'a'}]}}),'recover');
 assert.equal(driveArchiveAction({...ready,graph:{heads:[{},{}]}}),'conflict');
 for(const override of [{checked:false},{authorized:false},{pair:{data:pair.data,backup:null}},{pair:{data:pair.data,backup:pair.data}},{graph:null}])assert.equal(driveArchiveAction({...ready,graph:{heads:[]},...override}),'blocked');
});
test('browser recovery and local folder selection never replace an existing archive implicitly',()=>{
 assert.equal(localArchiveAction({ready:false}),'blocked');
 assert.equal(localArchiveAction({ready:true,existing:true}),'blocked');
 assert.equal(localArchiveAction({ready:true,existing:true,archive:true}),'recover');
 assert.equal(localArchiveAction({cached:true}),'open');
 assert.equal(localArchiveAction({cached:true,archive:true}),'recover');
 assert.equal(localArchiveAction({}),'initialize');
});
test('existing family selects only an active member by stable ID; removed profiles are rejected',()=>{
 const state={members:[{id:'a',name:'Anna',active:true},{id:'b',name:'Luca',active:false}]};
 assert.deepEqual(activeMembers(state),[state.members[0]]);assert.equal(rememberedMember(state,'a'),state.members[0]);
 assert.equal(rememberedMember(state,'b'),null);assert.equal(rememberedMember(state,'missing'),null);
 assert.notEqual(profileKey('account1'),profileKey('account2'));
});
test('progress applies only to actual onboarding steps',()=>{for(let n=1;n<=4;n++)assert.equal(stepProgress('PASSAGGIO '+n+' DI 4'),n);assert.equal(stepProgress('QUADRA'),0);});

test('cloud onboarding draft is a mode preference, not authorization',()=>{
 assert.deepEqual(normalizeDraft({mode:'cloud',step:3,role:'owner',spaceId:'foreign',invite:'secret'}),{mode:'cloud',step:3});
});
