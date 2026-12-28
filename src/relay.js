// Korean dictionary relay client. The relay (relay/worker.js) passes the national dictionaries' answers through.

const clean = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const arr = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

// Tolerant reader: the two dictionaries differ slightly (sense is an object or a list, pos sits on item or sense).
export function parseDictJson(text, src) {
  let j;
  try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch { return []; }
  const items = arr(j && j.channel && j.channel.item);
  const out = [];
  for (const it of items) {
    const word = clean(it.word).replace(/\^/g, ' ').replace(/-/g, '');
    for (const s of arr(it.sense)) {
      const def = clean(s.definition);
      if (!def) continue;
      out.push({ src, word, pos: clean(s.pos || it.pos), def, type: clean(s.type) });
    }
  }
  return out;
}

export async function lookupRelay(base, word, src, fetchFn = fetch) {
  if (!base) return [];
  const url = `${base.replace(/\/+$/, '')}/?src=${src}&q=${encodeURIComponent(word)}`;
  try {
    const r = await fetchFn(url);
    if (!r.ok) return [];
    const items = parseDictJson(await r.text(), src);
    const w = word.trim();
    const exact = items.filter((x) => x.word === w);
    return exact.slice(0, 5);
  } catch {
    return [];
  }
}

export function cleanRelayUrl(v) {
  const s = String(v || '').trim();
  return /^(https:\/\/|http:\/\/localhost)[^\s]*$/.test(s) ? s : '';
}

// The standard pronunciation of a Korean word from Urimalsaem, which carries the Standard Dictionary's:
// search finds the entry, its full view has the pronunciation. '' when the word is not there, null when it failed.
export function parseKoPron(text) {
  let j;
  try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch { return null; }
  const it = arr(j && j.channel && j.channel.item)[0];
  const wi = it && (it.wordInfo || it.word_info);
  if (!wi) return '';
  const ps = [...new Set(arr(wi.pronunciation_info).map((x) => clean(typeof x === 'string' ? x : x && x.pronunciation)).filter(Boolean))];
  return ps.length ? `[${ps.join('/')}]` : '';
}

// Urimalsaem codes of the entries spelled exactly `word`, homographs included; null when the search failed.
async function openCodes(b, word, fetchFn) {
  const r = await fetchFn(`${b}/?src=open&q=${encodeURIComponent(word)}`);
  if (!r.ok) return null;
  const items = arr(JSON.parse(await r.text())?.channel?.item);
  const w = String(word).trim();
  return [...new Set(items.filter((x) => clean(x.word).replace(/[\^-]/g, '') === w).map((x) => x.target_code || arr(x.sense)[0]?.target_code).filter(Boolean))];
}

export async function koPronRelay(base, word, fetchFn = fetch) {
  if (!base) return null;
  const b = base.replace(/\/+$/, '');
  try {
    const codes = await openCodes(b, word, fetchFn);
    if (!codes) return null;
    if (!codes.length) return '';
    const v = await fetchFn(`${b}/?src=open&view=${encodeURIComponent(codes[0])}`);
    return v.ok ? parseKoPron(await v.text()) : null;
  } catch {
    return null;
  }
}

// The words an entry lists as 비슷한말, written as the dictionary heads them ("저소-하다001") and given back plain ("저소하다").
export function parseKoSimilar(text) {
  let j;
  try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch { return []; }
  const rel = arr(j && j.channel && j.channel.item).flatMap((it) => arr(it.senseInfo || it.sense_info)).flatMap((s) => arr(s.relation_info));
  return [...new Set(rel.filter((r) => r && r.type === '비슷한말').map((r) => clean(r.word).replace(/\d+$/, '').replace(/[\^-]/g, '')).filter(Boolean))];
}

export async function koSimilarRelay(base, word, fetchFn = fetch) {
  if (!base) return null;
  const b = base.replace(/\/+$/, '');
  try {
    const codes = await openCodes(b, word, fetchFn);
    if (!codes) return null;
    const out = [];
    for (const c of codes.slice(0, 3)) {
      const v = await fetchFn(`${b}/?src=open&view=${encodeURIComponent(c)}`);
      if (v.ok) out.push(...parseKoSimilar(await v.text()));
    }
    const w = String(word).trim();
    return [...new Set(out)].filter((x) => x !== w);
  } catch {
    return null;
  }
}
