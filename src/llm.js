import { REF_TYPES } from './dict.js';
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
// New free keys can no longer use the 2.5 models, so the 3.x Flash-Lite models come first.
// A model that answers is remembered for the session so later calls do not retry the dead ones.
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODELS = ['gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-2.5-flash-lite'];
let lastGood = '';
export const forgetModel = () => { lastGood = ''; };

export class LlmError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const hasGemini = (cfg) => !!(cfg && cfg.key && cfg.key.trim());
export const hasBackup = (cfg) => !!(cfg && cfg.backupKey && cfg.backupKey.trim());
export function hasKey(cfg) {
  return hasGemini(cfg) || hasBackup(cfg);
}

// Second free AI. Groq speaks the common chat format and allows calls from a web page.
// Each model has its own daily allowance, so a full one passes the request to the next.
const BACKUP_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const BACKUP_MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'];

export async function backupCall(cfg, prompt, opts = {}, fetchFn = fetch) {
  return (await backupAnswer(cfg, prompt, opts, fetchFn)).text;
}

// `cut` is why an answer stopped short of its end (a length limit, a stream that just ended), or '' when it finished.
async function backupAnswer(cfg, prompt, opts, fetchFn) {
  if (!hasBackup(cfg)) throw new LlmError('nokey', 'No backup AI key.');
  const models = (cfg.backupModel || '').trim() ? [cfg.backupModel.trim()] : BACKUP_MODELS;
  let last = null;
  for (const model of models) {
    let res;
    try {
      const init = { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.backupKey.trim() }, body: JSON.stringify({ model, temperature: 0.2, ...(opts.max ? { max_tokens: Math.max(opts.max, 600) } : {}), messages: [{ role: 'user', content: prompt }] }) };
      if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) init.signal = AbortSignal.timeout(opts.timeout || 20000);
      res = await fetchFn(BACKUP_URL, init);
    } catch (e) {
      throw e && e.name === 'TimeoutError' ? new LlmError('timeout', 'The backup AI took too long. Try again.') : new LlmError('network', 'Could not connect. Check your internet.');
    }
    if (res.status === 401 || res.status === 403) throw new LlmError('badkey', 'The backup AI key is not valid.');
    if (res.status === 404 || res.status === 429 || res.status === 400) { last = res.status; continue; }
    if (!res.ok) throw new LlmError('http', `Backup AI request failed (${res.status})`);
    const c = (await res.json())?.choices?.[0];
    const text = String(c?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (!text) throw new LlmError('empty', 'Empty answer. Try again.');
    return { text, cut: c?.finish_reason && c.finish_reason !== 'stop' ? c.finish_reason : '' };
  }
  throw new LlmError(last === 429 ? 'quota' : 'http', last === 429 ? 'The backup AI free quota is reached too. Try again later.' : 'The backup AI could not answer. Check its key and model in Settings.');
}

const PASS = new Set(['quota', 'busy', 'timeout', 'http', 'model']);
async function withBackup(cfg, primary, backup) {
  if (!hasGemini(cfg)) return backup();
  try {
    return await primary();
  } catch (e) {
    if (hasBackup(cfg) && e instanceof LlmError && PASS.has(e.code)) {
      try { return await backup(); } catch (e2) { if (e2 instanceof LlmError && e2.code === 'badkey') throw e2; throw e; }
    }
    throw e;
  }
}

// A streamed answer can take longer than the wait for the first reply; its timer stops once the reply starts (`stream`).
async function post(cfg, endpoint, body, fetchFn, timeoutMs = 20000, { stream = false } = {}) {
  let model = (cfg.model || '').trim() || (lastGood && FALLBACK_MODELS.concat(DEFAULT_MODEL).includes(lastGood) ? lastGood : DEFAULT_MODEL);
  const url0 = () => `${BASE}${encodeURIComponent(model)}:${endpoint}`;
  const send = async (b) => {
    const url = url0();
    try {
      const init = { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key.trim() }, body: JSON.stringify(b) };
      if (stream && typeof AbortController !== 'undefined') {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), timeoutMs);
        init.signal = ac.signal;
        try { return await fetchFn(url, init); }
        catch (e) { if (ac.signal.aborted) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); throw e; }
        finally { clearTimeout(timer); }
      }
      if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) init.signal = AbortSignal.timeout(timeoutMs);
      return await fetchFn(url, init);
    } catch (e) {
      if (e && e.name === 'TimeoutError') throw new LlmError('timeout', 'The AI took too long. Try again or change the model.');
      throw new LlmError('network', 'Could not connect. Check your internet.');
    }
  };
  let res = await send(body);
  if (res.status === 503 || res.status === 500) {
    await new Promise((r) => setTimeout(r, 500));
    res = await send(body);
  }
  if ((res.status === 404 || res.status === 429) && !(cfg.model || '').trim()) {
    for (const m of [DEFAULT_MODEL, ...FALLBACK_MODELS].filter((x) => x !== model)) {
      model = m;
      res = await send(body);
      if (res.status !== 404 && res.status !== 429) break;
    }
  }
  if (res.ok && !(cfg.model || '').trim()) lastGood = model;
  if (res.status === 400 && body.generationConfig?.thinkingConfig) {
    let msg = '';
    try { msg = (await res.clone().json())?.error?.message || ''; } catch {}
    // Some models refuse a thinking budget of 0 with only "invalid argument": retry without it.
    if (!/api key/i.test(msg)) {
      const { thinkingConfig, ...rest } = body.generationConfig;
      res = await send({ ...body, generationConfig: rest });
    }
  }
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json())?.error?.message || ''; } catch {}
    if (res.status === 400 && /api key/i.test(msg)) throw new LlmError('badkey', 'The API key is not valid.');
    if (res.status === 403) throw new LlmError('badkey', 'This API key cannot be used.');
    if (res.status === 404) throw new LlmError('model', 'Model not found for this key. Open Settings and type a model name such as gemini-flash-latest.');
    if (res.status === 429) throw new LlmError('quota', 'Free quota reached. Try again later.');
    if (res.status === 503) throw new LlmError('busy', 'The AI server is busy. Try again later.');
    throw new LlmError('http', `Request failed (${res.status})${msg ? ': ' + msg.slice(0, 120) : ''}`);
  }
  return res;
}

function bodyOf(prompt, { json = false, max } = {}) {
  return {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.2,
      thinkingConfig: { thinkingBudget: 0 },
      ...(max ? { maxOutputTokens: max } : {}),
      ...(json ? { responseMimeType: 'application/json' } : {}),
    },
  };
}

const textOf = (data) => (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
const cutOf = (finish) => (finish === 'STOP' ? '' : finish || 'none');

export async function geminiCall(cfg, prompt, opts = {}, fetchFn = fetch) {
  if (!hasKey(cfg)) throw new LlmError('nokey', 'No API key.');
  return withBackup(cfg, async () => {
    const res = await post(cfg, 'generateContent', bodyOf(prompt, opts), fetchFn, opts.timeout || 12000);
    const text = textOf(await res.json()).trim();
    if (!text) throw new LlmError('empty', 'Empty answer. Try again.');
    return text;
  }, () => backupCall(cfg, prompt, opts, fetchFn));
}

export async function geminiStream(cfg, prompt, onText, fetchFn = fetch) {
  if (!hasKey(cfg)) throw new LlmError('nokey', 'No API key.');
  return withBackup(cfg, () => geminiStreamOnly(cfg, prompt, onText, fetchFn), async () => {
    const r = await backupAnswer(cfg, prompt, { timeout: 30000 }, fetchFn);
    onText(r.text);
    return r;
  });
}

async function geminiStreamOnly(cfg, prompt, onText, fetchFn) {
  const res = await post(cfg, 'streamGenerateContent?alt=sse', bodyOf(prompt), fetchFn, 20000, { stream: true });
  if (!res.body || !res.body.getReader) {
    const data = await res.json();
    const t = textOf(data).trim();
    if (!t) throw new LlmError('empty', 'Empty answer. Try again.');
    onText(t);
    return { text: t, cut: cutOf(data?.candidates?.[0]?.finishReason) };
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let full = '';
  let finish = '';
  const eat = (line) => {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    try {
      const data = JSON.parse(payload);
      const t = textOf(data);
      finish = data?.candidates?.[0]?.finishReason || finish;
      if (t) { full += t; onText(full); }
    } catch {}
  };
  // Stopped only when nothing arrives for a while, not for being long.
  const IDLE = 30000;
  for (;;) {
    let idle;
    const quiet = new Promise((_, no) => { idle = setTimeout(() => { reader.cancel().catch(() => {}); no(new LlmError('timeout', 'The AI stopped answering partway. Try again.')); }, IDLE); });
    let got;
    try { got = await Promise.race([reader.read(), quiet]); }
    catch (e) { if (e instanceof LlmError) throw e; throw new LlmError('network', 'The connection dropped partway through the answer. Try again.'); }
    finally { clearTimeout(idle); }
    const { done, value } = got;
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const l of lines) eat(l.replace(/\r$/, ''));
  }
  if (buf) eat(buf.replace(/\r$/, ''));
  if (!full.trim()) throw new LlmError('empty', 'Empty answer. Try again.');
  return { text: full, cut: cutOf(finish) };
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
    throw new LlmError('parse', 'Could not read the answer. Try again.');
  }
}

export function wordPrompt({ word, sentence, context }) {
  return [
    `당신은 영어 학습자를 돕는 영한 사전입니다. 아래 ${sentence ? '글에서 선택한 ' : ''}영어 표현의 한국어 뜻을 알려 주세요.`,
    `${sentence ? '이 문장에서 쓰인 뜻을 우선하고, 한국어' : '가장 흔히 쓰이는 뜻을 우선하고, 한국어'} 뜻은 짧은 낱말이나 구로 쓰세요. 설명하는 문장으로 쓰지 마세요.`,
    '',
    `${sentence ? '선택한 ' : ''}표현: ${word}`,
    sentence ? `문장: ${sentence}` : '',
    context && context !== sentence ? `앞뒤 문맥: ${context}` : '',
    '',
    '다음 JSON 한 개만 출력하세요. 다른 글은 쓰지 마세요.',
    '{"lemma":"사전 표제어(기본형, 소문자)","pos":"품사(한국어, 예: 동사)","meaning":"이 문맥에서의 뜻(짧은 낱말이나 구)","basic":"이 낱말의 가장 기본적인 뜻(문맥 뜻과 같으면 빈 문자열)","other":"자주 쓰이는 다른 뜻 1~2개(쉼표로 구분, 없으면 빈 문자열)","note":"뉘앙스나 쓰임 한 줄(없으면 빈 문자열)"}',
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

const wordCache = new Map();

export function refPrompt({ word, sentence, context }) {
  return [
    '당신은 외국 책을 읽는 한국인 독자를 돕는 해설자입니다. 아래 글에 나온 고유한 이름(사람, 지역, 브랜드, 음식, 작품, 단체 등)이 무엇이고, 이 글에서 어떤 의미로 쓰였는지 설명해 주세요.',
    '단순한 사전식 설명에서 끝내지 말고, 이 이름이 독자에게 불러일으키는 연상(계층, 지역색, 시대, 이미지, 분위기)과 이 문맥에서 작가가 그 이름으로 말하려는 바를 쓰세요.',
    '모르거나 확실하지 않으면 지어내지 말고 uncertain 을 true 로 하세요.',
    'kind 는 다음 중 하나의 영어 이름입니다. 맞는 것이 없으면 빈 문자열로 두세요. Person(사람, 등장인물, 이름), Place(나라, 도시, 마을, 건물), Organization(회사, 브랜드, 단체), Event(전쟁, 축제, 사건), Work(책, 영화, 노래), Thing(물건, 동물, 식물), Food(음식, 음료), Term(개념, 제도, 종교, 줄임말).',
    '',
    `이름: ${word}`,
    sentence ? `문장: ${sentence}` : '',
    context && context !== sentence ? `앞뒤 문맥: ${context}` : '',
    '',
    '다음 JSON 한 개만 출력하세요.',
    '{"kind":"Organization","type":"종류(예: 미국 의류 브랜드, 영국 정치인)","what":"무엇인지 한 문장","meaning":"이 문맥에서의 의미와 연상, 한두 문장","uncertain":false}',
  ].filter(Boolean).join('\n');
}
const refAiCache = new Map();
export async function aiRef(cfg, args, fetchFn) {
  const ck = `${cfg.model || ''}|${args.word}|${args.sentence || ''}`;
  if (refAiCache.has(ck)) return refAiCache.get(ck);
  const j = parseJson(await geminiCall(cfg, refPrompt(args), { json: true, max: 600 }, fetchFn));
  if (!j || typeof j.what !== 'string' || !j.what.trim()) throw new LlmError('parse', 'Could not read the answer. Try again.');
  const kind = String(j.kind || '').trim();
  const out = { kind: REF_TYPES.includes(kind) ? kind : '', type: String(j.type || '').trim(), what: j.what.trim(), meaning: String(j.meaning || '').trim(), uncertain: j.uncertain === true };
  refAiCache.set(ck, out);
  return out;
}

export async function aiWord(cfg, args, fetchFn) {
  const ck = `${cfg.model || ''}|${args.word}|${args.sentence || ''}`;
  if (wordCache.has(ck)) return wordCache.get(ck);
  const j = parseJson(await geminiCall(cfg, wordPrompt(args), { json: true, max: 400 }, fetchFn));
  if (!j || typeof j.meaning !== 'string' || !j.meaning.trim()) throw new LlmError('parse', 'Could not read the answer. Try again.');
  const out = {
    lemma: String(j.lemma || '').toLowerCase().trim(),
    pos: String(j.pos || '').trim(),
    meaning: j.meaning.trim(),
    basic: String(j.basic || '').trim(),
    other: String(j.other || '').trim(),
    note: String(j.note || '').trim(),
  };
  wordCache.set(ck, out);
  return out;
}

export async function aiExample(cfg, { word, meaning, pos }, fetchFn) {
  const p = `Write one natural English sentence (8 to 16 words) that uses the word "${word}"${pos ? ` as a ${pos}` : ''}${meaning ? ` in the sense "${String(meaning).slice(0, 80)}"` : ''}. Use the word itself or a regular inflection of it. Do not explain anything. Reply with the sentence only.`;
  const t = (await geminiCall(cfg, p, { max: 80, timeout: 5000 }, fetchFn)).split('\n')[0].replace(/^["'\s]+|["'\s]+$/g, '');
  return t.split(/\s+/).length >= 4 ? t : '';
}

export async function aiKoWord(cfg, word, fetchFn) {
  const j = parseJson(await geminiCall(cfg, koWordPrompt(word), { json: true }, fetchFn));
  if (!j || typeof j.meaning !== 'string' || !j.meaning.trim()) throw new LlmError('parse', 'Could not read the answer. Try again.');
  const senses = [{ pos: String(j.pos || '').trim(), def: j.meaning.trim(), example: String(j.example || '').trim() }];
  if (j.other && String(j.other).trim()) senses.push({ pos: '', def: String(j.other).trim(), example: '' });
  return { ok: true, lemma: word, word, phonetic: '', audio: '', senses };
}

export function aiAsk(cfg, prompt, onText, fetchFn) {
  return geminiStream(cfg, prompt, onText || (() => {}), fetchFn);
}
