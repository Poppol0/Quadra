// Ask the actual waiting/active worker, not a network URL which might serve a newer release.
export function readWorkerRelease(worker,{timeoutMs=2500,createChannel=()=>new MessageChannel()}={}){
  return new Promise(resolve=>{
    if(!worker){resolve(null);return;}
    let channel,timeout,done=false;
    const finish=value=>{if(done)return;done=true;clearTimeout(timeout);channel?.port1?.close();resolve(value);};
    try{
      channel=createChannel();timeout=setTimeout(()=>finish(null),timeoutMs);
      channel.port1.onmessage=e=>{
        const v=e.data;
        finish(v&&typeof v.version==='string'&&typeof v.build==='string'&&Array.isArray(v.changes)&&v.changes.length>0&&v.changes.length<=5&&v.changes.every(x=>typeof x==='string'&&x.length<=240)?v:null);
      };
      worker.postMessage({type:'QUADRA_RELEASE_NOTES'},[channel.port2]);
    }catch{finish(null);}
  });
}
// Explicit update only. Never reload another tab or clear user storage.
export function installPwaUpdates({workerUrl,scope,root,canApply=()=>true,onUnlock=()=>{},reload=()=>location.reload(),intervalMs=60000}){
  if(!('serviceWorker' in navigator))return null;
  const sw=navigator.serviceWorker;
  let registration=null,controller=sw.controller,needsReload=false,applying=false,error='',timeout=null,lastCheck=0,checking=false;
  let popup=null,announced=null,dismissed=false,notesWorker=null,notes=null,notesLoading=false;
  function available(){return needsReload||!!registration?.waiting;}
  function dismiss(){
    if(applying)return;
    dismissed=true;
    if(popup?.open){if(typeof popup.close==='function')popup.close();else popup.removeAttribute('open');}
  }
  function ensurePopup(){
    if(popup)return popup;
    popup=document.createElement('dialog');
    popup.className='quadra-update-popup';
    popup.setAttribute('data-quadra-update-popup','');
    popup.setAttribute('aria-labelledby','quadra-update-title');
    popup.innerHTML='<div class="quadra-update-copy"><h2 id="quadra-update-title">È disponibile una nuova versione di Quadra</h2><p>Premi Aggiorna ora per installarla. I tuoi dati saranno conservati.</p><section class="quadra-release-notes" aria-label="Novità dell’aggiornamento"><strong data-release-heading>Novità della versione</strong><p data-release-message></p><ul data-release-changes hidden></ul></section><p data-quadra-update-status role="status" aria-live="polite"></p></div><div class="quadra-update-actions"><button type="button" class="btn" data-quadra-update-later>Più tardi</button><button type="button" class="btn primary" data-quadra-update-button>Aggiorna ora</button></div>';
    popup.querySelector('[data-quadra-update-button]').addEventListener('click',apply);
    popup.querySelector('[data-quadra-update-later]').addEventListener('click',dismiss);
    popup.addEventListener('cancel',e=>{e.preventDefault();dismiss();});
    document.body.append(popup);return popup;
  }
  function renderNotes(container){
    const heading=container.querySelector('[data-release-heading]'),message=container.querySelector('[data-release-message]'),list=container.querySelector('[data-release-changes]');
    if(!heading)return;
    const title=notes?'Novità di Quadra '+notes.version:'Novità della versione';
    const copy=notesLoading?'Caricamento delle note…':notes?'':'Note di rilascio non disponibili per questo aggiornamento.';
    if(heading.textContent!==title)heading.textContent=title;
    if(message.textContent!==copy)message.textContent=copy;
    if(message.hidden!==!copy)message.hidden=!copy;
    const changes=notes?.changes||[],key=JSON.stringify(changes);
    if(list.dataset.notesKey!==key){
      const items=changes.map(change=>{const li=document.createElement('li');li.textContent=change;return li;});
      list.replaceChildren(...items);list.dataset.notesKey=key;
    }
    if(list.hidden!==!changes.length)list.hidden=!changes.length;
  }
  function loadNotes(worker){
    if(worker===notesWorker)return;
    notesWorker=worker;notes=null;notesLoading=!!worker;
    if(worker)void readWorkerRelease(worker).then(result=>{
      if(notesWorker!==worker)return;
      notes=result;notesLoading=false;render();
    });
  }
  function updateControls(container){
    const button=container.querySelector('[data-quadra-update-button]'),status=container.querySelector('[data-quadra-update-status]');
    const label=applying?'Aggiornamento…':'Aggiorna ora';
    if(button.disabled!==applying)button.disabled=applying;
    if(button.textContent!==label)button.textContent=label;
    const message=applying?'Attivazione della nuova versione in corso…':error;
    if(status.textContent!==message)status.textContent=message;
    const later=container.querySelector('[data-quadra-update-later]');if(later&&later.disabled!==applying)later.disabled=applying;
  }
  function render(){
    const visible=available()||applying;
    for(const slot of root.querySelectorAll('[data-quadra-update-slot]')){
      if(slot.hidden===visible)slot.hidden=!visible;
      if(!visible)continue;
      if(!slot.querySelector('[data-quadra-update-button]')){
        slot.innerHTML='<div class="quadra-update-copy"><strong>È disponibile una nuova versione di Quadra</strong><p>Installa l’ultimo aggiornamento senza perdere i tuoi dati.</p><p data-quadra-update-status role="status" aria-live="polite"></p></div><button type="button" class="btn primary" data-quadra-update-button>Aggiorna ora</button>';
        slot.querySelector('button').addEventListener('click',apply);
      }
      updateControls(slot);
    }
    if(!visible){
      announced=null;dismissed=false;loadNotes(null);if(popup?.open){if(typeof popup.close==='function')popup.close();else popup.removeAttribute('open');}return;
    }
    const candidate=registration?.waiting||controller;
    if(candidate&&candidate!==announced){announced=candidate;dismissed=false;}
    loadNotes(candidate);const dialog=ensurePopup();updateControls(dialog);renderNotes(dialog);
    if(!dismissed&&!dialog.open){
      try{if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');}
      catch(_){dialog.setAttribute('open','');}
    }
  }
  function unlock(message){
    clearTimeout(timeout);timeout=null;applying=false;root.inert=false;error=message;render();onUnlock();
  }
  function apply(){
    if(applying||!available())return;
    if(!canApply()){
      error='Salva o chiudi le finestre di modifica e attendi il completamento delle operazioni in corso. Poi premi di nuovo Aggiorna ora.';
      render();return;
    }
    error='';applying=true;render();root.inert=true;
    // The local work is already durable. Only the requesting tab reloads.
    if(needsReload&&!registration?.waiting){reload();return;}
    const waiting=registration?.waiting;
    if(!waiting){unlock('Aggiornamento non ancora pronto. Riprova.');return;}
    timeout=setTimeout(()=>unlock('Attivazione non completata. Riprova oppure chiudi e riapri Quadra.'),25000);
    try{waiting.postMessage({type:'QUADRA_ACTIVATE_UPDATE'});}
    catch(_){unlock('Aggiornamento non riuscito. Riprova.');}
  }
  sw.addEventListener('controllerchange',()=>{
    const next=sw.controller;
    if(!next||next===controller)return;
    const wasControlled=!!controller;controller=next;
    if(applying){clearTimeout(timeout);reload();return;}
    // First installation isn't an update. Other tabs can finish editing
    // and use the explicit reload action when ready.
    if(wasControlled){needsReload=true;error='';render();}
  });
  let lastSuccess=0;
  async function manualCheck(){
    if(!navigator.onLine)return {message:'Sei offline. Riprova quando sei connesso.'};
    if(!registration)return {message:'Servizio aggiornamenti non pronto. Riprova tra poco.'};
    if(checking)return {message:'Verifica già in corso. Riprova tra poco.'};
    checking=true;lastCheck=Date.now();
    try{
      await registration.update();
      lastSuccess=Date.now();
      const worker=registration.installing;
      if(worker&&!['installed','activated','redundant'].includes(worker.state)){
        await new Promise(resolve=>{
          const finish=()=>{clearTimeout(timer);worker.removeEventListener('statechange',changed);resolve();};
          const changed=()=>{if(['installed','activated','redundant'].includes(worker.state))finish();};
          const timer=setTimeout(finish,12000);worker.addEventListener('statechange',changed);changed();
        });
      }
      const result=await readWorkerRelease(registration.waiting||registration.installing||registration.active);
      if(available())dismissed=false;
      return {at:lastSuccess,version:result?.version,message:available()?'Aggiornamento pronto.':registration.installing?'Download in corso.':worker?.state==='redundant'?'Installazione non riuscita. Riprova.':result?'Nessun aggiornamento disponibile.':'Versione non verificabile. Riprova.'};
    }catch{return {message:'Verifica non riuscita. Controlla la connessione e riprova.'};}
    finally{checking=false;render();}
  }
  async function check(force=false){
    if(!registration||checking||(!force&&Date.now()-lastCheck<15000)||!navigator.onLine)return;
    checking=true;lastCheck=Date.now();
    try{await registration.update();lastSuccess=Date.now();}catch(_){}finally{checking=false;render();}
  }
  sw.register(workerUrl,{scope,updateViaCache:'none'}).then(reg=>{
    registration=reg;
    const observe=()=>{
      const worker=reg.installing;
      if(worker)worker.addEventListener('statechange',()=>{render();setTimeout(render,0);});
      render();
    };
    reg.addEventListener('updatefound',observe);observe();
    window.addEventListener('focus',()=>void check());
    window.addEventListener('online',()=>void check(true));
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void check();});
    setInterval(()=>{if(document.visibilityState==='visible')void check(true);},intervalMs);
    void check(true);
  }).catch(()=>{});
  return {render,check,manualCheck,get lastSuccess(){return lastSuccess;},get applying(){return applying;}};
}
