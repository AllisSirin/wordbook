// Sets of words close in meaning, studied side by side: rows of words, each with its meaning, an example
// and the words it is easily mixed up with. Kept apart from the saved words: a set's words need not be saved.
// A set is written and read as plain text, so a list made elsewhere, or an AI's answer, can be pasted in.

// The sample is on another topic and grouped by meaning: a sample on the topic itself, grouped by how
// the feeling shows, made the AI copy that split for every word.
export const SHAPE = [
  '## 조금 짜증 나다',
  'annoyed: 일이 뜻대로 안 되어 조금 짜증이 나다',
  '- 예: I was annoyed by the noise.',
  '- irritated: irritated 는 짜증이 계속 쌓이는 느낌이다',
  '',
  '## 옳지 않은 일에 분개하다',
  'indignant (formal): 부당한 대우에 분개하다',
  '- 예: She was indignant at the unfair decision.',
  '- angry: angry 는 까닭을 가리지 않는 보통 말이다',
].join('\n');

export const LOOK_ROW = '꼴이 닮은 말';
const LOOK = /꼴|형태|철자|look.?alike|spell/i;
const EX = /^(예문?|예시|example|ex|e\.g\.?)\s*[:：.]\s*/i;
const TAGS = { formal: 'formal', informal: 'informal', 격식: 'formal', 문어: 'formal', 구어: 'informal', 비격식: 'informal' };
const TERM = String.raw`[A-Za-z][A-Za-z'’ .\-/]*?`;
const WORD_LINE = new RegExp(String.raw`^(${TERM})\s*(?:\(([^)]{1,20})\))?\s*(?::|：|\s[-–—]\s)\s*(.+)$`);
const VS = /^(?:vs\.?\s+|비교\s*[:：]?\s*)/i;

export const termKey = (t) => String(t || '').toLowerCase().replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim();
const keysOf = (t) => [termKey(t), ...String(t).split('/').map(termKey)].filter(Boolean);
const tagOf = (s) => { const k = String(s || '').trim().toLowerCase(); return TAGS[k] || ''; };

const clean = (l) => l.replace(/\*\*|__|`/g, '').replace(/\s+$/, '');
const bulletOf = (l) => { const m = /^(\s*)([-•*·]|\d+[.)])\s+(.*)$/.exec(l); return m ? { indent: m[1].length, mark: m[2], rest: m[3] } : null; };

function wordFrom(s) {
  const m = WORD_LINE.exec(s.trim());
  if (!m) return null;
  const w = m[1].trim().replace(/\s*\/\s*/g, ' / ');
  if (!/[a-z]/i.test(w) || w.split(' ').length > 6) return null;
  let tag = tagOf(m[2]);
  let mean = m[3].trim();
  const lead = /^\(([^)]{1,20})\)\s*/.exec(mean);
  if (!tag && lead && lead[1].split(/[·,/]/).some(tagOf)) tag = tagOf(lead[1].split(/[·,/]/).find(tagOf));
  return { w, ...(tag ? { tag } : {}), m: mean, ex: '', cf: [] };
}

// A Korean set is lighter: words or expressions, each with at most a line on how it differs, and rows only if wanted.
// Brackets inside an expression stay ("코웃음(을) 치다"); only a known tag at the end is read as a tag.
const KO_LINE = /^(.+?)\s*(?:[:：]|\s[-–—]\s)\s*(.*)$/;
function koTerm(s) {
  let w = String(s || '').trim().replace(/[.。]$/, '');
  let tag = '';
  const t = /\s*\(([^)]{1,20})\)$/.exec(w);
  if (t && tagOf(t[1])) { tag = tagOf(t[1]); w = w.slice(0, t.index).trim(); }
  if (!w || w.length > 30 || w.split(/\s+/).length > 6 || /[.!?。]/.test(w)) return null;
  return { w, ...(tag ? { tag } : {}), m: '', ex: '', cf: [] };
}
function parseKo(text) {
  const rows = [];
  const left = [];
  let row = null;
  let word = null;
  const put = (w) => { if (!row) { row = { name: '', words: [] }; rows.push(row); } row.words.push(w); word = w; };
  for (const raw of String(text || '').split(/\r?\n/).map(clean)) {
    if (!raw.trim() || /^[-=_*]{3,}$/.test(raw.trim())) continue;
    const h = /^\s*#{1,6}\s*(.+)$/.exec(raw);
    if (h) { row = { name: h[1].replace(/[:：]\s*$/, '').trim(), words: [] }; rows.push(row); word = null; continue; }
    const b = bulletOf(raw);
    const body = b ? b.rest : raw.trim();
    const ex = EX.exec(body);
    if (ex) { if (word && !word.ex) word.ex = body.slice(ex[0].length).trim(); else left.push(raw.trim()); continue; }
    const m = KO_LINE.exec(body);
    if (m && !m[2].trim()) { row = { name: m[1].trim(), words: [] }; rows.push(row); word = null; continue; }
    if (m) {
      const w = koTerm(m[1]);
      if (w) { w.m = m[2].trim(); put(w); continue; }
    }
    const many = body.split(/\s*[,，、]\s*/).filter(Boolean).map(koTerm);
    if (many.length && many.every(Boolean)) { many.forEach(put); continue; }
    left.push(raw.trim());
  }
  return { rows: rows.filter((r) => r.words.length), left };
}

// Reads the text into rows. A line that fits nowhere is handed back in `left`, so nothing is dropped without being shown.
export function parseSet(text, lang = 'en') {
  if (lang === 'ko') return parseKo(text);
  const rows = [];
  const left = [];
  let row = null;
  let word = null;
  let wordIndent = -1;
  let wordBulleted = false;
  const newRow = (name) => { row = { name: name.trim(), words: [] }; if (LOOK.test(row.name)) row.look = true; rows.push(row); word = null; return row; };
  const lines = String(text || '').split(/\r?\n/).map(clean);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim() || /^[-=_*]{3,}$/.test(raw.trim())) continue;
    const h = /^\s*#{1,6}\s*(.+)$/.exec(raw);
    if (h) { newRow(h[1].replace(/[:：]\s*$/, '')); continue; }
    const b = bulletOf(raw);
    const body = b ? b.rest : raw.trim();
    // Under a word, a deeper bullet, or any bullet when the word itself had none, is about that word.
    const under = word && b && !/^\d/.test(b.mark) && (!wordBulleted || b.indent > wordIndent);
    if (under) {
      const ex = EX.exec(body);
      if (ex) { if (!word.ex) word.ex = body.slice(ex[0].length).trim(); else left.push(raw.trim()); continue; }
      const c = WORD_LINE.exec(body.replace(VS, '').trim());
      if (c) { word.cf.push({ w: c[1].trim(), d: c[3].trim() }); continue; }
      if (!word.ex && /^[A-Z"“].*[a-z].*[.!?"”]$/.test(body) && !/[가-힣]/.test(body)) { word.ex = body; continue; }
      left.push(raw.trim());
      continue;
    }
    const w = wordFrom(body);
    if (w) {
      if (!row) newRow('');
      row.words.push(w);
      word = w;
      wordIndent = b ? b.indent : -1;
      wordBulleted = !!b;
      continue;
    }
    // A short line with no meaning after it names the row the next words go in ("1. 말로 비웃다", "꼴이 닮은 말").
    const next = lines.slice(i + 1).find((l) => l.trim());
    if (body.length <= 60 && !/[.。]$/.test(body) && next && wordFrom((bulletOf(next) || { rest: next }).rest)) { newRow(body.replace(/[:：]\s*$/, '')); continue; }
    left.push(raw.trim());
  }
  return { rows: rows.filter((r) => r.words.length), left };
}

export function setText(set) {
  const out = [];
  for (const r of set.rows || []) {
    if (out.length) out.push('');
    if (r.name || (set.rows.length > 1)) out.push('## ' + (r.name || 'Other'));
    for (const w of r.words) {
      out.push(`${w.w}${w.tag ? ` (${w.tag})` : ''}${w.m ? ': ' + w.m : ''}`);
      if (w.ex) out.push('- 예: ' + w.ex);
      for (const c of w.cf || []) out.push(`- ${c.w}: ${c.d}`);
    }
  }
  return out.join('\n');
}

export const allWords = (set) => (set.rows || []).flatMap((r) => r.words);
export function findIn(set, term) {
  const want = keysOf(term);
  return allWords(set).find((w) => keysOf(w.w).some((k) => want.includes(k))) || null;
}
export function lacking(set) {
  const ws = allWords(set);
  return { words: ws.length, m: ws.filter((w) => !w.m).length, ex: ws.filter((w) => !w.ex).length, cf: ws.filter((w) => !(w.cf || []).length).length };
}

export function makePrompt(topic) {
  return [
    '아래 말과 뜻이 비슷한 영어 표현을 모아, 한국인 학습자가 뉘앙스 차이를 공부할 수 있게 정리해 주세요.',
    '',
    `말: ${String(topic).trim()}`,
    '',
    '- 실제로 자주 쓰는 것만 15~25개. 비슷한 말이 적으면 더 적어도 됩니다. 영어 말이면 그 말도 넣으세요.',
    '- 먼저 이 말이 쓰이는 뜻을 3~5갈래로 나누고, 한 갈래를 한 줄로 쓰세요. 줄 이름은 그 줄 말들이 함께 가진 뜻을 한국어로 짧게.',
    '- 같은 줄 말끼리는 적어도 한 문장에서 서로 바꿔 써도 뜻이 통해야 합니다. 바꿔 쓸 수 없으면 다른 줄로 옮기세요. 품사나 철자로 줄을 나누지 마세요.',
    '- 말 하나는 한 줄에만 쓰고, 여러 뜻에 걸치면 가장 자주 쓰는 뜻의 줄에 두세요.',
    '- 줄 안에서는 가벼운 말부터 센 말 순서로.',
    '- 말마다: 한국어 뜻 한 줄, 쉬운 영어 예문 하나, 가장 헷갈리는 말 1~3개와 그 차이 한 줄(한국어).',
    '- 딱딱한 말은 말 뒤에 (formal), 편한 말은 (informal).',
    `- 뜻은 다른데 꼴이 닮아 헷갈리는 말이 있으면 맨 끝 「## ${LOOK_ROW}」 에 같은 꼴로 따로 쓰세요.`,
    '- 아래 꼴 그대로 쓰고, 다른 말은 쓰지 마세요. 아래 예는 「화나다」로 든 것이니 그 말들은 가져오지 마세요.',
    '',
    SHAPE,
  ].join('\n');
}

export function fillPrompt(set) {
  return [
    '아래는 뜻이 비슷한 영어 표현을 정리한 목록입니다. 빠진 것만 채워 주세요.',
    '',
    '- 예문(「- 예:」 줄)이 없는 말에는 쉬운 영어 예문 하나.',
    '- 헷갈리는 말(「- 말: 차이」 줄)이 없는 말에는 이 목록에서 가장 헷갈리는 말 1~3개와 그 차이 한 줄(한국어).',
    '- 이미 있는 줄 이름, 말, 뜻, 예문, 차이는 바꾸지 말고, 말을 더하거나 빼지 마세요.',
    '- 목록 전체를 아래 꼴 그대로 다시 쓰고, 다른 말은 쓰지 마세요.',
    '',
    SHAPE,
    '',
    '목록:',
    '',
    setText(set),
  ].join('\n');
}

// Takes from `answer` only what `set` is missing, word by word: what is already there is never changed.
export function fillSet(set, answer) {
  let filled = 0;
  const rows = (set.rows || []).map((r) => ({ ...r, words: r.words.map((w) => {
    const a = findIn(answer, w.w);
    if (!a) return w;
    const n = { ...w, cf: [...(w.cf || [])] };
    if (!n.m && a.m) { n.m = a.m; filled++; }
    if (!n.ex && a.ex) { n.ex = a.ex; filled++; }
    if (!n.cf.length && (a.cf || []).length) { n.cf = a.cf.map((c) => ({ ...c })); filled++; }
    if (!n.tag && a.tag) n.tag = a.tag;
    return n;
  }) }));
  return { set: { ...set, rows }, filled };
}

const KO_SHAPE = [
  '화나다: 가장 넓게 쓰는 보통 말',
  '성나다: 화가 겉으로 드러난 쪽',
  '분개하다 (formal): 옳지 않은 일에 몹시 화내는 쪽',
  '열받다 (informal): 말로 쓰는 편한 말',
].join('\n');

export function makeKoPrompt(topic) {
  return [
    '아래 말과 뜻이 비슷한 한국어 낱말과 표현을 모아 주세요.',
    '',
    `말: ${String(topic).trim()}`,
    '',
    '- 실제로 자주 쓰는 것만 8~15개. 비슷한 말이 적으면 더 적어도 됩니다. 이 말도 넣으세요.',
    '- 말마다 다른 말과 어떻게 다른지 한 줄만. 예문은 쓰지 마세요.',
    '- 뜻이 뚜렷이 여러 갈래로 갈릴 때만 「## 갈래 이름」 줄로 나누세요.',
    '- 딱딱한 말은 말 뒤에 (formal), 편한 말은 (informal).',
    '- 아래 꼴 그대로 쓰고, 다른 말은 쓰지 마세요. 아래 예는 「화나다」로 든 것이니 그 말들은 가져오지 마세요.',
    '',
    KO_SHAPE,
  ].join('\n');
}

export function fillKoPrompt(set) {
  return [
    '아래는 뜻이 비슷한 한국어 말 목록입니다. 「말: 차이」 꼴로 차이가 적혀 있지 않은 말에만, 다른 말과 어떻게 다른지 한 줄을 채워 주세요.',
    '',
    '- 이미 있는 줄 이름, 말, 차이는 바꾸지 말고, 말을 더하거나 빼지 마세요. 예문은 쓰지 마세요.',
    '- 목록 전체를 아래 꼴 그대로 다시 쓰고, 다른 말은 쓰지 마세요.',
    '',
    KO_SHAPE,
    '',
    '목록:',
    '',
    setText(set),
  ].join('\n');
}
