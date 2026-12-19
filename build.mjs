import fs from 'node:fs';
const r=p=>fs.readFileSync(p,'utf8');
const modules=fs.readdirSync('vendor/qr').filter(x=>x.endsWith('.js')).map(x=>JSON.stringify('./'+x.replace('.js',''))+':function(module,exports,require){\n'+r('vendor/qr/'+x)+'\n}').join(',\n');
const qr='const QRCode=(()=>{const modules={'+modules+'},cache={};function req(id){if(cache[id])return cache[id].exports;const m={exports:{}};cache[id]=m;modules[id](m,m.exports,req);return m.exports}return req("./index")})();\n';
const out=qr+'const HTML='+JSON.stringify(r('src/index.html'))+',CSS='+JSON.stringify(r('src/style.css'))+',APP='+JSON.stringify(r('src/app.js'))+',PHOTO='+JSON.stringify(Object.fromEntries(fs.readdirSync('src/images').map(x=>[x,fs.readFileSync('src/images/'+x).toString('base64')])))+';\n'+r('src/auth.js')+'\n'+r('src/server.js');
fs.mkdirSync('dist/server',{recursive:true});
fs.writeFileSync('dist/server/index.js',out);

const migrations=fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort().map(name=>({name,sql:r('drizzle/'+name)}));
fs.writeFileSync('dist/server/migrations.js','export default '+JSON.stringify(migrations)+';\n');

// Emit static assets to public/ so Vercel CDN serves CSS, JS, and images directly.
// index.html is intentionally omitted so page routes pass through api/index.js with security headers.
fs.rmSync('public',{recursive:true,force:true});
fs.mkdirSync('public/images',{recursive:true});
fs.copyFileSync('src/style.css','public/style.css');
fs.copyFileSync('src/app.js','public/app.js');
for(const img of fs.readdirSync('src/images')){
 fs.copyFileSync('src/images/'+img,'public/images/'+img);
}
