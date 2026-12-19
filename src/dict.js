import { candidates, baseForms } from './lemma.js';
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
  const d = opts.dict === false ? null : await dictLookup(raw).catch(() => null);
  if (d && (d.ko || ((!google || isOffline()) && d.ok))) return d;
  const r = await stored(`en:${String(raw).trim().toLowerCase()}`, 90 * DAY, google && useCache(fetchFn, opts), () => lookupEnglishNet(raw, fetchFn, { google }));
  if (d && d.ok && !(r && r.ok && r.senses && r.senses.length)) return r && r.ok && r.ko ? { ...d, ko: r.ko, ok: true } : d;
  return d && d.full && d.full.length ? { ...r, full: d.full } : r;
}

export async function lookupPhrase(phrase, fetchFn = fetch) {
  const d = await dictLookup(phrase).catch(() => null);
  if (d && d.ko) return d;
  const ko = await translateGoogle(phrase, 'en', 'ko', fetchFn);
  return d ? { ...d, ko, ok: d.ok || !!ko, ...(d.ok || ko ? {} : { error: 'phrase' }) } : { ok: false, error: 'phrase', ko };
}
async function lookupEnglishNet(raw, fetchFn, { google }) {
  const tried = [];
  const cands = candidates(raw);
  const first = cands[0];
  const rawKo = first && google ? translateGoogle(first, 'en', 'ko', fetchFn) : Promise.resolve(null);
  let net = false;
  let hit = null;
  const tryList = cands.slice(0, 4);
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
  if (hit) return { ok: true, lemma, ...hit.parsed, word: lemma, ko };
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

const TYPE_RULES = [
  ['Person', /\b(actor|actress|singer|rapper|footballer|player|coach|politician|president|minister|author|writer|poet|painter|artist|director|businessman|businesswoman|chef|born \d{4}|died \d{4}|musician|composer|scientist|philosopher|king|queen|emperor|model)\b|배우|가수|래퍼|선수|감독|정치인|작가|시인|화가|배우|사업가|요리사|작곡가|과학자|철학자|왕|황제/i],
  ['Food', /\b(dish|food|soup|stew|cuisine|beverage|drink|water brand|mineral water|cheese|wine|champagne(?! house)|beer|cocktail|pastry|dessert|sauce|bread|noodle|snack|candy|chocolate|cake|tea|coffee drink)\b|요리|음식|찌개|국|음료|술|과자|빵|디저트|치즈|와인/i],
  ['Brand', /\b(company|brand|manufacturer|retailer|chain|champagne house|watchmaker|corporation|conglomerate|startup|label|fashion house|restaurant|airline|bank|automaker|car maker|marque)\b|기업|회사|브랜드|제조|체인|패션|식당|은행|항공사/i],
  ['Work', /\b(film|movie|novel|album|song|single|television series|tv series|series|book|play|musical|opera|painting|video game|poem|magazine|newspaper)\b|영화|소설|앨범|노래|드라마|시리즈|책|연극|뮤지컬|게임|잡지/i],
  ['Style', /\b(style|architecture|architectural|movement|genre|fashion|design|art form|school of)\b|양식|건축|사조|장르|스타일|디자인/i],
  ['Event', /\b(war|battle|festival|election|treaty|revolution|ceremony|tournament|championship|conference|incident|massacre)\b|전쟁|전투|축제|선거|혁명|대회|사건/i],
  ['Place', /\b(city|town|village|comune|commune|country|state|province|region|county|district|island|river|mountain|lake|sea|ocean|bay|street|square|park|palace|castle|museum|university|airport|station|capital|neighbourhood|neighborhood|borough|municipality|hotel|church|cathedral)\b|도시|마을|나라|국가|지역|섬|강|산|호수|바다|거리|광장|공원|궁전|성|박물관|대학|공항|역|수도|구|읍|면/i],
];
// Guess what kind of name this is from a short description (Wikipedia line or AI note). Empty when unsure.
export function guessRefType(...texts) {
  const t = texts.filter(Boolean).join(' ').slice(0, 400);
  if (!t) return '';
  for (const [name, re] of TYPE_RULES) if (re.test(t)) return name;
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
