// Sound practice: phonetic symbols drilled through the user's own saved words.
// Device voices cannot say a lone symbol, so every sound is heard through a word that has it.
import { shownWord } from './store.js';

export const VOWELS = ['iː', 'ɪ', 'æ', 'ɛ', 'ə', 'ʌ', 'ɑ', 'ɔ', 'ʊ', 'uː', 'eɪ', 'aɪ', 'oʊ', 'aʊ', 'ɔɪ'];
// p b t d k g and the like read as written, so they are left out of the table.
export const CONSONANTS = ['θ', 'ð', 'ʃ', 'ʒ', 'tʃ', 'dʒ', 'ŋ', 'j', 'ɹ', 'ɾ'];

export const PAIRS = [
  { a: 'æ', b: 'ɛ', ex: ['b|æ|d', 'b|ɛ|d'], diff: '턱 높이가 다릅니다. æ 는 턱을 확실히 내려 입이 위아래로 크게 열리고, ɛ 는 「에」만큼만 엽니다.' },
  { a: 'ɪ', b: 'iː', ex: ['sh|ɪ|p', 'sh|iː|p'], diff: '길이와 힘이 다릅니다. iː 는 입꼬리를 당겨 길게, ɪ 는 힘을 빼고 짧게 냅니다.' },
  { a: 'ʌ', b: 'ɑ', ex: ['c|ʌ|t', 'c|ɑ|t'], diff: '입 크기가 다릅니다. ʌ 는 조금만 열고 짧게, ɑ 는 하품하듯 크게 열고 깊게 냅니다.' },
  { a: 'θ', b: 'ð', ex: ['|θ|in', '|ð|en'], diff: '혀 자리는 같고 목 울림이 다릅니다. θ 는 바람만, ð 는 목이 떨립니다.' },
  { a: 'ɹ', b: 'l', label: 'r · l', ex: ['|r|ight', '|l|ight'], diff: '혀끝이 닿느냐가 다릅니다. l 은 윗잇몸에 붙이고, r 은 어디에도 닿지 않게 말아 올립니다.' },
];

// How to make each sound, for a Korean speaker: the steps, the usual slip, and words that have it.
export const TIPS = {
  'iː': { how: ['입꼬리를 옆으로 당겨 웃는 입 모양을 만들고, 혀 앞쪽을 입천장 가까이 올립니다.', '한국어 「이」보다 길고 팽팽하게 「이-」 하고 끌어 줍니다.'], slip: '짧게 끊으면 ɪ 로 들려 sheep 이 ship 이 됩니다.', ex: 'see, sheep, meet' },
  'ɪ': { how: ['입과 혀에 힘을 빼고, 「이」보다 입을 조금 더 벌립니다.', '짧게 끊습니다. 「이」와 「에」 사이처럼 들립니다.'], slip: '한국어 「이」로 길게 내면 iː 로 들려 ship 이 sheep 이 됩니다.', ex: 'sit, ship, live' },
  'æ': { how: ['「애」 입 모양에서 턱을 더 내려 입을 위아래로 크게 벌리고, 입꼬리는 옆으로 당깁니다.', '혀는 입 바닥 앞쪽에 납작하게 둡니다. 「애」와 「아」 사이 소리가 조금 길게 납니다.'], slip: '한국어는 「애」와 「에」를 거의 같게 내서 bad 와 bed 가 같아지기 쉽습니다. 턱이 확실히 내려가야 합니다.', ex: 'bad, cat, man' },
  'ɛ': { how: ['한국어 「에」와 거의 같습니다. 턱은 æ 보다 덜 내리고 입꼬리는 편하게 둡니다.', '짧게 냅니다.'], slip: '입을 너무 크게 벌리면 æ 로 들려 bed 가 bad 가 됩니다.', ex: 'bed, red, get' },
  'ə': { how: ['입, 혀, 턱에 모두 힘을 빼고 입을 살짝만 벌린 채 짧게 「어」.', '강세가 없는 자리에만 오고, 거의 들리지 않을 만큼 약하고 빠르게 지나갑니다.'], slip: '철자대로 「아」나 「오」로 또박또박 읽으면 강세가 흐트러집니다. about 의 a 는 아주 약하게 냅니다.', ex: 'about, sofa, banana' },
  'ʌ': { how: ['입을 조금만 벌리고 혀는 입 가운데에 편하게 둔 채, 짧고 또렷하게 「어」. 입술은 둥글게 하지 않습니다.', '강세가 오는 자리에 나옵니다. 한국어 「어」보다 조금 더 「아」 쪽으로 기웁니다.'], slip: '하품하듯 크게 벌려 「아」로 내면 ɑ 로 들려 cut 이 cot 처럼 됩니다.', ex: 'cut, cup, love' },
  'ɑ': { how: ['하품하듯 턱을 아래로 크게 내리고, 혀를 입 바닥 뒤쪽으로 낮춥니다.', '한국어 「아」보다 깊고 조금 깁니다. 미국식에서는 hot, not 의 o 도 이 소리입니다.'], slip: '철자 o 를 보고 「오」로 읽으면 미국식으로는 틀린 소리가 됩니다.', ex: 'father, hot, car' },
  'ɔ': { how: ['입술을 세로로 둥글게 모으되 「오」보다 입을 더 벌리고 턱을 내립니다.', '「오」와 「어」 사이 소리를 조금 길게 냅니다. 미국 여러 지역에서는 ɑ 와 같게 냅니다.'], slip: '입술을 꽉 오므려 「오」로 내면 oʊ 처럼 들려 law 가 low 가 됩니다.', ex: 'law, thought, caught' },
  'ʊ': { how: ['입술을 살짝만 둥글게 하고, 혀와 입술에 힘을 빼서 짧게 「우」.', '「우」와 「으」 사이처럼 들립니다.'], slip: '입술을 쭉 내밀어 길게 「우-」 하면 uː 로 들려 full 이 fool 이 됩니다.', ex: 'book, put, good' },
  'uː': { how: ['입술을 둥글게 앞으로 쭉 내밀고, 혀 뒤쪽을 올립니다.', '한국어 「우」보다 길게 「우-」 하고 끌어 줍니다.'], slip: '짧게 끊으면 ʊ 로 들려 fool 이 full 이 됩니다.', ex: 'food, blue, choose' },
  'eɪ': { how: ['「에」에서 시작해 「이」 쪽으로 미끄러지는 한 소리입니다.', '앞의 「에」를 세고 길게, 뒤의 「이」는 약하고 짧게 냅니다.'], slip: '「에」 하나로 끝내면 ɛ 로 들려 late 가 let 처럼 됩니다.', ex: 'day, name, late' },
  'aɪ': { how: ['「아」에서 시작해 「이」 쪽으로 미끄러지는 한 소리입니다.', '앞의 「아」를 세고 길게, 뒤의 「이」는 약하게 냅니다.'], slip: '「아」와 「이」를 두 글자처럼 같은 세기로 끊으면 박자가 하나 늘어납니다.', ex: 'time, my, like' },
  'oʊ': { how: ['입술을 둥글게 한 「오」에서 시작해, 입술을 더 오므리며 「우」로 마무리합니다.', '앞의 「오」를 세게, 뒤의 「우」는 약하게. 영국식은 「어우」에 가깝습니다.'], slip: '한국어 「오」 하나로 끝내면 ɔ 처럼 들립니다. go 는 「고」가 아니라 「고우」입니다.', ex: 'go, home, phone' },
  'aʊ': { how: ['입을 크게 벌린 「아」에서 시작해, 입술을 둥글게 모으며 「우」로 미끄러집니다.', '앞을 세게, 뒤를 약하게 냅니다.'], slip: '끝의 「우」를 빼먹으면 「아」만 남습니다.', ex: 'now, house, out' },
  'ɔɪ': { how: ['둥근 「오」에서 시작해, 입꼬리를 옆으로 당기며 「이」로 미끄러집니다.', '앞을 세게, 뒤를 약하게 냅니다.'], slip: '「오」와 「이」를 따로 끊어 두 박자로 내지 않습니다.', ex: 'boy, coin, voice' },
  'θ': { how: ['혀끝을 윗니 끝에 살짝 대거나, 윗니와 아랫니 사이로 조금 내밉니다.', '그 틈으로 바람만 내보냅니다. 목은 울리지 않습니다.'], slip: '혀가 이 뒤로 들어가면 「쓰」(s)가 되고, 혀를 붙였다 떼면 「트」(t)가 됩니다. 혀를 이에 댄 채 바람을 이어서 냅니다.', ex: 'thin, think, both' },
  'ð': { how: ['θ 와 같은 자리, 혀끝을 윗니에 댄 채로 목을 울립니다.', '목에 손을 대면 떨림이 느껴져야 합니다.'], slip: '「드」(d)처럼 세게 터뜨리지 않습니다. 혀를 이에 댄 채 소리를 부드럽게 흘립니다.', ex: 'this, then, mother' },
  'ʃ': { how: ['입술을 둥글게 앞으로 내밀고, 혀를 s 보다 조금 뒤로 물립니다.', '목은 울리지 않고 바람만 「쉬-」 하고 냅니다.'], slip: '입술을 내밀지 않고 「시」로 내면 s 로 들려 she 가 sea 처럼 됩니다.', ex: 'she, ship, wash' },
  'ʒ': { how: ['ʃ 와 같은 입 모양에서 목을 울립니다.', '혀가 어디에 붙었다 떨어지지 않고 소리가 계속 이어집니다.'], slip: '「쥐」(dʒ)처럼 혀를 붙였다 떼기 쉽습니다. measure 의 s 는 막힘 없이 흘립니다.', ex: 'measure, vision, usual' },
  'tʃ': { how: ['입술을 내밀고, 혀끝을 윗잇몸에 붙였다가 떼면서 「취」.', '목은 울리지 않습니다.'], slip: '단어 끝에서 「치」처럼 모음을 붙이지 않습니다. watch 는 「와치」가 아니라 「와ㅊ」로 짧게 끝냅니다.', ex: 'chair, watch, teacher' },
  'dʒ': { how: ['tʃ 와 같은 입 모양에서 목을 울리며 「쥐」.', '혀끝을 윗잇몸에 붙였다가 뗍니다.'], slip: '단어 끝에서 「지」처럼 모음을 붙이지 않습니다. age 는 「에이지」가 아니라 「에이ㅈ」입니다.', ex: 'job, age, just' },
  'ŋ': { how: ['혀 뒤쪽을 입천장 뒤에 붙이고 소리를 코로 냅니다.', '받침 「ㅇ」과 같은 소리입니다.'], slip: '뒤에 「그」를 붙이지 않습니다. sing 은 「싱그」가 아니라 「싱」입니다. finger 처럼 g 소리가 따로 있는 단어도 있습니다.', ex: 'sing, long, thinking' },
  'j': { how: ['혀를 「이」 자리에 두었다가 바로 뒤 모음으로 넘어갑니다.', '「야, 유, 예」의 첫소리와 같습니다.'], slip: 'year 와 ear 가 같아지기 쉽습니다. year 는 「이」를 살짝 먼저 깔고 들어갑니다.', ex: 'yes, use, year' },
  'ɹ': { how: ['혀끝을 살짝 뒤로 말아 올리되, 입천장 어디에도 닿지 않게 둡니다.', '입술은 조금 둥글게 합니다. 「우」를 살짝 머금고 시작한다는 느낌으로 내면 쉽습니다.'], slip: '혀끝이 윗잇몸에 닿으면 「ㄹ」이 되어 right 가 light 로 들립니다.', ex: 'right, red, very' },
  'ɾ': { how: ['미국식에서 모음 사이의 t, d 를 혀끝으로 윗잇몸을 한 번 가볍게 튕겨 냅니다.', '한국어 「나라」의 「ㄹ」과 거의 같습니다. 뒤 모음에 강세가 없을 때만 이렇게 됩니다. water 는 되고 attack 은 안 됩니다.'], slip: '철자대로 「ㅌ」을 세게 내도 틀린 건 아니지만, 미국식으로는 딱딱하게 들립니다.', ex: 'water, city, better' },
  'l': { how: ['혀끝을 윗잇몸에 단단히 붙인 채, 혀 양옆으로 소리를 흘립니다.', '단어 끝(feel, call)에서는 혀 뒤쪽이 올라가 「어」가 섞인 어두운 소리가 납니다.'], slip: '첫소리 l 을 한국어 「ㄹ」처럼 한 번 튕기면 r 처럼 들립니다. light 는 혀를 먼저 붙여 두고 「(을)라잇」처럼 냅니다.', ex: 'light, feel, hello' },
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

export function tipLines(sym) {
  const t = TIPS[sym];
  return t ? [t.how.join(' '), `자주 하는 실수: ${t.slip}`, `예: ${t.ex}`] : [];
}

// After a wrong pick: what tells the two apart when they are a pair, otherwise how to make the missed sound.
export function missNote(miss, took) {
  const p = PAIRS.find((x) => (x.a === miss && x.b === took) || (x.a === took && x.b === miss));
  if (p) return p.diff;
  return TIPS[miss] ? TIPS[miss].how.join(' ') : '';
}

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

// When the letters cannot be told apart, the pronunciation shows where the sound is (/ˈɡælə_i/).
export function blankIpa(ipa, sym) {
  const ps = ipaPieces(ipa);
  return ps.some((p) => p.s === sym) ? ps.map((p) => (p.s === sym ? '_' : p.t)).join('') : '';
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
  return { type: 'pair', id: w.id, word: shownWord(w), ipa: w.phonetic, sym, other, options, answer: options.indexOf(sym), blank: blankFor(w.word, sym) || blankIpa(w.phonetic, sym), blankIsIpa: !blankFor(w.word, sym) };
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
