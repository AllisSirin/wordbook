import { cget, cset, isOffline } from './offline.js';
import { koPronRelay } from './relay.js';

// Pronunciations come from English Wiktionary: each page has a section per language, each with its own
// Pronunciation part, so a name gets its English reading and, for loanwords and topics, the one in its own language.
const API = 'https://en.wiktionary.org/w/api.php?format=json&formatversion=2&origin=*&action=parse&redirects=1';
const DAY = 864e5;
const OLD = /^(Old|Middle|Proto|Late|Early|Medieval|Ancient|Classical|Vulgar|Ecclesiastical|New|Modern)[ _]/;
const CLASSIC = /^(Latin|Ancient Greek|Greek|Sanskrit|Hebrew|Translingual)$/;
const LATIN = /^[\p{Script=Latin}\s'.-]+$/u;
const US = /General American|\bUS\b|\bGA\b|Canada/;
const UK = /Received Pronunciation|Standard Southern British|\bUK\b|\bRP\b|England/;

const strip = (h) => h.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '').replace(/&#32;|&nbsp;/g, ' ').replace(/&#8206;/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// Each IPA in a Pronunciation part with the label of its line, e.g. "(General American) IPA: /ˈpɛɹɪs/".
// The base form is what gets looked up: a word saved from "leads" as "lead" wants the sound of lead.
export const pronWord = (w) => (w.kind === 'ref' || !w.surface || w.surface.toLowerCase() === w.word ? w.surface || w.word : w.word);

// A pronunciation found for another form (the word was corrected to its base form) has to be looked up again.
export function pronStale(w) {
  if (w.lang !== 'en' || w.kind === 'ref' || w.kind === 'sent' || !w.phonetic) return false;
  return w.phFor ? w.phFor !== w.word : !!w.surface && w.surface.toLowerCase() !== w.word;
}

export function parsePron(html) {
  const out = [];
  const h = String(html || '');
  const re = /<span class="IPA[^"]*"[^>]*>([^<]+)<\/span>/g;
  let m;
  while ((m = re.exec(h))) {
    const ipa = m[1].trim();
    if (!/^[/[]/.test(ipa)) continue;
    const li = h.lastIndexOf('<li', m.index);
    const label = li < 0 ? '' : strip(h.slice(li, m.index)).replace(/IPA\s*\(key\)\s*:?.*$/, '').trim();
    out.push({ ipa, label });
  }
  const hg = strip(h).match(/Phonetic hangul:\s*\[\s*([^\]]+?)\s*\]/);
  return { ipas: out, hangul: hg ? `[${hg[1].replace(/\s+/g, '')}]` : '' };
}

export function pickIpa(ipas, accent = 'US') {
  if (!ipas.length) return '';
  const want = accent === 'UK' ? UK : US;
  const best = accent === 'UK' ? /Received Pronunciation|Standard Southern British/ : /General American/;
  return (ipas.find((x) => best.test(x.label)) || ipas.find((x) => want.test(x.label)) || ipas.find((x) => !x.label) || ipas[0]).ipa;
}

// Language codes the etymology templates use, as the page's language headings name them.
const LANGS = { fr: 'French', de: 'German', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', cmn: 'Chinese', yue: 'Chinese', it: 'Italian', es: 'Spanish', pt: 'Portuguese', ru: 'Russian', nl: 'Dutch', ar: 'Arabic', hi: 'Hindi', tr: 'Turkish', sv: 'Swedish', no: 'Norwegian', nb: 'Norwegian Bokmål', da: 'Danish', fi: 'Finnish', pl: 'Polish', cs: 'Czech', hu: 'Hungarian', el: 'Greek', fa: 'Persian', th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', ms: 'Malay', tl: 'Tagalog', he: 'Hebrew', uk: 'Ukrainian', ga: 'Irish', cy: 'Welsh', is: 'Icelandic', ro: 'Romanian', fro: 'Old French', frm: 'Middle French', enm: 'Middle English', ang: 'Old English', la: 'Latin', grc: 'Ancient Greek', ota: 'Ottoman Turkish', sa: 'Sanskrit' };
const BORROW = /^(bor|bor\+|ubor|lbor|slbor|obor)$/;

// Where the English word came from, nearest source first, from the etymology's wikitext:
// {{bor+|en|ko|떡볶이}} → Korean 떡볶이. A part rendered alone breaks these templates, so the source text is read.
export function etymSources(wikitext) {
  const links = [];
  let loan = false;
  const add = (code, page) => { const lang = LANGS[code]; const pg = String(page || '').replace(/^\^/, '').replace(/<.*$/, '').trim(); if (lang && pg) links.push({ page: pg === '-' ? '' : pg, lang }); };
  // {{etymon|en|:bor|ja:寿司}}: a relation, then code:term for each source.
  const et = String(wikitext || '').match(/\{\{(?:etymon|ety)\|en\|([^}]*)\}\}/);
  if (et) {
    const parts = et[1].split('|');
    const rel = parts.find((x) => x.startsWith(':'));
    if (rel && BORROW.test(rel.slice(1))) loan = true;
    for (const x of parts) { const m = x.match(/^([\w-]+):(.+)$/); if (m) add(m[1], m[2]); }
  }
  for (const m of String(wikitext || '').matchAll(/\{\{(bor\+?|ubor|lbor|slbor|obor|der\+?|inh\+?|uder)\|en\|([\w-]+)\|([^|}]*)/g)) {
    if (!links.length && BORROW.test(m[1])) loan = true;
    add(m[2], m[3]);
  }
  // "From Japanese 寿司" is a loanword too, its source in another script; "From Dutch koffie" is just history.
  const first = links[0];
  if (!loan && first && !OLD.test(first.lang) && !CLASSIC.test(first.lang) && first.page && !LATIN.test(first.page)) loan = true;
  return { loan, links: links.filter((x) => x.lang !== 'English') };
}

async function parse(fetchFn, page, extra) {
  const res = await fetchFn(`${API}&page=${encodeURIComponent(page)}&${extra}`);
  // Too many requests or a server error is not "no pronunciation", so nothing is kept for it.
  if (res.status === 429 || res.status >= 500) throw new Error('busy');
  if (!res.ok) return null;
  const j = await res.json();
  return j && j.parse ? j.parse : null;
}

const sectionsOf = async (fetchFn, page) => {
  const p = await parse(fetchFn, page, 'prop=sections');
  return p ? { title: p.title, list: p.sections || [] } : null;
};

// The index of the part named `name` inside language section `lang`.
export function partIndex(sections, lang, name) {
  let inLang = false;
  for (const s of sections) {
    if (+s.level === 2) inLang = s.line === lang;
    else if (inLang && s.line.startsWith(name)) return s.index;
  }
  return null;
}

async function partHtml(fetchFn, page, sections, lang, name) {
  const i = partIndex(sections, lang, name);
  if (i == null) return '';
  const p = await parse(fetchFn, page, `prop=text&section=${i}`);
  return p ? p.text : '';
}

async function partText(fetchFn, page, sections, lang, name) {
  const i = partIndex(sections, lang, name);
  if (i == null) return '';
  const p = await parse(fetchFn, page, `prop=wikitext&section=${i}`);
  return p ? p.wikitext : '';
}

async function langPron(fetchFn, page, sections, lang) {
  const html = await partHtml(fetchFn, page, sections, lang, 'Pronunciation');
  return html ? parsePron(html) : null;
}

async function findPage(fetchFn, word) {
  const w = String(word).trim();
  const tries = [...new Set([w, w.toLowerCase(), w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()])];
  for (const t of tries) {
    const s = await sectionsOf(fetchFn, t);
    if (s && s.list.length) return { page: s.title, sections: s.list };
  }
  return null;
}

// { phonetic, native: { lang, ipa, word } | null } for an English entry; { phonetic } (the hangul reading
// when it differs from the spelling) for a Korean one. `native` is looked for only for loanwords and topics,
// so tenacious does not pick up Latin.
export async function wiktPron(word, { lang = 'en', accent = 'US', topic = false, relay = '', fetchFn = fetch } = {}) {
  const key = `ipa:${lang}:${accent}:${topic ? 1 : 0}:${lang === 'ko' && relay ? 'd' : ''}:${String(word).trim().toLowerCase()}`;
  const hit = await cget(key).catch(() => null);
  if (hit && Date.now() - hit.t < 90 * DAY) return hit.v;
  if (isOffline()) return null;
  let out;
  try { out = await look(fetchFn, word, lang, accent, topic, relay); } catch { return { error: 'busy' }; }
  await cset(key, out).catch(() => {});
  return out;
}

async function look(fetchFn, word, lang, accent, topic, relay) {
  // A Korean word goes by the national dictionary when it is connected; Wiktionary only fills in without it.
  if (lang === 'ko' && relay) {
    const d = await koPronRelay(relay, word, fetchFn);
    if (d) return { phonetic: d, native: null, src: 'dict' };
    if (d === null) throw new Error('busy');
  }
  const pg = await findPage(fetchFn, word);
  if (!pg) return { phonetic: '', native: null };
  if (lang === 'ko') {
    const p = await langPron(fetchFn, pg.page, pg.sections, 'Korean');
    const hg = p && p.hangul;
    return { phonetic: hg && hg.replace(/[[\]]/g, '') !== String(word).replace(/\s+/g, '') ? hg : '', native: null };
  }
  const en = await langPron(fetchFn, pg.page, pg.sections, 'English');
  const phonetic = en ? pickIpa(en.ipas, accent) : '';
  const ety = etymSources(await partText(fetchFn, pg.page, pg.sections, 'English', 'Etymology'));
  if (!topic && !ety.loan) return { phonetic, native: null };
  const has = (l) => pg.sections.some((s) => +s.level === 2 && s.line === l);
  const tries = [];
  for (const x of ety.links) {
    const modern = x.lang.replace(OLD, '');
    if (modern === 'English') continue;
    if (!OLD.test(x.lang) && (x.page || has(x.lang))) tries.push({ page: x.page || pg.page, lang: x.lang });
    else if (has(modern)) tries.push({ page: pg.page, lang: modern });
  }
  // A word shows it only when it is still the foreign word: café, or sushi from 寿司; coffee from Dutch koffie is history.
  const bare = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!topic) { const n = tries[0]; tries.length = n && (!LATIN.test(n.page) || bare(n.page) === bare(String(word))) ? 1 : 0; }
  // For a name the one in its own script is the original: Seoul comes through French Séoul from Korean 서울.
  if (topic) tries.sort((a, b) => LATIN.test(a.page) - LATIN.test(b.page));
  const seen = new Set();
  for (const t of tries) {
    const k = t.page + '#' + t.lang;
    if (seen.has(k) || seen.size >= 2) continue;
    seen.add(k);
    const secs = t.page === pg.page ? pg.sections : (await sectionsOf(fetchFn, t.page))?.list;
    if (!secs) continue;
    const p = await langPron(fetchFn, t.page, secs, t.lang);
    if (p && p.ipas.length) return { phonetic, native: { lang: t.lang, ipa: p.ipas[0].ipa, word: t.page } };
  }
  return { phonetic, native: null };
}
