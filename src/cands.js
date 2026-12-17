import { koMeaning } from './dict.js';

const split = (s) => String(s || '').split(/\s*[,;]\s*/).map((x) => x.trim()).filter(Boolean);

export function buildCandidates({ ai, ko, senses = [] }) {
  const list = [];
  const seen = new Set();
  const add = (label, text, pos = '') => {
    const t = String(text || '').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    list.push({ label, text: t, pos });
  };
  if (ai) {
    add('이 문맥', ai.meaning, ai.pos);
    add('기본 뜻', ai.basic, ai.pos);
    if (ai.other) for (const o of split(ai.other).slice(0, 3)) add('다른 뜻', o);
  }
  if (ko) {
    if (ko.groups?.length) for (const g of ko.groups.slice(0, 4)) add(ai ? '사전' : g.pos || '번역', g.words.slice(0, 3).join(', '), g.pos);
    else add('번역', ko.text);
  }
  if (!list.length) for (const s of senses.slice(0, 2)) add('영영', s.def, s.pos);
  return list;
}

export function joinMeanings(selected, custom) {
  return [...selected, custom].map((x) => String(x || '').trim()).filter(Boolean).join(' / ');
}

export { koMeaning };
