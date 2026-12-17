import test from 'node:test';
import assert from 'node:assert/strict';
import {projectEvents,reconcileCalendar,addMonths,calendarApi} from './calendar-sync.mjs';
const settings={binding:'test-binding',calendarId:'quadra@example.test',owner:'*',months:12,reminder:1,amounts:false};
const day='2026-12-09',model={occurrences:r=>r.dates||[],slot:(r,d)=>d.slice(0,7),planDates:p=>p.dates||[]};
const state={recurring:[{id:'legacy',title:'Netflix',owner:'Andrea',amount_cents:1299,dates:['2026-12-10','2027-01-10']},{id:'paused',title:'Pausa',active:false,dates:['2026-12-11']},{id:'unknown',title:'Data non nota'}],payment_plans:[{id:'p',title:'Rate',owner:'Stefania',paid_before:1,installment_count:3,dates:[{date:'2026-12-10',number:1},{date:'2027-01-10',number:2},{date:'2027-02-10',number:3}]}],transactions:[{payment_ref_kind:'payment_plan',payment_ref_id:'p',payment_slot:'2'}]};
test('proiezione compatibile, filtri, importi opt-in, rate già pagate e stato immutato',()=>{
 const original=JSON.stringify(state),events=projectEvents(state,settings,day,model);
 assert.equal(events.length,3);assert.ok(events.every(e=>e.description===''));
 assert.equal(events.find(e=>e.summary.includes('Rate')).start.date,'2027-02-10');
 assert.equal(projectEvents(state,{...settings,owner:'Andrea',amounts:true},day,model).length,2);
 assert.match(projectEvents(state,{...settings,owner:'Andrea',amounts:true},day,model)[0].description,/12,99/);
 assert.equal(JSON.stringify(state),original);assert.equal(addMonths('2027-01-31',1),'2027-02-28');
 assert.throws(()=>projectEvents({},settings,day,model));
});
test('riconciliazione idempotente, modifica nello stesso slot, rimozione solo eventi futuri di Quadra',async()=>{
 const rows=new Map([['foreign',{id:'foreign',start:{date:'2027-01-01'},extendedProperties:{private:{quadraBinding:'other',quadraKey:'x'}}}],['past',{id:'past',start:{date:'2026-11-01'},extendedProperties:{private:{quadraBinding:settings.binding,quadraKey:'old'}}}]]);
 const api=async(path,method='GET',body)=>{if(path.includes('?'))return {items:[...rows.values()]};const id=path.split('/').at(-1);if(method==='POST'){rows.set(body.id,{...body});return body;}if(method==='PATCH'){rows.set(id,{...rows.get(id),...body});return rows.get(id);}if(method==='DELETE'){rows.delete(id);return null;}return rows.get(id);};
 let desired=projectEvents(state,settings,day,model);
 assert.deepEqual(await reconcileCalendar(api,settings,desired,day),{created:3,updated:0,removed:0});
 assert.deepEqual(await reconcileCalendar(api,settings,desired,day),{created:0,updated:0,removed:0});
 desired=desired.slice(1).map((e,i)=>i?e:{...e,summary:'Modificato'});
 assert.deepEqual(await reconcileCalendar(api,settings,desired,day),{created:0,updated:1,removed:1});
 assert.ok(rows.has('foreign'));assert.ok(rows.has('past'));
});
test('errore durante lettura non cancella eventi e token scaduto non avvia richieste',async()=>{
 let called=0;await assert.rejects(reconcileCalendar(async()=>{called++;throw Error('offline');},settings,[],day));assert.equal(called,1);
 await assert.rejects(calendarApi('secret',()=>false,()=>{throw Error('unexpected network');})('calendars')); 
});
test('usa il motore reale delle ricorrenze esistenti, incluse frequenze personalizzate',async()=>{
 const fs=await import('node:fs'),vm=await import('node:vm');
 const c=vm.createContext({location:{hash:''},console,TextEncoder,TextDecoder});c.window=c;
 for(const name of ['accounting','payments','schedule','app'])vm.runInContext(fs.readFileSync(new URL('../desktop/assets/'+name+'.js',import.meta.url),'utf8').replace(/\ninit\(\);\s*$/,''),c);
 const legacy={recurring:[{id:'old',title:'Vecchio',owner:'Andrea',frequency:'monthly',due_day:31,active:1},{id:'new',title:'Utenza',frequency:'custom',interval_months:4,due_day:31,start_on:'2026-12-31',active:1},{id:'unknown',title:'Non nota',frequency:'monthly',due_day:20,note:'data da confermare'}],transactions:[],payment_plans:[]};
 const result=projectEvents(legacy,{...settings,months:3},day,{occurrences:c.getCalendarOccurrences,slot:c.recurrenceSlot,planDates:c.planDates});
 assert.equal(result.length,4);assert.ok(result.some(e=>e.start.date==='2027-02-28'));assert.ok(!result.some(e=>e.summary==='Non nota'));
});
test('diagnostica 403 specifica per API non attiva, scope e quota senza esporre payload',async()=>{
 for(const [reason,expected] of [['SERVICE_DISABLED','api_disabled'],['ACCESS_TOKEN_SCOPE_INSUFFICIENT','scope'],['rateLimitExceeded','quota'],['forbidden','forbidden']]){
  const api=calendarApi('secret',()=>true,async()=>Response.json({error:{message:'private Google payload',details:[{reason}]}},{status:403}));
  await assert.rejects(api('calendars','POST',{}),e=>e.status===403&&e.reason===expected&&!e.message.includes('private Google payload'));
 }
});
test('parallel sync reports progress, bounds concurrency and does not delete after failure',async()=>{
 const desired=projectEvents(state,settings,day,model),progress=[];let active=0,peak=0,deletes=0;
 const remote=[{id:'obsolete',start:{date:'2027-01-01'},extendedProperties:{private:{quadraBinding:settings.binding,quadraKey:'obsolete'}}}];
 const api=async(path,method='GET',body)=>{if(path.includes('?'))return {items:remote};if(method==='DELETE'){deletes++;return null;}if(method==='POST'){active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,10));active--;return {id:body.id};}};
 const result=await reconcileCalendar(api,settings,desired,day,{progress:p=>progress.push(p),concurrency:2});
 assert.equal(result.created,3);assert.equal(peak,2);assert.equal(deletes,1);assert.ok(progress.some(p=>p.phase==='updating'&&p.done===desired.length));
 deletes=0;await assert.rejects(reconcileCalendar(async(path,method='GET')=>{if(path.includes('?'))return {items:remote};if(method==='DELETE')deletes++;throw Error('offline');},settings,desired,day));assert.equal(deletes,0);
});
test('bounded sync resumes missing dates, counts confirmed, and never deletes before all desired are present',async()=>{
 const desired=projectEvents(state,settings,day,model);
 const remote=new Map([['obsolete',{id:'obsolete',start:{date:'2027-01-01'},extendedProperties:{private:{quadraBinding:settings.binding,quadraKey:'obsolete'}}}]]);
 const api=async(path,method='GET',body)=>{if(path.includes('?'))return {items:[...remote.values()]};const id=path.split('/').at(-1);if(method==='POST'){remote.set(body.id,body);return body;}if(method==='DELETE'){remote.delete(id);return null;}if(method==='PATCH'){remote.set(id,{...remote.get(id),...body});return remote.get(id);}};
 const opts={concurrency:1,maxWrites:1};
 let r=await reconcileCalendar(api,settings,desired,day,opts);
 assert.deepEqual([r.partial,r.confirmed,r.total,r.removed],[true,1,3,0]);assert.ok(remote.has('obsolete'));
 r=await reconcileCalendar(api,settings,desired,day,opts);assert.deepEqual([r.partial,r.confirmed,r.removed],[true,2,0]);
 r=await reconcileCalendar(api,settings,desired,day,opts);assert.deepEqual([r.partial,r.confirmed,r.cleanupRemaining],[true,3,1]);
 r=await reconcileCalendar(api,settings,desired,day,opts);assert.deepEqual([r.partial,r.confirmed,r.removed],[false,3,1]);
 assert.equal(remote.size,3);
});
test('Google 429 and Retry-After classified as quota; daily limits distinguished',async()=>{
 const api=calendarApi('secret',()=>true,async()=>Response.json({error:{status:'RESOURCE_EXHAUSTED'}},{status:429,headers:{'Retry-After':'120'}}));
 await assert.rejects(api('calendars'),e=>e.reason==='quota'&&e.retryAfterMs===120000);
 const daily=calendarApi('secret',()=>true,async()=>Response.json({error:{errors:[{reason:'dailyLimitExceeded'}]}},{status:403}));
 await assert.rejects(daily('calendars'),e=>e.reason==='quota'&&e.daily===true);
});
test('projection counts excluded paid/paused/no-date commitments and prioritizes nearer dates',()=>{
 let report;const events=projectEvents(state,settings,day,{...model,report:x=>report=x});
 assert.equal(report.total,events.length);assert.equal(report.paused,1);assert.equal(report.noDatesInPeriod,1);assert.equal(report.alreadyPaid,2);
 assert.deepEqual(events.map(x=>x.start.date),events.map(x=>x.start.date).sort());
});

test('entrate ricorrenti: titolo e colore distinti, importo sempre facoltativo',()=>{
 const source={recurring:[{id:'salary',schedule_type:'income',title:'Stipendio',owner:'Andrea',amount_cents:200000,dates:['2026-12-27']}],payment_plans:[],transactions:[]};
 const event=projectEvents(source,settings,day,model)[0];
 assert.equal(event.colorId,'2');assert.match(event.summary,/^Entrata · Stipendio/);assert.equal(event.description,'');
});

import {listQuadraCalendars,recoverCalendar,calendarName} from './calendar-sync.mjs';
test('due calendari omonimi: cerca anche nascosti, recupera il binding storico senza scrivere',async()=>{
 const id='old@group.calendar.google.com',cal={id,summary:calendarName,accessRole:'owner'};
 const found=await listQuadraCalendars(async(path,method)=>{assert.equal(method,undefined);assert.match(path,/showHidden=true/);return path.includes('pageToken=')?{items:[cal]}:{items:[{...cal,id:'new'}, {...cal,id:'private',summary:'Casa'}],nextPageToken:'x'}});
 assert.equal(found.length,2);
 const event={extendedProperties:{private:{quadraBinding:'existing',quadraKey:'k'}}};
 const link=await recoverCalendar(async(path,method)=>{assert.equal(method,undefined);return path.includes('/events')?{items:[{},event]}:cal},id);
 assert.equal(link.binding,'existing');
 await assert.rejects(recoverCalendar(async()=>({...cal,summary:'Famiglia'}),id));
 await assert.rejects(recoverCalendar(async path=>path.includes('/events')?{items:[event,{extendedProperties:{private:{quadraBinding:'other',quadraKey:'k'}}}]}:cal,id));
});
test('il monitoraggio finanziario non altera gli eventi né le loro chiavi',()=>{
 const data=structuredClone(state);
 const before=projectEvents(data,settings,day,model);
 for(const item of [...data.recurring,...data.payment_plans])item.monitor_finance=false;
 assert.deepEqual(projectEvents(data,settings,day,model),before);
});
