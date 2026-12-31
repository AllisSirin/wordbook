// Hyphens and apostrophes split words ("well-known", "Mary's"); only n't contractions stay whole ("don't").
// Accented letters and combining marks belong to their word ("fiancé", "oíche").
const LAT = 'A-Za-z\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u024f\\u1e00-\\u1eff';
const MARK = '\\u0300-\\u036f';
// A number is a word too, with what is written onto it: "1,000", "5:30", "$5", "50%", "21st", "1980s", "5pm".
// Digits after letters stay apart: in a pasted book they are often a footnote's ("house12").
const NUM = `[$£€¥]?\\d+(?:[.,:/]\\d+)*(?:%|(?:[a-z]{1,2}|D)(?![${LAT}]))?`;
const WORD = new RegExp(`[${LAT}${MARK}]*n['’]t(?![${LAT}])|[${LAT}][${LAT}${MARK}]*|${NUM}`, 'g');
const TAIL = new RegExp(`[${LAT}${MARK}\\d]['’]$`);
// Around a word looked for in a text: it is not part of a longer word, nor a number part of a longer number.
export const EDGE_A = '(^|[^A-Za-z])(?<!\\d(?=\\d))';
export const EDGE_B = '(?![A-Za-z])(?!(?<=\\d)\\d)';

export function tokenize(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(WORD)) {
    // the tail of "Mary's", "we'll", "I'm" is not a word of its own
    if (m[0].length <= 2 && TAIL.test(text.slice(Math.max(0, m.index - 2), m.index))) continue;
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
  const m = new RegExp(EDGE_A + '(' + flex(part) + ')' + EDGE_B, 'i').exec(body.slice(s, s + len));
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

export function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// The words of a text as the reader splits them, in the form saved words are compared in: "Mary’s" -> "mary", "o’clock" -> "o", "clock".
export function unitsOf(s) {
  return tokenize(String(s || '')).filter((t) => t.type === 'word').flatMap((t) => normKey(t.text).split(' ')).filter(Boolean);
}

// A whole sentence picked by hand comes without its last period; it is still the sentence, not a part of it.
export const sameWords = (a, b) => a === b || (unitsOf(a).length > 0 && unitsOf(a).join(' ') === unitsOf(b).join(' '));

// Where saved sentences are in a text, as ranges of its units ({ u, i }: a unit and the token it is from), each followed by its
// stuck parts. A sentence counts only as a whole one: "I know." is not the start of "I know him.". A stuck part counts only
// inside its own sentence.
export function sentenceMarks(tokens, units, sents) {
  const out = [];
  const gap = (i) => (tokens[i] && tokens[i].type !== 'word' ? tokens[i].text : '');
  const at = (u, k) => u.every((x, j) => units[k + j].u === x);
  for (const s of sents) {
    const n = s.u.length;
    if (!n) continue;
    for (let k = 0; k + n <= units.length; k++) {
      if (!at(s.u, k)) continue;
      const a = units[k].i, b = units[k + n - 1].i;
      if (s.starts && a > 1 && !/[.!?…]|\n\n/.test(gap(a - 1))) continue;
      if (s.ends && b < tokens.length - 1 && !/[.!?…]/.test(gap(b + 1))) continue;
      out.push({ kind: 'sent', from: k, to: k + n });
      for (const p of s.parts) for (let j = k; p.length && j + p.length <= k + n; j++) if (at(p, j)) out.push({ kind: 'foc', from: j, to: j + p.length });
    }
  }
  return out;
}

// A sentence cut short in the editor may start or end anywhere.
export function sentenceMark(surface, focus) {
  const s = String(surface || '').trim();
  return { u: unitsOf(s), parts: (focus || []).filter((f) => !sameWords(f, s)).map(unitsOf), starts: /^[^a-z]*[A-Z]/.test(s), ends: /[.!?…][^A-Za-z]*$/.test(s) };
}

export function normKey(s) {
  return String(s).toLowerCase().replace(/[’]/g, "'").replace(/[\u2010-\u2012-]/g, ' ').replace(/[^a-z0-9$£€¥%' ]+/g, ' ').replace(/\s+/g, ' ').trim();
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
const isCap = (w) => /^\p{Lu}/u.test(w);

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

// The first line of a paste is a title only when it reads like a heading: short, no closing punctuation or opening quote,
// with text after it. A next line starting in lower case is the same sentence wrapped, so that first line is not one.
export function splitTitle(raw) {
  const m = String(raw).match(/^\s*([^\r\n]+)\r?\n\s*(\S[\s\S]*)$/);
  if (!m) return null;
  const title = m[1].trim();
  if (title.length > 60 || /^["'“‘«]/.test(title) || /[.,!?;:…—–]["'”’»)\]]*$/.test(title) || /^\p{Ll}/u.test(m[2])) return null;
  return { title, body: m[2] };
}

// "Chapter 12" is followed by "Chapter 13"; other titles say nothing about the next one. Three digits keep years out.
export function nextTitle(texts, book) {
  if (!book) return '';
  const last = chapterOrder(texts.filter((x) => x.book === book)).pop();
  const m = last && last.title.trim().match(/^((?:chapter|ch\.?|part)\s*|)(\d{1,3})$/i);
  return m ? m[1] + (Number(m[2]) + 1) : '';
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
