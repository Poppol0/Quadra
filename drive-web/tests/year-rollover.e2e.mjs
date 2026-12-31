// Run after "node scripts/build_drive_account.mjs --release" with CI test settings.
// Only the account bootstrap and initial archive are fixtures. No cloud account is used.
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import decemberArchive from '../../online/tests/fixtures/year-rollover.cjs';

const web=resolve(process.argv[2]||'dist/web');
const archive=decemberArchive();
const bootstrap=`
  window.QuadraAccountNamespace='year-rollover';
  window.QuadraAccountGuard=()=>true;
  for(const name of ['vendor/fflate','vendor/xlsx','data-tools','browser-runtime','dialogs',
    'local-target','accounting','payments','schedule','finance','notifications','app']){
    await new Promise((ok,fail)=>{
      const s=document.createElement('script');
      s.src='/'+name+'.js';s.onload=ok;s.onerror=fail;document.head.append(s);
    });
  }`;
const server=createServer(async(req,res)=>{
  let path=new URL(req.url,'http://127.0.0.1').pathname;
  if(path==='/')path='/index.html';
  if(!/^\/(?:vendor\/)?[\w.-]+$/.test(path)||path.includes('..'))return res.writeHead(404).end();
  try{
    const body=path==='/account-start.js'?bootstrap:
      path==='/initial-state.json'?JSON.stringify(archive):await readFile(web+path);
    const type={js:'text/javascript',html:'text/html',css:'text/css',json:'application/json',
      svg:'image/svg+xml',webmanifest:'application/manifest+json',png:'image/png'}[path.split('.').pop()];
    res.writeHead(200,{'Content-Type':type||'application/octet-stream','Cache-Control':'no-store'});
    res.end(body);
  }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
  browser=await chromium.launch();
  const context=await browser.newContext({timezoneId:'Europe/Rome',locale:'it-IT'});
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(15000);
  const selector=page.locator('[data-period-year]');
  const check=async (expected,mode)=>{
    await selector.waitFor();
    const actual=await page.evaluate(()=>[ui.year,ui.month,ui.quarter,ui.scheduleMonth]);
    console.log(mode,actual);
    assert.deepEqual(actual,expected);
    assert.equal(await selector.inputValue(),String(expected[0]));
    assert.deepEqual(await page.evaluate(async()=> (await QuadraBrowser.current()).state),archive);
  };
  await page.clock.install({time:new Date('2026-12-31T23:55:00+01:00')});
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await check([2026,'2026-12',4,'2026-12'],'online, December');
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  const revision=await page.evaluate(async()=>(await QuadraBrowser.current()).revision);
  const january=[2027,'2027-01',1,'2027-01'];
  await page.locator('.desktop-add').click();
  const merchant=page.locator('#record-form [name=merchant]');
  await merchant.fill('Bozza del 31');
  await merchant.evaluate(el=>el.setSelectionRange(2,5));
  await page.clock.fastForward(301000);
  await check(january,'midnight without navigation');
  assert.deepEqual(await merchant.evaluate(el=>[el.value,el===document.activeElement,
    el.selectionStart,el.selectionEnd,el.form.elements.occurred_on.value]),
    ['Bozza del 31',true,2,5,'2026-12-31']);
  await page.locator('.modal-head [data-close]').click();
  await page.locator('.desktop-add').click();
  assert.equal(await page.locator('#record-form [name=occurred_on]').inputValue(),'2027-01-01');
  await page.locator('.modal-head [data-close]').click();
  await page.clock.setSystemTime(new Date('2027-01-01T00:30:00+01:00'));
  await page.reload();
  await check(january,'online, January');
  await page.locator('[data-period-mode="month"]').click();
  await page.locator('[data-month="-1"]').click();
  await page.waitForFunction(()=>ui.month==='2026-12');
  await page.evaluate(()=>QuadraOnlineReload());
  assert.equal(await selector.inputValue(),'2026');
  await context.setOffline(true);
  await page.reload();
  await check(january,'offline, January');
  assert.equal(await page.evaluate(()=>navigator.onLine),false);
  assert.equal(await page.evaluate(async()=>(await QuadraBrowser.current()).revision),revision);
  const results=await page.evaluate(()=>{
    const p=financialForecast('Famiglia',today,forecastEnd(today,'30'));
    return [balanceBefore('bank','2027-01-01'),periodTx().length,p.events.length,
      paymentPlanStatus(state.payment_plans[0]).next.number,financeMonth(financeItems(),ui.month).loan,p.future];
  });
  assert.deepEqual(results,[250000,0,3,2,20000,400000]);
  // Simulate a suspended tab: skip weeks without firing timers, then restore the page.
  await page.locator('[data-period-mode="month"]').click();
  await page.locator('[data-month="-1"]').click();
  await page.clock.setSystemTime(new Date('2027-02-02T09:00:00+01:00'));
  assert.equal(await page.evaluate(()=>today),'2027-01-01');
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
  assert.equal(await page.evaluate(()=>today),'2027-02-02');
  await check([2026,'2026-12',4,'2027-02'],'offline resume, manual December');
  assert.equal(await page.evaluate(async()=>(await QuadraBrowser.current()).revision),revision);
  await page.evaluate(()=>location.hash='file-import');
  const file=page.locator('#bank-file');
  await file.setInputFiles({name:'prova.csv',mimeType:'text/csv',buffer:Buffer.from('Data,Importo')});
  await page.clock.setSystemTime(new Date('2027-02-03T08:30:00+01:00'));
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  assert.equal(await file.evaluate(el=>el.files[0]?.name),'prova.csv');
  await page.evaluate(()=>location.hash='overview');
  await selector.waitFor();
  assert.equal(await page.evaluate(()=>today),'2027-02-03');
  assert.deepEqual(errors,[]);
  console.log('PASS: unchanged IndexedDB, historical selection, cached startup and January forecast',results);
}finally{
  await browser?.close();
  server.close();
}
