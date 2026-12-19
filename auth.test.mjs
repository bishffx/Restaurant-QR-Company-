import assert from "node:assert/strict";
import worker from "./dist/server/index.js";
import {openDatabase} from "./sqlite.mjs";
const {DB,db}=openDatabase();
const origin="https://dineflow.example";
const env={DB,APP_ORIGIN:origin,GOOGLE_CLIENT_ID:"fake-client-id",GOOGLE_CLIENT_SECRET:"fake-client-secret",DINEFLOW_ADMIN_EMAIL:"admin@example.com"};
const request=(p,settings={})=>worker.fetch(new Request(origin+p,settings),env);
const getCookie=(res,name)=>res.headers.getSetCookie().find(c=>c.startsWith(name+"="))?.split(";")[0];
const login=await request("/auth/login?return_to=/admin");
assert.equal(login.status,303);
const loc=new URL(login.headers.get("location"));
assert.equal(loc.origin,"https://accounts.google.com");
assert.equal(loc.searchParams.get("code_challenge_method"),"S256");
assert.equal(loc.searchParams.get("redirect_uri"),origin+"/auth/callback");
const state=loc.searchParams.get("state"),cookie=getCookie(login,"dineflow_oauth");
assert.ok(cookie&&login.headers.getSetCookie()[0].includes("HttpOnly")&&login.headers.getSetCookie()[0].includes("Secure"));
const mismatched=await request("/auth/callback?code=example&state=wrong",{headers:{Cookie:cookie}});
assert.equal(mismatched.status,400);
const fakeFetch=globalThis.fetch;
let seen=0;
globalThis.fetch=async (url,options)=>{
 if(url==="https://oauth2.googleapis.com/token"){
   seen++;
   assert.equal(options.body.get("client_secret"),env.GOOGLE_CLIENT_SECRET);
   assert.ok(options.body.get("code_verifier"));
   return Response.json({access_token:"fake-access-token"});
 }
 if(url==="https://openidconnect.googleapis.com/v1/userinfo"){
   seen++;
   assert.equal(options.headers.Authorization,"Bearer fake-access-token");
   return Response.json({sub:"google-admin-id",email:"admin@example.com",email_verified:true});
 }
 throw Error("Unexpected provider request");
};
try{
 const cb=await request("/auth/callback?code=example&state="+state,{headers:{Cookie:cookie}});
 assert.equal(cb.status,303);assert.equal(cb.headers.get("location"),"/admin");assert.equal(seen,2);
 const session=getCookie(cb,"dineflow_session");assert.ok(session);
 const me=await request("/api/session",{headers:{Cookie:session}});assert.equal((await me.json()).role,"admin");
 const replay=await request("/auth/callback?code=example&state="+state,{headers:{Cookie:cookie}});assert.equal(replay.status,400);
 const external=await request("/auth/login?return_to=https://evil.example");
 const state2=new URL(external.headers.get("location")).searchParams.get("state");
 const cb2=await request("/auth/callback?code=example&state="+state2,{headers:{Cookie:getCookie(external,"dineflow_oauth")}});
 assert.equal(cb2.headers.get("location"),"/owner");
 const logout=await request("/auth/logout",{method:"POST",headers:{Cookie:session,Origin:origin}});assert.equal(logout.status,303);
 assert.equal((await (await request("/api/session",{headers:{Cookie:session}})).json()).role,"guest");
 const unverifiedLogin=await request("/auth/login");
 globalThis.fetch=async url=>url.includes("/token")?Response.json({access_token:"fake-access-token"}):Response.json({sub:"fake",email:"admin@example.com",email_verified:false});
 const unverifiedState=new URL(unverifiedLogin.headers.get("location")).searchParams.get("state");
 const unverified=await request("/auth/callback?code=example&state="+unverifiedState,{headers:{Cookie:getCookie(unverifiedLogin,"dineflow_oauth")}});
 assert.equal(unverified.status,400);assert.equal(getCookie(unverified,"dineflow_session"),undefined);
}finally{globalThis.fetch=fakeFetch}
console.log("PASS: Google login initiation, PKCE, state validation, session creation, admin identity, callback replay, open-redirect protection, logout, unverified email rejected (mocked provider).");
