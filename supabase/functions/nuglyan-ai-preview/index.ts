/* Isolated preview only; public requests cannot read private data or exceed atomic global budget.
 * CORS is not authentication. A caller could forge Origin; global budget is the actual cost boundary.
 */
import "./mood-engine.js";
import {readRestResponse} from "./rest-response.mjs";
const MODEL="@cf/baai/bge-m3",ACCOUNT="60a6d014a0b03b26a71de7311c2fe925",ORIGIN="https://deploy-preview-9--nuglyan.netlify.app";
const encoder=new TextEncoder();
const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
const valid=(v:unknown):v is number[]=>Array.isArray(v)&&v.length===1024&&v.every(Number.isFinite)&&v.some(x=>x!==0);
const keyFrom=(name:string,legacy:string)=>{try{const v=JSON.parse(Deno.env.get(name)||"{}");if(typeof v.default==="string")return v.default;}catch{}return Deno.env.get(legacy)||"";};
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin")||"";
 const headers={"Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin",...(origin===ORIGIN?{"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"apikey, content-type, authorization"}:{})};
 const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});
 if(origin!==ORIGIN)return reply(403,{ok:false,error:"origin_not_allowed"});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply(405,{ok:false,error:"method"});
 const base=Deno.env.get("SUPABASE_URL"),anon=keyFrom("SUPABASE_PUBLISHABLE_KEYS","SUPABASE_ANON_KEY"),service=keyFrom("SUPABASE_SECRET_KEYS","SUPABASE_SERVICE_ROLE_KEY"),token=Deno.env.get("CLOUDFLARE_API_TOKEN");
 if(!base||!anon||!service||!token)return reply(503,{ok:false,error:"configuration"});
 // A publishable key is NOT authentication. Restrict data access and reserve quota on the server.
 if(!req.headers.get("apikey"))return reply(403,{ok:false,error:"apikey_required"});
 let fallback="unavailable";
 try{
  const raw=await req.text();if(encoder.encode(raw).length>4096)return reply(413,{ok:false,error:"request_size"});
  let data;try{data=JSON.parse(raw);}catch{return reply(400,{ok:false,error:"input"});}
  if(!data||typeof data.query!=="string"||!data.query.trim()||data.query.length>200||![null,"film","series"].includes(data.type??null))return reply(400,{ok:false,error:"input"});
  const engine=(globalThis as any).NugMood, intent=engine.parseIntent(data.query);
  if(intent.unsupported.length||!intent.positive)return reply(200,{ok:true,mode:"clarify",hits:[]});
  const deadline=Date.now()+19500;
  const get=async(path:string,key:string,options:RequestInit={})=>{
   const auth=key.startsWith("sb_")?{}:{Authorization:"Bearer "+key};
   const r=await fetch(base+"/rest/v1/"+path,{...options,headers:{apikey:key,...auth,"Content-Type":"application/json",...(options.headers||{})},signal:AbortSignal.timeout(Math.max(1000,Math.min(6000,deadline-Date.now())))});
   return await readRestResponse(r);
  };
  const src=await get("kinoteka_publications?select=entry_id,card&order=entry_id&limit=201",anon);
  if(!Array.isArray(src)||!src.length||src.length>200)return reply(503,{ok:false,error:"catalog_limit"});
  const rows=src.filter(r=>!data.type||r.card?.type===data.type).map(r=>({entry_id:r.entry_id,card:{title:r.card?.title,type:r.card?.type,synopsis:r.card?.synopsis,genres:r.card?.genres,countries:r.card?.countries,tags:r.card?.tags,characteristics:{atmos:r.card?.characteristics?.atmos,topic:r.card?.characteristics?.topic,noMystic:r.card?.characteristics?.noMystic}}}));
  const entries=new Map<string,string[]>();for(const r of rows){const doc=engine.publicDocument(r.card);entries.set(doc,[...(entries.get(doc)||[]),r.entry_id]);}
  const embed=async(texts:string[])=>{
   const query=texts[0].slice(0,200),docs=texts.slice(1).map(t=>t.slice(0,1000));
   const keys=await Promise.all(docs.map(t=>hash(MODEL+"|preview-v1|"+t)));
   const idList=texts.slice(1).map(t=>entries.get(t)?.[0]);
   if(idList.some(id=>!id||!/^[a-zA-Z0-9_-]{1,100}$/.test(id)))throw Error("cache_id");
   const cacheRows=await get("nuglyan_ai_preview_cache?select=entry_id,doc_hash,embedding&limit=201",service);
   const cache=new Map<string,number[]>();if(!Array.isArray(cacheRows))throw Error("cache");
   for(const r of cacheRows)if(valid(r.embedding))cache.set(r.doc_hash,r.embedding);
   const missing=[...new Set(keys)].filter(k=>!cache.has(k));
   const infer=async(text:string[])=>{
    if(Date.now()>deadline)throw Error("deadline");
    const payload=JSON.stringify({text});
    const reserved=await get("rpc/nuglyan_ai_preview_reserve",service,{method:"POST",body:JSON.stringify({p_bytes:encoder.encode(payload).length})});
    if(reserved!==true){fallback="daily_limit";throw Error("daily_limit");}
    if(Date.now()>deadline)throw Error("deadline");
    const result=await fetch("https://api.cloudflare.com/client/v4/accounts/"+ACCOUNT+"/ai/run/"+MODEL,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:payload,signal:AbortSignal.timeout(Math.max(1000,Math.min(7000,deadline-Date.now())))});
    if(!result.ok){fallback=result.status===429?"provider_limit":"provider_unavailable";throw Error("provider");}
    const output=await result.json(),v=output?.result?.data;
    if(output?.success!==true||!Array.isArray(v)||v.length!==text.length||!v.every(valid))throw Error("embedding");
    return v as number[][];
   };
   for(let i=0;i<missing.length;i+=16){
    const part=missing.slice(i,i+16),values=await infer(part.map(k=>docs[keys.indexOf(k)]));
    for(let j=0;j<part.length;j++)cache.set(part[j],values[j]);
    await get("nuglyan_ai_preview_cache?on_conflict=entry_id",service,{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify(part.map((k,j)=>({entry_id:idList[keys.indexOf(k)],doc_hash:k,embedding:values[j],updated_at:new Date().toISOString()})))});
   }
   const [q]=await infer([query]);
   return [q,...keys.map(k=>cache.get(k))];
  };
  const result=await engine.recommend(data.query,rows,{embed,limit:30,semanticThreshold:0.55});
  console.info(JSON.stringify({event:"nuglyan_ai_preview_result",mode:result.mode,reason:result.mode==="semantic"?"ok":fallback}));
  if(result.mode!=="semantic")return reply(200,{ok:true,mode:result.mode,reason:fallback,hits:[]});
  return reply(200,{ok:true,mode:"semantic",hits:result.hits});
 }catch{return reply(503,{ok:false,error:fallback});}
});
