import {test} from 'node:test';
import assert from 'node:assert/strict';
import {needsFamily,makeMembers} from './family.mjs';
test('new archive asks for at least one member',()=>{assert.equal(needsFamily({members:[]}),true);assert.throws(()=>makeMembers({members:[]},[]));});
test('single and multiple names normalize correctly',()=>{let n=0;const a=makeMembers({members:[]},['  Anna  Maria ','Luca'],()=>String(++n));assert.deepEqual(a,[{id:'member-1',name:'Anna Maria',active:true},{id:'member-2',name:'Luca',active:true}]);});
test('existing family preserved and wizard skipped',()=>{const members=[{id:'x',name:'Anna',active:true}];assert.equal(needsFamily({members}),false);assert.equal(makeMembers({members},['Luca']),members);});
test('archived members never overwritten',()=>{const members=[{id:'x',name:'Anna',active:false}];assert.throws(()=>makeMembers({members},['anna']));assert.deepEqual(makeMembers({members},['Luca'],()=> 'new')[0],members[0]);});
test('reserved and duplicate names are rejected',()=>{for(const names of [['Famiglia'],['Non attribuito'],['A'],['Anna','anna']])assert.throws(()=>makeMembers({members:[]},names));});
test('30 member cap',()=>assert.throws(()=>makeMembers({members:[]},Array.from({length:31},(_,i)=>'Persona '+i))));
