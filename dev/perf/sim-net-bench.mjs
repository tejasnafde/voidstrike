// Micro-benchmark for sim determinism hash, sim step time, and net snapshot encode/decode.
// Usage: node --expose-gc dev/perf/sim-net-bench.mjs
import { createHash } from 'node:crypto';
import { createServer } from 'vite';

const server = await createServer({ logLevel: 'error', server: { middlewareMode: true } });
try {
  const { createSim } = await server.ssrLoadModule('/src/sim/index.ts');
  const { SnapshotEncoder, SnapshotDecoder } = await server.ssrLoadModule('/src/net/snapshot.ts');
  const { HostCore } = await server.ssrLoadModule('/src/net/host.ts');
  const { ClientCore } = await server.ssrLoadModule('/src/net/client.ts');
  const { TICK_DT } = await server.ssrLoadModule('/src/shared/constants.ts');

  const NO_INPUT = new Map();

  // 1. Deterministic 3,600-step bots match hash + step timing
  for (const mode of ['fleet', 'dogfight']) {
    const sim = createSim({ seed: 42, mode, players: [], durationSec: 600, botSkill: 0.6 });
    const eventHash = createHash('sha256');
    const stepMs = [];
    const gc = globalThis.gc;
    if (gc) gc();
    const heap0 = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    for (let i = 0; i < 3600; i++) {
      const a = performance.now();
      const evs = sim.step(NO_INPUT);
      stepMs.push(performance.now() - a);
      if (evs.length) eventHash.update(JSON.stringify(evs));
    }
    const wallMs = performance.now() - t0;
    const heap1 = process.memoryUsage().heapUsed;
    const stateJson = JSON.stringify(sim.snapshot());
    const stateHash = createHash('sha256').update(stateJson).digest('hex');
    const evDigest = eventHash.digest('hex');
    stepMs.sort((a, b) => a - b);
    const q = (p) => +stepMs[Math.min(stepMs.length - 1, Math.floor(stepMs.length * p))].toFixed(4);
    console.log(`SIM ${mode} (3600 ticks):`, JSON.stringify({
      stateHash,
      eventsHash: evDigest,
      wallMs: +wallMs.toFixed(1),
      stepMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1) },
      heapDeltaMB: +((heap1 - heap0) / 1048576).toFixed(2),
      tick: sim.state.tick,
      phase: sim.state.phase,
      score: sim.state.score,
    }));
  }

  // 2. Realistic 10-ship (5v5) snapshot size & encode/decode timing
  const simNet = createSim({
    seed: 77,
    mode: 'fleet',
    players: Array.from({ length: 10 }, (_, i) => ({
      pilotId: `p${i}`,
      name: `Pilot ${i}`,
      team: i < 5 ? 0 : 1,
      cls: ['interceptor', 'fighter', 'bomber', 'fighter', 'interceptor'][i % 5],
    })),
    durationSec: 600,
    botSkill: 0.6,
  });
  // Actually use 10 bots for realistic busy firefight, then mark 4 or 10 as humans to test both!
  for (const label of ['10-bots', '10-humans-lastInput']) {
    const sim = createSim({ seed: 77, mode: 'fleet', players: [], durationSec: 600, botSkill: 0.7 });
    const template = sim.snapshot();
    const enc = new SnapshotEncoder(template);
    const dec = new SnapshotDecoder(template);
    const sizes = [];
    const encTimes = [];
    const decTimes = [];
    const obsTimes = [];

    // Advance past 5s warmup (300 ticks) into active combat
    for (let t = 0; t < 900; t++) {
      sim.step(NO_INPUT);
      enc.observe(sim.state);
    }

    // Measure 600 ticks (10 seconds of busy 5v5 combat, 200 snapshots)
    for (let t = 0; t < 600; t++) {
      sim.step(NO_INPUT);
      if (label === '10-humans-lastInput') {
        for (const s of sim.state.ships) s.pilotId = `p${s.id}`;
      }
      const o0 = performance.now();
      enc.observe(sim.state);
      obsTimes.push(performance.now() - o0);
      if (sim.state.tick % 3 === 0) {
        const e0 = performance.now();
        const bytes = enc.encode(sim.state);
        encTimes.push(performance.now() - e0);
        sizes.push(bytes.length);
        const d0 = performance.now();
        dec.decode(bytes);
        decTimes.push(performance.now() - d0);
      }
      if (label === '10-humans-lastInput') {
        for (const s of sim.state.ships) s.pilotId = null;
      }
    }
    const stat = (arr) => {
      const s = arr.slice().sort((a, b) => a - b);
      const q = (p) => +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(4);
      const mean = +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(4);
      return { p50: q(0.5), p95: q(0.95), max: q(1), mean };
    };
    console.log(`NET ${label} (200 snaps):`, JSON.stringify({
      bytes: stat(sizes),
      observeMs: stat(obsTimes),
      encodeMs: stat(encTimes),
      decodeMs: stat(decTimes),
      kBpsAt20Hz: +((sizes.reduce((a, b) => a + b, 0) / sizes.length) * 20 / 1000).toFixed(2),
    }));
  }

  // 3. Offline HostCore.advance + frame (Smoother) allocation & timing over 3600 frames at 60fps
  {
    const sim = createSim({ seed: 42, mode: 'fleet', players: [], durationSec: 600, botSkill: 0.6 });
    const host = new HostCore(sim, sim.snapshot(), new Map(), 'local', () => {});
    const neutral = { seq: 0, pitch: 0, yaw: 0, roll: 0, throttle: 0.6, boost: false, brake: false, firePrimary: false, fireSecondary: false, evade: 0, cycleTarget: false };
    for (let i = 0; i < 600; i++) {
      host.latch.frame(neutral);
      host.advance(TICK_DT);
      host.frame();
    }
    const gc = globalThis.gc;
    if (gc) gc();
    const heap0 = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    for (let i = 0; i < 3600; i++) {
      host.latch.frame(neutral);
      host.advance(TICK_DT);
      host.frame();
    }
    const wallMs = performance.now() - t0;
    const heap1 = process.memoryUsage().heapUsed;
    console.log('HOST_OFFLINE (3600 frames):', JSON.stringify({
      wallMs: +wallMs.toFixed(1),
      perFrameMs: +(wallMs / 3600).toFixed(4),
      heapDeltaMB: +((heap1 - heap0) / 1048576).toFixed(2),
    }));
  }
} finally {
  await server.close();
}
process.exit(0);
