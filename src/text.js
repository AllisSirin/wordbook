// Hyphens and apostrophes split words ("well-known", "Mary's"); only n't contractions stay whole ("don't").
const WORD = /[A-Za-z]*n['’]t(?![A-Za-z])|[A-Za-z]+/g;

export function tokenize(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(WORD)) {
    // the tail of "Mary's", "we'll", "I'm" is not a word of its own
    if (m[0].length <= 2 && /[A-Za-z]['’]$/.test(text.slice(Math.max(0, m.index - 2), m.index))) continue;
    if (m.index > last) out.push({ type: 'other', text: text.slice(last, m.index), start: last });
    out.push({ type: 'word', text: m[0], start: m.index });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: 'other', text: text.slice(last), start: last });
  return out;
}

const ABBR = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|e\.g|i\.e|U\.S|U\.K|a\.m|p\.m|No)\.$/;

export function sentenceRanges(text) {
  const ranges = [];
  let start = 0;
  let i = 0;
  const push = (end) => {
    let s = start;
    while (s < end && /\s/.test(text[s])) s++;
    if (end > s) ranges.push([s, end]);
  };
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\n' && text[i + 1] === '\n') {
      push(i);
      while (i < text.length && /\s/.test(text[i])) i++;
      start = i;
      continue;
    }
    if (/[.!?…]/.test(ch)) {
      let j = i + 1;
      while (j < text.length && /[.!?…"'”’)]/.test(text[j])) j++;
      // A sentence does not go on in lower case: "5 p.m. with" and "“Why?” she asked" stay one sentence.
      const next = /^[ \t]*\n?[ \t]*([a-z])/.exec(text.slice(j, j + 8));
      if ((j >= text.length || /\s/.test(text[j])) && !ABBR.test(text.slice(Math.max(0, i - 7), i + 1)) && !(next && text[i] !== '…' && !/\n\s*\n/.test(text.slice(j, j + 8)))) {
        push(j);
        start = j;
        i = j;
        continue;
      }
    }
    i++;
  }
  push(text.length);
  return ranges;
}

export function sentenceBounds(text, index) {
  const ranges = sentenceRanges(text);
  for (const [s, e] of ranges) if (index >= s && index < e) return [s, e];
  const prev = ranges.filter(([, e]) => e <= index).pop();
  return prev || [0, text.length];
}

export function sentenceAt(text, index) {
  const [s, e] = sentenceBounds(text, index);
  return text.slice(s, e).replace(/\s+/g, ' ').trim();
}

export function paragraphAt(text, index, max = 1800) {
  let s = text.lastIndexOf('\n\n', index);
  s = s < 0 ? 0 : s + 2;
  let e = text.indexOf('\n\n', index);
  if (e < 0) e = text.length;
  let para = text.slice(s, e);
  if (para.length > max) {
    const from = Math.max(0, index - s - Math.floor(max / 2));
    para = text.slice(s + from, s + from + max);
  }
  return para.replace(/\s+/g, ' ').trim();
}

// The sentences around a passage, for an AI that explains it: a few before, where the meaning is set up, and one or two after.
export function contextAround(text, start, end, before = 600, after = 300) {
  const a = sentenceBounds(text, Math.max(0, start - before))[0];
  const b = sentenceBounds(text, Math.max(0, Math.min(text.length - 1, end + after)))[1];
  return text.slice(Math.min(a, start), Math.max(b, end)).replace(/\s+/g, ' ').trim();
}

// Where a saved sentence, or a word inside it, is in a text. Saved sentences have their spaces joined, so any run of spaces matches.
export function locate(body, sentence, part = '') {
  const flex = (s) => s.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  let s = 0, len = body.length;
  if (sentence && sentence.trim()) {
    const m = new RegExp(flex(sentence)).exec(body) || new RegExp(flex(sentence), 'i').exec(body);
    if (!m) return null;
    s = m.index; len = m[0].length;
  }
  if (!part || !part.trim() || part.trim() === (sentence || '').trim()) return sentence ? { index: s, length: len, exact: true } : null;
  const m = new RegExp('(^|[^A-Za-z])(' + flex(part) + ')(?![A-Za-z])', 'i').exec(body.slice(s, s + len));
  if (!m) return sentence ? { index: s, length: len, exact: false } : null;
  return { index: s + m.index + m[1].length, length: m[2].length, exact: true };
}

export function isPassage(phrase) {
  const words = phrase.trim().split(/\s+/).length;
  return words >= 4 || phrase.length > 40;
}

export function wordCounts(text) {
  const map = new Map();
  for (const t of tokenize(text)) {
    if (t.type !== 'word') continue;
    const k = t.text.toLowerCase().replace(/’/g, "'");
    map.set(k, (map.get(k) || 0) + 1);
  }
  return map;
}

// Words of a text worth a look, picked the way Kindle's Word Wise picks its hints: the more common a word is in English,
// the more likely it is known. rank(word) is its place in a list of English words by frequency (Infinity when it is not
// in it); the `hide` most common are left out and the rest come rarest first. A word with a capital everywhere except
// at the start of a sentence is listed apart as a name.
// The frequency list has no "hadn't", so it counts as "had".
const NOT_HEAD = { "can't": 'can', "won't": 'will', "shan't": 'shall', "ain't": 'am' };
const notHead = (k) => NOT_HEAD[k] || (k.endsWith("n't") ? k.slice(0, -3) : '');
export function unknownWords(text, { rank, skip = () => false, hide = 10000, max = 60 }) {
  const seen = new Map();
  let starts = true;
  for (const t of tokenize(text)) {
    if (t.type !== 'word') { if (t.start > 0) starts = /([.!?…:]['"’”)\]]*\s|\n)['"‘“(\[\s]*$/.test(t.text); continue; }
    const k = t.text.toLowerCase().replace(/’/g, "'");
    const e = seen.get(k) || { n: 0, low: 0, cap: 0 };
    e.n++;
    if (t.text[0] !== t.text[0].toUpperCase()) e.low++;
    else if (!starts) e.cap++;
    seen.set(k, e);
    starts = false;
  }
  const words = [], names = [];
  for (const [k, e] of seen) {
    const head = notHead(k);
    if (k.length < 3 || skip(k) || (head && skip(head))) continue;
    const r = head ? Math.min(rank(k), rank(head)) : rank(k);
    if (r < hide) continue;
    (e.low === 0 && e.cap > 0 ? names : words).push({ word: k, n: e.n, r });
  }
  words.sort((a, b) => b.r - a.r || b.n - a.n || a.word.localeCompare(b.word));
  names.sort((a, b) => b.n - a.n || a.word.localeCompare(b.word));
  return { words: words.slice(0, max), names: names.slice(0, max) };
}

export function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// The words of a text as the reader splits them, in the form saved words are compared in: "Mary’s" -> "mary", "o’clock" -> "o", "clock".
export function unitsOf(s) {
  return tokenize(String(s || '')).filter((t) => t.type === 'word').flatMap((t) => normKey(t.text).split(' ')).filter(Boolean);
}

export function normKey(s) {
  return String(s).toLowerCase().replace(/[’]/g, "'").replace(/[\u2010-\u2012-]/g, ' ').replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// An English word or phrase typed in the look-up box: Latin letters and no Korean.
export function isEnglishEntry(s) {
  const t = String(s || '').trim();
  return /[A-Za-z]/.test(t) && !/[\u1100-\u11ff\u3131-\u318e\uac00-\ud7a3]/.test(t) && /^[A-Za-z][A-Za-z0-9\s'’.\-]*$/.test(t);
}

export function canBePhrase(text) {
  const t = text.trim();
  return t.split(/\s+/).length <= 8 && t.length <= 80;
}

const NAME_JOIN = new Set(['of', 'de', 'di', 'da', 'del', 'della', 'la', 'le', 'van', 'von', 'der', 'den', 'du', 'des', 'and', '&']);
const COMMON_START = new Set('the a an and but or so then there here this that these those he she it they we you i his her its their our my your in on at to for from with when while after before as if because however also now one some all what who how why where which'.split(' '));
const isCap = (w) => /^[A-Z]/.test(w);

// When a capitalised word is tapped, widen it to the whole name around it: "San Pellegrino", "Bank of America".
// A capitalised word that only starts the sentence is not treated as part of a name.
export function nameSpan(text, start, len) {
  const toks = tokenize(text).filter((t) => t.type === 'word');
  const i = toks.findIndex((t) => t.start === start);
  if (i < 0 || !isCap(toks[i].text)) return { start, text: text.slice(start, start + len) };
  const sentStart = (t) => /(^|[.!?…]["”’')\]]*\s+|\n\s*)$/.test(text.slice(0, t.start)) || t.start === 0;
  const gap = (a, b) => text.slice(a.start + a.text.length, b.start);
  const sameLine = (g) => /^ {1,2}$/.test(g);
  const nameWord = (t) => isCap(t.text) && !(sentStart(t) && COMMON_START.has(t.text.toLowerCase()));
  if (!nameWord(toks[i])) return { start, text: text.slice(start, start + len) };
  let a = i;
  let b = i;
  for (;;) {
    const p = toks[a - 1];
    if (p && sameLine(gap(p, toks[a])) && nameWord(p) && !sentStart(toks[a])) { a--; continue; }
    const pp = toks[a - 2];
    if (p && pp && NAME_JOIN.has(p.text.toLowerCase()) && sameLine(gap(p, toks[a])) && sameLine(gap(pp, p)) && nameWord(pp) && !sentStart(toks[a])) { a -= 2; continue; }
    break;
  }
  for (;;) {
    const n = toks[b + 1];
    if (n && sameLine(gap(toks[b], n)) && isCap(n.text) && !sentStart(n)) { b++; continue; }
    const nn = toks[b + 2];
    if (n && nn && NAME_JOIN.has(n.text.toLowerCase()) && sameLine(gap(toks[b], n)) && sameLine(gap(n, nn)) && isCap(nn.text) && !sentStart(nn)) { b += 2; continue; }
    break;
  }
  const s = toks[a].start;
  const e = toks[b].start + toks[b].text.length;
  return { start: s, text: text.slice(s, e) };
}

// The percent is how far the last line seen has reached; older saves only knew the top line, so that stands in for them.
// Only a mark says read: it is put on when the last line shows and taken off when you leave it in the middle.
// A text from the list carries its length; an opened one, a new one or one from before 0.136.0 carries its body.
export const lenOf = (t) => (typeof t.body === 'string' ? t.body.length : t.len || 0);
export function readProgress(rd, t) {
  const seen = rd.seen && rd.seen[t.id] != null ? rd.seen[t.id] : (rd.pos && rd.pos[t.id]) || 0;
  const done = !!(rd.done && rd.done[t.id]);
  return { pct: done ? 100 : Math.min(99, Math.round((seen / Math.max(1, lenOf(t))) * 100)), state: done ? 'done' : seen > 0 ? 'reading' : 'new' };
}

// Chapter titles say their order only when they are one label and a number ("CHAPTER 1", "Part 2", "3").
// Dates and names ("4th December", "Acknowledgments") do not, so a book like that keeps the order its chapters were added.
export function numberedTitles(titles) {
  const parts = titles.map((t) => String(t).trim().toLowerCase().match(/^(\D*?)\s*(\d+)\s*(.*)$/));
  if (titles.length < 2 || parts.some((m) => !m)) return false;
  const label = parts[0][1];
  return parts.every((m) => m[1] === label && (label || !/[a-z]/.test(m[3])));
}

// Ids start with the time the text was made; older ones that do not fall back to the last edit.
export function addedAt(t) {
  const n = parseInt(String(t.id).slice(0, 8), 36);
  return n > 1e12 && n < 4e12 ? n : t.updatedAt || 0;
}

// The order a book's chapters are read in: by number when the titles are numbered, otherwise the order they were added.
export function chapterOrder(texts) {
  return numberedTitles(texts.map((t) => t.title))
    ? texts.slice().sort((x, y) => x.title.localeCompare(y.title, undefined, { numeric: true }))
    : texts.slice().sort((x, y) => addedAt(x) - addedAt(y));
}

// A text outside a book has no chapters either side.
export function nearChapters(texts, t) {
  if (!t.book) return { prev: null, next: null };
  const list = chapterOrder(texts.filter((x) => x.book === t.book));
  const i = list.findIndex((x) => x.id === t.id);
  return { prev: list[i - 1] || null, next: list[i + 1] || null };
}

// Not finished is every text without the read mark: the ones not started and the ones left halfway.
export function shownBy(rd, t, show) {
  const st = readProgress(rd, t).state;
  return show === 'all' || (show === 'notdone' ? st !== 'done' : st === show);
}

// Read texts sink below the rest of their book; each part keeps the order it came in.
export function readLast(rd, texts) {
  const done = (t) => (readProgress(rd, t).state === 'done' ? 1 : 0);
  return texts.slice().sort((x, y) => done(x) - done(y));
}

// Marks made before 0.120.0 stayed on whatever was read afterwards. A mark without a last line seen is lifted when more than
// a phone screen is left after the place kept; a text short enough to fit one screen whole keeps it. A mark with its time
// (0.118.0 on) is lifted only when the place was kept again after it: left where it was made, the last line was showing.
export const LEFT_AFTER_WRONG_READ = 700;
export const FITS_A_SCREEN = 1500;
export function wrongReads(rd, texts) {
  const movedSince = (id) => rd.done[id] === true || ((rd.at && rd.at[id]) || 0) - rd.done[id] > 2000;
  return texts.filter((t) => rd.done && rd.done[t.id] && !(rd.seen && rd.seen[t.id] != null) && movedSince(t.id) && lenOf(t) > FITS_A_SCREEN && lenOf(t) - ((rd.pos && rd.pos[t.id]) || 0) > LEFT_AFTER_WRONG_READ).map((t) => t.id);
}
