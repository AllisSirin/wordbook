// Sentence review: saved sentences come back on their own schedule, apart from word review.
// The front is the sentence with the parts you were stuck on marked; the back is the saved explanation.
import { isDue } from './srs.js';
import { hasLong } from './store.js';
import { sameWords } from './text.js';

export const isSent = (w) => w.kind === 'sent' && !!w.surface;

// A sentence's explanation is its Break down answer; without one, the first other answer kept with it, shown with its kind.
// The light record says whether there is one; the text needs the whole record.
export const hasExplanation = (w) => hasLong(w, 'drill') || hasLong(w, 'answers');
export function explanationOf(w) {
  if (hasLong(w, 'drill')) return { text: w.drill || '', mode: 'drill' };
  const a = Array.isArray(w.answers) && w.answers[0];
  return a ? { text: a.text || '', mode: a.mode, at: a.at } : null;
}
export const otherAnswers = (w) => (Array.isArray(w.answers) ? (hasLong(w, 'drill') ? w.answers : w.answers.slice(1)) : []);

export function dueSentences(words, now = Date.now(), limit = Infinity) {
  return words.filter((w) => isSent(w) && w.srs && isDue(w.srs, now)).sort((a, b) => a.srs.due - b.srs.due).slice(0, limit);
}

export function upcomingSentences(words, now = Date.now(), limit = Infinity) {
  return words.filter((w) => isSent(w) && w.srs && !isDue(w.srs, now)).sort((a, b) => a.srs.due - b.srs.due).slice(0, limit);
}

// The sentence with each stuck part in <mark>; `esc` escapes the text for HTML.
export function markParts(sentence, focus, esc) {
  let h = esc(sentence);
  for (const f of (focus || []).filter((x) => !sameWords(x, sentence)).sort((a, b) => b.length - a.length)) {
    const e = esc(f);
    if (!e) continue;
    // As a word of its own first: "he" is not the "he" in "The".
    const own = new RegExp(`(?<![\\p{L}\\p{N}&#])${e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').exec(h);
    const i = own ? own.index : h.toLowerCase().indexOf(e.toLowerCase());
    if (i >= 0 && !/<mark>[^<]*$/.test(h.slice(0, i))) h = `${h.slice(0, i)}<mark>${h.slice(i, i + e.length)}</mark>${h.slice(i + e.length)}`;
  }
  return h;
}

// The question for the AI: work through the parts you were stuck on, inside the whole sentence.
export function drillPrompt({ sentence, focus = [], note = '', context = '' }) {
  const parts = (focus || []).filter((f) => f && !sameWords(f, sentence));
  const lines = ['아래 영어 문장을 읽다가 막혔습니다. 번역만 하지 말고, 제가 왜 막혔을지 짚어 가며 풀어 주세요.', '', '[문장]', sentence];
  if (parts.length) lines.push('', '[막힌 부분]', ...parts.map((p) => `- ${p}`));
  if (note.trim()) lines.push('', '[궁금한 점]', note.trim());
  if (context && context !== sentence) lines.push('', '[앞뒤 문맥]', context);
  lines.push('', '다음 순서로 짧게 답해 주세요.');
  lines.push(parts.length ? '1. 막힌 부분마다: 이 문장 안에서의 뜻, 문법 역할(무엇이 무엇을 꾸미는지, 생략·도치 등), 한국인이 헷갈리는 이유' : '1. 문장을 의미 단위(구·절)로 끊어 각 단위의 뜻과 문법 역할, 헷갈리기 쉬운 점');
  lines.push('2. 문장의 뼈대: 주어와 동사, 나머지가 어디에 붙는지 한 줄로');
  lines.push('3. 자연스러운 한국어 번역 한 줄');
  lines.push('4. 같은 구조의 쉬운 예문 1개와 번역');
  lines.push('서론 없이 바로 1번부터 시작하고, 표는 쓰지 마세요.');
  return lines.join('\n');
}
