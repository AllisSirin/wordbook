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

// Every sentence that can hold this word as a blank: the one you read, plus dictionary and AI examples.
export function sentencePool(card) {
  const own = [...(card.sentences || []).map((s) => s.text), card.sentence].filter(Boolean).map((text) => ({ text, src: 'own' }));
  const more = (card.examples || []).map((x) => (typeof x === 'string' ? { text: x, src: 'dict' } : x));
  const seen = new Set();
  return [...own, ...more].filter((x) => x.text && !seen.has(x.text) && seen.add(x.text) && makeCloze(x.text, formsOf(card)));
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
  const pool = all.filter((w) => w.id !== card.id && w.lang === card.lang && w[key] && w[key] !== card[key]);
  const seen = new Set();
  const uniq = pool.filter((w) => (seen.has(w[key]) ? false : seen.add(w[key])));
  return shuffle(uniq, rng).slice(0, n);
}

export function shortMeaning(m) {
  const s = String(m || '').trim();
  return s.length > 90 ? s.slice(0, 88).trimEnd() + '…' : s;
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
    const c = makeCloze(pick.text, formsOf(card));
    const opts = shuffle([card, ...pickDistractors(card, all, 'word', 3, rng)], rng);
    return { type: t, prompt: c.text, hint: shortMeaning(card.meaning), answer: card.word, accept: [card.word, c.answer], options: opts.map((o) => o.word), sentence: pick.text, src: pick.src };
  }
  if (t === 'def2word') {
    const opts = shuffle([card, ...pickDistractors(card, all, 'word', 3, rng)], rng);
    return { type: t, prompt: shortMeaning(card.meaning), answer: card.word, accept: [card.word], options: opts.map((o) => o.word) };
  }
  if (t === 'word2def') {
    const opts = shuffle([card, ...pickDistractors(card, all, 'meaning', 3, rng)], rng);
    return { type: t, prompt: card.word, answer: shortMeaning(card.meaning), accept: [shortMeaning(card.meaning)], options: opts.map((o) => shortMeaning(o.meaning)) };
  }
  return { type: 'typing', prompt: shortMeaning(card.meaning), answer: card.word, accept: [card.word, card.surface].filter(Boolean), options: null };
}

export function isCorrect(q, given) {
  const g = normalize(given);
  return q.accept.some((a) => normalize(a) === g);
}

export function pickType(card, all, rng = Math.random) {
  const types = availableTypes(card, all);
  return types[Math.floor(rng() * types.length)];
}
