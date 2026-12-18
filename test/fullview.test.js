import { test, expect } from 'bun:test';
import { lineKind, entryHtml, fullHtml } from '../src/fullview.js';

test('lines are sorted by kind', () => {
  expect(lineKind('quick·ly [kwíkli]', true)).toBe('hw');
  expect(lineKind('－ adv. 빨리, 서둘러', false)).toBe('sn');
  expect(lineKind('1 보다; 눈을 향하다.', false)).toBe('sn');
  expect(lineKind('2. to look for', false)).toBe('sn');
  expect(lineKind('　• She walked quickly away.', false)).toBe('ex');
  expect(lineKind('ㆍ arrive ∼ 곧 도착하다.', false)).toBe('ex');
  expect(lineKind('Thesaurus: fast', false)).toBe('hd');
  expect(lineKind('   ', false)).toBe('');
  expect(lineKind('plain words', false)).toBe('tx');
});

test('entry text is escaped and examples lose their bullet', () => {
  const h = entryHtml('x <y>\n• an <b>example</b>');
  expect(h).toBe('<div class="f-hw">x &lt;y&gt;</div><div class="f-ex">an &lt;b&gt;example&lt;/b&gt;</div>');
});

test('one tab per dictionary, the wanted one open, unknown falls back to the first', () => {
  const full = [{ tag: '', text: 'look' }, { tag: 'K', name: 'English-Korean', text: 'look\n1 보다' }, { tag: 'O', name: 'Oxford', text: 'look v\n1. to turn your eyes' }];
  const a = fullHtml(full, 'O');
  expect(a).toContain('class="f-top">look<');
  expect((a.match(/data-ftab=/g) || []).length).toBe(2);
  expect(a).toContain('aria-selected="true" data-ftab="1"');
  expect(a).toContain('to turn your eyes');
  expect(a).not.toContain('보다');
  expect(fullHtml(full, 'Z')).toContain('보다');
  expect(fullHtml([full[1]])).not.toContain('f-tabs');
  const two = [full[2], { tag: 'O', name: 'Oxford', text: 'look n\n1. an act of looking' }];
  expect(fullHtml(two, 1)).toContain('an act of looking');
  expect(fullHtml(two, 1)).toContain('>Oxford 2<');
});
