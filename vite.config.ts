import { defineConfig } from 'vite';

// base './' so the same build loads from file:// or app:// inside the desktop shell.
export default defineConfig({
  base: './',
  server: { port: 5199, strictPort: false },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 2000,
    modulePreload: {
      resolveDependencies(_url, deps) {
        return deps.filter((d) => !/(?:render|audio|match)-/.test(d));
      },
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/examples/')) return undefined;
          if (id.includes('node_modules/three/')) return 'three';
          if (id.includes('/src/render/')) return 'render';
          if (id.includes('/src/audio/')) return 'audio';
          if (id.includes('/src/sim/') || id.includes('/src/net/')) return 'match';
          return undefined;
        },
      },
    },
  },
});
