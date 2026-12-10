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
export function projectEvents(state,settings,today,{occurrences,slot,planDates}){
  if(!Array.isArray(state?.recurring)||!Array.isArray(state?.transactions)||!Array.isArray(state?.payment_plans||[]))throw Error('Archivio non disponibile: sincronizzazione sospesa.');
  const end=addMonths(today,settings.months),out=[],linked=new Set(state.transactions.map(t=>JSON.stringify([t.payment_ref_kind,t.payment_ref_id,String(t.payment_slot)])));
  const add=(kind,r,date,index,number)=>{
    if(!r.id||!r.title||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Scadenza non valida.');
    if(date<today||date>end||linked.has(JSON.stringify([kind,r.id,String(index)])))return;
    const key=JSON.stringify([kind,r.id,String(index)]);
    const description=settings.amounts&&Number.isFinite(Number(r.amount_cents))&&r.amount_cents!=null?'Importo previsto: '+new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'}).format(Number(r.amount_cents)/100):'';
    out.push({key,summary:String(r.title)+(number?' · Rata '+number+'/'+r.installment_count:'')+(r.owner?' · '+r.owner:''),description,start:{date},end:{date:nextDay(date)},transparency:'transparent',visibility:'private',reminders:{useDefault:false,overrides:settings.reminder>0?[{method:'popup',minutes:settings.reminder*1440}]:[]}});
  };
  const allowed=r=>r.active!==0&&r.active!==false&&(settings.owner==='*'||r.owner===settings.owner);
  for(const r of state.recurring)if(allowed(r))for(const d of occurrences(r,today,end))add('recurring',r,d,slot(r,d));
  for(const p of state.payment_plans||[])if(allowed(p))for(const d of planDates(p))if(d.number>Number(p.paid_before||0))add('payment_plan',p,d.date,d.number,d.number);
  if(new Set(out.map(e=>e.key)).size!==out.length)throw Error('Identificativi scadenze duplicati: sincronizzazione sospesa.');
  return out.sort((a,b)=>a.key.localeCompare(b.key));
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
      else if(res.status===403){
        if(reasons.some(x=>['accessnotconfigured','service_disabled','api_disabled'].includes(x))){reason='api_disabled';message='Google ha rifiutato la richiesta: l’API Google Calendar non è abilitata nel progetto Quadra. Abilitala in Google Cloud, poi riprova.';}
        else if(reasons.some(x=>['insufficientpermissions','access_token_scope_insufficient','insufficient_scope'].includes(x))){reason='scope';message='Permesso Calendar mancante. Ricollega e autorizza la gestione del calendario dedicato.';}
        else if(reasons.some(x=>['ratelimitexceeded','userratelimitexceeded','quotaexceeded','rate_limit_exceeded'].includes(x))){reason='quota';message='Limite richieste Google Calendar raggiunto. Riprova tra qualche minuto.';}
        else {reason='forbidden';message='Google Calendar ha negato l’accesso (403). Verifica l’account selezionato e l’abilitazione dell’API nel progetto Quadra.';}
      }else if(res.status===404)message='Calendario non trovato nell’account Google selezionato.';
      throw Object.assign(Error(message),{status:res.status,reason});
    }
    return res.status===204?null:res.json();
  };
}
const eventShape=e=>JSON.stringify([e.summary||'',e.description||'',e.start?.date,e.end?.date,e.transparency,e.visibility,e.reminders?.useDefault, e.reminders?.overrides||[]]);
export async function reconcileCalendar(api,settings,desired,today,{progress=()=>{},guard=()=>true,concurrency=3}={}){
  const check=()=>{if(!guard())throw Error('Sincronizzazione sospesa. Gli eventi già aggiornati restano validi.');};
  const pool=async(items,work)=>{let cursor=0,error=null;const workers=Array.from({length:Math.min(concurrency,items.length)},async()=>{while(!error&&cursor<items.length){const item=items[cursor++];try{check();await work(item);}catch(e){error=e;}}});await Promise.all(workers);if(error)throw error;};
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
  const keep=new Set();let created=0,updated=0,removed=0,done=0;
  progress({phase:'updating',done,total:desired.length});
  await pool(desired,async({key,...fields})=>{
    const k=await hash(key),id=await hash(binding+':'+key);
    const body={...fields,extendedProperties:{private:{quadraBinding:binding,quadraKey:k}}};
    const existing=byKey.get(k)?.[0];
    if(existing){keep.add(existing.id);if(eventShape(existing)!==eventShape(body)){await api(base+'/'+enc(existing.id),'PATCH',body);updated++;}}
    else{
      try{const e=await api(base,'POST',{id,...body});keep.add(e.id||id);created++;}
      catch(err){
        if(err.status!==409)throw err;
        // A removed event can leave a tombstone; never overwrite another owner's event.
        const old=await api(base+'/'+enc(id)).catch(e=>{if(e.status===404)return null;throw e;});
        if(old?.status!=='cancelled'&&old?.extendedProperties?.private?.quadraBinding===binding&&old.extendedProperties.private.quadraKey===k&&future(old)){await api(base+'/'+enc(id),'PATCH',body);keep.add(id);updated++;}
        else if(!old||old.status==='cancelled'||(old.extendedProperties?.private?.quadraBinding===binding&&old.extendedProperties.private.quadraKey===k&&!future(old))){const e=await api(base,'POST',{id:id+crypto.randomUUID().replaceAll('-',''),...body});keep.add(e.id);created++;}
        else throw Error('Conflitto identificativo: nessun evento estraneo modificato.');
      }
    }
    progress({phase:'updating',done:++done,total:desired.length});
  });
  const obsolete=managed.filter(e=>!keep.has(e.id));done=0;
  progress({phase:'removing',done,total:obsolete.length});
  await pool(obsolete,async e=>{await api(base+'/'+enc(e.id),'DELETE');removed++;progress({phase:'removing',done:++done,total:obsolete.length});});
  return {created,updated,removed};
}
