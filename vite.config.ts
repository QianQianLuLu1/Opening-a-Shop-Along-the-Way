import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// FastAPI compares the incoming Host with the browser's Origin on POST requests.
const backend = {target:'http://localhost:8000',changeOrigin:false}

export default defineConfig({
 // Acceptance runs use disposable configuration, independently of the developer's local setup.
 envDir:process.env.SHUNLU_ACCEPTANCE==='1'?false:undefined,
 build:{rollupOptions:{
   input:['index.html','amap.html'],
   output:{
     // Keep React cacheable without pulling it into the separate map iframe.
     onlyExplicitManualChunks:true,
     manualChunks(id){
       if(/\/node_modules\/(react|react-dom|scheduler)\//.test(id))return 'react'
       if(/\/node_modules\/(motion|framer-motion|motion-dom|motion-utils)\//.test(id))return 'motion'
     }
   }
 }},
 plugins:[react(),{
   name:'shunlu-field-cache',apply:'build',enforce:'post',
   generateBundle(_,bundle){
     // A field navigation never depends on a demo, account or map request.
     const required=new Set<string>()
     function include(name:string){
       if(required.has(name))return
       const chunk=bundle[name]
       if(chunk?.type!=='chunk')return
       required.add(name)
       chunk.imports.forEach(include)
       chunk.viteMetadata?.importedCss.forEach(x=>required.add(x))
     }
     for(const entry of Object.values(bundle)){
       if(entry.type==='chunk'&&['index','FieldApp','sync'].includes(entry.name))include(entry.fileName)
     }
     const files=['/index.html','/mark.svg',...[...required].map(n=>'/'+n).sort()]
     const version=files.join('|').split('').reduce((n,x)=>Math.imul(n^x.charCodeAt(0),16777619),2166136261)>>>0
     this.emitFile({type:'asset',fileName:'field-sw.js',source:`
const name='shunlu-field-${version}', files=${JSON.stringify(files)};
self.addEventListener('install',event=>event.waitUntil(caches.open(name).then(cache=>cache.addAll(files.map(f=>new Request(f,{cache:'reload'}))))));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('shunlu-field-')&&key!==name)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const r=event.request, u=new URL(r.url);
  if(r.method!=='GET'||u.origin!==location.origin)return;
  const home=r.mode==='navigate'&&(u.pathname==='/'||u.pathname==='/index.html');
  if(home&&!u.search){
    event.respondWith(fetch(r).catch(()=>Response.redirect(new URL('/?field=1',u.origin).href,302)));
    return;
  }
  const field=home&&u.searchParams.get('field')==='1';
  if(!field&&(u.search||u.pathname==='/index.html'||!files.includes(u.pathname)))return;
  event.respondWith(caches.open(name).then(cache=>cache.match(field?'/index.html':u.pathname)).then(hit=>hit||fetch(r)));
});
`})
   }
 }],
 server:{proxy:{'/api':{...backend},'/_AMapService':{...backend}}}
})
