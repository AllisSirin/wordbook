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
    // A text without its body (sent by an app from before 0.136.0 still open beside a newer one on the same device) would overwrite the copy that has it.
    texts: (doc.texts || []).filter((t) => t && typeof t.body === 'string').sort((a, b) => (a.id < b.id ? -1 : 1)),
    log: doc.log || {},
    pos: doc.pos || {},
    tomb: doc.tomb || {},
    dupok: [...new Set(doc.dupok || [])].sort(),
    sets: [...(doc.sets || [])].sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}

export function sameDoc(a, b) {
  return stable(normalize(a)) === stable(normalize(b));
}

export const meaningParts = (m) => String(m || '').split(/\s*\/\s*/).map((x) => x.trim()).filter(Boolean);

// Answers are told apart by when they were asked; one deleted on either side (`ansGone`) stays deleted.
export function joinAnswers(a = [], b = [], gone = new Set()) {
  const by = new Map();
  for (const x of [...a, ...b]) if (x && !gone.has(x.at) && !by.has(x.at)) by.set(x.at, x);
  return [...by.values()].sort((x, y) => x.at - y.at);
}

function mergeSentences(w, other) {
  const seen = new Set((w.sentences || []).map((s) => s.text));
  const extra = (other.sentences || []).filter((s) => !seen.has(s.text));
  return extra.length ? { ...w, sentences: [...(w.sentences || []), ...extra] } : w;
}

// The newer record wins, but meanings are united (as store.mergeInto does) and each count keeps its larger value.
// A meaning taken out by hand on either side (`dropped`) is not brought back from the other.
function mergeWord(win, lose) {
  let w = mergeSentences(win, lose);
  const have = meaningParts(w.meaning);
  const gone = new Set([...(win.dropped || []), ...(lose.dropped || [])]);
  const extra = meaningParts(lose.meaning).filter((x) => !have.includes(x) && !gone.has(x));
  if (extra.length) {
    w = { ...w, meaning: [...have, ...extra].join(' / ') };
    if (w.pending) { w.pending = false; delete w.found; }
  }
  const dropped = [...gone].filter((x) => !have.includes(x) && !extra.includes(x)).slice(-30);
  if (stable(dropped) !== stable(w.dropped || [])) w = dropped.length ? { ...w, dropped } : (({ dropped: _, ...rest }) => rest)(w);
  if (win.answers || lose.answers || win.ansGone || lose.ansGone) {
    const gone = [...new Set([...(win.ansGone || []), ...(lose.ansGone || [])])].sort((x, y) => x - y).slice(-50);
    const answers = joinAnswers(win.answers, lose.answers, new Set(gone));
    w = { ...w, answers };
    if (gone.length) w.ansGone = gone;
  }
  if (w.stats || lose.stats) {
    const stats = { ...(lose.stats || {}), ...(w.stats || {}) };
    for (const [k, v] of Object.entries(lose.stats || {})) if (typeof v === 'number') stats[k] = Math.max(stats[k] || 0, v);
    if (stable(stats) !== stable(w.stats)) w = { ...w, stats };
  }
  return w;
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
    // A copy older than the word's deletion belongs to the deleted word: a word saved again after it starts fresh.
    const dead = (r) => (tomb['w:' + w.key] || 0) >= ts(r);
    if (!mine || dead(mine)) words.set(w.key, w);
    else if (dead(w)) continue;
    else {
      const win = ts(w) > ts(mine) || (ts(w) === ts(mine) && stable(w) > stable(mine)) ? w : mine;
      words.set(w.key, mergeWord(win, win === w ? mine : w));
    }
  }
  const texts = new Map();
  for (const t of [...a.texts, ...b.texts]) {
    const mine = texts.get(t.id);
    if (!mine || ts(t) > ts(mine)) texts.set(t.id, t);
  }
  for (const [k, w] of [...words]) if ((tomb['w:' + k] || 0) >= ts(w)) words.delete(k);
  for (const [k, t] of [...texts]) if ((tomb['t:' + k] || 0) >= ts(t)) texts.delete(k);
  const sets = new Map();
  for (const x of [...a.sets, ...b.sets]) {
    const mine = sets.get(x.id);
    if (!mine || ts(x) > ts(mine) || (ts(x) === ts(mine) && stable(x) > stable(mine))) sets.set(x.id, x);
  }
  for (const [k, x] of [...sets]) if ((tomb['s:' + k] || 0) >= ts(x)) sets.delete(k);

  const log = { ...a.log };
  for (const [k, v] of Object.entries(b.log)) log[k] = Math.max(log[k] || 0, v);
  const pos = { ...a.pos };
  for (const [k, v] of Object.entries(b.pos)) if (!pos[k] || (v.t || 0) > (pos[k].t || 0)) pos[k] = v;
  // Read marks: the later of marking and unmarking wins. An old mark is 1, older than any unmarking.
  for (const k of Object.keys(pos)) {
    const d = Math.max((a.pos[k] && a.pos[k].d) || 0, (b.pos[k] && b.pos[k].d) || 0);
    const u = Math.max((a.pos[k] && a.pos[k].u) || 0, (b.pos[k] && b.pos[k].u) || 0);
    const { d: _d, u: _u, ...rest } = pos[k];
    pos[k] = { ...rest, ...(d > u ? { d } : {}), ...(u ? { u } : {}) };
  }
  for (const k of Object.keys(pos)) if (!texts.has(k)) delete pos[k];

  return normalize({ words: [...words.values()], texts: [...texts.values()], log, pos, tomb, dupok: [...a.dupok, ...b.dupok], sets: [...sets.values()] });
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

export const MOVED = 'repo';

export async function pullGist(token, id, fetchFn = fetch, { moved = false } = {}) {
  const g = await (await gh(token, `/gists/${id}`, {}, fetchFn)).json();
  const f = g.files && g.files[SYNC_FILE];
  if (!f) throw new SyncError('notfound', 'Sync file is missing in the gist.');
  let text = f.content;
  if (f.truncated || text == null) {
    let res;
    try { res = await fetchFn(f.raw_url); } catch { throw new SyncError('network', 'Could not reach GitHub. Check your internet.'); }
    if (!res.ok) throw new SyncError('http', `GitHub error (${res.status}).`);
    try { text = await res.text(); } catch { throw new SyncError('network', 'Could not reach GitHub. Check your internet.'); }
  }
  let doc;
  try { doc = JSON.parse(text); } catch { throw new SyncError('parse', 'Sync data is damaged.'); }
  // A gist left behind by the move to the repository is marked v 2, which an older app already refuses to sync with.
  if (doc.moved === MOVED && !moved) throw new SyncError('moved', 'Sync moved to a private GitHub repository. Connect it below.');
  if (doc.v && doc.v > 1 && doc.moved !== MOVED) throw new SyncError('version', 'Sync data is from a newer version of the app. Reload the app.');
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
  // Words saved or graded while the pull was on its way are merged in again instead of being overwritten.
  const fresh = await store.snapshot();
  const merged = mergeDocs(fresh, mergeDocs(local, remote, now), now);
  const pulled = !sameDoc(fresh, merged);
  if (pulled) await store.applySnapshot(merged, fresh);
  const pushed = !sameDoc(remote, merged);
  if (pushed) await pushGist(token, id, merged, fetchFn);
  return { gistId: id, pulled, pushed, created: false };
}

// Once, before the first sync with the repository: whatever this device has not sent yet is not stranded in the gist,
// and the gist stays as it was, marked, so a device still on the old app stops writing to it.
export async function leaveGist({ token, gistId, store, fetchFn = fetch, now = Date.now() }) {
  const id = gistId || (await findGist(token, fetchFn));
  if (!id) return { pulled: false };
  const remote = await pullGist(token, id, fetchFn, { moved: true });
  const fresh = await store.snapshot();
  const merged = mergeDocs(fresh, remote, now);
  const pulled = !sameDoc(fresh, merged);
  if (pulled) await store.applySnapshot(merged, fresh);
  if (remote.moved !== MOVED) await gh(token, `/gists/${id}`, { method: 'PATCH', body: JSON.stringify({ files: { [SYNC_FILE]: { content: JSON.stringify({ ...merged, v: 2, moved: MOVED }) } } }) }, fetchFn);
  return { pulled };
}
