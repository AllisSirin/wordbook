import { createHash } from 'node:crypto';

// A small stand-in for the GitHub endpoints the repository sync uses. Shas are worked out here with node's own
// SHA-1, apart from the app's, so a wrong sha in the app shows up as a file sent again or not at all.
export function fakeGitHub({ login = 'me', repo = 'wordbook-sync', isPrivate = true, empty = true, token = 't' } = {}) {
  const sha1 = (s) => createHash('sha1').update(s).digest('hex');
  const blobSha = (text) => sha1(Buffer.concat([Buffer.from(`blob ${Buffer.byteLength(text)}\0`), Buffer.from(text)]));
  const blobs = new Map();
  const trees = new Map();
  const commits = new Map();
  const st = { ref: null, calls: [], written: [], beforeRef: null, exists: true };
  const putTree = (entries) => { const sha = sha1('tree' + JSON.stringify([...entries].sort())); trees.set(sha, new Map(entries)); return sha; };
  const putCommit = (tree, parents) => { const sha = sha1('commit' + tree + parents.join() + commits.size); commits.set(sha, { tree, parents }); return sha; };
  if (!empty) { const b = blobSha('hi'); blobs.set(b, 'hi'); st.ref = putCommit(putTree([['README.md', b]]), []); }
  const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body), headers: new Map() });
  const base = `https://api.github.com/repos/${login}/${repo}`;
  st.files = () => { if (!st.ref) return {}; const out = {}; for (const [p, s] of trees.get(commits.get(st.ref).tree)) out[p] = blobs.get(s); return out; };
  st.fetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    st.calls.push(method + ' ' + url.replace(base, ''));
    if ((init.headers || {}).Authorization !== `Bearer ${token}`) return res(401, {});
    if (url === 'https://api.github.com/user') return res(200, { login });
    if (!url.startsWith(base) || !st.exists) return res(404, {});
    const path = url.slice(base.length);
    const body = init.body ? JSON.parse(init.body) : null;
    if (path === '') return res(200, { private: isPrivate, default_branch: 'main' });
    if (path === '/git/ref/heads/main') return st.ref ? res(200, { object: { sha: st.ref } }) : res(409, { message: 'Git Repository is empty.' });
    if (path === '/contents/README.md' && method === 'PUT') {
      if (st.ref) return res(422, {});
      const text = Buffer.from(body.content, 'base64').toString();
      const b = blobSha(text); blobs.set(b, text);
      st.ref = putCommit(putTree([['README.md', b]]), []);
      return res(201, {});
    }
    let m;
    if ((m = path.match(/^\/git\/commits\/(\w+)$/))) return commits.has(m[1]) ? res(200, { sha: m[1], tree: { sha: commits.get(m[1]).tree } }) : res(404, {});
    if ((m = path.match(/^\/git\/trees\/(\w+)\?recursive=1$/))) return res(200, { sha: m[1], truncated: false, tree: [...trees.get(m[1])].map(([p, s]) => ({ path: p, type: 'blob', sha: s, size: Buffer.byteLength(blobs.get(s)) })) });
    if ((m = path.match(/^\/git\/blobs\/(\w+)$/))) return res(200, { sha: m[1], encoding: 'base64', content: Buffer.from(blobs.get(m[1])).toString('base64').replace(/(.{60})/g, '$1\n') });
    if (path === '/git/blobs' && method === 'POST') { const text = body.encoding === 'base64' ? Buffer.from(body.content, 'base64').toString() : body.content; const b = blobSha(text); blobs.set(b, text); return res(201, { sha: b }); }
    if (path === '/git/trees' && method === 'POST') {
      const t = new Map(trees.get(body.base_tree));
      for (const e of body.tree) {
        st.written.push(e.path);
        if (e.sha === null) t.delete(e.path);
        else if (typeof e.content === 'string') { const b = blobSha(e.content); blobs.set(b, e.content); t.set(e.path, b); }
        else t.set(e.path, e.sha);
      }
      return res(201, { sha: putTree([...t]) });
    }
    if (path === '/git/commits' && method === 'POST') return res(201, { sha: putCommit(body.tree, body.parents) });
    if (path === '/git/refs/heads/main' && method === 'PATCH') {
      if (st.beforeRef) { const f = st.beforeRef; st.beforeRef = null; await f(); }
      const c = commits.get(body.sha);
      if (!body.force && c.parents[0] !== st.ref) return res(422, { message: 'Update is not a fast forward' });
      st.ref = body.sha;
      return res(200, { object: { sha: body.sha } });
    }
    return res(404, {});
  };
  return st;
}
