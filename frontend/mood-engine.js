/* Public-catalog recommendation core; no network or private records. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.NugMood=api;})(globalThis,function(){
'use strict';
const profiles=[["Уютное",/уют|комфорт|тепл|душевн|добр|отдох|расслаб|спокой/,/уют|душевн|тепл|семейн|добр|комеди|романти|легк|повседнев/],
["Лёгкое",/легк|ненапряж|отвлеч|разгруз|ненапряг|легкая/,/легк|комеди|юмор|весел|романти|беззабот/],
["Напряжённое",/напряж|мураш|затян|держ|нерв|залип/,/напряж|триллер|детектив|расслед|криминал|интриг|опасн|саспенс/],
["Мрачное",/мрач|темн|тяжел|жестк|депрессив/,/мрач|темн|тяжел|криминал|нуар|триллер|психолог/],
["Трогательное",/трог|плак|слез|эмоцион/,/трог|семейн|душевн|драм|отношен|любов|потер/],
["Динамичное",/динами|быстр|экшен|драйв|первой серии/,/динами|боевик|экшен|приключ|погон|интриг/],
["Атмосферное",/атмосфер|погруж|эстет/,/атмосфер|эпох|историчес|неонуар|визуал/]];
function normalize(s){return String(s??"").toLowerCase().replace(/ё/g,"е");}
function parseIntent(query){
 const raw=normalize(query).trim().slice(0,200);
 const negatives=[...raw.matchAll(/(?:^|[\s,])(?:без|не|кроме)\s+([^,.!?;]+)/g)].map(x=>x[1].trim());
 const noMystic=negatives.some(x=>/^мистик/.test(x));
 const unsupported=negatives.filter(x=>!/^мистик[аиу]?$/.test(x));
 const positive=raw.replace(/(?:^|[\s,])(?:без|не|кроме)\s+[^,.!?;]+/g," ");
 const type=/\bfilm\b|фильм/.test(positive)&&!/сериал/.test(positive)?"film":/сериал/.test(positive)&&!/фильм/.test(positive)?"series":null;
 const moods=profiles.filter(x=>x[1].test(positive));
 const terms=positive.match(/[а-яa-z]{4,}/g)||[];
 return {positive,type,noMystic,unsupported,moods,terms:terms.filter(t=>!/^(хочу|посмотр|сериал|фильм|чтобы|очень|чтонибудь|подбер|вечер|сегодня|пожалуй)/.test(t))};
}
function publicDocument(card){
 const c=card.characteristics||{};
 const fields=[card.title,card.synopsis,card.authorReview,card.authorNotes,...(Array.isArray(card.genres)?card.genres:[]),...(Array.isArray(card.countries)?card.countries:[]),...(Array.isArray(card.tags)?card.tags:[]),JSON.stringify({atmos:c.atmos,topic:c.topic,answers:c.answers})];
 return normalize(fields.filter(Boolean).join(" ")).slice(0,6000);
}
function cosine(a,b){
 if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length||!a.length)return null;
 let dot=0,aa=0,bb=0;for(let i=0;i<a.length;i++){if(!Number.isFinite(a[i])||!Number.isFinite(b[i]))return null;dot+=a[i]*b[i];aa+=a[i]**2;bb+=b[i]**2;}
 return aa&&bb?dot/Math.sqrt(aa*bb):null;
}
async function recommend(query,rows,{embed,limit=8,semanticThreshold=0.55}={}){
 const intent=parseIntent(query);
 if(!intent.positive.trim()&&!intent.noMystic)return {mode:"clarify",reason:"Уточни пожелание",hits:[]};
 if(intent.unsupported.length)return {mode:"clarify",reason:"Уточни исключения: пока подтверждаем только отсутствие мистики.",hits:[]};
 const candidates=rows.filter(r=>r&&typeof r.entry_id==="string"&&r.card&&(!intent.type||r.card.type===intent.type)&&(!intent.noMystic||r.card.characteristics?.noMystic===true)).map(r=>({id:r.entry_id,card:r.card,doc:publicDocument(r.card)}));
 let vectors=null;
 if(typeof embed==="function"&&intent.positive.trim()&&candidates.length&&candidates.length<=200){
  try{const v=await embed([intent.positive,...candidates.map(c=>c.doc)]);if(Array.isArray(v)&&v.length===candidates.length+1&&v.every(x=>cosine(x,v[0])!==null))vectors=v;}catch{}
 }
 const hits=candidates.map((c,i)=>{
  const reasons=[],moods=intent.moods.filter(m=>m[2].test(c.doc));
  const terms=intent.terms.filter(t=>c.doc.includes(t.length>6?t.slice(0,-2):t));
  if(moods.length)reasons.push("Совпадение с настроением: "+moods.map(m=>m[0]).join(", ")+" (по описанию и жанру)");
  if(terms.length)reasons.push("Совпадение в описании: "+terms.join(", "));
  const sim=vectors?cosine(vectors[0],vectors[i+1]):null;
  if(sim!==null&&sim>=semanticThreshold)reasons.push("Смысловая близость текста (не гарантия всех пожеланий)");
  if(intent.noMystic)reasons.push("Автор подтвердил отсутствие мистики");
  const evidence=(intent.moods.length?moods.length>0:terms.length>0)||(sim!==null&&sim>=semanticThreshold)||(!intent.terms.length&&!intent.moods.length&&intent.noMystic);
  const score=4*moods.length+terms.length+(sim!==null&&sim>=semanticThreshold?5*sim:0);
  return evidence?{entry_id:c.id,score:score||1,reasons}:null;
 }).filter(Boolean).sort((a,b)=>b.score-a.score||a.entry_id.localeCompare(b.entry_id)).slice(0,Math.min(30,Math.max(1,limit)));
 return {mode:vectors?"semantic":"local",hits,reason:hits.length?"":"Нет достаточно подтверждённых совпадений."};
}
return {parseIntent,publicDocument,cosine,recommend};

});
