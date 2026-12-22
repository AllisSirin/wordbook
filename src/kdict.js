// A dictionary file the user brings to this device: a Kindle dictionary (.prc, read whole, every dictionary in it)
// or a file trimmed on a computer. It is kept in its own database on the device, never synced or backed up.
// Looking a word up here needs no connection and sends nothing anywhere.
import { candidates, baseForms, phraseForms } from './lemma.js';
import { isPrc, readPrc } from './prc.js';

export const DICT_MAGIC = 'WBD1';
const DB = 'wordbook-dict';
let dbP = null;
const mem = { meta: undefined, blocks: new Map() };

function db() {
  if (dbP) return dbP;
  dbP = new Promise((res) => {
    if (typeof indexedDB === 'undefined') return res(null);
    try {
      const rq = indexedDB.open(DB, 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('k');
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => res(null);
      rq.onblocked = () => res(null);
    } catch { res(null); }
  });
  return dbP;
}
const tx = (d, mode, fn) => new Promise((res, rej) => {
  try {
    const t = d.transaction('k', mode);
    const r = fn(t.objectStore('k'));
    t.oncomplete = () => res(r ? r.result : undefined);
    t.onerror = () => rej(t.error || new Error('db'));
    t.onabort = () => rej(t.error || new Error('db'));
  } catch (e) { rej(e); }
});

export const dictSupported = () => typeof indexedDB !== 'undefined' && typeof DecompressionStream !== 'undefined';

export async function dictMeta() {
  if (mem.meta !== undefined) return mem.meta;
  const d = await db();
  if (!d) return (mem.meta = null);
  try { mem.meta = (await tx(d, 'readonly', (s) => s.get('meta'))) || null; } catch { mem.meta = null; }
  return mem.meta;
}

export async function removeDict() {
  const d = await db();
  mem.meta = null;
  mem.blocks.clear();
  if (d) await tx(d, 'readwrite', (s) => s.clear());
}

// A new dictionary is written under its own prefix and `meta` points at it only once every block is in,
// so a replace that fails part way keeps the old dictionary.
const newPrefix = () => 'p' + Date.now().toString(36) + '-';
const blockKey = (m, i) => ((m && m.pre) || 'b') + i;

async function dropBlocks(d, drop) {
  const keys = await tx(d, 'readonly', (s) => s.getAllKeys());
  await tx(d, 'readwrite', (s) => { for (const k of keys) if (k !== 'meta' && drop(String(k))) s.delete(k); return null; });
}

async function switchTo(d, meta) {
  await tx(d, 'readwrite', (s) => s.put(meta, 'meta'));
  mem.meta = meta;
  mem.blocks.clear();
  await dropBlocks(d, (k) => !k.startsWith(meta.pre)).catch(() => {});
  return meta;
}

const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

// A file made for this app is read one block at a time; a Kindle file goes to importPrc.
export async function importDict(file, onProgress = () => {}) {
  if (!dictSupported()) throw new Error('unsupported');
  if (isPrc(new Uint8Array(await file.slice(0, 68).arrayBuffer()))) return importPrc(file, onProgress);
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (String.fromCharCode(...head.slice(0, 4)) !== DICT_MAGIC) throw new Error('format');
  const hl = u32(head, 4);
  const info = JSON.parse(new TextDecoder().decode(await file.slice(8, 8 + hl).arrayBuffer()));
  if (!info || !Array.isArray(info.blocks) || !info.blocks.length) throw new Error('format');
  const base = 8 + hl;
  const d = await db();
  if (!d) throw new Error('unsupported');
  const pre = newPrefix();
  const total = info.blocks.length;
  try {
    for (let i = 0; i < total; i += 24) {
      const part = [];
      for (let j = i; j < Math.min(total, i + 24); j++) {
        const [, off, len] = info.blocks[j];
        part.push([j, await file.slice(base + off, base + off + len).arrayBuffer()]);
      }
      await tx(d, 'readwrite', (s) => { for (const [j, buf] of part) s.put(buf, pre + j); return null; });
      onProgress(Math.min(total, i + 24) / total);
    }
  } catch (e) { await dropBlocks(d, (k) => k.startsWith(pre)).catch(() => {}); throw e; }
  return switchTo(d, { v: 1, n: info.n, size: file.size, at: Date.now(), pre, blocks: info.blocks.map((b) => b[0]) });
}

async function deflate(text) {
  const s = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Response(s).arrayBuffer();
}

// Puts entries (sorted by key) into blocks of about `size` characters. Entries with the same key stay in one block,
// so a lookup that lands on a block finds all of them. Gives back [first key, block text] pairs.
export function toBlocks(rows, size = 65536) {
  const out = [];
  let cur = [];
  let len = 0;
  let prev = null;
  const end = () => { if (cur.length) out.push([cur.key, cur.join('\x00')]); cur = []; len = 0; };
  for (let i = 0; i < rows.length; i++) {
    const [key, label, body] = rows[i];
    rows[i] = null;
    if (len >= size && key !== prev) end();
    if (!cur.length) cur.key = key;
    cur.push(label + '\x01' + body);
    len += label.length + body.length + 2;
    prev = key;
  }
  end();
  return out;
}

// A Kindle dictionary is read whole: every entry with its full text, from every dictionary in the file.
// The file and its text sit in memory while it is read (about 0.5 GB for a 130 MB file), which a computer handles.
async function importPrc(file, onProgress) {
  let rows = [];
  await readPrc(await file.arrayBuffer(), {
    onEntry: (label, text) => { const l = label.trim(); if (l) rows.push([l.toLowerCase(), l, text]); },
    onProgress: (p) => onProgress(p * 0.4),
  });
  if (!rows.length) throw new Error('notdict');
  const n = rows.length;
  await new Promise((r) => setTimeout(r, 0));
  rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const groups = toBlocks(rows);
  rows = null;
  const d = await db();
  if (!d) throw new Error('unsupported');
  const pre = newPrefix();
  let stored = 0;
  try {
    for (let i = 0; i < groups.length; i += 24) {
      const part = [];
      for (let j = i; j < Math.min(groups.length, i + 24); j++) {
        const buf = await deflate(groups[j][1]);
        groups[j][1] = null;
        stored += buf.byteLength;
        part.push([j, buf]);
      }
      await tx(d, 'readwrite', (s) => { for (const [j, buf] of part) s.put(buf, pre + j); return null; });
      onProgress(0.4 + (0.6 * Math.min(groups.length, i + 24)) / groups.length);
    }
  } catch (e) { await dropBlocks(d, (k) => k.startsWith(pre)).catch(() => {}); throw e; }
  return switchTo(d, { v: 1, n, size: stored, at: Date.now(), name: file.name || '', full: true, pre, blocks: groups.map((g) => g[0]) });
}

async function inflate(buf) {
  const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new TextDecoder().decode(await new Response(s).arrayBuffer());
}

async function loadBlock(k, read) {
  if (mem.blocks.has(k)) return mem.blocks.get(k);
  const raw = await read();
  if (!raw) return [];
  const rows = (await inflate(raw)).split('\x00').map((e) => { const k = e.indexOf('\x01'); return { label: e.slice(0, k), key: e.slice(0, k).toLowerCase().trim(), body: e.slice(k + 1) }; });
  mem.blocks.set(k, rows);
  if (mem.blocks.size > 6) mem.blocks.delete(mem.blocks.keys().next().value);
  return rows;
}

async function dbBlock(i, m) {
  const d = await db();
  return d ? tx(d, 'readonly', (s) => s.get(blockKey(m, i))) : null;
}

// Every entry whose headword is `key` (several when the same spelling has several entries), or the entries
// starting with `key + ' '` when `prefix` is set.
export async function findEntries(key, { meta = null, reader = dbBlock, prefix = false } = {}) {
  const m = meta || (await dictMeta());
  if (!m) return [];
  const keys = m.blocks;
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (keys[mid] <= key) lo = mid + 1; else hi = mid; }
  const out = [];
  for (let i = Math.max(0, lo - 1); i < keys.length && i <= lo; i++) {
    for (const r of await loadBlock(blockKey(m, i), () => reader(i, m))) {
      if (prefix ? r.key.startsWith(key + ' ') : r.key === key) out.push(r);
    }
  }
  return out;
}

// ---- reading one entry ----

const POS = { n: 'noun', v: 'verb', adj: 'adjective', adv: 'adverb', prep: 'preposition', conj: 'conjunction', pron: 'pronoun', int: 'interjection', exclam: 'interjection', det: 'determiner', abbr: 'abbreviation', 'ph-v': 'phrasal verb', phrase: 'phrase', idiom: 'idiom', modal: 'verb', auxiliary: 'verb', number: 'number', symbol: 'symbol', prefix: 'prefix', suffix: 'suffix' };
const POS_KO = { n: '명사', v: '동사', adj: '형용사', adv: '부사', prep: '전치사', conj: '접속사', pron: '대명사', int: '감탄사', det: '한정사', abbr: '약어' };

// The dictionaries a KALDIC file can hold. Each one's part of an entry starts with its letter, as in "K) ".
export const BOOKS = { K: 'English-Korean', Q: 'Quick English-Korean', C: 'Collins COBUILD', L: 'Longman', M: 'Macmillan', O: 'Oxford Advanced Learner\'s', S: 'Oxford Collocations', A: 'American Idioms', D: 'Cambridge American Idioms' };

// The parts of one entry in file order: [letter, text]. Text before the first letter (the headword line) gets ''.
// A letter counts once per entry, so a stray "A) " inside a meaning does not start a new part.
const ORDER = 'KQCLMOSAD';
export function sections(body) {
  const out = [];
  const seen = new Set();
  let last = -1;
  let tag = '';
  let buf = [];
  const flush = () => { const t = buf.join('\n').trim(); if (t || tag) out.push([tag, t]); };
  for (const line of String(body).split('\n')) {
    const m = line.match(/^\s*([KQCLMOSAD])\) ?(.*)$/);
    if (m && !seen.has(m[1]) && ORDER.indexOf(m[1]) > last) { last = ORDER.indexOf(m[1]); flush(); seen.add(m[1]); tag = m[1]; buf = [m[2]]; } else buf.push(line);
  }
  flush();
  return out;
}

// Strips (...) and [...] notes, including nested ones, so only the Korean meaning words are left.
function bare(s) {
  let t = s;
  for (let i = 0; i < 4; i++) t = t.replace(/\([^()]*\)|\[[^\[\]]*\]|『[^』]*』|「[^」]*」/g, '');
  return t.replace(/^[\s.…‥~·]+/, '').replace(/[.\s]+$/, '').replace(/\s+/g, ' ');
}

export function parseK(text) {
  const lines = String(text).split('\n').map((l) => l.trim()).filter(Boolean);
  const groups = [];
  let cur = null;
  let senses = 0;
  let example = '';
  const take = (str) => {
    if (!cur || senses >= 2) return;
    senses++;
    for (const w of bare(str).split(/\s*[,;]\s*/)) {
      const x = w.trim().replace(/\s*cf\..*$/, '').replace(/^(?:[vit]\.\s*)+/, '').replace(/^(?:\.{2,}|…|‥)\s*[을를이가에의와과로]?\s+/, '').replace(/^(?:\.{2,}|…|‥)\s*/, '').replace(/^[을를]\s+/, '');
      if (x && /[가-힣]/.test(x) && x.length <= 24 && !/[A-Za-z]{4,}/.test(x) && !cur.words.includes(x)) cur.words.push(x);
    }
  };
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^\[(동의어|어원|참고)|^[▶▷♣]/.test(l)) { cur = null; continue; }
    const p = l.match(/^[－-]\s*([a-z.& ]+?)(?=\.?\s|$|[.[(])\.?\s*(.*)$/);
    if (p && /^[－-]/.test(l)) {
      const k = p[1].trim().split(/[.& ]/)[0];
      if (!POS_KO[k]) { cur = null; continue; }
      cur = groups.find((g) => g.pos === POS_KO[k]);
      if (!cur) { cur = { pos: POS_KO[k], words: [] }; groups.push(cur); }
      senses = 0;
      const rest = p[2].replace(/^\([^)]*\)\s*|^\[[^\]]*\]\s*/g, '').trim();
      if (/[가-힣]/.test(rest) && !/^\d/.test(rest)) take(rest);
      continue;
    }
    const n = l.match(/^\d+\s+(.+)$/);
    if (n) { take(n[1]); continue; }
    if (l.startsWith('ㆍ') && !example && /[A-Za-z]/.test(l) && /[가-힣]/.test(l)) example = l.slice(1).trim();
  }
  const g = groups.filter((x) => x.words.length).map((x) => ({ pos: x.pos, words: x.words.slice(0, 6) }));
  return { groups: g, example };
}

// Q (quick English-Korean): one line, "[sound] n, 뜻, 뜻".
const POS_Q = { n: 'n', a: 'adj', ad: 'adv', v: 'v', vt: 'v', vi: 'v', prep: 'prep', conj: 'conj', pron: 'pron', int: 'int' };
export function parseQ(text) {
  const line = String(text).split('\n')[0] || '';
  const parts = bare(line.replace(/^\s*\[[^\]]*\]\s*/, '')).split(/\s*,\s*/);
  let pos = '';
  while (parts.length && /^[a-z]{1,5}\.?$/.test(parts[0])) { const p = POS_Q[parts.shift().replace('.', '')]; pos = pos || (p ? POS_KO[p] : ''); }
  const words = parts.map((w) => w.trim()).filter((w) => w && /[가-힣]/.test(w) && w.length <= 24);
  return { groups: words.length ? [{ pos, words: words.slice(0, 6) }] : [], example: '' };
}

const STOP = /^(Thesaurus|Word Origin|Which Word|Example Bank|Idioms|Collocations|Extra Examples|Language Bank|Culture|Note|Vocabulary|Grammar|Usage|Express Yourself|Verb forms|Topic|Synonyms|Word Family|Wordfamily|Phrasal Verbs?|Derived|Compare|Study Tip|Special)\b/;
const SIDE = /^(Syn|Opp|Main entry|See also|Compare|Cf)\b/;

function posOf(head) {
  for (const w of head.toLowerCase().split(/[\s,]+/)) { if (POS[w]) return POS[w]; }
  return '';
}

// O and M: a headline, then numbered meanings (or one bare line), each with `•` / `▪` examples.
export function parseEn(text, { max = 6 } = {}) {
  const lines = String(text).split('\n');
  const head = lines[0] || '';
  const ph = head.match(/\[([^\]]+)\]/);
  const senses = [];
  let pos = posOf(head.replace(/\[[^\]]*\]/g, ''));
  let last = null;
  let started = false;
  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i];
    const l = raw.trim();
    if (!l) continue;
    if (STOP.test(l)) { if (senses.length) break; continue; }
    if (SIDE.test(l)) continue;
    if (/^[▪•]\s*[IVX]+\./.test(l) || /^[▪]\s/.test(l) && !/^[▪]\s+[a-z]/.test(l) && /\b(idiom|derived|phrase|ph-v)\b/.test(l)) { started = false; continue; }
    if (/^[\s　]*[•▪]/.test(raw)) {
      if (last && !last.example) last.example = l.replace(/^[•▪]\s*/, '').replace(/^~[^]*?\s{2,}/, '').trim();
      continue;
    }
    let d = l;
    const n = d.match(/^(?:[a-z]+)?\d+[a-z]?\.\s*(.*)$/);
    if (n) d = n[1];
    else if (started) continue;
    d = d.replace(/^(?:(?:[A-Z][A-Za-z]*(?:, ?(?:[A-Z][A-Za-z]*|usu(?:ally)? \S+))*|sing|plural|~(?: \S+){0,5}(?:\s*\|\s*~(?: \S+){0,5})*|usu(?:ally)? \S+|\[[^\]]*\])\s{2,})+/, '').replace(/^\[[A-Za-z, ]+\]\s*/, '').replace(/\s+/g, ' ').trim();
    d = d.replace(/↑/g, '').replace(/^\+\s*\S+\s+(?=[a-z])/, '');
    if (!d || /^(?:[a-z]+\s+)?[A-Z][A-Z\s,'/-]{2,}$/.test(d) || /^=|^Idiom\b/.test(d) || /^(?:(?:n|v|adj|adv|prep|conj|pron|exclam|det|abbr|number|symbol|noun|verb)\b[\s,;/]*(?:\([^)]*\)\s*)?)+(?:\[[^\]]*\].*)?$/.test(d)) continue;
    started = true;
    if (senses.length >= max) break;
    last = { pos, def: d.length > 220 ? d.slice(0, 220).replace(/\s\S*$/, '') + '…' : d, example: '' };
    senses.push(last);
  }
  return { phonetic: ph ? ph[1].trim() : '', senses, pos };
}

// A and D (idiom dictionaries): the meaning line, then `▪` examples.
export function parseIdiom(text) {
  const lines = String(text).split('\n').map((l) => l.trim()).filter(Boolean);
  const def = lines.slice(1).find((l) => !/^[▪•]/.test(l) && !SIDE.test(l));
  const ex = lines.find((l) => /^[▪•]/.test(l));
  return def ? [{ pos: 'idiom', def: def.replace(/\s+/g, ' '), example: ex ? ex.replace(/^[▪•]\s*/, '') : '' }] : [];
}

export function readEntry(entries, phrase) {
  const parts = {};
  for (const e of entries) e.body = e.body.replace(/\u00a0/g, ' ');
  let label = '';
  const full = [];
  for (const e of entries) {
    label = label || e.label;
    for (const [t, v] of sections(e.body)) {
      if (t && !(t in parts)) parts[t] = v;
      if (t && v) full.push({ tag: t, name: BOOKS[t], text: v });
      else if (!t && v && v.toLowerCase() !== e.label.toLowerCase().trim()) full.push({ tag: '', name: '', text: v });
    }
  }
  let k = parts.K ? parseK(parts.K) : { groups: [], example: '' };
  if (!k.groups.length && parts.Q) k = parseQ(parts.Q);
  const o = parts.O ? parseEn(parts.O) : null;
  const m = parts.M ? parseEn(parts.M) : null;
  const phr = /\bph-v\b/.test((parts.M || '').split('\n')[0]);
  const order = phrase && phr ? [m, o] : [o, m];
  let senses = [];
  let phonetic = '';
  for (const t of ['L', 'C']) if (parts[t]) order.push(parseEn(parts[t]));
  for (const s of order) { if (s && s.senses.length && !senses.length) { senses = s.senses; phonetic = s.phonetic || ''; } }
  if (!senses.length) for (const t of ['A', 'D']) { if (parts[t] && !senses.length) senses = parseIdiom(parts[t]); }
  for (const s of senses) if (!s.example && k.example && senses[0] === s) s.example = k.example;
  const ko = k.groups.length ? { text: k.groups.map((g) => g.words.slice(0, 3).join(', ')).join(' · '), groups: k.groups } : null;
  if (!ko && !senses.length && !full.length) return null;
  return { label, ko, senses, phonetic, full };
}

const norm = (raw) => String(raw || '').toLowerCase().replace(/[’]/g, "'").replace(/[“”"]/g, '').replace(/^[^a-z0-9]+|[^a-z0-9.']+$/g, '').replace(/\s+/g, ' ').trim();
const SLOTS = ['something', 'somebody', 'someone', 'sth', 'sb', 'to do something'];

// Looks the word or phrase up in the dictionary file on this device (word forms like "looked" or "cats" go to the base word first).
export async function dictLookup(raw, opts = {}) {
  const meta = opts.meta || (await dictMeta());
  if (!meta) return null;
  const w = norm(raw);
  if (!w) return null;
  const phrase = /\s/.test(w);
  const tries = [];
  if (phrase) {
    tries.push(w);
    const first = w.split(' ')[0];
    const rest = w.slice(first.length);
    for (const b of baseForms(first)) tries.push(b + rest);
    tries.push(...phraseForms(w));
    for (const s of SLOTS) tries.push(`${w} ${s}`);
    for (const b of baseForms(first)) tries.push(`${b}${rest} something`);
  } else {
    tries.push(...candidates(w).slice(0, opts.exact ? 1 : 6));
  }
  let only = null;
  for (const key of [...new Set(tries)]) {
    const es = await findEntries(key, { meta, reader: opts.reader || dbBlock });
    if (!es.length) continue;
    const r = readEntry(es, phrase);
    if (!r) continue;
    const out = { ok: !!(r.ko || r.senses.length), lemma: key, word: key, phonetic: r.phonetic, audio: '', senses: r.senses, ko: r.ko, full: r.full, source: 'dict' };
    if (out.ok) return out;
    only = only || out;
  }
  return only;
}
