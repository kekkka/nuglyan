/* Fixed owner-only evaluation. No caller-supplied corpus or query. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.NugBenchmark=api;})(globalThis,function(){
'use strict';
const cases=[["Уютное",["Паша","Олдскул","Зелёный мэр"]],["Хочу лёгкое после работы",["Олдскул","Зелёный мэр","Паша"]],["Хочу отдохнуть и расслабиться",["Олдскул","Зелёный мэр","Паша"]],["Что-нибудь смешное",["Олдскул","Зелёный мэр","Паша"]],["Добрая семейная история",["Паша","Юг"]],["Мрачный детектив",["Душегубы","Водоворот","Тайга","Территория","Фишер","5:32","Трасса","Самка богомола"]],["Напряжённый сериал",["Оффлайн","Внутри убийцы","Пропавшая","Ваша честь","Цикады"]],["Хочу чтобы затянуло с первой серии",["Оффлайн","Пропавшая","Внутри убийцы","На автомате"]],["Психологические игры",["Жить жизнь","Медиатор","Триггер"]],["Что-нибудь про расследование",["Внутри убийцы","Душегубы","Водоворот","Тайга","Территория","Фишер"]],["Сериал про уличные банды",["Айда!","Слово пацана. Кровь на асфальте"]],["Сериал про девяностые",["Мир! Дружба! Жвачка!"]],["История про поиск отца",["Юг"]],["Школьная комедия",["Олдскул"]],["Сериал про врачей",["Нулевой пациент","Хирург"]],["Сериал про компьютерный мир",["Оффлайн","ЮЗЗЗ"]],["Сериал про выживание во время эпидемии",["Эпидемия"]],["Сериал про телевизионное шоу",["Дайте шоу"]],["Сериал про поиски пропавших людей",["Плейлист волонтёра","Трасса","Пропавшая"]],["Сериал про отношения отца и дочери",["Контакт"]],["Атмосфера СССР",["Фарца","За час до рассвета","Душегубы"]],["История про стендап",["Пингвины моей мамы"]],["Динамичное",["На автомате","Убить Риту","ЮЗЗЗ"]],["Хочу поплакать",["Юг","Мотыльки","Плакать нельзя"]],["Фильм про лесные пожары",["Огонь"]],["Фильм про ночную поездку на такси",["Кентавр"]],["Уютный сериал без мистики",["16 лет и 9 месяцев"]],["Сериал без мистики",["16 лет и 9 месяцев","Аутсорс"]],["Сериал без насилия",[]],["Космонавтика на Марсе",[]],["Хочу посмеяться над школьными буднями",["Олдскул"]],["История о поисковом отряде",["Плейлист волонтёра"]],["Доктора борются со вспышкой болезни",["Нулевой пациент"]],["Сериал о манипуляциях в отношениях",["Жить жизнь"]],["Сериал про нелегальную торговлю в советское время",["Фарца"]],["Фильм про спасателей",["Огонь"]],["Сериал про поиск исчезнувшей девушки",["Пропавшая","Трасса"]],["Сериал про психолога, который работает с клиентами",["Триггер","Псих"]],["Сериал про подростков в 90-е",["Мир! Дружба! Жвачка!"]],["Фильм про альтернативные жизненные пути",["Господин Никто"]]];
const valid=v=>Array.isArray(v)&&v.length===1024&&v.every(Number.isFinite)&&v.some(x=>x!==0);
const bytes=s=>Array.from(s).reduce((n,c)=>{const p=c.codePointAt(0);return n+(p<128?1:p<2048?2:p<65536?3:4);},0);
async function runBenchmark(engine,rows,infer,selectedCases=cases){
 if(!Array.isArray(rows)||!rows.length||rows.length>100||selectedCases.length>40)throw Error('catalog_or_suite_size');
 const docs=rows.map(r=>engine.publicDocument(r.card));
 const positive=selectedCases.map(([q])=>engine.parseIntent(q)).filter(p=>!p.unsupported.length&&p.positive).map(p=>p.positive);
 const texts=[...new Set([...docs,...positive].filter(Boolean))];
 const inputs=texts.map(t=>t.slice(0,1000));
 const inputBytes=inputs.reduce((s,t)=>s+bytes(t),0);
 if(inputBytes>160000||texts.length>140)throw Error('evaluation_budget');
 const cache=new Map();let calls=0;
 for(let i=0;i<texts.length;i+=16){
  const batch=inputs.slice(i,i+16),v=await infer(batch);calls++;
  if(!Array.isArray(v)||v.length!==batch.length||!v.every(valid))throw Error('invalid_embeddings');
  for(let j=0;j<v.length;j++)cache.set(texts[i+j],v[j]);
 }
 const lookup=new Map(rows.map(r=>[r.entry_id,r.card.title]));
 const assess=(r,expected)=>{const top=r.hits.map(h=>lookup.get(h.entry_id));return {top,mode:r.mode,top1:expected.length?expected.includes(top[0]):!top.length,top5:expected.length?top.some(t=>expected.includes(t)):!top.length};};
 const detail=[];
 for(const [query,expected] of selectedCases){
  const local=assess(await engine.recommend(query,rows,{limit:5}),expected);
  const hybrid=assess(await engine.recommend(query,rows,{limit:5,embed:async texts=>texts.map(t=>{if(!cache.has(t))throw Error('embedding_missing');return cache.get(t);})}),expected);
  const p=engine.parseIntent(query);
  if(!p.unsupported.length&&p.positive&&local.mode!=='clarify'&&hybrid.mode!=='semantic')throw Error('unexpected_semantic_fallback');
  detail.push({query,expected,local,hybrid});
 }
 const metrics=part=>({n:part.length,local_top1:part.filter(x=>x.local.top1).length,local_top5:part.filter(x=>x.local.top5).length,hybrid_top1:part.filter(x=>x.hybrid.top1).length,hybrid_top5:part.filter(x=>x.hybrid.top5).length,semantic_cases:part.filter(x=>x.hybrid.mode==='semantic').length});
 return {cards:rows.length,cases:detail.length,provider_calls:calls,input_bytes:inputBytes,dimensions:1024,development:metrics(detail.slice(0,30)),additional:metrics(detail.slice(30)),total:metrics(detail),regressions:detail.filter(x=>x.local.top5&&!x.hybrid.top5).map(x=>x.query),details:detail.map(x=>({query:x.query,expected:x.expected,local_top:x.local.top.slice(0,5),hybrid_top:x.hybrid.top.slice(0,5),mode:x.hybrid.mode,pass:x.hybrid.top5}))};
}
return {cases,runBenchmark};
});
