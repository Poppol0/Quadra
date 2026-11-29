import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseGraph,chooseAction,assertFolders,PROTOCOL} from './model.mjs';
const h='a'.repeat(64),other='b'.repeat(64),folder='data',backup='backup';
const node=(id,parent='',hash=h,version='1')=>({id,name:'Quadra-revisione-'+id+'.zip',parents:[folder],version,appProperties:{quadraProtocol:PROTOCOL,quadraHash:hash,quadraParent:parent,quadraParentVersion:parent?'1':'0'}});
const decide=(files,opts={})=>chooseAction({graph:parseGraph(files,folder),base:null,localHash:h,remoteHash:other,mode:'manual',...opts});
test('distinct folder IDs',()=>{assert.doesNotThrow(()=>assertFolders({id:folder},{id:backup}));assert.throws(()=>assertFolders({id:folder},{id:folder}));});
test('empty folder requires explicit initialization',()=>{assert.equal(decide([]),'new');assert.equal(decide([],{mode:'auto'}),'new');assert.equal(decide([],{mode:'initialize'}),'push');});
test('initial existing archive requires choice even if local has only categories',()=>assert.equal(decide([node('a')]),'choice'));
test('equal copies adopt same revision',()=>assert.equal(decide([node('a')],{remoteHash:h}),'equal'));
test('local change pushes immutable child only from known remote',()=>assert.equal(decide([node('a','',h)],{base:{id:'a',version:'1',hash:h},localHash:other,remoteHash:h}),'push'));
test('remote-only change is fetched during autosync',()=>{const files=[node('a'),node('b','a',other)];const base={id:'a',version:'1',hash:h};assert.equal(decide(files,{base,mode:'auto'}),'pull');assert.equal(decide(files,{base}),'pull');});
test('divergent edits require explicit choice',()=>assert.equal(decide([node('a'),node('b','a',other)],{base:{id:'a',version:'1',hash:h},localHash:'c'.repeat(64)}),'choice'));
test('concurrent children are retained, no auto merge',()=>assert.equal(decide([node('a'),node('b','a'),node('c','a')]),'multiple'));
test('deleted or changed bound revision blocks write',()=>{assert.equal(decide([],{base:{id:'a',version:'1',hash:h}}),'missing');assert.equal(decide([node('a','','a'.repeat(64),'2')],{base:{id:'a',version:'1',hash:h}}),'missing');});
test('missing ancestor rejected',()=>assert.throws(()=>parseGraph([node('b','a')],folder),/incompleta/));
test('cycles rejected',()=>assert.throws(()=>parseGraph([node('a','b'),node('b','a')],folder),/circolare/));
test('legacy Quadra.zip may be read, not overwritten',()=>{const old={id:'old',name:'Quadra.zip',parents:[folder],version:'1'};assert.equal(parseGraph([old],folder).heads[0].legacy,true);assert.equal(decide([old]),'choice');assert.throws(()=>parseGraph([{...old,name:'Quadra_2026.zip'}],folder),/non riconosciuto/);});
test('files from another folder or bad hash rejected',()=>{assert.throws(()=>parseGraph([{...node('a'),parents:[backup]}],folder));assert.throws(()=>parseGraph([node('a','','oops')],folder));});

test('ancestor version changed blocks all writes',()=>assert.throws(()=>parseGraph([node('a','','a'.repeat(64),'2'),node('b','a')],folder),/precedente modificata/));

test('merge revision links both parents and old branches are retained',()=>{
  const files=[node('a'),node('b','a'),node('c','a')];
  const merged=node('d','b');merged.appProperties.quadraMergeParent='c';merged.appProperties.quadraMergeVersion='1';
  const graph=parseGraph([...files,merged],folder);
  assert.deepEqual(graph.heads.map(x=>x.id),['d']);assert.equal(graph.byId.size,4);
  assert.throws(()=>parseGraph([files[0],files[1],merged],folder),/incompleta/);
  const wrong={...merged,appProperties:{...merged.appProperties,quadraMergeVersion:'2'}};
  assert.throws(()=>parseGraph([...files,wrong],folder),/precedente modificata/);
});
