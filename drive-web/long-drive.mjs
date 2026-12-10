// Capture the real fetch before Quadra's local accounting API wrapper.
const endpoint='/api/drive-session';
export function createLongDriveClient(network){
  let available=null,checking=null;
  async function enabled(){
    if(available!==null)return available;
    if(!checking)checking=(async()=>{try{const r=await network(endpoint,{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(5000)});if(!r.ok)return false;available=(await r.json()).enabled===true;return available;}catch(_){return false;}finally{checking=null;}})();
    return checking;
  }
  async function request(user,body){
    const headers={'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'};
    if(user)headers.Authorization='Bearer '+await user.getIdToken();
    const r=await network(endpoint,{method:'POST',headers,credentials:'same-origin',cache:'no-store',body:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
    let data={};try{data=await r.json();}catch(_){}
    return {ok:r.ok,status:r.status,...data};
  }
  const record=r=>({account:r.account,token:r.token,expires:r.expires});
  const authUrl=r=>{if(!r.ok)throw Error('Impossibile preparare autorizzazione Google.');const u=new URL(r.url);if(u.origin!=='https://accounts.google.com'||u.pathname!=='/o/oauth2/v2/auth')throw Error('Destinazione OAuth non valida');return u.href;};
  return {enabled,
    async renewCalendar(user){const r=await request(user,{action:'renew-calendar'});if(!r.ok){if([409,401].includes(r.status))return null;throw Error('Rinnovo Calendar temporaneamente non disponibile.');}return record(r);},
    async beginCalendar(user,persist){return authUrl(await request(user,{action:'start-calendar',hint:user.email||'',persist}));},
    async exchange(user,kind,code,account,persist){const r=await request(user,{action:kind==='calendar'?'exchange-calendar':'exchange-drive',code,account,persist});if(!r.ok){const e=Error(r.error==='wrong_account'?'Account Google diverso da quello associato.':'Autorizzazione duratura non completata.');e.code=r.error;throw e;}return record(r);},
    async forgetCalendar(){try{await request(null,{action:'forget-calendar'});}catch(_){}},
    async renew(user,s){if(!await enabled())return null;const r=await request(user,{action:'renew',account:s.account});if(!r.ok){if(r.status===409||r.status===401)return null;throw Error('Rinnovo Drive temporaneamente non disponibile.');}return {account:r.account,token:r.token,expires:r.expires};},
    async renewSetup(user){const r=await request(user,{action:'renew-setup'});if(!r.ok)return null;return {account:r.account,token:r.token,expires:r.expires};},
    async beginSetup(user,persist){const r=await request(user,{action:'start-setup',hint:user.email||'',persist});if(!r.ok)throw Error('Impossibile collegare Google Drive.');const u=new URL(r.url);if(u.origin!=='https://accounts.google.com'||u.pathname!=='/o/oauth2/v2/auth')throw Error('Destinazione OAuth non valida');return u.href;},
    async begin(user,s,persist){if(!await enabled())return null;const r=await request(user,{action:'start',account:s.account,hint:s.accountEmail||user.email||'',persist});if(!r.ok)throw Error('Impossibile preparare il collegamento duraturo a Drive.');const u=new URL(r.url);if(u.origin!=='https://accounts.google.com'||u.pathname!=='/o/oauth2/v2/auth')throw Error('Destinazione OAuth non valida');return u.href;},
    async forget(){try{await request(null,{action:'forget'});}catch(_){}}
  };
}
