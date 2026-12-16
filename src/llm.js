const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
export const DEFAULT_MODEL = 'gemini-flash-latest';

export class LlmError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function hasKey(cfg) {
  return !!(cfg && cfg.key && cfg.key.trim());
}

export async function geminiCall(cfg, prompt, { json = false } = {}, fetchFn = fetch) {
  if (!hasKey(cfg)) throw new LlmError('nokey', 'API 키가 없어요.');
  const model = (cfg.model || DEFAULT_MODEL).trim();
  let res;
  try {
    res = await fetchFn(`${BASE}${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key.trim() },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, ...(json ? { responseMimeType: 'application/json' } : {}) },
      }),
    });
  } catch {
    throw new LlmError('network', '연결하지 못했어요.');
  }
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json())?.error?.message || ''; } catch {}
    if (res.status === 400 && /api key/i.test(msg)) throw new LlmError('badkey', 'API 키가 올바르지 않아요.');
    if (res.status === 403) throw new LlmError('badkey', '이 API 키로는 쓸 수 없어요.');
    if (res.status === 404) throw new LlmError('model', '모델 이름을 찾지 못했어요. 설정에서 모델 이름을 확인하세요.');
    if (res.status === 429) throw new LlmError('quota', '무료 사용 한도에 도달했어요. 잠시 뒤 다시 해 보세요.');
    throw new LlmError('http', `요청에 실패했어요 (${res.status}).`);
  }
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  if (!text) throw new LlmError('empty', '답이 비어 있어요. 다시 시도해 주세요.');
  return text;
}

export function parseJson(text) {
  const t = String(text).trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    return JSON.parse(t);
  } catch {
    const m = t.match(/\{[\s\S]*\}/);
    if (m) {
      try { return JSON.parse(m[0]); } catch {}
    }
    throw new LlmError('parse', '답을 읽지 못했어요. 다시 시도해 주세요.');
  }
}

export function wordPrompt({ word, sentence, context }) {
  return [
    '당신은 영어 학습자를 돕는 영한 사전입니다. 아래 글에서 선택한 영어 표현의 한국어 뜻을 알려 주세요.',
    '이 문장에서 쓰인 뜻을 우선하고, 한국어 뜻은 짧은 낱말이나 구로 쓰세요. 설명하는 문장으로 쓰지 마세요.',
    '',
    `선택한 표현: ${word}`,
    sentence ? `문장: ${sentence}` : '',
    context && context !== sentence ? `앞뒤 문맥: ${context}` : '',
    '',
    '다음 JSON 한 개만 출력하세요. 다른 글은 쓰지 마세요.',
    '{"lemma":"사전 표제어(기본형, 소문자)","pos":"품사(한국어, 예: 동사)","meaning":"이 문맥에서의 뜻(짧게)","other":"자주 쓰이는 다른 뜻 1~2개(쉼표로 구분, 없으면 빈 문자열)","note":"뉘앙스나 쓰임 한 줄(없으면 빈 문자열)"}',
  ].filter(Boolean).join('\n');
}

export function koWordPrompt(word) {
  return [
    '당신은 한국어 국어사전입니다. 아래 한국어 낱말의 뜻을 알려 주세요.',
    `낱말: ${word}`,
    '뜻은 국어사전처럼 한 문장 이내로 짧고 정확하게 쓰세요. 뜻이 여럿이면 가장 흔한 뜻 하나를 meaning 에 쓰고 나머지는 other 에 쓰세요.',
    '다음 JSON 한 개만 출력하세요.',
    '{"pos":"품사","meaning":"뜻","other":"다른 뜻(없으면 빈 문자열)","example":"짧은 예문 하나"}',
  ].join('\n');
}

export async function aiWord(cfg, args, fetchFn) {
  const j = parseJson(await geminiCall(cfg, wordPrompt(args), { json: true }, fetchFn));
  if (!j || typeof j.meaning !== 'string' || !j.meaning.trim()) throw new LlmError('parse', '답을 읽지 못했어요. 다시 시도해 주세요.');
  return {
    lemma: String(j.lemma || '').toLowerCase().trim(),
    pos: String(j.pos || '').trim(),
    meaning: j.meaning.trim(),
    other: String(j.other || '').trim(),
    note: String(j.note || '').trim(),
  };
}

export async function aiKoWord(cfg, word, fetchFn) {
  const j = parseJson(await geminiCall(cfg, koWordPrompt(word), { json: true }, fetchFn));
  if (!j || typeof j.meaning !== 'string' || !j.meaning.trim()) throw new LlmError('parse', '답을 읽지 못했어요. 다시 시도해 주세요.');
  const senses = [{ pos: String(j.pos || '').trim(), def: j.meaning.trim(), example: String(j.example || '').trim() }];
  if (j.other && String(j.other).trim()) senses.push({ pos: '', def: String(j.other).trim(), example: '' });
  return { ok: true, lemma: word, word, phonetic: '', audio: '', senses };
}

export function aiAsk(cfg, prompt, fetchFn) {
  return geminiCall(cfg, prompt, {}, fetchFn);
}
