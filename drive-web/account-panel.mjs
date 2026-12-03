// One settings card, with no duplicate storage fields or disabled desktop pickers.
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button=(action,label,primary=false)=>'<button type="button" class="btn'+(primary?' primary':'')+'" data-account-'+action+'>'+label+'</button>';
export function renderAccountPanel(user,s,status,profile=null){
  const isDrive=s.mode==='drive',isFolder=s.mode==='folder';
  const location=isDrive?'Google Drive':isFolder?'Cartelle del dispositivo':'Memoria del browser';
  const data=isDrive?s.data.name:isFolder?s.dataName:'Memoria privata del browser';
  const backup=isDrive?s.backup.name:isFolder?s.backupName:'Download ZIP su richiesta';
  const folderNote=isDrive?'Le cartelle sono associate a questo account. Usa Configura altro archivio per modificarle.':isFolder?'Le copie ZIP sono salvate nelle cartelle selezionate; questa modalità non sincronizza altri dispositivi.':'Esporta periodicamente uno ZIP fuori dal browser per proteggere le tue registrazioni.';
  const actions=isDrive?button('sync','Sincronizza',true)+button('connect','Rinnova accesso Drive')+button('keep','Attiva accesso duraturo a Drive')+button('backup','Backup su Drive'):isFolder?button('permitdata','Autorizza cartella dati')+button('permitbackup','Autorizza cartella backup')+button('foldercopy','Salva copie nelle cartelle',true):'';
  return '<article class="card account-settings" aria-label="Account e sincronizzazione">'+
    '<div class="card-top account-settings-head"><div><h2>Account e sincronizzazione</h2><p class="subheading">Gestisci il tuo account, i dati e le copie di sicurezza.</p></div><span class="badge soft account-settings-mode">'+esc(location)+'</span></div>'+
    '<div class="account-settings-identity"><div><span class="eyebrow">Account</span><strong class="account-settings-email">' +esc(user.email||'Account Quadra')+'</strong>'+(profile?'<span class="account-settings-hint">Profilo: '+esc(profile.name)+'</span>':'')+'</div><div><span class="eyebrow">Stato archivio</span><p data-account-status role="status">'+esc(status)+'</p>'+(isDrive?'<span class="account-settings-hint">Sincronizzazione '+(s.auto?'automatica':'manuale')+'</span>':'')+'</div></div>'+
    '<section class="account-settings-section"><h3>Dove sono i dati</h3><div class="account-settings-folders"><div class="account-settings-folder"><h4>Dati del gestionale</h4><p>Movimenti, conti, scontrini e documenti</p><code class="storage-path">'+esc(data)+'</code></div><div class="account-settings-folder"><h4>Backup e copie di sicurezza</h4><p>Archivi ZIP e copie di protezione</p><code class="storage-path">'+esc(backup)+'</code></div></div><p class="form-hint">'+esc(folderNote)+'</p></section>'+
    (actions?'<section class="account-settings-section"><h3>'+(isDrive?'Sincronizzazione e accesso Drive':'Salvataggio nelle cartelle')+'</h3><div class="account-settings-actions">'+actions+'</div></section>':'')+
    '<section class="account-settings-section"><h3>Gestione archivio</h3><div class="account-settings-actions">'+(profile?button('profile','Cambia profilo'):'')+button('config','Configura altro archivio')+'<button type="button" class="btn" data-recovery-local>Copie di recupero</button>'+button('logout','Esci')+'</div></section>'+
    '<p class="welcome-note account-settings-legal"><a href="/informazioni/privacy.html" target="_blank" rel="noopener">Privacy</a> · <a href="/informazioni/termini.html" target="_blank" rel="noopener">Condizioni d’uso</a></p></article>';
}
