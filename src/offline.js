// Remembers every answer from the dictionary and Wikipedia sites on this device (its own small database),
// so a word looked up once opens again without a connection. Not synced and not part of backups.
const mem = new Map();
let dbP = null;

export const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

function db() {
  if (dbP) return dbP;
  dbP = new Promise((res) => {
    if (typeof indexedDB === 'undefined') return res(null);
    try {
      const rq = indexedDB.open('wordbook-cache', 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('c', { keyPath: 'k' });
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => res(null);
      rq.onblocked = () => res(null);
    } catch { res(null); }
  });
  return dbP;
}
const run = (d, mode, fn) => new Promise((res) => {
  try {
    const t = d.transaction('c', mode);
    const r = fn(t.objectStore('c'));
    t.oncomplete = () => res(r ? r.result : undefined);
    t.onerror = () => res(undefined);
    t.onabort = () => res(undefined);
  } catch { res(undefined); }
});

export async function cget(k) {
  if (mem.has(k)) return mem.get(k);
  const d = await db();
  if (!d) return null;
  const r = await run(d, 'readonly', (s) => s.get(k));
  if (!r) return null;
  const e = { t: r.t, v: r.v };
  mem.set(k, e);
  return e;
}
export async function cset(k, v) {
  const e = { t: Date.now(), v };
  mem.set(k, e);
  const d = await db();
  if (d) await run(d, 'readwrite', (s) => s.put({ k, t: e.t, v }));
}
export async function ccount() {
  const d = await db();
  if (!d) return mem.size;
  return (await run(d, 'readonly', (s) => s.count())) || 0;
}
export async function cclear() {
  mem.clear();
  const d = await db();
  if (d) await run(d, 'readwrite', (s) => s.clear());
}
// Keep the newest `max` answers.
export async function ctrim(max = 4000) {
  const d = await db();
  if (!d) return 0;
  const all = (await run(d, 'readonly', (s) => s.getAll())) || [];
  if (all.length <= max) return 0;
  const old = all.sort((a, b) => a.t - b.t).slice(0, all.length - Math.floor(max * 0.9));
  await run(d, 'readwrite', (s) => { for (const x of old) { s.delete(x.k); mem.delete(x.k); } return null; });
  return old.length;
}

// Ask the browser not to clear this device's data when space runs low.
export async function keepStorage() {
  try {
    if (!navigator.storage || !navigator.storage.persist) return 'unsupported';
    if (await navigator.storage.persisted()) return 'kept';
    return (await navigator.storage.persist()) ? 'kept' : 'not-kept';
  } catch { return 'unsupported'; }
}
export async function storageUsage() {
  try {
    const e = await navigator.storage.estimate();
    return { used: e.usage || 0, quota: e.quota || 0 };
  } catch { return { used: 0, quota: 0 }; }
}
