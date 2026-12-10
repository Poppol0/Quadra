import {googleCode} from './google-code.mjs';
import {CALENDAR_SCOPE,calendarName,dateRome,defaults,projectEvents,calendarApi,reconcileCalendar} from './calendar-sync.mjs';
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function installCalendar({namespace,clientId,guard,snapshot,prepare,model,longDrive,user,remember,callbackResult}){
  const key='quadra-calendar-v1:'+namespace;
  let saved;try{saved=JSON.parse(localStorage.getItem(key)||'null');}catch{}
  let prefs={...defaults(),...saved},token='',expires=0,busy=false,last='',status=prefs.enabled?'Ricollega Google per riprendere la sincronizzazione.':'Non collegato.',owners=[],help=false,renewAfter=0,cancelled=false,redirectOnly=false,renewing=null,runDeadline=0,syncRetryAfter=0;
  const valid=()=>guard()&&!!token&&Date.now()<expires;
  const save=()=>localStorage.setItem(key,JSON.stringify(prefs));
  const reload=()=>{try{const p=JSON.parse(localStorage.getItem(key)||'null');if(p){prefs={...prefs,...p};if(!prefs.enabled){token='';expires=0;}}}catch{}};
  const lock=fn=>navigator.locks?navigator.locks.request(key,{ifAvailable:true},l=>{if(!l)throw Error('Un’altra finestra sta sincronizzando Calendar. Riprova tra poco.');return fn();}):fn();
  const select=(name,values)=>'<select '+(busy?'disabled ':'')+'data-qcal-setting="'+name+'">'+values.map(([v,label])=>'<option value="'+escape(v)+'" '+(String(prefs[name])===String(v)?'selected':'')+'>'+escape(label)+'</option>').join('')+'</select>';
  const checkbox=(name,label,desc)=>'<label class="qcal-toggle"><input type="checkbox" '+(busy?'disabled ':'')+'data-qcal-setting="'+name+'" '+(prefs[name]?'checked':'')+'><span><strong>'+label+'</strong><small>'+desc+'</small></span></label>';
  const panelHtml=()=>'<div data-qcal-panel class="qcal-panel"><div class="qcal-intro"><div><strong>Quadra → Google Calendar</strong><p class="explain">Un calendario privato dedicato alle scadenze non ancora confermate. Gli eventi personali e passati non vengono modificati.</p></div><span class="qcal-pill '+(valid()?'is-connected':'')+'">'+(valid()?'Collegato':prefs.calendarId?'Da ricollegare':'Non collegato')+'</span></div><div class="qcal-fields"><label><span>Intestatario</span>'+select('owner',[['*','Tutta la famiglia'],...owners.map(x=>[x,x]),...(prefs.owner!=='*'&&!owners.includes(prefs.owner)?[[prefs.owner,prefs.owner]]:[])])+'</label><label><span>Prossimi mesi</span>'+select('months',[[3,'3 mesi'],[6,'6 mesi'],[12,'12 mesi'],[24,'24 mesi']])+'</label><label><span>Promemoria</span>'+select('reminder',[[0,'Nessuno'],[1,'1 giorno prima'],[3,'3 giorni prima'],[7,'7 giorni prima']])+'</label></div><div class="qcal-toggles">'+checkbox('amounts','Includi importi','Mostra le cifre nel calendario Google.')+checkbox('auto','Sincronizzazione automatica','Aggiorna mentre Quadra è aperta e autorizzata.')+'</div><div class="qcal-status" role="status">'+escape(status)+(help?'<a href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=quadra-516113" target="_blank" rel="noopener noreferrer">Apri configurazione API Google Calendar</a>':'')+'</div><div class="qcal-actions"><div><button type="button" class="btn primary" data-qcal-action="connect" '+(busy||valid()?'disabled':'')+'>'+ (prefs.calendarId?'Ricollega Google Calendar':'Collega Google Calendar')+'</button> <button type="button" class="btn ghost" data-qcal-action="sync" '+(busy||!prefs.enabled?'disabled':'')+'>Sincronizza ora</button> <button type="button" class="btn ghost" data-qcal-action="disconnect" '+(busy||!prefs.enabled?'disabled':'')+'>Scollega</button> '+(busy?'<button type="button" class="btn ghost" data-qcal-action="cancel">Sospendi</button>':'')+'</div><button type="button" class="btn ghost" data-action="export-calendar">Esporta file .ics</button></div><p class="form-hint">I filtri modificano solo gli eventi futuri creati da Quadra. L’accesso si rinnova automaticamente sul dispositivo ricordato, salvo revoca o scadenza imposta da Google.</p></div>';
  function render(){const el=document.querySelector('[data-qcal-panel]');if(el)el.outerHTML=panelHtml();}
  const api=()=>calendarApi(token,()=>valid()&&!cancelled&&(!runDeadline||Date.now()<runDeadline));
  async function renew(){
    if(valid())return true;
    if(!guard()||!navigator.onLine||!longDrive||Date.now()<renewAfter)return false;
    if(renewing)return renewing;
    renewing=(async()=>{try{const record=await longDrive.renewCalendar(user);if(!record||!guard()){status='Autorizzazione Google da rinnovare. Collega una volta Calendar.';renewAfter=Date.now()+300000;return false;}token=record.token;expires=record.expires;status='Calendar collegato. Accesso rinnovato.';return valid();}catch(e){status=e.message;renewAfter=Date.now()+60000;return false;}finally{renewing=null;render();}})();
    return renewing;
  }
  async function bindCalendar(){
    await lock(async()=>{const previous=JSON.parse(localStorage.getItem(key)||'null');if(previous?.calendarId){prefs.calendarId=previous.calendarId;prefs.binding=previous.binding;}
      if(prefs.calendarId)await api()('calendars/'+encodeURIComponent(prefs.calendarId));
      else {const calendar=await api()('calendars','POST',{summary:calendarName,timeZone:'Europe/Rome'});if(!calendar?.id)throw Error('Calendario non creato.');prefs.calendarId=calendar.id;}
      prefs.enabled=true;save();});status='Calendario collegato.';last='';
  }
  async function run(force=false){
    if(busy||!prefs.enabled||!navigator.onLine||(!force&&Date.now()<syncRetryAfter))return;
    busy=true;cancelled=false;runDeadline=0;help=false;render();
    try{
      if(!await renew())return;
      runDeadline=Date.now()+90000;
      const data=await snapshot(),today=dateRome(),desired=projectEvents(data,prefs,today,model);
      owners=[...new Set([...data.recurring,...(data.payment_plans||[])].map(r=>r.owner).filter(Boolean))].sort();
      const fingerprint=JSON.stringify([today,prefs,desired]);
      if(!force&&fingerprint===last)return;
      status='Sincronizzazione in corso…';render();
      const sync=async()=>{if(!valid())throw Error('Sessione terminata.');await api()('calendars/'+encodeURIComponent(prefs.calendarId));let lastPaint=0;return reconcileCalendar(api(),prefs,desired,today,{guard:()=>valid()&&!cancelled&&Date.now()<runDeadline,progress:p=>{status=p.phase==='reading'?'Lettura eventi Google…':(p.phase==='removing'?'Pulizia scadenze obsolete: ':'Scadenze elaborate: ')+p.done+' / '+p.total;if(Date.now()-lastPaint>400||p.done===p.total){lastPaint=Date.now();render();}}});};
      const result=await lock(async()=>{const before=JSON.stringify(prefs);reload();if(JSON.stringify(prefs)!==before)throw Error('Impostazioni cambiate su un’altra scheda. Riprova.');return sync();});
      last=fingerprint;status='Sincronizzato: '+result.created+' aggiunti, '+result.updated+' aggiornati, '+result.removed+' rimossi · '+new Date().toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'});
    }catch(e){if(e.status===401){token='';expires=0;renewAfter=0;}help=e.reason==='api_disabled';if(e.status===403||e.status===429)syncRetryAfter=Date.now()+300000;status=cancelled?'Sincronizzazione sospesa. Puoi riprendere senza duplicati.':Date.now()>=runDeadline&&runDeadline?'Sincronizzazione parziale: riprende al prossimo tentativo, senza duplicati.':e.message||'Sincronizzazione non riuscita.';}finally{runDeadline=0;busy=false;render();}
  }
  async function connect(){
    if(busy||!guard())return;
    if(!navigator.onLine){status='Sei offline.';render();return;}
    if(!window.google?.accounts?.oauth2){try{await prepare();status='Servizi Google pronti. Premi nuovamente Collega.';}catch{status='Servizi Google non disponibili.';}render();return;}
    busy=true;help=false;render();
    try{
      if(!longDrive||!await longDrive.enabled())throw Error('Servizio di autorizzazione duratura non disponibile.');
      renewAfter=0;cancelled=false;
      if(await renew()){if(!cancelled)await bindCalendar();}
      else{
        // A popup stores the cookie in the very PWA/browser context that requested it.
        // Redirect with PKCE is the explicit fallback if Google does not issue a refresh token.
        if(redirectOnly){const url=await longDrive.beginCalendar(user,remember());localStorage.setItem(key+':pending','1');location.assign(url);return;}
        try{
          const code=await googleCode(clientId,CALENDAR_SCOPE,user.email);
          const record=await longDrive.exchange(user,'calendar',code,null,remember());
          if(!guard()||cancelled)return;token=record.token;expires=record.expires;
        }catch(e){redirectOnly=true;throw Error(e.message+' Premi Collega di nuovo per usare il collegamento alternativo.');}
        if(!cancelled)await bindCalendar();
      }
    }catch(e){token='';expires=0;help=e.reason==='api_disabled';status=e.message||'Collegamento non riuscito.';}finally{busy=false;render();}
    if(valid()&&!cancelled)await run(true);
  }
  document.addEventListener('click',e=>{
    const action=e.target.closest('[data-qcal-action]')?.dataset.qcalAction;
    if(!action||!guard())return;
    if(action==='cancel'){cancelled=true;status='Sospensione in corso…';render();return;}
    if(busy)return;
    if(action==='connect')void connect();
    if(action==='sync')void run(true);
    if(action==='disconnect'){void longDrive?.forgetCalendar();token='';expires=0;prefs.enabled=false;save();last='';status='Scollegato. Gli eventi su Google restano nel calendario.';render();}
  });
  document.addEventListener('change',e=>{
    const k=e.target.dataset.qcalSetting;if(!k||busy||!guard())return;
    if(['amounts','auto'].includes(k))prefs[k]=e.target.checked;
    else if(k==='owner')prefs[k]=e.target.value;
    else if(k==='months'&&[3,6,12,24].includes(Number(e.target.value)))prefs[k]=Number(e.target.value);
    else if(k==='reminder'&&[0,1,3,7].includes(Number(e.target.value)))prefs[k]=Number(e.target.value);
    save();last='';if(prefs.auto&&valid())void run(true);else render();
  });
  const tick=()=>{if(!busy)reload();if(!guard()){token='';clearInterval(timer);return;}if(!cancelled&&prefs.auto&&prefs.enabled&&document.visibilityState==='visible')void run();};
  const timer=setInterval(tick,60000);
  window.addEventListener('online',tick);window.addEventListener('focus',tick);document.addEventListener('visibilitychange',tick);
  window.addEventListener('storage',e=>{if(e.key===key&&!busy){reload();render();}});
  void snapshot().then(data=>{owners=[...new Set([...data.recurring,...(data.payment_plans||[])].map(r=>r.owner).filter(Boolean))].sort();render();}).catch(()=>{});
  if(navigator.onLine)void prepare().catch(()=>{});
  async function start(){
    if(!guard())return;
    if(callbackResult==='calendar-linked'&&localStorage.getItem(key+':pending')==='1'){
      localStorage.removeItem(key+':pending');busy=true;render();
      try{if(await renew())await bindCalendar();}catch(e){status=e.message;}finally{busy=false;render();}
    }else if(prefs.enabled){await renew();}
    if(prefs.auto&&prefs.enabled)void run();
  }
  return {start,panelHtml,toolbarHtml:()=>'<a class="btn ghost" href="#settings">Google Calendar: '+(valid()?'collegato':'configura sincronizzazione')+'</a>',get busy(){return busy;}};
}
