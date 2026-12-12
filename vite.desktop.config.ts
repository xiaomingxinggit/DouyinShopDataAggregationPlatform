import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { electronSimple } from 'vite-plugin-electron/multi-env'
import { localConfig } from './vite.local'

export default defineConfig({
  ...localConfig,
  plugins: [
    react(),
    electronSimple({
      main: {
        input: 'electron/main/index.ts',
        onstart({ startup }) {
          void startup(['.'])
        },
        options: {
          build: {
            outDir: 'dist-electron/main',
            rolldownOptions: {
              output: { format: 'es', entryFileNames: 'index.js' },
            },
          },
        },
      },
      preload: {
        input: 'electron/preload/index.ts',
        onstart({ startup }) {
          void startup(['.'])
        },
        options: {
          build: {
            outDir: 'dist-electron/preload',
            rolldownOptions: {
              output: { format: 'cjs', entryFileNames: 'index.cjs' },
            },
          },
        },
      },
    }),
  ],
  build: { outDir: 'dist/desktop' },
})
