import { candidates } from './lemma.js';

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
  if (mode === 'word') {
    const lines = ['아래 글에서 선택한 영어 표현이 이 문맥에서 무슨 뜻인지 한국어로 설명해 주세요.', '', `선택한 표현: ${word}`];
    if (sentence) lines.push(`문장: ${sentence}`);
    if (context && context !== sentence) lines.push(`앞뒤 문맥: ${context}`);
    lines.push('', '다음 순서로 답해 주세요.', '1. 이 문맥에서의 뜻', '2. 다른 뜻과의 차이', '3. 비슷한 표현', '4. 쉬운 예문 1개와 번역');
    return lines.join('\n');
  }
  const m = ASK_MODES[mode] || ASK_MODES.explain;
  const lines = [];
  if (mode === 'free') lines.push(question.trim() || '아래 영어 글의 선택 부분에 대해 설명해 주세요.');
  else lines.push(`아래 영어 글에서 선택한 부분을 ${m.intro}`, question.trim() ? `특히 궁금한 점: ${question.trim()}` : '');
  lines.push('', '[선택한 부분]', text);
  if (context && context !== text) lines.push('', '[앞뒤 문맥]', context);
  if (m.ask.length) lines.push('', '다음 순서로 답해 주세요.', ...m.ask);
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
  for (const e of json) {
    for (const m of e.meanings || []) {
      for (const d of m.definitions || []) {
        if (d.definition) senses.push({ pos: m.partOfSpeech || '', def: d.definition, example: d.example || '' });
      }
    }
  }
  if (!senses.length) return null;
  return { word: entry.word, phonetic: phon, audio, senses };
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
  const parts = ko.groups.slice(0, maxPos).map((g) => `${g.pos ? '[' + g.pos + '] ' : ''}${g.words.slice(0, perPos).join(', ')}`);
  return parts.join(' · ');
}

export async function translateGoogle(text, sl, tl, fetchFn = fetch) {
  const q = String(text).trim();
  if (!q) return null;
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&dt=bd&q=${encodeURIComponent(q)}`;
    return parseGoogle(await getJson(fetchFn, url));
  } catch {
    return null;
  }
}

export async function lookupEnglish(raw, fetchFn = fetch, { google = true } = {}) {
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
  const found = results.find((r) => r.parsed);
  if (found) { hit = { lemma: found.c, parsed: found.parsed }; net = false; }
  const lemma = hit ? hit.lemma : first;
  const ko = !google ? null : lemma && lemma !== first ? await translateGoogle(lemma, 'en', 'ko', fetchFn) : await rawKo;
  if (hit) return { ok: true, lemma, ...hit.parsed, word: lemma, ko };
  if (ko && ko.groups.length) return { ok: true, lemma, word: lemma, phonetic: '', audio: '', senses: [], ko };
  return { ok: false, error: net ? 'network' : 'notfound', tried };
}

export async function lookupKorean(raw, fetchFn = fetch) {
  const word = raw.trim();
  if (!word) return { ok: false, error: 'empty', tried: [] };
  try {
    const json = await getJson(fetchFn, `https://ko.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`);
    const parsed = parseKoWiktionary(json);
    if (parsed) return { ok: true, lemma: word, word, ...parsed };
  } catch {
    return { ok: false, error: 'network', tried: [word] };
  }
  return { ok: false, error: 'notfound', tried: [word] };
}

export function lookup(raw, lang, fetchFn, opts) {
  return lang === 'ko' ? lookupKorean(raw, fetchFn) : lookupEnglish(raw, fetchFn, opts);
}
