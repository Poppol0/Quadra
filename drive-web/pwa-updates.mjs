// Explicit update only. Never reload another tab or clear user storage.
export function installPwaUpdates({workerUrl,scope,root,canApply=()=>true,onUnlock=()=>{},reload=()=>location.reload(),intervalMs=300000}){
  if(!('serviceWorker' in navigator))return null;
  const sw=navigator.serviceWorker;
  let registration=null,controller=sw.controller,needsReload=false,applying=false,error='',timeout=null,lastCheck=0,checking=false;
  function available(){return needsReload||!!registration?.waiting;}
  function render(){
    const slot=root.querySelector('[data-quadra-update-slot]');if(!slot)return;
    const visible=available()||applying;
    if(slot.hidden===visible)slot.hidden=!visible;
    if(!visible)return;
    if(!slot.querySelector('[data-quadra-update-button]')){
      slot.innerHTML='<div class="quadra-update-copy"><strong>È disponibile una nuova versione di Quadra</strong><p>Installa l’ultimo aggiornamento senza perdere i tuoi dati.</p><p data-quadra-update-status role="status" aria-live="polite"></p></div><button type="button" class="btn primary" data-quadra-update-button>Aggiorna ora</button>';
      slot.querySelector('button').addEventListener('click',apply);
    }
    const button=slot.querySelector('[data-quadra-update-button]'),status=slot.querySelector('[data-quadra-update-status]');
    const label=applying?'Aggiornamento…':'Aggiorna ora';
    if(button.disabled!==applying)button.disabled=applying;
    if(button.textContent!==label)button.textContent=label;
    const message=applying?'Attivazione della nuova versione in corso…':error;
    if(status.textContent!==message)status.textContent=message;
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
    // and use the same safe, explicit reload button when ready.
    if(wasControlled){needsReload=true;error='';render();}
  });
  async function check(force=false){
    if(!registration||checking||(!force&&Date.now()-lastCheck<60000)||!navigator.onLine)return;
    checking=true;lastCheck=Date.now();
    try{await registration.update();}catch(_){}finally{checking=false;render();}
  }
  sw.register(workerUrl,{scope,updateViaCache:'none'}).then(reg=>{
    registration=reg;
    const observe=()=>{
      const worker=reg.installing;
      if(worker)worker.addEventListener('statechange',render);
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
