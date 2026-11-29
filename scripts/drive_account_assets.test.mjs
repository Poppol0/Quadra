import {test} from 'node:test';
import assert from 'node:assert/strict';
import {configFromEnv,makeWorker} from './drive_account_assets.mjs';
const env={QUADRA_FIREBASE_API_KEY:'fake',QUADRA_FIREBASE_AUTH_DOMAIN:'quadra-test.firebaseapp.com',QUADRA_FIREBASE_PROJECT_ID:'quadra-test',QUADRA_FIREBASE_APP_ID:'1:123:web:fake',QUADRA_DRIVE_CLIENT_ID:'123-abc.apps.googleusercontent.com',QUADRA_PICKER_API_KEY:'fake',QUADRA_GOOGLE_PROJECT_NUMBER:'123'};
test('missing configuration fails closed',()=>assert.throws(()=>configFromEnv({}),/mancante/));
test('OAuth client and Picker project must match',()=>assert.throws(()=>configFromEnv({...env,QUADRA_GOOGLE_PROJECT_NUMBER:'456'}),/non valida/));
test('only public configuration is emitted',()=>{const c=configFromEnv({...env,PRIVATE_KEY:'never'});assert.deepEqual(Object.keys(c.firebase).sort(),['apiKey','appId','authDomain','projectId']);assert.equal(c.drive.appId,'123');assert.equal(c.PRIVATE_KEY,undefined);});
test('service worker does not force replacement of a running app',()=>{const s=makeWorker(['/index.html'],'test');assert.ok(!s.includes('skipWaiting'));assert.ok(s.includes('quadra-account-shell-test'));assert.ok(!s.includes('indexedDB'));new Function(s);});

test('beta worker cannot replace the stable shell or clear stable caches',()=>{
  const s=makeWorker(['/beta/index.html','/beta/app.js'],'preview','/beta');
  assert.ok(s.includes('quadra-beta-shell-preview'));
  assert.ok(!s.includes('quadra-local-'));
  assert.ok(!s.includes('quadra-account-shell-'));
  assert.ok(s.includes('const PREFIX="/beta"'));
  assert.ok(s.includes("u.pathname.startsWith(PREFIX+'/')"));
  new Function(s);
});
test('invalid worker scope rejected',()=>assert.throws(()=>makeWorker(['/index.html'],'test','/foo'),/Scope/));
