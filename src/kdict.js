// A dictionary file the user brings to this device (an English-Korean dictionary plus English learner's dictionaries,
// trimmed on a computer into one file). It is kept in its own small database on the device, never synced or backed up.
// Looking a word up here needs no connection and sends nothing anywhere.
import { candidates, baseForms } from './lemma.js';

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

const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

// Reads the file one block at a time, so a big file never has to sit in memory whole.
export async function importDict(file, onProgress = () => {}) {
  if (!dictSupported()) throw new Error('unsupported');
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (String.fromCharCode(...head.slice(0, 4)) !== DICT_MAGIC) throw new Error('format');
  const hl = u32(head, 4);
  const info = JSON.parse(new TextDecoder().decode(await file.slice(8, 8 + hl).arrayBuffer()));
  if (!info || !Array.isArray(info.blocks) || !info.blocks.length) throw new Error('format');
  const base = 8 + hl;
  const d = await db();
  if (!d) throw new Error('unsupported');
  await removeDict();
  const total = info.blocks.length;
  for (let i = 0; i < total; i += 24) {
    const part = [];
    for (let j = i; j < Math.min(total, i + 24); j++) {
      const [, off, len] = info.blocks[j];
      part.push([j, await file.slice(base + off, base + off + len).arrayBuffer()]);
    }
    await tx(d, 'readwrite', (s) => { for (const [j, buf] of part) s.put(buf, 'b' + j); return null; });
    onProgress(Math.min(total, i + 24) / total);
  }
  const meta = { v: 1, n: info.n, size: file.size, at: Date.now(), blocks: info.blocks.map((b) => b[0]) };
  await tx(d, 'readwrite', (s) => s.put(meta, 'meta'));
  mem.meta = meta;
  return meta;
}

async function inflate(buf) {
  const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new TextDecoder().decode(await new Response(s).arrayBuffer());
}

async function loadBlock(i, reader) {
  if (mem.blocks.has(i)) return mem.blocks.get(i);
  const raw = await reader(i);
  if (!raw) return [];
  const rows = (await inflate(raw)).split('\x00').map((e) => { const k = e.indexOf('\x01'); return { label: e.slice(0, k), key: e.slice(0, k).toLowerCase().trim(), body: e.slice(k + 1) }; });
  mem.blocks.set(i, rows);
  if (mem.blocks.size > 6) mem.blocks.delete(mem.blocks.keys().next().value);
  return rows;
}

async function dbBlock(i) {
  const d = await db();
  return d ? tx(d, 'readonly', (s) => s.get('b' + i)) : null;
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
    for (const r of await loadBlock(i, reader)) {
      if (prefix ? r.key.startsWith(key + ' ') : r.key === key) out.push(r);
    }
  }
  return out;
}

// ---- reading one entry ----

const POS = { n: 'noun', v: 'verb', adj: 'adjective', adv: 'adverb', prep: 'preposition', conj: 'conjunction', pron: 'pronoun', int: 'interjection', exclam: 'interjection', det: 'determiner', abbr: 'abbreviation', 'ph-v': 'phrasal verb', phrase: 'phrase', idiom: 'idiom', modal: 'verb', auxiliary: 'verb', number: 'number', symbol: 'symbol', prefix: 'prefix', suffix: 'suffix' };
const POS_KO = { n: '명사', v: '동사', adj: '형용사', adv: '부사', prep: '전치사', conj: '접속사', pron: '대명사', int: '감탄사', det: '한정사', abbr: '약어' };

export function splitParts(body) {
  const out = {};
  let tag = '';
  let buf = [];
  const flush = () => { if (tag && !(tag in out)) out[tag] = buf.join('\n'); };
  for (const line of String(body).split('\n')) {
    const m = line.match(/^([KOMAD])\) ?(.*)$/);
    if (m) { flush(); tag = m[1]; buf = [m[2]]; } else buf.push(line);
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
  for (const e of entries) {
    label = label || e.label;
    for (const [t, v] of Object.entries(splitParts(e.body))) if (!(t in parts)) parts[t] = v;
  }
  const k = parts.K ? parseK(parts.K) : { groups: [], example: '' };
  const o = parts.O ? parseEn(parts.O) : null;
  const m = parts.M ? parseEn(parts.M) : null;
  const phr = /\bph-v\b/.test((parts.M || '').split('\n')[0]);
  const order = phrase && phr ? [m, o] : [o, m];
  let senses = [];
  let phonetic = '';
  for (const s of order) { if (s && s.senses.length && !senses.length) { senses = s.senses; phonetic = s.phonetic || ''; } }
  if (!senses.length) for (const t of ['A', 'D']) { if (parts[t] && !senses.length) senses = parseIdiom(parts[t]); }
  for (const s of senses) if (!s.example && k.example && senses[0] === s) s.example = k.example;
  const ko = k.groups.length ? { text: k.groups.map((g) => g.words.slice(0, 3).join(', ')).join(' · '), groups: k.groups } : null;
  if (!ko && !senses.length) return null;
  return { label, ko, senses, phonetic };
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
    for (const s of SLOTS) tries.push(`${w} ${s}`);
    for (const b of baseForms(first)) tries.push(`${b}${rest} something`);
  } else {
    tries.push(...candidates(w).slice(0, 6));
  }
  for (const key of [...new Set(tries)]) {
    const es = await findEntries(key, { meta, reader: opts.reader || dbBlock });
    if (!es.length) continue;
    const r = readEntry(es, phrase);
    if (r) return { ok: true, lemma: key, word: key, phonetic: r.phonetic, audio: '', senses: r.senses, ko: r.ko, source: 'dict' };
  }
  return null;
}
