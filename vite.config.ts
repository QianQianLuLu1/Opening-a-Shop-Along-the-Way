import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
 build:{rollupOptions:{
   input:['index.html','amap.html'],
   output:{
     // Keep React cacheable without pulling it into the separate map iframe.
     onlyExplicitManualChunks:true,
     manualChunks(id){
       if(/\/node_modules\/(react|react-dom|scheduler)\//.test(id))return 'react'
     }
   }
 }},
 plugins:[react()],server:{proxy:{'/api':'http://127.0.0.1:8000','/_AMapService':'http://127.0.0.1:8000'}}
})
