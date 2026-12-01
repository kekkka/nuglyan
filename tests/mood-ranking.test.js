'use strict';const {test}=require('node:test');const assert=require('node:assert/strict');const {recommend,publicDocument}=require('../frontend/mood-engine.js');
const rows=[{entry_id:'a',card:{type:'series',title:'Comedy',synopsis:'Учительница в школе',genres:['Комедия'],characteristics:{atmos:'Лёгкий'}}},{entry_id:'b',card:{type:'series',title:'Thriller',synopsis:'Семейные тайны',genres:['Триллер'],characteristics:{atmos:'Напряжённый'}}},{entry_id:'c',card:{type:'series',title:'Doctors',synopsis:'Хирург работает в больнице'}},{entry_id:'d',card:{type:'film',title:'Fire',synopsis:'Пожарные борются с лесными пожарами'}},{entry_id:'e',card:{type:'series',title:'Unknown',synopsis:'Название требует уточнения',genres:['Комедия']}}];
test('cozy excludes conflicting thriller and placeholder',async()=>assert.deepEqual((await recommend('Уютное',rows)).hits.map(x=>x.entry_id),['a']));
test('funny synonym returns comedy',async()=>assert.equal((await recommend('Что-нибудь смешное',rows)).hits[0].entry_id,'a'));
test('doctor synonyms match',async()=>assert.equal((await recommend('Сериал про врачей',rows)).hits[0].entry_id,'c'));
test('Russian inflections and type filter',async()=>assert.equal((await recommend('Фильм про лесные пожары',rows)).hits[0].entry_id,'d'));
test('private note is not embedded',()=>assert.ok(!publicDocument({title:'OK',authorNotes:'PRIVATE',characteristics:{answers:{private:'PRIVATE'}}}).includes('private')));
test('provider failure returns local',async()=>assert.equal((await recommend('уютное',rows,{embed:async()=>{throw Error('offline')}})).mode,'local'));
