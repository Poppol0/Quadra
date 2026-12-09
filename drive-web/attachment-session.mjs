// Restore only a Drive identity already bound to this Quadra user. The
// server returns short-lived tokens; the refresh credential stays HttpOnly.
export async function restoreAttachmentSession({local,user,guard,drive,read,renew,allowRenew,verify,save}){
  if(!guard()||!local?.account||!local.accountEmail||local.accountEmail.toLowerCase()!==user.email?.toLowerCase())return false;
  const cached=read(local.account);
  let restored=!!(cached&&await drive.restore(cached,local,guard));
  if(!restored&&allowRenew&&guard()){
    const record=await renew(user,local);
    restored=!!(record&&await drive.restore(record,local,guard));
  }
  if(!restored||!guard()||drive.identity?.permissionId!==local.account||drive.identity?.emailAddress?.toLowerCase()!==user.email?.toLowerCase())return false;
  await verify();
  if(!guard())return false;
  save(local.account,{account:local.account,token:drive.token,expires:drive.expires});
  return true;
}
