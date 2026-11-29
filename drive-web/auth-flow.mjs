export const PRODUCTION_HOST='quadra-web.vercel.app';
export function googleMode({protocol,hostname,search,userAgent='',platform='',maxTouchPoints=0}){
  if(protocol!=='https:'||hostname!==PRODUCTION_HOST)return 'popup';
  const explicit=new URLSearchParams(search).get('google');
  if(explicit==='popup'||explicit==='redirect')return explicit;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)||(platform==='MacIntel'&&maxTouchPoints>1)?'redirect':'popup';
}
export function googleAuthConfig(config,mode){
  return mode==='redirect'?{...config,authDomain:PRODUCTION_HOST}:{...config};
}
export function authError(error){
  const c=error?.code;
  if(['auth/popup-closed-by-user','auth/popup-blocked','auth/cancelled-popup-request','auth/web-storage-unsupported','auth/operation-not-supported-in-this-environment'].includes(c))return 'La finestra Google è stata chiusa o non è disponibile. Apri Quadra direttamente in Safari o Chrome e riprova. Puoi anche scegliere l’accesso senza popup oppure usare email e password.';
  if(c==='auth/unauthorized-domain')return 'Il dominio di Quadra non è autorizzato in Firebase.';
  if(c==='auth/network-request-failed')return 'Connessione non disponibile. Controlla Internet e riprova.';
  if(c==='auth/account-exists-with-different-credential')return 'Esiste già un account con questa email. Accedi con il metodo di registrazione originale.';
  if(c==='auth/invalid-credential')return 'Email o password non valide. Verifica i dati oppure recupera la password.';
  if(c?.startsWith('auth/'))return 'Accesso non riuscito ('+c+'). Riprova in Safari o Chrome.';
  return String(error?.message||error);
}
