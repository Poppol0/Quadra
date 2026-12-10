import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createHandler,configuration,seal,unseal,verifyFirebaseJWT,ORIGIN,ENDPOINT} from './drive-session.mjs';
const env={QUADRA_FIREBASE_PROJECT_ID:'quadra-516113',QUADRA_DRIVE_CLIENT_ID:'184090468991-example.apps.googleusercontent.com',QUADRA_DRIVE_CLIENT_SECRET:'mock-secret',QUADRA_DRIVE_SESSION_KEY:'ab'.repeat(32)};
const now=1800000000,cfg=configuration(env);
const post=(b,c='',origin=ORIGIN)=>new Request(ENDPOINT,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:c,Authorization:'Bearer mock'},body:JSON.stringify(b)});
const get=(query='',c='')=>new Request(ENDPOINT+query,{headers:{Cookie:c}});
const firstCookie=(res,name)=>res.headers.getSetCookie().find(c=>c.startsWith(name+'=')).split(';')[0];
const sessionName='__Host-quadra-drive-v2',flowName='__Host-quadra-drive-flow-v2';
const cookieFor=(entry)=>sessionName+'='+seal(cfg.key,sessionName,entry);
const saved={uid:'alice',account:'drive1',refresh:'long-secret',exp:now+86400,persist:true};
const fakeGoogle=(account='drive1',error=null)=>async(url,options)=>{
  if(url.includes('oauth2.googleapis.com/token')){
    if(error)return Response.json({error},{status:400});
    assert.equal(options.body.get('client_secret'),'mock-secret');
    return Response.json({token_type:'Bearer',access_token:'short-access',refresh_token:options.body.get('grant_type')==='authorization_code'?'long-secret':undefined,scope:'https://www.googleapis.com/auth/drive.file',expires_in:3600});
  }
  if(url.includes('/drive/v3/about'))return Response.json({user:{permissionId:account}});
  throw Error('unexpected outbound request');
};
const handler=(opts={})=>createHandler({env,clock:()=>now,authenticate:async()=>'alice',fetcher:fakeGoogle(),...opts});
test('feature gated by server-only config',async()=>{assert.equal(configuration({...env,QUADRA_DRIVE_CLIENT_SECRET:''}),null);assert.deepEqual(await (await handler({env:{}})(get())).json(),{enabled:false});});
test('encrypted cookies authenticate contents and purpose',()=>{
  const x=seal(cfg.key,'session',saved);assert.ok(!x.includes('long-secret'));assert.deepEqual(unseal(cfg.key,'session',x),saved);assert.equal(unseal(cfg.key,'flow',x),null);
  const altered=(x[0]==='a'?'b':'a')+x.slice(1);assert.equal(unseal(cfg.key,'session',altered),null);
});
test('requires verified Firebase identity and refuses forged or expired JWT',()=>{
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const keys={key:publicKey.export({type:'spki',format:'pem'})};
  const base={sub:'alice',aud:cfg.project,iss:'https://securetoken.google.com/'+cfg.project,exp:now+600,iat:now-10,auth_time:now-20,email_verified:true};
  const make=p=>{const content=Buffer.from(JSON.stringify({alg:'RS256',kid:'key'})).toString('base64url')+'.'+Buffer.from(JSON.stringify(p)).toString('base64url');return content+'.'+sign('RSA-SHA256',Buffer.from(content),privateKey).toString('base64url');};
  assert.deepEqual(verifyFirebaseJWT(make(base),cfg.project,keys,now),{uid:'alice'});
  for(const claims of [{...base,exp:now},{...base,email_verified:false},{...base,aud:'other'},{...base,iss:'https://evil.example'}])assert.equal(verifyFirebaseJWT(make(claims),cfg.project,keys,now),null);
  const t=make(base).split('.');t[1]=Buffer.from(JSON.stringify({...base,sub:'bob'})).toString('base64url');assert.equal(verifyFirebaseJWT(t.join('.'),cfg.project,keys,now),null);
});
test('start uses offline narrow scope, PKCE and secure state cookie; callback sets encrypted session',async()=>{
  const h=handler(),r=await h(post({action:'start',account:'drive1',persist:true,hint:'a@example.com'}));
  assert.equal(r.status,200);const u=new URL((await r.json()).url);assert.equal(u.origin,'https://accounts.google.com');assert.equal(u.searchParams.get('scope'),'https://www.googleapis.com/auth/drive.file');assert.equal(u.searchParams.get('access_type'),'offline');assert.equal(u.searchParams.get('code_challenge_method'),'S256');
  const fc=firstCookie(r,flowName);assert.match(r.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Lax/);
  const wrong=await h(get('?code=ok&state=wrong',fc));assert.match(wrong.headers.get('location'),/invalid_state/);
  const result=await h(get('?code=ok&state='+u.searchParams.get('state'),fc));assert.equal(result.status,303);assert.match(result.headers.get('location'),/drive=linked/);assert.ok(!result.headers.get('location').includes('ok&'));
  const c=firstCookie(result,sessionName);const decoded=unseal(cfg.key,sessionName,c.slice(sessionName.length+1));assert.equal(decoded.uid,'alice');assert.equal(decoded.refresh,'long-secret');assert.equal(decoded.account,'drive1');assert.ok(!c.includes('long-secret'));
});
test('rejects cross-origin POST and requires exact account and UID',async()=>{
  const h=handler();assert.equal((await h(post({action:'renew',account:'drive1'},cookieFor(saved),'https://evil.example'))).status,403);
  assert.equal((await h(post({action:'renew',account:'drive1'},cookieFor({...saved,uid:'bob'})))).status,409);
  assert.equal((await h(post({action:'renew',account:'drive2'},cookieFor(saved)))).status,409);
});
test('renew returns only short-lived token, not refresh secret',async()=>{
  const r=await handler()(post({action:'renew',account:'drive1'},cookieFor(saved)));assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store, private, max-age=0');const data=await r.json();assert.deepEqual(data,{account:'drive1',token:'short-access',expires:(now+3540)*1000});
});
test('expired/revoked or wrong account never returns access token',async()=>{
  assert.equal((await handler()(post({action:'renew',account:'drive1'},cookieFor({...saved,exp:now})))).status,409);
  for(const f of [fakeGoogle('drive1','invalid_grant'),fakeGoogle('other')]){
    const r=await handler({fetcher:f})(post({action:'renew',account:'drive1'},cookieFor(saved)));assert.equal(r.status,409);assert.match(r.headers.get('set-cookie'),/Max-Age=0/);assert.equal((await r.json()).token,undefined);
  }
});
test('logout clears cookies without touching Drive data',async()=>{
  const r=await handler()(post({action:'forget'},cookieFor(saved)));assert.equal(r.status,200);assert.equal(r.headers.getSetCookie().length,3);assert.ok(r.headers.getSetCookie().every(c=>c.includes('Max-Age=0')));
});

test('initial OAuth setup binds the discovered Drive identity to authenticated UID',async()=>{
  const h=handler();
  const start=await h(post({action:'start-setup',persist:true,hint:'test@example.com'}));
  assert.equal(start.status,200);
  const u=new URL((await start.json()).url);
  const flow=firstCookie(start,flowName);
  const callback=await h(get('?code=ok&state='+u.searchParams.get('state'),flow));
  assert.equal(callback.status,303);assert.match(callback.headers.get('location'),/drive=linked/);
  const cookie=firstCookie(callback,sessionName);
  const renewed=await h(post({action:'renew-setup'},cookie));
  assert.equal(renewed.status,200);assert.equal((await renewed.json()).account,'drive1');
  assert.equal((await h(post({action:'renew',account:'drive1'},cookie))).status,200);
  assert.equal((await handler({authenticate:async()=>'bob'})(post({action:'renew-setup'},cookie))).status,409);
});
test('setup renewal is unavailable for ordinary or expired setup cookies',async()=>{
  for(const entry of [saved,{...saved,setupUntil:now-1}]){
    const r=await handler()(post({action:'renew-setup'},cookieFor(entry)));assert.equal(r.status,409);assert.equal((await r.json()).token,undefined);
  }
});
test('calendar offline scope uses separate cookie, is UID-bound, and renews after closure',async()=>{
 const scope='https://www.googleapis.com/auth/calendar.app.created',name='__Host-quadra-calendar-v1';
 const h=handler({fetcher:async(url,options)=>{
   assert.match(url,/oauth2.googleapis.com\/token/);
   return Response.json({token_type:'Bearer',scope,access_token:'calendar-short',refresh_token:options.body.get('grant_type')==='authorization_code'?'calendar-long':undefined,expires_in:3600});
 }});
 const start=await h(post({action:'start-calendar',persist:true})),u=new URL((await start.json()).url);
 assert.equal(u.searchParams.get('scope'),scope);assert.equal(u.searchParams.get('access_type'),'offline');assert.equal(u.searchParams.get('code_challenge_method'),'S256');
 const callback=await h(get('?code=ok&state='+u.searchParams.get('state'),firstCookie(start,flowName)));
 assert.match(callback.headers.get('location'),/calendar-linked/);
 const cookie=firstCookie(callback,name);assert.ok(callback.headers.getSetCookie().some(c=>c.startsWith(name+'=')&&c.includes('HttpOnly')&&c.includes('Max-Age=31536000')));
 const r=await h(post({action:'renew-calendar'},cookie));assert.equal(r.status,200);assert.equal((await r.json()).token,'calendar-short');assert.ok(!JSON.stringify(r.headers).includes('calendar-long'));
 assert.equal((await h(post({action:'renew-calendar'},cookieFor(saved)))).status,409);
 assert.equal((await handler({authenticate:async()=>'bob'})(post({action:'renew-calendar'},cookie))).status,409);
 const forget=await h(post({action:'forget-calendar'},cookie));assert.equal(forget.headers.getSetCookie().length,1);assert.match(forget.headers.getSetCookie()[0],/__Host-quadra-calendar-v1=.*Max-Age=0/);
});
test('popup exchange stores HttpOnly persistent Drive cookie and honors Google expiry',async()=>{
 const h=handler({fetcher:async(url,options)=>{
  if(url.includes('oauth2.googleapis.com/token')){assert.equal(options.body.get('redirect_uri'),ORIGIN);return Response.json({token_type:'Bearer',access_token:'short',refresh_token:'refresh',scope:'https://www.googleapis.com/auth/drive.file',expires_in:3600,refresh_token_expires_in:604800});}
  return Response.json({user:{permissionId:'drive1'}});
 }});
 const req=new Request(ENDPOINT,{method:'POST',headers:{Origin:ORIGIN,'Content-Type':'application/json','Authorization':'Bearer mock','X-Requested-With':'XMLHttpRequest'},body:JSON.stringify({action:'exchange-drive',account:'drive1',code:'code',persist:true})});
 const r=await h(req);assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/Max-Age=604800/);assert.equal((await r.json()).refresh,undefined);
 assert.equal((await h(post({action:'exchange-drive',account:'drive1',code:'code',persist:true}))).status,403);
});
