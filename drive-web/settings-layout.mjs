import release from './release-notes.json' with {type:'json'};

const sections=[
 ['account','Account e famiglia'],['data','Dati e sincronizzazione'],['categories','Categorie'],
 ['alerts','Notifiche e calendario'],['backup','Backup e recupero'],['export','Importazione e Esportazione'],
 ['theme','Aspetto'],['advanced','Avanzate'],['about','Informazioni su Quadra'],['security','Zona di sicurezza']
];
const history=[
 ['1.4.7','Selezione del mese senza ripetere l’anno, filtri combinabili in Movimenti, bilanci per persona ed estratti conto su più mesi.'],
 ['1.4.6','Importazione Dare e Avere, rimborsi, data locale, previsioni dei giroconti e budget familiari.'],
 ['1.4.5','Liquidità e previsioni a 30 giorni in Panoramica, movimenti semplificati e saldi iniziali suggeriti.'],
 ['1.4.4','Accesso e configurazione in quattro passaggi.'],
 ['1.4.3','Famiglia in Gestione, importazione Excel e CSV nelle Impostazioni, unione JSON compatta e anteprime dei temi.'],
 ['1.4.2','Impostazioni organizzate per sezione, backup per tipo di archivio e verifica aggiornamenti.'],
 ['1.4.1','Monitoraggio facoltativo di mutui, finanziamenti e rateizzazioni.'],
 ['1.4','Finanziamenti, ammortamenti e investimenti. Scelta del calendario Google esistente.'],
 ['1.3','Barra laterale adattiva e ricerca delle sezioni.'],
 ['1.2','Pianificazione finanziaria ed entrate ricorrenti.'],
 ['1.1.2','Conferma dei movimenti segnalati come possibili duplicati.'],
 ['1.1','Controlli e riconciliazioni.'],['1.0','Gestione finanziaria familiare.']
];
const stamp=t=>t?new Date(t).toLocaleString('it-IT'):'Non ancora effettuata';
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function installSettings(root,mode,updates,initial='account'){
 let selected=initial,result=null;
 const media=window.matchMedia?.('(max-width: 760px)');
 const small=()=>Boolean(media?.matches);
 const current=()=>root.querySelector('[data-settings-layout]');
 function paint(box){
  const narrow=small();
  if(!selected&&!narrow)selected='account';
  for(const btn of box.querySelectorAll('[data-settings-open]')){
   const on=btn.dataset.settingsOpen===selected;
   btn.setAttribute('aria-expanded',String(on));
   document.getElementById(btn.getAttribute('aria-controls')).hidden=!on;
  }
 }
 function updateStatus(){
  const box=current();if(!box)return;
  const set=(key,v)=>{const el=box.querySelector('[data-settings-'+key+']');if(el&&el.textContent!==v)el.textContent=v;};
  set('status',result?.message||'');
  set('latest',result?.version||'Da verificare');
  set('last',stamp(updates?.lastSuccess));
 }
 root.addEventListener('click',async e=>{
  if(e.target.closest('[data-settings-transfer]'))selected='export';
  if(e.target.closest('[data-settings-calendar]'))selected='alerts';
  const box=current();if(!box||!box.contains(e.target))return;
  const btn=e.target.closest('[data-settings-open]');
  if(btn){
   const key=btn.dataset.settingsOpen;
   selected=small()&&selected===key?'':key;paint(box);
   if(small()&&selected)btn.scrollIntoView({block:'start'});
   return;
  }
  const check=e.target.closest('[data-settings-check]');
  if(!check||check.disabled)return;
  check.disabled=true;result={message:'Verifica in corso…'};updateStatus();
  try{result=updates?await updates.manualCheck():{message:'Aggiornamenti automatici non supportati in questo browser.'};}
  catch{result={message:'Controllo non riuscito. Riprova.'};}
  finally{check.disabled=false;updateStatus();}
 });
 media?.addEventListener?.('change',()=>{if(current())paint(current());});
 return function layout(html,theme='dark',names={dark:'Night green',light:'Bright Light',oat:'Oat Milk',midnight:'Midnight black'}){
  const tpl=document.createElement('template');tpl.innerHTML=html;
  const q=selector=>tpl.content.querySelector(selector);
  const el=sel=>q(sel)?.outerHTML||'';
  const action=name=>el('[data-account-'+name+']');
  const buttons=content=>'<div class="account-settings-actions">'+content+'</div>';
  const card=(title,body)=>'<article class="card"><h2>'+title+'</h2>'+body+'</article>';
  const group=selector=>q(selector)?.closest('section')?.outerHTML||'';
  const article=selector=>q(selector)?.closest('article')?.outerHTML||'';
  const cloud=mode==='cloud',folder=mode==='folder';
  const reset=action('device-reset'),driveBackup=action('backup');
  const content={};
  content.account=card('Account e famiglia',el('.account-settings-mode')+el('.account-settings-identity')+buttons(action('profile')+action('family-access')+action('logout')));
  q('[data-account-family-access]')?.remove();q('[data-account-backup]')?.remove();
  const storage=group('.account-settings-folders');
  const sync=group('[data-account-sync],[data-account-permitdata]');
  content.data='<article class="card account-settings">'+storage+sync+group('[data-cloud-files-status]')+'</article>';
  content.categories=el('#categorie');
  const alerts=q('.notification-settings');
  alerts.querySelector('.subheading').textContent='Avvisi locali su questo dispositivo';
  alerts.querySelector('.explain').textContent='Quadra controlla le scadenze quando apri l’app. Per i promemoria ad app chiusa, configura le notifiche in Google Calendar.';
  content.alerts=alerts.outerHTML+el('.qcal-card');
  content.backup=card('Backup completo ZIP','<p class="explain">Archivio, foto e PDF. Scarica una copia indipendente sul dispositivo.</p>'+buttons(el('[data-action="export-zip"]')+driveBackup+(folder?el('[data-action="save-backup-folder"]').replace('Salva backup','Salva ZIP nella cartella backup'):'')+el('[data-recovery-local]'))+group('[data-cloud-backup-status]'));
  content.export=card('Importazione','<p class="explain">Carica i movimenti da un estratto conto e controlla l’anteprima prima di confermare.</p>'+buttons('<button type="button" class="btn primary" data-nav="file-import">Importa Excel / CSV</button>'))+card('Esportazione','<p class="explain">CSV per analizzare i movimenti. JSON per i dati dell’archivio, senza allegati. Per includere foto e PDF scegli il backup ZIP in Backup e recupero.</p>'+buttons(el('[data-action="export-csv"]')+el('[data-action="export"]'))+el('.backup-actions + .card-foot'));
  content.theme=card('Aspetto','<p class="explain">Seleziona un tema per applicarlo subito su questo dispositivo.</p><div class="q-theme-grid">'+
    ['dark','light','oat','midnight'].map(key=>'<button type="button" class="q-theme" data-set-theme="'+key+'" aria-pressed="'+(key===theme)+'">'+
      '<span class="q-theme-preview" aria-hidden="true"><span class="q-theme-nav"><i></i><i></i><i></i></span><span class="q-theme-graph"><i></i><i></i><i></i><i></i><i></i><i></i></span></span>'+
      '<span class="q-theme-name">'+escape(names[key])+'<span aria-hidden="true">'+(key===theme?'✓':'')+'</span></span></button>').join('')+'</div>');
  const merge=q('#seed-file').closest('article');
  const picker=merge.querySelector('.styled-file-picker')?.outerHTML||el('#seed-file');
  content.advanced=card('Cambia archivio','<p class="explain">Scegli un altro archivio per questo dispositivo.</p>'+buttons(action('config')))+
    card('Unisci dati da un JSON','<p class="explain">Aggiunge solo le voci mancanti, senza sostituire quelle con lo stesso ID. Usa un JSON senza allegati o PDF.</p>'+
      '<div class="q-merge">'+picker+'<button type="button" data-action="import" class="btn primary">Unisci JSON</button></div>'+
      '<p class="form-hint" id="import-status" role="status">Prima di procedere, scarica una copia ZIP da Backup e recupero.</p>');
  content.about=card('Quadra '+escape(release.version),'<p class="subheading">Versione in uso · pubblicata il '+release.date.split('-').reverse().join('/')+'</p><p class="explain">Ultima versione rilevata: <strong data-settings-latest>'+escape(result?.version||'Da verificare')+'</strong><br>Ultimo controllo riuscito: <span data-settings-last>'+stamp(updates?.lastSuccess)+'</span></p><button class="btn primary" type="button" data-settings-check>Verifica aggiornamenti</button><p class="form-hint" data-settings-status role="status">'+escape(result?.message||'')+'</p><aside class="quadra-home-update" data-quadra-update-slot hidden></aside>'+el('.account-settings-legal'))+
   card('Novità delle versioni','<details open><summary>Quadra '+escape(release.version)+'</summary><ul>'+release.changes.map(x=>'<li>'+escape(x)+'</li>').join('')+'</ul></details>'+history.map(([v,n])=>'<details><summary>Quadra '+v+'</summary><p class="explain">'+n+'</p></details>').join(''));
  content.security=(cloud?'':article('#restore-file'))+(reset?card('Riconfigura il dispositivo','<p class="explain">Solo il proprietario può ripetere l’accesso e la scelta dell’archivio. I dati, gli inviti e i backup non vengono cancellati.</p>'+buttons(reset.replace('Riparti da zero','Ripeti configurazione'))):'');
  const visible=sections.filter(([k])=>content[k]);
  if(selected&&!content[selected]||!selected&&!small())selected='account';
  return el('.page-head')+'<div data-settings-layout>'+visible.map(([k,label],i)=>{
    const on=k===selected;
    return '<button type="button" data-settings-open="'+k+'" style="--settings-row:'+(i+1)+'" id="settings-btn-'+k+'" aria-expanded="'+on+'" aria-controls="settings-panel-'+k+'">'+label+'</button><section class="settings-pane" id="settings-panel-'+k+'" aria-labelledby="settings-btn-'+k+'" '+(on?'':'hidden')+'>'+content[k]+'</section>';
  }).join('')+'</div>';
 };
}
