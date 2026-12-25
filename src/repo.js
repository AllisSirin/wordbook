import { mergeDocs, normalize, sameDoc, stable, SyncError } from './sync.js';
import { bookKey } from './store.js';

const API = 'https://api.github.com';
export const REPO = 'wordbook-sync';
export const SHARDS = 256;
const PART_V = 2;
const ATTEMPTS = 3;
// Reads go a few at a time, so a new device fetching every file is not one long queue. Writes stay one by one, as GitHub asks.
const READERS = 6;
const TREE_BYTES = 4 * 1024 * 1024;
// A sync sends only what changed as a small note; now and then one device folds the notes into the files above.
// A fold rewrites nearly every words file, since a month of reviews touches most of them, so it waits for the notes
// to be a month old; the byte and file limits only keep what a new device reads, and one folder, a modest size.
const FOLD_BYTES = 8 * 1024 * 1024;
const FOLD_FILES = 1000;
const FOLD_AGE = 30 * 86400000;
const README = 'Sync data for the wordbook app. The app writes these files; editing them by hand can lose words.\n';

// One file per book and words spread over 256 files by key: a sync sends and fetches only the files that changed,
// so it does not grow with the whole library the way the single gist file did.
function hash32(s, h = 0x811c9dc5) {
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
export const wordFile = (key) => `words/${(hash32(key) % SHARDS).toString(16).padStart(2, '0')}.json`;
export const bookFile = (book) => (bookKey(book) ? `books/${hash32(bookKey(book)).toString(16).padStart(8, '0')}.json` : 'books/_none.json');
const ours = (path) => path === 'meta.json' || /^(words|books|notes)\/[^/]+\.json$/.test(path);
const isNote = (path) => path.startsWith('notes/');

export function splitDoc(doc) {
  const d = normalize(doc);
  // Reading places sit with the other small things, so reading a page never rewrites a whole book's file.
  const parts = new Map([['meta.json', { v: PART_V, log: d.log, tomb: d.tomb, dupok: d.dupok, sets: d.sets, pos: d.pos }]]);
  for (const w of d.words) {
    const f = wordFile(w.key);
    if (!parts.has(f)) parts.set(f, { v: PART_V, words: [] });
    parts.get(f).words.push(w);
  }
  for (const t of d.texts) {
    const f = bookFile(t.book);
    if (!parts.has(f)) parts.set(f, { v: PART_V, book: bookKey(t.book), texts: [] });
    parts.get(f).texts.push(t);
  }
  return new Map([...parts].map(([f, p]) => [f, stable(p)]));
}

export function joinParts(texts) {
  const doc = { v: 1, words: [], texts: [], log: {}, pos: {}, tomb: {}, dupok: [], sets: [] };
  for (const text of texts) {
    let p;
    try { p = JSON.parse(text); } catch { throw new SyncError('parse', 'Sync data is damaged.'); }
    if (!p || typeof p !== 'object') throw new SyncError('parse', 'Sync data is damaged.');
    if (p.v > PART_V) throw new SyncError('version', 'Sync data is from a newer version of the app. Reload the app.');
    doc.words.push(...(p.words || []));
    doc.texts.push(...(p.texts || []));
    doc.sets.push(...(p.sets || []));
    doc.dupok.push(...(p.dupok || []));
    for (const [k, v] of Object.entries(p.log || {})) doc.log[k] = Math.max(doc.log[k] || 0, v);
    for (const [k, v] of Object.entries(p.tomb || {})) doc.tomb[k] = Math.max(doc.tomb[k] || 0, v);
    // The same place can be in meta.json, in notes and, from 0.135.0, in a book file; it is joined the way mergeDocs joins two devices.
    for (const [id, v] of Object.entries(p.pos || {})) {
      const o = doc.pos[id];
      if (!o) { doc.pos[id] = v; continue; }
      const d = Math.max(o.d || 0, v.d || 0);
      const u = Math.max(o.u || 0, v.u || 0);
      const { d: _d, u: _u, ...rest } = (v.t || 0) > (o.t || 0) ? v : o;
      doc.pos[id] = { ...rest, ...(d > u ? { d } : {}), ...(u ? { u } : {}) };
    }
  }
  return doc;
}

// The same word can be in its file and in several notes; this keeps one, merged.
const flat = (doc, now) => ({ ...mergeDocs({}, doc, now), pos: doc.pos });

// A short fingerprint of each word, text, place and mark, kept so the next sync can tell what changed here without the old copies.
const print = (v) => { const s = stable(v); return hash32(s).toString(36) + hash32(s, 0x050c5d1f).toString(36); };
function units(doc) {
  const u = {};
  for (const w of doc.words) u['w:' + w.key] = print(w);
  // A text is told by everything but its body, whose length stands in: an edited text gets a new time anyway.
  for (const t of doc.texts) u['t:' + t.id] = print({ ...t, body: t.body.length });
  for (const x of doc.sets) u['s:' + x.id] = print(x);
  for (const [k, v] of Object.entries(doc.pos)) u['p:' + k] = print(v);
  for (const [k, v] of Object.entries(doc.log)) u['l:' + k] = String(v);
  for (const [k, v] of Object.entries(doc.tomb)) u['x:' + k] = String(v);
  for (const k of doc.dupok) u['d:' + k] = '1';
  return u;
}
function noteOf(doc, mine, had) {
  const n = { words: [], texts: [], sets: [], dupok: [], pos: {}, log: {}, tomb: {} };
  const ch = (k) => mine[k] !== had[k];
  for (const w of doc.words) if (ch('w:' + w.key)) n.words.push(w);
  for (const t of doc.texts) if (ch('t:' + t.id)) n.texts.push(t);
  for (const x of doc.sets) if (ch('s:' + x.id)) n.sets.push(x);
  for (const k of doc.dupok) if (ch('d:' + k)) n.dupok.push(k);
  for (const [k, v] of Object.entries(doc.pos)) if (ch('p:' + k)) n.pos[k] = v;
  for (const [k, v] of Object.entries(doc.log)) if (ch('l:' + k)) n.log[k] = v;
  for (const [k, v] of Object.entries(doc.tomb)) if (ch('x:' + k)) n.tomb[k] = v;
  const kept = Object.entries(n).filter(([, v]) => (Array.isArray(v) ? v.length : Object.keys(v).length));
  return kept.length ? stable({ v: PART_V, ...Object.fromEntries(kept) }) : null;
}
const noteName = (now) => `notes/${now.toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}.json`;

const enc = new TextEncoder();
// Git's own name for a file's content, so a file is compared with GitHub's copy without downloading it.
export async function blobSha(text) {
  const body = enc.encode(text);
  const head = enc.encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head);
  all.set(body, head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromBase64(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
function toBase64(text) {
  const bytes = enc.encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function send(token, path, init, fetchFn) {
  try {
    return await fetchFn(API + path, {
      cache: 'no-store',
      ...init,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(init && init.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch {
    throw new SyncError('network', 'Could not reach GitHub. Check your internet.');
  }
}
function failure(res) {
  if (res.status === 401) return new SyncError('token', 'GitHub rejected the token. Create a new one with the steps above.');
  if (res.status === 403 || res.status === 429) return new SyncError('limit', 'GitHub refused the request: too many requests, or the token lacks Contents: Read and write.');
  // A repository the token was not given looks the same as one that does not exist.
  if (res.status === 404) return new SyncError('repo', `No private repository named ${REPO} that this token can see.`);
  return new SyncError('http', `GitHub error (${res.status}).`);
}
async function call(token, path, init, fetchFn) {
  const res = await send(token, path, init, fetchFn);
  if (!res.ok) throw failure(res);
  return res.json();
}

// The repository is made by hand: a token for that one repository cannot make repositories, and being that narrow is the point.
export async function connectRepo(token, fetchFn = fetch) {
  if (!token) throw new SyncError('token', 'Paste a GitHub token first.');
  const user = await call(token, '/user', {}, fetchFn);
  if (!user || !user.login) throw new SyncError('http', 'GitHub did not say whose token this is.');
  const repo = await call(token, `/repos/${encodeURIComponent(user.login)}/${REPO}`, {}, fetchFn);
  // The books' full text goes into this repository.
  if (!repo.private) throw new SyncError('public', `The ${REPO} repository is public. Make it private in its settings first.`);
  return { owner: user.login, branch: repo.default_branch || 'main' };
}

function gitApi(link, fetchFn) {
  const base = `/repos/${encodeURIComponent(link.owner)}/${REPO}`;
  const t = link.token;
  const branch = String(link.branch).split('/').map(encodeURIComponent).join('/');
  return {
    async head() {
      const res = await send(t, `${base}/git/ref/heads/${branch}`, {}, fetchFn);
      // 409: a repository with no commit yet. 404: no such branch yet.
      if (res.status === 409 || res.status === 404) {
        if (res.status === 404) await call(t, base, {}, fetchFn);
        return null;
      }
      if (!res.ok) throw failure(res);
      return (await res.json()).object.sha;
    },
    async tree(commit) {
      const c = await call(t, `${base}/git/commits/${commit}`, {}, fetchFn);
      const tr = await call(t, `${base}/git/trees/${c.tree.sha}?recursive=1`, {}, fetchFn);
      if (tr.truncated) throw new SyncError('http', 'The sync repository has too many files for GitHub to list.');
      const files = {};
      const sizes = {};
      for (const e of tr.tree || []) if (e.type === 'blob' && ours(e.path)) { files[e.path] = e.sha; if (isNote(e.path)) sizes[e.path] = e.size || 0; }
      return { tree: c.tree.sha, files, sizes };
    },
    async read(sha) {
      const b = await call(t, `${base}/git/blobs/${sha}`, {}, fetchFn);
      return b.encoding === 'base64' ? fromBase64(b.content) : b.content;
    },
    async start() {
      const res = await send(t, `${base}/contents/README.md`, { method: 'PUT', body: JSON.stringify({ message: 'wordbook sync', content: toBase64(README), branch: link.branch }) }, fetchFn);
      // 422: another device made the first commit in the meantime.
      if (!res.ok && res.status !== 422) throw failure(res);
    },
    async write(head, baseTree, changes) {
      // Contents go inside the tree request, so a first sync of hundreds of files is a few requests and not one per file.
      // They are sent in batches, each tree built on the one before, to keep any one request a modest size.
      let tree = baseTree;
      for (let i = 0; i < changes.length;) {
        const batch = [];
        let bytes = 0;
        while (i < changes.length && (!batch.length || bytes + enc.encode(changes[i][1] || '').length <= TREE_BYTES)) {
          const [path, text] = changes[i++];
          bytes += enc.encode(text || '').length;
          batch.push(text == null ? { path, mode: '100644', type: 'blob', sha: null } : { path, mode: '100644', type: 'blob', content: text });
        }
        tree = (await call(t, `${base}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: tree, tree: batch }) }, fetchFn)).sha;
      }
      const c = await call(t, `${base}/git/commits`, { method: 'POST', body: JSON.stringify({ message: 'wordbook sync', tree, parents: [head] }) }, fetchFn);
      // Not forced: if another device moved the branch since `head` was read, GitHub refuses and this sync reads again.
      const res = await send(t, `${base}/git/refs/heads/${branch}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha, force: false }) }, fetchFn);
      if (res.ok) return { commit: c.sha, tree };
      if (res.status === 409 || res.status === 422) return null;
      throw failure(res);
    },
  };
}

// `record` is what this device last saw of the repository ({ head, tree, files: path → sha, sizes of notes, seen: fingerprints });
// a file whose sha is unchanged since then is not downloaded. It lives in the same database as the words, so clearing one clears both.
export async function runRepoSync({ link, store, record = null, fetchFn = fetch, now = Date.now() }) {
  if (!link || !link.token || !link.owner) throw new SyncError('token', 'Connect the sync repository first.');
  const git = gitApi(link, fetchFn);
  const got = new Map();
  // A record without fingerprints (from 0.135.0 or 0.136.0) cannot tell what changed here, so everything is read once.
  const last = record && record.seen ? record : null;
  let started = false;
  let pulled = false;
  try {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      let head = await git.head();
      if (!head && !started) { await git.start(); started = true; head = await git.head(); }
      if (!head) throw new SyncError('http', 'The sync repository has no branch to write to.');
      const remote = last && last.head === head ? { tree: last.tree, files: last.files, sizes: last.sizes || {} } : await git.tree(head);
      const fetchFiles = async (paths) => {
        const todo = [...new Set(paths.map((p) => remote.files[p]))].filter((sha) => !got.has(sha));
        const next = async () => { while (todo.length) { const sha = todo.pop(); got.set(sha, await git.read(sha)); } };
        await Promise.all(Array.from({ length: Math.min(READERS, todo.length) }, next));
      };
      const seen = (last && last.files) || {};
      const known = Object.keys(remote.files).filter((p) => seen[p] === remote.files[p]);
      await fetchFiles(Object.keys(remote.files).filter((p) => seen[p] !== remote.files[p]));
      const notes = Object.keys(remote.files).filter(isNote);
      const noteBytes = notes.reduce((n, p) => n + (remote.sizes[p] || 0), 0);
      const oldest = Math.min(...notes.map((p) => parseInt(p.slice(6), 36)));
      let fold = !remote.files['meta.json'] || notes.length >= FOLD_FILES || noteBytes >= FOLD_BYTES || now - oldest >= FOLD_AGE;
      let fresh, merged, mine, note, parts, shas;
      // Before folding, a file about to be overwritten and a note about to be removed are read, even when unchanged
      // since the last sync, so whatever GitHub holds in them is merged in and not lost.
      for (let round = 0; ; round++) {
        const read = Object.keys(remote.files).filter((p) => got.has(remote.files[p]));
        const theirs = flat(joinParts(read.map((p) => got.get(remote.files[p]))), now);
        fresh = await store.snapshot();
        merged = mergeDocs(fresh, theirs, now);
        mine = units(merged);
        if (!fold) {
          note = noteOf(merged, mine, { ...((last && last.seen) || {}), ...units(theirs) });
          if (!note || noteBytes + enc.encode(note).length < FOLD_BYTES) break;
          fold = true;
        }
        parts = splitDoc(merged);
        shas = new Map(await Promise.all([...parts].map(async ([p, text]) => [p, await blobSha(text)])));
        const unread = known.filter((p) => shas.get(p) !== remote.files[p] && !got.has(remote.files[p]));
        if (!unread.length) break;
        if (round >= 3) throw new SyncError('http', 'Sync could not settle. Try again.');
        await fetchFiles(unread);
      }
      if (!sameDoc(fresh, merged)) { await store.applySnapshot(merged, fresh); pulled = true; }
      if (!fold) {
        if (!note) return { pulled, pushed: false, record: { head, tree: remote.tree, files: remote.files, sizes: remote.sizes, seen: mine } };
        const path = noteName(now);
        const done = await git.write(head, remote.tree, [[path, note]]);
        if (done) return { pulled, pushed: true, record: { head: done.commit, tree: done.tree, files: { ...remote.files, [path]: await blobSha(note) }, sizes: { ...remote.sizes, [path]: enc.encode(note).length }, seen: mine } };
        continue;
      }
      const changes = [];
      for (const [p, text] of parts) if (shas.get(p) !== remote.files[p]) changes.push([p, text]);
      for (const p of Object.keys(remote.files)) if (!parts.has(p)) changes.push([p, null]);
      const files = Object.fromEntries(shas);
      if (!changes.length) return { pulled, pushed: false, record: { head, tree: remote.tree, files, sizes: {}, seen: mine } };
      const done = await git.write(head, remote.tree, changes);
      if (done) return { pulled, pushed: true, record: { head: done.commit, tree: done.tree, files, sizes: {}, seen: mine } };
    }
    throw new SyncError('busy', 'Another device kept syncing at the same moment. It tries again soon.');
  } catch (e) {
    // What came in before the failure is already on this device, so the screens still need to show it.
    if (pulled && e && typeof e === 'object') e.pulled = true;
    throw e;
  }
}
