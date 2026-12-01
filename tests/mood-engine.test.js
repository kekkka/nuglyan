'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {recommend}=require('../frontend/mood-engine.js');
const rows=[{entry_id:'a',card:{type:'series',synopsis:'Уютная семейная комедия',characteristics:{noMystic:true}}},{entry_id:'b',card:{type:'series',synopsis:'Мрачный детектив с расследованием'}},{entry_id:'c',card:{type:'film',synopsis:'Семейная комедия, добрые истории'}}];
test('mood differs from exact search',async()=>{assert.equal((await recommend('уютное',rows)).hits[0].entry_id,'a');assert.deepEqual((await recommend('напряженное',rows)).hits.map(x=>x.entry_id),['b']);});
test('confirmed no mystic is strict',async()=>{assert.deepEqual((await recommend('уютное, без мистики',rows)).hits.map(x=>x.entry_id),['a']);});
test('unknown exclusion clarified',async()=>{assert.equal((await recommend('уютное, без насилия',rows)).mode,'clarify');});
test('no random hits',async()=>{assert.equal((await recommend('космонавтика',rows)).hits.length,0);});
