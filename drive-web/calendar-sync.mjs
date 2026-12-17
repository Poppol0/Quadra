export const CALENDAR_SCOPE='https://www.googleapis.com/auth/calendar.app.created';
export const calendarName='Quadra – Scadenze familiari';
const enc=encodeURIComponent;
export const dateRome=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function addMonths(day,n){
  const [y,m,d]=day.split('-').map(Number),last=new Date(Date.UTC(y,m+n,0)).getUTCDate();
  return new Date(Date.UTC(y,m-1+n,Math.min(d,last))).toISOString().slice(0,10);
}
const nextDay=d=>new Date(Date.parse(d+'T00:00:00Z')+86400000).toISOString().slice(0,10);
export const defaults=()=>({binding:crypto.randomUUID(),calendarId:'',enabled:false,auto:true,amounts:false,owner:'*',months:12,reminder:1});
export function projectEvents(state,settings,today,{occurrences,slot,planDates,report=()=>{}}){
  if(!Array.isArray(state?.recurring)||!Array.isArray(state?.transactions)||!Array.isArray(state?.payment_plans||[]))throw Error('Archivio non disponibile: sincronizzazione sospesa.');
  const diagnostics={excludedOwner:0,paused:0,noDatesInPeriod:0,alreadyPaid:0};
  const end=addMonths(today,settings.months),out=[],linked=new Set(state.transactions.map(t=>JSON.stringify([t.payment_ref_kind,t.payment_ref_id,String(t.payment_slot)])));
  const add=(kind,r,date,index,number)=>{
    if(!r.id||!r.title||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Scadenza non valida.');
    if(date<today||date>end)return;
    if(linked.has(JSON.stringify([kind,r.id,String(index)]))){diagnostics.alreadyPaid++;return;}
    const key=JSON.stringify([kind,r.id,String(index)]);
    const description=settings.amounts&&Number.isFinite(Number(r.amount_cents))&&r.amount_cents!=null?'Importo previsto: '+new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'}).format(Number(r.amount_cents)/100):'';
    const inbound=kind==='recurring'&&r.schedule_type==='income';
    out.push({key,...(inbound?{colorId:'2'}:{}),summary:(inbound?'Entrata · ':'')+String(r.title)+(number?' · Rata '+number+'/'+r.installment_count:'')+(r.owner?' · '+r.owner:''),description,start:{date},end:{date:nextDay(date)},transparency:'transparent',visibility:'private',reminders:{useDefault:false,overrides:settings.reminder>0?[{method:'popup',minutes:settings.reminder*1440}]:[]}});
  };
  const allowed=r=>{if(settings.owner!=='*'&&r.owner!==settings.owner){diagnostics.excludedOwner++;return false;}if(r.active===0||r.active===false){diagnostics.paused++;return false;}return true;};
  for(const r of state.recurring)if(allowed(r)){const dates=occurrences(r,today,end);if(!dates.length)diagnostics.noDatesInPeriod++;for(const d of dates)add('recurring',r,d,slot(r,d));}
  for(const p of state.payment_plans||[])if(allowed(p)){const dates=planDates(p).filter(d=>d.date>=today&&d.date<=end);if(!dates.length)diagnostics.noDatesInPeriod++;for(const d of dates){if(d.number>Number(p.paid_before||0))add('payment_plan',p,d.date,d.number,d.number);else diagnostics.alreadyPaid++;}}
  if(new Set(out.map(e=>e.key)).size!==out.length)throw Error('Identificativi scadenze duplicati: sincronizzazione sospesa.');
  report({...diagnostics,total:out.length});return out.sort((a,b)=>a.start.date.localeCompare(b.start.date)||a.key.localeCompare(b.key));
}
async function hash(value){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');}
export function calendarApi(token,guard,fetcher=fetch){
  return async(path,method='GET',body)=>{
    if(!guard())throw Error('Sessione Calendar terminata.');
    const res=await fetcher('https://www.googleapis.com/calendar/v3/'+path,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),credentials:'omit',signal:AbortSignal.timeout(20000)});
    if(!guard())throw Error('Sessione Calendar terminata.');
    if(!res.ok){
      // Report only a recognized reason, never raw Google payloads or credentials.
      const payload=await res.json().catch(()=>({})),error=payload?.error||{};
      const reasons=[...(Array.isArray(error.errors)?error.errors:[]),...(Array.isArray(error.details)?error.details:[])].map(x=>String(x?.reason||'').toLowerCase());
      let reason='',message='Google Calendar: errore '+res.status;
      if(res.status===401)message='Accesso Google scaduto. Ricollega Calendar.';
      else if(res.status===429){reason='quota';message='Limite richieste Google Calendar raggiunto.';}
      else if(res.status===403){
        if(reasons.some(x=>['accessnotconfigured','service_disabled','api_disabled'].includes(x))){reason='api_disabled';message='Google ha rifiutato la richiesta: l’API Google Calendar non è abilitata nel progetto Quadra. Abilitala in Google Cloud, poi riprova.';}
        else if(reasons.some(x=>['insufficientpermissions','access_token_scope_insufficient','insufficient_scope'].includes(x))){reason='scope';message='Permesso Calendar mancante. Ricollega e autorizza la gestione del calendario dedicato.';}
        else if(reasons.some(x=>['ratelimitexceeded','userratelimitexceeded','quotaexceeded','rate_limit_exceeded','dailylimitexceeded','resource_exhausted'].includes(x))){reason='quota';message='Limite richieste Google Calendar raggiunto. Riprova tra qualche minuto.';}
        else {reason='forbidden';message='Google Calendar ha negato l’accesso (403). Verifica l’account selezionato e l’abilitazione dell’API nel progetto Quadra.';}
      }else if(res.status===404)message='Calendario non trovato nell’account Google selezionato.';
      const rawRetry=res.headers.get('Retry-After'),seconds=rawRetry&&/^\d+$/.test(rawRetry)?Number(rawRetry)*1000:Math.max(0,Date.parse(rawRetry||'')-Date.now())||0;
      const daily=reasons.some(x=>['quotaexceeded','dailylimitexceeded'].includes(x));
      throw Object.assign(Error(message),{status:res.status,reason,retryAfterMs:seconds,daily});
    }
    return res.status===204?null:res.json();
  };
}
const eventShape=e=>JSON.stringify([e.summary||'',e.description||'',e.colorId||'',e.start?.date,e.end?.date,e.transparency,e.visibility,e.reminders?.useDefault, e.reminders?.overrides||[]]);
export async function reconcileCalendar(api,settings,desired,today,{progress=()=>{},guard=()=>true,concurrency=3,maxWrites=Infinity,writeDelay=0,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
  const check=()=>{if(!guard())throw Error('Sincronizzazione sospesa. Gli eventi già aggiornati restano validi.');};
  const pool=async(items,work)=>{let cursor=0,error=null;const workers=Array.from({length:Math.min(concurrency,items.length)},async()=>{while(!error&&cursor<items.length){const item=items[cursor++];try{check();await work(item);}catch(e){error=e;}}});await Promise.all(workers);if(error)throw error;};
  let writeCount=0,nextWrite=0;
  const write=async(path,method,body)=>{
    if(writeCount>=maxWrites)throw Object.assign(Error('Blocco sincronizzazione completato.'),{partial:true});
    const wait=Math.max(0,nextWrite-Date.now());if(wait)await sleep(wait);check();
    writeCount++;nextWrite=Date.now()+writeDelay;return api(path,method,body);
  };
  const base='calendars/'+enc(settings.calendarId)+'/events',binding=settings.binding;
  const remote=[];let page='';
  do{
    check();progress({phase:'reading',done:remote.length,total:0});
    const query=new URLSearchParams({privateExtendedProperty:'quadraBinding='+binding,showDeleted:'false',maxResults:'2500',timeMin:today+'T00:00:00+03:00'});
    if(page)query.set('pageToken',page);
    const data=await api(base+'?'+query);
    if(!Array.isArray(data.items)&&data.items!==undefined)throw Error('Risposta calendario non valida.');
    remote.push(...(data.items||[]));page=data.nextPageToken||'';
  }while(page);
  const future=e=>(e.start?.date||e.start?.dateTime?.slice(0,10)||'')>=today;
  const managed=remote.filter(e=>e.extendedProperties?.private?.quadraBinding===binding&&e.extendedProperties.private.quadraKey&&future(e)&&e.status!=='cancelled');
  const byKey=new Map();for(const e of managed){const k=e.extendedProperties.private.quadraKey;if(!byKey.has(k))byKey.set(k,[]);byKey.get(k).push(e);}
  const prepared=await Promise.all(desired.map(async({key,...fields})=>{
    const k=await hash(key),id=await hash(binding+':'+key);
    const body={...fields,extendedProperties:{private:{quadraBinding:binding,quadraKey:k}}};
    return {k,id,body,existing:byKey.get(k)?.[0]};
  }));
  const keep=new Set(prepared.filter(x=>x.existing).map(x=>x.existing.id));
  const jobs=prepared.filter(x=>!x.existing||eventShape(x.existing)!==eventShape(x.body));
  let created=0,updated=0,removed=0,done=desired.length-jobs.length,cleanupRemaining=0;
  const result=(partial=false)=>({created,updated,removed,...(Number.isFinite(maxWrites)?{partial,confirmed:done,total:desired.length,cleanupRemaining}: {})});
  progress({phase:'updating',done,total:desired.length});
  try{
    await pool(jobs,async({k,id,body,existing})=>{
      if(existing){await write(base+'/'+enc(existing.id),'PATCH',body.colorId?body:{...body,colorId:existing.colorId?null:undefined});updated++;}
      else{
        try{const e=await write(base,'POST',{id,...body});keep.add(e.id||id);created++;}
        catch(err){
          if(err.status!==409)throw err;
          const old=await api(base+'/'+enc(id)).catch(e=>{if(e.status===404)return null;throw e;});
          if(old?.status!=='cancelled'&&old?.extendedProperties?.private?.quadraBinding===binding&&old.extendedProperties.private.quadraKey===k&&future(old)){await write(base+'/'+enc(id),'PATCH',body);keep.add(id);updated++;}
          else if(!old||old.status==='cancelled'||(old.extendedProperties?.private?.quadraBinding===binding&&old.extendedProperties.private.quadraKey===k&&!future(old))){const e=await write(base,'POST',{id:id+crypto.randomUUID().replaceAll('-',''),...body});keep.add(e.id);created++;}
          else throw Error('Conflitto identificativo: nessun evento estraneo modificato.');
        }
      }
      progress({phase:'updating',done:++done,total:desired.length});
    });
    const obsolete=managed.filter(e=>!keep.has(e.id));cleanupRemaining=obsolete.length;
    progress({phase:'removing',done:0,total:obsolete.length});
    await pool(obsolete,async e=>{await write(base+'/'+enc(e.id),'DELETE');removed++;cleanupRemaining--;progress({phase:'removing',done:removed,total:obsolete.length});});
  }catch(e){if(e.partial)return result(true);e.confirmed=done;e.total=desired.length;throw e;}
  return result();
}

// Discovery is read-only. Never create a calendar as a fallback for failed reads.
export async function listQuadraCalendars(api){
 const found=new Map();let page='';
 do{
  const q=new URLSearchParams({showHidden:'true',maxResults:'250',fields:'nextPageToken,items(id,summary,summaryOverride,accessRole,primary)'});
  if(page)q.set('pageToken',page);
  const data=await api('users/me/calendarList?'+q);
  for(const item of data.items||[])if(item.id&&!item.primary&&item.accessRole==='owner'&&item.summary===calendarName)found.set(item.id,item);
  page=data.nextPageToken||'';
 }while(page);
 return [...found.values()];
}
export async function recoverCalendar(api,id){
 if(!/^[a-zA-Z0-9._+-]+@group\.calendar\.google\.com$/.test(id))throw Error('Copia l’ID calendario da Google Calendar → Impostazioni → Integra calendario.');
 const base='calendars/'+enc(id),cal=await api(base);
 if(cal.id!==id||cal.summary!==calendarName)throw Error('Non è il calendario dedicato di Quadra.');
 const bindings=new Set();let page='',count=0;
 do{
  const q=new URLSearchParams({maxResults:'2500',fields:'nextPageToken,items(extendedProperties/private)'});
  if(page)q.set('pageToken',page);
  const events=await api(base+'/events?'+q);
  for(const e of events.items||[]){
   const p=e.extendedProperties?.private;
   if(p?.quadraKey&&p.quadraBinding){bindings.add(p.quadraBinding);count++;}
  }
  page=events.nextPageToken||'';
 }while(page);
 const marker=/^Quadra binding: ([a-f0-9-]{36})$/.exec(cal.description||'')?.[1];
 if(marker)bindings.add(marker);
 if(bindings.size>1)throw Error('Più collegamenti Quadra nello stesso calendario. Nessuna modifica eseguita.');
 return {calendarId:id,binding:[...bindings][0]||id,count};
}
