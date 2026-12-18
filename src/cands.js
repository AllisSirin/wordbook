import { koMeaning } from './dict.js';

const split = (s) => String(s || '').split(/\s*[,;]\s*/).map((x) => x.trim()).filter(Boolean);

export function buildCandidates({ ai, ko, senses = [], refs = [], refAi = null }) {
  const list = [];
  const seen = new Set();
  const add = (label, text, pos = '', url = '', img = '', ex = '') => {
    const t = String(text || '').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    list.push({ label, text: t, pos, ...(url ? { url } : {}), ...(img ? { img } : {}), ...(ex ? { ex } : {}) });
  };
  if (ai) {
    add('Context', ai.meaning, ai.pos);
    add('Basic', ai.basic, ai.pos);
    if (ai.other) for (const o of split(ai.other).slice(0, 3)) add('Other', o);
  }
  if (ko) {
    if (ko.groups?.length) for (const g of ko.groups.slice(0, 4)) add(ai ? 'Dict' : g.pos || 'Translation', g.words.slice(0, 3).join(', '), g.pos);
    else add('Translation', ko.text);
  }
  if (refAi) {
    const t = [refAi.type ? `[${refAi.type}] ` : '', refAi.what, refAi.meaning ? ` ${refAi.meaning}` : ''].join('');
    add(refAi.uncertain ? 'AI ref · unsure' : 'AI ref', t, 'reference');
  }
  for (const r of refs.slice(0, 3)) add(r.loose ? `Wiki · ${r.wlang} · closest` : `Wiki · ${r.wlang}`, r.desc ? `${r.title}: ${r.desc}` : `${r.title}: ${r.extract}`, 'reference', r.url, r.img || '');
  for (const s of senses.slice(0, 3)) add('English', s.def, s.pos, '', '', s.example || '');
  return list;
}

export function tagOf(label) {
  const l = String(label || '');
  if (/^Wiki/.test(l)) return 'Wiki';
  if (l === 'English') return 'EN';
  if (/^AI|^Context$|^Basic$|^Other$/.test(l)) return 'AI';
  return 'Dict';
}

export function joinMeanings(selected, custom) {
  return [...selected, custom].map((x) => String(x || '').trim()).filter(Boolean).join(' / ');
}

export { koMeaning };
