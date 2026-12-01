/* Browser UAT: all external requests intercepted; never connects to real Supabase. */
const {chromium,webkit,devices}=require('playwright');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
const root=path.resolve('frontend');
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const clone=x=>JSON.parse(JSON.stringify(x));
const text='  Полная заметка\nбез сокращений <script>  ';
const server=http.createServer(async(req,res)=>{
 try{const p=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'));if(!p.startsWith(root+path.sep))throw Error('path');
 const data=await fs.readFile(p);res.setHeader('content-type',p.endsWith('.js')?'application/javascript':p.endsWith('.css')?'text/css':p.endsWith('.png')?'image/png':p.endsWith('.woff2')?'font/woff2':p.endsWith('.woff')?'font/woff':'text/html; charset=utf-8');res.end(data);}
 catch(e){res.statusCode=404;res.end();}
});
async function scenario(browserType,mobile,base){
 const browser=await browserType.launch({headless:true});
 const db=new Map([[A,{id:A,source_key:'fixture:a',version:1,original_json:JSON.stringify({id:A,name:'Тестовый сериал',kind:'Сериал',pub:true,review:'Исходная рецензия',privateNote:'PRIVATE_SENTINEL',score:6})}],[B,{id:B,source_key:'fixture:b',version:1,original_json:JSON.stringify({id:B,name:'Тестовый фильм',kind:'Фильм',pub:true,score:7})}]]);
 const pubs=new Map([[A,{entry_id:A,card:{title:'Тестовый сериал',type:'series',recommended:true,authorRating:6,authorReview:'Исходная рецензия',kinopoiskRating:7,imdbRating:8}}],[B,{entry_id:B,card:{title:'Тестовый фильм',type:'film',authorRating:7,kinopoiskRating:8,imdbRating:7}}]]);
 const threads=new Map();let rejectNext=false,lookups=0,failDraft=false;
 const metaFor=id=>({kinopoiskId:id,title:id===333?'Импортированный сериал':id===444?'Импортированный фильм':'Тестовый фильм',isSeries:id===333,type:id===333?'tv-series':'movie',year:2024,posterUrl:'https://image.openmoviedb.com/fixture.jpg',synopsis:'Описание из Кинопоиска без обрезки.',genres:['Драма','Детектив'],countries:['Россия'],kinopoiskRating:8.1,imdbRating:7.9,director:'Режиссёр',actors:['Актёр'],seasons:id===333?[{number:1,episodesCount:8}]:[],fetchedAt:new Date().toISOString()});
 const errors=[],unexpected=[];
 async function setup(){
  const ctx=await browser.newContext(mobile?devices['iPhone 13']:{viewport:{width:1440,height:900}});
  await ctx.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()),p=u.pathname,m=req.method(),auth=req.headers().authorization==='Bearer mock-admin',body=req.postDataJSON?.();
   if(u.origin===base)return route.continue();
   if(u.hostname==='image.openmoviedb.com')return route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#795767"/></svg>'});
   if(u.hostname==='g1b-13ngdzu.troutcdn.site'&&p==='/444')return route.fulfill({status:200,contentType:'text/html',body:'<h1>Isolated watch destination fixture</h1>'});
   if(!u.hostname.endsWith('.supabase.co'))return route.abort();
   const send=(data,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS'},body:JSON.stringify(data)});
   if(m==='OPTIONS')return send({});
   const id=u.searchParams.get('id')?.replace('eq.',''),rev=Number(u.searchParams.get('revision')?.replace('eq.',''));
   if(p==='/auth/v1/token')return send({access_token:'mock-admin',refresh_token:'mock-refresh',expires_at:Math.floor(Date.now()/1000)+3600});
   if(p==='/auth/v1/logout')return send({});
   if(p.endsWith('/rpc/kinoteka_is_admin'))return send(auth);
   if(p.endsWith('/kinoteka_publications')){const eid=u.searchParams.get('entry_id')?.replace('eq.','');return send([...pubs.values()].filter(r=>!eid||r.entry_id===eid));}
   if(p.endsWith('/kinoteka_entries')){if(!auth)return send({},403);if(m==='POST'){db.set(body.id,{...clone(body),version:1});return send([{id:body.id,version:1}],201);}if(m==='PATCH'){const row=db.get(id);if(failDraft){failDraft=false;return send({},503);}if(!row||row.version!==Number(u.searchParams.get('version')?.replace('eq.','')))return send([]);Object.assign(row,clone(body));row.version++;return send([{id,version:row.version}]);}return send([...db.values()]);}
   if(p.endsWith('/kinoteka_metadata'))return auth?send(m==='POST'?null:[]):send({},403);
   if(p.endsWith('/functions/v1/nuglyan-metadata')){if(!auth)return send({},403);if(body.action==='lookup'){lookups++;return send({status:'ready',metadata:metaFor(body.providerId)});}return send({status:'needs_review',candidates:[]});}
   if(p.endsWith('/rpc/nuglyan_commit_card')){if(!auth)return send({},403);const row=db.get(body.p_id);if(!row||row.version!==body.p_version)return send({},409);row.original_json=body.p_original_json;row.version++;if(body.p_action==='unpublish')pubs.delete(body.p_id);else pubs.set(body.p_id,{entry_id:body.p_id,card:clone(body.p_card)});return send(row.version);}
   if(p.endsWith('/rpc/kinoteka_recommend')){const term=String(body.p_query||'').toLowerCase();return send([...pubs.values()].filter(r=>(term.includes('напряж')?r.entry_id===A:r.card.title.toLowerCase().includes(term))&&(!body.p_type||r.card.type===body.p_type)).map(r=>({entry_id:r.entry_id,score:85,reasons:['Совпадение с настроением']})));}if(p.endsWith('/rpc/kinoteka_search'))return send([]);
   if(p.endsWith('/nuglyan_watch_threads')){
    if(m==='GET')return send([...threads.values()].filter(r=>pubs.has(r.entry_id)));
    if(!auth)return send({},403);
    if(rejectNext){rejectNext=false;return send({},503);}
    if(m==='POST'){if([...threads.values()].some(r=>r.entry_id===body.entry_id&&!r.payload.archived))return send({},409);threads.set(body.id,clone(body));return send([{id:body.id,revision:1}],201);}
    if(m==='PATCH'){const r=threads.get(id);if(!r||r.revision!==rev||r.payload.archived)return send([]);Object.assign(r,clone(body));return send([{id,revision:r.revision}]);}
   }
   if(p.endsWith('/rpc/nuglyan_finish_watch')){
    if(!auth)return send({},403);const r=threads.get(body.p_id),entry=db.get(r?.entry_id);
    if(!r||r.revision!==body.p_revision||r.payload.archived||entry.version!==body.p_entry_version)return send({},409);
    r.payload=clone(body.p_payload);r.revision++;
    if(r.payload.rating!=null){const original=JSON.parse(entry.original_json);original.score=r.payload.rating;entry.original_json=JSON.stringify(original);entry.version++;pubs.get(r.entry_id).card.authorRating=r.payload.rating;}
    return send({revision:r.revision,entryVersion:entry.version});
   }
   unexpected.push(m+' '+p);return send({},404);
  });
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());return {ctx,page};
 }
 const wait=async(page,selector)=>page.locator(selector).first().waitFor({state:'visible',timeout:15000});
 const click=async(page,selector)=>page.locator(selector).first().click();
 const submit=async(page)=>{await click(page,'#wfDialog button[type=submit]');await page.locator('#wfDialog').waitFor({state:'detached',timeout:15000});};
 const checkLayout=async(page)=>{assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+3),'horizontal overflow');if(await page.evaluate(()=>innerWidth<768)){const positions=await page.evaluate(async()=>{const nav=document.querySelector('#primaryNav'),saved=scrollY,spacer=document.createElement('div');spacer.style.height='1500px';document.querySelector('#app').append(spacer);const tick=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const rect=()=>{const b=nav.getBoundingClientRect();return {top:b.top,bottom:b.bottom,height:b.height,y:scrollY}};scrollTo({top:0,behavior:'instant'});await tick();const before=rect();const maxScroll=Math.max(0,document.documentElement.scrollHeight-innerHeight);const target=before.y+300<=maxScroll?Math.min(maxScroll,before.y+600):Math.max(0,before.y-600);scrollTo({top:target,behavior:'instant'});await tick();const after=rect();spacer.remove();scrollTo({top:saved,behavior:'instant'});await tick();return {before,after,viewport:innerHeight,parent:nav.parentElement===document.body,position:getComputedStyle(nav).position};});assert.ok(positions.parent&&positions.position==='fixed'&&Math.abs(positions.after.y-positions.before.y)>=100&&Math.abs(positions.before.top-positions.after.top)<=2&&Math.abs(positions.before.bottom-positions.after.bottom)<=2&&Math.abs(positions.after.bottom-positions.viewport)<=3,'bottom navigation must remain fixed on scroll '+JSON.stringify(positions));}};
 try{
  const {ctx,page}=await setup();await page.goto(base);await wait(page,'.grid .poster');
  assert.equal(await page.locator('.grid .poster').count(),2);assert.equal(await page.locator('#authorNav').isVisible(),false);await checkLayout(page);
  await page.goto(base+'/#library');await wait(page,'.grid .poster');assert.equal(await page.locator('#wfDialog').count(),0);
  await click(page,'.avatar');await wait(page,'#wfDialog');await page.locator('#wfDialog [name=email]').fill('fixture@example.invalid');await page.locator('#wfDialog [name=password]').fill('fixture-only');await submit(page);
  await wait(page,'#authorNav');await click(page,'nav a[href="#feed"]');await wait(page,'.wf-hero');
  await click(page,'button[onclick="wfNew()"]');await page.locator('#wfDialog [name=id]').selectOption(A);await page.locator('#wfDialog [name=total]').fill('5');await submit(page);await wait(page,'.wf-composer');await checkLayout(page);
  const a=[...threads.values()][0];assert.equal(a.entry_id,A);
  await page.locator('#wfPostText').fill(text);await page.locator('.wf-composer [name=episode]').selectOption('2');
  await click(page,'nav a[href="#feed"]');await wait(page,'.wf-card');await click(page,'.wf-card a');await wait(page,'#wfPostText');assert.equal(await page.locator('#wfPostText').inputValue(),text);assert.equal(await page.locator('.wf-composer [name=episode]').inputValue(),'2');
  rejectNext=true;await click(page,'.wf-composer button.primary');await page.waitForFunction(()=>!document.querySelector('.wf-composer button.primary').disabled);assert.equal(await page.locator('#wfPostText').inputValue(),text);assert.equal(threads.get(a.id).payload.posts.length,0);
  await click(page,'.wf-composer button.primary');await wait(page,'.wf-threadpost .wf-posttext');assert.equal(threads.get(a.id).payload.posts[0].text,text);assert.equal(threads.get(a.id).payload.currentEpisode,2);
  assert.equal(await page.locator('.wf-posttext script').count(),0);
  await click(page,'.wf-threadpost .wf-ellipsis');await page.locator('#wfDialog textarea').fill(text+'\nEdited');await submit(page);assert.equal(threads.get(a.id).payload.posts[0].text,text+'\nEdited');
  await page.locator('#wfPostText').fill('delete me');await click(page,'.wf-composer button.primary');await page.waitForFunction(()=>document.querySelectorAll('.wf-threadpost').length===2);
  await page.locator('.wf-threadpost .wf-ellipsis').last().click();await page.getByRole('button',{name:'Удалить пост'}).click();await page.locator('#wfDialog').waitFor({state:'detached'});assert.equal(threads.get(a.id).payload.posts.length,1);
  await page.getByRole('button',{name:'Изменить прогресс'}).click();await page.locator('#wfDialog [name=ep]').fill('4');await submit(page);assert.equal(threads.get(a.id).payload.currentEpisode,4);
  await page.getByRole('button',{name:/Пауза/}).click();await page.getByRole('button',{name:/Продолжить/}).waitFor();assert.equal(threads.get(a.id).payload.status,'paused');await page.getByRole('button',{name:/Продолжить/}).click();await page.getByRole('button',{name:/Пауза/}).waitFor();
  await click(page,'nav a[href="#feed"]');await wait(page,'.wf-hero');await click(page,'button[onclick="wfNew()"]');await page.locator('#wfDialog [name=id]').selectOption(B);await submit(page);await wait(page,'.wf-composer');assert.equal(threads.size,2);
  await click(page,'nav a[href="#feed"]');await page.locator('.wf-card').filter({hasText:'Тестовый сериал'}).locator('a').click();await wait(page,'.wf-composer');
  await page.getByRole('button',{name:/Завершить просмотр/}).click();await page.locator('#wfDialog [name=rating]').fill('9');await page.locator('#wfDialog [name=verdict]').selectOption('yes');await page.locator('#wfDialog [name=summary]').fill('Полный итог');await submit(page);await wait(page,'.wf-archive-grid');assert.equal(threads.get(a.id).payload.archived,true);assert.equal(pubs.get(A).card.authorRating,9);assert.equal(JSON.parse(db.get(A).original_json).privateNote,'PRIVATE_SENTINEL');assert.equal(await page.locator('.wf-posttext').filter({hasText:'Полный итог'}).count(),1);await checkLayout(page);
  const other=await setup();await other.page.goto(base+'/#feed');await wait(other.page,'.wf-card');assert.equal(await other.page.locator('.wf-card').count(),1);assert.equal(await other.page.locator('.wf-card').filter({hasText:'Тестовый фильм'}).count(),1);
  assert.equal(await other.page.locator('button[onclick="wfNew()"]').count(),0);assert.equal(await other.page.locator('#authorNav').isVisible(),false);assert.equal(await other.page.locator('body').innerText().then(x=>x.includes('PRIVATE_SENTINEL')),false);
  if(mobile)await other.page.getByRole('button',{name:'Открыть поиск'}).click();await other.page.locator('#catalogSearch input').fill('Тестовый фильм');await other.page.locator('#catalogSearch button').click();await other.page.waitForFunction(()=>document.querySelectorAll('.grid .poster').length===1);assert.match(await other.page.locator('.grid').innerText(),/Тестовый фильм/);await checkLayout(other.page);
  await other.page.getByRole('button',{name:'Сбросить поиск'}).click();await other.page.waitForFunction(()=>document.querySelectorAll('.grid .poster').length===2);assert.equal(await other.page.locator('#catalogSearch input').inputValue(),'');
  await other.page.getByRole('button',{name:'Подбор по настроению',exact:true}).click();await wait(other.page,'#nugMoodForm');assert.equal(await other.page.locator('#nugExactForm').count(),0);assert.equal(await other.page.locator('.grid').isVisible(),false);await other.page.locator('[data-mood="напряженное"]').click();await other.page.getByRole('button',{name:/Подобрать для меня/}).click();await wait(other.page,'.grid .poster');assert.deepEqual(await other.page.locator('.grid .cap strong').allTextContents(),['Тестовый сериал']);assert.match(await other.page.locator('.reason').innerText(),/Совпадение с настроением/);await checkLayout(other.page);
  await other.page.getByRole('button',{name:'Поиск по каталогу',exact:true}).click();await wait(other.page,'#nugExactForm');assert.equal(await other.page.locator('#nugMoodForm').count(),0);assert.equal(await other.page.locator('.grid .poster').count(),2);await other.page.locator('#nugExactForm select[name=minRating]').selectOption('9');await other.page.getByRole('button',{name:'Найти в каталоге',exact:true}).click();assert.deepEqual(await other.page.locator('.grid .cap strong').allTextContents(),['Тестовый сериал']);await other.page.getByRole('button',{name:'Сбросить параметры'}).click();assert.equal(await other.page.locator('.grid .poster').count(),2);

  // Import by exact ID in both creation flows; repair existing film thread without replacing it.
  await click(page,'nav a[href="#feed"]');await page.locator('.wf-card').filter({hasText:'Тестовый фильм'}).locator('a').click();await wait(page,'.wf-composer');
  const filmThread=[...threads.values()].find(r=>r.entry_id===B),before=JSON.stringify(filmThread);
  await page.getByRole('button',{name:'Привязать ссылку Кинопоиска'}).click();
  await page.locator('#wfDialog [name=kpLink]').fill('https://www.kinopoisk.ru/film/555/');await wait(page,'#wfDialog .kp-preview-card');await submit(page);
  assert.equal(pubs.get(B).card.kinopoiskId,'555');assert.equal(JSON.stringify(threads.get(filmThread.id)),before);
  await click(page,'nav a[href="#feed"]');await click(page,'button[onclick="wfNew()"]');
  await page.locator('#wfDialog [name=kpLink]').fill('https://evil.example/series/333/');await page.locator('#wfDialog .kp-load').click();await page.locator('#wfDialog .kp-preview').filter({hasText:'Вставь ссылку'}).waitFor();
  await page.locator('#wfDialog [name=kpLink]').fill('https://www.kinopoisk.ru/series/333/?from=share');await wait(page,'#wfDialog .kp-preview-card');
  assert.equal(await page.locator('#wfDialog [name=total]').inputValue(),'8');await submit(page);await wait(page,'.wf-composer');
  const newPub=[...pubs.values()].find(r=>r.card.kinopoiskId==='333');assert.ok(newPub);assert.equal(newPub.card.synopsis,metaFor(333).synopsis);assert.deepEqual(newPub.card.genres,['Драма','Детектив']);
  assert.equal([...threads.values()].find(r=>r.entry_id===newPub.entry_id).payload.totalEpisodes,8);
  await page.locator('nav a[href="#"]').click();await page.locator('.catalog-watch-synopsis').waitFor({state:'attached'});
  assert.match(await page.locator('.catalog-watch-synopsis').innerText(),/Описание из Кинопоиска/);
  const fg=page.locator('.catalog-watch-cover img'),bg=page.locator('.catalog-watch .kp-backdrop img');
  assert.equal(await fg.getAttribute('src'),await bg.getAttribute('src'));
  assert.equal(await fg.evaluate(el=>getComputedStyle(el).objectFit),'contain');
  assert.match(await bg.evaluate(el=>getComputedStyle(el).filter),/blur/);await checkLayout(page);
  await page.getByRole('button',{name:'Добавить произведение'}).click();await wait(page,'form.createCard');
  await page.locator('form.createCard [name=kpLink]').fill('https://kinopoisk.ru/film/444/');await wait(page,'.kp-preview-card');
  await page.locator('form.createCard button[type=submit]').click();await wait(page,'#editor');
  const imported=[...db.values()].map(r=>JSON.parse(r.original_json)).find(r=>r.kinopoiskId==='444');assert.ok(imported);assert.equal(imported.kind,'Фильм');assert.equal(imported.desc,metaFor(444).synopsis);assert.equal([...pubs.values()].some(r=>r.card.kinopoiskId==='444'),false);
  assert.equal(lookups,3,'preview and submit share one provider request per ID');
  // Full private-card round trip. All data is fixture-only.
  const review='Авторская рецензия\nВторая строка без сокращений <script>';
  const secret='PRIVATE_SENTINEL_NEW';
  await page.locator('#editor [name=privateNote]').fill(secret);
  await page.locator('#editor [name=review]').fill(review);
  await page.locator('#editor [name=score]').fill('8');
  await page.getByRole('button',{name:'Сохранить черновик',exact:true}).click();
  await page.locator('#feedback').filter({hasText:'Черновик сохранён'}).waitFor();
  const draft=JSON.parse(db.get(imported.id).original_json).draft;
  assert.equal(draft.review,review);assert.equal(draft.privateNote,secret);
  await page.goto(base+'/#library');await wait(page,'.list');
  await page.locator('a[href="#edit/'+imported.id+'"]').click();await wait(page,'#editor');
  assert.equal(await page.locator('#editor [name=review]').inputValue(),review);
  failDraft=true;await page.locator('#editor [name=review]').fill(review+'!');
  await page.getByRole('button',{name:'Сохранить черновик',exact:true}).click();
  await page.locator('#feedback').filter({hasText:'скачайте резервную копию'}).waitFor();
  assert.equal(await page.locator('#editor [name=review]').inputValue(),review+'!');
  await page.getByRole('button',{name:'Сохранить черновик',exact:true}).click();
  await page.locator('#feedback').filter({hasText:'Черновик сохранён'}).waitFor();
  await page.getByRole('button',{name:'Опубликовать в каталоге',exact:true}).click();await wait(page,'.scoreboard');
  await page.waitForURL('**/#title/'+imported.id);
  assert.equal(pubs.get(imported.id).card.authorReview,review+'!');assert.equal(pubs.get(imported.id).card.authorRating,8);
  assert.ok(!JSON.stringify(pubs.get(imported.id)).includes(secret));assert.ok(!JSON.stringify(pubs.get(imported.id)).includes('privateNote'));
  assert.equal(await page.locator('.reviewPoints script').count(),0);
  assert.ok(await page.locator('.reviewPoints').innerText().then(v=>v.includes('Вторая строка без сокращений <script>!')));
   // Owner persists the exact watch target and full review across a real reload.
   const expectedWatch='https://g1b-13ngdzu.troutcdn.site/444';
   assert.equal(await page.locator('a.watch-button').first().getAttribute('href'),expectedWatch);
   await page.reload();await wait(page,'.scoreboard');
   assert.equal(await page.locator('a.watch-button').first().getAttribute('href'),expectedWatch);
   assert.ok(await page.locator('.reviewPoints').innerText().then(v=>v.includes('Вторая строка без сокращений <script>!')));
   assert.equal(pubs.get(imported.id).card.authorRating,8);
   // Fresh guest searches and opens the actual card and the isolated external destination.
   const watchGuest=await setup();await watchGuest.page.goto(base+'/#catalog');await wait(watchGuest.page,'.grid .poster');
   if(mobile)await watchGuest.page.getByRole('button',{name:'Открыть поиск'}).click();
   await watchGuest.page.locator('#catalogSearch input').fill('Импортированный фильм');await watchGuest.page.locator('#catalogSearch button').click();
   await watchGuest.page.waitForFunction(()=>document.querySelectorAll('.grid .poster').length===1);
   await watchGuest.page.locator('.grid .poster').first().click();await wait(watchGuest.page,'.scoreboard');
   const watch=watchGuest.page.locator('a.watch-button').first();assert.equal(await watch.getAttribute('href'),expectedWatch);
   const [destination]=await Promise.all([watchGuest.ctx.waitForEvent('page'),watch.click()]);await destination.waitForURL(expectedWatch);await destination.getByRole('heading',{name:'Isolated watch destination fixture'}).waitFor();await destination.close();
   await watchGuest.page.reload();await wait(watchGuest.page,'.scoreboard');assert.equal(await watchGuest.page.locator('a.watch-button').first().getAttribute('href'),expectedWatch);await watchGuest.ctx.close();
  await page.goto(base+'/#edit/'+imported.id);await wait(page,'#editor');
  await page.getByRole('button',{name:'Снять с публикации',exact:true}).click();await page.waitForURL('**/#library');
  assert.ok(!pubs.has(imported.id));assert.equal(JSON.parse(db.get(imported.id).original_json).privateNote,secret);
  // Exact design system tokens and semantics.
  assert.equal(await page.locator('body').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(20, 23, 29)');
  assert.equal(await page.locator('.brand span').evaluate(el=>getComputedStyle(el).color),'rgb(255, 188, 249)');
  assert.equal(await page.locator('.brand').evaluate(el=>getComputedStyle(el).fontWeight),'700');
  assert.equal(await page.locator('body').evaluate(el=>el.classList.contains('light')),false);
  await click(page,'nav a[href="#feed"]');await wait(page,'.wf-card');
  const progress=page.locator('[role=progressbar]').first();await progress.waitFor();
  assert.ok(Number(await progress.getAttribute('aria-valuemax'))>0);
  await page.locator('button[onclick="wfNew()"]').click();await wait(page,'#wfDialog');
  await page.keyboard.press('Escape');await page.locator('#wfDialog').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('onclick')),'wfNew()');

  // Both the repaired film (555) and imported series (333) share the fixture genre.
  await page.goto(base+'/#catalog');await wait(page,'.grid .poster');
  await page.getByRole('button',{name:'Фильтры',exact:true}).click();await wait(page,'#nugFilterDialog');
  await page.locator('#nugFilterDialog select[name=genre]').selectOption({label:'Драма, Детектив'});
  await page.getByRole('button',{name:'Применить'}).click();await page.locator('#nugFilterDialog').waitFor({state:'detached'});
  const expectedTitles=['Тестовый фильм','Импортированный сериал'];
  const titles=()=>page.locator('.grid .cap strong').allTextContents();
  assert.deepEqual((await titles()).sort(),[...expectedTitles].sort(),'genre filter includes both matching titles and excludes nonmatching title');
  await page.getByLabel('Сортировка').selectOption('name');
  assert.deepEqual(await titles(),[...expectedTitles].sort((a,b)=>a.localeCompare(b,'ru')),'sorting preserves the active genre filter');
  await page.locator('.format-segment').getByRole('button',{name:'Сериалы',exact:true}).click();
  assert.deepEqual(await titles(),['Импортированный сериал'],'format and genre filters intersect');
  await page.locator('.format-segment').getByRole('button',{name:'Все',exact:true}).click();
  await page.getByRole('button',{name:'Фильтры',exact:true}).click();
  await page.getByRole('button',{name:'Сбросить',exact:true}).click();
  await page.getByRole('button',{name:'Применить'}).click();
  assert.equal(await page.locator('.grid .poster').count(),3);
  assert.equal(await page.getByLabel('Сортировка').inputValue(),'name');await checkLayout(page);
  if(!mobile){await page.locator('.top-links').getByRole('button',{name:'Сериалы',exact:true}).click();assert.equal(await page.locator('.grid .poster').count(),2);await page.locator('.top-links').getByRole('button',{name:'Фильмы',exact:true}).click();assert.deepEqual(await titles(),['Тестовый фильм']);await page.locator('.format-segment').getByRole('button',{name:'Все',exact:true}).click();}
  await fs.mkdir('qa-screens',{recursive:true});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'qa-screens/'+browserType.name()+'-catalog.png',fullPage:true});
  await page.goto(base+'/#');await wait(page,'.catalog-watch');
  await fs.mkdir('qa-screens',{recursive:true});
  for(const width of [320,360,390,430,768,1024,1440]){await page.setViewportSize({width,height:900});await checkLayout(page);const navBox=await page.locator('#primaryNav').boundingBox();assert.ok(navBox&&navBox.height>0);if(width<768){assert.ok(await page.locator('.avatar').evaluate(el=>el.getBoundingClientRect().height>=48));assert.ok(await page.locator('.mobile-search').evaluate(el=>el.getBoundingClientRect().height>=48));}assert.equal(await page.locator('body').evaluate(el=>getComputedStyle(el).fontFamily.split(',')[0].replaceAll('"','').trim()),'Montserrat');const before=await page.locator('.catalog-watch').boundingBox();const next=page.locator('.catalog-watch-switch button[aria-label="Следующий тред"]');if(await next.count()){assert.equal(await page.locator('.catalog-watch .catalog-watch-switch').count(),0);await next.click();const after=await page.locator('.catalog-watch').boundingBox();assert.equal(after.height,before.height);assert.equal(after.width,before.width);}const synopsis=page.locator('.catalog-watch-synopsis');if(await synopsis.count()&&width>=768){const bounds=await synopsis.boundingBox();assert.ok(bounds&&bounds.height>0,'desktop synopsis must not collapse at '+width);}const watchCards=await page.locator('.watch-card').all();for(const card of watchCards){const b=await card.boundingBox();assert.ok(b&&b.height<=96,'compact watch card: '+width);}const heroActions=page.locator('.catalog-watch-info .hero-actions a');assert.equal(await heroActions.count(),2);for(const action of await heroActions.all()){const b=await action.boundingBox(),hero=await page.locator('.catalog-watch').boundingBox(),main=await page.locator('.catalog-watch-main').boundingBox();assert.ok(b&&hero&&main&&b.width>0&&b.height>=44&&b.x>=main.x-1&&b.x+b.width<=main.x+main.width+1&&b.y>=main.y-1&&b.y+b.height<=main.y+main.height+1&&b.y+b.height<=hero.y+hero.height+1,'hero action must fit at '+width+' '+JSON.stringify({b,hero,main}));}await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'qa-screens/'+browserType.name()+'-home-'+width+'.png',fullPage:true});}
  assert.equal(await page.locator('#primaryNav a[aria-current=page]').count(),1);assert.ok(await page.locator('.brand-icon').isVisible());assert.ok(await page.locator('.brand-icon').evaluate(el=>el.complete&&el.naturalWidth===192),'approved brand icon loads');assert.equal(await page.locator('.nug-recommend').count(),1);assert.equal(await page.locator('.nug-recommend .cinema-card').count(),1);assert.equal(await page.locator('.nug-recommend .cinema-card strong').innerText(),'Тестовый сериал');assert.equal(await page.locator('.pickbar').count(),1);assert.equal(await page.locator('.nug-watching').count(),1);assert.equal(await page.locator('.home-grid').count(),1);
  assert.ok(await page.evaluate(async()=>{await document.fonts.ready;return [...document.fonts].some(f=>f.family==='Montserrat'&&f.status==='loaded')}),'Montserrat loaded');
  await page.goto(base+'/#feed');await wait(page,'.wf-hero');await page.setViewportSize({width:mobile?390:1440,height:900});await checkLayout(page);await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'qa-screens/'+browserType.name()+'-feed.png',fullPage:true});
  await other.page.goto(base+'/#feed');await wait(other.page,'.wf-hero');await checkLayout(other.page);await other.page.screenshot({path:'qa-screens/'+browserType.name()+'-public-feed.png',fullPage:true});await other.page.goto(base+'/#');await wait(other.page,'.catalog-watch');await other.page.screenshot({path:'qa-screens/'+browserType.name()+'-public-home.png',fullPage:true});await other.page.goto(base+'/#catalog');await wait(other.page,'.grid .poster');await other.page.screenshot({path:'qa-screens/'+browserType.name()+'-public-catalog.png',fullPage:true});await other.page.goto(base+'/#title/'+A);await wait(other.page,'.scoreboard');await other.page.screenshot({path:'qa-screens/'+browserType.name()+'-public-detail.png',fullPage:true});assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);

  console.log('PASS '+browserType.name()+' '+(mobile?'mobile':'desktop')+': catalog, access, login, two threads, drafts, retry, posts, progress, pause/resume, archive, cross-context public read, search/reset, exact-link import, responsive layout, banner dimensions, font, filters.');
  await other.ctx.close();await ctx.close();
 }finally{await browser.close();}
}
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;try{await scenario(chromium,false,base);await scenario(webkit,true,base);}finally{server.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
