/* nuglyan: browser-to-Supabase adapter. No secret/service role key. */
const BASE='https://ezycipkttvaoasftqpug.supabase.co';
const KEY='sb_publishable_9XR2EtcnLTfxUj4l8iLYOA_VVV0oGFn';
let session=null, admin=false, publicRows=[], privateRows=[], publicIndex={}, privateIndex={}, ready=false, refreshTask=null, busy=false, ratingsReviewById=new Map();
const pending=new Map(), versions=new Map();
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const copy=v=>JSON.parse(JSON.stringify(v));
const str=v=>typeof v==='string'?v:'';
const list=v=>Array.isArray(v)?v.filter(x=>typeof x==='string'):str(v)?[v]:[];
const score=v=>v!==''&&v!=null&&Number.isFinite(Number(v))&&Number(v)>=1&&Number(v)<=10?Number(v):null;
const rpc=(name,body={},auth=false)=>request('/rest/v1/rpc/'+name,{method:'POST',body,auth});
async function request(path,{method='GET',body,auth=false,prefer}={}){
  if(auth&&!session)throw Error('Войдите в личный кабинет');
  if(auth&&session.expires_at<Date.now()/1000+45)await refreshSession();
  const headers={apikey:KEY,'Content-Type':'application/json'};
  if(auth)headers.Authorization='Bearer '+session.access_token;
  if(prefer)headers.Prefer=prefer;
  const res=await fetch(BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'});
  if(!res.ok){const e=Error('Запрос не выполнен ('+res.status+')');e.status=res.status;throw e;}
  return res.status===204?null:res.json();
}
function acceptSession(s){if(!s?.access_token||!s.refresh_token)throw Error('Сессия не получена');session={access_token:s.access_token,refresh_token:s.refresh_token,expires_at:s.expires_at||Date.now()/1000+(s.expires_in||3600)};}
async function refreshSession(){
  if(!session)throw Error('Сессия завершена');
  if(!refreshTask)refreshTask=request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:session.refresh_token}}).then(acceptSession).finally(()=>{refreshTask=null;});
  return refreshTask;
}
function publicRecord(row){
  const c=row.card||{},a=c.characteristics||{};
  const kpId=String(c.kinopoiskId||'').trim();
  const watchUrl=/^\d{1,12}$/.test(kpId)?'https://g1b-13ngdzu.troutcdn.site/'+kpId:null;
  return {id:row.entry_id,pub:true,name:str(c.title),kind:c.type==='film'||c.type==='Фильм'?'Фильм':'Сериал',year:c.year,genre:list(c.genres).join(', '),country:list(c.countries).join(', '),desc:str(c.synopsis),note:str(c.authorNotes),review:str(c.authorReview),score:c.authorRating,atmos:str(a.atmos),topic:str(a.topic),answers:a.answers||{},noMystic:a.noMystic===true,...Object.fromEntries(criteria.map(([k])=>[k,a[k]])),kinopoiskId:c.kinopoiskId,posterUrl:kpPoster(c.posterUrl),watchUrl,kinopoiskRating:c.kinopoiskRating,imdbRating:c.imdbRating,ratingsUpdatedAt:c.ratingsUpdatedAt,ratingsStatus:c.ratingsStatus||null,recommended:c.recommended===true,legacyFacts:a.facts||{}};
}

function sourceFor(id,legacy){
  const k=String(id||legacy?.id||'');
  if(!/^\d+$/.test(k))return null;
  const url=legacy?.url;
  return {id:k,url:typeof url==='string'&&/^https:\/\/www\.kinopoisk\.ru\/(?:film|series)\/\d+\/?$/.test(url)?url:'https://www.kinopoisk.ru/film/'+k+'/',fields:legacy?.fields||{}};
}
async function readAll(path,auth=false){
  let out=[];
  for(let offset=0;;offset+=200){
    const rows=await request(path+'&limit=200&offset='+offset,{auth});
    if(!Array.isArray(rows))throw Error('Некорректный ответ базы');
    out.push(...rows);if(rows.length<200)return out;
  }
}
async function loadPublic(){
  const rows=await readAll('/rest/v1/kinoteka_publications?select=entry_id,card&order=entry_id');
  publicRows=rows.filter(x=>uuid(x.entry_id)).map(publicRecord);
  publicIndex={};
  for(const x of publicRows){const k=sourceFor(x.kinopoiskId,{fields:{...x.legacyFacts,posterUrl:x.posterUrl,watchUrl:x.watchUrl}});if(k)publicIndex[x.id]=k;}
}
async function hydratePrivate(){
  if(!admin)throw Error('Нет доступа');
  const [rows,meta]=await Promise.all([readAll('/rest/v1/kinoteka_entries?select=id,source_key,original_json,version&order=created_at.desc,id',true),readAll('/rest/v1/kinoteka_metadata?select=entry_id,metadata,provider_id,status&order=entry_id',true)]);
  const published=new Set(publicRows.map(x=>x.id));
  const metadataById=new Map(meta.map(m=>[m.entry_id,m]));
  ratingsReviewById=new Map(meta.filter(m=>m.status==='needs_review').map(m=>[m.entry_id,{fingerprint:m.metadata?.fingerprint||null,reason:m.metadata?.reason||null,candidates:Array.isArray(m.metadata?.candidates)?m.metadata.candidates:[],checkedAt:m.metadata?.checkedAt||m.updated_at||null}]));
  privateIndex={};versions.clear();
  for(const m of meta){const k=sourceFor(m.provider_id,m.metadata?.legacy||{fields:m.metadata||{}});if(k)privateIndex[m.entry_id]=k;}
  privateRows=rows.filter(x=>uuid(x.id)).map(row=>{
    const original=JSON.parse(row.original_json),metadata=metadataById.get(row.id);
    versions.set(row.id,{version:row.version,source_key:row.source_key,legacyId:original.id});
    return {...original,id:row.id,pub:published.has(row.id),ratingsStatus:metadata?.status||original.ratingsStatus||null};
  });
  for(const record of privateRows){if(record.providerPinned&&record.providerMetadata){try{privateIndex[record.id]=kpSource(record.providerMetadata);}catch(e){console.warn('Invalid pinned metadata:',e);}}}
  const publishedById=new Map(publicRows.map(x=>[x.id,x]));
  for(const record of privateRows){
    const pub=publishedById.get(record.id);if(!pub)continue;
    if(!record.kinopoiskId&&pub.kinopoiskId)record.kinopoiskId=pub.kinopoiskId;
    if(record.kinopoiskRating==null&&pub.kinopoiskRating!=null)record.kinopoiskRating=pub.kinopoiskRating;
    if(record.imdbRating==null&&pub.imdbRating!=null)record.imdbRating=pub.imdbRating;
    if((!Array.isArray(record.watchLinks)||!record.watchLinks.length)&&pub.watchLinks?.length)record.watchLinks=pub.watchLinks;
    if(!record.watchUrl&&pub.watchUrl)record.watchUrl=pub.watchUrl;
    if(!record.ratingsUpdatedAt&&pub.ratingsUpdatedAt)record.ratingsUpdatedAt=pub.ratingsUpdatedAt;
    if(!privateIndex[record.id]&&pub.kinopoiskId)privateIndex[record.id]=sourceFor(pub.kinopoiskId,{fields:{...pub.legacyFacts,watchUrl:pub.watchUrl}});
  }
}
function cleanRecord(record){
  const d=copy(record),v=versions.get(record.id);
  if(v?.legacyId!=null)d.id=v.legacyId;
  return d;
}
function snapshot(x){
  const k=privateIndex[x.id],a={atmos:str(x.atmos),topic:str(x.topic),noMystic:x.noMystic===true,answers:{},facts:{}};
  const watchId=String(k?.id||x.kinopoiskId||'').trim();
  const primaryWatchUrl=/^\d{1,12}$/.test(watchId)?'https://g1b-13ngdzu.troutcdn.site/'+watchId:null;
  for(const [i,g] of groups.entries())for(let j=0;j<g.length-1;j++){const key=i+'_'+j;if(typeof x.answers?.[key]==='string')a.answers[key]=x.answers[key];}
  for(const [key] of criteria){const n=score(x[key]);if(n!==null)a[key]=n;}
  for(const key of ['year','director','writer','camera','music','duration','age','actors','originalTitle','slogan','seasons'])if(typeof k?.fields?.[key]==='string')a.facts[key]=k.fields[key];
  const card={title:str(x.name),type:x.kind==='Фильм'?'film':'series',year:x.year||null,genres:x.providerMetadata&&list(x.providerMetadata.genres).join(', ')===x.genre?list(x.providerMetadata.genres):list(x.genre),countries:x.providerMetadata&&list(x.providerMetadata.countries).join(', ')===x.country?list(x.providerMetadata.countries):list(x.country),synopsis:str(x.desc),authorReview:str(x.review),authorNotes:str(x.note),authorRating:score(x.score),kinopoiskRating:score(x.kinopoiskRating),imdbRating:score(x.imdbRating),ratingsUpdatedAt:x.ratingsUpdatedAt||k?.fields?.fetchedAt||null,watchUrl:primaryWatchUrl,tags:[str(x.atmos),str(x.topic)].filter(Boolean),characteristics:a,recommended:x.recommended===true};
  if(k)card.kinopoiskId=k.id;
  else if(watchId)card.kinopoiskId=watchId;
  if(kpPoster(x.posterUrl||k?.fields?.posterUrl))card.posterUrl=kpPoster(x.posterUrl||k?.fields?.posterUrl);
  return card;
}

async function writeRecord(record){
  if(!admin)throw Error('Нет доступа');
  const v=versions.get(record.id);
  if(!v)throw Error('Карточка не зарегистрирована');
  const title=str(record.draft?.name||record.name).trim()||str(record.name).trim()||'Без названия';
  const result=await request('/rest/v1/kinoteka_entries?id=eq.'+record.id+'&version=eq.'+v.version+'&select=id,version',{method:'PATCH',auth:true,prefer:'return=representation',body:{title,original_json:JSON.stringify(cleanRecord(record))}});
  if(!Array.isArray(result)||result.length!==1)throw Error('Конфликт версий: данные на сервере изменились. Скачайте копию и войдите заново.');
  v.version=result[0].version;return v.version;
}
function getPending(record){if(!pending.has(record.id))pending.set(record.id,{timer:null,tail:Promise.resolve(),dirty:false,record,error:null});return pending.get(record.id);}
function flush(record){
  const p=getPending(record);clearTimeout(p.timer);p.timer=null;
  const task=p.tail.catch(()=>{}).then(async()=>{
    if(!p.dirty)return versions.get(record.id)?.version;
    p.dirty=false;p.saving=true;try{const v=await writeRecord(copy(record));p.error=null;return v;}catch(e){p.dirty=true;p.error=e;throw e;}finally{p.saving=false;}
  });
  p.tail=task;return task;
}
function queueDraft(record,status){
  const p=getPending(record);p.dirty=true;clearTimeout(p.timer);
  status.textContent='Есть несохранённые изменения…';
  p.timer=setTimeout(()=>{flush(record).then(()=>{if(!p.dirty)status.textContent='Черновик сохранён на сервере';}).catch(e=>{status.textContent=e.message+' Текст остался на странице; скачайте резервную копию.';});},650);
}
function unsaved(){return [...pending.values()].some(p=>p.dirty||p.saving);}
function downloadBackup(){
  if(!admin)return;
  const blob=new Blob([JSON.stringify(privateRows.map(cleanRecord),null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='nuglyan-private-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function loginScreen(message=''){
  app.innerHTML='<h1>Личный кабинет</h1><p class="muted">Редактировать медиатеку может только администратор.</p><form id="signin" class="panel createCard"><label>Email<input type="email" name="email" autocomplete="username" required></label><label>Пароль<input type="password" name="password" autocomplete="current-password" required></label><button class="primary">Войти</button><p role="status">'+esc(message)+'</p></form>';
  const form=app.querySelector('#signin');
  form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button'),s=form.querySelector('[role=status]');b.disabled=true;s.textContent='Вход…';
    try{acceptSession(await request('/auth/v1/token?grant_type=password',{method:'POST',body:{email:form.elements.email.value,password:form.elements.password.value}}));admin=(await rpc('kinoteka_is_admin',{},true))===true;if(!admin)throw Error('Доступ не предоставлен');await loadPublic();await hydratePrivate();render();refreshPublishedRatings().catch(e=>console.warn('Rating refresh:',e));}catch(e){session=null;admin=false;privateRows=[];privateIndex={};versions.clear();s.textContent=e.message;}finally{b.disabled=false;form.elements.password.value='';}};
}
async function signout(){
  if(busy)return;
  if(wfDrafts.size&&!confirm('Есть неопубликованные посты. Выйти и удалить их?'))return;
  try{await Promise.all([...pending.values()].map(p=>flush(p.record)));}catch(e){alert('Сначала сохраните или скачайте копию: '+e.message);return;}
  try{await request('/auth/v1/logout',{method:'POST',auth:true});}catch(e){/* local sign-out regardless */}
  wfDrafts.clear();kpCache.clear();session=null;admin=false;privateRows=[];privateIndex={};ratingsReviewById.clear();versions.clear();pending.clear();window.current=null;go('');render();
}
const originalLibrary=library,originalEdit=edit;
function ratingCandidateWarnings(record,candidate){
 const warnings=[];
 const expectedYear=Number(record.draft?.year||record.year),candidateYear=Number(candidate.year);
 if(Number.isInteger(expectedYear)&&expectedYear>=1880&&expectedYear<=2100&&Number.isInteger(candidateYear)&&candidateYear>0&&candidateYear!==expectedYear)warnings.push('Год отличается: '+candidateYear+' вместо '+expectedYear);
 const type=String(candidate.type||'').toLowerCase();
 const candidateSeries=['tv-series','animated-series'].includes(type)||candidate.isSeries===true;
 const candidateFilm=['movie','cartoon'].includes(type)||candidate.isSeries===false;
 if((record.kind==='Сериал'&&candidateFilm)||(record.kind==='Фильм'&&candidateSeries))warnings.push('Другой формат: '+(candidateSeries?'сериал':'фильм'));
 const norm=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/ё/g,'е').replace(/[^a-z0-9а-я]+/gi,' ').trim();
 const target=norm(record.draft?.name||record.name);
 if(target&&![candidate.title,candidate.originalTitle].some(v=>norm(v)===target))warnings.push('Название отличается');
 return warnings;
}
function ratingCandidateMarkup(record,candidate){
 const id=Number(candidate.kinopoiskId),title=str(candidate.title||candidate.originalTitle||'Без названия');
 if(!Number.isSafeInteger(id)||id<=0)return '';
 let poster='';try{const u=new URL(candidate.posterUrl);if(u.protocol==='https:')poster=u.href;}catch{}
 const type=String(candidate.type||'').toLowerCase();
 const format=['tv-series','animated-series'].includes(type)||candidate.isSeries===true?'Сериал':['movie','cartoon'].includes(type)||candidate.isSeries===false?'Фильм':'Формат не указан';
 const warnings=ratingCandidateWarnings(record,candidate);
 const kpScore=score(candidate.kinopoiskRating),imdbScore=score(candidate.imdbRating);
 return '<article class="rating-candidate">'+(poster?'<img loading="lazy" src="'+esc(poster)+'" alt="Постер '+esc(title)+'">':'<div class="rating-candidate-poster">Нет постера</div>')+
 '<div class="rating-candidate-info"><b>'+esc(title)+'</b><small>'+esc([candidate.year&&Number(candidate.year)>0?candidate.year:'Год не указан',format].join(' · '))+'</small><small>Кинопоиск: '+(kpScore===null?'—':kpScore.toFixed(1))+' · IMDb: '+(imdbScore===null?'—':imdbScore.toFixed(1))+'</small>'+
 (warnings.length?'<small class="rating-warning">'+warnings.map(esc).join(' · ')+'</small>':'<small class="rating-match">Название, год и формат совпадают</small>')+
 '<button id="rating-pick-'+record.id+'-'+id+'" onclick="selectRatingCandidate(\''+record.id+'\','+id+')">Подтвердить вариант</button></div></article>';
}
function ratingReviewMarkup(){
 const rows=privateRows.filter(x=>x.pub&&x.ratingsStatus==='needs_review');
 if(!rows.length)return '';
 const reasonText={provider_year_mismatch:'Год в исходной карточке не совпал с найденной записью.',provider_title_mismatch:'Название найденной записи отличается от названия в медиатеке.',provider_kind_mismatch:'Тип произведения не совпал.',provider_identity_mismatch:'Не удалось подтвердить совпадение по всем признакам.'};
 return '<section class="panel rating-review-panel"><div class="rating-review-heading"><div><h2>Проверка внешних оценок</h2><p class="muted">Нужно подтвердить, какое произведение соответствует твоей карточке. Авторские заметки и оценки не меняются.</p></div><span class="tag">'+rows.length+' на проверке</span></div>'+
 '<div class="rating-review-list">'+rows.map(record=>{
  const review=ratingsReviewById.get(record.id)||{},candidates=Array.isArray(review.candidates)?review.candidates:[];
  const visible=candidates.slice(0,3),rest=candidates.slice(3);
  const targetYear=record.draft?.year||record.year||'год не указан';
  const targetKind=record.draft?.kind||record.kind||'формат не указан';
  const candidateList=items=>items.map(c=>ratingCandidateMarkup(record,c)).join('');
  return '<article class="rating-review-item"><div class="rating-review-title"><div><h3>'+esc(record.draft?.name||record.name)+'</h3><small>В медиатеке: '+esc(targetKind)+' · '+esc(targetYear)+'</small></div><span class="tag">Нужно подтвердить</span></div>'+
   '<p class="muted">'+esc(reasonText[review.reason]||'Автоматическая проверка не смогла однозначно определить произведение.')+'</p>'+
   (visible.length?'<div class="rating-candidate-grid">'+candidateList(visible)+'</div>':'<p class="muted">Варианты не найдены. Совпадение пока не привязано.</p>')+
   (rest.length?'<details class="rating-more"><summary>Показать ещё '+rest.length+' вариантов</summary><div class="rating-candidate-grid">'+candidateList(rest)+'</div></details>':'')+
   '<p class="rating-review-status" id="rating-review-status-'+record.id+'" role="status"></p></article>';
 }).join('')+'</div></section>';
}
library=function(){
 originalLibrary();
 app.insertAdjacentHTML('afterbegin','<div class="row admin-tools"><button onclick="downloadBackup()">Экспорт JSON</button><button onclick="refreshPublishedRatings()">Обновить оценки Кинопоиска и IMDb</button><button onclick="signout()">Выйти</button><p id="ratingsSyncStatus" class="rating-sync-status" role="status"></p></div>');
 app.insertAdjacentHTML('beforeend',ratingReviewMarkup());
};
edit=function(x){originalEdit(x);app.querySelector('#editor').insertAdjacentHTML('beforebegin','<div class="row"><button type="button" onclick="kpRepair(\''+esc(x.id)+'\')">Привязать ссылку Кинопоиска</button></div>');app.querySelector('#editor').insertAdjacentHTML('beforeend','<button onclick="downloadBackup()">Скачать резервную копию</button>');};
render=function(){
  if(!ready)return;
  const [p,id]=location.hash.slice(1).split('/');
  const privateRoute=['library','new','edit'].includes(p);
  document.body.classList.toggle('light',privateRoute);
  if(privateRoute&&!admin){db=[];kpIndex={};loginScreen();return;}
  db=privateRoute?privateRows:publicRows;kpIndex=privateRoute?privateIndex:publicIndex;
  const x=db.find(v=>v.id===id);
  if(p==='library')library();else if(p==='new')startCard();else if(p==='edit'&&x)edit(x);else if(p==='title'&&x)detail(x);else catalog();
};
commit=async function(pub){
  if(!admin||busy||!window.current)return;
  const x=window.current,feedback=document.querySelector('#feedback'),editor=document.querySelector('#editor');
  if(!editor||!feedback)return;
  const d={...x,...x.draft,answers:{...(x.draft||x).answers},states:{...(x.draft||x).states}};
  delete d.draft;
  editor.querySelectorAll('[name]').forEach(el=>{const k=el.name;if(k.startsWith('state-'))d.states[k.slice(6)]=el.value;else if(/^a[0-9]+_/.test(k))d.answers[k.slice(1)]=el.value;else d[k]=el.type==='checkbox'?el.checked:el.value;});
  if(!str(d.name).trim()||editor.querySelector('input:invalid')){feedback.textContent='Проверь название и оценки';return;}
  if(pub&&!confirm('Опубликовать рецензию и ответы анкеты? Личные заметки и черновики останутся закрытыми.'))return;
  busy=true;editor.querySelectorAll('button,input,textarea,select').forEach(e=>e.disabled=true);
  try{
    x.draft=d;getPending(x).dirty=true;await flush(x);
    if(pub){const published={...d,pub:true};delete published.draft;try{const meta=await resolveMetadata(published,{persist:false});if(meta?.status==='ready'){privateIndex[x.id]=sourceFor(meta.metadata.kinopoiskId,{fields:meta.metadata});published.kinopoiskId=String(meta.metadata.kinopoiskId);published.kinopoiskRating=meta.metadata.kinopoiskRating??null;published.imdbRating=meta.metadata.imdbRating??null;}}catch(e){console.warn('Kinopoisk matching skipped:',e.message);}const version=await rpc('nuglyan_commit_card',{p_id:x.id,p_version:versions.get(x.id).version,p_title:published.name.trim(),p_original_json:JSON.stringify(cleanRecord(published)),p_action:'publish',p_card:snapshot(published)},true);versions.get(x.id).version=version;Object.assign(x,published);delete x.draft;feedback.textContent='Карточка опубликована';try{await loadPublic();go('title/'+x.id);}catch(e){feedback.textContent='Карточка опубликована. Не удалось обновить каталог; обновите страницу.';}}
    else feedback.textContent='Черновик сохранён на сервере';
  }catch(e){feedback.textContent=e.message+'; скачайте резервную копию при необходимости.';}
  finally{busy=false;editor.querySelectorAll('button,input,textarea,select').forEach(e=>e.disabled=false);}
};
unpublish=async function(){
  if(!admin||busy||!window.current)return;
  const x=window.current;if(!confirm('Снять карточку с публикации?'))return;busy=true;
  try{await flush(x);const next={...x,pub:false};const version=await rpc('nuglyan_commit_card',{p_id:x.id,p_version:versions.get(x.id).version,p_title:(next.draft?.name||next.name).trim(),p_original_json:JSON.stringify(cleanRecord(next)),p_action:'unpublish',p_card:null},true);versions.get(x.id).version=version;x.pub=false;try{await loadPublic();}catch(e){alert('Публикация снята, но каталог не обновился. Обновите страницу.');}go('library');}catch(e){alert(e.message);}finally{busy=false;}
};
async function resolveMetadata(record,options={}){
 if(!admin||!session||!record?.id)return null;
 if(record.providerPinned&&record.providerMetadata&&!options.action){const meta=record.providerMetadata;privateIndex[record.id]=kpSource(meta);return {status:'ready',metadata:meta,cached:true};}
 const year=Number(record.draft?.year||record.year);
 const body={action:options.action||(options.providerId?'refresh':'search'),entryId:record.id,year:Number.isInteger(year)&&year>=1880&&year<=2100?year:null,isSeries:record.kind==='Сериал'};
 if(options.providerId)body.providerId=Number(options.providerId);
 if(options.confirmed===true)body.confirmed=true;
 const response=await fetch(BASE+'/functions/v1/nuglyan-metadata',{method:'POST',headers:{apikey:KEY,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'});
 const result=await response.json().catch(()=>({error:'invalid_response'}));
 if(!response.ok)throw Error(result.error||'Не удалось получить внешние оценки');
 if(result.status==='ready'&&result.metadata?.kinopoiskId){
   const meta=result.metadata;
   privateIndex[record.id]=sourceFor(meta.kinopoiskId,{fields:meta});
   record.kinopoiskId=String(meta.kinopoiskId);
   record.kinopoiskRating=meta.kinopoiskRating??null;
   record.imdbRating=meta.imdbRating??null;
   record.ratingsUpdatedAt=meta.fetchedAt||new Date().toISOString();
   if(options.persist!==false){await flush(record);await writeRecord(record);}
   if(window.current?.id===record.id)await loadExtras(record,true);
 }
 return result;
}

async function selectRatingCandidate(entryId,providerId){
 if(!admin||!session||busy)return;
 const record=privateRows.find(x=>x.id===entryId&&x.pub);
 const review=ratingsReviewById.get(entryId);
 const candidate=review?.candidates?.find(x=>Number(x.kinopoiskId)===Number(providerId));
 if(!record||!candidate||!review.fingerprint){alert('Вариант устарел. Обнови страницу медиатеки и попробуй снова.');return;}
 const title=str(candidate.title||candidate.originalTitle||'Без названия');
 const format=String(candidate.type||'').toLowerCase();
 const kind=['tv-series','animated-series'].includes(format)||candidate.isSeries===true?'сериал':['movie','cartoon'].includes(format)||candidate.isSeries===false?'фильм':'формат не определён';
 const warnings=ratingCandidateWarnings(record,candidate);
 const warningText=warnings.length?'\n\nВнимание: '+warnings.join('; ')+'.':'';
 if(!confirm('Подтвердить привязку «'+title+'» ('+(candidate.year||'год не указан')+', '+kind+') к карточке «'+(record.draft?.name||record.name)+'»?'+warningText+'\n\nПосле подтверждения оценки Кинопоиска и IMDb появятся в карточке.'))return;
 const localStatus=document.getElementById('rating-review-status-'+entryId);
 const button=document.getElementById('rating-pick-'+entryId+'-'+providerId);
 if(button)button.disabled=true;
 if(localStatus)localStatus.textContent='Проверяем выбранную запись и сохраняем оценки…';
 busy=true;
 try{
  const versionState=versions.get(record.id);
  if(!versionState)throw Error('Обнови страницу и повтори попытку.');
  const result=await rpc('nuglyan_confirm_cached_rating',{p_id:record.id,p_version:versionState.version,p_provider_id:Number(providerId),p_fingerprint:review.fingerprint},true);
  if(result!==true)throw Error('Подтверждение не сохранено');
  ratingsReviewById.delete(record.id);
  await loadPublic();
  await hydratePrivate();
  db=privateRows;kpIndex=privateIndex;
  render();
  const status=document.getElementById('ratingsSyncStatus');
  if(status)status.textContent='Совпадение подтверждено: '+(record.draft?.name||record.name)+'. Оценки сохранены.';
 }catch(e){
  if(localStatus)localStatus.textContent='Не удалось сохранить: '+e.message;
  const status=document.getElementById('ratingsSyncStatus');
  if(status)status.textContent='Ошибка проверки: '+e.message;
  if(button)button.disabled=false;
 }finally{busy=false;}
}
let ratingRefreshTask=null;
async function refreshPublishedRatings(force=false){
 if(!admin||!session){const el=document.getElementById('ratingsSyncStatus');if(el)el.textContent='Сначала войдите в личный кабинет администратора.';return {updated:0,failed:0};}
 if(ratingRefreshTask)return ratingRefreshTask;
 ratingRefreshTask=(async()=>{
  const cutoff=Date.now()-30*24*60*60*1000;
  const privateById=new Map(privateRows.map(x=>[x.id,x]));
  const jobs=publicRows.filter(pub=>{
   const metadataStatus=privateById.get(pub.id)?.ratingsStatus;
   if(!force&&(metadataStatus==='ready'||metadataStatus==='needs_review'))return false;
   const fetched=Date.parse(pub.ratingsUpdatedAt||'');
   const hasAnyRating=pub.kinopoiskRating!=null||pub.imdbRating!=null;
   const stale=Number.isFinite(fetched)&&fetched<cutoff;
   // Existing scores without a timestamp are kept; do not re-fetch populated cards.
   return force||(!hasAnyRating)||stale;
  });
  let updated=0,failed=0,skipped=0,needsReview=0;
  const status=()=>document.getElementById('ratingsSyncStatus');
  const report=message=>{if(status())status().textContent=message;};
  if(!jobs.length){const pendingReview=privateRows.filter(x=>x.ratingsStatus==='needs_review').length;report(publicRows.length?'Внешние оценки актуальны. На ручной проверке: '+pendingReview+'.':'В медиатеке пока нет опубликованных произведений.');return {updated,failed,skipped,needsReview:pendingReview};}
  report('Обновляем оценки: 0 из '+jobs.length+'…');
  for(let i=0;i<jobs.length;i++){
   const pub=jobs[i],record=privateById.get(pub.id);
   if(!record){skipped++;report('Обновляем оценки: '+(i+1)+' из '+jobs.length+' · успешно '+updated+' · на проверке '+needsReview+' · ошибок '+failed+' · пропущено '+skipped);continue;}
   try{
    if(!record.kinopoiskId&&pub.kinopoiskId)record.kinopoiskId=pub.kinopoiskId;
    const result=await resolveMetadata(record,{providerId:pub.kinopoiskId,persist:false});
    if(result?.status==='needs_review'){
     // Candidate list and review state are already persisted in kinoteka_metadata.
     // Do not republish a public card just to store an internal review flag.
     record.ratingsStatus='needs_review';
     ratingsReviewById.set(record.id,{fingerprint:JSON.stringify([record.draft?.name||record.name,Number(record.draft?.year||record.year)>=1880&&Number(record.draft?.year||record.year)<=2100?Number(record.draft?.year||record.year):null,record.kind==='Сериал']),reason:result.reason||null,candidates:Array.isArray(result.candidates)?result.candidates:[],checkedAt:new Date().toISOString()});
     needsReview++;
    }else{
     if(result?.status!=='ready')throw Error('metadata_not_ready');
     record.ratingsStatus='ready';
     ratingsReviewById.delete(record.id);
     const version=await rpc('nuglyan_commit_card',{p_id:record.id,p_version:versions.get(record.id).version,p_title:str(record.draft?.name||record.name).trim(),p_original_json:JSON.stringify(cleanRecord(record)),p_action:'publish',p_card:snapshot(record)},true);
     versions.get(record.id).version=version;
     updated++;
    }
   }catch(e){failed++;console.warn('Не удалось обновить оценки для '+pub.name+':',e);}
   report('Обновляем оценки: '+(i+1)+' из '+jobs.length+' · успешно '+updated+' · на проверке '+needsReview+' · ошибок '+failed+' · пропущено '+skipped);
   await new Promise(resolve=>setTimeout(resolve,180));
  }
  await loadPublic();
  const route=location.hash.slice(1).split('/')[0];
  if(route==='library'){render();report('Готово: обновлено '+updated+' из '+jobs.length+'. На ручной проверке: '+needsReview+'. Ошибок: '+failed+'.');}
  else if(route==='title'){db=publicRows;kpIndex=publicIndex;render();}
  else if(route!=='edit'){db=publicRows;kpIndex=publicIndex;}
  return {updated,failed,skipped,needsReview};
 })().finally(()=>{ratingRefreshTask=null;});
 return ratingRefreshTask;
}


startCard=function(){
 app.innerHTML='<h1>Новое произведение</h1><form class="panel createCard">'+kpImportMarkup()+'<label>Название<input name="title" autocomplete="off"></label><label>Формат<select name="kind"><option>Сериал</option><option>Фильм</option></select></label><button class="primary" type="submit">Добавить в медиатеку</button><p class="create-status" role="status"></p></form>';
 const form=app.querySelector('form');kpBind(form);
 form.onsubmit=async ev=>{ev.preventDefault();if(!admin||busy)return;busy=true;const data=new FormData(form),controls=[...form.querySelectorAll('button,input,textarea,select')];controls.forEach(e=>e.disabled=true);
 try{const meta=await kpRead(data),name=meta?kpTitle(meta):str(data.get('title')).trim(),kind=meta?kpKind(meta):data.get('kind');
 if(!name)throw Error('Укажи название или ссылку Кинопоиска.');
 const existing=kpExisting(meta,name,kind);if(existing){go('edit/'+existing.id);return;}
 const x=await kpCreate(name,kind,meta);go('edit/'+x.id);if(!meta)resolveMetadata(x).catch(()=>{});
 }catch(err){form.querySelector('.create-status').textContent=err.message;}finally{busy=false;controls.forEach(e=>e.disabled=false);}
 };
};
loadExtras=async function(record,editing){
  const board=app.querySelector('.scoreboard'),status=app.querySelector('.sourceStatus');if(!board)return;
  for(const [k,v] of [['kp',record.kinopoiskRating],['imdb',record.imdbRating]])board.querySelector('[data-rating="'+k+'"]').textContent=v==null?'—':Number(v).toFixed(1);
  const date=record.ratingsUpdatedAt?new Date(record.ratingsUpdatedAt):null;
  const dateLabel=date&&!Number.isNaN(date.getTime())?'Обновлено '+date.toLocaleDateString('ru-RU'):'';
  const dateNode=board.querySelector('.ratingDate');if(dateNode)dateNode.textContent=dateLabel;
  if(status)status.textContent=record.ratingsStatus==='needs_review'?'Нужно проверить соответствие карточки Кинопоиска.':kp(record)?'Справка и внешние оценки загружены.':'Точное совпадение в Кинопоиске не найдено; внешние оценки не добавлены.';
};
reviewList=function(record){
  const review=str(record.review),note=str(record.note),content=review||note;
  if(!content)return '<p>Рецензия появится после публикации.</p>';
  return (review?'':'<small class="muted">Из таблицы · пересказ впечатлений</small>')+'<ul class="reviewPoints">'+content.split(/\r?\n/).map(line=>'<li>'+esc(line)+'</li>').join('')+'</ul>';
};

/* Free, server-backed search over public cards only. */
let searchMode='title', searchResult={key:'',state:'idle',hits:new Map(),message:''}, searchRun=0;
function parseSearch(raw,kind,mode){
  const clean=String(raw).trim().slice(0,200), norm=clean.toLowerCase().replaceAll('ё','е');
  const selected=kind==='Фильм'?'film':kind==='Сериал'?'series':null;
  if(mode==='title')return {term:clean,type:selected,strict:false,excluded:'',unsupported:false};
  const film=/(^|\s)фильм(?:ы|а|ов)?(?=$|[\s,.!?])/.test(norm), series=/(^|\s)сериал(?:ы|а|ов)?(?=$|[\s,.!?])/.test(norm);
  let term=norm, strict=false, excluded='';
  term=term.replace(/(?:^|\s)без\s+мистик[аиу]?(?=$|[\s,.!?])/g,()=>{strict=true;return ' ';});
  term=term.replace(/(?:^|\s)без\s+([а-яa-z-]+(?:\s+[а-яa-z-]+)?)[.!?]*$/g,(_,v)=>{excluded=v;return ' ';});
  const unsupported=/(?:^|\s)(?:без|не|кроме)(?=$|\s)/.test(term);
  term=term.replace(/(?:^|\s)(?:хочу|посмотреть|смотреть|подбери|покажи|найди|пожалуйста|что-нибудь|что-то|мне|кино|фильмы?|сериалы?|вечером|вечер|посоветуй|на|для)(?=$|[\s,.!?])/g,' ').replace(/[,.!?;]+/g,' ').replace(/\s+/g,' ').trim();
  return {term,type:selected||(film&&!series?'film':series&&!film?'series':null),strict,excluded,unsupported};
}
const searchKey=()=>JSON.stringify([q,kind,searchMode]);
const isCatalogRoute=()=>!['library','new','edit','title','feed','thread'].includes(location.hash.slice(1).split('/')[0]);
async function runCatalogSearch(key){
  const run=++searchRun,mode=searchMode,p=parseSearch(q,kind,mode);
  searchResult={key,state:'loading',hits:new Map(),message:''};
  try{
    let rows=[],message='';
    const eligible=x=>(!p.type||(x.kind==='Фильм'?'film':'series')===p.type)&&(!p.strict||x.noMystic===true);
    if(p.unsupported){message='Уточни запрос: например «детектив без мистики». Другие отрицательные условия пока не поддерживаются полностью.';}
    else if(!p.term&&!p.strict&&!p.excluded){message='Добавь название, тему или настроение.';}
    else if(!p.term&&!p.strict){message='Добавь тему или жанр к исключению.';}
    else if(!p.term){rows=publicRows.filter(eligible).map(x=>({entry_id:x.id,score:1,reasons:['Отсутствие мистики подтверждено автором']}));}
    else if(mode==='title'){rows=await rpc('kinoteka_search',{p_query:p.term,p_type:p.type,p_limit:50,p_offset:0});}
    else{
      rows=await rpc('kinoteka_recommend',{p_query:p.term,p_type:p.type,p_exclude:p.excluded,p_limit:30});
      const exact=publicRows.filter(x=>eligible(x)&&!p.excluded&&x.name.toLowerCase().replaceAll('ё','е')===p.term);
      for(const x of exact){rows=rows.filter(r=>r.entry_id!==x.id);rows.unshift({entry_id:x.id,score:1000,reasons:['Точное совпадение названия']});}
    }
    const lookup=new Map(publicRows.map(x=>[x.id,x]));
    const hits=new Map(rows.filter(r=>lookup.has(r.entry_id)&&eligible(lookup.get(r.entry_id))).map(r=>[r.entry_id,{score:Math.max(0.01,Number(r.score??r.relevance)||0),reasons:list(r.reasons).length?list(r.reasons):['Совпадение в каталоге']}]));
    if(p.strict&&!p.unsupported)message='Показываем только карточки с подтверждённым автором отсутствием мистики.';
    if(p.excluded)message+=(message?' ':'')+'Исключение по упоминаниям: '+p.excluded+'. Отсутствие темы не гарантируется.';
    if(run!==searchRun||key!==searchKey())return;
    searchResult={key,state:'done',hits,message};
  }catch(e){if(run!==searchRun||key!==searchKey())return;searchResult={key,state:'error',hits:new Map(),message:'Поиск временно недоступен. Попробуй ещё раз.'};}
  if(isCatalogRoute()){
    const input=document.querySelector('#catalogSearch input[name=query]'),draft=input?.value;
    render();
    if(draft!==undefined&&draft!==q){const next=document.querySelector('#catalogSearch input[name=query]');if(next)next.value=draft;}
  }
}
search=function(value){q=String(value||'').trim().slice(0,200);searchRun++;searchResult={key:'',state:'idle',hits:new Map(),message:''};render();};
function setSearchMode(mode){if(!['title','recommend'].includes(mode)||mode===searchMode)return;searchMode=mode;kind='';genre='';nugResetExact();nugResetMood();sort='';search('');}
rank=function(x){return !q?1:searchMode==='title'?nugTitleRank(x,q):(searchResult.hits.get(x.id)?.score||0);};
const originalSearchCard=card, originalCatalog=catalog;
card=function(x){
  if(searchMode==='title'||!q||!searchResult.hits.has(x.id))return originalSearchCard(x);
  const hit=searchResult.hits.get(x.id);
  return '<article>'+link('title/'+x.id,'<div class="poster">'+img(x)+(x.recommended?'<span class="recommended-tag">★ Вероничка советует!</span>':'')+'<div class="cap"><strong>'+esc(x.name)+'</strong><small>'+esc([x.genre,x.year].filter(Boolean).join(' · '))+'</small>'+nugRatings(x)+'</div></div>')+'<p class="reason">'+hit.reasons.map(esc).join(' · ')+(x.atmos?' · '+esc(x.atmos):'')+'</p></article>';
};
catalog=function(){
  if(q&&searchMode==='recommend'&&searchResult.key!==searchKey())runCatalogSearch(searchKey());
  originalCatalog();
  const bar=app.querySelector('.bar');
  if(admin&&bar)bar.querySelector('.catalog-controls')?.insertAdjacentHTML('beforeend',btn('Добавить произведение',"go('new')",'primary'));
  if(bar&&(location.hash==='#catalog'||q))bar.insertAdjacentHTML('beforebegin','<div class="row filters" aria-label="Режим поиска">'+btn('Подбор по настроению',"setSearchMode('recommend')",searchMode==='recommend'?'active':'')+btn('Поиск по каталогу',"setSearchMode('title')",searchMode==='title'?'active':'')+'</div>');
  
  const input=app.querySelector('input[name=query]');if(input)input.maxLength=200;
  if(!q&&location.hash!=='#catalog')nugHomeSections(bar);else nugCatalogLayout(bar);
  if(!q||searchMode==='title')return;
  const h=bar?.querySelector('h2');if(h&&searchMode==='recommend')h.firstChild.textContent='Подборка для тебя ';
  const empty=app.querySelector('.grid')?.nextElementSibling;
  if(searchResult.state==='loading'){if(h?.querySelector('small'))h.querySelector('small').textContent='…';if(empty)empty.textContent='Ищем в коллекции…';}
  if(searchResult.state==='error'&&empty){empty.textContent=searchResult.message;empty.insertAdjacentHTML('beforeend',' '+btn('Повторить',"search(q)"));}
  if(searchResult.message&&searchResult.state!=='error')app.querySelector('.grid')?.insertAdjacentHTML('beforebegin','<p class="server-status" role="status">'+esc(searchResult.message)+'</p>');
  if(searchResult.state==='done'&&searchResult.hits.size)app.insertAdjacentHTML('beforeend','<p class="muted">Поиск по опубликованным карточкам. '+(searchMode==='recommend'?'До 30 совпадений; подбор по словам и авторским оценкам, не гарантия всех пожеланий.':'До 50 совпадений.')+'</p>');
};

function catalogWatchingThreads(){return threads.filter(t=>!t.archived&&t.status==='watching'&&recordById(t.titleId)).sort((a,b)=>{const aSeries=recordById(a.titleId).kind==='Сериал',bSeries=recordById(b.titleId).kind==='Сериал';return Number(bSeries)-Number(aSeries)||new Date(b.updatedAt)-new Date(a.updatedAt)})}
function catalogWatchingBanner(){
 if(watchError)return '<section class="catalog-watch hero catalog-watch-empty"><h1>Что посмотреть сегодня?</h1><p class="catalog-watch-copy" role="status">'+esc(watchError)+'</p></section>';
 const active=catalogWatchingThreads();
 if(!active.length)return '<section class="catalog-watch hero catalog-watch-empty"><span class="eyebrow">вероничка советует!</span><h1>Что посмотреть сегодня?</h1><p class="catalog-watch-copy">Пока новый просмотр не начался, загляни в коллекцию — здесь уже есть из чего выбрать.</p></section>';
 const t=active.find(x=>x.id===catalogFeaturedId)||active[0];catalogFeaturedId=t.id;const x=recordById(t.titleId),index=active.indexOf(t);
 const cover='<div class="catalog-watch-cover detailPoster">'+img(x)+'</div>';
 const controls=active.length>1?'<div class="catalog-watch-switch"><button type="button" aria-label="Предыдущий тред" onclick="catalogShift(-1)">‹</button><span aria-live="polite">'+(index+1)+' / '+active.length+'</span><button type="button" aria-label="Следующий тред" onclick="catalogShift(1)">›</button></div>':'';
 return '<div class="nug-hero-wrap"><section class="hero catalog-watch" aria-label="Вероничка смотрит сейчас">'+kpBackdrop(x)+'<div class="catalog-watch-main"><div class="catalog-watch-info"><span class="eyebrow badge pink">Смотрю сейчас</span><h1>'+esc(x.name)+'</h1><p class="catalog-watch-meta">'+esc([x.kind,x.year,x.genre].filter(Boolean).join(' · '))+'</p><p class="catalog-watch-progress">'+esc(wfProgress(t))+'</p>'+(x.desc?'<p class="catalog-watch-synopsis">'+esc(x.desc)+'</p>':'')+'<div class="hero-actions"><a class="catalog-watch-link" href="#thread/'+esc(t.id)+'">Читать впечатления <span aria-hidden="true">↗</span></a><a class="nug-hero-more" href="#title/'+esc(x.id)+'">Подробнее</a></div></div><div class="catalog-watch-art">'+cover+'</div></div>'+'<p class="catalog-watch-copy">Вероничка смотрит сейчас. Скоро поделится рецензией, а пока загляни в рекомендации — или смотри вместе!</p></section>'+controls+'</div>';
}
function catalogShift(delta){const active=catalogWatchingThreads();if(!active.length)return;const index=Math.max(0,active.findIndex(x=>x.id===catalogFeaturedId));catalogFeaturedId=active[(index+delta+active.length)%active.length].id;const el=document.querySelector('.nug-hero-wrap');if(el){const focus=document.activeElement?.getAttribute('aria-label');el.outerHTML=catalogWatchingBanner();if(focus)document.querySelector('.catalog-watch-switch button[aria-label="'+focus+'"]')?.focus();}}

function wfName(x){return x?.name||'Без названия'}
function wfProgress(t){let n=t.currentEpisode||0;return recordById(t.titleId)?.kind==='Фильм'?'Фильм · '+statusLabel(t.status):(n?'Сезон '+(t.season||1)+' · '+n+' серия'+(t.totalEpisodes?' из '+t.totalEpisodes:''):'До просмотра')}
function wfShort(t){return recordById(t.titleId)?.kind==='Фильм'?'Фильм':(t.currentEpisode||0)+' серия'+(t.totalEpisodes?' из '+t.totalEpisodes:'')}
function wfBar(t){if(!t.totalEpisodes)return '';const value=Math.max(0,Math.min(t.totalEpisodes,t.currentEpisode||0));return '<div class="wf-bar" role="progressbar" aria-label="Прогресс просмотра" aria-valuemin="0" aria-valuemax="'+t.totalEpisodes+'" aria-valuenow="'+value+'"><i style="width:'+100*value/t.totalEpisodes+'%"></i></div>'}
function wfState(t){return '<span class="tag stateTag '+esc(t.status)+'">'+({watching:'▶ ',paused:'Ⅱ ',completed:'✓ ',dropped:'⊘ '})[t.status]+esc(statusLabel(t.status))+'</span>'}
function wfCard(t){const x=recordById(t.titleId);return '<article class="panel wf-card">'+wfCover(x)+'<div class="wf-card-main">'+wfState(t)+'<h3>'+esc(wfName(x))+'</h3><p>'+esc(wfShort(t))+'</p>'+wfBar(t)+'<p>'+esc(wfDesc(x))+'</p><a class="wf-btn" href="#'+(t.archived?'title/'+t.titleId:'thread/'+t.id)+'">'+(t.archived?'В карточку':'Открыть тред')+'　→</a></div></article>'}
function wfFeedPost(t,p){const x=recordById(t.titleId);return '<article class="panel wf-feedpost feed-card"><div class="author-line"><span class="wf-author" aria-hidden="true">В</span><div><b>Вероника</b><small>'+esc(p.episode?'Серия '+p.episode:'Заметка')+' · '+esc(rel(p.createdAt))+'</small></div>'+(isAuth()?'<button class="wf-ellipsis" aria-label="Редактировать пост" onclick="wfEditPost(\''+esc(t.id)+'\',\''+esc(p.id)+'\')">···</button>':'')+'</div><div class="feed-cover">'+wfCover(x)+'</div><div class="wf-post-body"><h2><a href="#thread/'+esc(t.id)+'">'+esc(wfName(x))+'</a></h2><p>'+esc(p.text)+'</p><div class="row">'+wfState(t)+'<a class="wf-btn" href="#thread/'+esc(t.id)+'">Открыть тред →</a></div></div></article>'}
function wfFilterSet(v){wfFilter=v;render()}
function wfLayoutSet(){wfLayout=wfLayout==='cards'?'dashboard':'cards';render()}
function feedView(){const author=isAuth(),layout=author?wfLayout:'cards',active=threads.filter(t=>!t.archived&&recordById(t.titleId)),visible=author?threads.filter(t=>recordById(t.titleId)&&(wfFilter==='all'?!t.archived:t.status===wfFilter)):active,posts=active.flatMap(t=>t.posts.map(p=>({t,p}))).sort((a,b)=>Date.parse(b.p.createdAt)-Date.parse(a.p.createdAt));const latest=posts.filter(({t},i)=>posts.findIndex(z=>z.t.id===t.id)===i);if(!author){app.innerHTML='<section class="wf-hero"><h1>Лента просмотра</h1><p>Впечатления и заметки во время просмотра.</p></section><section class="home-section public-watch"><h2>Смотрю сейчас</h2>'+(active.length?nugRail(active.map(t=>nugWatchCard(t,true)).join(''),'feed-watching',true):'<p class="muted">Нет активных просмотров</p>')+'</section><section class="feed-grid">'+(latest.map(({t,p})=>wfFeedPost(t,p)).join('')||'<p class="muted">Пока нет записей.</p>')+'</section>';return;}let filt=[['all','Все'],['watching','Смотрю'],['paused','Пауза'],['dropped','Брошено'],['completed','Завершено']].map(([v,n])=>'<button class="'+(wfFilter===v?'active':'')+'" onclick="wfFilterSet(\''+v+'\')">'+n+'</button>').join('');let help='<aside class="panel wf-help"><h2>Как это работает</h2>'+[['▷','1. Начни смотреть сериал','Добавь тред и укажи, на какой серии ты сейчас.'],['✎','2. Пиши посты после серий','Делись впечатлениями, теориями и заметками во время просмотра.'],['✓','3. Заверши и перенеси всё в карточку','Когда досмотришь, сохрани итоговые мысли в карточке сериала.']].map(([i,h,p])=>'<div class="wf-step"><div class="wf-symbol">'+i+'</div><div><b>'+h+'</b><p>'+p+'</p></div></div>').join('')+'</aside>';let hero='<section class="wf-hero"><h1>'+ (layout==='cards'?'Смотрю сейчас':'Лента просмотра')+'</h1>'+(author?'<p>'+ (layout==='cards'?'Веди заметки по сериям, пока смотришь сериал':'Параллельно веди заметки по нескольким сериалам')+'</p>':'')+'<div class="row">'+(isAuth()?'<button class="primary" onclick="wfNew()">＋ Начать новый тред</button><button onclick="wfQuick()">✎ Новый пост</button>':'')+'</div></section>';let filter=author?'<div class="row wf-filter">'+filt+'<button class="wf-switch" onclick="wfLayoutSet()">'+(layout==='cards'?'☷ Общая лента':'▦ Карточки')+'</button></div>':'';let cards=visible.map(wfCard).join('')||'<div class="panel wf-empty">Здесь пока нет тредов.</div>';let stream=(layout==='cards'?latest:posts).map(({t,p})=>wfFeedPost(t,p)).join('')||'<div class="panel wf-empty">Пока нет записей.</div>';app.innerHTML=hero+(layout==='cards'?filter+'<section class="wf-grid">'+cards+'</section><section class="wf-bottom"><div><h2>Последние записи</h2>'+stream+'</div>'+(author?help:'')+'</section>':'<div class="wf-stats">'+[['Активных тредов',active.length],['Постов в активной ленте',posts.length],['Брошено',threads.filter(t=>t.status==='dropped').length]].map(([n,v])=>'<div class="panel wf-stat">'+n+'<strong>'+v+'</strong></div>').join('')+'</div>'+filter+'<div class="wf-bottom"><div class="wf-listgrid">'+cards+'</div><div><h2>Общая лента</h2>'+stream+'</div></div>')}
function wfPostLabel(p,x){return x?.kind==='Фильм'?'Впечатление':p.episode?'Серия '+p.episode:'До просмотра'}
function wfTimeline(t,archive=false){let x=recordById(t.titleId);return t.posts.map(p=>'<article class="panel wf-threadpost"><span class="wf-author">В</span><div class="wf-post-body"><div class="wf-post-head">'+(archive?'':'<b>Вероника</b>')+'<small class="muted">'+esc(rel(p.createdAt))+'</small>'+(x?.kind==='Фильм'?'':'<span class="tag">Сезон '+(p.season||1)+'</span>')+'<span class="tag">'+esc(wfPostLabel(p,x))+'</span></div><p class="wf-posttext">'+esc(p.text)+'</p></div>'+(isAuth()&&!archive?'<button class="wf-ellipsis" aria-label="Редактировать пост" onclick="wfEditPost(\''+esc(t.id)+'\',\''+esc(p.id)+'\')">···</button>':'')+'</article>').join('')||'<div class="panel wf-empty">Пока нет заметок.</div>'}
function wfHero(x,t,archive=false){return '<section class="panel wf-detailhero">'+kpBackdrop(x)+wfCover(x)+'<div><span class="eyebrow">'+esc(x.kind)+'</span><h1>'+esc(x.name)+'</h1>'+(archive?'<p>'+esc([x.year,x.country,x.genre].filter(Boolean).join(' · '))+'</p><p><span class="tag stateTag">'+(t.status==='dropped'?'⊘ Брошено'+(x.kind==='Сериал'?' на '+t.currentEpisode+' серии':''):'✓ Досмотрено')+'</span></p>':'<span class="tag stateTag">'+esc(statusLabel(t.status))+' · '+esc(wfShort(t))+'</span><p>'+esc(wfDesc(x))+'</p>')+'</div></section>'}
function wfChecks(items){return items.map(([i,x])=>'<div class="wf-check"><i>'+i+'</i><span>'+x+'</span></div>').join('')}
function threadView(t){if(t.archived){go('title/'+t.titleId);return}let x=recordById(t.titleId);let composer=isAuth()?'<section class="panel wf-composer"><h2>✎　Новый пост</h2><form class="wf-form" onsubmit="event.preventDefault();wfAddPost(\''+esc(t.id)+'\',this)"><textarea id="wfPostText" name="text" required placeholder="Что думаешь после просмотра?">'+esc(wfDrafts.get(t.id)?.text||'')+'</textarea><div class="row"><div class="wf-controls">'+(x.kind==='Фильм'?'':'<select name="season" aria-label="Сезон">'+Array.from({length:Math.min(1000,Math.max(10,t.season||1))},(_,i)=>'<option value="'+(i+1)+'" '+((wfDrafts.get(t.id)?.season??t.season??1)===i+1?'selected':'')+'>Сезон '+(i+1)+'</option>').join('')+'</select><select name="episode" aria-label="Серия"><option value="0" '+((wfDrafts.get(t.id)?.episode??t.currentEpisode??0)===0?'selected':'')+'>До просмотра</option>'+Array.from({length:Math.min(10000,Math.max(t.totalEpisodes||30,t.currentEpisode||0))},(_,i)=>'<option value="'+(i+1)+'" '+((wfDrafts.get(t.id)?.episode??t.currentEpisode)===i+1?'selected':'')+'>Серия '+(i+1)+'</option>').join('')+'</select>')+'</div><button class="primary">Опубликовать</button></div></form></section>':'';app.innerHTML='<a class="wf-back" href="#feed">‹ Назад к тредам</a>' +wfHero(x,t)+(isAuth()?'<div class="row kp-repair-row"><button type="button" onclick="kpRepair(\''+esc(x.id)+'\')">Привязать ссылку Кинопоиска</button></div>':'')+'<div class="wf-threadgrid"><div>'+composer+wfTimeline(t)+'</div><aside class="wf-side"><section class="panel"><h2>Статус треда</h2><b>'+esc(statusLabel(t.status))+' · '+esc(wfShort(t))+'</b>'+wfBar(t)+'<div class="row">'+(t.moods||[]).map(m=>'<span class="tag">'+esc(m)+'</span>').join('')+'</div>'+(isAuth()?'<div class="row"><button onclick="wfPause(\''+esc(t.id)+'\')">'+(t.status==='paused'?'▶ Продолжить':'Ⅱ Пауза')+'</button><button onclick="wfFinish(\''+esc(t.id)+'\',\'dropped\')">× Бросить</button><button onclick="wfFinish(\''+esc(t.id)+'\',\'completed\')">✓ Завершить просмотр</button><button onclick="wfEditProgress(\''+esc(t.id)+'\')">Изменить прогресс</button></div>':'')+'</section>'+(isAuth()?'<section class="panel"><h2>Что перейдёт в карточку</h2>'+wfChecks([['◯','все посты по сериям'],['☆','итоговая оценка'],['✓','статус: досмотрено / брошено'],['☷','короткий вывод']])+'</section>':'')+'</aside></div>'}
function wfQuick(){wfGuard(()=>{let a=threads.filter(t=>!t.archived);if(!a.length)return wfNew();wfDialog('Новый пост','<label>Выбери тред<select name="id">'+a.map(t=>'<option value="'+esc(t.id)+'">'+esc(wfName(recordById(t.titleId)))+'</option>').join('')+'</select></label>',f=>{go('thread/'+f.get('id'));setTimeout(()=>document.querySelector('#wfPostText')?.focus(),50)},'Продолжить')})}

/* Watch feed v7: only explicit public watch data; existing private catalog and Auth unchanged. */
let threads=[], wfFilter='all', wfLayout='cards', catalogFeaturedId=null, wfSaving=false, watchError='';
const wfDrafts=new Map();
const WATCH_TABLE='/rest/v1/nuglyan_watch_threads';
const timestamp=()=>new Date().toISOString();
const isAuth=()=>admin===true;
const threadById=id=>threads.find(t=>t.id===id);
const recordById=id=>publicRows.find(x=>x.id===id);
const activeThreadByTitle=id=>threads.find(t=>t.titleId===id&&!t.archived);
const statusLabel=status=>({watching:'Смотрю',paused:'Пауза',completed:'Завершено',dropped:'Брошено'}[status]||status);
const verdictLabel=verdict=>({yes:'советую',no:'не советую',maybe:'с оговорками'}[verdict]||'');
function rel(iso){const time=new Date(iso);return Number.isNaN(time.getTime())?'':time.toLocaleString('ru-RU',{dateStyle:'medium',timeStyle:'short'});}
function wfCover(x){return '<div class="wf-cover">'+(x?img(x):'<span>—</span>')+'</div>';}
const wfDesc=x=>x?.desc||'';
function wfGuard(fn){if(!isAuth()||wfSaving)return;if(watchError){alert(watchError);return;}return fn();}
function wfNumber(n,min,max){n=Number(n);if(!Number.isInteger(n)||n<min||n>max)throw Error('Проверь сезон и количество серий');return n;}
function wfProgressValues(f){const season=wfNumber(f.get('season')||1,1,1000),ep=wfNumber(f.get('ep')||0,0,10000),total=wfNumber(f.get('total')||0,0,10000);if(total&&ep>total)throw Error('Просмотрено больше серий, чем указано всего.');return {season,currentEpisode:ep,totalEpisodes:total};}
function wfPayload(t){
 if(!uuid(t.id)||!uuid(t.titleId)||!['watching','paused','completed','dropped'].includes(t.status))throw Error('Некорректный тред');
 if(Boolean(t.archived)!==['completed','dropped'].includes(t.status))throw Error('Некорректный статус');
 const season=wfNumber(t.season||1,1,1000),currentEpisode=wfNumber(t.currentEpisode||0,0,10000),totalEpisodes=wfNumber(t.totalEpisodes||0,0,10000);
 if(totalEpisodes&&currentEpisode>totalEpisodes)throw Error('Проверь количество серий');
 const posts=(t.posts||[]).map(p=>{if(!uuid(p.id)||typeof p.text!=='string'||!p.text.trim())throw Error('Пост не может быть пустым');return {id:p.id,season:wfNumber(p.season||1,1,1000),episode:wfNumber(p.episode||0,0,10000),text:p.text,createdAt:p.createdAt};});
 const payload={id:t.id,titleId:t.titleId,status:t.status,archived:!!t.archived,season,currentEpisode,totalEpisodes,createdAt:t.createdAt,updatedAt:t.updatedAt,posts};
 if(t.archived){payload.summary=str(t.summary);payload.verdict=['yes','no','maybe'].includes(t.verdict)?t.verdict:'unset';payload.rating=t.rating==null?null:score(t.rating);}
 return payload;
}
async function loadWatchThreads(){
 try{
  const rows=await readAll(WATCH_TABLE+'?select=id,entry_id,payload,revision&order=id');
  threads=rows.filter(r=>recordById(r.entry_id)).map(r=>({...wfPayload({...r.payload,id:r.id,titleId:r.entry_id}),revision:r.revision}));
  watchError='';
 }catch(e){threads=threads.filter(t=>recordById(t.titleId));watchError='Лента временно недоступна. Обнови страницу.';console.warn('Watch feed:',e);}
}
const loadPublicBeforeWatch=loadPublic;
loadPublic=async function(){await loadPublicBeforeWatch();await loadWatchThreads();};
function wfRemember(t,revision){
 const value={...t,revision};const idx=threads.findIndex(v=>v.id===t.id);
 if(idx<0)threads.unshift(value);else threads[idx]=value;
}
async function wfPersist(t,previous){
 if(!admin||!session)throw Error('Нет доступа');
 if(watchError)throw Error('Лента недоступна. Обнови страницу перед сохранением.');
 const payload=wfPayload({...t,updatedAt:timestamp()});
 if(previous?.archived)throw Error('Тред уже завершён');
 if(previous&&previous.titleId!==payload.titleId)throw Error('Нельзя изменить произведение треда');
 const body={id:payload.id,entry_id:payload.titleId,payload,revision:1};
 if(!previous){
  const rows=await request(WATCH_TABLE+'?select=id,revision',{method:'POST',auth:true,prefer:'return=representation',body});
  if(rows?.length!==1)throw Error('Создание треда не подтверждено');
  wfRemember(payload,rows[0].revision);return;
 }
 if(payload.archived){
  const record=privateRows.find(x=>x.id===payload.titleId);
  if(!record)throw Error('Карточка недоступна');
  await flush(record);
  const result=await rpc('nuglyan_finish_watch',{p_id:payload.id,p_revision:previous.revision,p_entry_version:versions.get(record.id)?.version,p_payload:payload},true);
  if(!result||!Number.isInteger(result.revision))throw Error('Завершение не подтверждено');
  wfRemember(payload,result.revision);
  if(payload.rating!=null){record.score=payload.rating;if(record.draft)record.draft.score=payload.rating;if(versions.has(record.id))versions.get(record.id).version=result.entryVersion;}
  try{await loadPublic();}catch(e){alert('Тред сохранён. Обнови страницу, чтобы увидеть обновлённую карточку.');}
  return;
 }
 const rows=await request(WATCH_TABLE+'?id=eq.'+payload.id+'&revision=eq.'+previous.revision+'&select=id,revision',{method:'PATCH',auth:true,prefer:'return=representation',body:{payload,revision:previous.revision+1}});
 if(rows?.length!==1)throw Error('Тред изменился на другом устройстве. Скопируй текст и обнови страницу.');
 wfRemember(payload,rows[0].revision);
}
let wfDialogOrigin=null;
function wfClose(){const d=document.getElementById('wfDialog');if(!d)return;d.close();d.remove();const origin=wfDialogOrigin;wfDialogOrigin=null;if(origin?.isConnected)origin.focus();}
function wfCancel(){const d=document.getElementById('wfDialog');if(!d||wfSaving)return;if(d.dataset.dirty==='true'&&!d.classList.contains('account-dialog')&&!confirm('Закрыть окно без сохранения введённых данных?'))return;wfClose();}
function wfDialog(title,body,handler,label='Сохранить'){
 wfClose();wfDialogOrigin=document.activeElement;const d=document.createElement('dialog');d.id='wfDialog';d.setAttribute('aria-label',title);
 if(['Личный кабинет','Вход в личный кабинет'].includes(title))d.classList.add('account-dialog');
 d.innerHTML='<h2>'+esc(title)+'</h2><form class="wf-form">'+body+'<div class="wf-dialog-actions"><button type="button" onclick="wfCancel()">Отмена</button><button type="submit" class="primary">'+esc(label)+'</button></div><p class="muted" role="status" id="wf-error"></p></form>';
 document.body.appendChild(d);const form=d.querySelector('form');
 form.addEventListener('input',()=>{d.dataset.dirty='true';});
 d.addEventListener('cancel',e=>{e.preventDefault();wfCancel();});
 form.onsubmit=async e=>{e.preventDefault();if(wfSaving)return;const data=new FormData(form);const controls=[...form.querySelectorAll('button,input,textarea,select')];wfSaving=true;controls.forEach(b=>b.disabled=true);
  try{await handler(data);wfClose();render();}
  catch(err){d.querySelector('#wf-error').textContent=err.message||'Не удалось сохранить. Повтори попытку.';}
  finally{wfSaving=false;controls.forEach(b=>b.disabled=false);}
 };
 d.showModal();
}
function wfAccount(){
 if(!ready||wfSaving)return;if(!admin)return loginScreen();
 wfDialog('Личный кабинет','<p>Управление медиатекой и лентой просмотра.</p><div class="row"><button type="button" onclick="wfClose();go(\'library\')">Моя медиатека</button><button type="button" onclick="wfClose();go(\'feed\')">Лента просмотра</button><button type="button" onclick="downloadBackup()">Экспорт JSON</button><button type="button" onclick="wfExport()">Экспорт ленты JSON</button></div>',async()=>{await signout();},'Выйти');
}
loginScreen=function(message=''){
 wfDialog('Вход в личный кабинет','<p class="muted">Редактировать медиатеку может только администратор.</p><label>Email<input type="email" name="email" autocomplete="username" required></label><label>Пароль<input type="password" name="password" autocomplete="current-password" required></label><p class="muted">'+esc(message)+'</p>',async f=>{
  try{acceptSession(await request('/auth/v1/token?grant_type=password',{method:'POST',body:{email:f.get('email'),password:f.get('password')}}));
   admin=(await rpc('kinoteka_is_admin',{},true))===true;if(!admin)throw Error('Доступ не предоставлен');
   await loadPublic();await hydratePrivate();refreshPublishedRatings().catch(e=>console.warn('Rating refresh:',e));
  }catch(e){session=null;admin=false;privateRows=[];privateIndex={};versions.clear();throw e;}
 },'Войти');
};

async function wfCreateTitle(name,kind,meta=null){
 if(!admin)throw Error('Нет доступа');name=name.trim();if(!name)throw Error('Укажи название или ссылку Кинопоиска.');if(!['Сериал','Фильм'].includes(kind))throw Error('Укажи формат.');
 const existing=kpExisting(meta,name,kind);
 if(existing){if(existing.pub)return recordById(existing.id);throw Error('Карточка уже есть в медиатеке. Сначала опубликуй её.');}
 const x=await kpCreate(name,kind,meta),published={...x,pub:true};
 if(!meta){try{await resolveMetadata(published,{persist:false});}catch(e){console.warn('Metadata:',e);}}
 const version=await rpc('nuglyan_commit_card',{p_id:x.id,p_version:versions.get(x.id).version,p_title:name,p_original_json:JSON.stringify(cleanRecord(published)),p_action:'publish',p_card:snapshot(published)},true);
 versions.get(x.id).version=version;Object.assign(x,published);await loadPublic();
 const result=recordById(x.id);if(!result)throw Error('Карточка создана, но каталог не обновился. Обнови страницу.');return result;
}
function wfNew(titleId=''){wfGuard(()=>wfDialog('Начать новый тред','<label>Произведение из каталога<select name="id"><option value="">Новое произведение</option>'+publicRows.map(x=>'<option value="'+esc(x.id)+'" '+(x.id===titleId?'selected':'')+'>'+esc(x.name)+'</option>').join('')+'</select></label>'+kpImportMarkup()+'<label>Название нового произведения<input name="name" placeholder="Если его ещё нет в каталоге"></label><label>Формат<select name="kind"><option>Сериал</option><option>Фильм</option></select></label><div class="row"><label>Сезон <input name="season" type="number" min="1" max="1000" value="1"></label><label>Просмотрено серий <input name="ep" type="number" min="0" max="10000" value="0"></label><label>Всего серий <input name="total" type="number" min="1" max="10000"></label></div><label>Первая публичная заметка<textarea name="text" placeholder="Начала смотреть…"></textarea></label><p class="muted">Тред, посты и новая карточка будут видны всем посетителям.</p>',async f=>{
 const meta=await kpRead(f);if(meta&&f.get('id'))throw Error('Выбери либо существующее произведение, либо ссылку.');
 const values=wfProgressValues(f);if(meta&&!values.totalEpisodes){const n=meta.seasons?.find(v=>v.number===values.season)?.episodesCount;if(n)values.totalEpisodes=n;}
 if(values.totalEpisodes&&values.currentEpisode>values.totalEpisodes)throw Error('Проверь количество серий.');
 let x=recordById(f.get('id'));if(!x)x=await wfCreateTitle(meta?kpTitle(meta):str(f.get('name')),meta?kpKind(meta):f.get('kind'),meta);
 const existing=activeThreadByTitle(x.id);if(existing){go('thread/'+existing.id);return;}
 const t={id:crypto.randomUUID(),titleId:x.id,status:'watching',...values,createdAt:timestamp(),updatedAt:timestamp(),posts:[]};
 if(x.kind==='Фильм')Object.assign(t,{season:1,currentEpisode:0,totalEpisodes:0});
 if(str(f.get('text')).trim())t.posts.push({id:crypto.randomUUID(),season:t.season,episode:t.currentEpisode,text:f.get('text'),createdAt:timestamp()});
 await wfPersist(t);go('thread/'+t.id);
 },'Создать тред'));const form=document.querySelector('#wfDialog form');if(form)kpBind(form);}
async function wfAddPost(id,form){
 if(!isAuth()||wfSaving)return;let t=threadById(id);if(!t||t.archived)return;const f=new FormData(form),text=str(f.get('text'));if(!text.trim())return;
 const b=form.querySelector('button'),controls=[...form.querySelectorAll('button,input,textarea,select')];wfSaving=true;controls.forEach(e=>e.disabled=true);
 try{const season=wfNumber(f.get('season')||1,1,1000),ep=wfNumber(f.get('episode')||0,0,10000),next=copy(t);
 next.posts.push({id:crypto.randomUUID(),season,episode:ep,text,createdAt:timestamp()});
 if(season>next.season){next.season=season;next.currentEpisode=ep;next.totalEpisodes=0;}else if(season===next.season)next.currentEpisode=Math.max(next.currentEpisode,ep);
 await wfPersist(next,t);wfDrafts.delete(id);render();}catch(e){alert(e.message);}finally{wfSaving=false;controls.forEach(e=>e.disabled=false);}
}
async function wfPause(id){if(!isAuth()||wfSaving)return;const t=threadById(id);if(!t||t.archived)return;wfSaving=true;try{await wfPersist({...t,status:t.status==='paused'?'watching':'paused'},t);render();}catch(e){alert(e.message);}finally{wfSaving=false;}}
function wfEditProgress(id){const t=threadById(id);if(!admin||!t||t.archived)return;wfDialog('Прогресс просмотра','<label>Сезон <input name="season" type="number" min="1" max="1000" value="'+t.season+'"></label><label>Просмотрено серий <input name="ep" type="number" min="0" max="10000" value="'+t.currentEpisode+'"></label><label>Всего серий <input name="total" type="number" min="1" max="10000" value="'+(t.totalEpisodes||'')+'"></label>',async f=>wfPersist({...t,...wfProgressValues(f)},t));}
function wfEditPost(id,pid){const t=threadById(id),p=t?.posts.find(p=>p.id===pid);if(!admin||!p||t.archived)return;wfDialog('Редактировать пост','<label>Текст<textarea name="text" required>'+esc(p.text)+'</textarea></label><label>Сезон <input name="season" type="number" min="1" max="1000" value="'+p.season+'"></label><label>Серия <input name="episode" type="number" min="0" max="10000" value="'+p.episode+'"></label><button type="button" onclick="wfDeletePost(\''+esc(id)+'\',\''+esc(pid)+'\')">Удалить пост</button>',async f=>{const next=copy(t),p=next.posts.find(p=>p.id===pid);Object.assign(p,{text:f.get('text'),season:wfNumber(f.get('season'),1,1000),episode:wfNumber(f.get('episode'),0,10000)});await wfPersist(next,t);});}
async function wfDeletePost(id,pid){const t=threadById(id);if(!admin||!t||t.archived||wfSaving||!confirm('Удалить эту запись?'))return;wfSaving=true;try{await wfPersist({...t,posts:t.posts.filter(p=>p.id!==pid)},t);wfClose();render();}catch(e){alert(e.message);}finally{wfSaving=false;}}
function wfFinish(id,status){const t=threadById(id),x=recordById(t?.titleId);if(!admin||!t||!x||t.archived)return;
 if(wfDrafts.has(id)&&!confirm('В треде есть неопубликованный пост. Завершить просмотр без него?'))return;
 wfDialog(status==='dropped'?'Бросить просмотр':'Завершить просмотр','<p class="muted">Все записи сохранятся в карточке произведения. Остальные треды останутся в ленте.</p>'+(x.kind==='Сериал'?'<label>Просмотрено серий <input type="number" min="0" max="10000" name="ep" value="'+t.currentEpisode+'"></label>':'')+'<label>Итоговая оценка / 10 <input type="number" min="1" max="10" step="1" name="rating" value="'+esc(x.score??'')+'"></label><label>Рекомендация<select name="verdict"><option value="unset">Не выбрано</option><option value="yes">Советую</option><option value="no">Не советую</option><option value="maybe">С оговорками</option></select></label><label>Итог после просмотра<textarea name="summary" placeholder="Почему решила досмотреть или бросить?"></textarea></label>',async f=>{
 const ep=wfNumber(f.get('ep')??t.currentEpisode,0,10000),rating=f.get('rating')?score(f.get('rating')):null;
 if(t.totalEpisodes&&ep>t.totalEpisodes)throw Error('Проверь количество серий');
 await wfPersist({...t,currentEpisode:ep,status,archived:true,summary:f.get('summary'),verdict:f.get('verdict'),rating},t);wfDrafts.delete(id);go('title/'+x.id);
 },'Перенести в карточку');
}
const wfOriginalDetail=detail;
async function wfExport(){if(!admin)return;try{const rows=await readAll(WATCH_TABLE+'?select=id,entry_id,payload,revision&order=id',true);const blob=new Blob([JSON.stringify(rows,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='nuglyan-watch-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){alert('Не удалось выгрузить ленту: '+e.message);}}
const libraryBeforeWatch=library;
library=function(){libraryBeforeWatch();app.querySelector('.admin-tools')?.insertAdjacentHTML('beforeend','<button onclick="wfExport()">Экспорт ленты JSON</button>');};
function wfArchiveView(x,t,older,active){
 wfOriginalDetail(x);app.querySelector('.detail')?.remove();app.querySelector('.scoreboard')?.remove();app.querySelector(':scope > a:first-child')?.remove();const original=app.innerHTML;
 app.innerHTML='<a class="wf-back" href="#">‹ В каталог</a>'+wfHero(x,t,true)+ratingBlock(x,false)+watchAction(x)+(active?'<section class="panel"><div class="row"><span class="tag stateTag">Новый просмотр · '+esc(statusLabel(active.status))+'</span><a class="wf-btn" href="#thread/'+esc(active.id)+'">Открыть тред →</a></div></section>':admin?'<div class="row wf-archive-actions">'+btn('Начать новый тред',"wfNew('"+x.id+"')",'primary')+'</div>':'')+'<div class="wf-archive-grid"><div><section class="panel"><div class="row between"><h2>Итог после просмотра</h2>'+(t.verdict!=='unset'?'<span class="tag wf-verdict">'+esc(verdictLabel(t.verdict))+'</span>':'')+'</div><p class="wf-posttext">'+esc(t.summary||'Итоговый комментарий не добавлен.')+'</p>'+(t.rating!=null&&Number(t.rating)!==Number(x.score)?'<p>Оценка этого просмотра: '+esc(t.rating)+'/10</p>':'')+'</section><section class="panel"><h2>Лента просмотра</h2><p class="muted" style="margin-bottom:18px">Тред завершён и перенесён в карточку произведения.</p>'+wfTimeline(t,true)+'</section>'+older.map(a=>'<details class="panel"><summary>Предыдущий просмотр · '+esc(rel(a.updatedAt))+'</summary>'+wfArchivePanel(a)+'</details>').join('')+'</div><aside><section class="panel wf-side"><h2>Что сохранено</h2>'+wfChecks([['✓','статус просмотра'],['✓','посты по сериям'],['✓','итоговая оценка (если указана)'],['✓','личный вывод']])+'</section></aside></div><details class="panel wf-original-card"><summary>О произведении и авторский разбор</summary><div id="wfOriginalCard">'+original+'</div></details>';
 loadExtras(x,false);
}
function wfArchivePanel(t){return '<section class="panel"><div class="row between"><h2>Итог после просмотра</h2><span class="tag stateTag">'+esc(statusLabel(t.status))+'</span></div>'+(t.verdict!=='unset'?'<span class="tag wf-verdict">'+esc(verdictLabel(t.verdict))+'</span>':'')+(t.rating!=null?'<p>Итоговая оценка: '+esc(t.rating)+'/10</p>':'')+'<p class="wf-posttext">'+esc(t.summary||'Итоговый комментарий не добавлен.')+'</p><h3>Лента просмотра</h3>'+wfTimeline(t,true)+'</section>';}
detail=function(x){
 const active=activeThreadByTitle(x.id),archived=threads.filter(t=>t.titleId===x.id&&t.archived).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt));
 if(archived.length)return wfArchiveView(x,archived[0],archived.slice(1),active);
 wfOriginalDetail(x);
 if(active||admin){app.querySelector('.detail')?.insertAdjacentHTML('afterend','<section class="panel"><div class="row between"><h2>Лента просмотра</h2>'+(active?'<a class="tag" href="#thread/'+esc(active.id)+'">Открыть тред →</a>':btn('Начать тред просмотра',"wfNew('"+x.id+"')",'primary'))+'</div>'+(active?'<p>'+esc(wfProgress(active))+' · '+esc(statusLabel(active.status))+'</p>'+wfTimeline({...active,posts:active.posts.slice(-3)},true):'')+'</section>');}

};

const kpCache=new Map(),kpBound=new WeakSet();
function kpParseLink(value){
 const raw=String(value||'').trim();if(!raw)return null;
 const m=raw.match(/^(?:https?:\/\/)?(?:www\.|m\.)?kinopoisk\.ru\/(film|series)\/([1-9]\d{0,11})(?:[/?#].*)?$/i);
 if(!m)throw Error('Вставь ссылку вида kinopoisk.ru/series/123456/ или /film/123456/.');
 return Number(m[2]);
}
function kpPoster(v){try{const u=new URL(String(v));return u.protocol==='https:'&&['image.openmoviedb.com','st.kp.yandex.net','avatars.mds.yandex.net','kinopoiskapiunofficial.tech','www.kinopoisk.ru','kinopoisk.ru','image.tmdb.org','www.themoviedb.org'].includes(u.hostname)?u.href:null;}catch{return null;}}
function kpTitle(m){return str(m.title||m.originalTitle).trim();}
function kpKind(m){if(m.isSeries===true||['tv-series','animated-series'].includes(m.type))return 'Сериал';if(m.isSeries===false||['movie','cartoon'].includes(m.type))return 'Фильм';throw Error('Источник не подтвердил формат произведения.');}
function kpSource(m){
 const kind=kpKind(m),duration=kind==='Сериал'?m.seriesLength:m.durationMinutes;
 return {id:String(m.kinopoiskId),url:'https://www.kinopoisk.ru/'+(kind==='Сериал'?'series':'film')+'/'+m.kinopoiskId+'/',fields:{year:m.year?String(m.year):'',director:str(m.director),writer:str(m.writer),camera:str(m.camera),music:str(m.music),duration:duration?duration+' мин':'',age:m.ageRating!=null?m.ageRating+'+':'',actors:list(m.actors).join(', '),originalTitle:str(m.originalTitle),slogan:str(m.slogan),seasons:Array.isArray(m.seasons)?m.seasons.map(v=>'Сезон '+v.number+': '+v.episodesCount+' сер.').join('; '):'',posterUrl:kpPoster(m.posterUrl),fetchedAt:m.fetchedAt}};
}
async function kpLookup(id){
 if(!admin||!session)throw Error('Войди в личный кабинет.');
 if(kpCache.has(id))return kpCache.get(id);
 const task=(async()=>{if(session.expires_at<Date.now()/1000+45)await refreshSession();
 const response=await fetch(BASE+'/functions/v1/nuglyan-metadata',{method:'POST',headers:{apikey:KEY,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({action:'lookup',providerId:id}),cache:'no-store'});
 const data=await response.json().catch(()=>({}));
 if(!response.ok||data.status!=='ready'||Number(data.metadata?.kinopoiskId)!==id||!kpTitle(data.metadata||{}))throw Error(data.error==='budget_exhausted'?'Лимит запросов исчерпан. Повтори позже.':'Не удалось загрузить данные. Проверь ссылку или повтори попытку.');
 kpKind(data.metadata);return data.metadata;})();
 kpCache.set(id,task);try{return await task;}catch(err){kpCache.delete(id);throw err;}
}
async function kpRead(data){const id=kpParseLink(data.get('kpLink'));return id?kpLookup(id):null;}
function kpImportMarkup(){return '<div class="kp-import"><label>Ссылка на Кинопоиск<input name="kpLink" type="text" inputmode="url" autocomplete="off" placeholder="https://www.kinopoisk.ru/series/…"></label><button type="button" class="kp-load">Загрузить данные</button><div class="kp-preview" role="status" aria-live="polite"></div></div>';}
function kpBind(form){
 const input=form.elements.kpLink;if(!input||kpBound.has(form))return;kpBound.add(form);
 const node=form.querySelector('.kp-preview');let seq=0,timer;
 async function load(){const raw=input.value.trim(),run=++seq;if(!raw){node.textContent='';return;}
 try{const id=kpParseLink(raw);node.textContent='Загружаем данные…';const m=await kpLookup(id);if(run!==seq||!form.isConnected||input.value.trim()!==raw)return;
 const poster=kpPoster(m.posterUrl),f=kpSource(m).fields;
 node.innerHTML='<div class="kp-preview-card">'+(poster?'<img src="'+esc(poster)+'" alt="Постер" referrerpolicy="no-referrer">':'')+'<div><strong>'+esc(kpTitle(m))+'</strong><p>'+esc([kpKind(m),m.year,list(m.genres).join(', '),list(m.countries).join(', ')].filter(Boolean).join(' · '))+'</p><p>Кинопоиск: '+esc(m.kinopoiskRating??'—')+' · IMDb: '+esc(m.imdbRating??'—')+'</p>'+(f.seasons?'<p>'+esc(f.seasons)+'</p>':'')+(m.synopsis?'<details><summary>Описание</summary><p>'+esc(m.synopsis)+'</p></details>':'')+'</div></div>';
 const name=form.elements.name||form.elements.title;if(name)name.value=kpTitle(m);
 if(form.elements.kind)form.elements.kind.value=kpKind(m);if(form.elements.id)form.elements.id.value='';
 const total=form.elements.total;if(total&&kpKind(m)==='Сериал'&&!total.value){const n=m.seasons?.find(v=>v.number===Number(form.elements.season?.value||1))?.episodesCount;if(n)total.value=n;}
 }catch(err){if(run===seq)node.textContent=err.message;}}
 input.addEventListener('input',()=>{clearTimeout(timer);seq++;node.textContent='';if(input.value.trim())timer=setTimeout(load,450);});
 form.querySelector('.kp-load').addEventListener('click',()=>{clearTimeout(timer);load();});
 form.elements.id?.addEventListener('change',()=>{if(form.elements.id.value){input.value='';input.dispatchEvent(new Event('input'));}});
}
function kpExisting(meta,name,kind){
 const all=[...privateRows,...publicRows.filter(p=>!privateRows.some(v=>v.id===p.id))],same=x=>str(x.draft?.name||x.name).trim().toLowerCase()===name.toLowerCase()&&x.kind===kind;
 if(!meta)return all.find(same);
 const provider=x=>String(x.kinopoiskId||privateIndex[x.id]?.id||publicIndex[x.id]?.id||'');
 const exact=all.find(x=>provider(x)===String(meta.kinopoiskId));if(exact)return exact;
 if(all.some(x=>same(x)&&!provider(x)&&(!x.year||!meta.year||Number(x.year)===meta.year)))throw Error('Похожая карточка уже есть. Открой её и привяжи ссылку.');
 return null;
}
function kpApply(record,m){
 const fields={name:kpTitle(m),kind:kpKind(m),kinopoiskId:String(m.kinopoiskId),posterUrl:kpPoster(m.posterUrl),kinopoiskRating:m.kinopoiskRating??null,imdbRating:m.imdbRating??null,ratingsUpdatedAt:m.fetchedAt,ratingsStatus:'ready',providerPinned:true,providerMetadata:copy(m)};
 const optional={year:m.year,genre:list(m.genres).join(', '),country:list(m.countries).join(', '),desc:m.synopsis};
 for(const [k,v] of Object.entries(optional))if(v!=null&&v!=='')fields[k]=v;
 const before={...record};Object.assign(record,fields);
 if(record.draft){for(const [k,v] of Object.entries(fields))if(!['name','kind','year','genre','country','desc'].includes(k)||record.draft[k]==null||record.draft[k]===''||record.draft[k]===before[k])record.draft[k]=v;}
 return record;
}
async function kpCacheMetadata(record,m){
 const now=m.fetchedAt||timestamp(),fingerprint=JSON.stringify([record.name,m.year||null,kpKind(m)==='Сериал']);
 await request('/rest/v1/kinoteka_metadata?on_conflict=entry_id',{method:'POST',auth:true,prefer:'resolution=merge-duplicates,return=minimal',body:{entry_id:record.id,status:'ready',metadata:{...kpSource(m).fields,...m,fingerprint,fetchedAt:now},provider_id:Number(m.kinopoiskId),fetched_at:now,last_error:null,updated_at:now}});
}
async function kpCreate(name,kind,m){
 const x={id:crypto.randomUUID(),name,kind,pub:false};if(m)kpApply(x,m);
 const key=m?'kp:'+m.kinopoiskId:'user:'+x.id;
 const rows=await request('/rest/v1/kinoteka_entries?select=id,version',{method:'POST',auth:true,prefer:'return=representation',body:{id:x.id,source_key:key,title:x.name,original_json:JSON.stringify(x)}});
 if(rows?.length!==1)throw Error('Создание карточки не подтверждено');
 versions.set(x.id,{version:rows[0].version,source_key:key,legacyId:x.id});privateRows.unshift(x);
 if(m){privateIndex[x.id]=kpSource(m);try{await kpCacheMetadata(x,m);}catch(err){console.warn('Metadata cache:',err.message);}}return x;
}
function kpRepair(id){
 if(!admin||busy||wfSaving)return;const record=privateRows.find(x=>x.id===id);if(!record)return;
 wfDialog('Привязать Кинопоиск',kpImportMarkup()+'<p class="muted">Обновятся справочные данные и постер. Рецензии, личные заметки и прогресс просмотра сохранятся.</p>',async data=>{
 const m=await kpRead(data);if(!m)throw Error('Вставь ссылку на произведение.');
 if([...privateRows,...publicRows].some(x=>x.id!==id&&String(x.kinopoiskId||privateIndex[x.id]?.id||publicIndex[x.id]?.id||'')===String(m.kinopoiskId)))throw Error('Эта ссылка уже привязана к другой карточке.');
 if(threads.some(t=>t.titleId===id)&&record.kind!==kpKind(m))throw Error('Формат отличается от текущего треда.');
 await flush(record);const next=kpApply(copy(record),m),source=kpSource(m);
 if(record.pub){
 const rows=await request('/rest/v1/kinoteka_publications?entry_id=eq.'+id+'&select=card');if(rows?.length!==1)throw Error('Карточка не найдена.');
 const old=rows[0].card,facts=Object.fromEntries(Object.entries(source.fields).filter(([k,v])=>typeof v==='string'&&v&&k!=='posterUrl'&&k!=='fetchedAt'));
 const card={...old,title:next.name,type:next.kind==='Сериал'?'series':'film',kinopoiskId:next.kinopoiskId,posterUrl:next.posterUrl,kinopoiskRating:next.kinopoiskRating,imdbRating:next.imdbRating,ratingsUpdatedAt:next.ratingsUpdatedAt,characteristics:{...old.characteristics,facts:{...old.characteristics?.facts,...facts}}};
 if(m.year)card.year=m.year;if(list(m.genres).length)card.genres=m.genres;if(list(m.countries).length)card.countries=m.countries;if(m.synopsis)card.synopsis=m.synopsis;
 const version=await rpc('nuglyan_commit_card',{p_id:id,p_version:versions.get(id).version,p_title:next.name,p_original_json:JSON.stringify(cleanRecord(next)),p_action:'publish',p_card:card},true);versions.get(id).version=version;
 }else await writeRecord(next);
 Object.assign(record,next);privateIndex[id]=source;try{await kpCacheMetadata(record,m);}catch(err){console.warn('Metadata cache:',err.message);}await loadPublic();
 },'Сохранить привязку');const form=document.querySelector('#wfDialog form');if(form)kpBind(form);
}
function kpArtwork(x){const url=kpPoster(x.posterUrl||kp(x)?.fields?.posterUrl),id=String(x.kinopoiskId||kp(x)?.id||'');return url||(/^\d{1,12}$/.test(id)?'https://st.kp.yandex.net/images/film_iphone/iphone360_'+id+'.jpg':null);}
function kpBackdrop(x){const url=kpArtwork(x);return url?'<div class="kp-backdrop" aria-hidden="true"><img src="'+esc(url)+'" alt="" referrerpolicy="no-referrer" onerror="this.hidden=true"></div>':'';}


/* Handoff v2: presentation only, existing persistence and API unchanged. */

function nugOpenSearch(recommend=false){if(recommend){if(searchMode!=='recommend'){searchMode='recommend';kind='';genre='';sort='';nugResetExact();nugResetMood();q='';searchRun++;}history.replaceState(null,'',location.pathname+location.search+'#catalog');render();app.querySelector('#nugMoodForm textarea')?.focus();return;}document.querySelector('header').classList.add('search-open');document.querySelector('#catalogSearch input').focus();}
function nugQuick(type,value){searchMode='title';nugResetExact();nugResetMood();q='';searchRun++;document.querySelector('#catalogSearch input').value='';if(type==='kind'){kind=value;genre='';}else{genre=value;kind='';}if(location.hash!=='#catalog')go('catalog');else render();}
function nugQuickGenre(value){const g=nugGenreOptions().find(g=>g.toLowerCase()===value.toLowerCase())||nugGenreOptions().find(g=>g.toLowerCase().includes(value.toLowerCase()));if(g)nugQuick('genre',g);else{searchMode='title';nugResetExact();nugResetMood();search(value);}}
function nugSectionHead(title,sub,href,person=false){return '<div class="nug-section-head section-head"><div class="'+(person?'heading-person':'')+'">'+(person?'<span class="nug-person" aria-hidden="true">В</span>':'')+'<div><h2>'+esc(title)+'</h2>'+(sub?'<p class="subtitle">'+esc(sub)+'</p>':'')+'</div></div><a href="'+href+'">Все →</a></div>';}
function nugRail(content,id,watch=false){return '<div class="rail-wrap"><div id="'+id+'" class="nug-rail rail '+(watch?'watch-rail':'')+'">'+content+'</div><button class="rail-next icon-btn" aria-label="Следующие карточки" onclick="document.getElementById(\''+id+'\').scrollBy({left:document.getElementById(\''+id+'\').clientWidth*.8,behavior:\'smooth\'})">›</button></div>';}
function nugCinema(x){return '<a class="nug-rail-card cinema-card" href="#title/'+esc(x.id)+'"><div class="nug-rail-art">'+img(x)+'</div>'+(x.score!=null?'<span class="score-chip">★ '+esc(x.score)+'</span>':'')+'<div class="card-copy"><strong>'+esc(x.name)+'</strong><p class="meta">'+esc([x.genre,x.year].filter(Boolean).join(' · '))+'</p></div><span class="play-circle" aria-hidden="true">›</span></a>';}
function nugWatchCard(t,inFeed=false){const x=recordById(t.titleId);return '<a class="watch-card'+(inFeed?' wf-card':'')+'" href="#thread/'+esc(t.id)+'"><div class="thumb">'+img(x)+'</div><div class="watch-copy"><strong>'+esc(x.name)+'</strong><span class="meta">'+esc(wfProgress(t))+'</span>'+(t.totalEpisodes?'<div class="progress-row">'+wfBar(t)+'<span>'+Math.round(100*t.currentEpisode/t.totalEpisodes)+'%</span></div>':'')+'</div></a>';}
function nugGenreOptions(){return [...new Set(publicRows.map(x=>x.genre))].filter(Boolean);}
function nugHomeSections(bar){
 if(!bar)return;const recommended=publicRows.filter(x=>x.recommended===true),active=catalogWatchingThreads();
 const hero=app.querySelector('.nug-hero-wrap,.catalog-watch-empty');
 if(hero&&active.length)hero.insertAdjacentHTML('afterend','<div class="mobile-note"><strong>Вероничка смотрит сейчас</strong><p>Скоро поделится рецензией, а пока загляни в рекомендации — или смотри вместе!</p></div>');
 const intro=app.querySelector('[aria-label="Режим поиска"]')||bar;
 intro.insertAdjacentHTML('beforebegin','<section class="home-section nug-recommend">'+nugSectionHead('Вероничка советует!','Персональные рекомендации из медиатеки','#catalog',true)+(recommended.length?nugRail(recommended.map(nugCinema).join(''),'recommended'):'<p class="muted">Авторские рекомендации появятся после отметки в медиатеке.</p>')+'</section><section class="pickbar"><b>Подобрать<br>для просмотра</b><div class="segmented"><button type="button" onclick="nugQuick(\'kind\',\'Сериал\')">Сериалы</button><button type="button" onclick="nugQuick(\'kind\',\'Фильм\')">Фильмы</button></div><select aria-label="Жанр для подбора" class="field" onchange="nugQuick(\'genre\',this.value)"><option value="">Все жанры</option>'+nugGenreOptions().map(g=>'<option value="'+esc(g)+'">'+esc(g)+'</option>').join('')+'</select><button type="button" onclick="nugFilters()">Фильтры</button></section><section class="home-section nug-watching">'+nugSectionHead('Вероничка смотрит сейчас','Следите за впечатлениями во время просмотра','#feed')+(active.length?nugRail(active.map(nugWatchCard).join(''),'watching',true):'<p class="muted">Нет активных просмотров</p>')+'</section>');
 bar.classList.add('home-collection');bar.querySelector('h2').firstChild.textContent='Вся медиатека ';
 app.querySelector('.grid')?.classList.add('home-grid');nugArrangeToolbar(bar);
}
function nugArrangeToolbar(bar){if(!bar)return;const types=app.querySelector('.row.filters:not([aria-label])');if(types){types.classList.add('segmented','format-segment');bar.querySelector('.catalog-controls')?.before(types);}const modes=app.querySelector('[aria-label="Режим поиска"]');if(modes)modes.classList.add('search-modes');}

let nugExact={country:'',year:'',minRating:''};
let nugMood={wish:'',chips:new Set(),load:'',noMystic:false};
const nugMoodOptions=[['Напряжённое','напряженное'],['Уютное','уютное'],['Мрачное','мрачное'],['Лёгкое','легкое'],['Атмосферное','атмосферное'],['Динамичное','динамичное'],['Трогательное','трогательное']];
const nugLoadOptions=[['Лёгкая','легкая'],['Средняя','умеренная'],['Тяжёлая','тяжелая']];
function nugResetExact(){nugExact={country:'',year:'',minRating:''};}
function nugResetMood(){nugMood={wish:'',chips:new Set(),load:'',noMystic:false};}
function nugNorm(v){return String(v??'').toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim();}
function nugParts(v){return String(v??'').split(',').map(s=>s.trim()).filter(Boolean);}
function nugCatalogMatch(x){
 if(searchMode==='recommend'&&location.hash==='#catalog')return true;
 if(genre&&x.genre!==genre&&!nugParts(x.genre).includes(genre))return false;
 if(nugExact.country&&!nugParts(x.country).includes(nugExact.country))return false;
 if(nugExact.year&&String(x.year??'')!==nugExact.year)return false;
 if(nugExact.minRating&&(x.score==null||x.score===''||!Number.isFinite(Number(x.score))||Number(x.score)<Number(nugExact.minRating)))return false;
 return true;
}
function nugTitleRank(x,raw){
 const v=nugNorm(raw);if(!v)return 0;
 const name=nugNorm(x.name),f=x.legacyFacts||{},k=kp(x)?.fields||{};
 const fields=[name,x.genre,x.country,x.year,f.originalTitle,k.originalTitle,f.actors,k.actors,f.director,k.director].flat().map(nugNorm).filter(Boolean);
 if(name===v)return 100;
 if(name.includes(v))return 70;
 if(fields.some(f=>f.includes(v)))return 40;
 const words=v.split(' ');return words.every(w=>fields.some(f=>f.split(' ').some(p=>p.startsWith(w))))?15:0;
}
function nugFilterOptions(values,selected,label){
 return '<option value="">'+esc(label)+'</option>'+values.map(v=>'<option value="'+esc(v)+'" '+(String(v)===selected?'selected':'')+'>'+esc(v)+'</option>').join('');
}
function nugExactFields(){
 const genres=[...new Set(publicRows.flatMap(x=>[x.genre,...nugParts(x.genre)]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
 const countries=[...new Set(publicRows.flatMap(x=>nugParts(x.country)))].sort((a,b)=>a.localeCompare(b,'ru'));
 const years=[...new Set(publicRows.map(x=>String(x.year??'')).filter(x=>/^\d{4}$/.test(x)))].sort((a,b)=>Number(b)-Number(a));
 return '<div class="nug-exact-fields"><label>Жанр<select name="genre">'+nugFilterOptions(genres,genre,'Все жанры')+'</select></label><label>Страна<select name="country">'+nugFilterOptions(countries,nugExact.country,'Все страны')+'</select></label><label>Год выпуска<select name="year">'+nugFilterOptions(years,nugExact.year,'Любой год')+'</select></label><label>Оценка Вероники<select name="minRating">'+nugFilterOptions(['5','6','7','8','9','10'],nugExact.minRating,'Любая оценка')+'</select></label></div>';
}
function nugReadExact(form){
 genre=form.elements.genre.value;nugExact={country:form.elements.country.value,year:form.elements.year.value,minRating:form.elements.minRating.value};
}
function nugMoodPanel(){
 const panel=document.createElement('section');panel.className='panel nug-search-panel nug-mood-panel';
 panel.innerHTML='<span class="eyebrow">Персональный подбор</span><h2>Что хочется посмотреть сегодня?</h2><p class="muted">Опиши настроение, желаемую атмосферу и сюжет. Подберём по опубликованным описаниям и авторским разборам.</p><form id="nugMoodForm"><label for="nugWish">Твои пожелания</label><textarea id="nugWish" name="wish" rows="3" maxlength="160" placeholder="Например: российский детектив с неожиданной концовкой…">'+esc(nugMood.wish)+'</textarea><fieldset><legend>Настроение</legend><div class="nug-mood-chips">'+nugMoodOptions.map(([label,value])=>'<button type="button" class="chip" data-mood="'+value+'" aria-pressed="'+nugMood.chips.has(value)+'">'+label+'</button>').join('')+'</div></fieldset><div class="nug-mood-fields"><label>Эмоциональная нагрузка<select name="load">'+nugFilterOptions(nugLoadOptions.map(x=>x[1]),nugMood.load,'Не важно').replace(/>(легкая|умеренная|тяжелая)<\/option>/g,(_,v)=>'>'+nugLoadOptions.find(x=>x[1]===v)[0]+'</option>')+'</select></label><label>Формат<select name="kind">'+nugFilterOptions(['Сериал','Фильм'],kind,'Любой формат')+'</select></label></div><label class="nug-mood-check"><input type="checkbox" name="noMystic" '+(nugMood.noMystic?'checked':'')+'> Только с подтверждённым отсутствием мистики</label><div class="nug-search-actions"><button type="submit" class="primary">✦ Подобрать для меня</button><button type="button" data-clear>Очистить пожелания</button></div><p class="muted nug-search-hint" role="status">Характеристики настроения ищутся по текстам карточек; точное соответствие всем пожеланиям не гарантируется.</p></form>';
 const form=panel.querySelector('form');
 const remember=()=>{nugMood.wish=form.elements.wish.value;nugMood.load=form.elements.load.value;nugMood.noMystic=form.elements.noMystic.checked;kind=form.elements.kind.value;};
 form.addEventListener('input',remember);
 form.querySelectorAll('[data-mood]').forEach(b=>b.onclick=()=>{const v=b.dataset.mood;if(nugMood.chips.has(v))nugMood.chips.delete(v);else if(nugMood.chips.size<3)nugMood.chips.add(v);else{form.querySelector('[role=status]').textContent='Выбери до трёх характеристик настроения.';return;}b.setAttribute('aria-pressed',String(nugMood.chips.has(v)));});
 form.querySelector('[data-clear]').onclick=()=>{nugResetMood();kind='';search('');};
 form.onsubmit=e=>{e.preventDefault();remember();const suffix=[...nugMood.chips,nugMood.load,nugMood.noMystic?'без мистики':''].filter(Boolean).join(' ');const wish=nugMood.wish.trim().slice(0,Math.max(0,200-suffix.length-1));const query=[wish,suffix].filter(Boolean).join(' ');if(!query){form.querySelector('[role=status]').textContent='Добавь пожелание или выбери характеристику настроения.';return;}sort='';search(query);};
 return panel;
}
function nugExactPanel(){
 const panel=document.createElement('section');panel.className='panel nug-search-panel nug-exact-panel';
 panel.innerHTML='<span class="eyebrow">Точный поиск</span><h2>Найти фильм или сериал</h2><p class="muted">По названию, жанру, стране, году и доступным данным об актёрах и режиссёрах.</p><form id="nugExactForm"><label for="nugExactQuery">Название, актёр или режиссёр</label><input id="nugExactQuery" name="query" type="search" maxlength="200" value="'+esc(q)+'" placeholder="Например, Холод">'+nugExactFields()+'<div class="nug-search-actions"><button type="submit" class="nug-exact-submit">Найти в каталоге</button><button type="button" data-clear>Сбросить параметры</button></div></form>';
 const form=panel.querySelector('form');form.onsubmit=e=>{e.preventDefault();nugReadExact(form);search(form.elements.query.value);};
 form.querySelector('[data-clear]').onclick=()=>{genre='';kind='';nugResetExact();search('');};return panel;
}
function nugCatalogLayout(bar){
 if(!bar)return;nugArrangeToolbar(bar);
 const intro=app.querySelector('.catalog-head');if(intro){const cover=publicRows.find(x=>kpArtwork(x));if(cover)intro.insertAdjacentHTML('afterbegin',kpBackdrop(cover));intro.querySelector('h1').textContent=searchMode==='recommend'?'Подбор по настроению':kind==='Сериал'?'Каталог сериалов':kind==='Фильм'?'Каталог фильмов':'Каталог';}
 const mood=searchMode==='recommend';bar.before(mood?nugMoodPanel():nugExactPanel());
 if(mood){bar.classList.add('nug-mood-results');bar.querySelector('.format-segment')?.setAttribute('hidden','');bar.querySelector('.catalog-controls')?.setAttribute('hidden','');if(!q){bar.hidden=true;const grid=app.querySelector('.grid');if(grid){grid.hidden=true;const empty=grid.nextElementSibling;if(empty)empty.hidden=true;}bar.before(Object.assign(document.createElement('p'),{className:'muted nug-mood-empty',textContent:'Подборка появится после нажатия «Подобрать для меня».'}));}}
}
function nugFilters(){
 if(document.getElementById('nugFilterDialog'))return;const d=document.createElement('dialog');d.id='nugFilterDialog';d.setAttribute('aria-labelledby','nugFilterHeading');
 d.innerHTML='<h2 id="nugFilterHeading">Фильтры</h2><form>'+nugExactFields()+'<div class="row"><button type="button" data-reset>Сбросить</button><button type="button" data-cancel>Отмена</button><button type="submit" class="primary">Применить</button></div></form>';
 const origin=document.activeElement,form=d.querySelector('form'),close=()=>{d.close();d.remove();if(origin?.isConnected)origin.focus();};
 d.querySelector('[data-reset]').onclick=()=>{for(const n of ['genre','country','year','minRating'])form.elements[n].value='';};d.querySelector('[data-cancel]').onclick=close;d.addEventListener('cancel',e=>{e.preventDefault();close();});
 form.onsubmit=e=>{e.preventDefault();nugReadExact(form);filters=false;close();render();app.querySelector('.catalog-controls button')?.focus();};document.body.appendChild(d);d.showModal();
}
let nugLastSource='#';
document.addEventListener('click',e=>{const a=e.target.closest?.('a[href^="#title/"]');if(a&&(location.hash===''||location.hash==='#'||location.hash==='#catalog'))nugLastSource=location.hash||'#';});
function nugDecorate(route,id){
 const active=route==='feed'||route==='thread'?'#feed':['library','new','edit'].includes(route)?'#library':route==='catalog'||route==='title'?'#catalog':'#';
 document.querySelectorAll('#primaryNav a').forEach(el=>{if(el.getAttribute('href')===active&&!el.hidden)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');});
 app.querySelectorAll('.filters button,.wf-filter button:not(.wf-switch)').forEach(el=>{if(el.textContent.trim()==='Сбросить поиск')return;el.setAttribute('aria-pressed',String(el.classList.contains('active')));});
 const detail=app.querySelector('.panel.detail');if(detail&&route==='title'){
  const x=publicRows.find(r=>r.id===id);if(x){detail.insertAdjacentHTML('afterbegin',kpBackdrop(x));const info=detail.querySelector(':scope > div:not(.detailPoster):not(.kp-backdrop)');if(info){info.classList.add('detail-hero-copy');if(x.desc)info.querySelector('h1')?.insertAdjacentHTML('afterend','<p class="detail-hero-synopsis">'+esc(x.desc)+'</p>');}}
  const scores=app.querySelector('.scoreboard'),panels=[...app.children].filter(el=>el!==detail&&el.classList.contains('panel'));
  if(scores&&panels.length){const grid=document.createElement('div'),left=document.createElement('div'),right=document.createElement('aside');grid.className='nug-detail-grid';left.className='nug-detail-main';right.className='nug-detail-side';detail.after(grid);grid.append(left,right);right.append(scores);for(const panel of panels)left.append(panel);const tags=app.querySelector(':scope > .row');if(tags)left.prepend(tags);}
  const back=app.querySelector(':scope > a');if(back)back.href=nugLastSource;
 }
 if(route==='library')app.querySelectorAll('.list').forEach(el=>{const href=el.querySelector('a[href^="#edit/"]')?.getAttribute('href'),x=privateRows.find(r=>href==='#edit/'+r.id);if(x)el.insertAdjacentHTML('afterbegin','<div class="nug-library-poster">'+img(x)+'</div>');});
}

const baseRenderWatch=render;
render=function(){
 if(!ready)return;
 let [route,id]=location.hash.slice(1).split('/');
 const privateRoute=['library','new','edit'].includes(route);
 if(privateRoute&&!admin){history.replaceState(null,'',location.pathname+location.search);route='';id=undefined;}
 const t=threadById(id);
 document.body.classList.toggle('watch-mode',route==='feed'||route==='thread'||(route==='title'&&threads.some(t=>t.titleId===id&&t.archived)));
 document.body.classList.toggle('wf-public',!admin);
 if(route==='feed'||route==='thread'){
  document.body.classList.remove('light');db=publicRows;kpIndex=publicIndex;
  if(route==='feed')feedView();else if(t&&recordById(t.titleId)){threadView(t);const form=app.querySelector('.wf-composer form');if(form)form.addEventListener('input',()=>{const f=new FormData(form),text=str(f.get('text'));if(text)wfDrafts.set(t.id,{text,season:Number(f.get('season')||1),episode:Number(f.get('episode')||0)});else wfDrafts.delete(t.id);});}else app.innerHTML='<section class="panel">Тред не найден. <a href="#feed">К ленте</a></section>';
  if(watchError)app.insertAdjacentHTML('afterbegin','<p class="server-status" role="status">'+esc(watchError)+'</p>');
 }else baseRenderWatch();
 document.body.classList.remove('light');
 document.body.dataset.route=route||'home';
 document.getElementById('authorNav').hidden=!admin;
 nugDecorate(route,id);
 document.querySelector('.avatar').setAttribute('aria-label',admin?'Меню автора':'Вход автора');
 const input=document.querySelector('#catalogSearch input[name=query]');input.placeholder=searchMode==='recommend'?'Опиши настроение':'Название, актёр или режиссёр';if(document.activeElement!==input)input.value=q;
};
const baseSearchWatch=search;
search=function(value){if(location.hash!=='#catalog'&&(String(value||'').trim()||!isCatalogRoute()))history.replaceState(null,'',location.pathname+location.search+'#catalog');const input=document.querySelector('#catalogSearch input[name=query]');input.value=String(value||'').trim().slice(0,200);baseSearchWatch(value);};
document.getElementById('catalogSearch').addEventListener('submit',e=>{e.preventDefault();const value=e.currentTarget.elements.query.value;if(searchMode==='recommend'){nugResetMood();nugMood.wish=value;}search(value);document.querySelector('header').classList.remove('search-open');requestAnimationFrame(()=>document.querySelector('.bar')?.scrollIntoView({block:'start',behavior:'smooth'}));});
window.addEventListener('beforeunload',e=>{if(wfSaving||wfDrafts.size){e.preventDefault();e.returnValue='';}});

window.addEventListener('beforeunload',e=>{if(unsaved()||busy){e.preventDefault();e.returnValue='';}});
let nugLastHash=location.hash,nugScroll=new Map();
window.addEventListener('hashchange',()=>{nugScroll.set(nugLastHash,window.scrollY);nugLastHash=location.hash;render();const saved=nugScroll.get(location.hash)||0;requestAnimationFrame(()=>scrollTo(0,saved));});
(async()=>{try{await loadPublic();ready=true;render();}catch(e){app.innerHTML='<p class="panel">Не удалось загрузить каталог. <button onclick="location.reload()">Повторить</button></p>';}})();
