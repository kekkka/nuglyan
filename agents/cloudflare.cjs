'use strict';
// Server-side only. User must explicitly configure a Cloudflare Workers Free account.
function cloudflareEmbeddings({accountId,token,fetcher=globalThis.fetch}){
 if(!/^[a-f0-9]{32}$/i.test(accountId||'')||!token)throw Error('Cloudflare account configuration required');
 return async texts=>{if(!Array.isArray(texts)||!texts.length||texts.length>201||texts.some(t=>typeof t!=='string'||t.length>6000))throw Error('Invalid bounded embedding batch');
 const vectors=[];for(let i=0;i<texts.length;i+=16){const response=await fetcher('https://api.cloudflare.com/client/v4/accounts/'+accountId+'/ai/run/@cf/baai/bge-m3',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({text:texts.slice(i,i+16)}),signal:AbortSignal.timeout(20000)});if(!response.ok)throw Error('Embedding provider unavailable');const body=await response.json();const data=body.result?.data;if(!Array.isArray(data)||data.length!==Math.min(16,texts.length-i))throw Error('Unexpected embedding response');vectors.push(...data);}
 return vectors;};
}
module.exports={cloudflareEmbeddings};
