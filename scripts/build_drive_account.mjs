import {execFileSync} from 'node:child_process';
import {readFile,writeFile,copyFile,readdir,cp,rm,rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {adaptAccountAssets,makeWorker,configFromEnv,releaseNotes} from './drive_account_assets.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const beta=process.argv.includes('--beta'),release=process.argv.includes('--release'),prefix=beta?'/beta':'';
if(beta&&release)throw Error('Scegli una sola modalità di build.');
const web=resolve(root,'dist/web'),out=beta?resolve(web,'beta'):web;
const {firebase,drive}=configFromEnv(process.env);
const notes=releaseNotes(JSON.parse(await readFile(resolve(root,'drive-web/release-notes.json'),'utf8')));
execFileSync(process.execPath,[resolve(root,'scripts/build_target.mjs'),'web'],{stdio:'inherit'});
if(beta){const stage=resolve(root,'dist/account-stage');await rm(stage,{recursive:true,force:true});await cp(web,stage,{recursive:true});await rename(stage,out);}
const read=n=>readFile(resolve(out,n),'utf8'),write=(n,s)=>writeFile(resolve(out,n),s);
const result=adaptAccountAssets({html:await read('index.html'),runtime:await read('browser-runtime.js'),app:await read('app.js'),notifications:await read('notifications.js'),manifest:await read('manifest.webmanifest')},firebase,prefix);
await Promise.all([write('index.html',result.html),write('browser-runtime.js',result.runtime),write('app.js',result.app),write('notifications.js',result.notifications),write('manifest.webmanifest',result.manifest),copyFile(resolve(root,'drive-web/account.css'),resolve(out,'account.css')),copyFile(resolve(root,'drive-web/startup-recovery.js'),resolve(out,'startup-recovery.js'))]);
const esbuild=await import(new URL('../drive-web/node_modules/esbuild/lib/main.js',import.meta.url));
await esbuild.build({entryPoints:[resolve(root,'drive-web/start.mjs')],bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:resolve(out,'account-start.js'),define:{__QUADRA_FIREBASE__:JSON.stringify(firebase),__QUADRA_DRIVE__:JSON.stringify(drive),__QUADRA_SCRIPTS__:JSON.stringify(result.scripts),__QUADRA_PATH__:JSON.stringify(prefix),__QUADRA_RELEASE__:JSON.stringify(release)},minify:true,legalComments:'eof'});
const shell=['/','/index.html',...(await readdir(out)).filter(n=>n!=='sw.js'&&/\.(js|css|json|png|svg|webmanifest)$/.test(n)&&n!=='index.html').map(n=>'/'+n),'/vendor/fflate.js','/vendor/xlsx.js'];
const hash=createHash('sha256');hash.update(JSON.stringify(notes));for(const path of shell.filter(p=>p!=='/'))hash.update(await readFile(resolve(out,'.'+path)));
await write('sw.js',makeWorker(shell.map(p=>prefix+p),hash.digest('hex').slice(0,20),prefix,notes));
if(beta){const html=await readFile(resolve(web,'index.html'),'utf8');if(html.includes('account-start.js'))throw new Error('La versione stabile non deve essere sostituita');}
await cp(resolve(root,'drive-web/public-info'),resolve(web,'informazioni'),{recursive:true});
console.log('Quadra Account + Drive: '+(beta?'beta isolata in dist/web/beta; versione stabile invariata.':release?'release Quadra '+notes.version+' in dist/web.':'build in dist/web. Non pubblicare prima del collaudo reale.'));
