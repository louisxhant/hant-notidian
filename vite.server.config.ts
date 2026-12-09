import { defineConfig } from 'vite'
import { resolve } from 'path'

/** The web server as one CommonJS file with its npm dependencies inside (`npm run build:server` → out/server). */
export default defineConfig({
  build: {
    ssr: resolve('src/server/index.ts'),
    outDir: resolve('out/server'),
    emptyOutDir: true,
    target: 'node24',
    minify: false,
    rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.js' } }
  },
  ssr: { noExternal: true, target: 'node' }
})
