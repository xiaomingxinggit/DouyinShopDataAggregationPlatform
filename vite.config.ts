import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { compassPlugin } from './scripts/web/compass.mjs'
import { localConfig } from './vite.local'

export default defineConfig({
  ...localConfig,
  plugins: [react(), compassPlugin()],
  build: { outDir: 'dist/web' },
})
