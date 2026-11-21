// Node's fetch drops a response after 300 s without a byte (undici's
// headersTimeout / bodyTimeout). llama.cpp is that silent while a request waits
// for its single slot or prefills a long prompt, and the turn fails as
// "Connection error.". Node's own dispatcher is swapped for a patient one.

/** Node creates its dispatcher on the first request; undici 8 (Node 26) keeps it
 *  under `.2`, older ones under `.1`. False where there is none (Bun). */
export async function patientFetch(minutes = 30): Promise<boolean> {
  await fetch('http://127.0.0.1:9/', { signal: AbortSignal.timeout(1000) }).catch(() => {});
  const g = globalThis as any;
  const key = [Symbol.for('undici.globalDispatcher.2'), Symbol.for('undici.globalDispatcher.1')]
    .find(k => typeof g[k]?.dispatch === 'function');
  if (!key) return false;
  g[key] = new g[key].constructor({ headersTimeout: minutes * 60_000, bodyTimeout: minutes * 60_000 });
  return true;
}
