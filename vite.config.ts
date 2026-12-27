import { defineConfig } from 'vite';

// base './' so the same build loads from file:// or app:// inside the desktop shell.
// Dynamic import() boundaries in src/main.ts split render, audio, and net/sim out of
// the entry chunk so the title menu mounts and becomes interactive first.
export default defineConfig({
  base: './',
  server: { port: 5199, strictPort: false },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 2000,
  },
});
