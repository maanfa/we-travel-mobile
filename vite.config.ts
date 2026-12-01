import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

const resolve = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
export default defineConfig({
  root: resolve('./.generated/web'),
  base: './',
  plugins: [vue(), tailwindcss()],
  resolve: { alias: { '@': resolve('./.generated/web/src') } },
  build: { outDir: resolve('./dist'), emptyOutDir: true },
})
