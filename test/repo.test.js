import { describe, test, expect } from 'bun:test';
import { createHash } from 'node:crypto';
import { createStore, memoryBackend } from '../src/store.js';
import { sameDoc, runSync, pullGist, leaveGist, SyncError } from '../src/sync.js';
import { runRepoSync, connectRepo, splitDoc, joinParts, blobSha, wordFile, bookFile, SHARDS } from '../src/repo.js';
import { fakeGitHub } from './fakegit.js';

const W = (key, updatedAt, extra = {}) => ({ id: 'id-' + key, key, word: key.slice(3), meaning: 'm', createdAt: 1, updatedAt, sentences: [], ...extra });
const T = (id, book, updatedAt = 5, extra = {}) => ({ id, title: id, book, body: 'Body of ' + id, updatedAt, ...extra });
const DAY = 86400000;
const isNote = (p) => p.startsWith('notes/');
const notes = (gh) => Object.keys(gh.files()).filter(isNote);
const D = (o = {}) => ({ v: 1, words: [], texts: [], log: {}, pos: {}, tomb: {}, dupok: [], sets: [], ...o });

// One device: its own database, the record it keeps between syncs, and the link from Connect.
function device(gh, clock) {
  const store = createStore(memoryBackend(), clock);
  const dev = { store, record: null, link: null };
  dev.sync = async (now = 10000) => {
    dev.link = dev.link || { token: 't', ...(await connectRepo('t', gh.fetch)) };
    const r = await runRepoSync({ link: dev.link, store: dev.store, record: dev.record, fetchFn: gh.fetch, now });
    dev.record = r.record;
    return r;
  };
  return dev;
}
const words = async (s) => (await s.words()).map((w) => w.word).sort();

describe('repository sync: files', () => {
  test('a document split into files and joined again is the same', () => {
    const doc = D({
      words: [W('en:apple', 3), W('en:pear', 4), W('en:plum', 5)],
      texts: [T('a1', 'Emily Wilde’s'), T('a2', "Emily Wilde's"), T('b1', 'Other'), T('n1', '')],
      pos: { a1: { p: 10, t: 2, d: 9 }, b1: { p: 3, t: 1 } },
      log: { '2026-12-25': 3 }, tomb: { 'w:en:fig': 7 }, dupok: ['x|y'],
    });
    const parts = splitDoc(doc);
    expect(sameDoc(joinParts([...parts.values()]), doc)).toBe(true);
    expect(parts.has('meta.json')).toBe(true);
    expect(parts.has(wordFile('en:apple'))).toBe(true);
    expect(bookFile('Emily Wilde’s')).toBe(bookFile("Emily Wilde's"));
    expect(JSON.parse(parts.get(bookFile("Emily Wilde's"))).texts.map((t) => t.id)).toEqual(['a1', 'a2']);
    expect(JSON.parse(parts.get(bookFile("Emily Wilde's"))).pos).toBeUndefined();
    expect(JSON.parse(parts.get('meta.json')).pos).toEqual({ a1: { p: 10, t: 2, d: 9 }, b1: { p: 3, t: 1 } });
    expect(parts.has('books/_none.json')).toBe(true);
    expect(new Set([...parts.keys()].filter((p) => p.startsWith('words/'))).size).toBeLessThanOrEqual(SHARDS);
  });

  test('notes joined with the files keep the larger count, the later deletion and every set', () => {
    const doc = joinParts([
      JSON.stringify({ v: 2, log: { d1: 3, d2: 1 }, tomb: { 'w:a': 5 }, dupok: ['x'], sets: [{ id: 's1', updatedAt: 1 }], pos: { c1: { p: 1, t: 1 } } }),
      JSON.stringify({ v: 2, log: { d1: 2, d2: 4 }, tomb: { 'w:a': 9, 'w:b': 2 }, dupok: ['y'], sets: [{ id: 's2', updatedAt: 1 }] }),
      JSON.stringify({ v: 2, pos: { c1: { p: 7, t: 3 } } }),
    ]);
    expect(doc.log).toEqual({ d1: 3, d2: 4 });
    expect(doc.tomb).toEqual({ 'w:a': 9, 'w:b': 2 });
    expect(doc.dupok.sort()).toEqual(['x', 'y']);
    expect(doc.sets.map((x) => x.id).sort()).toEqual(['s1', 's2']);
    expect(doc.pos.c1).toEqual({ p: 7, t: 3 });
  });

  test("the app's sha of a file is git's", async () => {
    for (const text of ['', 'hi', '{"k":"뜻 / 의미 – “quoted”"}', 'x'.repeat(70000)]) {
      const want = createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${Buffer.byteLength(text)}\0`), Buffer.from(text)])).digest('hex');
      expect(await blobSha(text)).toBe(want);
    }
  });

  test('a file from a newer app is refused, not merged half-read', () => {
    expect(() => joinParts(['{"v":3,"words":[]}'])).toThrow(SyncError);
    expect(() => joinParts(['{oops'])).toThrow(SyncError);
  });
});

describe('repository sync: two devices', () => {
  test('the first sync starts the empty repository; the second device gets everything; deleting goes both ways', async () => {
    const gh = fakeGitHub();
    const A = device(gh, () => 1000);
    const B = device(gh, () => 2000);
    await A.store.saveWord({ lang: 'en', word: 'apple', meaning: 'red' });
    await A.store.saveText({ id: 't1', title: 'Ch 1', book: 'Book', body: 'An apple fell.' });
    expect((await A.sync()).pushed).toBe(true);
    expect(Object.keys(gh.files()).sort()).toEqual(['README.md', 'books/' + bookFile('Book').slice(6), 'meta.json', wordFile('en:apple')].sort());
    await B.store.saveWord({ lang: 'en', word: 'pear', meaning: 'green' });
    expect((await B.sync()).pulled).toBe(true);
    expect(await words(B.store)).toEqual(['apple', 'pear']);
    expect((await B.store.wholeTexts()).map((t) => t.body)).toEqual(['An apple fell.']);
    await A.sync();
    expect(await words(A.store)).toEqual(['apple', 'pear']);
    const apple = (await A.store.words()).find((w) => w.word === 'apple');
    await A.store.deleteWord(apple.id);
    await A.sync(20000);
    // B's pear and A's deletion; A taking in the pear sent nothing back.
    expect(notes(gh)).toHaveLength(2);
    await B.sync(20000);
    expect(await words(B.store)).toEqual(['pear']);
    // Notes a month old are folded in, even small ones; the deleted word then leaves its file.
    await B.sync(20000 + 31 * DAY);
    expect(notes(gh)).toHaveLength(0);
    expect(gh.files()[wordFile('en:apple')]).toBeUndefined();
    expect(await words(B.store)).toEqual(['pear']);
  });

  test('a text deleted on one device is deleted on the other; its saved words stay', async () => {
    const gh = fakeGitHub();
    let t = 1000;
    const A = device(gh, () => t);
    const B = device(gh, () => t);
    const tx = await A.store.saveText({ title: 'Ch 1', book: 'Book', body: 'An apple fell.' });
    await A.store.saveWord({ lang: 'en', word: 'apple', meaning: '사과', sentence: 'An apple fell.', textId: tx.id, book: 'Book' });
    await A.sync();
    await B.sync();
    expect((await B.store.texts()).length).toBe(1);
    t = 2000;
    await A.store.deleteText(tx.id);
    await A.sync(20000);
    await B.sync(20000);
    expect((await B.store.texts()).length).toBe(0);
    expect((await B.store.words()).map((w) => [w.word, w.sentence])).toEqual([['apple', 'An apple fell.']]);
    await A.sync(20000 + 31 * DAY);
    expect(Object.keys(gh.files()).some((f) => f.startsWith('books/'))).toBe(false);
  });

  test('moving the reading place sends a note and leaves the book file alone', async () => {
    const gh = fakeGitHub();
    let t = 1000;
    const A = device(gh, () => t++);
    const B = device(gh, () => t++);
    await A.store.saveText({ id: 'c1', title: 'Ch 1', book: 'Book', body: 'Text.' });
    await A.sync();
    await B.sync();
    gh.written.length = 0;
    await A.store.setMeta('reading', { open: 'c1', pos: { c1: 42 }, at: { c1: 5000 } });
    await A.sync();
    expect(gh.written).toHaveLength(1);
    expect(gh.written[0]).toMatch(/^notes\//);
    await B.sync();
    expect((await B.store.snapshot()).pos.c1.p).toBe(42);
  });

  test('notes are folded into the files once they pass 8 MB; a new device reads files and notes and sends nothing back', async () => {
    const gh = fakeGitHub();
    let t = 1000;
    const A = device(gh, () => t++);
    const B = device(gh, () => t++);
    await A.store.saveWord({ lang: 'en', word: 'first', meaning: 'f' });
    await A.sync();
    await B.sync();
    await A.store.saveText({ id: 'big1', title: '1', book: 'Big', body: 'a'.repeat(4500000) });
    await A.sync();
    expect(notes(gh)).toHaveLength(1);
    expect(gh.files()[bookFile('Big')]).toBeUndefined();
    const C = device(gh, () => t++);
    expect(await C.sync()).toMatchObject({ pulled: true, pushed: false });
    expect((await C.store.wholeTexts()).map((x) => x.id)).toEqual(['big1']);
    expect(await words(C.store)).toEqual(['first']);
    await B.store.saveText({ id: 'big2', title: '2', book: 'Big', body: 'b'.repeat(4500000) });
    await B.sync();
    expect(notes(gh)).toHaveLength(0);
    expect(JSON.parse(gh.files()[bookFile('Big')]).texts.map((x) => x.id)).toEqual(['big1', 'big2']);
    await A.sync();
    await C.sync();
    expect((await A.store.wholeTexts()).map((x) => x.id)).toEqual(['big1', 'big2']);
    expect((await C.store.wholeTexts()).map((x) => x.id)).toEqual(['big1', 'big2']);
  });

  test('nothing changed costs one request; one new word sends one small note', async () => {
    const gh = fakeGitHub();
    const A = device(gh, () => 1000);
    const B = device(gh, () => 2000);
    for (let i = 0; i < 40; i++) await A.store.saveWord({ lang: 'en', word: 'w' + i, meaning: 'm' });
    await A.sync();
    expect(new Set(gh.written).size).toBeGreaterThan(20);
    expect(gh.calls.filter((c) => c === 'POST /git/trees').length).toBe(1);
    await B.sync();
    gh.calls.length = 0;
    expect(await B.sync()).toMatchObject({ pulled: false, pushed: false });
    expect(gh.calls).toEqual(['GET /git/ref/heads/main']);
    gh.calls.length = 0;
    gh.written.length = 0;
    await A.store.saveWord({ lang: 'en', word: 'new', meaning: 'n' });
    await A.sync();
    expect(gh.written).toHaveLength(1);
    expect(gh.written[0]).toMatch(/^notes\//);
    expect(JSON.parse(gh.files()[gh.written[0]]).words.map((w) => w.word)).toEqual(['new']);
    expect(gh.calls.map((c) => c.split(' ')[0] + ' ' + c.split(' ')[1].split('/').slice(0, 3).join('/'))).toEqual(['GET /git/ref', 'POST /git/trees', 'POST /git/commits', 'PATCH /git/refs']);
    gh.calls.length = 0;
    await B.sync();
    expect(gh.calls.filter((c) => c.startsWith('GET /git/blobs/')).length).toBe(1);
    expect(await words(B.store)).toContain('new');
  });

  test('when another device writes in between, GitHub refuses and the sync reads again; both changes stay', async () => {
    const gh = fakeGitHub();
    const A = device(gh, () => 1000);
    const B = device(gh, () => 2000);
    await A.sync();
    await B.sync();
    await A.store.saveWord({ lang: 'en', word: 'from-a', meaning: 'a' });
    await B.store.saveWord({ lang: 'en', word: 'from-b', meaning: 'b' });
    gh.beforeRef = () => A.sync();
    gh.calls.length = 0;
    const r = await B.sync();
    expect(r.pushed).toBe(true);
    expect(gh.calls.filter((c) => c === 'PATCH /git/refs/heads/main').length).toBe(3);
    await A.sync();
    expect(await words(A.store)).toEqual(['from-a', 'from-b']);
    expect(await words(B.store)).toEqual(['from-a', 'from-b']);
  });

  test('before folding, a file about to be written is read first, even if it looks unchanged since the last sync', async () => {
    const gh = fakeGitHub();
    const backend = memoryBackend();
    const A = device(gh, () => 1000);
    A.store = createStore(backend, () => 1000);
    const twin = Array.from({ length: 500 }, (_, i) => 'w' + i).find((w) => w !== 'kept' && wordFile('en:' + w) === wordFile('en:kept'));
    await A.store.saveWord({ lang: 'en', word: 'kept', meaning: 'k' });
    await A.sync();
    // The record says this device holds the repository's copy of the file, but the word went missing here without a deletion mark.
    await backend.delete('words', (await A.store.words())[0].id);
    await createStore(backend, () => 3000).saveWord({ lang: 'en', word: twin, meaning: 't' });
    await A.sync(5000);
    await A.sync(5000 + 31 * DAY);
    expect(JSON.parse(gh.files()[wordFile('en:kept')]).words.map((w) => w.word).sort()).toEqual(['kept', twin].sort());
  });

  test('a note about to be folded away is read first, even if it looks unchanged since the last sync', async () => {
    const gh = fakeGitHub();
    const backend = memoryBackend();
    const A = device(gh, () => 1000);
    A.store = createStore(backend, () => 1000);
    await A.sync();
    await A.store.saveWord({ lang: 'en', word: 'in-note', meaning: 'n' });
    await A.sync(5000);
    expect(notes(gh)).toHaveLength(1);
    await backend.delete('words', (await A.store.words())[0].id);
    await A.sync(5000 + 31 * DAY);
    expect(notes(gh)).toHaveLength(0);
    expect(JSON.parse(gh.files()[wordFile('en:in-note')]).words.map((w) => w.word)).toEqual(['in-note']);
  });

  test('a text moved to another book leaves the old book file', async () => {
    const gh = fakeGitHub();
    let t = 1000;
    const A = device(gh, () => t++);
    const B = device(gh, () => t++);
    await A.store.saveText({ id: 'c1', title: 'Ch 1', book: 'Old name', body: 'Text.' });
    await A.sync();
    await B.sync();
    const c1 = (await B.store.texts())[0];
    await B.store.saveText({ ...c1, book: 'New name' });
    await B.sync();
    await A.sync(10000 + 31 * DAY);
    expect(gh.files()[bookFile('Old name')]).toBeUndefined();
    expect(JSON.parse(gh.files()[bookFile('New name')]).texts.map((x) => x.id)).toEqual(['c1']);
    expect((await A.store.texts())[0].book).toBe('New name');
  });

  test('a word saved or graded while the sync waits on GitHub is kept and sent next time', async () => {
    for (const during of ['/git/blobs/', '/git/refs/heads/main']) {
      const gh = fakeGitHub();
      let t = 1000;
      const A = device(gh, () => t++);
      await A.store.saveWord({ lang: 'en', word: 'first', meaning: 'f' });
      await A.sync();
      const B = device(gh, () => t++);
      await B.sync();
      // Something to download for the first case, something to send for the second.
      await A.store.saveWord({ lang: 'en', word: 'from-a', meaning: 'a' });
      await A.sync();
      await B.store.saveWord({ lang: 'en', word: 'from-b', meaning: 'b' });
      const plain = gh.fetch;
      let once = true;
      gh.fetch = async (url, init) => {
        if (once && url.includes(during)) {
          once = false;
          await B.store.saveWord({ lang: 'en', word: 'typed', meaning: 'z' });
          const first = (await B.store.words()).find((w) => w.word === 'first');
          await B.store.updateWord({ ...first, meaning: 'graded here' });
        }
        return plain(url, init);
      };
      await B.sync();
      gh.fetch = plain;
      expect(once).toBe(false);
      expect(await words(B.store)).toContain('typed');
      expect((await B.store.words()).find((w) => w.word === 'first').meaning).toContain('graded here');
      await B.sync();
      await A.sync();
      expect(await words(A.store)).toContain('typed');
      expect((await A.store.words()).find((w) => w.word === 'first').meaning).toContain('graded here');
    }
  });
  test('a word saved between reading this device and writing what came in is not wiped', async () => {
    const gh = fakeGitHub();
    const A = device(gh, () => 1000);
    await A.store.saveWord({ lang: 'en', word: 'from-a', meaning: 'a' });
    await A.sync();
    const B = device(gh, () => 2000);
    const real = B.store;
    B.store = { ...real, applySnapshot: async (...a) => { await real.saveWord({ lang: 'en', word: 'just-typed', meaning: 'j' }); return real.applySnapshot(...a); } };
    await B.sync();
    expect(await words(real)).toEqual(['from-a', 'just-typed']);
  });
});

describe('repository sync: big first upload', () => {
  test('requests are cut by bytes sent, so Korean text does not make one oversized request', async () => {
    const gh = fakeGitHub();
    const A = device(gh, () => 1000);
    await A.store.saveText({ id: 'k1', title: '1', book: '한국어 책 1', body: '가나다'.repeat(500000) });
    await A.store.saveText({ id: 'k2', title: '2', book: '한국어 책 2', body: '가나다'.repeat(500000) });
    await A.sync();
    expect(gh.calls.filter((c) => c === 'POST /git/trees').length).toBe(3);
    expect(Object.keys(gh.files()).filter((f) => f.startsWith('books/')).length).toBe(2);
  });
});

describe('repository sync: connecting', () => {
  test('a public repository is refused, a missing one and a bad token say what to do', async () => {
    await expect(connectRepo('t', fakeGitHub({ isPrivate: false }).fetch)).rejects.toMatchObject({ code: 'public' });
    const gone = fakeGitHub();
    gone.exists = false;
    await expect(connectRepo('t', gone.fetch)).rejects.toMatchObject({ code: 'repo' });
    await expect(connectRepo('wrong', fakeGitHub().fetch)).rejects.toMatchObject({ code: 'token' });
    expect(await connectRepo('t', fakeGitHub().fetch)).toEqual({ owner: 'me', branch: 'main' });
  });

  test('a repository that already has a commit is used as it is', async () => {
    const gh = fakeGitHub({ empty: false });
    const A = device(gh, () => 1000);
    await A.store.saveWord({ lang: 'en', word: 'apple', meaning: 'red' });
    await A.sync();
    expect(gh.calls.some((c) => c.includes('/contents/'))).toBe(false);
    expect(gh.files()['README.md']).toBe('hi');
  });
});

describe('moving from the gist', () => {
  const gistServer = (doc) => {
    const g = { content: JSON.stringify(doc), patches: 0 };
    g.fetch = async (url, init = {}) => {
      const j = (o) => ({ ok: true, status: 200, json: async () => o });
      if (init.method === 'PATCH') { g.patches++; g.content = JSON.parse(init.body).files['wordbook.json'].content; return j({}); }
      return j({ files: { 'wordbook.json': { content: g.content } } });
    };
    return g;
  };

  test('what only the gist has comes over, and the gist is marked so an old app stops writing to it', async () => {
    const there = createStore(memoryBackend(), () => 500);
    await there.saveWord({ lang: 'en', word: 'only-in-gist', meaning: 'g' });
    const gist = gistServer(await there.snapshot());
    const A = device(fakeGitHub(), () => 1000);
    await A.store.saveWord({ lang: 'en', word: 'here', meaning: 'h' });
    expect((await leaveGist({ token: 'x', gistId: 'G', store: A.store, fetchFn: gist.fetch })).pulled).toBe(true);
    expect(await words(A.store)).toEqual(['here', 'only-in-gist']);
    const marked = JSON.parse(gist.content);
    expect(marked.v).toBe(2);
    expect(marked.words.map((w) => w.word).sort()).toEqual(['here', 'only-in-gist']);
    // The old app's own check, unchanged since 0.134.0.
    expect(marked.v && marked.v > 1).toBe(true);
    await expect(runSync({ token: 'x', gistId: 'G', store: there, fetchFn: gist.fetch })).rejects.toMatchObject({ code: 'moved' });
    await expect(pullGist('x', 'G', gist.fetch)).rejects.toMatchObject({ code: 'moved' });
    await A.sync();
    expect(await words(A.store)).toEqual(['here', 'only-in-gist']);
  });

  test('a second device moving later still brings its words and does not mark the gist again', async () => {
    const there = createStore(memoryBackend(), () => 500);
    await there.saveWord({ lang: 'en', word: 'a', meaning: 'g' });
    const gist = gistServer({ ...(await there.snapshot()), v: 2, moved: 'repo' });
    const B = device(fakeGitHub(), () => 1000);
    await B.store.saveWord({ lang: 'en', word: 'b', meaning: 'h' });
    await leaveGist({ token: 'x', gistId: 'G', store: B.store, fetchFn: gist.fetch });
    expect(gist.patches).toBe(0);
    expect(await words(B.store)).toEqual(['a', 'b']);
  });
});
