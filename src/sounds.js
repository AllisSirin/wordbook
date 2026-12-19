// Sound practice: phonetic symbols drilled through the user's own saved words.
// Device voices cannot say a lone symbol, so every sound is heard through a word that has it.
import { shownWord } from './store.js';

export const VOWELS = ['iː', 'ɪ', 'æ', 'ɛ', 'ə', 'ʌ', 'ɑ', 'ɔ', 'ʊ', 'uː', 'eɪ', 'aɪ', 'oʊ', 'aʊ', 'ɔɪ'];
// p b t d k g and the like read as written, so they are left out of the table.
export const CONSONANTS = ['θ', 'ð', 'ʃ', 'ʒ', 'tʃ', 'dʒ', 'ŋ', 'j', 'ɹ', 'ɾ'];

export const PAIRS = [
  { a: 'æ', b: 'ɛ', ex: ['b|æ|d', 'b|ɛ|d'] },
  { a: 'ɪ', b: 'iː', ex: ['sh|ɪ|p', 'sh|iː|p'] },
  { a: 'ʌ', b: 'ɑ', ex: ['c|ʌ|t', 'c|ɑ|t'] },
  { a: 'θ', b: 'ð', ex: ['|θ|in', '|ð|en'] },
  { a: 'ɹ', b: 'l', label: 'r · l', ex: ['|r|ight', '|l|ight'] },
];

export const TIPS = {
  'iː': '길게 「이-」. 입꼬리를 옆으로 당깁니다. see, sheep 의 모음.',
  'ɪ': '「이」와 「에」 사이를 짧게, 힘을 빼고 냅니다. sit, ship 의 모음.',
  'æ': '한국어 「애」보다 입을 위아래로 크게 벌립니다. bad, cat 의 모음.',
  'ɛ': '한국어 「에」에 가깝습니다. æ 보다 입을 덜 벌립니다. bed, red 의 모음.',
  'ə': '힘을 뺀 짧은 「어」. 강세가 없는 자리에 옵니다. about, sofa 의 모음.',
  'ʌ': '짧고 힘 있는 「어」. 입을 조금 벌립니다. cut, cup 의 모음.',
  'ɑ': '입을 크게 벌린 「아」. 혀를 낮게 둡니다. father, hot(미국) 의 모음.',
  'ɔ': '입술을 둥글게 한 「오」와 「어」 사이. law, thought 의 모음.',
  'ʊ': '짧고 힘을 뺀 「우」. 입술은 조금만 둥글게 합니다. book, put 의 모음.',
  'uː': '길게 「우-」. 입술을 둥글게 내밉니다. food, blue 의 모음.',
  'eɪ': '「에이」. 앞을 세게, 뒤를 약하게. day, name 의 모음.',
  'aɪ': '「아이」. 앞을 세게, 뒤를 약하게. time, my 의 모음.',
  'oʊ': '「오우」. 「오」 하나로 끝내지 않습니다. go, home 의 모음.',
  'aʊ': '「아우」. 앞을 세게, 뒤를 약하게. now, house 의 모음.',
  'ɔɪ': '「오이」. 앞을 세게, 뒤를 약하게. boy, coin 의 모음.',
  'θ': '혀끝을 윗니에 살짝 대고 바람만 냅니다. 「쓰」가 아닙니다. thin, think.',
  'ð': 'θ 와 같은 자리에서 목을 울립니다. 「드」가 아닙니다. this, then.',
  'ʃ': '입술을 내밀고 「쉬」. she, ship.',
  'ʒ': 'ʃ 에 목소리를 얹습니다. measure, vision.',
  'tʃ': '입술을 내밀고 「취」. chair, watch.',
  'dʒ': '입술을 내밀고 「쥐」. job, age.',
  'ŋ': '받침 「ㅇ」. 뒤에 「ㄱ」 소리를 붙이지 않습니다. sing, long.',
  'j': '「이」로 시작하는 반모음. yes, use.',
  'ɹ': '혀끝을 어디에도 닿지 않게 뒤로 말아 올립니다. right, red.',
  'ɾ': '미국식에서 모음 사이 t, d 가 「ㄹ」처럼 한 번 튕깁니다. water, city.',
  'l': '혀끝을 윗잇몸에 붙인 채 냅니다. light, feel.',
};

// Dictionaries write the same sound several ways (UK e for ɛ, əʊ for oʊ, r for ɹ, ɡ for g...): fold them to one key.
const LONG = ['tʃ', 'dʒ', 'eɪ', 'aɪ', 'oʊ', 'əʊ', 'aʊ', 'ɔɪ', 'iː', 'uː', 'ɑː', 'ɔː', 'ɜː', 'ɝ', 'ɚ'];
const FOLD = { 'əʊ': 'oʊ', 'ɑː': 'ɑ', 'ɒ': 'ɑ', 'ɔː': 'ɔ', e: 'ɛ', i: 'iː', u: 'uː', o: 'oʊ', r: 'ɹ', 'ɫ': 'l', 'ɡ': 'g', 'ᵻ': 'ɪ', 'ɨ': 'ɪ', 'ɐ': 'ʌ', 'ɚ': 'ə', 'ɝ': 'ɜː' };
const SKIP = /[\/\[\]ˈˌ.‿()\s\u0300-\u036f\u0361\u035c-]/;

const firstForm = (ipa) => String(ipa || '').split(/[,;]|\s+or\s+/)[0];

// Pieces keep the written characters, so a symbol can be marked in the IPA as the dictionary wrote it.
export function ipaPieces(ipa) {
  const s = firstForm(ipa).normalize('NFC');
  const out = [];
  for (let i = 0; i < s.length; ) {
    if (SKIP.test(s[i])) { out.push({ t: s[i], s: null }); i++; continue; }
    const tie = /[\u0361\u035c]/.test(s[i + 1] || '');
    const two = LONG.find((x) => (tie ? s[i] + s.slice(i + 2) : s.slice(i)).startsWith(x));
    const key = two || s[i];
    const t = tie && two ? s.slice(i, i + 3) : key;
    out.push({ t, s: FOLD[key] || key });
    i += t.length;
  }
  return out;
}

export const symbolsOf = (ipa) => [...new Set(ipaPieces(ipa).map((p) => p.s).filter(Boolean))];

export function markIpa(ipa, sym, esc) {
  return ipaPieces(ipa).map((p) => (p.s === sym ? `<em>${esc(p.t)}</em>` : esc(p.t))).join('');
}

const practicable = (w) => w.lang === 'en' && w.kind !== 'ref' && w.kind !== 'sent' && !w.pending && !!w.phonetic && symbolsOf(w.phonetic).length > 0;
const listed = (w) => w.lang === 'en' && w.kind !== 'sent' && !!w.phonetic;

export function soundIndex(words) {
  const by = {};
  const list = words.filter(listed);
  for (const w of list) for (const s of symbolsOf(w.phonetic)) (by[s] = by[s] || []).push(w);
  return { count: list.length, by };
}

export const isWeak = (st) => !!st && st.n >= 3 && st.bad / st.n >= 0.3;

export function topConfusion(st) {
  const e = Object.entries((st && st.as) || {}).sort((a, b) => b[1] - a[1])[0];
  return e ? e[0] : '';
}

export const pairOf = (sym) => PAIRS.find((p) => p.a === sym || p.b === sym) || null;

function bigrams(s) {
  const a = new Set();
  for (let i = 0; i < s.length - 1; i++) a.add(s.slice(i, i + 2));
  return a;
}
export function spellLike(a, b) {
  a = a.toLowerCase(); b = b.toLowerCase();
  let pre = 0;
  while (pre < a.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const x = bigrams(a), y = bigrams(b);
  let common = 0;
  for (const g of x) if (y.has(g)) common++;
  return pre * 2 + suf + common - Math.abs(a.length - b.length) * 0.5;
}

// Two words that differ only in this pair's sound make the best side-by-side listen.
export function pairWords(words, a, b, n = 2) {
  const A = words.filter(listed).filter((w) => symbolsOf(w.phonetic).includes(a));
  const B = words.filter(listed).filter((w) => symbolsOf(w.phonetic).includes(b));
  const key = (w, from) => ipaPieces(w.phonetic).filter((p) => p.s).map((p) => (p.s === from ? '*' : p.s)).join(' ');
  const out = [];
  for (const x of A) for (const y of B) {
    if (x.id === y.id || x.word.toLowerCase() === y.word.toLowerCase()) continue;
    const minimal = key(x, a) === key(y, b);
    out.push({ x, y, score: (minimal ? 100 : 0) + spellLike(x.word, y.word) });
  }
  out.sort((p, q) => q.score - p.score);
  const used = new Set();
  const picked = out.filter((p) => !used.has(p.x.id) && !used.has(p.y.id) && used.add(p.x.id) && used.add(p.y.id));
  // Without a true minimal pair, one lookalike is enough: more of them only add noise.
  return picked.slice(0, picked.length && picked[0].score >= 100 ? n : 1).filter((p, i) => i === 0 || p.score >= 100);
}

// The spelling with the letters for the sound blanked out (b_d), or '' when the letters cannot be told apart.
export function blankFor(word, sym) {
  const w = word.toLowerCase();
  if (!/^[a-z]+$/.test(w)) return '';
  const only = (re) => { const m = w.match(re); return m && m.length === 1 ? w.replace(re, '_') : ''; };
  if (sym === 'θ' || sym === 'ð') return only(/th/g);
  if (sym === 'ɹ' || sym === 'l') return only(/[rl]+/g);
  if (VOWELS.includes(sym)) {
    const groups = [...w.matchAll(/[aeiou]+|(?<=.)y(?![aeiou])/g)];
    const real = groups.length > 1 && /[^aeiou]e$/.test(w) && groups[groups.length - 1].index === w.length - 1 ? groups.slice(0, -1) : groups;
    if (real.length !== 1) return '';
    const g = real[0];
    return w.slice(0, g.index) + '_' + w.slice(g.index + g[0].length);
  }
  return '';
}

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function ipaQuestion(w, pool, rng) {
  const lw = w.word.toLowerCase();
  const others = pool.filter((x) => x.id !== w.id && x.word.toLowerCase() !== lw && x.phonetic !== w.phonetic);
  if (others.length < 3) return null;
  const seen = new Set();
  const near = shuffle(others, rng)
    .map((x) => ({ x, s: spellLike(w.word, x.word) }))
    .sort((a, b) => b.s - a.s)
    .filter(({ x }) => !seen.has(x.word.toLowerCase()) && seen.add(x.word.toLowerCase()))
    .slice(0, 3)
    .map(({ x }) => x);
  const opts = shuffle([w, ...near], rng);
  return { type: 'ipa', id: w.id, word: shownWord(w), ipa: w.phonetic, options: opts.map((x) => ({ id: x.id, word: shownWord(x), ipa: x.phonetic })), answer: opts.indexOf(w) };
}

function pairQuestion(w, pair, rng) {
  const syms = symbolsOf(w.phonetic);
  const sym = syms.includes(pair.a) ? pair.a : pair.b;
  const other = sym === pair.a ? pair.b : pair.a;
  const options = shuffle([sym, other], rng);
  return { type: 'pair', id: w.id, word: shownWord(w), ipa: w.phonetic, sym, other, options, answer: options.indexOf(sym), blank: blankFor(w.word, sym) };
}

const pairsIn = (w) => { const s = symbolsOf(w.phonetic); return PAIRS.filter((p) => s.includes(p.a) !== s.includes(p.b)); };

// Words with sounds you often miss come first; with `focus` only that pair's words are drilled.
export function buildRound(words, { limit = 12, stats = {}, focus = null, listen = true, rng = Math.random } = {}) {
  const pool = words.filter(practicable);
  const rate = (s) => { const st = stats[s]; return st && st.n ? st.bad / st.n : 0; };
  const has = (w, s) => symbolsOf(w.phonetic).includes(s);
  const cand = focus ? pool.filter((w) => has(w, focus.a) || has(w, focus.b)) : pool;
  const ranked = shuffle(cand, rng)
    .map((w) => ({ w, r: Math.max(0, ...symbolsOf(w.phonetic).map(rate)) + rng() * 0.3 }))
    .sort((a, b) => b.r - a.r)
    .map((x) => x.w);
  const out = [];
  for (const w of ranked) {
    if (out.length >= limit) break;
    const ps = focus ? pairsIn(w).filter((p) => p.a === focus.a) : pairsIn(w);
    const weakPair = ps.find((p) => isWeak(stats[p.a]) || isWeak(stats[p.b]));
    const q = listen && ps.length && (focus || weakPair || rng() < 0.5) ? pairQuestion(w, weakPair || ps[Math.floor(rng() * ps.length)], rng) : ipaQuestion(w, pool, rng);
    if (q) out.push(q);
  }
  return out;
}

const bump = (stats, s, bad, as) => {
  const st = (stats[s] = { n: 0, bad: 0, as: {}, ...(stats[s] || {}) });
  st.as = { ...st.as };
  st.n++;
  if (bad) { st.bad++; if (as) st.as[as] = (st.as[as] || 0) + 1; }
};

// Returns the new stats and, for a wrong word pick, the sound you missed and the one you took it for.
export function scoreAnswer(stats, q, picked) {
  const next = { ...stats };
  const right = picked === q.answer;
  if (q.type === 'pair') {
    bump(next, q.sym, !right, picked >= 0 ? q.other : '');
    return { stats: next, right, miss: right ? '' : q.sym, took: right ? '' : q.other };
  }
  const want = symbolsOf(q.ipa);
  const got = picked == null || picked < 0 ? [] : symbolsOf(q.options[picked].ipa);
  const miss = right ? [] : want.filter((s) => !got.includes(s));
  const took = right ? [] : got.filter((s) => !want.includes(s));
  for (const s of want) bump(next, s, miss.includes(s), took[0]);
  return { stats: next, right, miss: miss[0] || '', took: took[0] || '' };
}
