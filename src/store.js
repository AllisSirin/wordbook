import { newCard, dayKey } from './srs.js';
import { normPos } from './pos.js';
import { meaningParts, stable, joinAnswers } from './sync.js';
import { lenOf } from './text.js';

// The meanings taken out by hand are remembered, so a copy on another device does not bring them back; one put back is forgotten.
function noteDropped(w, before) {
  const now = meaningParts(w.meaning);
  const out = meaningParts(before).filter((x) => !now.includes(x));
  const dropped = [...new Set([...(w.dropped || []), ...out])].filter((x) => !now.includes(x)).slice(-30);
  if (dropped.length) w.dropped = dropped;
  else delete w.dropped;
}

export function memoryBackend() {
  const data = { words: new Map(), texts: new Map(), meta: new Map() };
  return {
    async all(s) { return [...data[s].values()]; },
    async get(s, k) { return data[s].get(k); },
    async put(s, v) { data[s].set(s === 'meta' ? v.key : v.id, v); },
    async delete(s, k) { data[s].delete(k); },
    async putMany(s, vs) { for (const v of vs) data[s].set(s === 'meta' ? v.key : v.id, v); },
    async deleteMany(s, ks) { for (const k of ks) data[s].delete(k); },
    async clear() { for (const m of Object.values(data)) m.clear(); },
    async prefix(s, p) { return [...data[s].values()].filter((v) => String(s === 'meta' ? v.key : v.id).startsWith(p)); },
  };
}

export function idbBackend(name = 'wordbook') {
  const open = new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('words', { keyPath: 'id' });
      db.createObjectStore('texts', { keyPath: 'id' });
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const run = async (s, mode, fn) => {
    const db = await open;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(s, mode);
      const r = fn(tx.objectStore(s));
      tx.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  return {
    all: (s) => run(s, 'readonly', (st) => st.getAll()),
    get: (s, k) => run(s, 'readonly', (st) => st.get(k)),
    put: (s, v) => run(s, 'readwrite', (st) => st.put(v)),
    delete: (s, k) => run(s, 'readwrite', (st) => st.delete(k)),
    // One transaction for many rows: thousands of single saves took seconds.
    putMany: (s, vs) => run(s, 'readwrite', (st) => { for (const v of vs) st.put(v); }),
    deleteMany: (s, ks) => run(s, 'readwrite', (st) => { for (const k of ks) st.delete(k); }),
    prefix: (s, p) => run(s, 'readonly', (st) => st.getAll(IDBKeyRange.bound(p, p + '\uffff'))),
    clear: async () => {
      for (const s of ['words', 'texts', 'meta']) await run(s, 'readwrite', (st) => st.clear());
    },
  };
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function wordKey(lang, word) {
  return lang + ':' + String(word).toLowerCase().trim();
}

// `word` is kept in lower case so a word is found however it was written; this gives back the capitals that belong to it.
const NAMED = new Set(['Person', 'Place', 'Organization', 'Event', 'Work']);
const onlyWord = (text, s) => !/\s/.test(s) && String(text).replace(/[^\p{L}\p{N}]/gu, '') === s.replace(/[^\p{L}\p{N}]/gu, '');
const startsSentence = (before) => /(^|[.!?…])[\s"“”‘’'(\[—–-]*$/u.test(before);
const capsMidSentence = (text, s) => {
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu');
  for (const m of String(text).matchAll(re)) if (!startsSentence(text.slice(0, m.index))) return true;
  return false;
};
export function shownWord(w) {
  const s = String(w.surface || '').trim();
  if (w.kind === 'sent') return s || w.word;
  if (!s || s === w.word || s.toLowerCase() !== w.word) return w.word;
  if (w.cased || /\p{Lu}/u.test(s.slice(1)) || (w.kind === 'ref' && NAMED.has(w.rtype))) return s;
  const texts = [w.sentence, ...(w.sentences || []).map((x) => x.text)].filter(Boolean);
  return !texts.length || texts.some((t) => onlyWord(t, s) || capsMidSentence(t, s)) ? s : w.word;
}

const ts = (r) => (r && (r.updatedAt || r.createdAt)) || 0;
export const bookOf = (w, bookByText = {}) => w.book === null ? '' : w.book || bookByText[(w.sentences && w.sentences[0] && w.sentences[0].textId) || ''] || '';
// Book names that differ only in their quote marks or spaces are one book ("Emily Wilde's" and "Emily Wilde’s").
export const bookKey = (b) => String(b || '').replace(/[‘’ʼ′]/g, "'").replace(/[“”″]/g, '"').replace(/\s+/g, ' ').trim();
// Each spelling that should become another: the one used most, or the plain-quoted one when as many use both.
export function bookAliases(names) {
  const n = new Map();
  for (const b of names) if (b) n.set(b, (n.get(b) || 0) + 1);
  const groups = new Map();
  for (const b of n.keys()) { const k = bookKey(b); groups.set(k, [...(groups.get(k) || []), b]); }
  const out = new Map();
  for (const [k, list] of groups) {
    const best = list.slice().sort((x, y) => n.get(y) - n.get(x) || (y === k) - (x === k) || x.localeCompare(y))[0];
    for (const b of list) if (b !== best) out.set(b, best);
  }
  return out;
}
export const chapterOf = (w) => w.chapter === null ? '' : w.chapter || w.group || (w.sentences && w.sentences[0] && w.sentences[0].textTitle) || '';

// An explanation or a memo can be long. Kept apart from the word, reading every word stays quick as the list grows;
// the word only says which it has. A record read here carries `long`: a field it leaves out is kept as it was.
// A record without `long` (a new one, one from sync or a backup) is whole: a field it leaves out is none.
// `answers` is a list of the AI answers kept with a sentence besides its explanation.
const LONG_FIELDS = ['drill', 'memo', 'answers'];
const longKey = (id) => 'long:' + id;
const given = (v) => typeof v === 'string' || Array.isArray(v);
const filled = (v) => (Array.isArray(v) ? v.length > 0 : !!v);
export const hasLong = (w, f) => (given(w[f]) ? filled(w[f]) : !!(w.long && w.long[f]));

function splitLong(raw) {
  const putWord = async (w) => {
    const here = LONG_FIELDS.filter((f) => given(w[f]));
    if (w.long && !here.length) return raw.put('words', w);
    const old = (await raw.get('meta', longKey(w.id)))?.value || {};
    const body = w.long ? { ...old } : {};
    for (const f of here) if (filled(w[f])) body[f] = w[f]; else delete body[f];
    const rec = { ...w, long: Object.fromEntries(Object.keys(body).map((f) => [f, true])) };
    for (const f of LONG_FIELDS) delete rec[f];
    if (Object.keys(body).length) await raw.put('meta', { key: longKey(w.id), value: body });
    else if (Object.keys(old).length) await raw.delete('meta', longKey(w.id));
    return raw.put('words', rec);
  };
  // Rows read here carry `long` and are written as they are. A whole row with no long text has none kept; one with long text goes one by one.
  const putWords = async (ws) => {
    const plain = ws.filter((w) => !LONG_FIELDS.some((f) => given(w[f])));
    const bare = plain.filter((w) => !w.long);
    if (bare.length) await raw.deleteMany('meta', bare.map((w) => longKey(w.id)));
    await raw.putMany('words', plain.map((w) => (w.long ? w : { ...w, long: {} })));
    for (const w of ws) if (!plain.includes(w)) await putWord(w);
  };
  return {
    ...raw,
    put: (s, v) => (s === 'words' ? putWord(v) : raw.put(s, v)),
    putMany: (s, vs) => (s === 'words' ? putWords(vs) : raw.putMany(s, vs)),
    deleteMany: async (s, ks) => {
      await raw.deleteMany(s, ks);
      if (s === 'words') await raw.deleteMany('meta', ks.map(longKey));
    },
    delete: async (s, k) => {
      const r = await raw.delete(s, k);
      if (s === 'words') await raw.delete('meta', longKey(k)).catch(() => {});
      return r;
    },
  };
}

// A text's body is kept apart from its row too, so the library list and every count of the texts stay small with hundreds of books;
// a body is read only when its text is opened, searched in, synced or backed up. The row keeps its length and opening for the list.
// A row with `body` (a new one, one from sync or a backup, or one saved before 0.136.0) is whole; one with `len` has its body apart.
export const HEAD = 300;
const bodyKey = (id) => 'body:' + id;
export const headOf = (t) => (typeof t.body === 'string' ? t.body.slice(0, HEAD) : t.head || '');
export { lenOf };

function splitBodies(raw) {
  // Many at once, so the texts saved before 0.136.0 move in two writes, not two for each text.
  // A row loses its body only after the write of the body has finished; if that fails, the row is left as it was.
  const putTexts = async (ts) => {
    const whole = ts.filter((t) => typeof t.body === 'string');
    if (whole.length) await raw.putMany('meta', whole.map((t) => ({ key: bodyKey(t.id), value: t.body })));
    const rows = ts.map((t) => { if (typeof t.body !== 'string') return t; const { body, ...row } = t; return { ...row, len: body.length, head: body.slice(0, HEAD) }; });
    return rows.length === 1 ? raw.put('texts', rows[0]) : raw.putMany('texts', rows);
  };
  return {
    ...raw,
    put: (s, v) => (s === 'texts' ? putTexts([v]) : raw.put(s, v)),
    putMany: (s, vs) => (s === 'texts' ? putTexts(vs) : raw.putMany(s, vs)),
    delete: async (s, k) => {
      const r = await raw.delete(s, k);
      if (s === 'texts') await raw.delete('meta', bodyKey(k)).catch(() => {});
      return r;
    },
    deleteMany: async (s, ks) => {
      await raw.deleteMany(s, ks);
      if (s === 'texts') await raw.deleteMany('meta', ks.map(bodyKey));
    },
  };
}

export function createStore(backend0, now = () => Date.now()) {
  const backend = splitBodies(splitLong(backend0));
  const withLong = async (w) => {
    if (!w || !w.long || !Object.keys(w.long).length) return w ? { ...w } : w;
    const { long, ...r } = w;
    const body = (await backend.get('meta', longKey(w.id)))?.value || {};
    for (const f of LONG_FIELDS) if (!given(r[f]) && body[f]) r[f] = body[f];
    return { ...r, long };
  };
  // Whole records, as sync and backups carry them.
  const whole = async (w) => { const { long: _, ...r } = await withLong(w); return r; };
  const placesOf = (rd) => {
    const pos = {};
    if (rd && rd.pos) for (const [id, p] of Object.entries(rd.pos)) pos[id] = { p, t: (rd.at && rd.at[id]) || 0, ...(rd.done && rd.done[id] ? { d: rd.done[id] === true ? 1 : rd.done[id] } : {}), ...(rd.undone && rd.undone[id] ? { u: rd.undone[id] } : {}), ...(rd.seen && rd.seen[id] != null ? { e: rd.seen[id] } : {}) };
    return pos;
  };
  const wholeWords = async () => Promise.all((await backend.all('words')).map(whole));
  const body = async (t) => (typeof t.body === 'string' ? t.body : ((await backend.get('meta', bodyKey(t.id))) || {}).value);
  // Whole texts, as sync and backups carry them. A row whose body is missing here is left out, so a copy elsewhere is not overwritten with nothing.
  const wholeTexts = async () => {
    const rows = await backend.all('texts');
    const bodies = rows.some((t) => typeof t.body !== 'string') ? new Map((await backend.prefix('meta', 'body:')).map((m) => [m.key.slice(5), m.value])) : new Map();
    const out = [];
    for (const t of rows) {
      const { len: _l, head: _h, ...r } = t;
      if (typeof r.body !== 'string') r.body = bodies.get(t.id);
      if (typeof r.body === 'string') out.push(r);
    }
    return out;
  };
  return {
    backend,
    withLong,
    wholeWords,
    wholeTexts,
    // The body of a text from the list; undefined when it is not on this device.
    body: (t) => body(t),
    // Every note by word id, read only when the list is searched.
    async notes() {
      return new Map((await backend.prefix('meta', 'long:')).filter((m) => m.value && m.value.memo).map((m) => [m.key.slice(5), m.value.memo]));
    },

    async words() {
      return backend.all('words');
    },

    async saveWord({ lang, word, surface, meaning, pos = '', phonetic = '', phFor = '', phNative = null, sentence = '', textId = '', textTitle = '', book = '', ref = null, examples = [] }) {
      const key = wordKey(lang, word);
      const existing = (await backend.all('words')).find((w) => w.key === key);
      if (existing) {
        const sentences = existing.sentences || [];
        if (sentence && !sentences.some((s) => s.text === sentence)) sentences.push({ text: sentence, textId, textTitle });
        const merged = {
          ...existing,
          meaning: meaning && !String(existing.meaning).includes(meaning) ? (existing.meaning ? existing.meaning + ' / ' + meaning : meaning) : existing.meaning,
          pos: normPos(pos) || existing.pos,
          phonetic: phonetic || existing.phonetic,
          ...(phonetic && phFor ? { phFor } : {}),
          ...(existing.phNative || phNative ? { phNative: existing.phNative || phNative } : {}),
          surface: surface || existing.surface,
          sentence: existing.sentence || sentence,
          sentences,
          examples: [...new Set([...(existing.examples || []), ...examples])].slice(0, 6),
          updatedAt: now(),
        };
        if (existing.pending && meaning) { merged.pending = false; delete merged.found; }
        noteDropped(merged, existing.meaning);
        // Saved again as a topic, a saved word becomes one: the choice made now is the newer one.
        const madeRef = !!ref && existing.kind !== 'ref' && existing.kind !== 'sent' && !ref.sent && !ref.plain && !ref.keepKind;
        if (madeRef) { merged.kind = 'ref'; merged.rtype = ''; merged.ctx = ''; merged.url = ''; merged.review = false; }
        if (merged.kind === 'ref' && ref && !ref.sent && !ref.plain) {
          if (meaning) merged.pending = false;
          if (ref.rtype || ref.typePicked) merged.rtype = ref.rtype || '';
          if (ref.ctx) merged.ctx = ref.ctx;
          if (ref.url) merged.url = ref.url;
          if (ref.review !== undefined) merged.review = !!ref.review;
          delete merged.found;
        }
        await backend.put('words', merged);
        return { word: merged, created: false, addedMeaning: merged.meaning !== existing.meaning, madeRef };
      }
      const w = {
        id: uid(),
        key,
        lang,
        word: word.toLowerCase().trim(),
        surface: surface || word,
        meaning,
        pos: normPos(pos),
        phonetic,
        ...(phonetic && phFor ? { phFor } : {}),
        ...(phNative ? { phNative } : {}),
        sentence,
        sentences: sentence ? [{ text: sentence, textId, textTitle }] : [],
        examples: examples.slice(0, 6),
        createdAt: now(),
        updatedAt: now(),
        srs: newCard(now()),
        stats: { right: 0, wrong: 0 },
        note: '',
        book: book || '',
        chapter: textTitle || '',
        ...(ref && ref.sent ? { kind: 'sent' } : ref && ref.plain ? { pending: true } : ref ? { kind: 'ref', rtype: ref.rtype || '', ctx: ref.ctx || '', url: ref.url || '', pending: !!ref.pending, review: !!ref.review } : {}),
      };
      await backend.put('words', w);
      return { word: w, created: true };
    },

    async updateWord(w) {
      const before = await backend.get('words', w.id);
      if (before) noteDropped(w, before.meaning);
      w.updatedAt = now();
      await backend.put('words', w);
    },
    // Folds `dropId` into `keepId` (the same word saved twice): meanings, sentences, examples and the counts are kept.
    async mergeInto(keepId, dropId) {
      const all = await backend.all('words');
      const k = all.find((w) => w.id === keepId);
      const d = all.find((w) => w.id === dropId);
      if (!k || !d || k.id === d.id) return null;
      const parts = (m) => String(m || '').split(/\s*\/\s*/).map((x) => x.trim()).filter(Boolean);
      const meaning = [...new Set([...parts(k.meaning), ...parts(d.meaning)])].join(' / ');
      const sentences = [...(k.sentences || [])];
      for (const s of d.sentences || []) if (!sentences.some((x) => x.text === s.text)) sentences.push(s);
      const useD = (k.pending && !k.meaning && d.meaning) || false;
      const merged = {
        ...k,
        meaning,
        pos: k.pos || normPos(d.pos),
        phonetic: k.phonetic || d.phonetic,
        ...(k.phNative || d.phNative ? { phNative: k.phNative || d.phNative } : {}),
        sentence: k.sentence || d.sentence,
        sentences,
        examples: [...new Set([...(k.examples || []), ...(d.examples || [])])].slice(0, 6),
        stats: { right: (k.stats?.right || 0) + (d.stats?.right || 0), wrong: (k.stats?.wrong || 0) + (d.stats?.wrong || 0) },
        srs: useD ? d.srs : k.srs,
        book: k.book || d.book,
        chapter: k.chapter || d.chapter,
        updatedAt: now(),
      };
      const kl = await withLong(k), dl = await withLong(d);
      if (dl.memo) merged.memo = [kl.memo, dl.memo].filter(Boolean).join('\n\n');
      if (!kl.drill && dl.drill) merged.drill = dl.drill;
      if (dl.answers) merged.answers = joinAnswers(kl.answers, dl.answers);
      if (meaning) { merged.pending = false; delete merged.found; }
      await backend.put('words', merged);
      await this.deleteWord(dropId);
      return merged;
    },
    async deleteWord(id) {
      const w = await backend.get('words', id);
      if (w) await this.tombstone('w:' + w.key);
      await backend.delete('words', id);
      if (w) await backend.delete('meta', 'img:' + w.key).catch(() => {});
    },
    // Many saves at once. The rows are written as given, with a new time.
    async putWords(ws) {
      for (const w of ws) w.updatedAt = now();
      await backend.putMany('words', ws);
    },
    // Many at once, with one tombstone write. Returns what Undo needs: each whole word and its picture.
    async deleteWords(ids) {
      const want = new Set(ids);
      const gone = (await backend.all('words')).filter((w) => want.has(w.id));
      const imgs = new Map((await backend.prefix('meta', 'img:')).map((m) => [m.key, m.value]));
      const out = [];
      for (const w of gone) out.push({ word: await whole(w), img: imgs.get('img:' + w.key) || '' });
      const tomb = await this.getMeta('tomb', {});
      for (const w of gone) tomb['w:' + w.key] = now();
      await this.setMeta('tomb', tomb);
      await backend.deleteMany('words', gone.map((w) => w.id));
      await backend.deleteMany('meta', gone.map((w) => 'img:' + w.key));
      return out;
    },
    // Undo of deleteWords: newer than the tombstone, so the next sync keeps them.
    async restoreWords(gone) {
      const tomb = await this.getMeta('tomb', {});
      for (const { word } of gone) delete tomb['w:' + word.key];
      await backend.putMany('words', gone.map(({ word }) => ({ ...word, updatedAt: now() })));
      await backend.putMany('meta', gone.filter((g) => g.img).map((g) => ({ key: 'img:' + g.word.key, value: g.img })));
      await this.setMeta('tomb', tomb);
    },
    async tombstone(k) {
      const tomb = await this.getMeta('tomb', {});
      tomb[k] = now();
      await this.setMeta('tomb', tomb);
    },

    // Sets of similar words (nuance.js), each its own meta row so one change writes one set.
    async sets() {
      return (await backend.prefix('meta', 'set:')).map((m) => m.value).filter((x) => x && x.id).sort((a, b) => ts(b) - ts(a));
    },
    async saveSet(x) {
      const set = { ...x, id: x.id || uid(), createdAt: x.createdAt || now(), updatedAt: now() };
      await backend.put('meta', { key: 'set:' + set.id, value: set });
      return set;
    },
    // Undo of deleteSet: newer than its tombstone, so the next sync keeps it.
    async restoreSet(x) {
      const tomb = await this.getMeta('tomb', {});
      delete tomb['s:' + x.id];
      await this.setMeta('tomb', tomb);
      return this.saveSet(x);
    },
    async deleteSet(id) {
      await this.tombstone('s:' + id);
      await backend.delete('meta', 'set:' + id);
    },

    async texts() {
      return (await backend.all('texts')).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    // A row from the list (no body) changes only its title or book; its body is not read, and stays as it is.
    async saveText(t) {
      const id = t.id || uid();
      const has = typeof t.body === 'string';
      const out = { id, title: t.title || (has ? t.body : t.head || '').trim().slice(0, 30) || 'Untitled', book: (t.book || '').trim(), updatedAt: now() };
      if (has) out.body = t.body;
      else Object.assign(out, { len: t.len || 0, head: t.head || '' });
      await backend.put('texts', out);
      return out;
    },
    async deleteText(id) {
      await this.tombstone('t:' + id);
      await backend.delete('texts', id);
    },

    async getMeta(key, fallback) {
      const m = await backend.get('meta', key);
      return m ? m.value : fallback;
    },
    async setMeta(key, value) {
      await backend.put('meta', { key, value });
    },

    async snapshot() {
      const pos = placesOf(await this.getMeta('reading', null));
      return {
        v: 1,
        words: await wholeWords(),
        texts: await wholeTexts(),
        log: await this.getMeta('log', {}),
        pos,
        tomb: await this.getMeta('tomb', {}),
        dupok: await this.getMeta('dupok', []),
        sets: await this.sets(),
      };
    },

    // `base` is the snapshot `doc` was merged from. Anything written here after it was taken is kept.
    async applySnapshot(doc, base = null) {
      const same = (a, b) => stable(a) === stable(b);
      const tomb = { ...(doc.tomb || {}) };
      if (base) {
        const cur = await this.getMeta('tomb', {});
        for (const [k, t] of Object.entries(cur)) if (t !== (base.tomb || {})[k]) tomb[k] = Math.max(tomb[k] || 0, t);
      }
      const keys = new Set(doc.words.map((w) => w.key));
      for (const [store, list] of [['words', doc.words], ['texts', doc.texts]]) {
        const tk = (r) => (store === 'words' ? 'w:' + r.key : 't:' + r.id);
        const have = new Map((store === 'words' ? await wholeWords() : await wholeTexts()).map((r) => [r.id, r]));
        const ids = new Set(list.map((r) => r.id));
        const known = base ? new Set((base[store] || []).map((r) => r.id)) : null;
        for (const r of have.values()) {
          if (ids.has(r.id) || (known && !known.has(r.id) && (tomb[tk(r)] || 0) < ts(r))) continue;
          await backend.delete(store, r.id);
          if (!keys.has(r.key)) await backend.delete('meta', 'img:' + r.key).catch(() => {});
        }
        for (const r of list) {
          const h = have.get(r.id);
          if (h ? same(h, r) || (base && ts(h) > ts(r)) : (tomb[tk(r)] || 0) >= ts(r)) continue;
          await backend.put(store, r);
        }
      }
      // A set goes only by its tombstone: a device on an older version sends none at all.
      const haveSets = new Map((await this.sets()).map((x) => [x.id, x]));
      for (const x of haveSets.values()) if ((tomb['s:' + x.id] || 0) >= ts(x)) await backend.delete('meta', 'set:' + x.id);
      for (const x of doc.sets || []) {
        const h = haveSets.get(x.id);
        if (h ? same(h, x) || ts(h) > ts(x) : (tomb['s:' + x.id] || 0) >= ts(x)) continue;
        await backend.put('meta', { key: 'set:' + x.id, value: x });
      }
      const log = await this.getMeta('log', {});
      for (const [k, v] of Object.entries(doc.log || {})) log[k] = Math.max(log[k] || 0, v);
      await this.setMeta('log', log);
      await this.setMeta('tomb', tomb);
      if ((doc.dupok || []).length) await this.setMeta('dupok', [...new Set([...(await this.getMeta('dupok', [])), ...doc.dupok])]);
      const rd = (await this.getMeta('reading', null)) || { open: null, pos: {} };
      const places = { ...(doc.pos || {}) };
      const cur = placesOf(rd);
      // A place saved while the sync was on its way is kept, as words are; so is the place of a text whose body is
      // missing here, which sync leaves out and so cannot speak for.
      const rows = new Set((await backend.all('texts')).map((t) => t.id));
      const sent = new Set((doc.texts || []).map((t) => t.id));
      for (const [id, v] of Object.entries(cur)) {
        if (base && !same(v, (base.pos || {})[id])) places[id] = v;
        else if (!places[id] && rows.has(id) && !sent.has(id)) places[id] = v;
      }
      rd.pos = {};
      rd.at = {};
      rd.done = {};
      rd.undone = {};
      rd.seen = {};
      for (const [id, v] of Object.entries(places)) { rd.pos[id] = v.p; rd.at[id] = v.t; if (v.d) rd.done[id] = v.d === 1 ? true : v.d; if (v.u) rd.undone[id] = v.u; if (v.e != null) rd.seen[id] = v.e; }
      await this.setMeta('reading', rd);
    },

    async logReview(ts) {
      const log = await this.getMeta('log', {});
      const k = dayKey(ts);
      log[k] = (log[k] || 0) + 1;
      await this.setMeta('log', log);
      return log;
    },

    async exportJson() {
      return JSON.stringify(
        { version: 1, words: await wholeWords(), texts: await wholeTexts(), sets: await this.sets(), log: await this.getMeta('log', {}), pictures: Object.fromEntries((await backend.all('meta')).filter((m) => String(m.key).startsWith('img:')).map((m) => [m.key.slice(4), m.value])) },
        null,
        1,
      );
    },

    async importJson(str) {
      let data;
      try { data = JSON.parse(str); } catch { throw new Error('Not a valid wordbook file.'); }
      if (!data || !Array.isArray(data.words)) throw new Error('Not a valid wordbook file.');
      const have = new Map((await backend.all('words')).map((w) => [w.key, w]));
      const haveT = new Map((await backend.all('texts')).map((t) => [t.id, t]));
      const tomb = await this.getMeta('tomb', {});
      // A restore usually undoes a delete: a record its tombstone covers gets a new time, or the next sync deletes it again.
      const revive = (r, k) => { if ((tomb[k] || 0) >= ts(r)) { r.updatedAt = now(); delete tomb[k]; } };
      let added = 0;
      let skipped = 0;
      let texts = 0;
      for (const w0 of data.words) {
        if (!w0 || !w0.id || !w0.key || !w0.word) { skipped++; continue; }
        if (have.has(w0.key)) { skipped++; continue; }
        const w = { ...w0, meaning: w0.meaning || '', srs: w0.srs || newCard(now()), stats: w0.stats || { right: 0, wrong: 0 } };
        revive(w, 'w:' + w.key);
        await backend.put('words', w);
        have.set(w.key, w);
        added++;
      }
      for (const t0 of data.texts || []) {
        if (!t0 || !t0.id || typeof t0.body !== 'string') continue;
        const cur = haveT.get(t0.id);
        if (cur && ts(cur) >= ts(t0)) continue;
        const t = { ...t0 };
        if (!cur) revive(t, 't:' + t.id);
        await backend.put('texts', t);
        texts++;
      }
      let sets = 0;
      const haveS = new Map((await this.sets()).map((x) => [x.id, x]));
      for (const x0 of Array.isArray(data.sets) ? data.sets : []) {
        if (!x0 || !x0.id || !Array.isArray(x0.rows)) continue;
        const cur = haveS.get(x0.id);
        if (cur && ts(cur) >= ts(x0)) continue;
        const x = { ...x0 };
        if (!cur) revive(x, 's:' + x.id);
        await backend.put('meta', { key: 'set:' + x.id, value: x });
        sets++;
      }
      await this.setMeta('tomb', tomb);
      for (const [k, v] of Object.entries(data.pictures || {})) if (typeof v === 'string' && !(await this.getMeta('img:' + k, ''))) await this.setMeta('img:' + k, v);
      if (data.log) {
        const log = await this.getMeta('log', {});
        for (const [k, v] of Object.entries(data.log)) log[k] = Math.max(log[k] || 0, v);
        await this.setMeta('log', log);
      }
      return { added, skipped, texts, sets };
    },
  };
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n\t]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(words, bookByText = {}) {
  const head = ['word', 'meaning', 'pos', 'phonetic', 'sentence', 'lang', 'created', 'book', 'chapter'];
  const rows = words.map((w) => [shownWord(w), w.meaning, w.pos, w.phonetic, w.sentence, w.lang, (Number.isFinite(+w.createdAt) && w.createdAt ? new Date(w.createdAt).toISOString().slice(0, 10) : ''), bookOf(w, bookByText), chapterOf(w)]);
  return '\ufeff' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

export function toAnkiTsv(words) {
  const clean = (s) => String(s ?? '').replace(/[\t\r\n]+/g, ' ');
  return words.map((w) => [shownWord(w), `${w.meaning}${w.sentence ? '<br><i>' + w.sentence + '</i>' : ''}`].map(clean).join('\t')).join('\n');
}
