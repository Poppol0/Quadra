// Test-only Google Drive substitute; never contact an actual Google account.
import {createHash} from 'node:crypto';
const folderMime='application/vnd.google-apps.folder';
const checksum=b=>createHash('sha256').update(b).digest('hex');
const ownerId=email=>'permission-'+email.split('@')[0];
export class MockDrive{
  files=new Map();uploads=new Map();seq=0;nextShareError=null;nextDeleteError=null;
  nextId(){return 'file-'+(++this.seq);}
  permission(email,role){return {id:ownerId(email),type:'user',role,emailAddress:email};}
  access(file,email){return !!file&&!file.trashed&&(file.owner===email||file.permissions.some(p=>p.emailAddress===email)||file.parents.some(id=>this.access(this.files.get(id),email)));}
  info(file,email){return {id:file.id,name:file.name,mimeType:file.mimeType,parents:file.parents,ownedByMe:file.owner===email,trashed:!!file.trashed,size:String(file.bytes.length),sha256Checksum:checksum(file.bytes),appProperties:file.appProperties||{},version:'1',capabilities:{canAddChildren:file.mimeType===folderMime&&this.access(file,email),canDownload:true,canShare:file.owner===email,canTrash:file.owner===email}};}
  create(meta,email,bytes=Buffer.alloc(0)){
    const id=meta.id||this.nextId();
    if(this.files.has(id))throw Error('duplicate fixture id');
    const file={...meta,id,owner:email,parents:meta.parents||[],permissions:[this.permission(email,'owner')],bytes};
    this.files.set(id,file);return file;
  }
  async route(route){
    const req=route.request(),u=new URL(req.url()),method=req.method();
    const cors={'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,PUT,PATCH,DELETE,OPTIONS','access-control-allow-headers':'*','access-control-expose-headers':'Location'};
    const reply=(status,data,headers={})=>route.fulfill({status,headers:{...cors,...headers},body:Buffer.isBuffer(data)?data:JSON.stringify(data??{})});
    if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const email=(req.headers().authorization||'').replace(/^Bearer mock:/,'');
    if(!['owner@example.test','member@example.test'].includes(email))return reply(401,{error:'test token missing'});
    const p=u.pathname.replace(/^\/drive\/v3\//,'');
    const json=()=>req.postDataJSON();
    if(p==='about')return reply(200,{user:{permissionId:ownerId(email),emailAddress:email},storageQuota:{usage:'850',limit:'1000'}});
    if(p==='files/generateIds')return reply(200,{ids:[this.nextId()]});
    if(u.pathname==='/upload/drive/v3/files'&&method==='POST'){
      const meta=json(),parent=this.files.get(meta.parents?.[0]);
      if(!this.access(parent,email))return reply(403,{error:'parent not authorized'});
      if(this.files.has(meta.id))return reply(409,{error:'already exists'});
      const upload='upload-'+(++this.seq);this.uploads.set(upload,{meta,email});
      return reply(200,{}, {location:'https://www.googleapis.com/mock-upload/'+upload});
    }
    if(u.pathname.startsWith('/mock-upload/')&&method==='PUT'){
      const session=this.uploads.get(u.pathname.split('/').pop());if(!session||session.email!==email)return reply(404,{});
      if(this.files.has(session.meta.id))return reply(409,{});
      const file=this.create(session.meta,email,req.postDataBuffer()||Buffer.alloc(0));
      return reply(200,this.info(file,email));
    }
    if(p==='files'&&method==='POST'){
      const meta=json();return reply(200,this.info(this.create(meta,email),email));
    }
    if(p==='files'&&method==='GET'){
      const q=u.searchParams.get('q')||'',parent=q.match(/'([^']+)' in parents/)?.[1];
      const files=[...this.files.values()].filter(f=>this.access(f,email)&&(!parent||f.parents.includes(parent))&&(!q.includes('quadraCloudBackup')||f.appProperties?.quadraCloudBackup==='v1'));
      return reply(200,{files:files.map(f=>this.info(f,email)),incompleteSearch:false});
    }
    const parts=p.split('/');
    if(parts[0]!=='files'||!parts[1])return reply(404,{error:'unsupported fixture path'});
    const file=this.files.get(parts[1]);if(!this.access(file,email))return reply(404,{error:'not authorized'});
    if(parts[2]==='permissions'){
      if(method==='GET')return reply(200,{permissions:file.permissions});
      if(file.owner!==email)return reply(403,{});
      if(method==='POST'){if(this.nextShareError){const reason=this.nextShareError;this.nextShareError=null;return reply(403,{error:{errors:[{reason,message:'private fixture detail'}]}});}const v=json();const perm=this.permission(v.emailAddress,v.role);file.permissions.push(perm);return reply(200,perm);}
      const perm=file.permissions.find(p=>p.id===parts[3]);
      if(!perm)return reply(404,{});
      if(method==='DELETE'){if(this.nextDeleteError){const reason=this.nextDeleteError;this.nextDeleteError=null;return reply(403,{error:{errors:[{reason}]}});}file.permissions=file.permissions.filter(p=>p!==perm);return route.fulfill({status:204,headers:cors});}
      if(method==='PATCH'){perm.role=json().role;return reply(200,perm);}
    }
    if(method==='GET'&&u.searchParams.get('alt')==='media')return reply(200,file.bytes,{'content-type':file.mimeType});
    if(method==='GET')return reply(200,this.info(file,email));
    if(method==='PATCH'&&file.owner===email){Object.assign(file,json());return reply(200,this.info(file,email));}
    return reply(403,{error:'unsupported fixture operation'});
  }
}
