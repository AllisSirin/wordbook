import { describe, expect, test } from 'bun:test';
import { parseSet, setText, fillSet, findIn, lacking, makePrompt, fillPrompt, makeKoPrompt, fillKoPrompt, allWords, SHAPE } from '../src/nuance.js';
import { createStore, memoryBackend } from '../src/store.js';
import { mergeDocs, sameDoc } from '../src/sync.js';

const OWN = `1. 말과 태도로 비웃고 조롱하다 (무시·경멸 중심)
scoff: 말도 안 된다거나 하찮다고 여기며 코웃음을 치다, 콧방귀를 뀌며 비웃다.
sneer: 상대를 경멸하거나 깔보며 입꼬리를 비틀어 올리고 빈정거리듯 비웃다.
mock: 상대의 말투나 행동을 흉내 내거나 놀려 대며 조롱하다.
jeer: 관중이나 무리가 소리를 지르거나 야유를 퍼부으며 거칠게 비웃고 놀리다.
taunt: 상대의 약점이나 실수를 건드려 화를 돋우며 얄밉게 놀리고 도발하다.
deride: (격식·문어) 가치 없거나 어리석다며 대놓고 경멸적으로 비웃고 깎아내리다.
ridicule: 사람이나 생각을 우스꽝스럽게 만들어 공개적으로 비웃음거리로 삼다.
2. 가볍게 놀리거나 장난스럽게 비꼬다 (유머·빈정거림 중심)
snicker: 남몰래 혹은 얄밉게 낄낄거리며 비웃다. (snigger는 영국식 철자)
scorn: 경멸하고 업신여겨 거들떠보지도 않으며 냉소적으로 물리치다.
jibe / gibe: 상대에게 상처를 주거나 깎아내리려고 툭 던지듯 빈정거리며 조롱하다.
flout: 규칙이나 권위를 대놓고 무시하며 비웃듯 어기다.
pooh-pooh: (구어) 누군가의 생각이나 걱정을 하찮고 터무니없다며 가볍게 일축하고 비웃다.
tease: 악의가 크지 않거나 장난스럽게 상대를 놀리며 약 올리다.
needle: 바늘로 콕콕 찌르듯 끈질기고 얄밉게 신경을 건드리며 놀리다.
3. 표정·소리·웃음으로 비웃음을 드러내다 (행동·표현 중심)
smirk: 남을 깔보거나 우월감을 느끼며 얄밉고 거만하게 입꼬리만 비틀어 웃다.
curl one's lip: 혐오감이나 경멸감을 드러내며 윗입술을 살짝 말아 올리듯 일그러뜨리다.
snort: 어이가 없거나 비웃음이 나와 코로 킁 소리를 내며 코웃음을 치다.
cackle: 마녀처럼 날카롭고 거칠게, 혹은 고소하다는 듯 깩깩거리며 웃다.
chortle: (주로 남의 실수나 자신의 득의양양함에) 흐뭇하고 얄밉게 낄낄거리며 웃다.
4. 상대를 깔보고 무시하는 태도 (내면적 태도·동사/명사)
belittle: 누군가의 성과나 가치를 실제보다 작고 하찮게 깎아내리며 비하하다.
disparage: 얕보고 폄하하며 가치 없다는 식으로 깎아내리다.
condescend: 자신이 우월한 것처럼 내려다보는 듯한 태도로 생색내듯 거만하게 대하다.
look down on: 상대를 자신보다 낮고 못하다고 여기며 업신여기다.`;

const AI = `## 얼굴로
**smirk**: 우쭐하거나 깔보며 입꼬리만 비틀어 웃다
- 예: He smirked when I got the answer wrong.
- sneer: sneer 는 경멸이 더 세고 말로도 비웃는다

## 말로
deride (formal): 가치 없다며 깎아내리다
- Example: Critics derided the film as boring.
- vs ridicule: ridicule 은 웃음거리로 만드는 쪽
- mock: mock 은 흉내 내며 놀린다

## 꼴이 닮은 말
flout: 규칙을 대놓고 어기다
- 예: Some drivers flout the speed limit.
- flaunt: 꼴이 닮은 말. flaunt 는 뽐내다`;

describe('similar word sets', () => {
  test('정리해 둔 목록: 번호 줄은 줄 이름, 말: 뜻 은 말 하나, 빠지는 줄 없음', () => {
    const r = parseSet(OWN);
    expect(r.left).toEqual([]);
    expect(r.rows.map((x) => x.words.length)).toEqual([7, 7, 5, 4]);
    expect(r.rows[0].name).toBe('말과 태도로 비웃고 조롱하다 (무시·경멸 중심)');
    const all = allWords(r);
    expect(all.map((w) => w.w)).toContain("curl one's lip");
    expect(all.map((w) => w.w)).toContain('jibe / gibe');
    expect(findIn(r, 'deride').tag).toBe('formal');
    expect(findIn(r, 'pooh-pooh').tag).toBe('informal');
    expect(findIn(r, 'deride').m).toBe('(격식·문어) 가치 없거나 어리석다며 대놓고 경멸적으로 비웃고 깎아내리다.');
    expect(lacking(r)).toEqual({ words: 23, m: 0, ex: 23, cf: 23 });
  });

  test('AI 답: 굵게·Example·vs 가 섞여도 읽고, 꼴이 닮은 말 줄은 따로 표시', () => {
    const r = parseSet(AI);
    expect(r.left).toEqual([]);
    expect(r.rows.map((x) => [x.name, !!x.look])).toEqual([['얼굴로', false], ['말로', false], ['꼴이 닮은 말', true]]);
    const d = findIn(r, 'deride');
    expect(d).toEqual({ w: 'deride', tag: 'formal', m: '가치 없다며 깎아내리다', ex: 'Critics derided the film as boring.', cf: [{ w: 'ridicule', d: 'ridicule 은 웃음거리로 만드는 쪽' }, { w: 'mock', d: 'mock 은 흉내 내며 놀린다' }] });
    expect(findIn(r, 'smirk').cf[0].w).toBe('sneer');
  });

  test('말 줄에도 글머리표가 있으면 더 들여쓴 줄만 그 말의 것', () => {
    const r = parseSet('## 소리로\n- jeer: 여럿이 야유하다\n  - 예: The crowd jeered.\n  - sneer: 한 사람이 깔본다\n- snort: 코웃음 치다\n  - He snorted at the idea.');
    expect(r.left).toEqual([]);
    expect(r.rows[0].words.map((w) => [w.w, w.ex, w.cf.length])).toEqual([['jeer', 'The crowd jeered.', 1], ['snort', 'He snorted at the idea.', 0]]);
  });

  test('읽지 못한 줄은 left 로 돌려준다', () => {
    const r = parseSet('여기 정리했습니다. 도움이 되길 바랍니다.\n## 말로\nmock: 흉내 내며 놀리다\n- 이건 그냥 덧붙인 말이에요');
    expect(r.left).toEqual(['여기 정리했습니다. 도움이 되길 바랍니다.', '- 이건 그냥 덧붙인 말이에요']);
    expect(allWords(r).length).toBe(1);
  });

  test('글로 쓰고 다시 읽으면 같은 묶음', () => {
    for (const src of [OWN, AI]) {
      const a = parseSet(src);
      const b = parseSet(setText(a));
      expect(b.left).toEqual([]);
      expect(b.rows).toEqual(a.rows);
    }
  });

  test('빠진 것만 채움: 있던 뜻·예문은 그대로, jibe / gibe 는 jibe 로도 찾음', () => {
    const own = parseSet('## 말로\nmock: 내 뜻\n- 예: My example.\njibe / gibe: 툭 던지는 빈정거림');
    const ans = parseSet('## 말로\nmock: 다른 뜻\n- 예: Other example.\n- tease: tease 는 장난\njibe: 바뀐 뜻\n- 예: He made a cheap jibe.\n- taunt: taunt 는 되풀이\nextra: 더한 말');
    const { set, filled } = fillSet(own, ans);
    expect(filled).toBe(3);
    expect(findIn(set, 'mock')).toEqual({ w: 'mock', m: '내 뜻', ex: 'My example.', cf: [{ w: 'tease', d: 'tease 는 장난' }] });
    expect(findIn(set, 'gibe').m).toBe('툭 던지는 빈정거림');
    expect(findIn(set, 'gibe').ex).toBe('He made a cheap jibe.');
    expect(findIn(set, 'extra')).toBeNull();
    expect(findIn(own, 'mock').cf).toEqual([]);
  });

  test('질문: 새 목록은 말을, 채우기는 지금 목록을 담는다', () => {
    const sample = parseSet(SHAPE);
    expect(sample.left).toEqual([]);
    expect(sample.rows.map((r) => r.words.map((w) => [w.w, w.tag || '', !!w.ex, w.cf.length]))).toEqual([[['annoyed', '', true, 1]], [['indignant', 'formal', true, 1]]]);
    expect(makePrompt('비웃다')).toContain(SHAPE);
    expect(makePrompt('비웃다')).toContain('말: 비웃다');
    expect(makePrompt('비웃다')).toContain('## 꼴이 닮은 말');
    const q = fillPrompt(parseSet(OWN));
    expect(q).toContain('look down on: 상대를 자신보다');
    expect(q).toContain('바꾸지 말고');
  });
});

describe('Korean similar word sets', () => {
  test('쉼표 목록·한 줄에 하나·「말: 차이」 모두 읽고, 괄호는 아는 꼬리표만', () => {
    const r = parseSet('비웃다, 조소하다、코웃음(을) 치다\n- 비아냥거리다: 말로 빈정대는 쪽\n1. 조소하다(격식)\n깔보다 — 낮춰 보는 마음 쪽\n웃다(笑)\n열받다 (informal)', 'ko');
    expect(r.left).toEqual([]);
    expect(allWords(r).map((w) => [w.w, w.tag || '', w.m])).toEqual([
      ['비웃다', '', ''], ['조소하다', '', ''], ['코웃음(을) 치다', '', ''], ['비아냥거리다', '', '말로 빈정대는 쪽'],
      ['조소하다', 'formal', ''], ['깔보다', '', '낮춰 보는 마음 쪽'], ['웃다(笑)', '', ''], ['열받다', 'informal', ''],
    ]);
  });

  test('## 이나 끝이 쌍점인 줄은 갈래, 문장·예는 말로 읽지 않는다', () => {
    const r = parseSet('여기 정리했습니다. 도움이 되길 바랍니다.\n## 말로\n비아냥거리다\n- 예: 그는 늘 비아냥거린다.\n얼굴로:\n코웃음 치다\n이 말들은 모두 상대를 낮추어 보는 마음에서 나오는 표현입니다', 'ko');
    expect(r.rows.map((x) => [x.name, x.words.map((w) => w.w)])).toEqual([['말로', ['비아냥거리다']], ['얼굴로', ['코웃음 치다']]]);
    expect(findIn(r, '비아냥거리다').ex).toBe('그는 늘 비아냥거린다.');
    expect(r.left).toEqual(['여기 정리했습니다. 도움이 되길 바랍니다.', '이 말들은 모두 상대를 낮추어 보는 마음에서 나오는 표현입니다']);
  });

  test('영어 묶음 읽기는 한글 말을 말로 보지 않는다(한국어 읽기와 따로)', () => {
    expect(allWords(parseSet('비웃다, 조소하다')).length).toBe(0);
  });

  test('글로 쓰고 다시 읽으면 같은 묶음: 차이 없는 말은 쌍점 없이 쓴다', () => {
    const a = parseSet('## 말로\n비웃다\n조소하다 (formal): 글에서 쓰는 말\n## 얼굴로\n코웃음(을) 치다', 'ko');
    const t = setText(a);
    expect(t).toBe('## 말로\n비웃다\n조소하다 (formal): 글에서 쓰는 말\n\n## 얼굴로\n코웃음(을) 치다');
    expect(parseSet(t, 'ko').rows).toEqual(a.rows);
    const one = parseSet('비웃다, 깔보다: 낮춰 보다', 'ko');
    expect(parseSet(setText(one), 'ko').rows).toEqual(one.rows);
  });

  test('채우기는 비어 있는 차이만, 적어 둔 차이와 말 수는 그대로', () => {
    const own = parseSet('비웃다\n조소하다: 내 말', 'ko');
    const { set, filled } = fillSet(own, parseSet('비웃다: 가장 넓은 말\n조소하다: 다른 말\n깔보다: 더한 말', 'ko'));
    expect(filled).toBe(1);
    expect(allWords(set).map((w) => [w.w, w.m])).toEqual([['비웃다', '가장 넓은 말'], ['조소하다', '내 말']]);
    expect(lacking(own).m).toBe(1);
  });

  test('질문: 예문은 묻지 않고, 보기 꼴은 한국어 읽기로 그대로 읽힌다', () => {
    const q = makeKoPrompt('비웃다');
    expect(q).toContain('말: 비웃다');
    expect(q).toContain('예문은 쓰지 마세요');
    const sample = parseSet(q.split('\n\n').pop(), 'ko');
    expect(sample.left).toEqual([]);
    expect(allWords(sample).map((w) => [w.w, w.tag || ''])).toEqual([['화나다', ''], ['성나다', ''], ['분개하다', 'formal'], ['열받다', 'informal']]);
    const f = fillKoPrompt(parseSet('비웃다\n깔보다: 낮춰 보다', 'ko'));
    expect(f).toContain('목록:\n\n비웃다\n깔보다: 낮춰 보다');
  });

  test('한국어 묶음 표시는 저장·동기화를 지나도 남는다', async () => {
    const a = createStore(memoryBackend(), () => 100);
    await a.saveSet({ name: '비웃다', lang: 'ko', rows: parseSet('비웃다, 깔보다', 'ko').rows });
    const b = createStore(memoryBackend(), () => 200);
    await b.applySnapshot(await a.snapshot());
    expect((await b.sets()).map((x) => [x.name, x.lang])).toEqual([['비웃다', 'ko']]);
  });
});

describe('similar word sets: keeping and sync', () => {
  const mk = (t = { v: 100 }) => createStore(memoryBackend(), () => t.v);
  const S = (id, updatedAt, name = 'n') => ({ id, name, rows: [{ name: 'r', words: [{ w: 'mock', m: 'x', ex: '', cf: [] }] }], createdAt: 1, updatedAt });

  test('저장·목록·지우기는 지운 표시를 남긴다', async () => {
    const s = mk();
    const a = await s.saveSet({ name: '비웃다', rows: [] });
    expect((await s.sets()).map((x) => x.name)).toEqual(['비웃다']);
    await s.deleteSet(a.id);
    expect(await s.sets()).toEqual([]);
    expect((await s.getMeta('tomb', {}))['s:' + a.id]).toBe(100);
  });

  test('동기화: 새 쪽이 이기고, 지운 표시가 늦으면 지우고, 묶음 없는 옛 버전 문서는 지우지 않는다', () => {
    const D = (o = {}) => ({ v: 1, words: [], texts: [], log: {}, pos: {}, tomb: {}, ...o });
    const m = mergeDocs(D({ sets: [S('a', 10, 'old')] }), D({ sets: [S('a', 20, 'new')] }), 100);
    expect(m.sets.map((x) => x.name)).toEqual(['new']);
    expect(sameDoc(m, mergeDocs(D({ sets: [S('a', 20, 'new')] }), D({ sets: [S('a', 10, 'old')] }), 100))).toBe(true);
    expect(mergeDocs(D({ sets: [S('a', 10)] }), D({ tomb: { 's:a': 50 } }), 100).sets).toEqual([]);
    expect(mergeDocs(D({ sets: [S('a', 60)] }), D({ tomb: { 's:a': 50 } }), 100).sets.length).toBe(1);
    const old = { v: 1, words: [], texts: [], log: {}, pos: {}, tomb: {} };
    expect(mergeDocs(D({ sets: [S('a', 10)] }), old, 100).sets.length).toBe(1);
  });

  test('받아 온 문서를 얹으면 묶음이 오고, 다른 기기에서 지운 것은 여기서도 지운다', async () => {
    const s = mk();
    await s.applySnapshot({ v: 1, words: [], texts: [], log: {}, pos: {}, tomb: {}, sets: [S('a', 10), S('b', 10)] });
    expect((await s.sets()).map((x) => x.id).sort()).toEqual(['a', 'b']);
    await s.applySnapshot({ v: 1, words: [], texts: [], log: {}, pos: {}, tomb: { 's:a': 50 }, sets: [S('b', 10)] });
    expect((await s.sets()).map((x) => x.id)).toEqual(['b']);
    await s.applySnapshot({ v: 1, words: [], texts: [], log: {}, pos: {}, tomb: {} });
    expect((await s.sets()).map((x) => x.id)).toEqual(['b']);
    expect((await s.snapshot()).sets.map((x) => x.id)).toEqual(['b']);
  });

  test('백업에 묶음이 들어가고, 되살리면 지운 묶음도 돌아온다', async () => {
    const t = { v: 100 };
    const s = mk(t);
    const a = await s.saveSet({ name: '비웃다', rows: S('x', 1).rows });
    const json = await s.exportJson();
    t.v = 200;
    await s.deleteSet(a.id);
    t.v = 300;
    const r = await s.importJson(json);
    expect(r.sets).toBe(1);
    const back = await s.sets();
    expect(back.map((x) => x.name)).toEqual(['비웃다']);
    expect(back[0].updatedAt).toBe(300);
    expect((await s.getMeta('tomb', {}))['s:' + a.id]).toBeUndefined();
  });
});
