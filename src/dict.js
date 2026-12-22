import { candidates, baseForms, phraseForms, verbHead, phraseWords } from './lemma.js';
import { cget, cset, isOffline } from './offline.js';
import { dictLookup } from './kdict.js';
import { normPos } from './pos.js';

const DAY = 864e5;
const useCache = (fetchFn, o) => (o && o.cache !== undefined ? !!o.cache : fetchFn === fetch);

export function naverUrl(word, lang) {
  const host = lang === 'ko' ? 'ko.dict.naver.com' : 'en.dict.naver.com';
  return `https://${host}/#/search?query=${encodeURIComponent(word)}`;
}

export const ASK_MODES = {
  grammar: {
    label: 'Phrase by phrase',
    intro: '구(phrase)와 절(clause) 단위로 끊어서 하나씩 해석하고, 한국인 학습자가 헷갈릴 만한 점을 짚어 주세요.',
    ask: [
      '1. 문장을 의미 단위(구·절)로 끊어서 번호를 붙이고, 각 단위마다 아래를 써 주세요.',
      '   - 원문 조각',
      '   - 한국어 번역 (이 단위만의 뜻)',
      '   - 짚을 점: 문법 역할, 관용표현·구동사, 전치사·관사·시제 선택의 이유, 한국인이 흔히 오해하거나 틀리는 부분. 짚을 것이 없으면 생략하세요.',
      '2. 단위들을 합친 자연스러운 한국어 번역 전체',
      '3. 이 문장에서 꼭 기억할 표현 2~3개 (그대로 외울 만한 덩어리, 비슷한 예문 한 줄 포함)',
      '서론이나 인사말 없이 바로 1번부터 시작하세요. 표는 쓰지 말고, 단위마다 빈 줄로 구분하고 "번역:" "짚을 점:" 같은 라벨을 붙여 한 줄씩 짧게 쓰세요.',
    ],
  },
  explain: { label: 'Explain', intro: '글의 흐름 속에서 무슨 뜻인지 한국어로 설명해 주세요.', ask: ['1. 글 전체 흐름에서 이 부분이 말하려는 것', '2. 어려운 표현이나 숨은 뜻, 뉘앙스', '3. 쉬운 말로 다시 쓰기'] },
  translate: { label: 'Translate', intro: '자연스러운 한국어로 번역해 주세요.', ask: ['1. 자연스러운 한국어 번역', '2. 직역하면 어색해지는 부분과 이유'] },
  free: { label: 'Ask freely', ask: [] },
};

export function aiPrompt({ word, sentence, context, text, mode = 'word', question = '' }) {
  const whole = mode !== 'word' && sentence && text && sentence.replace(/\s+/g, ' ').trim() !== text.replace(/\s+/g, ' ').trim() ? sentence : '';
  if (mode === 'word') {
    const lines = [sentence ? '아래 글에서 선택한 영어 표현이 이 문맥에서 무슨 뜻인지 한국어로 설명해 주세요.' : '아래 영어 표현의 한국어 뜻을 설명해 주세요.', '', `${sentence ? '선택한 ' : ''}표현: ${word}`];
    if (sentence) lines.push(`문장: ${sentence}`);
    if (context && context !== sentence) lines.push(`앞뒤 문맥: ${context}`);
    lines.push('', '다음 순서로 답해 주세요.', sentence ? '1. 이 문맥에서의 뜻' : '1. 주요 뜻', sentence ? '2. 다른 뜻과의 차이' : '2. 뜻마다 쓰이는 때', '3. 비슷한 표현', '4. 쉬운 예문 1개와 번역');
    return lines.join('\n');
  }
  const m = ASK_MODES[mode] || ASK_MODES.explain;
  const lines = [];
  if (mode === 'free') lines.push(question.trim() || '아래 영어 글의 선택 부분에 대해 설명해 주세요.');
  else lines.push(`아래 영어 글에서 선택한 부분을 ${m.intro}`, question.trim() ? `특히 궁금한 점: ${question.trim()}` : '');
  if (whole) lines.push('', '문장 전체를 이해의 바탕으로 삼되, 답은 아래 [선택한 부분]을 중심으로 해 주세요. 선택하지 않은 부분은 필요할 때만 짧게 언급하세요.', '', '[문장 전체]', whole);
  lines.push('', '[선택한 부분]', text);
  if (context && context !== text && context !== whole) lines.push('', '[앞뒤 문맥]', context);
  if (m.ask.length) lines.push('', '다음 순서로 답해 주세요.', ...m.ask);
  if (whole && m.ask.length) lines.push('※ 위 순서의 "문장"은 선택한 부분을 뜻합니다. 문장 전체의 번역은 맨 끝에 한 줄로만 덧붙여 주세요.');
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
}

export function parseEnglish(json) {
  if (!Array.isArray(json) || !json.length) return null;
  const entry = json[0];
  const phon =
    entry.phonetic ||
    (entry.phonetics || []).map((p) => p.text).find(Boolean) ||
    '';
  const audio = (entry.phonetics || []).map((p) => p.audio).find(Boolean) || '';
  const senses = [];
  const syns = [];
  for (const e of json) {
    for (const m of e.meanings || []) {
      syns.push(...(m.synonyms || []));
      for (const d of m.definitions || []) {
        if (d.definition) senses.push({ pos: m.partOfSpeech || '', def: d.definition, example: d.example || '' });
        syns.push(...(d.synonyms || []));
      }
    }
  }
  if (!senses.length) return null;
  // Words spelled alike can sound different (lead the metal, lead the way): each entry keeps its own.
  const prons = json.map((e) => {
    const pos = {};
    for (const m of e.meanings || []) { const k = normPos(m.partOfSpeech); if (k) pos[k] = (pos[k] || 0) + (m.definitions || []).length; }
    return { ipa: e.phonetic || (e.phonetics || []).map((p) => p.text).find(Boolean) || '', pos };
  }).filter((p) => p.ipa);
  const own = String(entry.word || '').toLowerCase();
  const synList = [...new Set(syns.map((s) => String(s).toLowerCase().trim()))].filter((s) => s && s !== own).slice(0, 12);
  return { word: entry.word, phonetic: phon, audio, senses, ...(synList.length ? { syns: synList } : {}), ...(new Set(prons.map((p) => p.ipa)).size > 1 ? { prons } : {}) };
}

// Recordings of the word read by a person, each with the pronunciation it says. An empty list is an answer too, and kept.
export async function recordings(word, fetchFn = fetch) {
  const w = String(word || '').trim().toLowerCase();
  if (!/^[a-z][a-z'-]*$/.test(w)) return [];
  const out = await stored(`au:${w}`, 90 * DAY, useCache(fetchFn), async () => {
    if (isOffline()) return null;
    const res = await fetchFn(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(w)}`, withTimeout(6000));
    if (res.status === 404) return { ok: true, list: [] };
    if (!res.ok) return null;
    return { ok: true, list: recordingList(await res.json()) };
  }).catch(() => null);
  return out && out.ok ? out.list : null;
}
export function recordingList(json) {
  const seen = new Set();
  const out = [];
  for (const e of Array.isArray(json) ? json : []) for (const p of e.phonetics || []) {
    if (!p.audio || seen.has(p.audio)) continue;
    seen.add(p.audio);
    out.push({ ipa: p.text || e.phonetic || '', url: p.audio.startsWith('//') ? 'https:' + p.audio : p.audio });
  }
  return out;
}

// The entry with the most senses in the saved word's part of speech: lead as a verb is mostly "go first".
export function pronForPos(r, pos) {
  const p = normPos(pos);
  const best = p && r && r.prons ? r.prons.reduce((a, x) => ((x.pos[p] || 0) > ((a && a.pos[p]) || 0) ? x : a), null) : null;
  return (best && best.ipa) || (r && r.phonetic) || '';
}

function stripHtml(html) {
  return String(html)
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseKoWiktionary(json) {
  const list = json && (json.ko || json.Korean);
  if (!Array.isArray(list)) return null;
  const senses = [];
  for (const g of list) {
    for (const d of g.definitions || []) {
      const def = stripHtml(d.definition || '');
      if (def) senses.push({ pos: g.partOfSpeech || '', def, example: stripHtml((d.examples || [])[0] || '') });
    }
  }
  return senses.length ? { phonetic: '', audio: '', senses } : null;
}

export function withTimeout(ms) {
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) return { signal: AbortSignal.timeout(ms) };
  return {};
}

async function getJson(fetchFn, url) {
  const res = await fetchFn(url, withTimeout(6000));
  if (!res.ok) return null;
  return res.json();
}

const POS_KO = { noun: '명사', verb: '동사', adjective: '형용사', adverb: '부사', preposition: '전치사', conjunction: '접속사', pronoun: '대명사', interjection: '감탄사', article: '관사', determiner: '한정사', abbreviation: '약어', particle: '조사', exclamation: '감탄사', 'phrasal verb': '구동사' };

export function parseGoogle(json) {
  if (!Array.isArray(json) || !Array.isArray(json[0])) return null;
  const text = json[0].map((x) => (x && x[0]) || '').join('').trim();
  const groups = (Array.isArray(json[1]) ? json[1] : [])
    .map((g) => ({ pos: POS_KO[g[0]] || g[0] || '', words: (g[1] || []).slice(0, 6) }))
    .filter((g) => g.words.length);
  if (!text && !groups.length) return null;
  return { text, groups };
}

export function koMeaning(ko, perPos = 3, maxPos = 3) {
  if (!ko) return '';
  if (!ko.groups.length) return ko.text;
  const parts = ko.groups.slice(0, maxPos).map((g) => `${g.pos ? (normPos(g.pos) || g.pos) + ' ' : ''}${g.words.slice(0, perPos).join(', ')}`);
  return parts.join(' · ');
}

const GOOGLE_HOSTS = ['translate.googleapis.com', 'translate.google.com', 'clients5.google.com'];

// The third address answers with a plain list of strings and no parts of speech; still enough for a meaning.
export function parseGoogleLite(json) {
  if (!Array.isArray(json)) return null;
  const text = json.map((x) => (Array.isArray(x) ? x[0] : x)).filter((x) => typeof x === 'string').join(' ').trim();
  return text ? { text, groups: [] } : null;
}

export async function translateGoogle(text, sl, tl, fetchFn = fetch, { cache = fetchFn === fetch, tries = 3 } = {}) {
  const q = String(text).trim();
  if (!q) return null;
  const ck = `tr:${sl}>${tl}:${q.toLowerCase()}`;
  const short = cache && q.length <= 300;
  if (short) { const hit = await cget(ck); if (hit) return hit.v; }
  const order = [0, 1, 2];
  for (let i = 0; i < tries; i++) {
    if (isOffline()) break;
    try {
      const h = order[i % order.length];
      const url = h === 2
        ? `https://${GOOGLE_HOSTS[2]}/translate_a/t?client=dict-chrome-ex&sl=${sl}&tl=${tl}&q=${encodeURIComponent(q)}`
        : `https://${GOOGLE_HOSTS[h]}/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&dt=bd&q=${encodeURIComponent(q)}`;
      const json = await getJson(fetchFn, url);
      const r = parseGoogle(json) || (h === 2 ? parseGoogleLite(json) : null);
      if (r) {
        if (short) await cset(ck, r);
        return r;
      }
    } catch {}
    if (i < tries - 1 && cache) await new Promise((res) => setTimeout(res, 350 * (i + 1)));
  }
  return null;
}

const stored = async (key, ttl, use, go) => {
  if (!use) return go();
  const hit = await cget(key);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  const out = await go();
  if (out && out.ok) { await cset(key, out); return out; }
  return hit ? hit.v : out;
};

// The dictionary file on this device answers first. It is complete when it has a Korean meaning;
// otherwise the Korean meaning is asked of the web, and the file's English meanings fill in when that fails.
export async function lookupEnglish(raw, fetchFn = fetch, opts = {}) {
  const google = opts.google !== false;
  // exact: the word as it is spelled, not its base form ("running" the noun, not "run").
  const exact = !!opts.exact;
  const d = opts.dict === false ? null : await dictLookup(raw, { exact }).catch(() => null);
  if (d && (d.ko || ((!google || isOffline()) && d.ok))) return d;
  const r = await stored(`${exact ? 'enx' : 'en'}:${String(raw).trim().toLowerCase()}`, 90 * DAY, google && useCache(fetchFn, opts), () => lookupEnglishNet(raw, fetchFn, { google, exact }));
  if (d && d.ok && !(r && r.ok && r.senses && r.senses.length)) return r && r.ok && r.ko ? { ...d, ko: r.ko, ok: true } : d;
  return d && d.full && d.full.length ? { ...r, full: d.full } : r;
}

// The dictionary form a phrase is saved under. Wiktionary says which spellings are entries (a redirect gives the entry it
// points to: "left to one's own devices" is under "leave someone to their own devices"). Without an answer from it, only a verb
// before a small word is put into its base form ("fell into step" is saved as "fall into step").
export async function phraseBase(phrase, fetchFn = fetch, opts = {}) {
  const cands = phraseForms(phrase);
  if (!cands.length) return { base: '', sure: false };
  const head = verbHead(phrase);
  const asked = [...cands, ...(head ? baseForms(head) : [])].slice(0, 50);
  const ck = `pb:${phraseWords(phrase).join(' ')}`;
  let known = null;
  try {
    known = await stored(ck, 90 * DAY, useCache(fetchFn, opts), async () => {
      const j = await getJson(fetchFn, `https://en.wiktionary.org/w/api.php?action=query&format=json&origin=*&redirects=1&titles=${encodeURIComponent(asked.join('|'))}`);
      if (!j || !j.query) return null;
      const to = new Map((j.query.redirects || []).map((r) => [r.from, r.to]));
      const have = new Set(Object.values(j.query.pages || {}).filter((p) => p.missing === undefined).map((p) => p.title));
      return { ok: true, pages: asked.filter((t) => have.has(to.get(t) || t)).map((t) => [t, to.get(t) || t]) };
    });
  } catch { known = null; }
  const pages = new Map(known && known.pages);
  const hit = cands.find((c) => pages.has(c));
  if (hit) return { base: pages.get(hit).toLowerCase(), sure: true };
  if (!head) return { base: '', sure: false };
  const verb = known ? baseForms(head).find((b) => pages.has(b)) : baseForms(head).length === 1 && !/(ed|ing|s)$/.test(head) ? baseForms(head)[0] : '';
  const ws = phraseWords(phrase);
  return { base: verb ? [verb, ...ws.slice(ws.indexOf(head) + 1)].join(' ') : '', sure: false };
}

export async function lookupPhrase(phrase, fetchFn = fetch) {
  const d = await dictLookup(phrase).catch(() => null);
  if (d && d.ko) return d;
  const [pb, ko] = await Promise.all([d && d.ok ? null : phraseBase(phrase, fetchFn).catch(() => null), translateGoogle(phrase, 'en', 'ko', fetchFn)]);
  const lemma = (d && d.ok && d.lemma) || (pb && pb.base) || '';
  return d ? { ...d, lemma, ko, ok: d.ok || !!ko, ...(d.ok || ko ? {} : { error: 'phrase' }) } : { ok: false, error: 'phrase', ko, lemma };
}
async function lookupEnglishNet(raw, fetchFn, { google, exact = false }) {
  const tried = [];
  const cands = candidates(raw);
  const first = cands[0];
  const rawKo = first && google ? translateGoogle(first, 'en', 'ko', fetchFn) : Promise.resolve(null);
  let net = false;
  let hit = null;
  const tryList = cands.slice(0, exact ? 1 : 4);
  tried.push(...tryList);
  const results = await Promise.all(
    tryList.map(async (c) => {
      try {
        return { c, parsed: parseEnglish(await getJson(fetchFn, `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(c)}`)) };
      } catch {
        net = true;
        return { c, parsed: null };
      }
    }),
  );
  const bases = baseForms(raw);
  const surf = results.find((r) => r.c === first);
  const adjective = surf && surf.parsed && /(ing|ed)$/.test(first) && surf.parsed.senses[0] && surf.parsed.senses[0].pos === 'adjective';
  const found = (!adjective && results.find((r) => r.parsed && r.c !== first && bases.includes(r.c))) || results.find((r) => r.parsed);
  if (found) { hit = { lemma: found.c, parsed: found.parsed }; net = false; }
  const lemma = hit ? hit.lemma : first;
  const ko = !google ? null : lemma && lemma !== first ? await translateGoogle(lemma, 'en', 'ko', fetchFn) : await rawKo;
  // The spellings the dictionary has an entry for, so the sheet can offer the other one ("polished" and "polish").
  const forms = results.filter((x) => x.parsed).map((x) => x.c);
  if (hit) return { ok: true, lemma, ...hit.parsed, word: lemma, ko, forms };
  if (ko && ko.groups.length) return { ok: true, lemma, word: lemma, phonetic: '', audio: '', senses: [], ko };
  return { ok: false, error: net ? 'network' : 'notfound', tried };
}

const KO_JUNK = /IPA|발음\s*:|\(표준어|\(경상|\(전라|\[[^\]]*[ɛəʌɯɐɔʰ̩͈][^\]]*\]/;
const KO_META = /^(문형|어원|파생어|합성어|유의어|반의어|관련|참고|발음|IPA|상위어|하위어|속담|활용|번역|같이 보기)/;

export function parseKoExtract(text) {
  const t = String(text || '');
  const start = t.indexOf('== 한국어 ==');
  if (start < 0) return null;
  let body = t.slice(start + '== 한국어 =='.length);
  const next = body.search(/\n== [^=]/);
  if (next >= 0) body = body.slice(0, next);
  const senses = [];
  let pos = '';
  let skip = false;
  let block = [];
  const flush = () => {
    if (!pos || !block.length) { block = []; return; }
    const lines = block.map((l) => l.trim()).filter(Boolean);
    const numbered = lines.some((l) => /^\d+\.\s/.test(l));
    if (skip && !numbered) { block = []; return; }
    let cur = null;
    for (const l of lines) {
      if (KO_META.test(l) || KO_JUNK.test(l)) { cur = null; continue; }
      if (numbered) {
        const m = l.match(/^\d+\.\s*(.+)$/);
        if (m) { cur = { pos, def: m[1], example: '' }; senses.push(cur); } else if (cur && !cur.example) cur.example = l;
      } else if (!cur) { cur = { pos, def: l, example: '' }; senses.push(cur); } else if (!cur.example) cur.example = l;
    }
    block = [];
  };
  for (const line of body.split('\n')) {
    const h = line.match(/^=+\s*(.+?)\s*=+\s*$/);
    if (h) {
      flush();
      const name = h[1].replace(/\s*\d+$/, '');
      skip = /^(관련|참고|번역|파생|각주)/.test(name);
      if (!skip && /[가-힣]/.test(name)) pos = name;
      continue;
    }
    block.push(line);
  }
  flush();
  const good = senses.filter((x) => !/^(같이 보기|어원|발음)/.test(x.pos));
  return good.length ? { phonetic: '', audio: '', senses: good.slice(0, 12) } : null;
}

export function koCandidates(word) {
  const w = word.trim();
  const out = [w];
  const add = (x) => { if (x && x.length > 1 && !out.includes(x)) out.push(x); };
  if (/(했다|해요|했어요|합니다|하는|한)$/.test(w) && w.length > 2) add(w.replace(/(했다|해요|했어요|합니다|하는|한)$/, '하다'));
  if (!w.endsWith('다')) add(w + '다');
  const last = w.charCodeAt(w.length - 1) - 0xac00;
  if (w.length > 1 && last >= 0 && last < 11172 && last % 28 === 16) add(w.slice(0, -1) + String.fromCharCode(0xac00 + last - 16) + '다');
  const j = w.replace(/(으로|에서|에게|이다|은|는|이|가|을|를|에|의|도|과|와|로)$/, '');
  if (j !== w && j.length >= 2) add(j);
  return out.slice(0, 4);
}

export function koStems(word) {
  const w = word.trim();
  const out = [];
  const m = w.match(/^(.{2,}?)(스럽다|롭다|스러운|적인|적으로|적|하게|히|성|화|들|님|하다|되다|시키다)$/);
  if (m) out.push(m[1], m[1] + '하다');
  return out.filter((x) => x.length > 1 && x !== w);
}

export function koWikiPick(json, word) {
  const pages = (json && json.query && json.query.pages) || [];
  const stem = word.replace(/(스럽다|롭다|적인|적으로|적|하다|되다|다)$/, '') || word;
  for (const p of pages) {
    const t = String(p.title || '');
    const ex = String(p.extract || '').replace(/\s+/g, ' ').trim();
    if (!ex || /동음이의|may refer|다음과 같|를 가리킨다|를 의미할 수/.test(ex.slice(0, 80)) || (t !== word && t !== stem)) continue;
    return { title: t, text: ex.length > 220 ? ex.slice(0, 220).replace(/[^.。]*$/, '') || ex.slice(0, 220) : ex };
  }
  return null;
}

export async function lookupKorean(raw, fetchFn = fetch, opts = {}) {
  const word = raw.trim();
  if (!word) return { ok: false, error: 'empty', tried: [] };
  return stored(`ko:${word}`, 90 * DAY, useCache(fetchFn, opts), () => lookupKoreanNet(word, fetchFn));
}
// Every source is asked at the same time and the answers are read in order of quality,
// so the best answer shows as soon as it is ready instead of after the slower ones fail.
async function lookupKoreanNet(word, fetchFn) {
  let net = false;
  const wikt = async (t) => {
    for (let i = 0; i < 2; i++) {
      try {
        const json = await getJson(fetchFn, `https://ko.wiktionary.org/w/api.php?action=query&prop=extracts&explaintext=1&titles=${encodeURIComponent(t)}&format=json&formatversion=2&origin=*`);
        return parseKoExtract(json && json.query && json.query.pages && json.query.pages[0] && json.query.pages[0].extract);
      } catch {
        net = true;
        if (i === 0 && fetchFn === fetch) await new Promise((res) => setTimeout(res, 400));
      }
    }
    return null;
  };
  const cands = koCandidates(word);
  const stems = koStems(word);
  const candP = cands.map((c) => wikt(c));
  const stemP = stems.map((c) => wikt(c));
  const wikiP = [word, ...stems].map(async (q) => {
    try {
      const json = await getJson(fetchFn, `https://ko.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=3&prop=extracts&exintro=1&explaintext=1&exsentences=2&format=json&formatversion=2&origin=*`);
      return koWikiPick(json, q);
    } catch { net = true; return null; }
  });
  const mtP = translateGoogle(word, 'ko', 'en', fetchFn).catch(() => null);
  for (let i = 0; i < cands.length; i++) {
    const parsed = await candP[i];
    if (parsed) return { ok: true, lemma: cands[i], word: cands[i], ...parsed };
  }
  for (let i = 0; i < stems.length; i++) {
    const parsed = await stemP[i];
    if (parsed) {
      const sfx = word.slice(stems[i].replace(/하다$/, '').length);
      return { ok: true, lemma: word, word, phonetic: '', audio: '', senses: [{ pos: `${stems[i]} + ${sfx}`, def: '' }, ...parsed.senses].filter((x) => x.def) };
    }
  }
  for (const w of wikiP) {
    const pick = await w;
    if (pick) return { ok: true, lemma: word, word, phonetic: '', audio: '', senses: [{ pos: '위키백과', def: pick.text, example: '' }] };
  }
  const en = await mtP;
  if (en && en.text.toLowerCase() !== word.toLowerCase()) {
    const text = en.groups.length ? en.groups.slice(0, 3).map((g) => g.words.slice(0, 3).join(', ')).join('; ') : en.text;
    if (text) return { ok: true, lemma: word, word, phonetic: '', audio: '', senses: [{ pos: 'machine translation', def: text, example: '' }] };
  }
  return { ok: false, error: net ? 'network' : 'notfound', tried: [word] };
}

export function lookup(raw, lang, fetchFn, opts) {
  return lang === 'ko' ? lookupKorean(raw, fetchFn, opts) : lookupEnglish(raw, fetchFn, opts);
}

const normT = (x) => String(x || '').toLowerCase().replace(/[\s\-_.·'’"()]/g, '');

export function refPick(json, query, wlang) {
  const pages = (json && json.query && json.query.pages) || [];
  const q = normT(query);
  const toks = String(query || '').toLowerCase().split(/[\s\-_.·]+/).filter((t) => t.length >= 3);
  const exact = [];
  const loose = [];
  for (const p of pages.slice().sort((a, b) => (a.index || 0) - (b.index || 0))) {
    const t = String(p.title || '');
    const tn = normT(t.replace(/\(.*?\)/g, '').replace(/,?\s+(inc|corp|co|ltd|llc|plc)\.?$/i, ''));
    const ex = String(p.extract || '').replace(/\s+/g, ' ').trim();
    const desc = String(p.description || '').trim();
    if (!q) continue;
    if (/may refer to|referred to by the same term|동음이의|disambiguation|를 가리킨다|다음과 같은 뜻|most commonly refers/i.test(ex.slice(0, 120) + ' ' + desc)) continue;
    if (!desc && !ex) continue;
    const first = ex.length > 160 ? (ex.slice(0, 160).replace(/[^.。다]*$/, '') || ex.slice(0, 160)) : ex;
    const item = { title: t, desc, text: desc || first, extract: first, img: (p.thumbnail && p.thumbnail.source) || '', wlang, url: `https://${wlang}.wikipedia.org/wiki/${encodeURIComponent(t.replace(/ /g, '_'))}` };
    if (tn === q) exact.push(item);
    else if (toks.some((k) => t.toLowerCase().includes(k))) loose.push({ ...item, loose: true });
  }
  return exact.length ? exact : loose.slice(0, 3);
}

const REF_TTL = 30 * DAY;
const refMem = new Map();
let refCool = 0;
// Pictures from Wikimedia Commons (free to reuse, and open to being read from a web page, unlike Google Images).
export function parseCommons(j) {
  const pages = (j && j.query && j.query.pages) || [];
  return pages
    .map((p) => ({ title: String(p.title || '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, ''), thumb: p.imageinfo && p.imageinfo[0] && (p.imageinfo[0].thumburl || p.imageinfo[0].url), index: p.index || 0 }))
    .filter((x) => x.thumb && /\.(jpe?g|png|webp|gif)$/i.test(x.thumb.split('?')[0]))
    .sort((a, b) => a.index - b.index)
    .slice(0, 12);
}
export async function searchCommons(q, fetchFn = fetch) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=18&gsrsearch=${encodeURIComponent(q)}&prop=imageinfo&iiprop=url&iiurlwidth=240&format=json&formatversion=2&origin=*`;
  const res = await fetchFn(url, withTimeout(8000));
  if (!res.ok) throw new Error('commons ' + res.status);
  return parseCommons(await res.json());
}
export function imgSearchUrl(q) { return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`; }
export function refSearchUrl(q) { return `https://www.google.com/search?q=${encodeURIComponent(q)}`; }

// Datamuse lists its thesaurus synonyms in alphabetical order ("adult, ample" for big) ahead of the ones ranked by closeness.
// The ranked ones come first; the thesaurus ones follow, the most common first.
export function parseDatamuse(j, word) {
  const own = String(word || '').toLowerCase();
  const list = (Array.isArray(j) ? j : []).filter((x) => x && x.word);
  const isSyn = (x) => (x.tags || []).includes('syn');
  const freq = (x) => Number(((x.tags || []).find((t) => t.startsWith('f:')) || 'f:0').slice(2)) || 0;
  const ranked = list.filter((x) => !isSyn(x)).slice(0, 10);
  const syn = list.filter((x) => isSyn(x) && !/\s/.test(x.word)).sort((a, b) => freq(b) - freq(a));
  return [...new Set([...ranked, ...syn].map((x) => String(x.word).toLowerCase()))].filter((s) => s !== own).slice(0, 40);
}
// Words of like meaning from Datamuse. Remembered on this device for 30 days.
export async function lookupSimilar(raw, fetchFn = fetch, opts = {}) {
  const q = String(raw || '').toLowerCase().trim();
  if (!/^[a-z][a-z'-]*( [a-z'-]+){0,2}$/.test(q)) return [];
  const real = useCache(fetchFn, opts);
  const ck = 'sim:ml:' + q;
  const hit = real ? await cget(ck) : null;
  if (hit && Date.now() - hit.t < REF_TTL) return hit.v;
  if (real && isOffline()) return hit ? hit.v : [];
  try {
    const res = await fetchFn(`https://api.datamuse.com/words?ml=${encodeURIComponent(q)}&max=100&md=f`, withTimeout(8000));
    if (!res.ok) return hit ? hit.v : [];
    const out = parseDatamuse(await res.json(), q);
    if (real) await cset(ck, out);
    return out;
  } catch { return hit ? hit.v : []; }
}

// One request per language, tried in order; the next language is only asked when the first finds nothing.
// Answers are remembered on this device for 30 days, and a rate-limit answer pauses all requests for a minute.
export async function lookupReference(raw, fetchFn = fetch, langs = ['ko', 'en'], opts = {}) {
  const q = String(raw || '').trim();
  if (!q || q.length > 60) return [];
  const real = useCache(fetchFn, opts);
  const ck = `ref:${langs.join()}:${q.toLowerCase()}`;
  let stale = null;
  if (real) {
    if (refMem.has(ck)) return refMem.get(ck);
    const hit = await cget(ck);
    if (hit && Date.now() - hit.t < REF_TTL && hit.v.length) { refMem.set(ck, hit.v); return hit.v; }
    if (hit && hit.v.length) stale = hit.v;
    if (Date.now() < refCool || isOffline()) return stale || [];
  }
  let out = [];
  let failed = false;
  for (const wl of langs) {
    try {
      const url = `https://${wl}.wikipedia.org/w/api.php?action=query&prop=extracts%7Cdescription%7Cpageimages&piprop=thumbnail&pithumbsize=320&exintro=1&explaintext=1&exsentences=2&format=json&formatversion=2&origin=*&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=5&exlimit=5`;
      const res = await fetchFn(url, withTimeout(6000));
      if (res.status === 429) { refCool = Date.now() + 60000; failed = true; break; }
      if (!res.ok) { failed = true; continue; }
      out = refPick(await res.json(), q, wl).slice(0, 3);
    } catch { failed = true; }
    if (out.length) break;
  }
  if (real && !failed) {
    refMem.set(ck, out);
    await cset(ck, out);
  }
  if (!out.length && stale) return stale;
  return out;
}

export const REF_TYPES = ['Person', 'Place', 'Organization', 'Event', 'Work', 'Thing', 'Food', 'Term'];
// Names a topic type had before 0.112.0; a copy from a device not yet updated can still bring them.
export const OLD_REF_TYPES = { Brand: 'Organization', Style: 'Term', Other: '' };
const TYPE_WORDS = {
  Person: {
    en: 'person|people? person|actor|actress|singer|songwriter|rapper|footballer|player|coach|politician|statesman|president|prime minister|minister|author|novelist|writer|poet|playwright|painter|artist|sculptor|director|businessman|businesswoman|entrepreneur|chef|musician|composer|scientist|physicist|chemist|biologist|mathematician|philosopher|king|queen|emperor|empress|khan|sultan|pharaoh|tsar|prince|princess|saint|model|character|fictional character|figure|deity|god|goddess|given name|first name|surname|family name|name list|female name|male name|feminine name|masculine name|personal name|protagonist|antagonist|hero|heroine|explorer|adventurer|activist|revolutionary|designer|fashion designer|inventor|engineer|architect|journalist|lawyer|judge|economist|historian|psychologist|astronaut|athlete|skater|figure skater|swimmer|boxer|dancer|comedian|photographer|illustrator|cartoonist|producer|screenwriter|pianist|violinist|guitarist|monarch|ruler|leader|warlord|conqueror|nobleman|duke|duchess|missionary|monk|nun|priest|bishop|pope|prophet|soldier|admiral|warrior|knight|samurai|scholar|physician|doctor|nurse|teacher|educator|botanist|astronomer|chieftain|witch|wizard',
    ko: '사람|인물|등장인물|배우|가수|래퍼|선수|감독|정치인|작가|소설가|시인|극작가|화가|조각가|사업가|기업인|요리사|음악가|작곡가|과학자|학자|철학자|왕|임금|여왕|황제|왕자|공주|대통령|총리|장군|무관|탐정|성인|신|여신|이름|성씨|운동가|독립운동가|활동가|혁명가|탐험가|정치가|사상가|예술가|건축가|기업가|발명가|디자이너|모험가|성직자|승려|군인|무사|장수|주인공|영웅|군주|국왕|대왕|장관|의원|외교관|기자|변호사|판사|의사|한의사|교육자|아동문학가|문학가|문인|학자|실학자|유학자|과학자|기술자|운동선수|축구 선수|피겨 스케이팅 선수|여성|남성',
  },
  Place: {
    en: 'place|city|town|village|hamlet|comune|commune|capital|country|nation|state|province|region|area|county|district|ward|borough|municipality|neighbourhood|neighborhood|suburb|island|archipelago|peninsula|river|mountain|mountain range|hill|lake|sea|ocean|bay|fjord|valley|desert|forest|waterfall|street|road|square|intersection|park|garden|palace|castle|fortress|tower|bridge|building|house|museum|gallery|library|airport|station|port|church|cathedral|abbey|temple|mosque|monastery|world|realm|land|continent|inlet|sound|lagoon|glacier|volcano|plateau|canal|strait|cape|beach|coast|quarter|prefecture|oblast|canton|parish|settlement|citadel|fort|fortification|stronghold|ruins|archaeological site|stadium|arena|theatre|theater|hospital|zoo|market|monument|landmark|shrine|pagoda|mausoleum|tomb|wall|gate|dam|lighthouse|harbour|harbor|resort|national park|nature reserve|territory|dependency|kingdom|empire|duchy|republic|landscape|fictional country|fictional world|fictional location',
    ko: '장소|도시|광역시|특별시|마을|수도|나라|국가|지역|섬|반도|강|산|산맥|호수|바다|만|계곡|사막|숲|폭포|거리|광장|공원|정원|궁|왕궁|궁전|성곽|산성|탑|다리|건물|건축물|박물관|미술관|도서관|공항|역|항구|교회|성당|절|사찰|세계|대륙|지명|해변|해수욕장|항|포구|궁궐|왕릉|유적|유적지|동네|구역|군도|화산|봉우리|고개|저수지|해협|성|성벽|요새|사원|암자|서원|향교|기념관|경기장|극장|전망대|타워|시장|한옥마을|특별자치도|자치도|도|군|구|읍|면|광역시|왕국|제국|공화국',
  },
  Organization: {
    en: 'organization|organisation|company|brand|manufacturer|maker|retailer|chain|corporation|conglomerate|firm|startup|label|record label|fashion house|champagne house|publishing house|publisher|publishing arm|watchmaker|automaker|restaurant|cafe|airline|bank|broadcaster|newspaper company|club|team|band|group|alliance|union|party|agency|institution|charity|foundation|society|order|council|army|navy|humanitarian movement|website|portal|search engine|social network|service|streaming service|platform|university|college|school|academy|hospital chain|federation|league|association|confederation|commission|committee|ministry|military alliance|intergovernmental organization|non-governmental organization|ngo|nonprofit|non-profit|brewery|distillery|winery|studio|boy band|girl group|duo|orchestra|choir',
    ko: '단체|기관|기구|조직|회사|기업|브랜드|제조사|제조업체|업체|체인|식당|은행|항공사|방송사|출판사|구단|클럽|팀|밴드|그룹|정당|동맹|연합|협회|재단|군대|포털|포털 사이트|웹사이트|사이트|서비스|플랫폼|대학교|대학|학교|연맹|협의회|위원회|정부|기구|보이그룹|걸그룹|아이돌 그룹|합창단|관현악단|신문사|축구단|프로축구단|구단|공사|공단|양조장',
  },
  Event: {
    en: 'event|war|battle|conflict|siege|invasion|revolution|rebellion|uprising|riot|festival|holiday|celebration|ceremony|election|treaty|tournament|championship|games|competition|conference|incident|accident|disaster|massacre|crisis|pandemic|epidemic|plague|scandal|expedition|commemoration|observance|feast|feast day|anniversary|parade|marathon|olympics|olympic games|world cup|cup|contest|song contest|economic depression|depression|recession|famine|earthquake|eruption|flood|hurricane|typhoon|storm|tsunami|explosion|fire|nuclear disaster|landing|moon landing|assassination|coup|independence movement|reform|reformation|protest|demonstration|strike|genocide|persecution|purge|migration|colonization',
    ko: '사건|전쟁|전투|혁명|반란|봉기|운동|축제|명절|기념일|의식|선거|조약|대회|경기|회의|사고|재난|참사|학살|위기|전염병|침략|침공|전란|난|왜란|호란|사변|항쟁|의거|날|행사|올림픽|지진|홍수|태풍|기근|공황|불황|침몰|폭발|화재|개혁|민주화 운동|항일 운동|독립운동|농민 운동|시위|파업|학살',
  },
  Work: {
    en: 'work|novel|novella|book|film|movie|documentary|album|song|single|television series|tv series|series|sitcom|drama|play|tragedy|comedy|musical|opera|ballet|symphony|painting|sculpture|portrait|video game|game|poem|epic poem|magazine|newspaper|comic|manga|anime|short story|fairy tale|folk song|fairy tale|folk tale|folktale|tale|legend|saga|myth|epic|ballad|hymn|anthem|national anthem|aria|lied|opera|piece|composition|sonata|concerto|suite|work of art|artwork|fresco|mural|tapestry|photograph|statue|television program|tv program|television show|show|reality show|web series|animated film|feature film|short film|picture book|children\'s book|comic book|graphic novel|series of novels|book series|trilogy|essay|treatise|scripture|text',
    ko: '작품|소설|책|영화|드라마|앨범|노래|민요|곡|시리즈|연극|희곡|뮤지컬|오페라|발레|교향곡|그림|회화|초상화|조각|게임|시|잡지|신문|만화|애니메이션|동화|고전소설|한글소설|판소리계 소설|설화|전설|신화|민담|가요|대중가요|가곡|국가|찬송가|애국가|뮤직비디오|산수화|풍속화|벽화|탱화|불화|사진|조각상|동상|프로그램|예능|텔레비전 드라마|웹드라마|웹툰|그림책|동시|시집|수필|경전|문집',
  },
  Thing: {
    en: 'thing|object|item|tool|device|instrument|machine|weapon|sword|gun|vehicle|car|boat|ship|aircraft|footwear|shoe|garment|clothing|dress|hat|jewellery|jewelry|watch|smartphone|computer|container|lens|furniture|toy|animal|mammal|bird|fish|insect|reptile|dog breed|breed|species|deer|whale|horse|plant|tree|flower|shrub|herb|creature|being|monster|spirit|warship|longship|submarine|tank|train|bicycle|motorcycle|truck|bus|rocket|spacecraft|satellite|robot|camera|telephone|phone|lamp|lantern|umbrella|parasol|canopy|bag|handbag|backpack|coat|jacket|shirt|trousers|skirt|scarf|glove|sock|boot|sandal|clog|ring|necklace|bracelet|crown|mineral|gemstone|rock|metal|fungus|mushroom|fox|wolf|bear|lion|tiger|elephant|rabbit|hare|squirrel|owl|eagle|crow|swan|goose|duck|seal|otter|elk|moose|salmon|cod|herring|insect|amphibian|crustacean|marine mammal|ungulate|carnivoran|rodent|primate|cat breed|horse breed|seabird|songbird|bird of prey|conifer|grass|vine|moss|fern|cactus|legendary creature|mythical creature|supernatural being|folklore creature|dragon|troll|fairy|ghost|demon|giant|toolkit|utensil|appliance|gadget|navigational instrument|measuring instrument|musical instrument|string instrument|percussion instrument|wind instrument|drum|keyboard instrument|board game|game piece|vessel|pottery|ceramic|vase|textile|fabric|rug|carpet|blanket',
    ko: '물건|도구|기구|장치|기계|악기|무기|칼|총|탈것|자동차|배|선박|군함|보트|신발|의상|옷|모자|장신구|시계|가구|장난감|동물|새|물고기|곤충|품종|개|식물|나무|꽃|풀|생물|존재|괴물|요정|정령|복식|관모|의복|전통 의상|갑옷|투구|도자기|자기|그릇|항아리|토기|기기|측정기|우량계|물시계|해시계|시계|기구|발명품|가마|수레|군함|전함|철갑선|우산|보석|광물|금속|타악기|현악기|관악기|건반 악기|국악기|견종|개의 품종|맹견|조류|포유류|어류|파충류|양서류|곤충류|버섯|균류|활엽수|침엽수|나무|관목|덩굴식물|국화|요괴|귀신|신수|상상의 동물|전설의 동물',
  },
  Food: {
    en: 'food|dish|cuisine|meal|soup|stew|salad|sauce|bread|sweet roll|cinnamon roll|pastry|viennoiserie|cake|cookie|biscuit|pie|pudding|dessert|sweet|candy|confectionery|chocolate|cheese|sausage|dumpling|noodle|beverage|drink|wine|sparkling wine|beer|spirit drink|liquor|cocktail|tea|coffee|juice|berry|fruit|vegetable|spice|cabbage|dairy product|condiment|snack|porridge|rice dish|pasta|pizza|sandwich|burger|curry|tart|torte|bun|pancake|waffle|jam|marmalade|syrup|honey|seasoning|dip|spread|pickle|preserve|fermented food|fish dish|meat dish|street food|appetizer|side dish|staple food|flatbread|liqueur|brandy|whisky|whiskey|vodka|gin|rum|sake|mead|cider|soft drink|soda|lemonade|mulled wine|punch|smoothie|milkshake|yogurt|butter|ham|bacon|jerky|seafood|fish|shellfish|grain|cereal|nut|bean|legume|edible fruit',
    ko: '음식|요리|찌개|국|탕|반찬|빵|과자|케이크|페이스트리|디저트|떡|술|전통주|막걸리|와인|맥주|음료|차|커피|치즈|열매|과일|채소|양념|김치|젓갈|국수|면|밥|죽|전|구이|볶음|무침|조림|찜|나물|장|간장|된장|고추장|소스|양주|소주|증류주|약주|청주|탁주|곡주|과실주|음료수|전통 음료|간식|주전부리|한과|떡류|분식|국밥|면 요리|냉면|비빔밥|불고기|삼계탕|식혜|수정과|화채|발효 식품|발효식품|장류',
  },
  Term: {
    en: 'term|concept|idea|notion|theory|principle|doctrine|ideology|philosophy|religion|christianity|islam|judaism|buddhism|hinduism|denomination|movement|art movement|style|architectural style|genre|form|poetry form|technique|method|process|practice|procedure|evaluation|system|structure|institution of|law|legal term|court action|writ|tax|degree|academic degree|abbreviation|acronym|title|language|dialect|script|writing system|people|ethnic group|tribe|unit|disease|condition|emotion|feeling|field|discipline|science|branch of science|art form|sport|martial art|game type|word|phrase|expression|idiom|saying|proverb|loanword|neologism|slang|honorific|economic system|political system|economy|social class|class|caste|value|virtue|custom|tradition|etiquette|ritual|rite|sacrament|belief|faith|worldview|mythology|folklore|aesthetic|art style|music genre|literary genre|poetic form|verse form|meter|rhyme|grammar|alphabet|writing system|syllabary|script|letter|number|measure|currency|tax|policy|right|freedom|crime|punishment|sin|status|rank|office|position|qualification|diploma|certificate|exam|examination',
    ko: '용어|개념|사상|이념|이론|원리|학파|철학|종교|교파|분파|양식|사조|장르|형식|기법|방법|과정|제도|체계|법|세금|학위|약어|줄임말|칭호|언어|방언|문자|민족|단위|질병|감정|학풍|학문|분야|체제|관점|주의|사조|무술|무예|스포츠|투기|말|낱말|단어|표현|속담|관용구|외래어|신조어|은어|높임말|계급|신분|계층|덕목|가치|풍습|풍속|관습|전통|예절|의례|의식|신앙|믿음|세계관|신화학|민속|멸칭|비칭|속칭|별칭|애칭|미학|장르|음악|국악|전통 음악|문학 형식|시가|문법|자모|글자|문자 체계|화폐|정책|권리|범죄|형벌|직위|관직|자격|시험|과거',
  },
};
const words = (s) => s.split('|').sort((x, y) => y.length - x.length);
const EN_RE = Object.entries(TYPE_WORDS).map(([type, w]) => [type, new RegExp(`\\b(?:${words(w.en).map((x) => x.replace(/ /g, '\\s+')).join('|')})(?:s|es)?\\b`, 'gi')]);
// Capitalism, Lutheranism, Stoicism: an -ism is an idea.
EN_RE.push(['Term', /\b(?!(?:organ|pr|mechan)isms?\b)[a-z]{3,}isms?\b/gi]);
const KO_WORDS = Object.entries(TYPE_WORDS).flatMap(([type, w]) => words(w.ko).map((k) => [k, type])).sort((x, y) => y[0].length - x[0].length);
// "Series of events", "Line of smartphones": the kind is the part after "of".
const CONTAINER = /^(?:.*\s)?(series|line|type|kind|sort|genus|species|branch|form|variety|family|range|class)$/i;
const CUT = /\s(?:in|of|from|by|for|with|between|on|at|near|that|which|who|whose|where|created|founded|located|based|used|made|held|known|consisting|containing|flavou?red|served|to)\s|[,;:]|\s[-–—]\s/i;

// The kind is the last kind word of the first phrase ("Village in Norway", "American athletic equipment company").
function enType(text) {
  let t = text.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  for (let n = 0; n < 4; n++) {
    const m = t.match(CUT);
    const head = m ? t.slice(0, m.index) : t;
    if (/^(?:form|system) of government\b/i.test(t)) return 'Term';
    if (m && /^\s?of\s$/i.test(m[0]) && CONTAINER.test(head.trim())) { t = t.slice(m.index + m[0].length); continue; }
    let best = null;
    for (const [type, re] of EN_RE) for (const x of head.matchAll(re)) {
      const end = x.index + x[0].length;
      if (!best || end > best.end || (end === best.end && x[0].length > best.len)) best = { type, end, len: x[0].length };
    }
    if (best) return best.type;
    // "1789–1799 sociopolitical change in France": a thing dated with no kind word is something that happened.
    return /^\d{3,4}(?:s|\s?[–-]\s?\d{2,4})?\s/.test(head) ? 'Event' : '';
  }
  return '';
}
// Korean puts the kind last ("강원도에 위치한 산", "대한민국의 여자 가수이자 배우"), so only the end is read: words before it describe it,
// and 시장 in "시장 가치를 합한 것" is not a market. A one-letter kind (산, 섬, 국) counts only as a word by itself, so 생산 is not a mountain.
const KO_PART = /^(?:하나|일종|종류|총칭|부류|갈래)$/;
function koType(text) {
  const t = text.replace(/\([^)]*\)/g, ' ').split(/(?<=[.。])\s|다\.\s?/)[0];
  // "영화, 애니메이션 감독" is one list, but in "한국 최대의 명절, 음력 8월 보름 한가위" the kind is in the first part.
  for (const part of [t, ...t.split(/[,，;]/)]) {
    const g = koEnd(part);
    if (g) return g;
  }
  return '';
}
const KO_TAIL = /(?:이다|입니다|이자|이며|이고|다|은|는|이|가)$/;
function koEnd(t) {
  const toks = t.split(/[\s·ㆍ/]+/).map((x) => x.replace(/[.。]$/, '')).filter(Boolean);
  // "복식의 하나", "분파 중 하나", "식물의 총칭": the kind is the word before.
  if (toks.length > 1 && KO_PART.test(toks.at(-1).replace(KO_TAIL, ''))) {
    toks.pop();
    if (toks.length > 1 && /^(?:중|가운데)$/.test(toks.at(-1))) toks.pop();
    toks[toks.length - 1] = toks.at(-1).replace(/의$/, '');
  }
  const last = toks.at(-1);
  if (!last) return '';
  const prev = toks.length > 1 ? `${toks.at(-2)} ` : '';
  for (const w of [prev + last, prev + last.replace(KO_TAIL, '')]) {
    const hit = KO_WORDS.find(([k]) => (k.length === 1 ? w === k || w.endsWith(` ${k}`) : w.endsWith(k)));
    if (hit) return hit[1];
  }
  return '';
}
// The type of a topic from a short description: a Wikipedia line, or the kind the AI gave. Empty when there is no kind word,
// since a wrong type is worse than none. A long meaning is not a description, so it is not read.
export function guessRefType(...texts) {
  for (const raw of texts) {
    const s = String(raw || '').replace(/^[^:\n]{1,60}:\s+/, '').trim().slice(0, 300);
    if (!s) continue;
    const g = /[\uac00-\ud7a3]/.test(s) ? koType(s) : enType(s);
    if (g) return g;
  }
  return '';
}

// Korean names often have no Korean Wikipedia page. Ask the Korean site first, then translate the name
// to English and search the English site ("산펠레그리노" becomes "San Pellegrino").
export async function lookupReferenceDeep(raw, fetchFn = fetch) {
  const q = String(raw || '').trim();
  let r = await lookupReference(q, fetchFn, ['ko']);
  if (r.length) return r;
  if (/[\uAC00-\uD7A3]/.test(q)) {
    const mt = await translateGoogle(q, 'ko', 'en').catch(() => null);
    const en = mt && mt.text ? String(mt.text).trim() : '';
    if (en && en.toLowerCase() !== q.toLowerCase()) {
      r = await lookupReference(en, fetchFn, ['en']);
      if (r.length) return r.map((x) => ({ ...x, via: en }));
    }
    return [];
  }
  return lookupReference(q, fetchFn, ['en']);
}
