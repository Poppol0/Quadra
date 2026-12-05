import {isId,isHash,PROTOCOL,ROLLING_PROTOCOL,ROLLING_NAME,parseGraph} from './model.mjs';
import {drivePrompt} from './resume.mjs';
const API='https://www.googleapis.com/drive/v3/';
const MAX=200*1024*1024;
const fields='id,name,mimeType,parents,version,headRevisionId,sha256Checksum,trashed,size,appProperties,capabilities(canAddChildren,canDownload)';
const folderMime='application/vnd.google-apps.folder';
const scope='https://www.googleapis.com/auth/drive.file';
function loadScript(src,ready){
  if(ready())return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const s=document.createElement('script');s.src=src;s.async=true;
    const timer=setTimeout(()=>{s.remove();reject(new Error('Tempo scaduto caricando Google'));},20000);
    s.onload=()=>{clearTimeout(timer);ready()?resolve():reject(new Error('Servizio Google non disponibile'));};
    s.onerror=()=>{clearTimeout(timer);s.remove();reject(new Error('Impossibile caricare il servizio Google'));};
    document.head.append(s);
  });
}
export class Drive {
  constructor(config){this.config=config;this.token=null;this.expires=0;this.ready=false;this.tokenReady=false;this.tokenPreparation=null;this.generation=0;}
  async prepareToken(){
    if(this.tokenReady)return;
    if(!this.tokenPreparation)this.tokenPreparation=loadScript('https://accounts.google.com/gsi/client',()=>!!window.google?.accounts?.oauth2).then(()=>{this.tokenReady=true;}).finally(()=>{this.tokenPreparation=null;});
    await this.tokenPreparation;
  }
  async prepare(){
    if(this.ready)return;
    await Promise.all([this.prepareToken(),loadScript('https://apis.google.com/js/api.js',()=>!!window.gapi)]);
    await new Promise((resolve,reject)=>gapi.load('picker',{callback:resolve,onerror:()=>reject(new Error('Picker non disponibile')),timeout:15000,ontimeout:()=>reject(new Error('Picker non disponibile'))}));
    this.ready=true;
  }
  valid(){return !!this.token&&Date.now()<this.expires;}
  clear(){this.generation++;this.token=null;this.expires=0;this.identity=null;this.onClear?.();}
  async authorize({settings=null,guard=()=>true}={}){
    if(!this.tokenReady)throw new Error('Carica i servizi Google prima di collegare Drive.');
    const generation=this.generation;
    const check=()=>{if(generation!==this.generation||!guard())throw Error('Sessione terminata');};
    check();
    if(!this.valid()){
      const result=await new Promise((resolve,reject)=>{
        const client=google.accounts.oauth2.initTokenClient({client_id:this.config.clientId,scope,include_granted_scopes:false,
          callback:r=>r.error||!r.access_token?reject(new Error('Autorizzazione Drive non riuscita: '+(r.error||'token assente'))):resolve(r),
          error_callback:()=>reject(new Error('Finestra Google chiusa o bloccata'))});
        client.requestAccessToken(drivePrompt(settings));
      });
      check();
      if(!google.accounts.oauth2.hasGrantedAllScopes(result,scope))throw new Error('Autorizzazione Drive non concessa');
      this.token=result.access_token;this.expires=Date.now()+Number(result.expires_in||0)*1000-60000;
    }
    return this.identify(settings,guard,generation);
  }
  async identify(settings,guard=()=>true,generation=this.generation){
    try{
      if(generation!==this.generation||!guard())throw Error('Sessione terminata');
      const user=(await this.json('about?fields=user(permissionId,emailAddress,displayName)',{signal:AbortSignal.timeout(8000)})).user;
      if(generation!==this.generation||!guard())throw Error('Sessione terminata');
      if(!user?.permissionId)throw new Error('Impossibile identificare l’account Drive');
      if(settings?.account&&user.permissionId!==settings.account)throw Error('Account Drive diverso da quello associato. Ricollega l’account corretto.');
      this.identity=user;return user;
    }catch(error){if(generation===this.generation)this.clear();throw error;}
  }
  async restore(record,settings,guard=()=>true){
    if(!guard()||!record||record.account!==settings?.account||!record.token||record.expires<=Date.now())return false;
    // Only a successful Drive about() check may mark a restored token connected.
    const generation=++this.generation;
    this.token=record.token;this.expires=record.expires;this.identity=null;
    try{await this.identify(settings,guard,generation);return true;}
    catch(_){return false;}
  }
  async request(path,opts={}){
    if(!this.valid())throw new Error('Collega nuovamente Google Drive');
    const u=new URL(path,API);
    if(u.origin!=='https://www.googleapis.com')throw new Error('Destinazione Drive non valida');
    const headers=new Headers(opts.headers);headers.set('Authorization','Bearer '+this.token);
    const response=await fetch(u.href,{...opts,headers,credentials:'omit',cache:'no-store',redirect:'error',signal:opts.signal||AbortSignal.timeout(120000)});
    if(response.status===401){this.clear();throw new Error('Autorizzazione Drive scaduta. Ricollega Google Drive.');}
    if(!response.ok){const e=new Error('Google Drive: richiesta non riuscita ('+response.status+'). Controlla autorizzazioni, quota e connessione.');e.status=response.status;throw e;}
    return response;
  }
  async json(path,opts){return (await this.request(path,opts)).json();}
  async file(id){
    if(!isId(id))throw new Error('ID Drive non valido');
    return this.json('files/'+encodeURIComponent(id)+'?fields='+encodeURIComponent(fields));
  }
  async folder(id){
    const f=await this.file(id);
    if(f.trashed||f.mimeType!==folderMime||f.capabilities?.canAddChildren!==true)throw new Error('Scegli una cartella accessibile in scrittura nel tuo Drive.');
    return {id:f.id,name:f.name};
  }
  async pick(kind='folder'){
    if(!this.valid())throw new Error('Collega prima Drive');
    const picker=google.picker;
    const view=new picker.DocsView(picker.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(kind==='folder').setMode(picker.DocsViewMode.LIST);
    if(kind==='folder')view.setMimeTypes(folderMime);
    else if(kind==='cloud-file')view.setMimeTypes('application/octet-stream');
    else view.setMimeTypes('application/zip,application/x-zip-compressed,application/octet-stream');
    const generation=this.generation;
    const id=await new Promise((resolve,reject)=>{
      let instance,timer,settled=false;
      const finish=(value,error)=>{
        if(settled)return;settled=true;clearTimeout(timer);
        try{instance?.setVisible(false);instance?.dispose();}catch(_){}
        if(error)reject(error);else resolve(value);
      };
      try{
        instance=new picker.PickerBuilder().setDeveloperKey(this.config.apiKey).setAppId(this.config.appId)
          .setOAuthToken(this.token).setOrigin(location.origin).addView(view)
          .setTitle(kind==='folder'?'Scegli la cartella Quadra':kind==='cloud-file'?'Autorizza il documento Quadra':'Scegli un archivio ZIP')
          .setCallback(r=>{
            if(generation!==this.generation){finish(null,Error('Sessione terminata'));return;}
            if(r.action===picker.Action.CANCEL)finish(null);
            else if(r.action==='error'||(picker.Action.ERROR&&r.action===picker.Action.ERROR))finish(null,Error('Selettore Google Drive non disponibile. Verifica la chiave API di Google Picker, i siti autorizzati (anche docs.google.com) e le API abilitate.'));
            else if(r.action===picker.Action.PICKED){const id=r.docs?.[0]?.id;isId(id)?finish(id):finish(null,Error('Selezione non valida'));}
          }).build();
        timer=setTimeout(()=>finish(null,Error('Tempo scaduto nel selettore Google Drive. Riprova il collegamento.')),180000);
        instance.setVisible(true);
      }catch(error){finish(null,error);}
    });
    if(generation!==this.generation)throw Error('Sessione terminata');
    if(!id)return null;
    return kind==='folder'?this.folder(id):this.file(id);
  }
  async createFolder(name){
    const f=await this.json('files?fields=id',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,mimeType:folderMime})});
    return this.folder(f.id);
  }
  async findFolders(name){
    if(!['Quadra - Dati','Quadra - Backup'].includes(name))throw Error('Nome cartella non valido');
    const result=[];let page;
    do{
      const q=new URLSearchParams({q:"trashed = false and mimeType = '"+folderMime+"' and name = '"+name+"'",fields:'nextPageToken,incompleteSearch,files(id,name,mimeType,trashed,capabilities(canAddChildren))',pageSize:'100'});
      if(page)q.set('pageToken',page);
      const list=await this.json('files?'+q);
      if(list.incompleteSearch)throw Error('Ricerca Drive incompleta');
      result.push(...(list.files||[]));
      if(result.length>100||result.some(f=>!isId(f.id)||f.name!==name||f.trashed||f.mimeType!==folderMime))throw Error('Risultati cartelle non validi o ambigui');
      page=list.nextPageToken;
    }while(page);
    return result;
  }
  async graph(folder){
    await this.folder(folder);
    const files=[];let page;
    do{
      const q=new URLSearchParams({q:"'"+folder+"' in parents and trashed = false",fields:'nextPageToken,incompleteSearch,files('+fields+')',pageSize:'1000'});
      if(page)q.set('pageToken',page);
      const list=await this.json('files?'+q);
      if(list.incompleteSearch)throw new Error('Ricerca Drive incompleta. Nessun archivio modificato.');
      files.push(...(list.files||[]));page=list.nextPageToken;
      if(files.length>10000)throw new Error('Troppe revisioni: serve una verifica manuale della cartella.');
    }while(page);
    return parseGraph(files,folder);
  }
  async download(file){
    const before=await this.file(file.id);
    if(before.trashed||String(before.version)!==String(file.version)||Number(before.size)>MAX||before.capabilities?.canDownload===false)throw new Error('Archivio Drive cambiato o non scaricabile');
    const blob=await (await this.request('files/'+encodeURIComponent(file.id)+'?alt=media')).blob();
    if(blob.size>MAX||!blob.size)throw new Error('Archivio oltre i limiti consentiti');
    const after=await this.file(file.id);
    if(String(after.version)!==String(before.version))throw new Error('Archivio modificato durante il download');
    return blob;
  }
  // Drive version also changes when only metadata changes. Backups are
  // independent immutable ZIPs, so verify the exact uploaded bytes and content.
  async downloadBackup(expected, digest=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('')){
    if(!isId(expected.id)||!isId(expected.folder)||!isHash(expected.hash)||!isHash(expected.zipHash)||!Number.isSafeInteger(expected.size)||expected.size<1||expected.size>MAX||typeof expected.name!=='string')throw Error('Metadati backup non validi');
    const check=f=>{
      if(f.id!==expected.id||f.name!==expected.name||f.trashed||!f.parents?.includes(expected.folder)||f.mimeType!=='application/zip'||Number(f.size)!==expected.size||f.capabilities?.canDownload===false||f.appProperties?.quadraBackup!=='v1'||f.appProperties?.quadraHash!==expected.hash)throw Error('Il backup Drive non corrisponde al file caricato');
      if(f.sha256Checksum&&f.sha256Checksum.toLowerCase()!==expected.zipHash)throw Error('Contenuto del backup Drive modificato');
    };
    for(let attempt=0;attempt<3;attempt++){
      const before=await this.file(expected.id);check(before);
      const blob=await (await this.request('files/'+encodeURIComponent(expected.id)+'?alt=media')).blob();
      if(blob.size!==expected.size||await digest(blob)!==expected.zipHash)throw Error('Contenuto del backup Drive non corrispondente allo ZIP originale');
      const after=await this.file(expected.id);check(after);
      // Prefer server checksum or content revision, then fall back to a
      // stable general file version. Never ignore evidence of changed content.
      if(before.headRevisionId&&after.headRevisionId&&before.headRevisionId!==after.headRevisionId&&!(before.sha256Checksum&&after.sha256Checksum))throw Error('Revisione del contenuto del backup cambiata');
      if((before.sha256Checksum&&after.sha256Checksum)||(before.headRevisionId&&before.headRevisionId===after.headRevisionId)||(before.version&&String(before.version)===String(after.version)))return blob;
    }
    throw Error('Backup caricato ma verifica non conclusa: metadati Drive in aggiornamento. Riprova senza creare un’altra copia.');
  }
  async upload(folder,name,blob,appProperties={},existing=null){
    if(!blob.size||blob.size>MAX)throw new Error('ZIP oltre 200 MB: esporta e gestisci manualmente');
    await this.folder(folder);
    if(existing!==null&&!isId(existing))throw Error('ID archivio non valido');
    const metadata={name,mimeType:'application/zip',appProperties,...(existing?{}:{parents:[folder]})};
    const r=await this.request('https://www.googleapis.com/upload/drive/v3/files'+(existing?'/'+encodeURIComponent(existing):'')+'?uploadType=resumable&keepRevisionForever=false&fields='+encodeURIComponent(fields),{
      method:existing?'PATCH':'POST',headers:{'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':'application/zip','X-Upload-Content-Length':String(blob.size)},body:JSON.stringify(metadata)});
    const url=r.headers.get('Location');
    if(!url||new URL(url).origin!=='https://www.googleapis.com')throw new Error('Sessione di caricamento Drive non disponibile');
    const result=await (await this.request(url,{method:'PUT',headers:{'Content-Type':'application/zip'},body:blob})).json();
    if(!isId(result.id)||(existing&&result.id!==existing)||!result.version||!result.parents?.includes(folder)||Number(result.size)!==blob.size)throw new Error('Caricamento non confermato: controlla le revisioni prima di riprovare');
    return result;
  }
  async nextFileId(){
    const r=await this.json('files/generateIds?count=1&space=drive&type=files');
    const id=r.ids?.[0];if(!isId(id))throw Error('Google Drive non ha restituito un ID valido');return id;
  }
  rollingProperties(hash,lock,origin,originVersion){
    if(!isHash(hash)||!isId(lock))throw Error('Metadati sincronizzazione non validi');
    return {quadraProtocol:ROLLING_PROTOCOL,quadraHash:hash,quadraLock:lock,quadraOrigin:origin||'',quadraOriginVersion:String(originVersion||'0')};
  }
  async createRolling(folder,blob,hash,origin=null,guard=()=>true){
    const next=await this.nextFileId();
    if(!guard())throw Error('Sessione terminata');
    const before=await this.graph(folder);
    if(before.heads.length!==(origin?1:0)||(origin&&(before.rolling||before.heads[0].id!==origin.id||String(before.heads[0].version)!==String(origin.version))))return null;
    if(!guard())throw Error('Sessione terminata');
    return this.upload(folder,ROLLING_NAME,blob,this.rollingProperties(hash,next,origin?.id,origin?.version));
  }
  async releaseRollingLock(lock,folder,archive){
    // Delete only our own empty coordination marker, never archive ZIPs.
    try{
      const f=await this.file(lock.id);
      if(f.id!==lock.id||f.name!=='Quadra-sync-lock'||!f.parents?.includes(folder)||f.appProperties?.quadraWriteLock!==archive||String(f.version)!==String(lock.version)||f.trashed||f.mimeType!=='application/octet-stream'||Number(f.size||0)!==0)return;
      await this.request('files/'+encodeURIComponent(f.id),{method:'DELETE'});
    }catch(_){/* A leftover empty marker does not invalidate a verified archive. */}
  }
  async updateRolling(folder,head,blob,hash,guard=()=>true){
    if(!head?.rolling||!isId(head.lockId)||!isId(head.id)||head.lockId===head.id)throw Error('Archivio corrente non valido');
    const next=await this.nextFileId();
    if(next===head.id||next===head.lockId)throw Error('ID sincronizzazione duplicato');
    if(!guard())throw Error('Sessione terminata');
    let lock;
    // All writers of the same current generation use exactly the same
    // pre-generated Drive file ID. Drive rejects a second create with 409.
    try{
      lock=await this.json('files?fields='+encodeURIComponent(fields),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:head.lockId,name:'Quadra-sync-lock',parents:[folder],mimeType:'application/octet-stream',appProperties:{quadraWriteLock:head.id}})});
    }catch(e){if(e.status===409)return null;throw e;}
    if(lock.id!==head.lockId||!lock.version)throw Error('Blocco scrittura non verificabile');
    let uploadStarted=false,committed=false;
    try{
      const current=await this.file(head.id);
      const p=current.appProperties||{};
      if(current.trashed||!current.parents?.includes(folder)||current.name!==ROLLING_NAME||String(current.version)!==String(head.version)||p.quadraProtocol!==ROLLING_PROTOCOL||p.quadraLock!==head.lockId||p.quadraHash!==head.hash)return null;
      // Detect an old client appending a legacy revision before writing.
      const graph=await this.graph(folder);
      if(!graph.rolling||graph.heads[0].id!==head.id||String(graph.heads[0].version)!==String(head.version))return null;
      if(!guard())throw Error('Sessione terminata');
      uploadStarted=true;
      const result=await this.upload(folder,ROLLING_NAME,blob,this.rollingProperties(hash,next,head.origin,head.originVersion),head.id);
      if(result.appProperties?.quadraHash!==hash||result.appProperties?.quadraLock!==next)throw Error('Aggiornamento Drive non confermato: conserva le copie locali.');
      committed=true;
      return result;
    }finally{
      // If an upload outcome is ambiguous, do not release the generation
      // lock: a delayed upload must never race a new writer. Recovery is manual.
      if(!uploadStarted||committed)await this.releaseRollingLock(lock,folder,head.id);
    }
  }
  publish(folder,blob,hash,parent,operation,second=null){
    const props={quadraProtocol:PROTOCOL,quadraHash:hash,quadraParent:parent?.id||'',quadraParentVersion:String(parent?.version||'0')};
    if(second){if(!parent||!isId(second.id)||second.id===parent.id||!/^\d+$/.test(String(second.version)))throw Error('Secondo predecessore non valido');props.quadraMergeParent=second.id;props.quadraMergeVersion=String(second.version);}
    return this.upload(folder,'Quadra-revisione-'+operation+'.zip',blob,props);
  }
  backup(folder,blob,hash){
    const name='Quadra_backup_'+new Date().toISOString().replace(/[:.]/g,'-')+'_'+crypto.randomUUID()+'.zip';
    return this.upload(folder,name,blob,{quadraBackup:'v1',quadraHash:hash});
  }
}
