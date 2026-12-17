import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: rootDir,
  plugins: [
    {
      name: 'tidoc-test-node-builtins',
      enforce: 'pre',
      resolveId(id) {
        if (id.startsWith('node:')) return { id, external: true };
      },
    },
    vue({ template: { transformAssetUrls: false } }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src'),
    },
  },
  define: {
    __VUE_OPTIONS_API__: true,
    __VUE_PROD_DEVTOOLS__: false,
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
  },
  server: {
    middlewareMode: true,
    hmr: false,
    ws: false,
  },
  optimizeDeps: {
    noDiscovery: true,
  },
  appType: 'custom',
  logLevel: 'silent',
});
