import { test, expect } from 'bun:test';
import { dueSentences, upcomingSentences, markParts, drillPrompt } from '../src/sentrev.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const now = 1e12;
const S = (id, due, extra = {}) => ({ id, kind: 'sent', surface: 's' + id, srs: { due }, ...extra });

test('only saved sentences are in sentence review, oldest due first', () => {
  const ws = [S('a', now - 5), S('b', now - 50), S('c', now + 99), { id: 'w', word: 'run', srs: { due: 0 } }, { id: 'x', kind: 'sent', surface: '', srs: { due: 0 } }];
  expect(dueSentences(ws, now).map((w) => w.id)).toEqual(['b', 'a']);
  expect(dueSentences(ws, now, 1).map((w) => w.id)).toEqual(['b']);
  expect(upcomingSentences(ws, now).map((w) => w.id)).toEqual(['c']);
});

test('stuck parts are marked once, case kept, text escaped', () => {
  expect(markParts('He gave up on <it>.', ['gave up'], esc)).toBe('He <mark>gave up</mark> on &lt;it&gt;.');
  expect(markParts('Up we go', ['up'], esc)).toBe('<mark>Up</mark> we go');
  expect(markParts('a b', [], esc)).toBe('a b');
});

test('the drill question names the stuck parts and the note, not only a translation', () => {
  const p = drillPrompt({ sentence: 'Had I known, I would have come.', focus: ['Had I known'], note: 'why no if?' });
  expect(p).toContain('[막힌 부분]\n- Had I known');
  expect(p).toContain('[궁금한 점]\nwhy no if?');
  expect(p).toContain('문법 역할');
  const q = drillPrompt({ sentence: 'x y' });
  expect(q).not.toContain('[막힌 부분]');
  expect(q).toContain('의미 단위');
});
