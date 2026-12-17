import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const webDistDir = path.resolve(rootDir, '../tidoc/web/dist');

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [vue({ template: { transformAssetUrls: false } })],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src'),
    },
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(mode === 'development' ? 'development' : 'production'),
  },
  build: {
    outDir: webDistDir,
    emptyOutDir: true,
    target: ['es2020', 'edge90', 'safari14'],
    cssCodeSplit: false,
    assetsInlineLimit: 100 * 1024,
    lib: {
      entry: path.resolve(rootDir, 'src/main.ts'),
      name: 'TidocFrontend',
      formats: ['iife'],
      fileName: () => 'tidoc.js',
      cssFileName: 'tidoc',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
}));
