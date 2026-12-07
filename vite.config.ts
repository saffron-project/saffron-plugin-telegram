import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    conditions: ['worker', 'module', 'production'],
    alias: {
      '@saffron/plugin-api': path.join(
        root,
        'node_modules/@saffron/plugin-api/src/index.ts',
      ),
      '@saffron/markdown': path.join(
        root,
        'node_modules/@saffron/markdown/src/index.ts',
      ),
    },
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    lib: {
      entry: path.join(root, 'src/main.ts'),
      formats: ['es'],
      fileName: () => 'main.js',
    },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
