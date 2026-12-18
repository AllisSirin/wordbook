const API = 'https://api.github.com';
export const SYNC_FILE = 'wordbook.json';
export const SYNC_DESC = 'wordbook-sync';
const DAY = 86400000;

const ts = (r) => (r && (r.updatedAt || r.createdAt)) || 0;

export function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}

export function normalize(doc) {
  return {
    v: 1,
    words: [...(doc.words || [])].sort((a, b) => (a.key < b.key ? -1 : 1)),
    texts: [...(doc.texts || [])].sort((a, b) => (a.id < b.id ? -1 : 1)),
    log: doc.log || {},
    pos: doc.pos || {},
    tomb: doc.tomb || {},
  };
}

export function sameDoc(a, b) {
  return stable(normalize(a)) === stable(normalize(b));
}

function mergeSentences(w, other) {
  const seen = new Set((w.sentences || []).map((s) => s.text));
  const extra = (other.sentences || []).filter((s) => !seen.has(s.text));
  return extra.length ? { ...w, sentences: [...(w.sentences || []), ...extra] } : w;
}

export function mergeDocs(a, b, now = Date.now()) {
  a = normalize(a);
  b = normalize(b);
  const tomb = { ...a.tomb };
  for (const [k, t] of Object.entries(b.tomb)) tomb[k] = Math.max(tomb[k] || 0, t);
  for (const k of Object.keys(tomb)) if (now - tomb[k] > 180 * DAY) delete tomb[k];

  const words = new Map();
  for (const w of a.words) words.set(w.key, w);
  for (const w of b.words) {
    const mine = words.get(w.key);
    if (!mine) words.set(w.key, w);
    else {
      const win = ts(w) > ts(mine) ? w : mine;
      words.set(w.key, mergeSentences(win, win === w ? mine : w));
    }
  }
  const texts = new Map();
  for (const t of [...a.texts, ...b.texts]) {
    const mine = texts.get(t.id);
    if (!mine || ts(t) > ts(mine)) texts.set(t.id, t);
  }
  for (const [k, w] of [...words]) if ((tomb['w:' + k] || 0) >= ts(w)) words.delete(k);
  for (const [k, t] of [...texts]) if ((tomb['t:' + k] || 0) >= ts(t)) texts.delete(k);

  const log = { ...a.log };
  for (const [k, v] of Object.entries(b.log)) log[k] = Math.max(log[k] || 0, v);
  const pos = { ...a.pos };
  for (const [k, v] of Object.entries(b.pos)) if (!pos[k] || (v.t || 0) > (pos[k].t || 0)) pos[k] = v;
  for (const k of Object.keys(pos)) if ((a.pos[k] && a.pos[k].d) || (b.pos[k] && b.pos[k].d)) pos[k] = { ...pos[k], d: 1 };
  for (const k of Object.keys(pos)) if (!texts.has(k)) delete pos[k];

  return normalize({ words: [...words.values()], texts: [...texts.values()], log, pos, tomb });
}

export class SyncError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function gh(token, path, init = {}, fetchFn = fetch) {
  let res;
  try {
    res = await fetchFn(API + path, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch {
    throw new SyncError('network', 'Could not reach GitHub. Check your internet.');
  }
  if (res.status === 401) throw new SyncError('token', 'GitHub rejected the token. Create a new one with the gist permission.');
  if (res.status === 403 || res.status === 429) throw new SyncError('limit', 'GitHub refused the request (rate limit or missing gist permission).');
  if (res.status === 404) throw new SyncError('notfound', 'Sync data not found. Disconnect and connect again.');
  if (!res.ok) throw new SyncError('http', `GitHub error (${res.status}).`);
  return res;
}

export async function findGist(token, fetchFn = fetch) {
  for (let page = 1; page <= 3; page++) {
    const list = await (await gh(token, `/gists?per_page=100&page=${page}`, {}, fetchFn)).json();
    const hit = list.find((g) => g.description === SYNC_DESC && g.files && g.files[SYNC_FILE]);
    if (hit) return hit.id;
    if (list.length < 100) break;
  }
  return null;
}

export async function createGist(token, doc, fetchFn = fetch) {
  const res = await gh(token, '/gists', { method: 'POST', body: JSON.stringify({ description: SYNC_DESC, public: false, files: { [SYNC_FILE]: { content: JSON.stringify(normalize(doc)) } } }) }, fetchFn);
  return (await res.json()).id;
}

export async function pullGist(token, id, fetchFn = fetch) {
  const g = await (await gh(token, `/gists/${id}`, {}, fetchFn)).json();
  const f = g.files && g.files[SYNC_FILE];
  if (!f) throw new SyncError('notfound', 'Sync file is missing in the gist.');
  let text = f.content;
  if (f.truncated || text == null) {
    try { text = await (await fetchFn(f.raw_url)).text(); } catch { throw new SyncError('network', 'Could not reach GitHub. Check your internet.'); }
  }
  let doc;
  try { doc = JSON.parse(text); } catch { throw new SyncError('parse', 'Sync data is damaged.'); }
  if (doc.v && doc.v > 1) throw new SyncError('version', 'Sync data is from a newer version of the app. Reload the app.');
  return doc;
}

export async function pushGist(token, id, doc, fetchFn = fetch) {
  await gh(token, `/gists/${id}`, { method: 'PATCH', body: JSON.stringify({ files: { [SYNC_FILE]: { content: JSON.stringify(normalize(doc)) } } }) }, fetchFn);
}

export async function runSync({ token, gistId, store, fetchFn = fetch, now = Date.now() }) {
  if (!token) throw new SyncError('token', 'Add a GitHub token first.');
  const local = await store.snapshot();
  let id = gistId;
  let remote = null;
  if (!id) id = await findGist(token, fetchFn);
  if (!id) {
    id = await createGist(token, local, fetchFn);
    return { gistId: id, pulled: false, pushed: true, created: true };
  }
  remote = await pullGist(token, id, fetchFn);
  const merged = mergeDocs(local, remote, now);
  const pulled = !sameDoc(local, merged);
  if (pulled) await store.applySnapshot(merged);
  const pushed = !sameDoc(remote, merged);
  if (pushed) await pushGist(token, id, merged, fetchFn);
  return { gistId: id, pulled, pushed, created: false };
}
