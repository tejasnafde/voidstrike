import { preview } from 'vite';
const { chromium } = await import('/Users/tejas/Desktop/projects/switchboard/node_modules/playwright-core/index.mjs');
const server = await preview({ build: { outDir: process.argv[2] }, logLevel: 'error', preview: { port: 5397, strictPort: true, host: '127.0.0.1' } });
const exe = process.env.CHROMIUM ?? '/Applications/Chromium.app/Contents/MacOS/Chromium';
let browser;
try {
  browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1440, height: 900 } });
  page.on('response', (r) => r.status() >= 400 && console.log('HTTP', r.status(), r.url()));
  if (process.env.QUALITY) await page.addInitScript((quality) => localStorage.setItem('voidstrike.settings', JSON.stringify({ quality })), process.env.QUALITY);
  await page.goto('http://127.0.0.1:5397/?perf');
  await page.waitForFunction(() => window.__vs, null, { timeout: 30000 });
  const press = (k) => page.keyboard.press(k, { delay: 90 });
  await page.waitForTimeout(5000);
  const heading = () => page.evaluate(() => [...document.querySelectorAll('#ui h1')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.textContent.trim().toLowerCase()).join('|'));
  for (let i = 0; i < 6 && !(await heading()).includes('fly solo'); i++) { await press('Enter'); await page.waitForTimeout(900); }
  for (let i = 0; i < 5; i++) { await press('ArrowDown'); await page.waitForTimeout(200); }
  await press('Enter');
  await page.waitForTimeout(9000);
  const out = await page.evaluate(() => {
    const r = window.__vs.renderer; const scene = r.scene; const rows = new Map(); let lights = 0; const shadow = [];
    const texs = new Map();
    scene.traverse((o) => {
      if (o.isLight) { lights++; if (o.castShadow) shadow.push(`${o.type} map ${o.shadow.mapSize.x}`); }
      if (!o.isMesh && !o.isPoints && !o.isLine) return;
      let vis = true; for (let p = o; p; p = p.parent) if (!p.visible) vis = false;
      const g = o.geometry; const n = (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : Number.isFinite(g.instanceCount) ? g.instanceCount : 1);
      const chain = []; for (let p = o; p && p !== scene; p = p.parent) chain.unshift(p.name || p.type);
      const key = chain.slice(0, 2).join(' > ').slice(0, 70);
      const row = rows.get(key) ?? { all: 0, visible: 0, meshes: 0, cast: 0 }; row.all += n; row.meshes++; if (vis) { row.visible += n; if (o.castShadow) row.cast += n; } rows.set(key, row);
      for (const m of [].concat(o.material)) for (const v of Object.values(m)) if (v && v.isTexture && v.image) texs.set(v.uuid, `${v.image.width}x${v.image.height}${v.generateMipmaps ? ' mip' : ''}`);
      if (o.material?.uniforms) for (const u of Object.values(o.material.uniforms)) if (u.value?.isTexture && u.value.image) texs.set(u.value.uuid, `${u.value.image.width}x${u.value.image.height}`);
    });
    const big = [];
    scene.traverse((o) => { if (!o.isMesh) return; let vis = true; for (let p = o; p; p = p.parent) if (!p.visible) vis = false; if (!vis) return;
      const g = o.geometry; const n = (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : Number.isFinite(g.instanceCount) ? g.instanceCount : 1);
      g.boundingSphere || g.computeBoundingSphere(); const chain = []; for (let p = o; p && p !== scene; p = p.parent) chain.unshift((p.name || p.type) + (p.isLOD ? '[LOD]' : ''));
      big.push([n, `${Math.round(n)} tris r=${Math.round(g.boundingSphere.radius)}m inst=${o.isInstancedMesh ? o.count : 1} shadow=${o.castShadow} cull=${o.frustumCulled} mat=${[].concat(o.material)[0].type} :: ${chain.join('>').slice(0, 90)}`]); });
    big.sort((a, b) => b[0] - a[0]);
    const sizes = {}; for (const s of texs.values()) sizes[s] = (sizes[s] ?? 0) + 1;
    return { big: big.slice(0, 16).map((x) => x[1]), rows: [...rows].sort((a, b) => b[1].visible - a[1].visible).slice(0, 22).map(([k, v]) => `${Math.round(v.visible)} vis / ${Math.round(v.all)} all, shadow ${Math.round(v.cast)}, ${v.meshes} meshes: ${k}`), lights, shadow, sizes, info: { calls: r.gl.info.render.calls, tris: r.gl.info.render.triangles }, size: [r.gl.domElement.width, r.gl.domElement.height] };
  });
  console.log(out.big.join('\n')); console.log(out.rows.join('\n')); console.log(JSON.stringify({ lights: out.lights, shadow: out.shadow, info: out.info, size: out.size })); console.log('textures', JSON.stringify(out.sizes));
} finally { await browser?.close(); await new Promise((r) => server.httpServer.close(r)); }
process.exit(0);
