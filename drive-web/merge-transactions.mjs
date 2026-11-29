// Three-way merge of independently edited transactions. Structural changes,
 // unknown records, delete-vs-edit and overlapping edits are never guessed.
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const key=v=>JSON.stringify(canonical(v));
const own=(o,k)=>Object.hasOwn(o,k);
function rows(state){
  if(!state||!['quadra-family-v1','nido-family-v1'].includes(state.format)||!Array.isArray(state.transactions)||!Array.isArray(state.statements))return null;
  const map=new Map();
  for(const tx of state.transactions){if(!tx||typeof tx.id!=='string'||!tx.id||map.has(tx.id))return null;map.set(tx.id,tx);}
  return map;
}
async function bytes(record,id,codec){
  const blob=record.documents?.[id];
  if(!blob||typeof blob.arrayBuffer!=='function')throw Error('Documento mancante nella revisione');
  return codec.sha(await blob.arrayBuffer());
}
async function txKey(record,tx,codec){
  if(!tx)return undefined;
  const files=[];
  for(const a of tx.attachments||[])files.push([a.id,await bytes(record,a.id,codec)]);
  return key([tx,files]);
}
async function structure(record,codec){
  const {transactions,...rest}=record.state;
  const files=[];
  for(const s of rest.statements||[])if(s.document)files.push([s.document.id,await bytes(record,s.document.id,codec)]);
  return key([rest,files]);
}
export async function mergeTransactions(base,left,right,codec){
  const maps=[base,left,right].map(r=>rows(r?.state));
  if(maps.some(x=>!x))return null;
  const [b,l,r]=maps;
  const shapes=await Promise.all([base,left,right].map(x=>structure(x,codec)));
  // Changes to accounts, categories, family, recurring plans, etc. may affect
  // the meaning of a transaction. Only merge with unchanged shared structure.
  if(shapes[0]!==shapes[1]||shapes[0]!==shapes[2])return null;
  const records=[base,left,right],docs=Object.create(null),merged=[];
  const ids=[...new Set([...b.keys(),...l.keys(),...r.keys()])];
  // Stable ordering of additions makes merging independent of caller/device.
  const order=[...b.keys(),...ids.filter(id=>!b.has(id)).sort()];
  const existingSources=new Map();
  for(const t of base.state.transactions)if(typeof t.source_key==='string'&&t.source_key){
    const set=existingSources.get(t.source_key)||new Set();set.add(t.id);existingSources.set(t.source_key,set);
  }
  const seenSources=new Map();
  for(const id of order){
    const values=maps.map(m=>m.get(id));
    const signatures=await Promise.all(values.map((tx,i)=>txKey(records[i],tx,codec)));
    let pick;
    if(signatures[1]===signatures[2])pick=1;
    else if(signatures[0]===signatures[1])pick=2;
    else if(signatures[0]===signatures[2])pick=1;
    else return null;
    const tx=values[pick];if(!tx)continue;
    if(typeof tx.source_key==='string'&&tx.source_key){
      const previous=seenSources.get(tx.source_key)||[];
      // Do not silently double an imported movement on two devices.
      if(previous.length&&[...previous,id].some(k=>!existingSources.get(tx.source_key)?.has(k)))return null;
      previous.push(id);seenSources.set(tx.source_key,previous);
    }
    merged.push(tx);
    for(const a of tx.attachments||[]){if(own(docs,a.id))return null;docs[a.id]=records[pick].documents[a.id];}
  }
  for(const s of base.state.statements||[])if(s.document){if(own(docs,s.document.id))return null;docs[s.document.id]=base.documents[s.document.id];}
  const record={state:{...right.state,transactions:merged},documents:docs};
  try{await codec.fingerprint(record);}catch(_){return null;}
  return record;
}
