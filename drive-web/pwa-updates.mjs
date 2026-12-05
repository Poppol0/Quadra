// Explicit update only. Never reload another tab or clear user storage.
export function installPwaUpdates({workerUrl,scope,root,canApply=()=>true,onUnlock=()=>{},reload=()=>location.reload(),intervalMs=60000}){
  if(!('serviceWorker' in navigator))return null;
  const sw=navigator.serviceWorker;
  let registration=null,controller=sw.controller,needsReload=false,applying=false,error='',timeout=null,lastCheck=0,checking=false;
  let popup=null,announced=null,dismissed=false;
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
    popup.innerHTML='<div class="quadra-update-copy"><h2 id="quadra-update-title">È disponibile una nuova versione di Quadra</h2><p>Premi Aggiorna ora per installarla. I tuoi dati saranno conservati.</p><p data-quadra-update-status role="status" aria-live="polite"></p></div><div class="quadra-update-actions"><button type="button" class="btn" data-quadra-update-later>Più tardi</button><button type="button" class="btn primary" data-quadra-update-button>Aggiorna ora</button></div>';
    popup.querySelector('[data-quadra-update-button]').addEventListener('click',apply);
    popup.querySelector('[data-quadra-update-later]').addEventListener('click',dismiss);
    popup.addEventListener('cancel',e=>{e.preventDefault();dismiss();});
    document.body.append(popup);return popup;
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
      announced=null;dismissed=false;if(popup?.open){if(typeof popup.close==='function')popup.close();else popup.removeAttribute('open');}return;
    }
    const candidate=registration?.waiting||controller;
    if(candidate&&candidate!==announced){announced=candidate;dismissed=false;}
    const dialog=ensurePopup();updateControls(dialog);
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
  async function check(force=false){
    if(!registration||checking||(!force&&Date.now()-lastCheck<15000)||!navigator.onLine)return;
    checking=true;lastCheck=Date.now();
    try{await registration.update();}catch(_){}finally{checking=false;render();}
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
  return {render,check,get applying(){return applying;}};
}
