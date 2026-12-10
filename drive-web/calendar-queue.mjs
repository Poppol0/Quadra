// A persistent per-archive queue records counts and cooldown only, never events or tokens.
export const emptyQueue=()=>({pending:false,paused:false,retryAt:0,failures:0,confirmed:0,total:0,cleanup:0});
export function readQueue(storage,key){
  try{const x=JSON.parse(storage.getItem(key)||'null');if(!x)return emptyQueue();
    return {pending:x.pending===true,paused:x.paused===true,retryAt:Math.max(0,Number(x.retryAt)||0),failures:Math.min(20,Math.max(0,Number(x.failures)||0)),confirmed:Math.max(0,Number(x.confirmed)||0),total:Math.max(0,Number(x.total)||0),cleanup:Math.max(0,Number(x.cleanup)||0)};
  }catch{return emptyQueue();}
}
export function quotaRetry(queue,error,now=Date.now(),random=Math.random){
  const failures=Math.min(20,queue.failures+1);
  // Calendar may impose operational write limits as well as time-based API limits.
  const base=error.daily?15*60*1000:60*1000,cap=error.daily?60*60*1000:15*60*1000;
  const wait=Math.max(Math.min(cap,base*2**(failures-1))+Math.floor(random()*10000),Number(error.retryAfterMs)||0);
  return {...queue,pending:true,paused:false,failures,retryAt:now+wait};
}
