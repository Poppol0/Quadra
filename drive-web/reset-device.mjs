// Restart onboarding only. Preserve every archive, recovery copy and
// remote authorization. Never delete IndexedDB, Firestore or Drive files.
const exact=new Set(['quadra-remember-device-v1','quadra-drive-setup-v1','quadra-drive-logout-v1']);
export function isQuadraPreference(key){
  return typeof key==='string'&&(exact.has(key)||['quadra-account-v1:','quadra-profile-v1:','quadra-drive-tab-v1:'].some(prefix=>key.startsWith(prefix)));
}
function removePreferences(storage){
  for(let i=storage.length-1;i>=0;i--){
    const key=storage.key(i);if(isQuadraPreference(key))storage.removeItem(key);
  }
}
export async function resetQuadraDevice({local,session,disconnect}){
  await disconnect();
  removePreferences(local);removePreferences(session);
  // Do not automatically reuse a former long-lived Drive connection.
  local.setItem('quadra-drive-logout-v1','1');
}
