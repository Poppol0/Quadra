'use strict';
// Local-only runtime shared by the native Android package and optional web mode.
(() => {
  const native=()=>window.Capacitor?.isNativePlatform?.()===true;
  const plugins=()=>window.Capacitor?.Plugins;
  async function exportBlob(blob,name) {
    const filename=String(name||'Quadra_backup.zip').replace(/[^A-Za-z0-9_.-]/g,'_').slice(0,120);
    if(!native()){
      const url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);return;
    }
    const p=plugins();
    if(!p?.Filesystem||!p?.Share)throw new Error('Condivisione Android non disponibile');
    const base64=await new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onerror=()=>reject(reader.error);
      reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.readAsDataURL(blob);
    });
    const path='quadra-export-'+crypto.randomUUID()+'/'+filename;
    const file=await p.Filesystem.writeFile({path,directory:'CACHE',data:base64,recursive:true});
    await p.Share.share({title:'Esporta da Quadra',files:[file.uri],dialogTitle:'Salva o condividi una copia'});
  }
  window.QuadraExport=exportBlob;
  window.QuadraDrive={startup:async()=>{},controls:()=>''};
  window.QuadraIphoneBackup={show(){},changed(){}};
  window.QuadraLocalFolder={
    persist:async()=>{},
    controls:()=>'<article class="card"><h2>Archivio locale</h2><p>Le registrazioni sono salvate sul dispositivo. Esporta periodicamente un ZIP fuori dall’app: disinstallare Quadra o cancellarne i dati elimina l’archivio interno.</p><div class="backup-actions"><button class="btn primary" data-action="export-zip">Esporta backup ZIP</button><button class="btn" data-recovery-local>Copie di recupero</button></div></article>'
  };
  document.addEventListener('click',async event=>{
    const anchor=event.target.closest('a');
    // Native WebView cannot be assumed to handle blob downloads.
    if(native()&&anchor&&(anchor.hasAttribute('download')||anchor.href.startsWith('blob:'))&&anchor.href.startsWith('blob:')){
      event.preventDefault();
      try{await exportBlob(await (await fetch(anchor.href)).blob(),anchor.download||anchor.title||'Quadra_documento');}
      catch(err){toast(err.message,true);}
    }
    if(!event.target.closest('[data-recovery-local]'))return;
    const modal=document.createElement('div');modal.className='modal-backdrop';
    modal.innerHTML='<div class="modal modal-wide" role="dialog" aria-modal="true" aria-label="Copie di recupero"><div class="modal-head"><h2>Copie di recupero</h2><button type="button" class="btn" data-recovery-close>Chiudi</button></div><p>'+(window.QuadraCloudPilot?'Esporta le copie locali disponibili. Il ripristino diretto nello spazio familiare cloud non è disponibile.':'Esporta una copia e verifica i dati prima del ripristino nelle Impostazioni.')+'</p><div data-recovery-items></div></div>';
    modal.querySelector('[data-recovery-close]').onclick=()=>modal.remove();document.body.append(modal);
    const list=modal.querySelector('[data-recovery-items]');
    try{
      const keys=await QuadraBrowser.recoveryKeys();
      if(!keys.length)list.textContent='Nessuna copia di recupero.';
      for(const key of keys){
        const row=document.createElement('div'),label=document.createElement('p'),button=document.createElement('button');
        label.textContent=key;button.className='btn';button.textContent='Esporta ZIP';
        button.onclick=async()=>{try{await exportBlob(await QuadraBrowser.recoveryBlob(key),'Quadra_recupero.zip');}catch(err){toast(err.message,true);}};
        row.append(label,button);list.append(row);
      }
    }catch(err){list.textContent=err.message;}
  });
})();
