import { baseForms } from './lemma.js';

const skip = (w) => w.lang !== 'en' || w.kind === 'sent' || w.kind === 'ref';

// The spellings a saved word could have been saved under if it were in its base form: "looked" -> "look", "gave up" -> "give up".
export function baseSpellings(word) {
  const w = String(word || '').toLowerCase().trim();
  if (!w) return [];
  const [first, ...rest] = w.split(/\s+/);
  const tail = rest.length ? ' ' + rest.join(' ') : '';
  return baseForms(first).map((b) => b + tail);
}

// The saved word that `word` is another form of, if there is one.
export function sameWordIn(word, words) {
  const w = String(word || '').toLowerCase().trim();
  const forms = [w, ...baseSpellings(w)];
  return words.find((x) => !skip(x) && forms.includes(x.word)) || null;
}

// Pairs of saved words that are the same word in two forms. `keep` is the base form; `drop` is the inflected one.
export function findDupes(words) {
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
  return out.filter((p) => !drops.has(p.keep.id));
}
