import { defineConfig } from 'vite';

// base './' so the same build loads from file:// inside the desktop shell.
export default defineConfig({
  base: './',
  server: { port: 5199, strictPort: false },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 2000 },
});
