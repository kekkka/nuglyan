// Isolated dashboard-only benchmark, no database writes or arbitrary model inputs.
// API gateway legacy JWT verification is replaced by explicit secret API key verification.
import "./mood-engine.js";
import "./benchmark.js";
const MODEL="@cf/baai/bge-m3",ACCOUNT="60a6d014a0b03b26a71de7311c2fe925";
const encoder=new TextEncoder();
const json=(status:number,value:unknown)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const equal=async(a:string,b:string)=>{
 const aa=new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(a))),bb=new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(b)));
 let d=0;for(let i=0;i<aa.length;i++)d|=aa[i]^bb[i];return d===0;
};
async function authorized(req:Request){
 const key=req.headers.get("apikey")||"";
 if(!key.startsWith("sb_secret_")||key.length>300)return false;
 try{
  const keys=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")||"{}");
  for(const candidate of Object.values(keys))if(typeof candidate==="string"&&candidate.startsWith("sb_secret_")&&await equal(key,candidate))return true;
 }catch{}
 return false;
}
Deno.serve(async(req:Request)=>{
 if(req.method!=="POST")return json(405,{ok:false,error:"method"});
 if(!await authorized(req))return json(403,{ok:false,error:"dashboard_secret_key_required"});
 let body;try{const raw=await req.text();if(raw.length>256)return json(400,{ok:false,error:"input"});body=JSON.parse(raw);}catch{return json(400,{ok:false,error:"input"});}
 if(body?.confirm_free_plan!==true)return json(400,{ok:false,error:"confirm_free_plan_required"});
 const token=Deno.env.get("CLOUDFLARE_API_TOKEN"),base=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY");
 if(!token||!base||!anon)return json(503,{ok:false,error:"configuration_missing"});
 let stage="read_catalog",providerStatus=0;
 try{
  const resp=await fetch(base+"/rest/v1/kinoteka_publications?select=entry_id,card&order=entry_id&limit=101",{headers:{apikey:anon,Authorization:"Bearer "+anon},signal:AbortSignal.timeout(8000)});
  if(!resp.ok)throw Error("catalog_read_failed");
  const source=await resp.json();if(!Array.isArray(source)||source.length>100||source.length<1)throw Error("catalog_size");
  const rows=source.map((r:any)=>({entry_id:r.entry_id,card:{title:r.card?.title,type:r.card?.type,synopsis:r.card?.synopsis,genres:r.card?.genres,countries:r.card?.countries,tags:r.card?.tags,characteristics:{atmos:r.card?.characteristics?.atmos,topic:r.card?.characteristics?.topic,noMystic:r.card?.characteristics?.noMystic}}}));
  const engine=(globalThis as any).NugMood,benchmark=(globalThis as any).NugBenchmark;
  const deadline=Date.now()+95000;
  stage="cloudflare";
  const infer=async(text:string[])=>{
   if(Date.now()>deadline)throw Error("benchmark_timeout");
   const result=await fetch("https://api.cloudflare.com/client/v4/accounts/"+ACCOUNT+"/ai/run/"+MODEL,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({text}),signal:AbortSignal.timeout(Math.max(1000,Math.min(18000,deadline-Date.now())))});
   providerStatus=result.status;if(!result.ok)throw Error("provider_request_failed");
   const d=await result.json();if(d?.success!==true)throw Error("provider_failed");
   return d.result?.data;
  };
  const report=await benchmark.runBenchmark(engine,rows,infer);
  return json(200,{ok:true,model:MODEL,...report});
 }catch(e){const code=e instanceof Error?e.message:"benchmark_failed";return json(502,{ok:false,stage,provider_status:providerStatus||undefined,error:["catalog_read_failed","catalog_size","catalog_or_suite_size","evaluation_budget","invalid_embeddings","unexpected_semantic_fallback","benchmark_timeout","provider_request_failed","provider_failed"].includes(code)?code:"benchmark_failed"});}
});
