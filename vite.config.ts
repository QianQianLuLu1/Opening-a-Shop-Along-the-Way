import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// FastAPI compares the incoming Host with the browser's Origin on POST requests.
const backend = {target:'http://localhost:8000',changeOrigin:false}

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
 plugins:[react()],
 server:{proxy:{'/api':{...backend},'/_AMapService':{...backend}}}
})
