import {createServer} from "node:http";
import fs from "node:fs";
import path from "node:path";
import worker from "./dist/server/index.js";
import {openDatabase} from "./sqlite.mjs";
if(fs.existsSync(".env"))process.loadEnvFile(".env");
const PORT=Number(process.env.PORT||3000);
const origin=process.env.APP_ORIGIN||"http://localhost:"+PORT;
if(!["localhost","127.0.0.1"].includes(new URL(origin).hostname))throw Error("Local Node server is for localhost development. Deploy the Worker with Wrangler for public hosting.");
fs.mkdirSync(".data",{recursive:true});
const {DB}=openDatabase(path.resolve(".data/dineflow.sqlite"));
const env={DB,DINEFLOW_ADMIN_EMAIL:process.env.DINEFLOW_ADMIN_EMAIL,GOOGLE_CLIENT_ID:process.env.GOOGLE_CLIENT_ID,GOOGLE_CLIENT_SECRET:process.env.GOOGLE_CLIENT_SECRET,APP_ORIGIN:origin};
createServer(async(req,res)=>{
 try{
  const chunks=[];let total=0;
  for await(const c of req){total+=c.length;if(total>262144){res.writeHead(413);res.end("Request too large");return}chunks.push(c)}
  const h=new Headers();for(const [k,v] of Object.entries(req.headers))if(v)h.set(k,Array.isArray(v)?v.join(","):v);
  const actualOrigin="http://"+req.headers.host;
  if(!["localhost","127.0.0.1"].includes(new URL(actualOrigin).hostname)){res.writeHead(400);res.end("Invalid host");return}
  const out=await worker.fetch(new Request(actualOrigin+req.url,{method:req.method,headers:h,body:req.method==="GET"||req.method==="HEAD"?undefined:Buffer.concat(chunks)}),env);
  const headers=Object.fromEntries(out.headers);delete headers["set-cookie"];
  const cookies=out.headers.getSetCookie();if(cookies.length)headers["set-cookie"]=cookies;
  res.writeHead(out.status,headers);res.end(Buffer.from(await out.arrayBuffer()));
 }catch(e){console.error(e.message);res.writeHead(500);res.end("Unexpected server error")}
}).listen(PORT,"127.0.0.1",()=>console.log("DineFlow running at "+origin+" — public menu and owner demo ready."+(!env.GOOGLE_CLIENT_ID?" Configure .env to enable Google account sign-in.":"")));
