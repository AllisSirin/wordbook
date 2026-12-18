// The whole dictionary-file entry, shown one dictionary at a time with a tab for each,
// and its lines laid out by kind: headline, numbered meaning, example, section heading.

export const SHORT = { K: 'English-Korean', Q: 'Quick', C: 'COBUILD', L: 'Longman', M: 'Macmillan', O: 'Oxford', S: 'Collocations', A: 'Idioms', D: 'Idioms (Cambridge)' };

const HEAD = /^(Thesaurus|Word Origin|Which Word|Example Bank|Idioms|Collocations|Extra Examples|Language Bank|Culture|Note|Vocabulary|Grammar|Usage|Express Yourself|Verb forms|Topic|Synonyms|Word Family|Wordfamily|Phrasal Verbs?|Derived|Compare|Study Tip|Special)\b/;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function lineKind(raw, first) {
  const l = raw.trim();
  if (!l) return '';
  if (first) return 'hw';
  if (/^[•▪ㆍ]/.test(l)) return 'ex';
  if (HEAD.test(l) || /^\[(동의어|어원|참고)/.test(l)) return 'hd';
  if (/^[－-]\s*[a-z]/.test(l) || /^(?:[a-z]+)?\d+[a-z]?[.)]?\s/.test(l)) return 'sn';
  return 'tx';
}

export function entryHtml(text) {
  return String(text).split('\n').map((raw, i) => {
    const k = lineKind(raw, i === 0);
    return k ? `<div class="f-${k}">${esc(raw.trim().replace(/^[•▪ㆍ]\s*/, ''))}</div>` : '';
  }).join('');
}

// One tab per dictionary that has text. Text with no dictionary letter goes above the tabs.
export function tabsOf(full) {
  const top = full.filter((f) => !f.tag).map((f) => f.text);
  const tabs = full.filter((f) => f.tag);
  return { top, tabs };
}

// `want` is a tab number, or a dictionary letter (its first entry opens).
export function fullHtml(full, want = '') {
  const { top, tabs } = tabsOf(full);
  const i = typeof want === 'number' ? (tabs[want] ? want : 0) : Math.max(0, tabs.findIndex((t) => t.tag === want));
  const seen = {};
  const label = (t) => { const b = SHORT[t.tag] || t.name || 'Entry'; seen[b] = (seen[b] || 0) + 1; return seen[b] > 1 ? `${b} ${seen[b]}` : b; };
  const cur = tabs[i];
  const chips = tabs.length > 1
    ? `<div class="f-tabs" role="tablist">${tabs.map((t, j) => `<button type="button" class="chip${j === i ? ' on' : ''}" role="tab" aria-selected="${j === i}" data-ftab="${j}" title="${esc(t.name || '')}">${esc(label(t))}</button>`).join('')}</div>`
    : '';
  const head = top.length ? `<div class="f-top">${top.map((t) => esc(t)).join('<br>')}</div>` : '';
  return `${head}${chips}${cur ? `<div class="f-body">${entryHtml(cur.text)}</div>` : ''}`;
}
