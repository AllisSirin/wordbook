// Cloudflare Worker: relays Korean dictionary lookups so the app can call them from the browser.
// Secrets (Settings > Variables and Secrets): STDICT_KEY, OPENDICT_KEY. Either one may be left out.
const ALLOW = ['https://allissirin.github.io', 'http://localhost:5290', 'http://localhost:5183'];
const UP = {
  std: { url: 'https://kdict.korean.go.kr/standard/api/search.do', view: 'https://kdict.korean.go.kr/standard/api/view.do', method: 'TARGET_CODE', key: 'STDICT_KEY' },
  open: { url: 'https://opendict.korean.go.kr/api/search', view: 'https://opendict.korean.go.kr/api/view', method: 'target_code', key: 'OPENDICT_KEY' },
};

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('Origin') || '';
    const okOrigin = ALLOW.includes(origin);
    const cors = {
      // Unknown pages get to read the refusal too, so Test can say the address is not listed.
      'Access-Control-Allow-Origin': origin || ALLOW[0],
      'Access-Control-Allow-Methods': 'GET',
      Vary: 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!okOrigin) return new Response('forbidden', { status: 403, headers: cors });
    const u = new URL(req.url);
    const q = (u.searchParams.get('q') || '').trim();
    const src = UP[u.searchParams.get('src')];
    // view=<target_code> asks for one entry in full, which is where the standard pronunciation is.
    const view = u.searchParams.get('view') || '';
    if (view && !/^\d{1,10}$/.test(view)) return new Response('bad request', { status: 400, headers: cors });
    if ((!q && !view) || q.length > 40 || !src) return new Response('bad request', { status: 400, headers: cors });
    const key = env[src.key];
    if (!key) return new Response('{"error":"not configured"}', { status: 501, headers: { ...cors, 'Content-Type': 'application/json' } });

    const cache = caches.default;
    const ck = new Request(`https://relay.invalid/${u.searchParams.get('src')}/${view ? 'v' + view : encodeURIComponent(q)}`);
    const fresh = u.searchParams.has('fresh');
    const hit = fresh ? null : await cache.match(ck);
    if (hit) return new Response(hit.body, { status: hit.status, headers: { ...Object.fromEntries(hit.headers), ...cors } });

    const url = view
      ? `${src.view}?key=${encodeURIComponent(key)}&method=${src.method}&q=${view}&target_code=${view}&req_type=json`
      : `${src.url}?key=${encodeURIComponent(key)}&q=${encodeURIComponent(q)}&req_type=json&num=10`;
    let r, body;
    try { r = await fetch(url, { redirect: 'follow' }); body = await r.text(); }
    catch { return new Response(JSON.stringify({ error: 'dictionary unreachable' }), { status: 502, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } }); }
    // The dictionaries answer a bad key or a used-up quota with HTTP 200 and an XML <error>; never cache it.
    const err = upstreamError(r, body);
    if (err) return new Response(JSON.stringify({ error: err }), { status: 502, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
    const res = new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=86400' },
    });
    if (!fresh) ctx.waitUntil(cache.put(ck, res.clone()));
    return new Response(body, { status: 200, headers: { ...Object.fromEntries(res.headers), ...cors } });
  },
};

function upstreamError(r, body) {
  if (!r.ok) return `dictionary answered ${r.status}`;
  if (!body.trim()) return 'empty answer';
  if (/<error_code>/.test(body)) {
    const m = body.match(/<message>\s*([^<]*?)\s*<\/message>/);
    return m && m[1] ? m[1] : 'dictionary error';
  }
  return '';
}
