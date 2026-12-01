'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const engine=require('../frontend/mood-engine.js');const {recommend}=require('../frontend/ai-preview.js');
const rows=[{entry_id:'a',card:{type:'series',synopsis:'Уютная семейная комедия'}},{entry_id:'b',card:{type:'series',synopsis:'Мрачный триллер'}}];
const run=(fetcher,extra={})=>recommend({query:'уютное',type:'series',rows,engine,fetcher,base:'https://test.invalid',key:'public',enabled:true,...extra});
test('successful semantic preview uses only public query payload',async()=>{const r=await run(async(url,o)=>{assert.deepEqual(JSON.parse(o.body),{query:'уютное',type:'series'});assert.equal(o.headers.authorization,undefined);return {ok:true,json:async()=>({ok:true,mode:'semantic',hits:[{entry_id:'a',score:20,reasons:['semantic']}]})};});assert.equal(r.mode,'semantic');});
for(const [name,response] of [['quota',{ok:true,mode:'local',reason:'daily_limit',hits:[]}],['provider error',{ok:false}],['malformed result',{ok:true,mode:'semantic',hits:[{entry_id:'private',score:20,reasons:[]}]}]])test(name+' falls back',async()=>{const r=await run(async()=>({ok:true,json:async()=>response}));assert.equal(r.mode,'local');assert.equal(r.hits[0].entry_id,'a');});
test('network error falls back',async()=>assert.equal((await run(async()=>{throw Error('offline')})).mode,'local'));
test('timeout falls back even if transport hangs',async()=>assert.equal((await run(()=>new Promise(()=>{}),{timeout:5})).mode,'local'));
test('production flag does not call provider',async()=>{let called=false;const r=await run(async()=>{called=true;},{enabled:false});assert.equal(called,false);assert.equal(r.mode,'local');});
