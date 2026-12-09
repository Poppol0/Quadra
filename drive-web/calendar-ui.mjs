import {CALENDAR_SCOPE,calendarName,dateRome,defaults,projectEvents,calendarApi,reconcileCalendar} from './calendar-sync.mjs';
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function installCalendar({namespace,clientId,guard,snapshot,prepare,model}){
  const key='quadra-calendar-v1:'+namespace;
  let saved;try{saved=JSON.parse(localStorage.getItem(key)||'null');}catch{}
  let prefs={...defaults(),...saved},token='',expires=0,busy=false,last='',status=prefs.enabled?'Ricollega Google per riprendere la sincronizzazione.':'Non collegato.',owners=[],help=false;
  const valid=()=>guard()&&!!token&&Date.now()<expires;
  const save=()=>localStorage.setItem(key,JSON.stringify(prefs));
  const reload=()=>{try{const p=JSON.parse(localStorage.getItem(key)||'null');if(p){prefs={...prefs,...p};if(!prefs.enabled){token='';expires=0;}}}catch{}};
  const lock=fn=>navigator.locks?navigator.locks.request(key,fn):fn();
  const select=(name,values)=>'<select '+(busy?'disabled ':'')+'data-qcal-setting="'+name+'">'+values.map(([v,label])=>'<option value="'+escape(v)+'" '+(String(prefs[name])===String(v)?'selected':'')+'>'+escape(label)+'</option>').join('')+'</select>';
  const checkbox=(name,label,desc)=>'<label class="qcal-toggle"><input type="checkbox" '+(busy?'disabled ':'')+'data-qcal-setting="'+name+'" '+(prefs[name]?'checked':'')+'><span><strong>'+label+'</strong><small>'+desc+'</small></span></label>';
  const panelHtml=()=>'<div data-qcal-panel class="qcal-panel"><div class="qcal-intro"><div><strong>Quadra → Google Calendar</strong><p class="explain">Un calendario privato dedicato alle scadenze non ancora confermate. Gli eventi personali e passati non vengono modificati.</p></div><span class="qcal-pill '+(valid()?'is-connected':'')+'">'+(valid()?'Collegato':prefs.calendarId?'Da ricollegare':'Non collegato')+'</span></div><div class="qcal-fields"><label><span>Intestatario</span>'+select('owner',[['*','Tutta la famiglia'],...owners.map(x=>[x,x]),...(prefs.owner!=='*'&&!owners.includes(prefs.owner)?[[prefs.owner,prefs.owner]]:[])])+'</label><label><span>Prossimi mesi</span>'+select('months',[[3,'3 mesi'],[6,'6 mesi'],[12,'12 mesi'],[24,'24 mesi']])+'</label><label><span>Promemoria</span>'+select('reminder',[[0,'Nessuno'],[1,'1 giorno prima'],[3,'3 giorni prima'],[7,'7 giorni prima']])+'</label></div><div class="qcal-toggles">'+checkbox('amounts','Includi importi','Mostra le cifre nel calendario Google.')+checkbox('auto','Sincronizzazione automatica','Aggiorna mentre Quadra è aperta e autorizzata.')+'</div><div class="qcal-status" role="status">'+escape(status)+(help?'<a href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=quadra-516113" target="_blank" rel="noopener noreferrer">Apri configurazione API Google Calendar</a>':'')+'</div><div class="qcal-actions"><div><button type="button" class="btn primary" data-qcal-action="connect" '+(busy||valid()?'disabled':'')+'>'+ (prefs.calendarId?'Ricollega Google Calendar':'Collega Google Calendar')+'</button> <button type="button" class="btn ghost" data-qcal-action="sync" '+(busy||!valid()?'disabled':'')+'>Sincronizza ora</button> <button type="button" class="btn ghost" data-qcal-action="disconnect" '+(busy||!prefs.enabled?'disabled':'')+'>Scollega</button></div><button type="button" class="btn ghost" data-action="export-calendar">Esporta file .ics</button></div><p class="form-hint">I filtri modificano solo gli eventi futuri creati da Quadra. È possibile che Google richieda nuovamente il consenso.</p></div>';
  function render(){const el=document.querySelector('[data-qcal-panel]');if(el)el.outerHTML=panelHtml();}
  const api=()=>calendarApi(token,valid);
  async function run(force=false){
    if(busy||!prefs.enabled||!valid()||!navigator.onLine)return;
    busy=true;help=false;render();
    try{
      const data=await snapshot(),today=dateRome(),desired=projectEvents(data,prefs,today,model);
      owners=[...new Set([...data.recurring,...(data.payment_plans||[])].map(r=>r.owner).filter(Boolean))].sort();
      const fingerprint=JSON.stringify([today,prefs,desired]);
      if(!force&&fingerprint===last)return;
      status='Sincronizzazione in corso…';render();
      const sync=async()=>{if(!valid())throw Error('Sessione terminata.');await api()('calendars/'+encodeURIComponent(prefs.calendarId));return reconcileCalendar(api(),prefs,desired,today);};
      const result=await lock(async()=>{const before=JSON.stringify(prefs);reload();if(JSON.stringify(prefs)!==before)throw Error('Impostazioni cambiate su un’altra scheda. Riprova.');return sync();});
      last=fingerprint;status='Sincronizzato: '+result.created+' aggiunti, '+result.updated+' aggiornati, '+result.removed+' rimossi · '+new Date().toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'});
    }catch(e){if(e.status===401){token='';expires=0;}help=e.reason==='api_disabled';status=e.message||'Sincronizzazione non riuscita.';}finally{busy=false;render();}
  }
  async function connect(){
    if(busy||!guard())return;
    if(!navigator.onLine){status='Sei offline.';render();return;}
    if(!window.google?.accounts?.oauth2){try{await prepare();status='Servizi Google pronti. Premi nuovamente Collega.';}catch{status='Servizi Google non disponibili.';}render();return;}
    busy=true;help=false;render();
    try{
      const result=await new Promise((resolve,reject)=>{
        const client=google.accounts.oauth2.initTokenClient({client_id:clientId,scope:CALENDAR_SCOPE,include_granted_scopes:false,callback:r=>r.error||!r.access_token?reject(Error('Autorizzazione Google non concessa.')):resolve(r),error_callback:()=>reject(Error('Finestra Google chiusa o bloccata.'))});
        client.requestAccessToken({prompt:'consent select_account'});
      });
      if(!guard()||!google.accounts.oauth2.hasGrantedAllScopes(result,CALENDAR_SCOPE))throw Error('Autorizzazione Calendar non concessa.');
      token=result.access_token;expires=Date.now()+Number(result.expires_in||0)*1000-60000;
      await lock(async()=>{const previous=JSON.parse(localStorage.getItem(key)||'null');if(previous?.calendarId){prefs.calendarId=previous.calendarId;prefs.binding=previous.binding;}
      if(prefs.calendarId)await api()('calendars/'+encodeURIComponent(prefs.calendarId));
      else {const calendar=await api()('calendars','POST',{summary:calendarName,timeZone:'Europe/Rome'});if(!calendar?.id)throw Error('Calendario non creato.');prefs.calendarId=calendar.id;}
      prefs.enabled=true;save();});status='Calendario collegato.';last='';
    }catch(e){token='';expires=0;help=e.reason==='api_disabled';status=e.message||'Collegamento non riuscito.';}finally{busy=false;render();}
    if(valid())await run(true);
  }
  document.addEventListener('click',e=>{
    const action=e.target.closest('[data-qcal-action]')?.dataset.qcalAction;
    if(!action||!guard()||busy)return;
    if(action==='connect')void connect();
    if(action==='sync')void run(true);
    if(action==='disconnect'){token='';expires=0;prefs.enabled=false;save();last='';status='Scollegato. Gli eventi su Google restano nel calendario.';render();}
  });
  document.addEventListener('change',e=>{
    const k=e.target.dataset.qcalSetting;if(!k||busy||!guard())return;
    if(['amounts','auto'].includes(k))prefs[k]=e.target.checked;
    else if(k==='owner')prefs[k]=e.target.value;
    else if(k==='months'&&[3,6,12,24].includes(Number(e.target.value)))prefs[k]=Number(e.target.value);
    else if(k==='reminder'&&[0,1,3,7].includes(Number(e.target.value)))prefs[k]=Number(e.target.value);
    save();last='';if(prefs.auto&&valid())void run(true);else render();
  });
  const tick=()=>{if(!busy)reload();if(!guard()){token='';clearInterval(timer);return;}if(token&&!valid()){token='';status='Accesso Google scaduto. Ricollega Calendar.';render();}if(prefs.auto&&valid()&&document.visibilityState==='visible')void run();};
  const timer=setInterval(tick,60000);
  window.addEventListener('online',tick);
  window.addEventListener('storage',e=>{if(e.key===key&&!busy){reload();render();}});
  void snapshot().then(data=>{owners=[...new Set([...data.recurring,...(data.payment_plans||[])].map(r=>r.owner).filter(Boolean))].sort();render();}).catch(()=>{});
  if(navigator.onLine)void prepare().catch(()=>{});
  return {panelHtml,toolbarHtml:()=>'<a class="btn ghost" href="#settings">Google Calendar: '+(valid()?'collegato':'configura sincronizzazione')+'</a>',get busy(){return busy;}};
}
