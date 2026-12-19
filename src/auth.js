// Standalone Google OAuth authorization-code flow.
// No ChatGPT-specific request headers are trusted.
const SESSION_COOKIE="dineflow_session", STATE_COOKIE="dineflow_oauth";
const SESSION_SECONDS=7*24*60*60, STATE_SECONDS=600;
const now=()=>Math.floor(Date.now()/1000);
const base64url=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
const randomToken=()=>base64url(crypto.getRandomValues(new Uint8Array(32)));
async function hashToken(s){return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))))}
const authCookie=(req,name,value,maxAge)=>name+"="+value+"; Path=/; HttpOnly; SameSite=Lax; Max-Age="+maxAge+(new URL(req.url).protocol==="https:"?"; Secure":"");
function cookie(req,name){
 const value=(req.headers.get("cookie")||"").split(";").map(v=>v.trim()).find(v=>v.startsWith(name+"="))?.slice(name.length+1);
 return typeof value==="string"&&/^[A-Za-z0-9_-]{43}$/.test(value)?value:null;
}
function approvedReturn(path){return ["/owner","/admin","/dashboard","/"].includes(path)?path:"/owner"}
function externalOrigin(env){
 try {
  const u=new URL(env.APP_ORIGIN||"");
  if(u.protocol==="https:"||u.protocol==="http:"&&["localhost","127.0.0.1"].includes(u.hostname))return u.origin;
 } catch {}
 return null;
}
function redirectAuth(path,cookies=[]){
 const h=new Headers({"Location":path,"Cache-Control":"no-store","Referrer-Policy":"no-referrer"});
 for(const c of cookies)h.append("Set-Cookie",c);
 return new Response(null,{status:303,headers:h});
}
function authError(message,status=400){
 // Messages here are fixed, never supplied by the provider.
 return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>DineFlow | Sign-in</title><link rel="stylesheet" href="/style.css"><main class="center-error"><h1>Sign-in unavailable</h1><p>'+message+'</p><a class="btn primary" href="/owner">Return to the owner portal</a></main></html>',{status,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"}});
}
async function identity(req,env){
 const token=cookie(req,SESSION_COOKIE);if(!token)return null;
 const row=await env.DB.prepare("SELECT user_id,email FROM auth_sessions WHERE token_hash=? AND expires_at>?").bind(await hashToken(token),now()).first();
 if(!row)return null;
 return {id:row.user_id,admin:!!env.DINEFLOW_ADMIN_EMAIL&&row.email.toLowerCase()===String(env.DINEFLOW_ADMIN_EMAIL).trim().toLowerCase()};
}
async function authRoute(req,env,u){
 const p=u.pathname;
 const origin=externalOrigin(env);
 if(p==="/auth/login"&&req.method==="GET"){
  if(!origin||!env.GOOGLE_CLIENT_ID||!env.GOOGLE_CLIENT_SECRET)return authError("The site owner must configure Google sign-in before accounts can be used.",503);
  if(u.origin!==origin)return authError("Please use the configured website address.",400);
  const state=randomToken(),verifier=randomToken(),returnTo=approvedReturn(u.searchParams.get("return_to"));
  await env.DB.prepare("DELETE FROM auth_attempts WHERE expires_at<=?").bind(now()).run();
  await env.DB.prepare("INSERT INTO auth_attempts(state_hash,verifier,return_to,expires_at) VALUES(?,?,?,?)").bind(await hashToken(state),verifier,returnTo,now()+STATE_SECONDS).run();
  const url=new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:origin+"/auth/callback",response_type:"code",scope:"openid email",state,code_challenge:await hashToken(verifier),code_challenge_method:"S256",prompt:"select_account"}).toString();
  return redirectAuth(url.href,[authCookie(req,STATE_COOKIE,state,STATE_SECONDS)]);
 }
 if(p==="/auth/callback"&&req.method==="GET"){
  if(!origin||u.origin!==origin||!env.GOOGLE_CLIENT_ID||!env.GOOGLE_CLIENT_SECRET)return authError("Sign-in is not configured.",503);
  const state=u.searchParams.get("state"),saved=cookie(req,STATE_COOKIE),code=u.searchParams.get("code");
  if(!state||state!==saved||!code||code.length>4096)return authError("The sign-in attempt expired or was cancelled. Please try again.");
  const row=await env.DB.prepare("DELETE FROM auth_attempts WHERE state_hash=? RETURNING verifier,return_to,expires_at").bind(await hashToken(state)).first();
  if(!row||row.expires_at<=now())return authError("The sign-in attempt has expired. Please try again.");
  try{
   const tr=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code,client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,redirect_uri:origin+"/auth/callback",grant_type:"authorization_code",code_verifier:row.verifier})});
   if(!tr.ok)return authError("Google could not complete the sign-in. Please try again.");
   const tk=await tr.json();
   if(typeof tk.access_token!=="string")return authError("Google did not return an access token.");
   const pr=await fetch("https://openidconnect.googleapis.com/v1/userinfo",{headers:{Authorization:"Bearer "+tk.access_token}});
   if(!pr.ok)return authError("Google could not verify your account.");
   const profile=await pr.json();
   if(profile.email_verified!==true||typeof profile.sub!=="string"||!profile.sub||profile.sub.length>200||typeof profile.email!=="string"||profile.email.length>320)return authError("Please sign in using a verified Google email address.");
   const session=randomToken(),old=cookie(req,SESSION_COOKIE);
   if(old)await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash=?").bind(await hashToken(old)).run();
   await env.DB.prepare("DELETE FROM auth_sessions WHERE expires_at<=?").bind(now()).run();
   await env.DB.prepare("INSERT INTO auth_sessions(token_hash,user_id,email,expires_at) VALUES(?,?,?,?)").bind(await hashToken(session),"google:"+profile.sub,profile.email.trim().toLowerCase(),now()+SESSION_SECONDS).run();
   return redirectAuth(approvedReturn(row.return_to),[authCookie(req,STATE_COOKIE,"",0),authCookie(req,SESSION_COOKIE,session,SESSION_SECONDS)]);
  }catch{return authError("The sign-in provider is unavailable. Please try again.",502)}
 }
 if(p==="/auth/logout"&&req.method==="POST"){
  if(req.headers.get("origin")!==u.origin)return new Response("Invalid origin",{status:403});
  const token=cookie(req,SESSION_COOKIE);
  if(token)await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash=?").bind(await hashToken(token)).run();
  return redirectAuth("/",[authCookie(req,SESSION_COOKIE,"",0),authCookie(req,STATE_COOKIE,"",0)]);
 }
 if(p==="/auth/logout"&&req.method==="GET"){
  return new Response('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign out | DineFlow</title><link rel="stylesheet" href="/style.css"><main class="center-error"><h1>Sign out?</h1><form method="post" action="/auth/logout"><button class="btn primary" type="submit">Sign out</button></form><a class="btn outline" href="/owner">Cancel</a></main></html>',{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
 }
 return new Response("Not found",{status:404});
}
