import { candidates } from './lemma.js';

export function naverUrl(word, lang) {
  const host = lang === 'ko' ? 'ko.dict.naver.com' : 'en.dict.naver.com';
  return `https://${host}/#/search?query=${encodeURIComponent(word)}`;
}

export function aiPrompt({ word, sentence, context }) {
  const lines = [
    '아래 글에서 선택한 영어 표현이 이 문맥에서 무슨 뜻인지 한국어로 설명해 주세요.',
    '',
    `선택한 표현: ${word}`,
  ];
  if (sentence) lines.push(`문장: ${sentence}`);
  if (context && context !== sentence) lines.push(`앞뒤 문맥: ${context}`);
  lines.push(
    '',
    '다음 순서로 답해 주세요.',
    '1. 이 문맥에서의 뜻',
    '2. 다른 뜻과의 차이',
    '3. 비슷한 표현',
    '4. 쉬운 예문 1개와 번역',
  );
  return lines.join('\n');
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

async function getJson(fetchFn, url) {
  const res = await fetchFn(url);
  if (!res.ok) return null;
  return res.json();
}

export async function lookupEnglish(raw, fetchFn = fetch) {
  const tried = [];
  for (const c of candidates(raw).slice(0, 6)) {
    tried.push(c);
    let json = null;
    try {
      json = await getJson(fetchFn, `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(c)}`);
    } catch {
      return { ok: false, error: 'network', tried };
    }
    const parsed = parseEnglish(json);
    if (parsed) return { ok: true, lemma: c, ...parsed, word: c };
  }
  return { ok: false, error: 'notfound', tried };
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

export function lookup(raw, lang, fetchFn) {
  return lang === 'ko' ? lookupKorean(raw, fetchFn) : lookupEnglish(raw, fetchFn);
}
