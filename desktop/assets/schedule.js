'use strict';
// Quadra 1.5 - registro unico e calendario locale delle scadenze.
// Il calendario e' una proiezione: non crea addebiti ne' modifica saldi bancari.
// Classification is independent of payment references and does not migrate stored records.
const SCHEDULE_TYPES={
 subscription:['Abbonamento','Abbonamenti'], financing:['Finanziamento','Finanziamenti'],
 mortgage:['Mutuo','Mutui'], installment:['Rateizzazione','Rateizzazioni'],
 utility:['Utenza','Utenze'], insurance:['Assicurazione','Assicurazioni'],
 rent:['Affitto e locazione','Affitti e locazioni'], tax:['Imposte e tributi','Imposte e tributi'],
 savings:['Risparmio e investimento','Risparmio e investimenti'],
 transfer:['Trasferimento periodico','Trasferimenti periodici'], income:['Entrata ricorrente','Entrate ricorrenti'], other:['Altra ricorrenza','Altre ricorrenze']
};
const QUADRA_SCHEDULE_TYPES={all:'Tutte',...Object.fromEntries(Object.entries(SCHEDULE_TYPES).map(([k,v])=>[k,v[1]]))};
function scheduleType(r){
 const raw=String(r.schedule_type||'').trim().toLowerCase();
 const aliases={abbonamento:'subscription',finanziamento:'financing',mutuo:'mortgage',rateizzazione:'installment',plan:'installment',payment_plan:'installment',dilazione:'installment',deferral:'installment',dilazione_di_pagamento:'installment','dilazione di pagamento':'installment','piano a rate':'installment',piano_a_rate:'installment',ricorrenza:'other','altra ricorrenza':'other'};
 if(Object.hasOwn(SCHEDULE_TYPES,raw))return raw;
 if(Object.hasOwn(aliases,raw))return aliases[raw];
 if(isSubscription(r))return 'subscription';
 const name=String(r.title||'')+' '+categoryLabel(r.category,true);
 if(/mutuo/i.test(name))return 'mortgage';
 return /finanziament|prestito|cofidis|agos|credito|leasing|rata (auto|casa)|auto bank/i.test(name)?'financing':'other';
}
function paymentPlanType(p){const t=scheduleType({schedule_type:p.schedule_type||'installment'});return ['installment','financing','mortgage'].includes(t)?t:'installment';}
function scheduleTypeOptions(current){return Object.entries(SCHEDULE_TYPES).map(([k,v])=>`<option value="${k}" ${k===current?'selected':''}>${v[0]}</option>`).join('');}
const RECURRING_FREQUENCIES={weekly:['Settimanale','settimana'],monthly:['Mensile','mese'],bimonthly:['Bimestrale','2 mesi'],quarterly:['Trimestrale','trimestre'],semiannual:['Semestrale','semestre'],yearly:['Annuale','anno'],custom:['Personalizzata','periodo']};
function recurrenceInterval(r){return ({monthly:1,bimonthly:2,quarterly:3,semiannual:6,yearly:12})[r.frequency]||(r.frequency==='custom'?Math.min(120,Math.max(1,Number(r.interval_months)||1)):1);}
function recurrenceFrequencyLabel(r){return r.frequency==='custom'?`Ogni ${recurrenceInterval(r)} mesi`:(RECURRING_FREQUENCIES[r.frequency]||RECURRING_FREQUENCIES.monthly)[0];}
function recurrenceUnit(r){return r.frequency==='custom'?`${recurrenceInterval(r)} mesi`:(RECURRING_FREQUENCIES[r.frequency]||RECURRING_FREQUENCIES.monthly)[1];}
function recurrenceFrequencyOptions(current){return Object.entries(RECURRING_FREQUENCIES).map(([k,v])=>`<option value="${k}" ${k===current?'selected':''}>${v[0]}</option>`).join('');}
function recurrenceSlot(r,date){return r.frequency==='yearly'?date.slice(0,4):r.frequency==='weekly'?date:date.slice(0,7);}
const INCOME_TYPES={salary:'Stipendio',extra_salary:'Tredicesima e quattordicesima',pension:'Pensione',child_benefit:'Assegno unico',refund:'Rimborso periodico',rent_income:'Rendita o affitto',other_income:'Altra entrata'};
function recurrenceMovementKind(r){return r.schedule_type==='income'?'income':r.schedule_type==='transfer'?'transfer':r.schedule_type==='savings'?'investment':'expense';}
function scheduleStartEnd(month){
  const [y,m]=month.split('-').map(Number),first=new Date(Date.UTC(y,m-1,1));
  const prev=(first.getUTCDay()+6)%7;
  const start=new Date(first);start.setUTCDate(1-prev);
  const count=Math.ceil((prev+monthLastDay(y,m))/7)*7;
  const last=new Date(start);last.setUTCDate(last.getUTCDate()+count-1);
  const iso=d=>isoDay(d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate());
  return {first,start,from:iso(start),to:iso(last),cells:count};
}
function scheduleEvents(from,to){
  const items=[];
  const allowed=o=>ui.owner==='Famiglia'||o===ui.owner;
  for(const r of state.recurring){
    if(!allowed(r.owner)||!calendarDateKnown(r))continue;
    const type=scheduleType(r);
    if(ui.scheduleFilter!=='all'&&ui.scheduleFilter!==type)continue;
    for(const date of getCalendarOccurrences(r,from,to)){
      // A paused record is kept for historical reference but does not predict future debts.
      if(!paymentIsActive(r)&&date>=today)continue;
      const slot=recurrenceSlot(r,date);
      const ref={kind:'recurring',id:r.id,slot};
      const linked=paymentLinkedTx(ref);
      const monitored=!!r.track_payments&&date>=(r.track_from||r.start_on||today);
      const status=linked?'confirmed':date<today?(monitored?'unconfirmed':'historical'):'upcoming';
      items.push({kind:'recurring',id:r.id,slot,date,title:r.title,owner:r.owner,category:r.category,amount_cents:r.amount_cents,type,movement_kind:recurrenceMovementKind(r),status,linked:!!linked,confirmable:!!r.track_payments&&monitored&&paymentIsActive(r),note:r.note||''});
    }
  }
  {
    for(const p of (state.payment_plans||[])){
      if(!allowed(p.owner)||(ui.scheduleFilter!=='all'&&ui.scheduleFilter!==paymentPlanType(p)))continue;
      for(const d of planDates(p)){
        if(d.date<from||d.date>to||(!paymentIsActive(p)&&d.date>=today))continue;
        const slot=String(d.number),linked=paymentLinkedTx({kind:'payment_plan',id:p.id,slot});
        const declared=d.number<=Number(p.paid_before||0);
        const status=linked?'confirmed':declared?'declared':d.date<today?'unconfirmed':'upcoming';
        items.push({kind:'payment_plan',id:p.id,slot,date:d.date,title:p.title,owner:p.owner,category:p.category,amount_cents:p.amount_cents,type:paymentPlanType(p),number:d.number,total:p.installment_count,status,linked:!!linked,confirmable:!linked&&!declared&&paymentIsActive(p),note:p.note||''});
      }
    }
  }
  return items.sort((a,b)=>a.date.localeCompare(b.date)||a.title.localeCompare(b.title)||a.id.localeCompare(b.id));
}
const scheduleBadge={confirmed:'Confermato',declared:'Già pagata (indicata)',unconfirmed:'Da verificare',historical:'Storico previsto',upcoming:'In programma'};
function scheduleTypeLabel(x){return SCHEDULE_TYPES[x]?.[0]||'Altra ricorrenza';}
function scheduleFiltersHtml(){return `<div class="qs-filters" role="group" aria-label="Filtra tipo scadenza">${Object.entries(QUADRA_SCHEDULE_TYPES).map(([k,label])=>`<button class="chip ${ui.scheduleFilter===k?'selected':''}" data-schedule-filter="${k}" aria-pressed="${ui.scheduleFilter===k}">${label}</button>`).join('')}</div>`;}
function scheduleCalendar(events,month){
  const range=scheduleStartEnd(month),[y,m]=month.split('-').map(Number);
  const byDay=new Map();for(const e of events){const day=byDay.get(e.date)||[];day.push(e);byDay.set(e.date,day);}
  let grid='';
  for(let i=0;i<range.cells;i++){
    const current=new Date(range.start);current.setUTCDate(current.getUTCDate()+i);
    const iso=isoDay(current.getUTCFullYear(),current.getUTCMonth()+1,current.getUTCDate());
    const here=byDay.get(iso)||[];
    const other=current.getUTCMonth()+1!==m;
    const selected=ui.scheduleSelectedDay===iso;
    const n=here.length;
    grid+=`<button type="button" class="qs-day ${other?'qs-outside':''} ${iso===today?'qs-today':''} ${selected?'qs-selected':''}" data-schedule-day="${iso}" aria-pressed="${selected}" aria-label="${formatDate(iso)}: ${n} scadenze">
      <span class="qs-date"><span>${current.getUTCDate()}</span>${n?`<small>${n}</small>`:''}</span>
      <span class="qs-day-events">${here.slice(0,3).map(e=>`<span class="qs-event qs-${e.status} ${e.movement_kind==='income'?'qs-income':''}" title="${esc(e.title)} · ${fmt(e.amount_cents)}">${e.movement_kind==='income'?'+ ':''}${esc(e.title)}</span>`).join('')}${n>3?`<span class="qs-more">+${n-3} altre</span>`:''}</span>
      <span class="qs-mobile-dots">${here.slice(0,4).map(e=>`<i class="qs-dot qs-${e.status} ${e.movement_kind==='income'?'qs-income':''}"></i>`).join('')}</span>
    </button>`;
  }
  return `<article class="card qs-calendar-card"><div class="card-top qs-calendar-top"><div><h2>Calendario delle scadenze</h2><p class="subheading">Passate e future, senza generare movimenti effettivi</p></div>
   <div class="qs-calendar-controls"><button class="icon-btn" data-schedule-month="-1" title="Mese precedente" aria-label="Mese precedente">${icon('chevron-left',17)}</button><input class="qs-month-picker" type="month" data-schedule-jump value="${month}" aria-label="Vai a mese e anno" title="Vai direttamente al mese e anno"><button class="icon-btn" data-schedule-month="1" title="Mese successivo" aria-label="Mese successivo">${icon('chevron-right',17)}</button><button class="btn ghost sm" data-schedule-today>Oggi</button></div></div>
   <div class="qs-scroll"><div class="qs-cal-grid" role="group" aria-label="Calendario mensile di ${formatMonth(month)}">${['Lun','Mar','Mer','Gio','Ven','Sab','Dom'].map(d=>`<span class="qs-weekday">${d}</span>`).join('')}${grid}</div></div>
   <div class="qs-legend"><span><i class="qs-dot qs-income"></i>Entrata</span><span><i class="qs-dot qs-confirmed"></i>Confermata</span><span><i class="qs-dot qs-upcoming"></i>Programmata</span><span><i class="qs-dot qs-unconfirmed"></i>Da verificare</span><span><i class="qs-dot qs-historical"></i>Storico previsto</span></div>
   <p class="form-hint">Le scadenze storiche sono ricostruite dalle regole disponibili: non provano che i pagamenti siano avvenuti. Le date non confermate non sono mostrate.</p>
  </article>`;
}
function scheduleEventRow(e){
  const descr=`${scheduleTypeLabel(e.type)} · ${esc(e.owner)}${e.number?` · rata ${e.number}/${e.total}`:''}`;
  return `<div class="qs-agenda-row"><span class="qs-agenda-date">${formatDate(e.date)}</span><div class="qs-agenda-info"><strong>${esc(e.title)}</strong><span>${descr} · <span class="qs-state qs-${e.status}">${e.status==='upcoming'&&e.date===today?(e.confirmable?'Oggi · da confermare':'Oggi'):scheduleBadge[e.status]}</span></span></div><strong class="qs-agenda-money ${e.movement_kind==='income'?'positive':''}">${e.movement_kind==='income'?'+ ':''}${fmt(e.amount_cents)}</strong><div class="qs-agenda-actions">${e.confirmable&&e.status!=='confirmed'?`<button class="btn primary sm" data-confirm-slot="${e.kind}|${esc(e.id)}|${esc(e.slot)}">Conferma</button>`:''}${e.kind==='payment_plan'?`<button class="tiny-btn" data-edit-plan="${esc(e.id)}" title="Modifica piano" aria-label="Modifica piano">${icon('edit',15)}</button>`:`<button class="tiny-btn" data-edit-rec="${esc(e.id)}" title="Modifica ricorrenza" aria-label="Modifica ricorrenza">${icon('edit',15)}</button>`}</div></div>`;
}
function scheduleRegistry(){
  const matchType=x=>ui.scheduleFilter==='all'||ui.scheduleFilter===x;
  const recurring=state.recurring.filter(r=>(ui.owner==='Famiglia'||r.owner===ui.owner)&&matchType(scheduleType(r))).sort((a,b)=>a.title.localeCompare(b.title,'it'));
  const plans=(state.payment_plans||[]).filter(p=>(ui.owner==='Famiglia'||p.owner===ui.owner)&&matchType(paymentPlanType(p))).sort((a,b)=>a.title.localeCompare(b.title,'it'));
  const recs=recurring.map(r=>{
   const t=scheduleType(r),known=calendarDateKnown(r);
   return `<div class="qs-reg-row"><span class="qs-reg-symbol">${icon(({subscription:'calendar-check',financing:'wallet',mortgage:'home',installment:'credit-card',utility:'zap',insurance:'shield',rent:'home',tax:'receipt',savings:'wallet',transfer:'repeat'})[t]||'repeat',19)}</span><div class="qs-reg-main"><strong>${esc(r.title)}</strong><span>${t==='income'?esc(INCOME_TYPES[r.income_type]||INCOME_TYPES.other_income):scheduleTypeLabel(t)} · ${esc(r.owner)} · ${recurrenceFrequencyLabel(r)}${known?(r.frequency==='weekly'?' · dal '+formatDate(r.start_on):' · giorno '+r.due_day):' · data da verificare'}${r.end_on?' · fino al '+formatDate(r.end_on):''}</span></div><span class="qs-reg-price ${t==='income'?'positive':''}">${t==='income'?'+ ':''}${fmt(r.amount_cents)}${r.amount_type==='variable'?' <small>stimato</small>':''}<small>/${recurrenceUnit(r)}</small></span><label class="pay-track" title="Genera movimenti previsti da confermare"><input type="checkbox" data-track-rec="${esc(r.id)}" ${r.track_payments?'checked':''} ${!known?'disabled':''}><span>Monitora</span></label><button class="tiny-btn" data-edit-rec="${esc(r.id)}" title="Modifica" aria-label="Modifica ${esc(r.title)}">${icon('edit',16)}</button><button class="tiny-btn qs-trash" data-delete-schedule="recurring|${esc(r.id)}" title="Elimina" aria-label="Elimina ${esc(r.title)}">${icon('trash',16)}</button></div>`;
  }).join('');
  const installments=plans.map(p=>{const s=paymentPlanStatus(p);return `<div class="qs-reg-row"><span class="qs-reg-symbol">${icon('credit-card',19)}</span><div class="qs-reg-main"><strong>${esc(p.title)}</strong><span>${scheduleTypeLabel(paymentPlanType(p))} · ${esc(p.owner)} · ${s.settled}/${s.total} saldate · ${s.next?'Prossima '+formatDate(s.next.date):'Completato'}</span></div><span class="qs-reg-price">${fmt(p.amount_cents)}<small>/rata</small></span><button class="tiny-btn" data-edit-plan="${esc(p.id)}" title="Modifica" aria-label="Modifica ${esc(p.title)}">${icon('edit',16)}</button><button class="tiny-btn qs-trash" data-delete-schedule="payment_plans|${esc(p.id)}" title="Elimina" aria-label="Elimina ${esc(p.title)}">${icon('trash',16)}</button></div>`;}).join('');
  return `<article class="card qs-register"><div class="card-top"><div><h2>Tutti gli impegni</h2><p class="subheading">Tutte le tipologie di impegno periodico e rateizzazione. Modifica o elimina ogni voce.</p></div><span class="badge soft">${recurring.length+plans.length} voci</span></div><div class="qs-reg-list">${recs+installments||'<div class="empty">Nessuna voce per questo filtro. Puoi crearne una dal pulsante in alto.</div>'}</div><p class="form-hint" style="margin-top:18px">Se elimini un piano o una ricorrenza, le spese bancarie già confermate rimangono in Movimenti. Per conservare le scadenze passate senza prevederne di nuove, imposta una data di termine.</p></article>`;
}
function renderQuadraSchedule(){
  const month=ui.scheduleMonth||presentMonth,range=scheduleStartEnd(month),events=scheduleEvents(range.from,range.to);
  const monthEvents=events.filter(e=>e.date.startsWith(month)),chosen=ui.scheduleSelectedDay,view=chosen?events.filter(e=>e.date===chosen):monthEvents;
  const activeRecs=state.recurring.filter(r=>paymentIsActive(r)&&(ui.owner==='Famiglia'||r.owner===ui.owner));
  const activePlans=(state.payment_plans||[]).filter(p=>paymentIsActive(p)&&(ui.owner==='Famiglia'||p.owner===ui.owner));
  const unknown=activeRecs.filter(r=>!calendarDateKnown(r)&&(ui.scheduleFilter==='all'||ui.scheduleFilter===scheduleType(r)));
  const due=monthEvents.filter(e=>e.status==='unconfirmed').length,done=monthEvents.filter(e=>e.status==='confirmed'||e.status==='declared').length;
  return `${pageHead('Scadenze e rate','Il calendario unico per entrate, rate e ricorrenze.',`<button class="btn ghost" data-action="export-calendar">${icon('download',15)} Esporta .ics</button>${window.QuadraCalendar?.toolbarHtml()||''}`)}${selectOwner()}
   <div class="qs-toolbar"><div><strong>Aggiungi un impegno</strong><p class="form-hint">Le scadenze previste non incidono sul saldo finché non confermi il pagamento.</p></div><div class="qs-actions"><button class="btn primary sm" data-action="schedule-add-other">${icon('plus',15)} Nuova ricorrenza</button><button class="btn sm" data-action="schedule-add-income">${icon('plus',15)} Entrata ricorrente</button><button class="btn sm" data-action="add-payment-plan">${icon('plus',15)} Rateizzazione (numero di rate)</button></div></div>
   ${scheduleFiltersHtml()}
   <div class="grid kpis qs-stats">${kpi('Scadenze del mese',String(monthEvents.length),formatMonth(month),'calendar-check','accent')}${kpi('Impegni programmati',fmt(monthEvents.filter(e=>e.movement_kind!=='income'&&e.movement_kind!=='transfer').reduce((s,e)=>s+Number(e.amount_cents||0),0)),'Non sono tutti pagamenti effettivi','wallet')}${kpi('Già confermate',String(done),'Pagamento registrato o dichiarato','check')}${kpi('Passate da verificare',String(due),'Nel mese selezionato','alert-circle',due?'negative':'')}</div>
   ${scheduleCalendar(events,month)}
   <article class="card section-spacer"><div class="card-top"><div><h2>${chosen?'Scadenze del '+formatDate(chosen):'Scadenze di '+formatMonth(month)}</h2><p class="subheading">${chosen?'Seleziona nuovamente il giorno per tornare al mese':'Seleziona un giorno sul calendario per vedere solo le sue scadenze'}</p></div>${chosen?'<button class="btn ghost sm" data-schedule-clear>Mostra il mese</button>':`<span class="badge soft">${view.length} voci</span>`}</div>
   <div class="qs-agenda-list">${view.length?view.map(scheduleEventRow).join(''):'<div class="empty">Nessuna scadenza per il periodo selezionato.</div>'}</div></article>
   ${unknown.length?`<div class="info-strip qs-undated">${icon('alert-circle',17)}<span><strong>${unknown.length} ${unknown.length===1?'voce senza data attendibile':'voci senza data attendibile'}.</strong> ${unknown.map(r=>esc(r.title)).join(', ')}. Correggi la scadenza nella scheda prima di mostrarla sul calendario.</span></div>`:''}
   ${scheduleRegistry()}`;
}
function selectSchedulePeriod(month,day='',followToday=false){
 ui.schedulePinned=!followToday;
 ui.scheduleMonth=month;
 ui.scheduleSelectedDay=day;
 render();
}
function handleScheduleClick(e){
  const month=e.target.closest('[data-schedule-month]');if(month){selectSchedulePeriod(monthShift(ui.scheduleMonth||presentMonth,Number(month.dataset.scheduleMonth)));return true;}
  const jump=e.target.closest('[data-schedule-today]');if(jump){selectSchedulePeriod(presentMonth,today,true);return true;}
  const filter=e.target.closest('[data-schedule-filter]');if(filter){ui.scheduleFilter=filter.dataset.scheduleFilter;ui.scheduleSelectedDay='';render();return true;}
  const day=e.target.closest('[data-schedule-day]');if(day){const d=day.dataset.scheduleDay;selectSchedulePeriod(d.slice(0,7),ui.scheduleSelectedDay===d?'':d);return true;}
  const clear=e.target.closest('[data-schedule-clear]');if(clear){ui.scheduleSelectedDay='';render();return true;}
  const del=e.target.closest('[data-delete-schedule]');if(del){
   const [table,id]=del.dataset.deleteSchedule.split('|');
   if(!['recurring','payment_plans'].includes(table))return true;
   const item=(state[table]||[]).find(x=>x.id===id);if(!item){toast('Voce non trovata',true);return true;}
   if(!confirm(`Eliminare definitivamente «${item.title}»? Le spese bancarie gia registrate resteranno in Movimenti. Per conservare lo storico delle scadenze usa invece una data di termine.`))return true;
   deleteRecord(table,id).then(()=>{render();toast('Voce eliminata; movimenti effettivi conservati');}).catch(err=>toast('Eliminazione: '+err.message,true));return true;
  }
  const action=e.target.closest('[data-action]');if(!action)return false;
  if(action.dataset.action==='schedule-add-financing'){openModal('recurring',null,'financing');return true;}
  if(action.dataset.action==='schedule-add-income'){openModal('recurring',null,'income');return true;}
  if(action.dataset.action==='schedule-add-other'){openModal('recurring',null,'other');return true;}
  return false;
}

function handleScheduleChange(e){
 const node=e.target.closest('[data-schedule-jump]');if(!node)return false;
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(node.value)){node.value=ui.scheduleMonth;return true;}
 selectSchedulePeriod(node.value);return true;
}

/* Quadra 1.2: cash-flow projection, read-only and based on explicit schedules. */
const FORECAST_PERIODS={'30':'30 giorni','60':'60 giorni','90':'90 giorni','6m':'6 mesi','12m':'12 mesi'};
function forecastEnd(day,period){
 if(period==='6m'||period==='12m')return paymentDateShift(day,parseInt(period,10));
 const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+([30,60,90].includes(Number(period))?Number(period):30));return d.toISOString().slice(0,10);
}
function financialForecast(owner,from,to){
 const allowed=x=>owner==='Famiglia'||x.owner===owner;
 const accounts=state.accounts.filter(a=>activeAccount(a)&&allowed(a));
 const rows=accounts.map(a=>{const current=balanceAt(a.id,from);return {id:a.id,label:a.label,owner:a.owner,current,future:current,minimum:current,minDate:from};});
 const byId=new Map(rows.map(a=>[a.id,a]));
 const accountsOutsideScope=new Set(state.accounts.filter(a=>activeAccount(a)&&!allowed(a)).map(a=>a.id));
 // Transfers affect both account balances even if only one member entered them.
 const included=(r,kind)=>allowed(r)||(['transfer','withdrawal'].includes(kind)&&
   (byId.has(r.account_id)||byId.has(r.counterparty_account_id)));
 const events=[],issues={unknownDates:0,unassigned:0,transfers:0,invalid:0};
 const add=(date,kind,r,source,destination='')=>{
   const amount=r.amount_cents;
   if(!Number.isSafeInteger(amount)||amount<=0){issues.invalid++;return;}
   if(!['income','expense','investment','transfer','withdrawal'].includes(kind))return;
   const internal=kind==='transfer'||kind==='withdrawal';
   const received=internal&&byId.has(destination)&&accountsOutsideScope.has(source);
   if(!byId.has(source)&&!received)issues.unassigned++;
   if((kind==='transfer'||kind==='withdrawal')&&(!source||!destination))issues.transfers++;
   events.push({date,kind,amount,source,destination,title:r.title||r.merchant||'Movimento registrato'});
 };
 for(const r of state.recurring){
   if(!paymentIsActive(r)||!included(r,recurrenceMovementKind(r))||(r.end_on&&r.end_on<from)||(r.start_on&&r.start_on>to))continue;
   if(!calendarDateKnown(r)){issues.unknownDates++;continue;}
   for(const date of getCalendarOccurrences(r,from,to)){
     if(paymentLinkedTx({kind:'recurring',id:r.id,slot:recurrenceSlot(r,date)}))continue;
     add(date,recurrenceMovementKind(r),r,r.account_id||'',r.counterparty_account_id||'');
   }
 }
 for(const p of state.payment_plans||[]){
   if(!paymentIsActive(p)||!allowed(p))continue;
   for(const d of planDates(p)){
     if(d.date<from||d.date>to||d.number<=Number(p.paid_before||0)||paymentLinkedTx({kind:'payment_plan',id:p.id,slot:String(d.number)}))continue;
     add(d.date,'expense',p,p.account_id||'');
   }
 }
 // Future-dated registered movements are not yet in today's balance. Count once, even if linked.
 for(const t of state.transactions){
   if(t.occurred_on<=from||t.occurred_on>to||!included(t,t.kind))continue;
   const reverse=t.kind==='transfer'&&t.account_direction==='in';
   add(t.occurred_on,t.kind,t,reverse?t.counterparty_account_id:t.account_id,reverse?t.account_id:t.counterparty_account_id);
 }
 const complete=rows.length>0&&rows.every(a=>a.current!==null);
 const current=complete?rows.reduce((n,a)=>n+a.current,0):null;
 let future=current,minimum=current,minDate=from,incoming=0,outgoing=0;
 const daily=new Map();
 for(const e of events){if(!daily.has(e.date))daily.set(e.date,[]);daily.get(e.date).push(e);}
 for(const [date,items] of [...daily].sort(([a],[b])=>a.localeCompare(b))){
   let net=0;const deltas=new Map();
   const change=(id,d)=>{if(byId.has(id))deltas.set(id,(deltas.get(id)||0)+d);};
   for(const e of items){
     if(e.kind==='income'){incoming+=e.amount;net+=e.amount;change(e.source,e.amount);}
     else if(e.kind==='expense'||e.kind==='investment'){outgoing+=e.amount;net-=e.amount;change(e.source,-e.amount);}
     else{change(e.source,-e.amount);change(e.destination,e.amount);if(e.source&&e.destination){if(byId.has(e.source))net-=e.amount;if(byId.has(e.destination))net+=e.amount;}}
   }
   if(future!==null){future+=net;if(future<minimum){minimum=future;minDate=date;}}
   for(const [id,d] of deltas){const a=byId.get(id);if(a.future===null)continue;a.future+=d;if(a.future<a.minimum){a.minimum=a.future;a.minDate=date;}}
 }
 return {rows,issues,current,future,minimum,minDate,incoming,outgoing,events:events.sort((a,b)=>a.date.localeCompare(b.date))};
}
function renderFinancialPlanning(){
 const period=FORECAST_PERIODS[ui.forecastPeriod]?ui.forecastPeriod:'30',end=forecastEnd(today,period),p=financialForecast(ui.owner,today,end);
 const money=v=>v===null?'Non disponibile':fmt(v),negative=v=>v!==null&&v<0?'negative':'';
 const warnings=p.rows.filter(a=>a.minimum!==null&&a.minimum<0);
 const issueText=[p.issues.unknownDates? p.issues.unknownDates+' ricorrenze senza data attendibile':null,p.issues.unassigned?p.issues.unassigned+' movimenti senza conto nel perimetro':null,p.issues.transfers?p.issues.transfers+' trasferimenti con conto mancante':null,p.issues.invalid?p.issues.invalid+' importi non validi':null].filter(Boolean).join(' · ');
 return `${pageHead('Pianificazione finanziaria','Previsioni basate esclusivamente su dati registrati e ricorrenze programmate.')}${selectOwner()}
 <div class="selection-bar" role="group" aria-label="Orizzonte di previsione">${Object.entries(FORECAST_PERIODS).map(([k,v])=>`<button class="chip ${period===k?'selected':''}" data-forecast-period="${k}" aria-pressed="${period===k}">${v}</button>`).join('')}<span class="eyebrow">${formatDate(today)} – ${formatDate(end)}</span></div>
 <div class="grid kpis">${kpi('Liquidità attuale',money(p.current),'Saldi registrati al giorno di oggi','wallet',negative(p.current))}${kpi('Entrate previste',fmt(p.incoming),'Accrediti nel periodo','arrow-down-right','positive')}${kpi('Uscite previste',fmt(p.outgoing),'Spese, rate e investimenti','arrow-up-right')}${kpi('Saldo futuro',money(p.future),'Stima al '+formatDate(end),'wallet',negative(p.future))}${kpi('Liquidità minima',money(p.minimum),p.minimum===null?'Saldo iniziale incompleto':'Al '+formatDate(p.minDate),'alert-circle',negative(p.minimum))}</div>
 ${warnings.length?`<div class="info-strip"><strong class="negative">Attenzione: ${warnings.length} conti rischiano di andare in negativo.</strong> ${warnings.map(a=>esc(a.label)+' ('+fmt(a.minimum)+' il '+formatDate(a.minDate)+')').join(' · ')}</div>`:''}
 ${p.current===null?`<div class="info-strip">Liquidità totale non disponibile: manca un saldo di partenza verificabile. <button class="btn ghost sm" data-nav="accounts">Conti e saldi</button></div>`:''}
 ${issueText?`<div class="info-strip">${esc(issueText)}. Assegna i conti e verifica le date per migliorare la previsione.</div>`:''}
 <article class="card section-spacer"><div class="card-top"><div><h2>Saldo per conto</h2><p class="subheading">Conti attivi e portafogli del perimetro selezionato</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Conto</th><th>Attuale</th><th>Futuro</th><th>Minimo</th><th>Data minimo</th></tr></thead><tbody>${p.rows.map(a=>`<tr><td>${esc(a.label)} · ${esc(a.owner)}</td><td>${money(a.current)}</td><td class="${negative(a.future)}">${money(a.future)}</td><td class="${negative(a.minimum)}">${money(a.minimum)}</td><td>${a.minimum===null?'—':formatDate(a.minDate)}</td></tr>`).join('')}</tbody></table></div>${p.rows.length?'':'<div class="empty">Nessun conto attivo in questo perimetro.</div>'}</article>
 <article class="card section-spacer"><div class="card-top"><div><h2>Flussi programmati</h2><p class="subheading">Entrate e uscite del periodo, senza doppio conteggio dei movimenti collegati.</p></div><button class="btn ghost sm" data-nav="recurring">Scadenze e rate</button></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Data</th><th>Descrizione</th><th>Tipo</th><th>Importo</th></tr></thead><tbody>${p.events.map(e=>`<tr><td>${formatDate(e.date)}</td><td>${esc(e.title)}</td><td>${esc(kindLabel(e.kind))}</td><td class="${e.kind==='income'?'positive':''}">${e.kind==='income'?'+ ':e.kind==='expense'||e.kind==='investment'?'− ':''}${fmt(e.amount)}</td></tr>`).join('')}</tbody></table></div>${p.events.length?'':'<div class="empty">Nessun flusso programmato nel periodo.</div>'}</article>
 <p class="form-hint">Le previsioni non modificano i saldi effettivi. Le spese non programmate non sono incluse. I giroconti non sono entrate o uscite familiari; i conti individuali possono differire dal totale per movimenti non assegnati o tra intestatari. Le ricorrenze già registrate vanno associate al movimento effettivo per escluderle dal calcolo. Il minimo è calcolato a fine giornata, non nell’ordine intragiornaliero.</p>`;
}
