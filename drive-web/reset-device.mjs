// Explicit device-only reset. Never delete Firestore, Drive or unrelated
// browser data; preserve the installed PWA's static cache.
export function isQuadraDatabase(name){
  return typeof name==='string'&&(name==='quadra-online'||name.startsWith('quadra-account-'));
}
export function isQuadraPreference(key){
  return typeof key==='string'&&(key.startsWith('quadra-')||key==='nido-theme'||(/^%5B/i.test(key)&&/:quadra-(notify-local-v1|notified-)/.test(key)));
}
function deleteDatabase(factory,name){
  return new Promise((resolve,reject)=>{
    let settled=false;
    const finish=error=>{if(settled)return;settled=true;clearTimeout(timer);if(error)reject(error);else resolve();};
    const timer=setTimeout(()=>finish(Error('Rimozione della copia locale non conclusa. Chiudi tutte le altre finestre di Quadra e riprova.')),12000);
    try{
      const req=factory.deleteDatabase(name);
      req.onsuccess=()=>finish();
      req.onerror=()=>finish(req.error||Error('Impossibile rimuovere la copia locale.'));
      req.onblocked=()=>finish(Error('Una finestra di Quadra sta ancora utilizzando una copia locale. Chiudila e riprova.'));
    }catch(error){finish(error);}
  });
}
export async function listQuadraDatabases(factory){
  if(typeof factory?.databases!=='function')throw Error('Questo browser non permette di verificare tutte le copie locali. Usa le impostazioni del browser per eliminare i dati del solo sito Quadra.');
  const rows=await factory.databases();
  if(!Array.isArray(rows))throw Error('Elenco copie locali non disponibile.');
  return [...new Set(rows.map(row=>row?.name).filter(isQuadraDatabase))];
}
function removePreferences(storage){
  for(let i=storage.length-1;i>=0;i--){
    const key=storage.key(i);if(isQuadraPreference(key))storage.removeItem(key);
  }
}
export async function resetQuadraDevice({factory,local,session,disconnect}){
  // Discover the databases before signing out so unsupported browsers do
  // not partially reset a session. Only delete app-owned databases.
  const names=await listQuadraDatabases(factory);
  await disconnect();
  for(const name of names)await deleteDatabase(factory,name);
  if((await listQuadraDatabases(factory)).length)throw Error('Una copia di Quadra è ancora presente. Chiudi le altre finestre e riprova.');
  removePreferences(local);removePreferences(session);
  // Prevent a previously authorized long-lived Drive connection from
  // automatically reconnecting to the old test archive.
  local.setItem('quadra-drive-logout-v1','1');
  return names.length;
}
