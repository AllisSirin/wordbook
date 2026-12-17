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
    return (exact.length ? exact : []).slice(0, 5);
  } catch {
    return [];
  }
}

export function cleanRelayUrl(v) {
  const s = String(v || '').trim();
  return /^(https:\/\/|http:\/\/localhost)[^\s]*$/.test(s) ? s : '';
}
