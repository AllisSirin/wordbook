import { newCard } from './srs.js';

export function memoryBackend() {
  const data = { words: new Map(), texts: new Map(), meta: new Map() };
  return {
    async all(s) { return [...data[s].values()]; },
    async get(s, k) { return data[s].get(k); },
    async put(s, v) { data[s].set(s === 'meta' ? v.key : v.id, v); },
    async delete(s, k) { data[s].delete(k); },
    async clear() { for (const m of Object.values(data)) m.clear(); },
  };
}

export function idbBackend(name = 'wordbook') {
  const open = new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('words', { keyPath: 'id' });
      db.createObjectStore('texts', { keyPath: 'id' });
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const run = async (s, mode, fn) => {
    const db = await open;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(s, mode);
      const r = fn(tx.objectStore(s));
      tx.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  return {
    all: (s) => run(s, 'readonly', (st) => st.getAll()),
    get: (s, k) => run(s, 'readonly', (st) => st.get(k)),
    put: (s, v) => run(s, 'readwrite', (st) => st.put(v)),
    delete: (s, k) => run(s, 'readwrite', (st) => st.delete(k)),
    clear: async () => {
      for (const s of ['words', 'texts', 'meta']) await run(s, 'readwrite', (st) => st.clear());
    },
  };
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function wordKey(lang, word) {
  return lang + ':' + String(word).toLowerCase().trim();
}

export function createStore(backend, now = () => Date.now()) {
  return {
    backend,

    async words() {
      return backend.all('words');
    },

    async saveWord({ lang, word, surface, meaning, pos = '', phonetic = '', sentence = '', textId = '', textTitle = '', book = '' }) {
      const key = wordKey(lang, word);
      const existing = (await backend.all('words')).find((w) => w.key === key);
      if (existing) {
        const sentences = existing.sentences || [];
        if (sentence && !sentences.some((s) => s.text === sentence)) sentences.push({ text: sentence, textId, textTitle });
        const merged = {
          ...existing,
          meaning: meaning && !String(existing.meaning).includes(meaning) ? (existing.meaning ? existing.meaning + ' / ' + meaning : meaning) : existing.meaning,
          pos: pos || existing.pos,
          phonetic: phonetic || existing.phonetic,
          surface: surface || existing.surface,
          sentence: existing.sentence || sentence,
          sentences,
        };
        await backend.put('words', merged);
        return { word: merged, created: false, addedMeaning: merged.meaning !== existing.meaning };
      }
      const w = {
        id: uid(),
        key,
        lang,
        word: word.toLowerCase().trim(),
        surface: surface || word,
        meaning,
        pos,
        phonetic,
        sentence,
        sentences: sentence ? [{ text: sentence, textId, textTitle }] : [],
        createdAt: now(),
        srs: newCard(now()),
        stats: { right: 0, wrong: 0 },
        note: '',
        book: book || '',
        chapter: textTitle || '',
      };
      await backend.put('words', w);
      return { word: w, created: true };
    },

    async updateWord(w) {
      await backend.put('words', w);
    },
    async deleteWord(id) {
      await backend.delete('words', id);
    },

    async texts() {
      return (await backend.all('texts')).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async saveText(t) {
      const text = { id: t.id || uid(), title: t.title || t.body.trim().slice(0, 30) || 'Untitled', book: (t.book || '').trim(), body: t.body, updatedAt: now() };
      await backend.put('texts', text);
      return text;
    },
    async deleteText(id) {
      await backend.delete('texts', id);
    },

    async getMeta(key, fallback) {
      const m = await backend.get('meta', key);
      return m ? m.value : fallback;
    },
    async setMeta(key, value) {
      await backend.put('meta', { key, value });
    },

    async logReview(ts) {
      const { dayKey } = await import('./srs.js');
      const log = await this.getMeta('log', {});
      const k = dayKey(ts);
      log[k] = (log[k] || 0) + 1;
      await this.setMeta('log', log);
      return log;
    },

    async exportJson() {
      return JSON.stringify(
        { version: 1, words: await backend.all('words'), texts: await backend.all('texts'), log: await this.getMeta('log', {}) },
        null,
        1,
      );
    },

    async importJson(str) {
      const data = JSON.parse(str);
      if (!data || !Array.isArray(data.words)) throw new Error('Not a valid wordbook file.');
      const have = new Map((await backend.all('words')).map((w) => [w.key, w]));
      let added = 0;
      let skipped = 0;
      for (const w of data.words) {
        if (!w.key || !w.word) { skipped++; continue; }
        if (have.has(w.key)) { skipped++; continue; }
        await backend.put('words', w);
        added++;
      }
      for (const t of data.texts || []) await backend.put('texts', t);
      if (data.log) {
        const log = await this.getMeta('log', {});
        for (const [k, v] of Object.entries(data.log)) log[k] = Math.max(log[k] || 0, v);
        await this.setMeta('log', log);
      }
      return { added, skipped };
    },
  };
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n\t]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(words) {
  const head = ['word', 'meaning', 'pos', 'phonetic', 'sentence', 'lang', 'created', 'group'];
  const rows = words.map((w) => [w.word, w.meaning, w.pos, w.phonetic, w.sentence, w.lang, new Date(w.createdAt).toISOString().slice(0, 10), w.group || (w.sentences && w.sentences[0] && w.sentences[0].textTitle) || '']);
  return '\ufeff' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

export function toAnkiTsv(words) {
  const clean = (s) => String(s ?? '').replace(/[\t\r\n]+/g, ' ');
  return words.map((w) => [w.word, `${w.meaning}${w.sentence ? '<br><i>' + w.sentence + '</i>' : ''}`].map(clean).join('\t')).join('\n');
}
