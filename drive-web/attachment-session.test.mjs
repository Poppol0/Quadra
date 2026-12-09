import test from 'node:test';
import assert from 'node:assert/strict';
import {restoreAttachmentSession} from './attachment-session.mjs';
function fixture({cached=null,allowRenew=true,email='utente@example.test',wrong=false,failed=false}={}){
 const user={email:'utente@example.test'},local={account:'123',accountEmail:email},calls=[];
 const drive={async restore(record,settings,guard){calls.push('restore');if(!guard()||record.account!==settings.account)return false;this.identity={permissionId:wrong?'another':'123',emailAddress:user.email};this.token=record.token;this.expires=record.expires;return true;}};
 const opts={user,local,guard:()=>true,drive,allowRenew,read:()=>cached,renew:async()=>{calls.push('renew');return {account:'123',token:'short',expires:123};},verify:async()=>{calls.push('verify');if(failed)throw Error('folder denied');},save:(account,record)=>{calls.push('save');assert.equal(account,'123');assert.equal(record.token,'short');}};
 return {opts,calls};
}
test('rinnova dopo la chiusura del browser senza selezionare la cartella',async()=>{const {opts,calls}=fixture();assert.equal(await restoreAttachmentSession(opts),true);assert.deepEqual(calls,['renew','restore','verify','save']);});
test('sessione esistente e account associato riutilizzati',async()=>{const {opts,calls}=fixture({cached:{account:'123',token:'short',expires:123}});assert.equal(await restoreAttachmentSession(opts),true);assert.deepEqual(calls,['restore','verify','save']);});
test('nessun rinnovo se dispositivo non ricordato o account diverso',async()=>{for(const cfg of [{allowRenew:false},{email:'altro@example.test'},{wrong:true}]){const {opts,calls}=fixture(cfg);assert.equal(await restoreAttachmentSession(opts),false);assert.ok(!calls.includes('verify'));assert.ok(!calls.includes('save'));}});
test('cartella inaccessibile: non persiste sessione verificata',async()=>{const {opts,calls}=fixture({failed:true});await assert.rejects(restoreAttachmentSession(opts),/folder denied/);assert.ok(!calls.includes('save'));});
