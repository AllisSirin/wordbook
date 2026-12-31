import { baseForms, formOf } from './lemma.js';
import { tidyMeaning } from './pos.js';
import { normKey } from './text.js';

const skip = (w) => w.lang !== 'en' || w.kind === 'sent' || w.kind === 'ref';

// Forms that are nearly always a word of their own: "glasses" (안경) is not "glass" (유리). These are saved as they are, never folded into the base.
const OWN = new Set('glasses goods manners customs clothes savings earnings belongings surroundings spectacles premises odds remains quarters stairs troops outskirts congratulations'.split(' '));
// Forms that often have a meaning of their own but are also plain forms of the base ("works", "meeting"). They still fold on save; a pair with no meanings to compare is only marked to check.
const OFTEN_OWN = new Set('arms spirits means papers letters grounds forces works minutes looks terms damages contents directions arts brains colors colours feelings funds greens heights interests irons lines lights mines needs numbers orders pains parts regards relations resources rights sands seconds senses shades stocks times waters ways woods wings building painting meeting feeling being setting saving ending finding hearing reading writing timing training warning learning living opening heading lighting clothing housing funding used given'.split(' '));
const firstWord = (word) => String(word || '').toLowerCase().trim().split(/\s+/)[0];
export const hasOwnMeaning = (word) => OWN.has(firstWord(word));
const mayOwnMeaning = (word) => OWN.has(firstWord(word)) || OFTEN_OWN.has(firstWord(word));

// The spellings a saved word could have been saved under if it were in its base form: "looked" -> "look", "gave up" -> "give up".
export function baseSpellings(word) {
  const w = String(word || '').toLowerCase().trim();
  if (!w) return [];
  const [first, ...rest] = w.split(/\s+/);
  const tail = rest.length ? ' ' + rest.join(' ') : '';
  return baseForms(first).map((b) => b + tail);
}

// The saved word that `word` is another form of, if there is one. Forms with a meaning of their own only match themselves.
export function sameWordIn(word, words) {
  const w = String(word || '').toLowerCase().trim();
  const forms = hasOwnMeaning(w) ? [w] : [w, ...baseSpellings(w)];
  return words.find((x) => !skip(x) && forms.includes(x.word)) || null;
}

// The saved word a tapped word is shown as: itself, one saved from this very spelling ("grimly" kept as "grim"), or one it is a form of.
export function savedFor(word, words) {
  const w = String(word || '').toLowerCase().trim();
  const en = words.filter((x) => x.lang === 'en');
  return en.find((x) => x.word === w) || en.find((x) => x.kind !== 'sent' && normKey(x.surface || '') === normKey(w)) || en.find((x) => formOf(w, x.word)) || null;
}

// The pieces of a meaning, without part-of-speech labels: "n. 유리, 유리잔 / 안경" -> ["유리", "유리잔", "안경"].
const STOP = new Set(['the', 'a', 'an', 'to', 'of', 'or', 'and', 'in', 'on', 'for', 'with', 'be', 'is', 'that', 'something', 'someone', 'sth', 'sb']);
function pieces(meaning) {
  return tidyMeaning(meaning)
    .replace(/\b(n|v|adj|adv|prep|conj|pron|int|det|abbr|phr\. v)\.\s*/gi, ' ')
    .replace(/\bidiom\b/gi, ' ')
    .split(/[,;/·\n()\[\]~…]|\s-\s|\d+\./)
    .map((s) => s.replace(/[\s.'"!?]+/g, ' ').trim().toLowerCase())
    .filter(Boolean);
}
// The part of a Korean word that stays when it changes form: "보았다" and "보다" both start with "보".
const stem = (s) => s.replace(/\s+/g, '').replace(/(하다|했다|하는|한|되다|된|었다|았다|였다|다|들|의|을|를|은|는|이|가)$/, '');
const engWords = (s) => s.split(/[^a-z]+/).filter((x) => x.length >= 3 && !STOP.has(x));

// Whether two meanings share any sense. When either is empty there is nothing to compare, so the answer is unknown (null).
export function meaningsOverlap(a, b) {
  const pa = pieces(a), pb = pieces(b);
  if (!pa.length || !pb.length) return null;
  for (const x of pa) for (const y of pb) {
    if (/[\uac00-\ud7a3]/.test(x) && /[\uac00-\ud7a3]/.test(y)) {
      const sx = stem(x), sy = stem(y);
      if (sx && sy && (sx === sy || sx.startsWith(sy) || sy.startsWith(sx))) return true;
    } else {
      const ex = engWords(x), ey = new Set(engWords(y));
      if (ex.some((t) => ey.has(t))) return true;
    }
  }
  return false;
}

// Pairs of saved words that may be the same word in two forms. `keep` is the base form; `drop` is the inflected one.
// `differ` marks pairs that look like two different words (different meanings, or a form like "glasses" with its own meaning); joining them is left to the person.
// `ok` holds the pairs the person said are different words ("looked|look"); they are never shown again.
export const pairKey = (p) => `${p.drop.word}|${p.keep.word}`;
export function findDupes(words, ok = new Set()) {
  const pool = words.filter((w) => !skip(w));
  const by = new Map(pool.map((w) => [w.word, w]));
  const out = [];
  for (const d of pool) {
    for (const b of baseSpellings(d.word)) {
      const k = by.get(b);
      if (k && k.id !== d.id) { out.push({ keep: k, drop: d }); break; }
    }
  }
  const drops = new Set(out.map((p) => p.drop.id));
  return out
    .filter((p) => !drops.has(p.keep.id) && !ok.has(pairKey(p)))
    .map((p) => {
      const same = meaningsOverlap(p.drop.meaning, p.keep.meaning);
      return { ...p, differ: same === null ? mayOwnMeaning(p.drop.word) : !same };
    });
}

// The keys a meaning is compared by, each with the piece it came from: Korean pieces by their stem, so "기쁜" and "기쁜 마음" do not meet but "기쁘다" and "기쁘고" do.
const meaningKeys = (m) => pieces(m).map((p) => [/[\uac00-\ud7a3]/.test(p) ? stem(p) : p, p]).filter(([k]) => k.length >= 2);

// Saved words close in meaning to `w`: the ones in its list of synonyms first, then the ones sharing a meaning ("glad" and "happy" both 기쁜).
export function similarSaved(w, words, syns = []) {
  const own = new Set(meaningKeys(w.meaning).map(([k]) => k));
  const syn = new Set(syns.map((s) => String(s).toLowerCase()));
  const out = [];
  for (const x of words) {
    if (x.id === w.id || x.kind === 'sent' || x.pending || (x.lang === w.lang && x.word === w.word)) continue;
    const bySyn = x.lang === 'en' && x.kind !== 'ref' && syn.has(x.word);
    const shared = [...new Set(meaningKeys(x.meaning).filter(([k]) => own.has(k)).map(([, p]) => p))];
    if (bySyn || shared.length) out.push({ word: x, syn: bySyn, shared });
  }
  return out.sort((a, b) => b.syn - a.syn || b.shared.length - a.shared.length).slice(0, 8);
}
