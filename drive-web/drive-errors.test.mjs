import {test} from 'node:test';
import assert from 'node:assert/strict';
import {driveResponseError} from './drive-errors.mjs';
test('Drive error identifies sharing operation and reason without raw private details',async()=>{
 const e=await driveResponseError(new Response(JSON.stringify({error:{errors:[{reason:'insufficientFilePermissions',message:'private-file-id and email'}]}}),{status:403}),'POST','/drive/v3/files/private-id/permissions');
 assert.equal(e.status,403);assert.equal(e.reason,'insufficientFilePermissions');assert.match(e.message,/aggiunta collaboratore.*403.*insufficientFilePermissions/);
 assert.doesNotMatch(e.message,/private/);
});
test('404 remains ambiguous and non-JSON responses handled',async()=>{
 const e=await driveResponseError(new Response('not json',{status:404}),'GET','/drive/v3/files/private-id');
 assert.equal(e.status,404);assert.match(e.message,/non esiste oppure non è autorizzato/);
});

test('cannotDeletePermission reports the specific restriction without claiming it was revoked',async()=>{
 const e=await driveResponseError(new Response(JSON.stringify({error:{errors:[{reason:'cannotDeletePermission'}]}}),{status:403}),'DELETE','/drive/v3/files/private-id/permissions/permission');
 assert.equal(e.reason,'cannotDeletePermission');assert.match(e.message,/cartella superiore/);
});
