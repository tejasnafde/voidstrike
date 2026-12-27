import { defineConfig, type Plugin } from 'vite';

interface NodeBuiltins {
  getBuiltinModule?: (name: string) => unknown;
}

function readBuildInfo(): { version: string; commit: string } {
  let version = '0.0.0';
  let commit = 'unknown';
  const getBuiltin = (globalThis as unknown as { process?: NodeBuiltins }).process?.getBuiltinModule;
  if (!getBuiltin) return { version, commit };
  try {
    const fs = getBuiltin('node:fs') as { readFileSync(p: URL, enc: string): string };
    const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string };
    if (pkg.version) version = pkg.version;
  } catch {
    // Keep fallback version.
  }
  try {
    const cp = getBuiltin('node:child_process') as { execSync(cmd: string, opts: object): string };
    commit = cp.execSync('git rev-parse --short HEAD', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'unknown';
  } catch {
    // Git may not be available in source tarball builds.
  }
  return { version, commit };
}

const buildInfo = readBuildInfo();

function emitBuildInfo(): Plugin {
  return {
    name: 'voidstrike-build-info',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'build-info.json',
        source: JSON.stringify(buildInfo),
      });
    },
  };
}

// base './' so the same build loads from file:// or app:// inside the desktop shell.
// Dynamic import() boundaries in src/main.ts split render, audio, and net/sim out of
// the entry chunk so the title menu mounts and becomes interactive first.
export default defineConfig({
  base: './',
  server: { port: 5199, strictPort: false },
  define: {
    __APP_VERSION__: JSON.stringify(buildInfo.version),
    __APP_COMMIT__: JSON.stringify(buildInfo.commit),
  },
  plugins: [emitBuildInfo()],
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 2000,
  },
});
