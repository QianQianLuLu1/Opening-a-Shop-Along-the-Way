import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
 build:{rollupOptions:{input:['index.html','amap.html']}},
 plugins:[react()],server:{proxy:{'/api':'http://127.0.0.1:8000','/_AMapService':'http://127.0.0.1:8000'}}
})
