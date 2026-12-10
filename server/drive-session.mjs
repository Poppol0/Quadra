import {randomBytes,createCipheriv,createDecipheriv,createHash,verify,timingSafeEqual} from 'node:crypto';
export const ORIGIN='https://quadra-web.vercel.app';
export const ENDPOINT=ORIGIN+'/api/drive-session';
const APP=ORIGIN+'/';
const SCOPE='https://www.googleapis.com/auth/drive.file';
const SESSION='__Host-quadra-drive-v2',FLOW='__Host-quadra-drive-flow-v2';
const CALENDAR_SCOPE='https://www.googleapis.com/auth/calendar.app.created';
const CALENDAR_SESSION='__Host-quadra-calendar-v1';
const TTL=365*24*60*60, FLOW_TTL=600;
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(x);
const validToken=x=>typeof x==='string'&&x.length>0&&x.length<=2500&&!/[\r\n]/.test(x);
const nowSeconds=()=>Math.floor(Date.now()/1000);
class HttpError extends Error{constructor(status,code){super(code);this.status=status;this.code=code;}}
const fail=(status,code)=>{throw new HttpError(status,code);};
export function configuration(env){
  const project=env.QUADRA_FIREBASE_PROJECT_ID,client=env.QUADRA_DRIVE_CLIENT_ID,secret=env.QUADRA_DRIVE_CLIENT_SECRET,key=env.QUADRA_DRIVE_SESSION_KEY;
  if(project!=='quadra-516113'||typeof client!=='string'||!/^184090468991-[\w-]+\.apps\.googleusercontent\.com$/.test(client)||typeof secret!=='string'||!secret||typeof key!=='string'||!/^[0-9a-f]{64}$/i.test(key))return null;
  return {project,client,secret,key:Buffer.from(key,'hex')};
}
export function seal(key,purpose,value){
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);
  c.setAAD(Buffer.from(purpose));
  const data=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);
  const result=Buffer.concat([iv,c.getAuthTag(),data]).toString('base64url');
  if(result.length>3700)fail(400,'session_too_large');
  return result;
}
export function unseal(key,purpose,value){
  try{
    if(typeof value!=='string'||value.length>3700||!/^[\w-]+$/.test(value))return null;
    const bytes=Buffer.from(value,'base64url');if(bytes.length<29)return null;
    const d=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
    d.setAAD(Buffer.from(purpose));d.setAuthTag(bytes.subarray(12,28));
    return JSON.parse(Buffer.concat([d.update(bytes.subarray(28)),d.final()]).toString('utf8'));
  }catch(_){return null;}
}
const cookie=(name,value,maxAge)=>name+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax'+(maxAge===undefined?'':'; Max-Age='+Math.max(0,Math.floor(maxAge)));
const clear=name=>cookie(name,'',0);
function cookies(req,name){const matches=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));return matches.length===1?matches[0].slice(name.length+1):null;}
const safeHeaders=()=>new Headers({'Cache-Control':'no-store, private, max-age=0','Pragma':'no-cache','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"});
function json(value,status=200,set=[]){const headers=safeHeaders();headers.set('Content-Type','application/json; charset=utf-8');for(const c of set)headers.append('Set-Cookie',c);return new Response(JSON.stringify(value),{status,headers});}
function redirect(result,set=[]){const headers=safeHeaders();headers.set('Location',APP+'?drive='+encodeURIComponent(result));for(const c of set)headers.append('Set-Cookie',c);return new Response(null,{status:303,headers});}
function same(a,b){if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
function claimsPart(part){return JSON.parse(Buffer.from(part,'base64url').toString('utf8'));}
export function verifyFirebaseJWT(jwt,project,keys,now=nowSeconds()){
  try{
    if(typeof jwt!=='string'||jwt.length>12000)return null;
    const parts=jwt.split('.');if(parts.length!==3||parts.some(p=>!/^[\w-]+$/.test(p)))return null;
    const [h,p,s]=parts,header=claimsPart(h),claims=claimsPart(p);
    if(header.alg!=='RS256'||typeof header.kid!=='string'||!Object.hasOwn(keys,header.kid)||typeof keys[header.kid]!=='string')return null;
    if(!verify('RSA-SHA256',Buffer.from(h+'.'+p),keys[header.kid],Buffer.from(s,'base64url')))return null;
    if(claims.aud!==project||claims.iss!=='https://securetoken.google.com/'+project||typeof claims.sub!=='string'||!claims.sub.length||claims.sub.length>128||claims.email_verified!==true)return null;
    if(!Number.isFinite(claims.exp)||claims.exp<=now||!Number.isFinite(claims.iat)||claims.iat>now+60||!Number.isFinite(claims.auth_time)||claims.auth_time>now+60||claims.auth_time>claims.iat+60)return null;
    return {uid:claims.sub};
  }catch(_){return null;}
}
let cachedKeys=null,keyUntil=0;
async function keys(fetcher,now){
  if(cachedKeys&&now<keyUntil)return cachedKeys;
  const response=await fetcher('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',{signal:AbortSignal.timeout(7000),redirect:'error'});
  if(!response.ok)fail(503,'auth_unavailable');
  const result=await response.json();
  if(!result||typeof result!=='object'||Array.isArray(result))fail(503,'auth_unavailable');
  const max=Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/i)?.[1]||60);
  cachedKeys=result;keyUntil=now+Math.min(3600,Math.max(0,max));return result;
}
async function identity(req,cfg,fetcher,now){
  const auth=req.headers.get('authorization')||'';
  if(!auth.startsWith('Bearer '))fail(401,'login_required');
  const jwt=auth.slice(7);
  const found=verifyFirebaseJWT(jwt,cfg.project,await keys(fetcher,now),now);
  if(!found)fail(401,'login_required');
  return found.uid;
}
async function postBody(req){
  if(req.headers.get('origin')!==ORIGIN||!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))fail(403,'origin_denied');
  const length=Number(req.headers.get('content-length')||0);if(length>8192)fail(413,'too_large');
  const raw=await req.text();if(raw.length>8192)fail(413,'too_large');
  try{const body=JSON.parse(raw);if(!body||typeof body!=='object'||Array.isArray(body))throw Error();return body;}catch(_){fail(400,'invalid_request');}
}
async function tokenRequest(cfg,params,fetcher,scope=SCOPE){
  const response=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:cfg.client,client_secret:cfg.secret,...params}),signal:AbortSignal.timeout(10000),redirect:'error'});
  const t=await response.json();
  if(!response.ok){if(t.error==='invalid_grant')fail(409,'reauthorize');fail(503,'google_unavailable');}
  if(!validToken(t.access_token)||String(t.token_type).toLowerCase()!=='bearer'||!Number.isFinite(Number(t.expires_in))||Number(t.expires_in)<=120||Number(t.expires_in)>7200)fail(502,'invalid_google_token');
  if(t.scope&&t.scope.split(/\s+/).some(x=>x!==scope))fail(403,'unexpected_scope');
  if(params.grant_type==='authorization_code'&&!String(t.scope||'').split(/\s+/).includes(scope))fail(403,'scope_required');
  return t;
}
async function driveIdentity(access,fetcher){
  const response=await fetcher('https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)',{headers:{Authorization:'Bearer '+access},signal:AbortSignal.timeout(8000),redirect:'error'});
  if(response.status===401||response.status===403)fail(409,'reauthorize');
  if(!response.ok)fail(503,'google_unavailable');
  const user=(await response.json()).user;
  if(!validId(user?.permissionId))fail(502,'invalid_drive_account');
  return user.permissionId;
}
function newEntry(uid,account,t,now,persist,extra={}){
  if(!validToken(t.refresh_token))fail(409,'refresh_required');
  const reported=Number(t.refresh_token_expires_in);
  const hardExp=Number.isFinite(reported)&&reported>0?now+reported:null;
  return {uid,account,refresh:t.refresh_token,exp:Math.min(now+TTL,hardExp||Infinity),hardExp,persist:persist===true,...extra};
}
function renewEntry(saved,t,now){
  const reported=Number(t.refresh_token_expires_in);
  const hardExp=Number.isFinite(reported)&&reported>0?now+reported:saved.hardExp;
  // Old cookies lack a known provider expiry; do not extend them blindly.
  const exp=Object.hasOwn(saved,'hardExp')?Math.min(now+TTL,hardExp||Infinity):saved.exp;
  return {...saved,refresh:validToken(t.refresh_token)?t.refresh_token:saved.refresh,exp,...(Object.hasOwn(saved,'hardExp')?{hardExp}:{})};
}
export function createHandler({env=process.env,fetcher=fetch,clock=nowSeconds,authenticate=identity}={}){
  return async req=>{
    const url=new URL(req.url),cfg=configuration(env),now=clock();
    if(url.origin!==ORIGIN||url.pathname!=='/api/drive-session')return json({error:'not_found'},404);
    if(req.method==='GET'&&!url.searchParams.has('code')&&!url.searchParams.has('error')&&!url.searchParams.has('state'))return json({enabled:!!cfg});
    if(req.method==='GET'){
      if(!cfg)return redirect('unavailable',[clear(FLOW)]);
      try{
        const f=unseal(cfg.key,FLOW,cookies(req,FLOW));
        if(!f||f.exp<=now||!same(f.state,url.searchParams.get('state'))||!(f.kind==='calendar'||validId(f.account)||(f.setup===true&&f.account===null))||typeof f.uid!=='string'||!f.uid||!validToken(f.verifier))fail(400,'invalid_state');
        if(url.searchParams.has('error'))return redirect('cancelled',[clear(FLOW)]);
        const code=url.searchParams.get('code');if(!validToken(code))fail(400,'invalid_code');
        const calendar=f.kind==='calendar';
        const t=await tokenRequest(cfg,{grant_type:'authorization_code',code,redirect_uri:ENDPOINT,code_verifier:f.verifier},fetcher,calendar?CALENDAR_SCOPE:SCOPE);
        if(calendar){const entry=newEntry(f.uid,null,t,now,f.persist);return redirect('calendar-linked',[clear(FLOW),cookie(CALENDAR_SESSION,seal(cfg.key,CALENDAR_SESSION,entry),entry.persist?entry.exp-now:undefined)]);}
        if(!validToken(t.refresh_token))fail(409,'refresh_required');
        const account=await driveIdentity(t.access_token,fetcher);
        if(f.account!==null&&account!==f.account)fail(409,'wrong_account');
        const entry=newEntry(f.uid,account,t,now,f.persist,f.setup===true?{setupUntil:now+FLOW_TTL}:{});
        return redirect('linked',[clear(FLOW),cookie(SESSION,seal(cfg.key,SESSION,entry),entry.persist?entry.exp-now:undefined)]);
      }catch(e){return redirect(e instanceof HttpError?e.code:'unavailable',[clear(FLOW)]);}
    }
    if(req.method!=='POST')return json({error:'method_not_allowed'},405);
    try{
      const b=await postBody(req);
      // Clearing the caller's own cookies requires same-origin POST, but no
      // valid ID token; logout should work even if Firebase has expired.
      if(b.action==='forget')return json({ok:true},200,[clear(FLOW),clear(SESSION),clear(CALENDAR_SESSION)]);
      if(b.action==='forget-calendar')return json({ok:true},200,[clear(CALENDAR_SESSION)]);
      if(!cfg)fail(503,'not_configured');
      const uid=await authenticate(req,cfg,fetcher,now);
      const calendar=['start-calendar','renew-calendar','exchange-calendar'].includes(b.action),session=calendar?CALENDAR_SESSION:SESSION,scope=calendar?CALENDAR_SCOPE:SCOPE;
      const setup=b.action==='start-setup'||b.action==='renew-setup';
      if(!calendar&&!setup&&!validId(b.account))fail(400,'invalid_account');
      if(b.action==='exchange-drive'||b.action==='exchange-calendar'){
        if(!validToken(b.code)||req.headers.get('x-requested-with')!=='XMLHttpRequest')fail(403,'invalid_code_request');
        const t=await tokenRequest(cfg,{grant_type:'authorization_code',code:b.code,redirect_uri:ORIGIN},fetcher,scope);
        const account=calendar?null:await driveIdentity(t.access_token,fetcher);
        if(!calendar&&account!==b.account)fail(409,'wrong_account');
        const entry=newEntry(uid,account,t,now,b.persist);
        return json({account,token:t.access_token,expires:(now+Number(t.expires_in)-60)*1000},200,[cookie(session,seal(cfg.key,session,entry),entry.persist?entry.exp-now:undefined)]);
      }
      if(b.action==='start'||b.action==='start-setup'||b.action==='start-calendar'){
        const state=randomBytes(32).toString('base64url'),verifier=randomBytes(48).toString('base64url');
        const f={uid,kind:calendar?'calendar':'drive',account:setup||calendar?null:b.account,state,verifier,exp:now+FLOW_TTL,persist:b.persist===true,setup};
        const u=new URL('https://accounts.google.com/o/oauth2/v2/auth');
        u.search=new URLSearchParams({client_id:cfg.client,redirect_uri:ENDPOINT,response_type:'code',scope,access_type:'offline',prompt:'consent',include_granted_scopes:'false',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'}).toString();
        if(typeof b.hint==='string'&&b.hint.length<=254&&/^[^\s@]+@[^\s@]+$/.test(b.hint))u.searchParams.set('login_hint',b.hint);
        return json({url:u.href},200,[cookie(FLOW,seal(cfg.key,FLOW,f),FLOW_TTL)]);
      }
      if(b.action!=='renew'&&b.action!=='renew-setup'&&b.action!=='renew-calendar')fail(400,'invalid_action');
      const saved=unseal(cfg.key,session,cookies(req,session));
      if(!saved||saved.uid!==uid||(!calendar&&(!validId(saved.account)||(setup?(!Number.isFinite(saved.setupUntil)||saved.setupUntil<=now):saved.account!==b.account)))||!validToken(saved.refresh)||!Number.isFinite(saved.exp)||saved.exp<=now)return json({error:'reauthorize'},409);
      try{
        const t=await tokenRequest(cfg,{grant_type:'refresh_token',refresh_token:saved.refresh},fetcher,scope);
        const account=calendar?null:await driveIdentity(t.access_token,fetcher);
        if(!calendar&&account!==saved.account)fail(409,'wrong_account');
        const updated=renewEntry(saved,t,now);
        const set=[cookie(session,seal(cfg.key,session,updated),saved.persist?updated.exp-now:undefined)];
        return json({account,token:t.access_token,expires:(now+Number(t.expires_in)-60)*1000},200,set);
      }catch(e){if(e instanceof HttpError&&e.status===409)return json({error:'reauthorize'},409,[clear(session)]);throw e;}
    }catch(e){return json({error:e instanceof HttpError?e.code:'unavailable'},e instanceof HttpError?e.status:503);}
  };
}
