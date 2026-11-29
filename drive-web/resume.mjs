// Never create an empty archive while checking for a saved copy.
export async function cachedArchiveExists(dbFactory,namespace){
  const name='quadra-account-'+namespace;
  if(typeof dbFactory.databases==='function'){
    try{if(!(await dbFactory.databases()).some(d=>d.name===name))return false;}catch(_){/* Safari/private browsing may restrict enumeration. */}
  }
  return new Promise((resolve,reject)=>{
    const req=dbFactory.open(name);
    let created=false,settled=false;
    const finish=(value,error)=>{if(settled)return;settled=true;error?reject(error):resolve(value);};
    req.onupgradeneeded=()=>{created=true;req.transaction.abort();};
    req.onblocked=()=>finish(false);
    req.onerror=()=>created?finish(false):finish(false,req.error);
    req.onsuccess=()=>{
      const db=req.result;
      if(settled||!db.objectStoreNames.contains('workspace')){db.close();finish(false);return;}
      try{
        const tx=db.transaction('workspace','readonly'),r=tx.objectStore('workspace').get('current');
        let found=false;
        r.onsuccess=()=>{const value=r.result;found=!!(value&&Number.isSafeInteger(value.revision)&&value.revision>=0&&value.state&&value.documents);};
        tx.oncomplete=()=>{db.close();finish(found);};
        tx.onabort=()=>{db.close();finish(false,tx.error||new Error('Lettura archivio interrotta'));};
        tx.onerror=()=>{db.close();finish(false,tx.error||new Error('Lettura archivio non riuscita'));};
      }catch(error){db.close();finish(false,error);}
    };
  });
}
export function drivePrompt(settings){
  return settings?.account&&settings.accountEmail?{prompt:'',login_hint:settings.accountEmail}:{prompt:'select_account'};
}
export function driveButton(connected){return connected?'Sincronizza':'Collega Drive';}
