// PostgREST return=minimal may return HTTP 201 with an empty body.
export async function readRestResponse(response){
 if(!response.ok)throw Error("database");
 const body=await response.text();
 return body.trim()?JSON.parse(body):null;
}
