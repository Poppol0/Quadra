// The popup keeps the HTTP-only refresh cookie in the same app context (including PWA).
export function googleCode(clientId,scope,hint){
  return new Promise((resolve,reject)=>{
    if(!window.google?.accounts?.oauth2?.initCodeClient){reject(Error('Servizio Google non pronto.'));return;}
    let timer=setTimeout(()=>reject(Error('Autorizzazione Google non completata.')),120000);
    const finish=(fn,value)=>{clearTimeout(timer);fn(value);};
    try{
      google.accounts.oauth2.initCodeClient({client_id:clientId,scope,ux_mode:'popup',include_granted_scopes:false,login_hint:hint||undefined,select_account:true,
        callback:r=>r.error||!r.code?finish(reject,Error('Consenso Google non concesso.')):finish(resolve,r.code),
        error_callback:()=>finish(reject,Error('Finestra Google chiusa o bloccata.'))}).requestCode();
    }catch(e){finish(reject,e);}
  });
}
