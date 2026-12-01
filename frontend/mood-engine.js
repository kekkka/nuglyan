/* Public catalog only. Local evidence and optional semantic ranking. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.NugMood=api;})(globalThis,function(){
'use strict';
const normalize=s=>String(s??'').toLowerCase().replace(/ё/g,'е');
const strings=v=>Array.isArray(v)?v.filter(x=>typeof x==='string'):typeof v==='string'?[v]:[];
const profiles=[
 {name:'Уютное',q:/уют|комфорт|тепл|душевн|добр|отдох|расслаб|спокой/,a:/уют|тепл|легк|добр|душевн|спокой/,g:/комеди|семейн|мелодрам/,d:/семейн|уют|добр|дружб|тепл/,bad:/мрач|напряж|тяжел|провокац|психолог/},
 {name:'Лёгкое',q:/легк|ненапряж|отвлеч|разгруз|ненапряг|смешн|посмея|весел|комеди/,a:/легк|тепл|весел|иронич/,g:/комеди/,d:/юмор|смешн|весел|беззабот/,bad:/мрач|напряж|тяжел|провокац|психолог/},
 {name:'Напряжённое',q:/напряж|мураш|затян|держ|нерв|залип/,a:/напряж|динамич/,g:/триллер|детектив|криминал/,d:/расслед|интриг|опасн|тайн|шантаж/,bad:/легк|тепл/},
 {name:'Мрачное',q:/мрач|темн|тяжел|жестк|депрессив/,a:/мрач|тяжел|психолог/,g:/триллер|криминал|детектив/,d:/преступлен|нуар|трагеди/,bad:/легк|тепл/},
 {name:'Трогательное',q:/трог|плак|слез|эмоцион/,a:/трог|эмоцион|тепл/,g:/мелодрам|драма/,d:/потер|любов|семь|отношен|отца|сын|дочер|трагеди/,bad:/провокац/},
 {name:'Динамичное',q:/динами|быстр|экшен|драйв|первой серии/,a:/динамич|напряж/,g:/боевик|приключ|триллер|криминал/,d:/погон|опасн|выживан/,bad:/легк|тепл/},
 {name:'Атмосферное',q:/атмосфер|погруж|эстет/,a:/атмосфер|ностальг/,g:/историчес/,d:/эпох|ссср|визуал/,bad:/$a/}
];
const aliases=[['врач','медицин','доктор','хирург','больниц'],['компьютер','программист','цифров','интернет','подпольного сервиса'],['пожар','огонь'],['стендап','комик'],['девяност','1990','90-е'],['школь','школ','учител'],['отец','отца','отцу','отцом'],['поиск','поиски','искать','разыскива'],['банд','группиров']];
const stop=/^(хочу|посмотр|смотр|сериал|фильм|чтобы|очень|что|нибудь|подбер|покаж|найди|вечер|сегодня|пожалуй|после|работ|истори|чтонибудь|про|мне|можно|время|какой|первой|серии|расслаб|отдох|уют|легк|смешн|комфорт|тепл|душевн|добр|спокой|напряж|мрач|темн|тяжел|трог|плак|слез|эмоцион|динами|атмосфер|затян)/;
function parseIntent(query){
 const raw=normalize(query).trim().slice(0,200);
 const negatives=[...raw.matchAll(/(?:^|[\s,])(?:без|не|кроме)\s+([^,.!?;]+)/g)].map(x=>x[1].trim());
 const noMystic=negatives.some(x=>/^мистик[аиу]?$/.test(x));
 const unsupported=negatives.filter(x=>!/^мистик[аиу]?$/.test(x));
 const positive=raw.replace(/(?:^|[\s,])(?:без|не|кроме)\s+[^,.!?;]+/g,' ').trim();
 const type=/\bfilm\b|фильм/.test(positive)&&!/сериал/.test(positive)?'film':/сериал/.test(positive)&&!/фильм/.test(positive)?'series':null;
 const moods=profiles.filter(x=>x.q.test(positive));
 const terms=[...new Set((positive.match(/[а-яa-z0-9]{3,}/g)||[]).filter(t=>!stop.test(t)))];
 return {positive,type,noMystic,unsupported,moods,terms};
}
function publicDocument(card){
 const c=card.characteristics||{};
 return normalize([card.title,card.synopsis,...strings(card.genres),...strings(card.countries),...strings(card.tags),c.atmos,c.topic,card.authorReview].filter(Boolean).join(' ')).slice(0,6000);
}
function cosine(a,b){
 if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length||!a.length)return null;
 let dot=0,aa=0,bb=0;for(let i=0;i<a.length;i++){if(!Number.isFinite(a[i])||!Number.isFinite(b[i]))return null;dot+=a[i]*b[i];aa+=a[i]**2;bb+=b[i]**2;}return aa&&bb?dot/Math.sqrt(aa*bb):null;
}
const matches=(term,text)=>{
 const stems=aliases.find(a=>a.some(x=>term.startsWith(x)||x.startsWith(term)&&term.length>=4))||[term.length>=5?term.slice(0,-2):term];
 return stems.some(s=>s.length>=3&&text.includes(s));
};
const incomplete=card=>/название требует уточнения|уточнить год|несколько одноименных|возможен одноименный/.test(normalize(card.synopsis));
async function recommend(query,rows,{embed,limit=8,semanticThreshold=0.55}={}){
 const intent=parseIntent(query);
 if(!intent.positive&&!intent.noMystic)return {mode:'clarify',reason:'Уточни пожелание',hits:[]};
 if(intent.unsupported.length)return {mode:'clarify',reason:'Недостаточно данных, чтобы надёжно проверить это исключение. Уточни пожелание.',hits:[]};
 const candidates=rows.filter(r=>r&&typeof r.entry_id==='string'&&r.card&&!incomplete(r.card)&&(!intent.type||r.card.type===intent.type)&&(!intent.noMystic||r.card.characteristics?.noMystic===true)).map(r=>({id:r.entry_id,card:r.card,doc:publicDocument(r.card)}));
 let vectors=null;
 if(typeof embed==='function'&&intent.positive&&candidates.length&&candidates.length<=200){try{const v=await embed([intent.positive,...candidates.map(c=>c.doc)]);if(Array.isArray(v)&&v.length===candidates.length+1&&v.every(x=>cosine(x,v[0])!==null))vectors=v;}catch{}}
 const hits=candidates.map((c,i)=>{
  const a=normalize(c.card.characteristics?.atmos),g=normalize(strings(c.card.genres).join(' ')),topic=normalize(c.card.characteristics?.topic),d=normalize(c.card.synopsis);
  const reasons=[];let moodScore=0,moodMatches=0;
  for(const p of intent.moods){
    const strong=p.a.test(a),genre=p.g.test(g),weak=p.d.test(topic+' '+d);
    const bad=p.bad.test(a)||((p.name==='Уютное'||p.name==='Лёгкое')&&/триллер|криминал|ужас/.test(g));
    if(bad&&!strong)continue;
    if(strong||genre||weak){moodMatches++;moodScore+=(strong?10:0)+(genre?5:0)+(weak?2:0);reasons.push('Признаки настроения: '+p.name);}
  }
  const terms=intent.terms.filter(t=>matches(t,c.doc));
  const termScore=terms.reduce((s,t)=>s+(matches(t,topic)?5:0)+(matches(t,g)?4:0)+(matches(t,d)?3:0)+(matches(t,normalize(c.card.title))?2:0)+1,0);
  if(terms.length)reasons.push('Совпадение по теме: '+terms.join(', '));
  const sim=vectors?cosine(vectors[0],vectors[i+1]):null;
  const semantic=sim!==null&&sim>=semanticThreshold;
  if(semantic)reasons.push('Смысловая близость опубликованного описания');
  if(intent.noMystic)reasons.push('Автор подтвердил отсутствие мистики');
  const conflict=intent.moods.some(p=>(p.name==='Уютное'||p.name==='Лёгкое')&&(p.bad.test(a)||/триллер|криминал|ужас/.test(g)))&&moodMatches===0;
  if(conflict)return null;
  const evidence=(intent.moods.length?moodMatches>0:terms.length>0)||semantic||(!intent.terms.length&&!intent.moods.length&&intent.noMystic);
  const score=moodScore+termScore+(semantic?20*sim:0);
  return evidence?{entry_id:c.id,score:score||1,reasons}:null;
 }).filter(Boolean).sort((a,b)=>b.score-a.score||a.entry_id.localeCompare(b.entry_id)).slice(0,Math.min(30,Math.max(1,limit)));
 return {mode:vectors?'semantic':'local',hits,reason:hits.length?'':'Нет достаточно подтверждённых совпадений.'};
}
return {parseIntent,publicDocument,cosine,recommend};
});
