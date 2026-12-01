// Isolated owner-only diagnostic. No production catalog reads or writes.
// Never echo the Cloudflare token, provider errors, or embeddings.
const MODEL="@cf/baai/bge-m3";
const ACCOUNT="60a6d014a0b03b26a71de7311c2fe925";
const reply=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async(req:Request)=>{
 if(req.method!=="POST")return reply(405,{ok:false,error:"method"});
 const expected=Deno.env.get("NUGLYAN_DIAGNOSTIC_KEY");
 const supplied=req.headers.get("x-diagnostic-key")||"";
 if(!expected||expected.length<32)return reply(503,{ok:false,error:"diagnostic_key_not_configured"});
 if(supplied.length<32||supplied.length>256)return reply(403,{ok:false,error:"diagnostic_key_required"});
 const enc=new TextEncoder();
 const aHash=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(expected)));
 const bHash=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(supplied)));
 let diff=0;for(let i=0;i<aHash.length;i++)diff|=aHash[i]^bHash[i];
 if(diff!==0)return reply(403,{ok:false,error:"diagnostic_key_required"});
 const token=Deno.env.get("CLOUDFLARE_API_TOKEN");
 if(!token)return reply(503,{ok:false,error:"cloudflare_secret_missing"});
 let input:unknown;
 try{input=await req.json();}catch{return reply(400,{ok:false,error:"invalid_json"});}
 if(!input||typeof input!=="object"||!("confirm_free_plan" in input)||input.confirm_free_plan!==true)return reply(400,{ok:false,error:"confirm_free_plan_required"});
 try{
 const upstream=await fetch("https://api.cloudflare.com/client/v4/accounts/"+ACCOUNT+"/ai/run/"+MODEL,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({text:["Хочу лёгкую уютную комедию после работы","Добрая семейная комедия с юмором","Мрачный криминальный триллер"]}),signal:AbortSignal.timeout(20000)});
 if(!upstream.ok)return reply(502,{ok:false,error:"cloudflare_request_failed",provider_status:upstream.status});
 const data=await upstream.json();const vectors=data?.result?.data;
 if(data?.success!==true||!Array.isArray(vectors)||vectors.length!==3||!vectors.every((v:unknown)=>Array.isArray(v)&&v.length===1024&&v.every(Number.isFinite)))return reply(502,{ok:false,error:"unexpected_embedding_response"});
 const cos=(a:number[],b:number[])=>{let dot=0,aa=0,bb=0;for(let i=0;i<a.length;i++){dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}return dot/Math.sqrt(aa*bb);};
 const a=cos(vectors[0],vectors[1]),b=cos(vectors[0],vectors[2]);
 if(!Number.isFinite(a)||!Number.isFinite(b))return reply(502,{ok:false,error:"invalid_embedding"});
 return reply(200,{ok:true,model:MODEL,dimensions:vectors[0].length,semantic_smoke_pass:a>b,comedy_similarity:Math.round(a*1000)/1000,thriller_similarity:Math.round(b*1000)/1000});
 }catch{return reply(502,{ok:false,error:"provider_unavailable"});}
});