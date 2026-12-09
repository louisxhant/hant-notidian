import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

/** The page as a website for the Notidian web server (`npm run build:web` → out/web). */
export default defineConfig({
  root: resolve('src/renderer'),
  // relative URLs: the app is served under a prefix (HKB: /notes/)
  base: './',
  plugins: [react()],
  build: { outDir: resolve('out/web'), emptyOutDir: true }
})
