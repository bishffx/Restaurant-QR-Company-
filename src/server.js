const SAMPLE={
 slug:"the-urban-cafe",name:"The Urban Café",description:"Coffee, comfort food & good company.",location:"Patia, Bhubaneswar",phone:"",plan:"Growth",active:true,tables:12,theme:"#17483c",
 categories:["Pizza","Burgers","Pasta","Beverages","Desserts"],
 items:[
 {id:"pizza1",name:"Margherita Pizza",category:"Pizza",description:"Wood-fired crust, fresh mozzarella, basil and San Marzano tomato.",price:249,veg:true,available:true,bestseller:true,photo:"pizza"},
 {id:"burger1",name:"Crispy Chicken Burger",category:"Burgers",description:"Crispy chicken, lettuce, signature sauce and brioche bun.",price:219,veg:false,available:true,bestseller:true,photo:"burger"},
 {id:"pasta1",name:"Creamy Alfredo",category:"Pasta",description:"Penne tossed in a silky parmesan and herb sauce.",price:289,veg:true,available:true,bestseller:false,photo:"pasta"},
 {id:"coffee1",name:"Classic Cold Coffee",category:"Beverages",description:"Chilled espresso, creamy milk and a little sweetness.",price:149,veg:true,available:true,bestseller:true,photo:"coffee"},
 {id:"brownie1",name:"Brownie & Ice Cream",category:"Desserts",description:"Warm chocolate brownie with a scoop of vanilla.",price:179,veg:true,available:true,bestseller:false,photo:"brownie"}
 ]};
const respond=(x,s=200)=>Response.json(x,{status:s,headers:{"Cache-Control":"no-store"}});
const fail=(m,s=400)=>respond({error:m},s);
const clean=(x,n=100)=>String(x??"").trim().slice(0,n);
const slugify=x=>clean(x,70).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
const validSlug=x=>/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x)&&x.length<=70;
function validateRestaurant(b,slug){
 const name=clean(b.name,80); if(!name)throw Error("Restaurant name is required.");
 const categories=[...new Set((Array.isArray(b.categories)?b.categories:[]).map(s=>clean(s,40)).filter(Boolean))].slice(0,40);
 const items=(Array.isArray(b.items)?b.items:[]).slice(0,500).map(x=>{
  const price=Number(x.price);if(!clean(x.name)||!Number.isFinite(price)||price<0||price>100000)throw Error("Each item needs a name and a valid price.");
  const category=clean(x.category,40);if(!categories.includes(category)) throw Error("Choose an existing category.");
  return {id:clean(x.id,50)||crypto.randomUUID(),name:clean(x.name,80),category,description:clean(x.description,300),price:Math.round(price*100)/100,veg:!!x.veg,available:!!x.available,bestseller:!!x.bestseller,photo:["pizza","burger","pasta","coffee","brownie","cafe"].includes(x.photo)?x.photo:"",image:typeof x.image==="string"&&/^https:\/\/[^\s"'<>();\\]+$/i.test(x.image)?clean(x.image,500):""};
 });
 if(new Set(items.map(i=>i.id)).size!==items.length)throw Error("Duplicate item IDs.");
 return {slug,name,description:clean(b.description,300),location:clean(b.location,120),phone:clean(b.phone,25).replace(/[^0-9]/g,""),plan:["Basic","Growth","Premium"].includes(b.plan)?b.plan:"Basic",active:b.active!==false,tables:Math.min(100,Math.max(1,Math.floor(Number(b.tables)||1))),theme:/^#[a-f0-9]{6}$/i.test(b.theme)?b.theme:"#17483c",categories,items};
}
async function ensureSample(env){
 await env.DB.prepare("INSERT OR IGNORE INTO restaurants(slug,data) VALUES(?,?)").bind(SAMPLE.slug,JSON.stringify(SAMPLE)).run();
}
async function restaurant(env,slug){
 const row=await env.DB.prepare("SELECT r.data,a.owner_id,a.review_status FROM restaurants r LEFT JOIN restaurant_access a ON a.restaurant_slug=r.slug WHERE r.slug=?").bind(slug).first();
 return row?{...JSON.parse(row.data),ownerId:row.owner_id||null,reviewStatus:row.review_status||(slug===SAMPLE.slug?"approved":"pending")}:null;
}
const canManage=(user,r)=>!!user&&!!r&&(user.admin||r.ownerId===user.id);
const isPublished=r=>!!r&&r.active&&r.reviewStatus==="approved";
function managementData(r){const {ownerId,...visible}=r;return visible}
function publicData(r,preview=false){
 return {slug:r.slug,name:r.name,description:r.description,location:r.location,phone:preview?"":r.phone,theme:r.theme,tables:r.tables,categories:r.categories,items:r.items.filter(i=>i.available),demo:r.slug===SAMPLE.slug,preview};
}
async function body(req){const type=req.headers.get("content-type")||"";if(!type.includes("application/json"))throw Error("JSON request required.");if(Number(req.headers.get("content-length"))>262144)throw Error("Request too large.");const s=await req.text();if(s.length>262144)throw Error("Request too large.");return JSON.parse(s)}
async function rate(env,key,seconds,max){
 const window=Math.floor(Date.now()/1000/seconds);
 const r=await env.DB.prepare("INSERT INTO rate_limits(key,window_start,hits) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN window_start=excluded.window_start THEN hits+1 ELSE 1 END, window_start=excluded.window_start RETURNING hits").bind(key,window).first();
 return Number(r.hits)<=max;
}
async function visitor(req,user){
 const input=user?.id||req.headers.get("cf-connecting-ip")||req.headers.get("x-real-ip")||req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()||"anonymous";
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(input));
 return Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("").slice(0,32);
}
function qrSvg(value) {
 const qr=new QRCode(-1,1);qr.addData(value);qr.make();let n=qr.getModuleCount(),p="";
 for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))p+="M"+(x+4)+" "+(y+4)+"h1v1h-1z";
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+(n+8)+' '+(n+8)+'" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="'+p+'" fill="#101510"/></svg>';
}
export default {async fetch(req,env){
 const u=new URL(req.url);const path=u.pathname; const method=req.method;
 try{
  if(path==="/app.js")return new Response(APP,{headers:{"Content-Type":"text/javascript; charset=utf-8","Cache-Control":"no-cache"}});
  if(path==="/style.css")return new Response(CSS,{headers:{"Content-Type":"text/css; charset=utf-8","Cache-Control":"no-cache"}});
  if(path.startsWith("/images/")&&PHOTO[path.slice(8)])return new Response(Uint8Array.from(atob(PHOTO[path.slice(8)]),c=>c.charCodeAt(0)),{headers:{"Content-Type":"image/jpeg","Cache-Control":"public,max-age=86400"}});
  if(path.startsWith("/auth/"))return await authRoute(req,env,u);
  if(path.startsWith("/api/")){
    const user=await identity(req,env);
    if(method!=="GET"&&req.headers.get("origin")!==u.origin)return fail("Invalid origin.",403);
    if(path==="/api/session"&&method==="GET")return respond({signedIn:!!user,role:user?.admin?"admin":user?"owner":"guest"});
    if(path==="/api/demo"&&method==="GET")return respond({...SAMPLE,reviewStatus:"approved",demo:true});
    if(path==="/api/workspace"&&method==="GET"){
      if(!user)return fail("Sign in to your restaurant workspace.",401);
      const scope=u.searchParams.get("scope")||"owner";
      if(scope==="admin"&&!user.admin)return fail("This area is reserved for the DineFlow administrator.",403);
      if(user.admin)await ensureSample(env);
      const sql=user.admin
        ?"SELECT r.data,a.review_status FROM restaurants r LEFT JOIN restaurant_access a ON a.restaurant_slug=r.slug ORDER BY r.created_at"
        :"SELECT r.data,a.review_status FROM restaurants r JOIN restaurant_access a ON a.restaurant_slug=r.slug WHERE a.owner_id=? ORDER BY r.created_at";
      const q=env.DB.prepare(sql);
      const rr=await (user.admin?q:q.bind(user.id)).all();
      const selector=user.admin?"":" WHERE EXISTS (SELECT 1 FROM restaurant_access a WHERE a.restaurant_slug=o.restaurant_slug AND a.owner_id=?)";
      const oq=env.DB.prepare("SELECT o.* FROM orders o"+selector+" ORDER BY o.created_at DESC LIMIT 500");
      const sq=env.DB.prepare("SELECT o.restaurant_slug, COUNT(*) AS count FROM scans o"+selector+" GROUP BY o.restaurant_slug");
      const [oo,ss]=await Promise.all([user.admin?oq.all():oq.bind(user.id).all(),user.admin?sq.all():sq.bind(user.id).all()]);
      return respond({role:user.admin?"admin":"owner",restaurants:rr.results.map(r=>{const data=JSON.parse(r.data);return {...data,reviewStatus:r.review_status||(data.slug===SAMPLE.slug?"approved":"pending")}}),orders:oo.results.map(r=>({...r,items:JSON.parse(r.items)})),scans:Object.fromEntries(ss.results.map(r=>[r.restaurant_slug,r.count]))});
    }
    if(path==="/api/restaurants"&&method==="POST"){
      if(!user)return fail("Sign in first.",401);
      const b=await body(req),slug=slugify(b.slug||b.name);
      if(!validSlug(slug)||slug===SAMPLE.slug)return fail("Use a different restaurant name or slug.");
      if(await restaurant(env,slug))return fail("That menu link is already in use.",409);
      if(!user.admin){
        const count=await env.DB.prepare("SELECT COUNT(*) AS n FROM restaurant_access WHERE owner_id=?").bind(user.id).first();
        if(count.n>=5)return fail("Contact DineFlow to add more restaurants.",429);
      }
      const r=validateRestaurant({...b,items:[],categories:["Main Course","Beverages","Desserts"],active:true},slug);
      const reviewStatus=user.admin?"approved":"pending";
      await env.DB.batch([
       env.DB.prepare("INSERT INTO restaurants(slug,data) VALUES(?,?)").bind(slug,JSON.stringify(r)),
       env.DB.prepare("INSERT INTO restaurant_access(restaurant_slug,owner_id,review_status) VALUES(?,?,?)").bind(slug,user.id,reviewStatus)
      ]);
      return respond({...r,reviewStatus},201);
    }
    const rmatch=path.match(/^\/api\/restaurants\/([a-z0-9-]+)$/);
    if(rmatch&&method==="PUT"){
      const old=await restaurant(env,rmatch[1]);
      if(!canManage(user,old))return fail("Restaurant not found or permission denied.",403);
      const b=await body(req);
      if(!user.admin)b.plan=old.plan;
      const r=validateRestaurant(b,rmatch[1]);
      await env.DB.prepare("UPDATE restaurants SET data=? WHERE slug=?").bind(JSON.stringify(r),r.slug).run();return respond({...r,reviewStatus:old.reviewStatus});
    }
    const review=path.match(/^\/api\/restaurants\/([a-z0-9-]+)\/review$/);
    if(review&&method==="PATCH"){
      if(!user?.admin)return fail("Administrator access required.",403);
      const r=await restaurant(env,review[1]);if(!r||r.slug===SAMPLE.slug)return fail("Restaurant not awaiting owner review.",404);
      const b=await body(req);if(!["approved","pending","rejected"].includes(b.status))return fail("Invalid review status.");
      await env.DB.prepare("INSERT INTO restaurant_access(restaurant_slug,owner_id,review_status) VALUES(?,?,?) ON CONFLICT(restaurant_slug) DO UPDATE SET review_status=excluded.review_status").bind(r.slug,r.ownerId||user.id,b.status).run();
      return respond({ok:true});
    }
    if(path==="/api/directory"&&method==="GET"){
      await ensureSample(env);
      const rr=await env.DB.prepare("SELECT r.data, a.review_status FROM restaurants r LEFT JOIN restaurant_access a ON a.restaurant_slug=r.slug WHERE r.slug=? OR a.review_status='approved' ORDER BY r.created_at LIMIT 150").bind(SAMPLE.slug).all();
      return respond(rr.results.map(x=>JSON.parse(x.data)).filter(r=>r.active).map(r=>({slug:r.slug,name:r.name,description:r.description,location:r.location,items:r.items.filter(i=>i.available).length,demo:r.slug===SAMPLE.slug})));
    }
    const menu=path.match(/^\/api\/menu\/([a-z0-9-]+)$/);
    if(menu&&method==="GET"){
      if(menu[1]===SAMPLE.slug)await ensureSample(env);
      const r=await restaurant(env,menu[1]);
      const preview=!isPublished(r)&&canManage(user,r);
      if(!isPublished(r)&&!preview)return fail("This menu is not public yet.",404);
      if(!preview&&u.searchParams.get("scan")==="1"&&await rate(env,"view:"+r.slug+":"+await visitor(req,user),60,1))await env.DB.prepare("INSERT INTO scans(restaurant_slug) VALUES (?)").bind(r.slug).run();
      return respond(publicData(r,preview));
    }
    if(path==="/api/order"&&method==="POST"){
      const b=await body(req);const r=await restaurant(env,clean(b.slug,70));if(!isPublished(r))return fail("Menu not available.",404);
      const table=String(b.table||"");if(!/^\d+$/.test(table)||+table<1||+table>r.tables)return fail("Select a valid table.");
      if(!Array.isArray(b.items)||!b.items.length||b.items.length>30)return fail("Check your cart.");
      if(new Set(b.items.map(i=>i.id)).size!==b.items.length)return fail("Duplicate item in cart.");
      const items=b.items.map(x=>{const i=r.items.find(i=>i.id===x.id&&i.available);const qty=Number(x.qty);if(!i||!Number.isInteger(qty)||qty<1||qty>20)throw Error("Check your item quantities and availability.");return {id:i.id,name:i.name,price:i.price,qty}});
      if(items.reduce((s,i)=>s+i.qty,0)>50)return fail("Please ask the restaurant for large orders.");
      const v=await visitor(req,user);
      if(!await rate(env,"order:"+r.slug+":"+v,60,5)||!await rate(env,"order-global:"+r.slug,60,60))return fail("Too many recent orders. Please wait a minute.",429);
      const total=Math.round(items.reduce((s,i)=>s+i.price*i.qty,0)*100),id=crypto.randomUUID().replaceAll("-","").slice(0,12).toUpperCase();
      await env.DB.prepare("INSERT INTO orders(id,restaurant_slug,table_number,items,total,status) VALUES(?,?,?,?,?,?)").bind(id,r.slug,table,JSON.stringify(items),total,"New").run();
      return respond({id,total,status:"New",demo:r.slug===SAMPLE.slug},201);
    }
    const order=path.match(/^\/api\/orders\/([A-Z0-9]+)$/);
    if(order&&method==="PATCH"){
      if(!user)return fail("Sign in first.",401);
      const o=await env.DB.prepare("SELECT restaurant_slug FROM orders WHERE id=?").bind(order[1]).first();
      const r=o?await restaurant(env,o.restaurant_slug):null;
      if(!canManage(user,r))return fail("Order not found or permission denied.",403);
      const b=await body(req);if(!["New","Preparing","Ready","Completed","Cancelled"].includes(b.status))return fail("Invalid order status.");
      await env.DB.prepare("UPDATE orders SET status=? WHERE id=?").bind(b.status,order[1]).run();return respond({ok:true});
    }
    if(path==="/api/qr"&&method==="GET"){
      const slug=clean(u.searchParams.get("slug"),70),table=Number(u.searchParams.get("table")||0);
      if(slug===SAMPLE.slug)await ensureSample(env);
      const r=await restaurant(env,slug);if((!isPublished(r)&&!canManage(user,r))||!Number.isInteger(table)||table<0||table>r.tables)return fail("Invalid table.",404);
      const target=u.origin+"/menu/"+slug+(table?"?table="+table:"");
      return new Response(qrSvg(target),{headers:{"Content-Type":"image/svg+xml","Cache-Control":"no-store","Content-Disposition":u.searchParams.has("download")?'attachment; filename="dineflow-'+slug+'-'+(table||'menu')+'.svg"':'inline'}});
    }
    return fail("Not found.",404);
  }
  return new Response(HTML,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-cache","X-Content-Type-Options":"nosniff","Referrer-Policy":"same-origin","X-Frame-Options":"DENY","Permissions-Policy":"camera=(), microphone=(), geolocation=()"}});
 }catch(e){console.error(e);return fail(e instanceof SyntaxError?"Invalid request body.":e.message?.startsWith("Check your")||e.message?.includes("required")||e.message?.includes("price")||e.message?.includes("category")||e.message?.includes("Duplicate")||e.message?.includes("too large")?e.message:"Unable to complete the request.",400)}
}};
