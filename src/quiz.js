import { inReview } from './srs.js';
import { shownWord } from './store.js';
import { irregularOf, phraseWords } from './lemma.js';

export function normalize(s) {
  return String(s).toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
}

export function makeCloze(sentence, forms) {
  if (!sentence) return null;
  for (const f of forms.filter(Boolean).sort((a, b) => b.length - a.length)) {
    const esc = f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|[^A-Za-z])(${esc})(?![A-Za-z])`, 'i');
    const m = sentence.match(re);
    if (m) {
      const at = m.index + m[1].length;
      return { text: sentence.slice(0, at) + '_____' + sentence.slice(at + m[2].length), answer: m[2] };
    }
  }
  return null;
}

// A phrase in its dictionary form found in a sentence as written: the verb in any form, "someone" or "something" as any few
// words or none, "one's" as any owner, "oneself" as any -self, and up to two extra words in between ("put little stock in").
// The phrase's own words become blanks; the words that fill a slot stay.
const SLOT_GAP = new Set(['someone', 'somebody', 'something', 'sb', 'sth']);
const SLOT_OWN = /^(?:one's|someone's|somebody's|sb's|their)$/;
const OWN = "(?:my|your|his|her|its|our|their|one['’]s|[a-z]+['’]s)";
const SELF = '(?:myself|yourself|himself|herself|itself|ourselves|yourselves|themselves|oneself)';
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function phraseCloze(sentence, phrase) {
  const ws = phraseWords(phrase);
  if (!sentence || ws.length < 2 || ws.every((w) => SLOT_GAP.has(w))) return null;
  for (const extra of [0, 2]) {
    let src = '';
    let sep = '';
    const blank = [];
    let g = 0;
    for (const w of ws) {
      if (SLOT_GAP.has(w)) { sep = `\\s+(?:[\\w'’-]+\\s+){0,${4 + extra}}`; continue; }
      const part = SLOT_OWN.test(w) ? OWN : w === 'oneself' ? SELF : w === 'a' || w === 'an' ? 'an?' : `(?:${[...new Set([w, ...inflections(w), ...irregularOf(w)])].sort((a, b) => b.length - a.length).map(rx).join('|')})`;
      const own = SLOT_OWN.test(w) || w === 'oneself';
      src += (src ? sep || `\\s+(?:[\\w'’-]+\\s+){0,${extra}}` : '') + `(${part})`;
      g++;
      if (!own) blank.push(g);
      sep = '';
    }
    const m = new RegExp(`(?<![\\w'’])${src}(?![\\w'’])`, 'id').exec(sentence);
    if (!m) continue;
    let text = sentence;
    for (const i of blank.slice().reverse()) { const [a, b] = m.indices[i]; text = text.slice(0, a) + '_____' + text.slice(b); }
    return { text, answer: m[0] };
  }
  return null;
}

// Forms a word can take inside an example sentence (run: runs, running, ran...).
export function inflections(word) {
  const w = String(word || '').toLowerCase();
  if (!w || /\s/.test(w)) return [];
  const out = new Set([w, w + 's', w + 'es', w + 'ed', w + 'd', w + 'ing']);
  if (/[^aeiou]y$/.test(w)) { out.add(w.slice(0, -1) + 'ies'); out.add(w.slice(0, -1) + 'ied'); }
  if (w.endsWith('e')) out.add(w.slice(0, -1) + 'ing');
  if (/[^aeiou][aeiou][^aeiouwxy]$/.test(w)) { out.add(w + w.slice(-1) + 'ed'); out.add(w + w.slice(-1) + 'ing'); }
  if (/f$|fe$/.test(w)) out.add(w.replace(/fe?$/, 'ves'));
  return [...out];
}

const formsOf = (card) => [card.surface, card.word, ...inflections(card.word)];
const clozeOf = (text, card) => (/\s/.test(card.word) && phraseCloze(text, card.word)) || makeCloze(text, formsOf(card));

// Every sentence that can hold this word as a blank: the one you read, plus dictionary and AI examples.
export function sentencePool(card) {
  const own = [...(card.sentences || []).map((s) => s.text), card.sentence].filter(Boolean).map((text) => ({ text, src: 'own' }));
  const more = (card.examples || []).map((x) => (typeof x === 'string' ? { text: x, src: 'dict' } : x));
  const seen = new Set();
  return [...own, ...more].filter((x) => x.text && !seen.has(x.text) && seen.add(x.text) && clozeOf(x.text, card));
}

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickDistractors(card, all, key, n, rng) {
  const pool = all.filter((w) => w.id !== card.id && w.lang === card.lang && inReview(w) && w[key] && w[key] !== card[key]);
  const seen = new Set();
  const uniq = pool.filter((w) => (seen.has(w[key]) ? false : seen.add(w[key])));
  return shuffle(uniq, rng).slice(0, n);
}

export function availableTypes(card, all) {
  const types = [];
  const enough = pickDistractors(card, all, 'word', 3, () => 0).length >= 3;
  if (card.lang === 'en' && sentencePool(card).length) types.push('cloze');
  if (enough) types.push('def2word', 'word2def');
  types.push('typing');
  return types;
}

export function buildQuestion(card, all, type, rng = Math.random) {
  const types = availableTypes(card, all);
  const t = types.includes(type) ? type : types[0];
  if (t === 'cloze') {
    const pool = sentencePool(card);
    const fresh = pool.filter((x) => x.text !== card.lastSent);
    const pick = (fresh.length ? fresh : pool)[Math.floor(rng() * (fresh.length || pool.length))];
    const c = clozeOf(pick.text, card);
    const opts = shuffle([card, ...pickDistractors(card, all, 'word', 3, rng)], rng);
    return { type: t, prompt: c.text, hint: card.meaning, answer: shownWord(card), accept: [card.word, c.answer], options: opts.map(shownWord), sentence: pick.text, src: pick.src };
  }
  if (t === 'def2word') {
    const opts = shuffle([card, ...pickDistractors(card, all, 'word', 3, rng)], rng);
    return { type: t, prompt: card.meaning, answer: shownWord(card), accept: [card.word], options: opts.map(shownWord) };
  }
  if (t === 'word2def') {
    const opts = shuffle([card, ...pickDistractors(card, all, 'meaning', 3, rng)], rng);
    return { type: t, prompt: shownWord(card), answer: card.meaning, accept: [card.meaning], options: opts.map((o) => o.meaning) };
  }
  return { type: 'typing', prompt: card.meaning, answer: shownWord(card), accept: [card.word, card.surface].filter(Boolean), options: null };
}

export function isCorrect(q, given) {
  const g = normalize(given);
  return q.accept.some((a) => normalize(a) === g);
}

export function pickType(card, all, rng = Math.random) {
  const types = availableTypes(card, all);
  return types[Math.floor(rng() * types.length)];
}
