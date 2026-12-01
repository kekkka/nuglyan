'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const load=()=>import('../supabase/functions/nuglyan-ai-preview/rest-response.mjs');
test('empty HTTP 201 minimal response does not break batch processing',async()=>{
 const {readRestResponse}=await load();
 assert.equal(await readRestResponse(new Response(null,{status:201})),null);
 assert.deepEqual(await readRestResponse(new Response('[{"entry_id":"a"}]',{status:200})),[{entry_id:'a'}]);
 assert.equal(await readRestResponse(new Response('true',{status:200})),true);
});
test('204 and whitespace bodies are allowed; errors and malformed JSON fail closed',async()=>{
 const {readRestResponse}=await load();
 assert.equal(await readRestResponse(new Response(null,{status:204})),null);
 assert.equal(await readRestResponse(new Response('  ',{status:201})),null);
 await assert.rejects(readRestResponse(new Response('denied',{status:403})),/database/);
 await assert.rejects(readRestResponse(new Response('not json',{status:200})),SyntaxError);
});
