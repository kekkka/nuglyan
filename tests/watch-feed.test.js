
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const code=fs.readFileSync('frontend/server.js','utf8');
const model=code.slice(code.indexOf('function wfNumber('),code.indexOf('async function loadWatchThreads('));
const ctx={uuid:v=>/^[0-9a-f-]{36}$/.test(v),str:v=>typeof v==='string'?v:'',score:v=>Number(v)>=1&&Number(v)<=10?Number(v):null};
vm.createContext(ctx);vm.runInContext(model,ctx);
const id='11111111-1111-4111-8111-111111111111', titleId='22222222-2222-4222-8222-222222222222';
const thread={id,titleId,status:'watching',season:1,currentEpisode:1,totalEpisodes:5,createdAt:'2026-11-30T00:00:00Z',updatedAt:'2026-11-30T00:00:00Z',posts:[{id,season:1,episode:1,text:'  Авторская заметка\nбез сокращения  ',createdAt:'2026-11-30T00:00:00Z'}],privateNote:'secret'};
test('watch payload preserves exact post text and excludes private fields',()=>{const p=ctx.wfPayload(thread);assert.equal(p.posts[0].text,thread.posts[0].text);assert.equal(p.privateNote,undefined);assert.equal(p.archived,false)});
test('reject invalid progress and archived state',()=>{assert.throws(()=>ctx.wfPayload({...thread,currentEpisode:6}));assert.throws(()=>ctx.wfPayload({...thread,archived:true}));});
test('archive preserves summary and rating',()=>{const p=ctx.wfPayload({...thread,status:'completed',archived:true,summary:'Итог\nвесь текст',rating:8,verdict:'yes'});assert.equal(p.summary,'Итог\nвесь текст');assert.equal(p.rating,8);assert.equal(p.posts[0].text,thread.posts[0].text)});
test('production UI uses real auth and global search',()=>{const html=fs.readFileSync('frontend/index.html','utf8');assert.match(html,/id="catalogSearch"/);assert.match(html,/id="authorNav"[^>]*hidden/);assert.match(code,/kinoteka_is_admin/);assert.doesNotMatch(code,/nuglyan-mock|wfSeed|demoLoad/);});
test('watch state uses CAS and archive RPC',()=>{assert.match(code,/revision=eq\./);assert.match(code,/nuglyan_finish_watch/);assert.match(code,/payload,revision:previous\.revision\+1/);});

test('archive requires both thread and card version',()=>{assert.match(code,/p_entry_version:versions\.get\(record\.id\)\?\.version/);});

test('QA: film progress represents viewing status and drafts survive navigation',()=>{assert.match(code,/Фильм · '\+statusLabel\(t.status\)/);assert.match(code,/wfDrafts\.get\(t.id\)\?\.text/);assert.match(code,/wfDrafts\.delete\(id\);render/);assert.match(code,/wfSaving\|\|wfDrafts\.size/);});
test('QA: direct private URLs do not expose login or private records',()=>{assert.match(code,/if\(privateRoute&&!admin\)\{history\.replaceState\(null,'',location\.pathname\+location\.search\);route='';id=undefined;\}/);});
test('QA: form controls remain disabled while saving and are restored on failure',()=>{assert.match(code,/const data=new FormData\(form\);const controls=/);assert.match(code,/finally\{wfSaving=false;controls\.forEach/);});

const parseKp=new Function(code.slice(code.indexOf('function kpParseLink('),code.indexOf('function kpPoster('))+';return kpParseLink;')();
test('KP exact link parsing accepts film/series and rejects unrelated domains',()=>{assert.equal(parseKp('https://www.kinopoisk.ru/series/123/?x=1'),123);assert.equal(parseKp('kinopoisk.ru/film/987/'),987);for(const bad of ['https://kinopoisk.ru.evil/film/1/','https://kinopoisk.ru/name/1/','https://kinopoisk.ru/film/0/'])assert.throws(()=>parseKp(bad));});
