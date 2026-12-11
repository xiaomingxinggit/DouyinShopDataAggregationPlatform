import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { electronSimple } from 'vite-plugin-electron/multi-env'

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    mode !== 'web' && electronSimple({
      main: {
        input: 'electron/main/index.ts',
        options: {
          build: {
            outDir: 'dist-electron/main',
            rolldownOptions: { output: { format: 'es', entryFileNames: 'index.mjs' } },
          },
        },
      },
      preload: {
        input: 'electron/preload/index.ts',
        options: {
          build: {
            outDir: 'dist-electron/preload',
            rolldownOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } },
          },
        },
      },
    }),
  ],
}))
