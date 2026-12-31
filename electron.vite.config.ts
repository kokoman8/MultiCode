import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

const here = import.meta.dirname

export default defineConfig({
  main: {
    build: {
      sourcemap: true,
      rollupOptions: {
        input: { index: resolve(here, 'src/main/index.ts'), 'search-worker': resolve(here, 'src/main/services/search-worker.ts'), 'stats-worker': resolve(here, 'src/main/services/stats-worker.ts') },
        external: ['electron', 'node-pty'],
        output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' }
      }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve(here, 'src/preload/index.ts') },
        // A sandboxed preload script has to be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    root: resolve(here, 'src/renderer'),
    plugins: [react()],
    build: {
      target: 'chrome150',
      chunkSizeWarningLimit: 3000,
      rollupOptions: { input: { index: resolve(here, 'src/renderer/index.html') } }
    }
  }
})
