// Account web/PWA presentation only. Keep the standalone offline build unchanged.
export function adaptAccountUI(app){
  const replace=(a,b)=>{if(!app.includes(a))throw Error('Interfaccia Quadra non riconosciuta: '+a.slice(0,100));app=app.replace(a,()=>b);};
  replace('<span class="status-tag head-desktop">Archivio locale</span>','');
  replace('<button class="icon-btn" data-action="theme" title="Scegli tema">${icon(\'palette\',17)}</button>','');
  replace('${infoStrip()}','');
  replace("pageHead('I tuoi conti, in ordine','Un quadro semplice di entrate, uscite e scadenze.',monthPicker())}\u0024{selectOwner()}","pageHead('I tuoi conti, in ordine','Un quadro semplice di entrate, uscite e scadenze.',monthPicker())}<aside class=\"quadra-home-update\" data-quadra-update-slot hidden></aside>\u0024{selectOwner()}");
  const banner=/^function infoStrip\(\)\{[^\n]*\}\n/m;
  if(!banner.test(app))throw Error('Barra informativa non riconosciuta');
  app=app.replace(banner,'');
  const sideFooter=/<div class="side-footer">[^<]*(?:<br>[^<]*)?<\/div>/;
  if(!sideFooter.test(app))throw Error('Nota laterale non riconosciuta');
  app=app.replace(sideFooter,'');
  const overview="{id:'overview',label:'Panoramica',icon:'layout-dashboard'}";
  if(app.split(overview).length!==3)throw Error('Navigazioni Panoramica non riconosciute');
  app=app.replaceAll(overview,"{id:'overview',label:'Panoramica',icon:'home'}");
  replace("const THEME_NAMES={dark:'Verde notte (originale)',light:'Chiaro originale',oat:'Oat Milk · Forest Green · Tomato Red',midnight:'Midnight Black · Electric Blue · Sunset Orange'};","const THEME_NAMES={dark:'Night green',light:'Bright Light',oat:'Oat Milk',midnight:'Midnight black'};");
  replace("['dark','Verde notte',","['dark',THEME_NAMES.dark,");
  replace("['light','Chiaro originale',","['light',THEME_NAMES.light,");
  replace("['oat','Oat Milk · Forest Green · Tomato Red',","['oat',THEME_NAMES.oat,");
  replace("['midnight','Midnight Black · Electric Blue · Sunset Orange',","['midnight',THEME_NAMES.midnight,");
  replace('Oat Milk, Forest Green e Tomato Red, oppure Midnight Black, Electric Blue e Sunset Orange.','Night green, Bright Light, Oat Milk e Midnight black.');
  replace('<div class="grid two-col section-spacer settings-final-row"><article class="card">','<article class="card section-spacer settings-final-row">');
  replace('${renderStorageSettings()}</div>`;}', '`,ui.theme,THEME_NAMES);}');
  replace('const groupRows=[...groups].map(([group,items],i)=>`<details class="cat-group" ${i===0?\'open\':\'\'}>',
    'const expanded=new Set($$(\'#category-group-list .cat-group[open]\').map(el=>el.dataset.categoryGroup));\n  const groupRows=[...groups].map(([group,items])=>`<details class="cat-group" data-category-group="${esc(group)}"${expanded.has(group)?\' open\':\'\'}>');
  replace('Organizza categorie, notifiche, archivi e preferenze.','Gestisci il profilo, i dati e le preferenze di Quadra.');
  // Keep the original desktop renderer intact. Only the account build installs this layout.
  replace('function renderSettings(){return `','function renderSettings(){return window.QuadraSettings(`');
  // Keep the full-width import route addressable without listing it in either menu.
  replace("  {id:'family',label:'Famiglia',icon:'users'},\n","");
  replace("  {id:'accounts',label:","  {id:'family',label:'Famiglia',icon:'users'},\n  {id:'accounts',label:");
  replace("pages:['movements','accounts','recurring']","pages:['movements','family','accounts','recurring']");
  replace(" {id:'tools',label:'Strumenti',pages:['family','file-import']},\n","");
  replace("  {id:'file-import',label:'Importa Excel / CSV',icon:'upload'}\n];","];\nconst ROUTES=[...PAGES,{id:'file-import',label:'Importa Excel / CSV',icon:'upload'}];");
  replace("!PAGES.some(x=>x.id===ui.page)","!ROUTES.some(x=>x.id===ui.page)");
  replace("!PAGES.some(p=>p.id===ui.page)","!ROUTES.some(p=>p.id===ui.page)");
  replace("const page=PAGES.find(p=>p.id===ui.page)","const page=ROUTES.find(p=>p.id===ui.page)");
  replace("settings:'preferenze tema backup google calendar'","settings:'preferenze tema backup google calendar importazione esportazione importa excel csv estratto bancario'");
  replace("case 'file-import':return renderImportPage();","case 'file-import':return '<button type=\"button\" class=\"btn ghost sm\" data-nav=\"settings\" data-settings-transfer>← Importazione e Esportazione</button>'+renderImportPage();");
  return app;
}
