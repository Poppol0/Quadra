import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyQueue,readQueue,quotaRetry} from './calendar-queue.mjs';
test('backoff persists reopening and honors provider Retry-After with exponential delay',()=>{
 const now=1000,start={...emptyQueue(),confirmed:40,total:100};
 const q=quotaRetry(start,{retryAfterMs:120000},now,()=>0);assert.equal(q.retryAt,121000);assert.equal(q.confirmed,40);assert.ok(q.pending);
 const restored=readQueue({getItem:()=>JSON.stringify(q)},'q');assert.deepEqual(restored,q);
 assert.equal(quotaRetry(restored,{},200000,()=>0).retryAt,320000);
 assert.ok(quotaRetry(start,{daily:true},now,()=>0).retryAt>=now+900000);
});
