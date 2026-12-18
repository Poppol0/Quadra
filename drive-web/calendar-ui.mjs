import {emptyQueue,readQueue,quotaRetry} from './calendar-queue.mjs';
import {googleCode} from './google-code.mjs';
import {listQuadraCalendars,recoverCalendar,CALENDAR_SCOPE,calendarName,dateRome,defaults,projectEvents,calendarApi,reconcileCalendar} from './calendar-sync.mjs';
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function installCalendar({namespace,clientId,guard,snapshot,prepare,model,longDrive,user,remember,callbackResult}){
  const key='quadra-calendar-v1:'+namespace,queueKey=key+':queue';
  let queue=readQueue(localStorage,queueKey),diagnostics=null,lastScan=0;
  const saveQueue=()=>localStorage.setItem(queueKey,JSON.stringify(queue));
  const loadQueue=()=>{queue=readQueue(localStorage,queueKey);};
  const countText=()=>queue.total?'Scadenze verificate: '+queue.confirmed+' / '+queue.total+'. ':'';
  const waitText=()=>countText()+(queue.failures?'In attesa del limite Google. ':'In attesa del prossimo blocco. ')+'Ripresa automatica tra circa '+Math.max(1,Math.ceil((queue.retryAt-Date.now())/60000))+' min, senza duplicati.';
  let saved;try{saved=JSON.parse(localStorage.getItem(key)||'null');}catch{}
  let prefs={...defaults(),...saved},token='',expires=0,busy=false,last='',status=prefs.enabled?'Ricollega Google per riprendere la sincronizzazione.':'Non collegato.',owners=[],help=false,renewAfter=0,cancelled=false,redirectOnly=false,renewing=null,runDeadline=0;
  const valid=()=>guard()&&!!token&&Date.now()<expires;
  const save=()=>localStorage.setItem(key,JSON.stringify(prefs));
  const reload=()=>{try{const p=JSON.parse(localStorage.getItem(key)||'null');if(p){prefs={...prefs,...p};if(!prefs.enabled){token='';expires=0;}}}catch{}};
  const lock=fn=>navigator.locks?navigator.locks.request(key,{ifAvailable:true},l=>{if(!l)throw Object.assign(Error('Un’altra finestra sta sincronizzando Calendar. Riprova tra poco.'),{code:'lock_busy'});return fn();}):fn();
  const select=(name,values)=>'<select '+(busy?'disabled ':'')+'data-qcal-setting="'+name+'">'+values.map(([v,label])=>'<option value="'+escape(v)+'" '+(String(prefs[name])===String(v)?'selected':'')+'>'+escape(label)+'</option>').join('')+'</select>';
  const checkbox=(name,label,desc)=>'<label class="qcal-toggle"><input type="checkbox" '+(busy?'disabled ':'')+'data-qcal-setting="'+name+'" '+(prefs[name]?'checked':'')+'><span><strong>'+label+'</strong><small>'+desc+'</small></span></label>';
  const panelHtml=()=>'<div data-qcal-panel class="qcal-panel"><div class="qcal-intro"><div><strong>Quadra → Google Calendar</strong><p class="explain">Un calendario privato dedicato alle scadenze non ancora confermate. Gli eventi personali e passati non vengono modificati.</p></div><span class="qcal-pill '+(valid()?'is-connected':'')+'">'+(valid()?'Collegato':prefs.calendarId?'Da ricollegare':'Non collegato')+'</span></div><div class="qcal-fields"><label><span>Intestatario</span>'+select('owner',[['*','Tutta la famiglia'],...owners.map(x=>[x,x]),...(prefs.owner!=='*'&&!owners.includes(prefs.owner)?[[prefs.owner,prefs.owner]]:[])])+'</label><label><span>Prossimi mesi</span>'+select('months',[[3,'3 mesi'],[6,'6 mesi'],[12,'12 mesi'],[24,'24 mesi']])+'</label><label><span>Promemoria</span>'+select('reminder',[[0,'Nessuno'],[1,'1 giorno prima'],[3,'3 giorni prima'],[7,'7 giorni prima']])+'</label></div><div class="qcal-toggles">'+checkbox('amounts','Includi importi','Mostra le cifre nel calendario Google.')+checkbox('auto','Sincronizzazione automatica','Aggiorna mentre Quadra è aperta e autorizzata.')+'</div><div class="qcal-status" role="status">'+escape(status)+(diagnostics?'<p class="form-hint">Escluse: '+diagnostics.alreadyPaid+' scadenze già pagate; '+diagnostics.paused+' impegni sospesi; '+diagnostics.excludedOwner+' fuori filtro; '+diagnostics.noDatesInPeriod+' senza date nel periodo o da confermare.</p>':'')+(help?'<a href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=quadra-516113" target="_blank" rel="noopener noreferrer">Apri configurazione API Google Calendar</a>':'')+'</div>'+picker()+'<div class="qcal-actions"><div><button type="button" class="btn primary" data-qcal-action="connect" '+(busy||valid()?'disabled':'')+'>'+ (prefs.calendarId?'Ricollega Google Calendar':'Collega Google Calendar')+'</button> <button type="button" class="btn ghost" data-qcal-action="sync" '+(busy||!prefs.enabled?'disabled':'')+'>Sincronizza ora</button> <button type="button" class="btn ghost" data-qcal-action="disconnect" '+(busy||!prefs.enabled?'disabled':'')+'>Scollega</button> '+(busy||queue.pending&&!queue.paused?'<button type="button" class="btn ghost" data-qcal-action="cancel">Sospendi</button>':'')+'</div><button type="button" class="btn ghost" data-action="export-calendar">Esporta file .ics</button></div><p class="form-hint">I filtri modificano solo gli eventi futuri creati da Quadra. L’accesso si rinnova automaticamente sul dispositivo ricordato, salvo revoca o scadenza imposta da Google.</p></div>';
  function render(){const el=document.querySelector('[data-qcal-panel]');if(el)el.outerHTML=panelHtml();for(const n of document.querySelectorAll('[data-control-calendar]'))if(n.textContent!==status)n.textContent=status;}
  const api=()=>calendarApi(token,()=>valid()&&!cancelled&&(!runDeadline||Date.now()<runDeadline));
  async function renew(){
    if(valid())return true;
    if(!guard()||!navigator.onLine||!longDrive||Date.now()<renewAfter)return false;
    if(renewing)return renewing;
    renewing=(async()=>{try{const record=await longDrive.renewCalendar(user);if(!record||!guard()){status='Autorizzazione Google da rinnovare. Collega una volta Calendar.';renewAfter=Date.now()+300000;return false;}token=record.token;expires=record.expires;status='Calendar collegato. Accesso rinnovato.';return valid();}catch(e){status=e.message;renewAfter=Date.now()+60000;return false;}finally{renewing=null;render();}})();
    return renewing;
  }
  let choosing=false,choices=[];
  function picker(){
    if(!valid())return '';
    if(!choosing)return (prefs.calendarId?'<p class="form-hint">ID calendario: …'+escape(prefs.calendarId.split('@')[0].slice(-10))+'</p>':'')+'<button type="button" class="btn ghost" data-qcal-action="choose">Scegli calendario</button>';
    return '<div class="qcal-status"><p>Seleziona il calendario di questo archivio. I duplicati non saranno cancellati.</p><button type="button" class="btn ghost" data-qcal-action="find">Cerca su Google</button> '+choices.map((x,i)=>'<button class="btn ghost" type="button" data-qcal-action="pick" data-choice="'+i+'">'+escape(x.summaryOverride||x.summary)+' · …'+escape(x.id.split('@')[0].slice(-10))+(x.id===prefs.calendarId?' (attuale)':'')+'</button>').join(' ')+'<p class="form-hint">Oppure copia l’ID da Google Calendar → Impostazioni del calendario → Integra calendario.</p><input aria-label="ID calendario" data-qcal-id placeholder="ID calendario"><button class="btn ghost" type="button" data-qcal-action="reuse">Usa ID</button> <button type="button" class="btn ghost" data-qcal-action="create">Crea nuovo calendario</button> <button type="button" class="btn ghost" data-qcal-action="back">Annulla</button></div>';
  }
  function choose(){choosing=true;choices=[];status='Seleziona il calendario da sincronizzare.';render();}
  async function pick(action,id){
    if(!choosing||!valid()||busy)return;
    if(action==='back'){choosing=false;status=prefs.enabled?'Collegamento invariato.':'Non collegato.';render();return;}
    busy=true;cancelled=false;runDeadline=0;
    try{
      if(action==='find'){
        const access=await new Promise((resolve,reject)=>{
          const fail=()=>reject(Error('Ricerca non autorizzata. Puoi usare l’ID calendario.'));
          window.google.accounts.oauth2.initTokenClient({client_id:clientId,scope:'https://www.googleapis.com/auth/calendar.calendarlist.readonly',include_granted_scopes:false,login_hint:user.email,callback:r=>r.access_token?resolve(r.access_token):fail(),error_callback:fail}).requestAccessToken();
        });
        choices=await listQuadraCalendars(calendarApi(access,valid));
        status=choices.length?'Calendari trovati: '+choices.length+'. Verifica le ultime cifre dell’ID.':'Nessun calendario Quadra trovato. Verifica l’account o usa l’ID.';
        return;
      }
      await lock(async()=>{
        const prev=JSON.parse(localStorage.getItem(key)||'null');
        if((prev?.calendarId||'')!==prefs.calendarId)throw Error('Collegamento cambiato in un’altra scheda. Riapri Quadra.');
        let link;
        if(action==='create'){
          if(!confirm('Creare un NUOVO calendario? Se esiste già, annulla e scegli Cerca su Google.'))return;
          const binding=crypto.randomUUID();
          const c=await api()('calendars','POST',{summary:calendarName,timeZone:'Europe/Rome',description:'Quadra binding: '+binding});
          if(!c?.id)throw Error('Calendario non creato.');
          link={calendarId:c.id,binding};
        }else{
          const r=await recoverCalendar(api(),id);
          if(!valid()||!confirm('Collegare '+id+'? Eventi Quadra trovati: '+r.count+'. La sincronizzazione aggiornerà le scadenze future di questo calendario secondo l’archivio e i filtri attuali.'))return;
          link={calendarId:id,binding:r.binding};
        }
        if(!valid())return;
        Object.assign(prefs,link,{enabled:true});save();queue=emptyQueue();saveQueue();last='';choosing=false;status='Calendario collegato. Premi Sincronizza ora.';
      });
    }catch(e){status=e.message;}finally{busy=false;render();}
  }
  async function bindCalendar(){
    await lock(async()=>{
      const stored=JSON.parse(localStorage.getItem(key)||'null');if(stored?.calendarId){prefs.calendarId=stored.calendarId;prefs.binding=stored.binding;}
      if(!prefs.calendarId||!prefs.binding){choose();return;}
      try{await api()('calendars/'+encodeURIComponent(prefs.calendarId));}
      catch(e){if(e.status!==404&&e.status!==403)throw e;choose();return;}
      prefs.enabled=true;save();status='Calendario collegato.';last='';
    });
  }
  async function run(force=false){
    if(choosing||busy||!prefs.enabled||!prefs.calendarId||!navigator.onLine)return;
    loadQueue();if(queue.paused&&!force)return;
    if(force&&queue.paused){queue.paused=false;saveQueue();}
    if(Date.now()<queue.retryAt){status=waitText();render();return;}
    busy=true;lastScan=Date.now();cancelled=false;runDeadline=0;help=false;render();
    try{
      if(!await renew()){queue.pending=true;queue.retryAt=Math.max(renewAfter,Date.now()+60000);saveQueue();return;}
      runDeadline=Date.now()+90000;
      const data=await snapshot(),today=dateRome(),desired=projectEvents(data,prefs,today,{...model,report:d=>{diagnostics=d;}});
      owners=[...new Set([...data.recurring,...(data.payment_plans||[])].map(r=>r.owner).filter(Boolean))].sort();
      const fingerprint=JSON.stringify([today,prefs,desired]);
      if(!force&&!queue.pending&&fingerprint===last)return;
      status='Sincronizzazione in corso…';render();
      const sync=async()=>{if(!valid())throw Error('Sessione terminata.');await api()('calendars/'+encodeURIComponent(prefs.calendarId));let lastPaint=0;return reconcileCalendar(api(),prefs,desired,today,{concurrency:1,maxWrites:20,writeDelay:1500,guard:()=>valid()&&!cancelled&&Date.now()<runDeadline,progress:p=>{if(p.phase==='updating'){queue.confirmed=p.done;queue.total=p.total;}status=p.phase==='reading'?'Lettura eventi Google…':(p.phase==='removing'?'Pulizia scadenze obsolete: ':'Scadenze verificate: ')+p.done+' / '+p.total;if(Date.now()-lastPaint>400||p.done===p.total){lastPaint=Date.now();render();}}});};
      const result=await lock(async()=>{const before=JSON.stringify(prefs);reload();if(JSON.stringify(prefs)!==before)throw Object.assign(Error('Impostazioni cambiate su un’altra scheda. Riprova.'),{code:'lock_busy'});
        loadQueue();if(Date.now()<queue.retryAt||queue.paused)throw Object.assign(Error(waitText()),{code:'lock_busy'});
        queue.pending=true;saveQueue();return sync();});
      queue={...emptyQueue(),confirmed:result.confirmed,total:result.total,cleanup:result.cleanupRemaining};
      if(cancelled){queue.pending=true;queue.paused=true;status=countText()+'Sincronizzazione sospesa.';}
      else if(result.partial){queue.pending=true;queue.retryAt=Date.now()+20000;status=countText()+'Prossimo blocco tra 20 secondi.';}
      else {last=fingerprint;status=countText()+'Sincronizzazione completa · '+new Date().toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'});}
      saveQueue();
    }catch(e){
      if(e.code==='lock_busy'){loadQueue();status=e.message;return;}
      if(e.status===404){queue.paused=true;queue.pending=false;saveQueue();choose();status='Calendario non trovato. Verifica l’account e scegli il calendario esistente.';return;}
      if(e.status===401){token='';expires=0;renewAfter=0;}
      help=e.reason==='api_disabled';
      if(Number.isFinite(e.confirmed)){queue.confirmed=e.confirmed;queue.total=e.total;}
      if(cancelled){queue.pending=true;queue.paused=true;status=countText()+'Sincronizzazione sospesa. Premi Sincronizza ora per riprendere.';}
      else if(e.reason==='quota'||e.status===429){queue=quotaRetry(queue,e);status=waitText();}
      else if(runDeadline&&Date.now()>=runDeadline){queue.pending=true;queue.retryAt=Date.now()+20000;status=countText()+'Ripresa automatica del prossimo blocco.';}
      else {queue.pending=true;queue.retryAt=Date.now()+(e.status===403?300000:60000);status=countText()+(e.message||'Sincronizzazione non riuscita.')+' Riproverà automaticamente.';}
      saveQueue();
    }finally{runDeadline=0;busy=false;render();}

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
    if(action==='cancel'){cancelled=true;queue.paused=true;queue.pending=true;saveQueue();status=busy?'Sospensione in corso…':countText()+'Sincronizzazione sospesa.';render();return;}
    if(busy)return;
    if(action==='choose'){choose();return;}
    if(['find','pick','reuse','create','back'].includes(action)){void pick(action,action==='pick'?choices[Number(e.target.closest('[data-choice]').dataset.choice)]?.id:document.querySelector('[data-qcal-id]')?.value.trim());return;}
    if(action==='connect')void connect();
    if(action==='sync')void run(true);
    if(action==='disconnect'){choosing=false;choices=[];void longDrive?.forgetCalendar();token='';expires=0;prefs.enabled=false;save();queue=emptyQueue();saveQueue();last='';status='Scollegato. Gli eventi su Google restano nel calendario.';render();}
  });
  document.addEventListener('change',e=>{
    const k=e.target.dataset.qcalSetting;if(!k||busy||!guard())return;
    if(['amounts','auto'].includes(k))prefs[k]=e.target.checked;
    else if(k==='owner')prefs[k]=e.target.value;
    else if(k==='months'&&[3,6,12,24].includes(Number(e.target.value)))prefs[k]=Number(e.target.value);
    else if(k==='reminder'&&[0,1,3,7].includes(Number(e.target.value)))prefs[k]=Number(e.target.value);
    save();last='';if(prefs.auto&&valid())void run(true);else render();
  });
  const tick=()=>{if(!busy){reload();loadQueue();}if(!guard()){token='';clearInterval(timer);return;}if(busy||!prefs.enabled||queue.paused||document.visibilityState!=='visible')return;if(Date.now()<queue.retryAt){if(queue.pending&&queue.failures){const next=waitText();if(status!==next){status=next;render();}}return;}if(queue.pending||(prefs.auto&&Date.now()-lastScan>=60000))void run();};
  const timer=setInterval(tick,10000);
  window.addEventListener('online',tick);window.addEventListener('focus',tick);document.addEventListener('visibilitychange',tick);
  window.addEventListener('storage',e=>{if((e.key===key||e.key===queueKey)&&!busy){reload();loadQueue();render();}});
  void snapshot().then(data=>{owners=[...new Set([...data.recurring,...(data.payment_plans||[])].map(r=>r.owner).filter(Boolean))].sort();render();}).catch(()=>{});
  if(navigator.onLine)void prepare().catch(()=>{});
  async function start(){
    if(!guard())return;
    if(callbackResult==='calendar-linked'&&localStorage.getItem(key+':pending')==='1'){
      localStorage.removeItem(key+':pending');busy=true;render();
      try{if(await renew())await bindCalendar();}catch(e){status=e.message;}finally{busy=false;render();}
    }else if(prefs.enabled){await renew();}
    if((prefs.auto||queue.pending)&&prefs.enabled&&!queue.paused)void run();
  }
  return {start,panelHtml,get status(){return status;},toolbarHtml:()=>'<a class="btn ghost" href="#settings" data-settings-calendar>Google Calendar: '+(valid()?'collegato':'configura sincronizzazione')+'</a>',get busy(){return busy;}};
}
