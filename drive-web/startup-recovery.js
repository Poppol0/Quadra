// Independent classic script: even an authentication timeout or a module
// load/parse failure must not leave the user with an endless spinner.
// Does not erase IndexedDB, localStorage, sessionStorage or auth credentials.
(function(){
  'use strict';
  function showRecovery(){
    var root=document.getElementById('app');
    var boot=root&&root.querySelector(':scope > .boot');
    if(!boot||boot.querySelector('[data-startup-recovery]'))return;
    var box=document.createElement('div');box.className='startup-recovery';box.setAttribute('data-startup-recovery','');
    var status=document.createElement('p');status.setAttribute('role','status');
    status.textContent='L’apertura di Quadra sta richiedendo più tempo del previsto. Le copie esistenti non vengono cancellate.';
    var retry=document.createElement('button');retry.type='button';retry.className='btn primary';retry.textContent='Riprova';
    retry.addEventListener('click',function(){location.reload();});
    var alternate=document.createElement('a');alternate.className='btn';alternate.textContent='Prova modalità di accesso alternativa';
    var url=new URL(location.href);url.searchParams.set('google',url.searchParams.get('google')==='popup'?'redirect':'popup');
    alternate.href=url.href;
    var dot=boot.querySelector('.boot-dot');if(dot)dot.hidden=true;
    box.append(status,retry,alternate);boot.append(box);
  }
  // Start without waiting for the Firebase bundle or DOMContentLoaded.
  setTimeout(showRecovery,20000);
  window.addEventListener('error',function(e){
    if(e.target&&e.target.tagName==='SCRIPT'&&/account-start\.js(?:$|\?)/.test(e.target.src||''))showRecovery();
  },true);
})();
