'use strict';
// Detail records live on the original obligation or investment. No synthetic cash flows.
function financeItems(){
 const out=[];
 function add(table,r,type){
  if(ui.owner!=='Famiglia'&&r.owner!==ui.owner)return;
  const inv=type==='savings',plan=table==='payment_plans',single=table==='transactions';
  if(!inv&&!financeTracked(r,type))return;
  const details=r.finance14?.type===(inv?'investment':'loan')?r.finance14:{};
  const end=plan?planDates(r).at(-1)?.date:r.end_on;
  out.push({table,r,type,inv,plan,single,details,end});
 }
 for(const p of state.payment_plans||[])add('payment_plans',p,paymentPlanType(p));
 for(const r of state.recurring){
  const t=scheduleType(r);
  if(['financing','mortgage','installment','savings'].includes(t))add('recurring',r,t);
 }
 for(const r of state.transactions)if(r.kind==='investment'&&!r.payment_ref_id&&r.finance14)add('transactions',r,'savings');
 return out;
}
function financeRows(raw){
 if(!raw.trim())return [];
 const rows=[];
 for(const line of raw.replace(/^\uFEFF/,'').trim().split(/\r?\n/)){
  if(!line.trim()||/^data[;\t]/i.test(line))continue;
  const cols=line.split(/[;\t]/).map(s=>s.trim());
  const day=cols[0].replace(/^(\d\d)\/(\d\d)\/(\d{4})$/,'$3-$2-$1');
  const prev=rows.at(-1);
  if(cols.length!==4||!validDate(day)||prev&&prev[0]>=day||rows.length>=600)throw Error('Riga '+(rows.length+1)+': servono quattro colonne e date in ordine crescente (massimo 600 rate).');
  const [cap,int,left]=cols.slice(1).map(s=>requiredMoneyCents(s));
  if(!Number.isSafeInteger(cap+int)||!cap&&!int||prev&&prev[3]-cap!==left)throw Error('Controlla capitale e residuo del '+formatDate(day)+'. Il residuo precedente meno il capitale deve dare il nuovo residuo.');
  rows.push([day,cap,int,left]);
 }
 if(!rows.length)throw Error('Piano senza rate.');
 return rows;
}
function financeMonth(items,m){
 const [y,mo]=m.split('-').map(Number),from=m+'-01',to=isoDay(y,mo,monthLastDay(y,mo));
 const totals={loan:0,pac:0,unknown:0,ending:[]};
 for(const x of items){
  const r=x.r;if(x.single||!paymentIsActive(r))continue;
  if(!x.plan&&!calendarDateKnown(r)){totals.unknown++;continue;}
  const dates=x.plan?planDates(r).filter(d=>d.date>=from&&d.date<=to).map(d=>d.date):getCalendarOccurrences(r,from,to);
  if(!dates.length)continue;
  if(r.amount_type==='variable'&&!r.amount_cents){totals.unknown++;continue;}
  totals[x.inv?'pac':'loan']+=dates.length*r.amount_cents;
  if(!x.inv&&x.end?.slice(0,7)===m)totals.ending.push(r.title);
 }
 return totals;
}
function financeTitle(r){return r.title||r.merchant||r.description||'Investimento';}
function financeCard(x,i){
 const {r,inv,single,plan,details:d,end}=x;
 const val=v=>Number.isSafeInteger(v)?fmt(v):'—';
 const row=(k,v)=>'<div class="stat-line"><span>'+k+'</span><strong>'+v+'</strong></div>';
 const date=v=>validDate(v)?formatDate(v):'Non indicata';
 const rows=Array.isArray(d.rows)?d.rows.filter(a=>Array.isArray(a)&&validDate(a[0])&&a.slice(1,4).every(Number.isSafeInteger)):[];
 const next=rows.find(a=>a[0]>=today);
 const title=single?'Investimento':inv?'PAC':scheduleTypeLabel(x.type);
 const heading='<div class="eyebrow">'+esc(r.owner)+' · '+esc(title)+'</div><h2>'+esc(financeTitle(r))+'</h2><p class="subheading">'+esc(r.account_id?accountName(r.account_id):'Conto non indicato')+(single?'':' · '+(paymentIsActive(r)?fmt(r.amount_cents)+' / '+(plan?'rata':esc(recurrenceFrequencyLabel(r))):'Sospeso'))+'</p>';
 let body='';
 if(inv){
  body=row('Totale versato',val(d.paid))+row('Valore al '+date(d.asOf),val(d.value))+row('Differenza sul versato',d.asOf?val(d.value-d.paid):'—');
 }else{
  body=row('Capitale iniziale',val(d.initial))+row('Residuo'+(d.asOf?' al '+date(d.asOf):''),val(d.balance))+row('TAN',d.rate!=null?esc(d.rate)+'% · '+(d.variable?'variabile':'fisso'):'—')+row('Estinzione prevista',date(end));
  if(next)body+=row('Rata da piano · '+date(next[0]),val(next[1]+next[2]))+row('Capitale / interessi',val(next[1])+' / '+val(next[2]))+row('Residuo previsto dopo la rata',val(next[3]));
  if(rows.length)body+='<details><summary style="cursor:pointer;padding:12px 0">Piano di ammortamento · '+rows.length+' rate</summary><div class="table-wrap" style="max-height:300px;overflow:auto"><table class="data-table"><thead><tr><th>Data</th><th>Capitale</th><th>Interessi</th><th>Residuo</th></tr></thead><tbody>'+rows.map(a=>'<tr><td>'+date(a[0])+'</td>'+a.slice(1).map(n=>'<td>'+val(n)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></details>';
 }
 return '<article class="card" style="min-width:0;overflow-wrap:anywhere">'+heading+'<div class="divider"></div>'+body+'<div class="right-actions" style="margin-top:14px;flex-wrap:wrap"><button class="btn primary sm" data-fin="detail" data-index="'+i+'">'+(inv?'Aggiorna valutazione':'Dati e ammortamento')+'</button><button class="btn ghost sm" data-fin="edit" data-index="'+i+'">'+(single?'Modifica movimento':'Modifica scadenza')+'</button></div></article>';
}
function renderFinance(){
 const items=financeItems(),tab=ui.financeTab||'summary',m=ui.financeMonth||today.slice(0,7);
 const month=financeMonth(items,m),after=financeMonth(items,monthShift(m,1));
 const tabs=[['summary','Riepilogo'],['loan','Mutui e finanziamenti'],['investment','Investimenti']];
 const button=(key,label)=>'<button class="btn ghost sm" data-fin="'+key+'">'+label+'</button>';
 const controls='<div class="selection-bar" style="flex-wrap:wrap">'+tabs.map(([k,l])=>'<button class="btn '+(tab===k?'primary':'ghost')+' sm" aria-pressed="'+(tab===k)+'" data-fin="'+k+'">'+l+'</button>').join('')+'</div>';
 let html=pageHead('Finanziamenti e investimenti','Rate e PAC collegati alle scadenze esistenti. Le valutazioni non modificano i saldi.')+selectOwner()+controls;
 if(tab==='summary'){
  const delta=month.loan+month.pac-after.loan-after.pac;
  html+='<article class="card section-spacer"><div class="card-top"><h2>Impegni monitorati</h2><div class="right-actions">'+button('prev','←')+esc(formatMonth(m))+button('next','→')+'</div></div><div class="grid kpis">'+kpi('Mutui e rate',fmt(month.loan),'Importi in scadenza','credit-card')+kpi('PAC',fmt(month.pac),'Versamenti periodici','wallet')+kpi('Totale del mese',fmt(month.loan+month.pac),'Incluse le rate già pagate')+kpi(esc(formatMonth(monthShift(m,1))),fmt(after.loan+after.pac),delta?fmt(Math.abs(delta))+(delta>0?' in meno':' in più'):'Nessuna variazione')+'</div><p class="form-hint">'+(month.ending.length?'Ultima rata nel mese: '+esc(month.ending.join(', '))+'. ':'')+(month.unknown||after.unknown?'Alcuni impegni senza data o importo sono esclusi. ':'')+'Solo rate monitorate e PAC. Per tutte le scadenze consulta Pianificazione finanziaria. Le rate variabili usano l’importo indicato.</p></article>';
  for(const [inv,name,field] of [[false,'Debito residuo dichiarato','balance'],[true,'Valore degli investimenti','value']]){
   const list=items.filter(x=>x.inv===inv),known=list.filter(x=>Number.isSafeInteger(x.details[field]));
   html+='<div class="stat-line" style="flex-wrap:wrap;padding:14px 0"><span>'+name+' · '+known.length+' su '+list.length+' schede</span><strong>'+(known.length?fmt(known.reduce((s,x)=>s+x.details[field],0)):'Da compilare')+'</strong></div>';
  }
  html+='<p class="form-hint">Ultimi valori inseriti, anche di date diverse. Le schede incomplete non concorrono ai totali.</p>';
 }
 for(const [inv,label] of [[false,'Mutui e finanziamenti'],[true,'Investimenti']]){
  if(tab!=='summary'&&tab!==(inv?'investment':'loan'))continue;
  const cards=items.map((x,i)=>x.inv===inv?financeCard(x,i):'').join('');
  html+='<div class="account-section-title" style="flex-wrap:wrap"><h2>'+label+'</h2><div class="right-actions" style="flex-wrap:wrap">'+(inv?button('pac','Nuovo PAC')+button('link','Collega investimento'):button('mortgage','Nuovo mutuo')+button('plan','Nuovo finanziamento'))+'</div></div><div class="grid cols-2">'+(cards||'<div class="empty">'+(inv?'Collega un movimento di investimento o crea un PAC.':'In Scadenze e rate, attiva «Monitora come finanziamento» sugli impegni da mostrare qui.')+'</div>')+'</div>';
 }
 return html;
}
function financeDialog(title,body,save){
 const modal=document.createElement('div');modal.className='modal-backdrop';
 modal.innerHTML='<div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="finance-heading"><div class="modal-head"><h2 id="finance-heading">'+esc(title)+'</h2><button class="btn ghost" data-close>Chiudi</button></div><form>'+body+'<p role="alert"></p><div class="modal-footer"><button type="button" class="btn ghost" data-close>Annulla</button><button type="submit" class="btn primary">Salva</button></div></form></div>';
 document.body.append(modal);
 const form=modal.querySelector('form'),submit=form.querySelector('[type=submit]');
 form.onsubmit=async e=>{
  e.preventDefault();if(submit.disabled)return;submit.disabled=true;
  try{await save(new FormData(form));closeModal(modal);render();}
  catch(err){form.querySelector('[role=alert]').textContent=err.message;submit.disabled=false;}
 };
 return form;
}
function financeDetails(x){
 const {r,inv,single,details:d,table}=x;
 const before=JSON.stringify(r);
 const money=(label,key,n,required=true)=>wrapField(label+' (€)',formInput(key,moneyFromCents(n),'text','inputmode="decimal" '+(required?'required':'')));
 const asOf=wrapField(inv?'Data valutazione':'Data del residuo',formInput('asOf',d.asOf||today,'date','required max="'+today+'"'));
 let body;
 if(inv)body='<div class="field-row">'+money('Totale versato','paid',d.paid??(single?r.amount_cents:null))+money('Valore attuale','value',d.value)+'</div>'+asOf+'<p class="form-hint">Il valore sostituisce la valutazione precedente. La differenza non include cedole, prelievi o distribuzioni.</p>';
 else{
  const raw=(d.rows||[]).map(([day,...values])=>[day,...values.map(moneyFromCents)].join(';')).join('\n');
  body='<div class="field-row">'+money('Capitale iniziale','initial',d.initial,false)+money('Capitale residuo','balance',d.balance)+'</div><div class="field-row">'+asOf+wrapField('Estinzione prevista',formInput('maturity',x.end||'','date',x.plan?'readonly':'') )+'</div><div class="field-row">'+wrapField('TAN (%)',formInput('rate',String(d.rate??'').replace('.',','),'text','inputmode="decimal" placeholder="Es. 3,25"'))+wrapField('Tasso',formSelect('mode',['Fisso','Variabile'],d.variable?'Variabile':'Fisso'))+'</div>'+
  '<p class="form-hint">'+(x.plan?'L’estinzione segue l’ultima rata del piano.':'La data di estinzione modifica anche la fine della ricorrenza e le previsioni.')+'</p>'+
  wrapField('Piano di ammortamento facoltativo · CSV o incolla da Excel','<input type="file" accept=".csv,text/csv" name="csv"><textarea name="rows" rows="5" spellcheck="false" placeholder="2027-06-01;600,00;200,00;59.400,00">'+esc(raw)+'</textarea>','Data; capitale; interessi; residuo dopo la rata. Date AAAA-MM-GG o GG/MM/AAAA. Il piano è informativo: non crea né varia gli addebiti.');
 }
 const form=financeDialog(financeTitle(r),body,async fd=>{
  const amount=k=>requiredMoneyCents(fd.get(k)),asOf=fd.get('asOf');
  if(!validDate(asOf)||asOf>today)throw Error('Data non valida.');
  const detail={type:inv?'investment':'loan',asOf},patch={finance14:detail};
  if(inv)Object.assign(detail,{paid:amount('paid'),value:amount('value')});
  else{
   const rate=fd.get('rate').trim().replace(',','.'),end=fd.get('maturity');
   if(rate&&(!/^\d{1,3}(\.\d{1,5})?$/.test(rate)||Number(rate)>100))throw Error('TAN non valido.');
   if(!x.plan){
    if(end&&(!validDate(end)||end<r.start_on))throw Error('Controlla la data di estinzione.');
    patch.end_on=end||null;
   }
   Object.assign(detail,{initial:fd.get('initial').trim()?amount('initial'):null,balance:amount('balance'),rate:rate?Number(rate):null,variable:fd.get('mode')==='Variabile',rows:financeRows(fd.get('rows'))});
   if(end&&detail.rows.at(-1)?.[0]>end)throw Error('Il piano supera la data di estinzione.');
  }
  const current=state[table].find(a=>a.id===r.id);
  if(!current||JSON.stringify(current)!==before)throw Error('Scheda cambiata. Chiudi e riaprila.');
  const updated={...current,...patch};
  if(new TextEncoder().encode(JSON.stringify(updated)).length>29500)throw Error('Scheda troppo grande. Importa solo le rate residue.');
  const next=state[table].map(a=>a===current?updated:a),old=state[table];
  state[table]=next;
  try{await persistLocal();}catch(e){if(state[table]===next)state[table]=old;throw e;}
  toast('Scheda salvata.');
 });
 if(!inv)form.elements.csv.onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  const alertBox=form.querySelector('[role=alert]'),save=form.querySelector('[type=submit]');save.disabled=true;
  try{if(file.size>100000)throw Error('CSV troppo grande.');
   const raw=await file.text(),rows=financeRows(raw);form.elements.rows.value=raw;alertBox.textContent=rows.length+' rate lette. Controlla prima di salvare.';
  }catch(err){alertBox.textContent=err.message;}finally{save.disabled=false;e.target.value='';}
 };
}
function financeClick(e){
 const b=e.target.closest('[data-fin]');if(!b)return false;
 const a=b.dataset.fin,x=financeItems()[Number(b.dataset.index)];
 if(['summary','loan','investment'].includes(a)){ui.financeTab=a;render();}
 if(a==='prev'||a==='next'){ui.financeMonth=monthShift(ui.financeMonth||today.slice(0,7),a==='prev'?-1:1);render();}
 if(a==='plan')openInstallmentModal(null,'financing');
 if(a==='pac'||a==='mortgage')openModal('recurring',null,a==='pac'?'savings':'mortgage');
 if(a==='edit'&&x)x.plan?openInstallmentModal(x.r.id):openModal(x.table,x.r.id);
 if(a==='detail'&&x)financeDetails(x);
 if(a==='link'){
  const list=state.transactions.filter(t=>t.kind==='investment'&&!t.payment_ref_id&&!t.finance14&&(ui.owner==='Famiglia'||ui.owner===t.owner)).sort((a,b)=>b.occurred_on.localeCompare(a.occurred_on));
  if(!list.length){toast('Registra prima un movimento di tipo Investimento non collegato a un PAC.');return true;}
  const form=financeDialog('Collega investimento',wrapField('Movimento di acquisto','<select name="source">'+list.map((t,i)=>'<option value="'+i+'">'+esc([formatDate(t.occurred_on),t.owner,financeTitle(t),fmt(t.amount_cents)].join(' · '))+'</option>').join('')+'</select>'),fd=>financeDetails({r:list[Number(fd.get('source'))],inv:true,single:true,table:'transactions',details:{}}));
  form.querySelector('[type=submit]').textContent='Continua';
 }
 return true;
}
