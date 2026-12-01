/* Preview client: no credentials beyond the existing public API key. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.NugPreviewAI=api;})(globalThis,function(){
'use strict';
const ORIGIN='https://deploy-preview-9--nuglyan.netlify.app';
async function recommend({query,type,rows,engine,fetcher,base,key,enabled,timeout=22000}){
 const local=()=>engine.recommend(query,rows,{limit:30});
 if(!enabled)return local();
 const intent=engine.parseIntent(query);
 if(intent.unsupported.length||!intent.positive)return local();
 const controller=new AbortController();let timer;
 try{
  const request=async()=>{const res=await fetcher(base+'/functions/v1/nuglyan-ai-preview',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({query,type:type||null}),signal:controller.signal});
   if(!res.ok)throw Error('http');
   return res.json();};
  const data=await Promise.race([request(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('timeout'));},timeout);})]);
  if(data?.ok!==true||data.mode!=='semantic'||!Array.isArray(data.hits)||data.hits.length>30)throw Error('invalid');
  const ids=new Set(rows.map(r=>r.entry_id)),seen=new Set();
  for(const h of data.hits){if(!h||!ids.has(h.entry_id)||seen.has(h.entry_id)||!Number.isFinite(h.score)||h.score<=0||!Array.isArray(h.reasons)||!h.reasons.every(x=>typeof x==='string'))throw Error('invalid_hit');seen.add(h.entry_id);}
  return {mode:'semantic',hits:data.hits,reason:data.hits.length?'':'Нет достаточно подтверждённых совпадений.'};
 }catch{return local();}finally{clearTimeout(timer);}
}
return {ORIGIN,recommend};
});
