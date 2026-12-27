// Long number loops, cut into short pieces so the menu keeps its frames. Only the
// timing changes: a loop gives the same samples however often it is interrupted.

/** A loop that yields at points where it may be interrupted. */
export type Work = Generator<void, void>;

/** Longest stretch without letting the page draw or answer. */
const SLICE_MS = 4;
let began = -Infinity;

/** Waits for a new task. A timer would be slowed to one a second in a hidden window. */
const nextTask = (): Promise<void> => new Promise((go) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    go();
  };
  port2.postMessage(null);
});

/** Goes on at once while this stretch is short, otherwise in a task of its own. */
export async function breathe(): Promise<void> {
  if (performance.now() - began < SLICE_MS) return;
  await nextTask();
  began = performance.now();
}

/** Two callers may run the same work: they share its steps, and both return once it is done. */
export async function runSliced(work: Work): Promise<void> {
  await breathe();
  while (!work.next().done) if (performance.now() - began >= SLICE_MS) await breathe();
}

export function runNow(work: Work): void {
  while (!work.next().done);
}
