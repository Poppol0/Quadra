// Short-lived Drive access only. Never store refresh tokens or passwords.
const PREFIX='quadra-drive-tab-v1:';
export const sessionKey=namespace=>PREFIX+namespace;
export function validDriveSession(raw,account,now=Date.now()){
  if(!raw||raw.account!==account||typeof raw.token!=='string'||!raw.token||raw.token.length>8192||!Number.isFinite(raw.expires)||raw.expires<=now||raw.expires>now+2*60*60*1000)return null;
  return {account,token:raw.token,expires:raw.expires};
}
export function removeDriveSession(storage,namespace){
  try{storage.removeItem(sessionKey(namespace));}catch(_){}
}
export function readDriveSession(storage,namespace,account,now=Date.now()){
  try{
    const record=validDriveSession(JSON.parse(storage.getItem(sessionKey(namespace))||'null'),account,now);
    if(!record)removeDriveSession(storage,namespace);
    return record;
  }catch(_){removeDriveSession(storage,namespace);return null;}
}
export function saveDriveSession(storage,namespace,account,raw,now=Date.now()){
  const record=validDriveSession(raw,account,now);
  if(!record){removeDriveSession(storage,namespace);return false;}
  try{storage.setItem(sessionKey(namespace),JSON.stringify(record));return true;}catch(_){return false;}
}
export function clearDriveSessions(storage){
  try{for(let i=storage.length-1;i>=0;i--){const k=storage.key(i);if(k?.startsWith(PREFIX))storage.removeItem(k);}}catch(_){}
}
// A fresh login or missing local archive gets a choice screen; an ordinary
// refresh with a cached archive goes directly to the accounting UI.
export const resumeAction=({cached,freshLogin})=>cached&&!freshLogin?'open':'choose';
