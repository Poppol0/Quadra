import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SECTIONS} from './cloud-model.mjs';
import {backupDay,backupName,makeCloudBackup,retentionPlan,quotaInfo} from './cloud-backup-model.mjs';
const config={folderId:'folder',familyKey:'a'.repeat(64)};
const hash='b'.repeat(64);
const file=(id,day,kind='auto',overrides={})=>({id,name:backupName(day,kind,id),parents:['folder'],ownedByMe:true,trashed:false,mimeType:'application/json',size:'123',sha256Checksum:hash,appProperties:{quadraCloudBackup:'v1',quadraFamily:config.familyKey,quadraDay:day,quadraKind:kind,quadraSha:hash,quadraRevision:'1'},...overrides});
test('calendar day uses Rome, including daylight-saving time',()=>{
 assert.equal(backupDay(new Date('2026-12-03T23:15:00Z')),'2026-12-04');
 assert.equal(backupDay(new Date('2026-07-03T22:15:00Z')),'2026-07-04');
});
test('retention keeps seven recent dailies and twelve calendar months, never manual or unknown files',()=>{
 const rows=Array.from({length:13},(_,i)=>file('dec'+i,'2026-12-'+String(i+1).padStart(2,'0')));
 for(let i=1;i<=12;i++)rows.push(file('month'+i,'2025-'+String(i).padStart(2,'0')+'-15'));
 for(let i=1;i<=11;i++)rows.push(file('newmonth'+i,'2026-'+String(i).padStart(2,'0')+'-15'));
 rows.push(file('manual','2024-01-01','manual'),file('unverified','2024-01-01','auto',{sha256Checksum:null}),file('other','2024-01-01','auto',{parents:['other']}));
 const removed=new Set(retentionPlan(rows,config,'2026-12-13').map(x=>x.id));
 assert.ok(removed.has('dec0'));assert.ok(!removed.has('dec12'));
 assert.ok(removed.has('month12'));assert.ok(!removed.has('newmonth1'));
 for(const id of ['manual','unverified','other'])assert.ok(!removed.has(id));
});
test('JSON stores only state, no binary documents; quota warning thresholds',async()=>{
 const state={format:'quadra-family-v1',version:5,...Object.fromEntries(SECTIONS.map(k=>[k,[]]))};
 const packed=await makeCloudBackup({revision:2,state});
 assert.deepEqual(JSON.parse(await packed.blob.text()),state);assert.match(packed.sha,/^[0-9a-f]{64}$/);
 assert.equal(quotaInfo({usage:'80',limit:'100'}).level,'warning');
 assert.equal(quotaInfo({usage:'95',limit:'100'}).level,'critical');assert.equal(quotaInfo({usage:'1'}),null);
});
