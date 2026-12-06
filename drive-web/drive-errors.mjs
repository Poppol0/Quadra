// Report operation and Google's structured reason, not raw response messages
// (which may contain private email addresses, file IDs or request details).
const advice={
 appNotAuthorizedToFile:'Autorizza questa cartella tramite il selettore Google Drive.',
 cannotDeletePermission:'Google non consente di rimuovere questo permesso. Verifica se è ereditato da una cartella superiore; rimuovilo manualmente in Drive se opportuno. Quadra non modifica le cartelle superiori.',
 cannotModifyInheritedTeamDrivePermission:'Il permesso è ereditato. Verifica la cartella superiore direttamente in Drive.',
 insufficientFilePermissions:'Controlla proprietà e ruolo di modifica/condivisione della cartella.',
 insufficientPermissions:'Ricollega Google Drive e verifica le autorizzazioni richieste.',
 domainPolicy:'Le regole dell’account Google limitano questa operazione.',
 cannotShareAcrossDomains:'Google non consente questa condivisione tra gli account selezionati.',
 invalidSharingRequest:'Verifica che il destinatario sia un account Google e che la condivisione sia consentita.',
 sharingRateLimitExceeded:'Limite temporaneo delle condivisioni Google raggiunto. Riprova più tardi.',
 rateLimitExceeded:'Limite temporaneo delle richieste Drive raggiunto.',
 userRateLimitExceeded:'Limite temporaneo delle richieste Drive raggiunto.',
 storageQuotaExceeded:'Spazio Drive esaurito.',
 notFound:'La cartella o il file non esiste oppure non è autorizzato per Quadra.',
 sendNotificationEmail:'Completa la condivisione direttamente in Google Drive con la notifica richiesta.'
};
export async function driveResponseError(response,method,pathname){
 let reason='';
 try{
   const body=await response.json(),raw=body?.error?.errors?.[0]?.reason||body?.error?.details?.find(d=>typeof d?.reason==='string')?.reason;
   if(typeof raw==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(raw))reason=raw;
 }catch(_){}
 const permission=/\/permissions(?:\/|$)/.test(pathname),op=permission?({GET:'lettura condivisioni',POST:'aggiunta collaboratore',PATCH:'aggiornamento collaboratore',DELETE:'revoca collaboratore'}[method]||'condivisioni'):method==='GET'?'lettura file o cartella':method==='PATCH'?'aggiornamento file o cartella':method==='POST'||method==='PUT'?'scrittura Drive':'operazione Drive';
 const fallback=response.status===404?advice.notFound:permission&&response.status===403?'Google ha rifiutato la gestione delle condivisioni. Controlla la cartella e i collaboratori direttamente in Drive.':'Controlla autorizzazioni, quota e connessione.';
 const e=new Error('Google Drive: '+op+' non riuscita ('+response.status+(reason?' · '+reason:'')+'). '+(advice[reason]||fallback));
 e.status=response.status;e.reason=reason;e.operation=op;return e;
}
