import { test, expect } from 'bun:test';
import { BUTTONS, readLayout, moveButton } from '../src/buttons.js';

const MODES = ['drill', 'grammar', 'explain'];

test('nothing saved: every button shows in its own order, Phrase by phrase first', () => {
  const l = readLayout(null, MODES);
  expect(l.word).toEqual({ shown: BUTTONS.word, more: [] });
  expect(l.sent).toEqual({ shown: BUTTONS.sent, more: [] });
  expect(l.first).toBe('grammar');
  expect(readLayout('not json', MODES)).toEqual(l);
});

test('a saved layout keeps its order and its More', () => {
  const l = readLayout(JSON.stringify({ word: { shown: ['ai', 'naver', 'sentence', 'topic', 'web', 'copyq'], more: ['images'] }, first: 'drill' }), MODES);
  expect(l.word).toEqual({ shown: ['ai', 'naver', 'sentence', 'topic', 'web', 'copyq'], more: ['images'] });
  expect(l.first).toBe('drill');
});

test('unknown, doubled or missing buttons are put right', () => {
  const l = readLayout({ word: { shown: ['ai', 'ai', 'gone', 'images'], more: ['images', 'naver'] }, sent: { shown: 'x' }, first: 'nope' }, MODES);
  expect(l.word.more).toEqual(['images', 'naver']);
  expect(l.word.shown).toEqual(['sentence', 'topic', 'ai', 'web', 'copyq']);
  expect(l.sent).toEqual({ shown: BUTTONS.sent, more: [] });
  expect(l.first).toBe('grammar');
  for (const k of Object.keys(BUTTONS)) expect([...l[k].shown, ...l[k].more].sort()).toEqual([...BUTTONS[k]].sort());
});

test('moving a button to More and back puts it at the end', () => {
  let l = readLayout(null, MODES);
  l = moveButton(l, 'sent', 'para', true);
  expect(l.sent).toEqual({ shown: ['phrase', 'ai', 'copyq'], more: ['para'] });
  l = moveButton(l, 'sent', 'para', false);
  expect(l.sent).toEqual({ shown: ['phrase', 'ai', 'copyq', 'para'], more: [] });
  expect(l.word).toEqual(readLayout(null, MODES).word);
});
