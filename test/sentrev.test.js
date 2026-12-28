import { test, expect } from 'bun:test';
import { dueSentences, upcomingSentences, markParts, drillPrompt, hasExplanation, explanationOf, otherAnswers } from '../src/sentrev.js';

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

test('without a Break it down answer, the first other answer is the explanation, with its kind', () => {
  const a1 = { mode: 'phrase', text: 'P', at: 1 }, a2 = { mode: 'translate', text: 'T', at: 2 };
  const w = { id: 's', kind: 'sent', surface: 's', answers: [a1, a2] };
  expect(hasExplanation(w)).toBe(true);
  expect(explanationOf(w)).toEqual({ text: 'P', mode: 'phrase', at: 1 });
  expect(otherAnswers(w)).toEqual([a2]);
  const d = { ...w, drill: 'D' };
  expect(explanationOf(d)).toEqual({ text: 'D', mode: 'drill' });
  expect(otherAnswers(d)).toEqual([a1, a2]);
});

test('the light record tells whether a sentence has an explanation', () => {
  expect(hasExplanation({ kind: 'sent', long: { answers: true } })).toBe(true);
  expect(hasExplanation({ kind: 'sent', long: { drill: true } })).toBe(true);
  expect(hasExplanation({ kind: 'sent', long: { memo: true } })).toBe(false);
  expect(hasExplanation({ kind: 'sent', answers: [] })).toBe(false);
  expect(explanationOf({ kind: 'sent', answers: [] })).toBe(null);
  expect(otherAnswers({ kind: 'sent', long: { answers: true } })).toEqual([]);
});
