import { test, expect } from 'bun:test';
import { dueSentences, upcomingSentences, markParts, drillPrompt, hasExplanation, explanationOf, otherAnswers } from '../src/sentrev.js';
import { tokenize, unitsOf, sentenceMark, sentenceMarks } from '../src/text.js';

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
  expect(markParts('The man he met', ['he'], esc)).toBe('The man <mark>he</mark> met');
  expect(markParts('It was unkind', ['un'], esc)).toBe('It was <mark>un</mark>kind');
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

test('without a Break down answer, the first other answer is the explanation, with its kind', () => {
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

const marks = (body, ...saved) => {
  const tokens = tokenize(body);
  const units = tokens.flatMap((t, i) => (t.type === 'word' ? unitsOf(t.text).map((u) => ({ u, i })) : []));
  return sentenceMarks(tokens, units, saved.map(([s, f]) => sentenceMark(s, f))).map((m) => `${m.kind}:${units.slice(m.from, m.to).map((x) => x.u).join(' ')}@${m.from}`);
};

test('a stuck part is marked only inside its own sentence', () => {
  expect(marks('It was up to him. He looked up. She got up to go.', ['It was up to him.', ['up to']])).toEqual(['sent:it was up to him@0', 'foc:up to@2']);
  expect(marks('He looked up to her.', ['It was up to him.', ['up to']])).toEqual([]);
});

test('a whole sentence picked without its period is not a stuck part', () => {
  expect(marks('She left in 1984. He left in 1985.', ['She left in 1984.', ['She left in 1984', 'in 1984']])).toEqual(['sent:she left in 1984@0', 'foc:in 1984@2']);
  expect(marks('He left in 1985.', ['He left in 1984.', []])).toEqual([]);
  expect(markParts('It’s 5, not 1985.', ['It’s 5, not 1985', '5'], esc)).toBe('It’s <mark>5</mark>, not 1985.');
  expect(drillPrompt({ sentence: 'x y.', focus: ['x y'] })).not.toContain('[막힌 부분]');
});

test('a saved sentence is marked only as a whole sentence, in the form it was saved', () => {
  expect(marks('I know him. “I know,” he said. Yes. I know.', ['I know.', []])).toEqual(['sent:i know@8']);
  expect(marks('Why? Ask why it is so.', ['Why?', []])).toEqual(['sent:why@0']);
  expect(marks('I knew. She said so', ['I know.', []], ['She said so', []])).toEqual(['sent:she said so@2']);
});

test('a sentence cut short in the editor is still marked', () => {
  expect(marks('When he came, she gave up on it at once.', ['gave up on it', ['on it']])).toEqual(['sent:gave up on it@4', 'foc:on it@6']);
});
