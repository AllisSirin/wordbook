import { inReview } from './srs.js';
import { shownWord } from './store.js';
import { irregularOf, phraseWords, candidates, baseForms } from './lemma.js';
import { normPos } from './pos.js';
import { EDGE_A, EDGE_B } from './text.js';

export function normalize(s) {
  return String(s).toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
}

export function makeCloze(sentence, forms) {
  if (!sentence) return null;
  for (const f of forms.filter(Boolean).sort((a, b) => b.length - a.length)) {
    const esc = f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`${EDGE_A}(${esc})${EDGE_B}`, 'i');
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
    const slots = [];
    for (const w of ws) {
      if (SLOT_GAP.has(w)) { sep = `\\s+(?:[\\w'’-]+\\s+){0,${4 + extra}}`; continue; }
      const part = SLOT_OWN.test(w) ? OWN : w === 'oneself' ? SELF : w === 'a' || w === 'an' ? 'an?' : `(?:${[...new Set([w, ...inflections(w), ...irregularOf(w)])].sort((a, b) => b.length - a.length).map(rx).join('|')})`;
      const own = SLOT_OWN.test(w) || w === 'oneself';
      src += (src ? sep || `\\s+(?:[\\w'’-]+\\s+){0,${extra}}` : '') + `(${part})`;
      g++;
      if (!own) blank.push(g);
      slots.push(own ? '' : w);
      sep = '';
    }
    const m = new RegExp(`(?<![\\w'’])${src}(?![\\w'’])`, 'id').exec(sentence);
    if (!m) continue;
    let text = sentence;
    for (const i of blank.slice().reverse()) { const [a, b] = m.indices[i]; text = text.slice(0, a) + '_____' + text.slice(b); }
    let fill = '';
    blank.forEach((i, k) => { fill += (k ? (/\S/.test(sentence.slice(m.indices[blank[k - 1]][1], m.indices[i][0])) ? ' … ' : ' ') : '') + sentence.slice(...m.indices[i]); });
    return { text, answer: m[0], fill, head: [slots.find(Boolean), sentence.slice(...m.indices[blank[0]])] };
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

const TAGS = ['s', 'ed', 'ing', 'er', 'est', 'ly'];

// One syllable ending consonant, vowel, consonant doubles its last letter (stop, stopped; big, bigger).
// dbl: a longer word known to double from how it was read (abet, abetted).
export function inflect(word, tag, dbl = false) {
  const w = String(word || '').toLowerCase();
  const cy = /[^aeiou]y$/.test(w);
  const doubles = (x) => dbl || /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(x);
  if (tag === 's') return /(s|x|z|ch|sh)$/.test(w) ? w + 'es' : cy ? w.slice(0, -1) + 'ies' : w + 's';
  if (tag === 'ed') return w.endsWith('e') ? w + 'd' : cy ? w.slice(0, -1) + 'ied' : doubles(w) ? w + w.slice(-1) + 'ed' : w + 'ed';
  if (tag === 'ing') return w.endsWith('ie') ? w.slice(0, -2) + 'ying' : /[^aeioy]e$/.test(w) ? w.slice(0, -1) + 'ing' : doubles(w) ? w + w.slice(-1) + 'ing' : w + 'ing';
  if (tag === 'er' || tag === 'est') return w.endsWith('e') ? w + tag.slice(1) : cy ? w.slice(0, -1) + 'i' + tag : doubles(w) ? w + w.slice(-1) + tag : w + tag;
  if (tag === 'ly') return cy ? w.slice(0, -1) + 'ily' : /[^aeiou]le$/.test(w) ? w.slice(0, -1) + 'y' : w.endsWith('ue') ? w.slice(0, -1) + 'ly' : w.endsWith('ic') ? w + 'ally' : w.endsWith('ll') ? w + 'y' : w + 'ly';
  return w;
}

// How a base word was changed in a sentence: '' as saved, a tag such as 'ed', or null when it cannot be told.
export function formTag(base, form) {
  const b = String(base || '').toLowerCase(), f = String(form || '').toLowerCase();
  if (b === f) return '';
  if (irregularOf(b).includes(f)) return /^(man|woman|child|foot|tooth)$/.test(b) ? 's' : 'ed';
  return TAGS.find((t) => inflect(b, t) === f) || ['ing', 'ed', 'est', 'er', 'ly', 's'].find((t) => f.length > t.length + 1 && f.endsWith(t)) || null;
}

const formsOf = (card) => [card.surface, card.word, ...inflections(card.word)];
const clozeOf = (text, card) => (/\s/.test(card.word) && phraseCloze(text, card.word)) || makeCloze(text, formsOf(card));

// Every sentence that can hold this word as a blank: the one you read, plus dictionary and AI examples.
export function sentencePool(card) {
  const own = [...(card.sentences || []).map((s) => s.text), card.sentence].filter(Boolean).map((text) => ({ text, src: 'own' }));
  const more = (card.examples || []).map((x) => (typeof x === 'string' ? { text: x, src: 'dict' } : x));
  const seen = new Set();
  // A sentence with "grimly" is not asked for "grim": the blank would want another word than the one saved.
  return [...own, ...more].filter((x) => {
    if (!x.text || seen.has(x.text) || !seen.add(x.text)) return false;
    const c = clozeOf(x.text, card);
    return c && (/\s/.test(card.word) || formTag(card.word, c.answer) !== 'ly');
  });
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

const isPhrase = (w) => /\s/.test(w.word);
const SLOT_WORD = (w) => SLOT_GAP.has(w) || SLOT_OWN.test(w) || w === 'oneself';

const NO_FORM = new Set(['daresay', 'beware']);
const SAME_PAST = new Set('bet bid burst cast cost cut fit hit hurt let put quit rid set shed shut slit split spread thrust upset'.split(' '));

// A word as the blank needs it: its own form from a sentence you read if there is one, else made by rule.
// An irregular verb in the past is left out rather than guessed (runned).
const readForms = (card) => [card.surface, ...sentencePool(card).map((x) => clozeOf(x.text, card).answer)].filter(Boolean).map((x) => x.toLowerCase());

// A word saved in -ly on purpose (grimly): its own word, and itself an -ly choice.
const lyBase = (w, common, pos = '') => /ly$/.test(w) && (normPos(pos) === 'adv.' || (!!common && [w.slice(0, -2), w.slice(0, -3) + 'y', w.slice(0, -1) + 'e', w.slice(0, -2) + 'e'].some((x) => x.length >= 3 && common.has(x) && inflect(x, 'ly') === w)));

function wordIn(w, tag, card, common) {
  if (!tag) return w;
  if (tag === 'ly' && lyBase(w, common, card && card.pos)) return w;
  const read = card ? readForms(card) : [];
  const own = read.find((x) => formTag(w, x) === tag);
  if (own) return own;
  // Saved as it was read ("yelped"): fits only a blank of that same form. The base must be a word: "shred" is not "shre" + d.
  const b = common && baseForms(w).find((x) => common.has(x) && formTag(x, w));
  if (b) return formTag(b, w) === tag ? w : null;
  if (tag === 's' && /^(man|woman|child|foot|tooth)$/.test(w)) return irregularOf(w)[0];
  if (NO_FORM.has(w) || (tag === 'ed' && (irregularOf(w).length || SAME_PAST.has(w)))) return null;
  // Plurals no rule gets right: footman (footmen), stomach (stomachs), nuptials (already plural), uncaring (not a noun).
  if (tag === 's' && (/man$|s$|ing$/.test(w) || (/[^t]ch$/.test(w) && !(card && normPos(card.pos) === 'v.')))) return null;
  // Already ending so (decreed, bring): it may be that form already, which no rule can tell.
  if (((tag === 'ed' || tag === 'ing' || tag === 'ly') && w.endsWith(tag)) || (card && normPos(card.pos) === 'v.' && /(ed|ing)$/.test(w))) return null;
  // More than one syllable takes "more": supremer, oafisher.
  if ((tag === 'er' || tag === 'est') && (w.replace(/e$/, '').match(/[aeiouy]+/g) || []).length > (w.endsWith('y') ? 2 : 1)) return null;
  const f = inflect(w, tag, read.some((x) => x.startsWith(w + w.slice(-1))));
  // Not every describing word takes -ly (ironclad, offhand, outermost): only a form found in the word list is used.
  return tag !== 'ly' || (common && common.has(f)) ? f : null;
}

// Real words in -ly from the word list, for a blank in -ly when your own words give too few.
const lyCache = new WeakMap();
function lyWords(common) {
  if (!lyCache.has(common)) {
    const out = [];
    for (const [w, r] of common) {
      if (!/^[a-z]{4,}ly$/.test(w) || /(east|west|north|south|fath|moth|sist|broth|eld|ord)erly$/.test(w)) continue;
      const stem = w.slice(0, -2);
      if ([stem, stem.replace(/i$/, 'y'), stem + 'e', w.slice(0, -1) + 'e'].some((x) => x.length >= 4 && common.has(x))) out.push([w, r]);
    }
    lyCache.set(common, out);
  }
  return lyCache.get(common);
}

// Only a verb takes -ed and -ing, only a describing word -ly: "proned" or "lording" would give the answer away.
// An idiom is left out: its first word may not be a verb at all ("shot to hell", "in the clear").
// A word saved as a noun but read as "thwarted" is a verb as well: the first meaning a dictionary gives is not the only one.
function fits(w, tag, cardPos) {
  const p = normPos(w.pos);
  if (isPhrase(w)) return !/^(ed|ing|s)$/.test(tag) || p === 'phr. v.' || p === 'v.';
  const asVerb = () => readForms(w).some((x) => /^(ed|ing)$/.test(formTag(w.word, x) || ''));
  if (tag === 'ed' || tag === 'ing') return p === 'v.' || asVerb();
  if (tag === 's') return cardPos === 'n.' || cardPos === 'v.' ? p === cardPos : p === 'n.' || p === 'v.';
  return (p === 'adj.' && !asVerb()) || (tag === 'ly' && /ly$/.test(w.word) && p !== 'n.' && p !== 'v.');
}

// "make oneself scarce" in the past is shown as the blanks are: "made … scarce".
function phraseIn(card, tag, common) {
  const out = [];
  let head = true;
  for (const w of phraseWords(card.word)) {
    if (SLOT_WORD(w)) { if (out.length && out.at(-1) !== '…') out.push('…'); continue; }
    const f = head ? wordIn(w, tag, null, common) : w;
    if (f === null) return null;
    out.push(f);
    head = false;
  }
  if (out.at(-1) === '…') out.pop();
  return out.join(' ');
}

// The choices of a blank in the form the sentence needs (the sentence says "hesitated", so does every choice),
// taken from words of the same part of speech and shape first so that the form gives nothing away.
function clozeOptions(card, all, c, rng, common) {
  const phrase = isPhrase(card);
  const tag = phrase ? (c.head ? formTag(...c.head) : null) : lyBase(card.word, common, card.pos) && normalize(c.answer) === card.word ? 'ly' : formTag(card.word, c.answer);
  const keepCase = /\p{Lu}/u.test(shownWord(card));
  const answer = phrase && c.fill ? (keepCase ? c.fill : c.fill.toLowerCase()) : tag ? (keepCase ? c.answer : c.answer.toLowerCase()) : shownWord(card);
  const pos = normPos(card.pos);
  const rank = (w) => (isPhrase(w) !== phrase ? 2 : 0) + (!pos || !normPos(w.pos) ? 0.5 : normPos(w.pos) === pos ? 0 : 1);
  const pool = shuffle(all.filter((w) => w.id !== card.id && w.lang === card.lang && inReview(w) && w.word && w.word !== card.word && (!tag || fits(w, tag, pos))), rng).sort((a, b) => rank(a) - rank(b));
  const seen = new Set([normalize(answer)]);
  const picked = [];
  for (const w of pool) {
    if (picked.length === 3) break;
    const f = !tag ? (phrase && isPhrase(w) ? phraseIn(w, '', common) : shownWord(w)) : isPhrase(w) ? phraseIn(w, tag, common) : wordIn(w.word, tag, w, common);
    if (f && !seen.has(normalize(f))) { seen.add(normalize(f)); picked.push(f); }
  }
  // Topped up with -ly words about as rare as the answer, so that none stands out as the common one.
  if (tag === 'ly' && picked.length < 3 && common) {
    const at = common.get(normalize(answer)) ?? common.size;
    const near = lyWords(common).filter(([w]) => !seen.has(w)).sort((a, b) => Math.abs(a[1] - at) - Math.abs(b[1] - at)).slice(0, 12);
    for (const [w] of shuffle(near, rng)) { if (picked.length === 3) break; seen.add(w); picked.push(w); }
  }
  // Too few in the blank's form: the saved forms, as before, rather than made-up words.
  if (picked.length < 3 && !phrase) {
    const opts = shuffle([card, ...pickDistractors(card, all, 'word', 3, rng)], rng);
    return { answer: shownWord(card), options: opts.map(shownWord) };
  }
  return { answer, options: shuffle([answer, ...picked], rng) };
}

export function availableTypes(card, all) {
  const types = [];
  const enough = pickDistractors(card, all, 'word', 3, () => 0).length >= 3;
  if (card.lang === 'en' && sentencePool(card).length) types.push('cloze');
  if (enough) types.push('def2word', 'word2def');
  types.push('typing');
  return types;
}

// common: the word list by how common each word is (word to rank), to tell real -ly words from made-up ones.
export function buildQuestion(card, all, type, rng = Math.random, common = null) {
  const types = availableTypes(card, all);
  const t = types.includes(type) ? type : types[0];
  if (t === 'cloze') {
    const pool = sentencePool(card);
    const fresh = pool.filter((x) => x.text !== card.lastSent);
    const pick = (fresh.length ? fresh : pool)[Math.floor(rng() * (fresh.length || pool.length))];
    const c = clozeOf(pick.text, card);
    const { answer, options } = clozeOptions(card, all, c, rng, common);
    return { type: t, prompt: c.text, hint: card.meaning, answer, accept: [card.word, c.answer, answer], options, sentence: pick.text, src: pick.src };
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

// Another word you saved, typed for this card's meaning: told apart, not counted wrong (glower for scowl).
export function savedOther(card, all, given) {
  const g = normalize(given);
  if (!g) return null;
  const forms = new Set([g, ...(card.lang === 'en' ? candidates(g) : [])]);
  const exactly = (w) => [w.word, w.surface].some((x) => x && normalize(x) === g);
  const same = (w) => [w.word, w.surface].some((x) => x && forms.has(normalize(x)));
  const other = (w) => w.id !== card.id && w.lang === card.lang && w.kind !== 'sent' && w.word;
  // "grimly" typed for grim is grimly if you saved it as a word of its own.
  const own = !exactly(card) && all.find((w) => other(w) && exactly(w));
  if (own) return own;
  if (same(card)) return null;
  return all.find((w) => other(w) && same(w)) || null;
}

// The first letters of every word, one more each time it is asked for: "g _ _ _ _ _", then "g l _ _ _ _".
export function hintOf(answer, n) {
  return String(answer).trim().split(/\s+/).map((w) => [...w].map((ch, i) => (i < n || !/\p{L}/u.test(ch) ? ch : '_')).join(' ')).join('   ');
}
// Another letter can be asked for until a word would be spelt out whole.
export const hintMore = (answer, n) => String(answer).split(/\s+/).some((w) => [...w].filter((ch) => /\p{L}/u.test(ch)).length > n + 1);

export function isCorrect(q, given) {
  const g = normalize(given);
  return q.accept.some((a) => normalize(a) === g);
}

export function pickType(card, all, rng = Math.random) {
  const types = availableTypes(card, all);
  return types[Math.floor(rng() * types.length)];
}
