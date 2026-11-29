const reserved=new Set(['famiglia','non attribuito']);
const key=s=>s.toLocaleLowerCase('it');
export function needsFamily(state){return !Array.isArray(state?.members)||!state.members.some(m=>m.active!==false);}
export function makeMembers(state,names,uuid=()=>crypto.randomUUID()){
  const previous=Array.isArray(state.members)?state.members:[];
  if(!needsFamily(state))return previous;
  if(!Array.isArray(names)||!names.length)throw Error('Inserisci almeno un componente della famiglia.');
  const used=new Set(previous.map(m=>key(m.name)));
  if(previous.length+names.length>30)throw Error('Massimo 30 componenti, inclusi quelli archiviati.');
  const added=names.map(raw=>{
    const name=String(raw??'').trim().replace(/\s+/g,' ');
    if(name.length<2||name.length>70)throw Error('Ogni nome deve contenere da 2 a 70 caratteri.');
    const k=key(name);
    if(reserved.has(k))throw Error('Nome riservato: '+name);
    if(used.has(k))throw Error('Componente già presente: '+name);
    used.add(k);
    return {id:'member-'+uuid(),name,active:true};
  });
  return [...previous,...added];
}
