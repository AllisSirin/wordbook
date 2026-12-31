import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { review, newCard, dueWords, upcomingWords, streak, dayKey, previewIntervals } from '../src/srs.js';
import { candidates, formOf, phraseForms } from '../src/lemma.js';
import { normPos, tidyMeaning } from '../src/pos.js';
import { parseCommons, parseDatamuse } from '../src/dict.js';
import { findDupes, sameWordIn, savedFor, similarSaved } from '../src/dupes.js';
import { sentencePool } from '../src/quiz.js';
import { tokenize, sentenceAt, wordCounts, paragraphAt, isPassage, normKey, unitsOf, canBePhrase, nameSpan, readProgress, numberedTitles, chapterOrder, readLast, wrongReads, shownBy, nearChapters, splitTitle, nextTitle } from '../src/text.js';
import { makeCloze, buildQuestion, isCorrect, availableTypes, savedOther, hintOf, hintMore, inflect, formTag } from '../src/quiz.js';
import { ASK_MODES, parseGoogle, koMeaning, translateGoogle, parseEnglish, parseKoWiktionary, parseKoExtract, lookupEnglish, lookupKorean, aiPrompt, naverUrl, guessRefType, REF_TYPES } from '../src/dict.js';
import { pickVoice, speechLang, hasVoice, voiceChoices, voiceLabel, shortName, voiceName } from '../src/speech.js';
import { renderMd } from '../src/md.js';
import { buildCandidates, joinMeanings, tagOf } from '../src/cands.js';
import { geminiStream, hasKey, geminiCall, parseJson, aiWord, aiKoWord, aiRef, refPrompt, LlmError, forgetModel } from '../src/llm.js';
import { createStore, memoryBackend, hasLong, toCsv, toAnkiTsv, shownWord, HEAD, headOf } from '../src/store.js';

const DAY = 86400000;

describe('srs', () => {
  test('good 흐름은 1일, 3일, 이후 배수로 늘어난다', () => {
    let c = newCard(0);
    c = review(c, 'good', 0);
    expect(c.interval).toBe(1);
    c = review(c, 'good', DAY);
    expect(c.interval).toBe(3);
    c = review(c, 'good', 4 * DAY);
    expect(c.interval).toBe(Math.round(3 * 2.5));
    expect(c.due).toBe(4 * DAY + c.interval * DAY);
  });
  test('again 은 10분 뒤 다시, 횟수 초기화, lapses 증가', () => {
    let c = review(review(newCard(0), 'good', 0), 'good', 0);
    c = review(c, 'again', 1000);
    expect(c.interval).toBe(0);
    expect(c.reps).toBe(0);
    expect(c.lapses).toBe(1);
    expect(c.due).toBe(1000 + 600000);
  });
  test('ease 는 1.3 아래로 내려가지 않는다', () => {
    let c = newCard(0);
    for (let i = 0; i < 20; i++) c = review(c, 'again', 0);
    expect(c.ease).toBe(1.3);
  });
  test('잘못된 등급은 에러', () => {
    expect(() => review(newCard(0), 'nope', 0)).toThrow();
  });
  test('dueWords 는 기한 순, 한도 적용', () => {
    const mk = (id, due) => ({ id, srs: { due } });
    const r = dueWords([mk('a', 50), mk('b', 10), mk('c', 999)], 100, 1);
    expect(r.map((w) => w.id)).toEqual(['b']);
  });
  test('previewIntervals 표시', () => {
    expect(previewIntervals(newCard(0), 0)).toEqual({ again: '10m', hard: '1d', good: '1d', easy: '4d' });
  });
  test('streak: 오늘 안 했어도 어제까지 이어졌으면 유지', () => {
    const now = new Date(2026, 11, 16, 12).getTime();
    const log = { [dayKey(now - DAY)]: 3, [dayKey(now - 2 * DAY)]: 1 };
    expect(streak(log, now)).toBe(2);
    log[dayKey(now)] = 1;
    expect(streak(log, now)).toBe(3);
    expect(streak({}, now)).toBe(0);
  });
});

describe('lemma', () => {
  test.each([
    ['running', 'run'], ['studies', 'study'], ['wolves', 'wolf'], ['stopped', 'stop'],
    ['made', 'make'], ['children', 'child'], ['hoping', 'hope'], ['boxes', 'box'],
    ['happier', 'happy'], ['dying', 'die'], ["Tom's", 'tom'], ['carried', 'carry'],
  ])('%s -> %s 후보에 포함', (raw, want) => {
    expect(candidates(raw)).toContain(want);
  });
  test('원형이 항상 첫 후보', () => {
    expect(candidates('Running')[0]).toBe('running');
    expect(candidates('...')).toEqual([]);
  });
});

describe('text', () => {
  test('tokenize 는 원문을 그대로 이어 붙인다', () => {
    const t = "Hello, world! It's well-known — isn't it?\n\nNew para.";
    const toks = tokenize(t);
    expect(toks.map((x) => x.text).join('')).toBe(t);
    expect(toks.filter((x) => x.type === 'word').map((x) => x.text)).toEqual(['Hello', 'world', 'It', 'well', 'known', "isn't", 'it', 'New', 'para']);
    for (const x of toks) expect(t.slice(x.start, x.start + x.text.length)).toBe(x.text);
  });
  test('accented letters and combining marks stay in their word', () => {
    const t = 'The oíche, a fiancé’s Café, cafe\u0301 and Ásgeir Grímsson.';
    const toks = tokenize(t);
    expect(toks.map((x) => x.text).join('')).toBe(t);
    expect(toks.filter((x) => x.type === 'word').map((x) => x.text)).toEqual(['The', 'oíche', 'a', 'fiancé', 'Café', 'cafe\u0301', 'and', 'Ásgeir', 'Grímsson']);
    expect(nameSpan(t, t.indexOf('Ásgeir'), 6).text).toBe('Ásgeir Grímsson');
    expect(candidates('fiancé')[0]).toBe('fiancé');
    expect(candidates('Cafés')).toContain('café');
    expect(candidates('“run”')[0]).toBe('run');
  });
  test('a number is a word, with what is written onto it', () => {
    const w = (t) => { const toks = tokenize(t); expect(toks.map((x) => x.text).join('')).toBe(t); return toks.filter((x) => x.type === 'word').map((x) => x.text); };
    expect(w('In 1984, at 5:30, 1,000 of 3.14.')).toEqual(['In', '1984', 'at', '5:30', '1,000', 'of', '3.14']);
    expect(w('$5 or 50% on the 21st in the 1980s at 5pm.')).toEqual(['$5', 'or', '50%', 'on', 'the', '21st', 'in', 'the', '1980s', 'at', '5pm']);
    expect(w('The house12 of 1990’s kind')).toEqual(['The', 'house', '12', 'of', '1990', 'kind']);
    expect(unitsOf('born in 1984')).toEqual(['born', 'in', '1984']);
    expect(normKey('$5')).not.toBe(normKey('5'));
  });
  test('a number has no other forms and is not dropped from a phrase', () => {
    expect(candidates('21st')).toEqual(['21st']);
    expect(formOf('5pm', 'pm')).toBe(false);
    expect(formOf('1984', '1984')).toBe(true);
    expect(phraseForms('born in 1984')).toEqual([]);
  });
  test('a number is not found inside a longer one', () => {
    expect(locate('In 1985 he was 5.', 'In 1985 he was 5.', '5')).toEqual({ index: 15, length: 1, exact: true });
    expect(makeCloze('In 1985 he was 5.', ['5']).text).toBe('In 1985 he was _____.');
    expect(makeCloze('The house12 fell.', ['house']).text).toBe('The _____12 fell.');
  });
  test('sentenceAt: p.m. 다음 소문자, 따옴표 안 물음표 다음 소문자는 한 문장', () => {
    const t = 'Mr. Smith arrived at 5 p.m. with a U.S. flag. “Why?” she asked. Then he left.';
    expect(sentenceAt(t, t.indexOf('flag'))).toBe('Mr. Smith arrived at 5 p.m. with a U.S. flag.');
    expect(sentenceAt(t, t.indexOf('asked'))).toBe('“Why?” she asked.');
    expect(sentenceAt(t, t.indexOf('Then'))).toBe('Then he left.');
    expect(sentenceAt('One.\n\nlower start here.', 1)).toBe('One.');
  });
  test('unitsOf: 저장한 문장과 본문을 같은 낱말로 나눈다', () => {
    expect(unitsOf('Mary’s well-known dog didn’t bark at 3 o’clock—or so.')).toEqual(unitsOf(normKey('Mary’s well-known dog didn’t bark at 3 o’clock—or so.')));
    expect(unitsOf('Mary’s dog')).toEqual(['mary', 'dog']);
  });
  test('sentenceAt 는 해당 문장만', () => {
    const t = 'First one. Dr. Smith said hello! Is this "a quote?" Yes it is.\n\nNext paragraph here.';
    expect(sentenceAt(t, t.indexOf('hello'))).toBe('Dr. Smith said hello!');
    expect(sentenceAt(t, t.indexOf('First'))).toBe('First one.');
    expect(sentenceAt(t, t.indexOf('quote'))).toBe('Is this "a quote?"');
    expect(sentenceAt(t, t.indexOf('Next'))).toBe('Next paragraph here.');
    expect(sentenceAt(t, t.indexOf('Yes'))).toBe('Yes it is.');
  });
  test('마침표 없는 글도 통째로', () => {
    expect(sentenceAt('no punctuation here', 5)).toBe('no punctuation here');
  });
  test('wordCounts', () => {
    const m = wordCounts('The cat and the Cat');
    expect(m.get('the')).toBe(2);
    expect(m.get('cat')).toBe(2);
  });
});

const mkWord = (id, word, meaning, sentence = '') => ({ id, lang: 'en', word, surface: word, meaning, sentence });

describe('quiz', () => {
  test('makeCloze 는 활용형도 가린다', () => {
    expect(makeCloze('She was running fast.', ['running', 'run'])).toEqual({ text: 'She was _____ fast.', answer: 'running' });
    expect(makeCloze('Rundown place.', ['run'])).toBeNull();
    expect(makeCloze('', ['run'])).toBeNull();
  });
  test('보기에 정답이 정확히 하나, 중복 없음', () => {
    const all = [mkWord('1', 'apple', 'a fruit'), mkWord('2', 'bake', 'cook in oven'), mkWord('3', 'cargo', 'goods'), mkWord('4', 'dwell', 'live'), mkWord('5', 'eager', 'keen')];
    for (const type of ['def2word', 'word2def']) {
      const q = buildQuestion(all[0], all, type, () => 0.3);
      expect(new Set(q.options).size).toBe(q.options.length);
      expect(q.options.filter((o) => o === q.answer).length).toBe(1);
      expect(q.options.length).toBe(4);
      expect(isCorrect(q, q.answer)).toBe(true);
    }
  });
  test('단어가 적으면 객관식을 빼고 직접 입력만', () => {
    const all = [mkWord('1', 'apple', 'a fruit'), mkWord('2', 'bake', 'oven')];
    expect(availableTypes(all[0], all)).toEqual(['typing']);
    const q = buildQuestion(all[0], all, 'def2word');
    expect(q.type).toBe('typing');
    expect(isCorrect(q, '  APPLE ')).toBe(true);
    expect(isCorrect(q, 'apples')).toBe(false);
  });
  test('빈칸 문제는 원문 문장이 있을 때만', () => {
    const w = mkWord('1', 'run', 'to move fast', 'They run every day.');
    const all = [w, mkWord('2', 'b', 'x'), mkWord('3', 'c', 'y'), mkWord('4', 'd', 'z')];
    const q = buildQuestion(w, all, 'cloze', () => 0.1);
    expect(q.type).toBe('cloze');
    expect(q.prompt).toBe('They _____ every day.');
    expect(isCorrect(q, 'run')).toBe(true);
  });
  test('다른 언어 단어는 보기에 섞이지 않는다', () => {
    const ko = { ...mkWord('9', '사과', 'apple'), lang: 'ko' };
    const all = [mkWord('1', 'a', 'x'), mkWord('2', 'b', 'y'), mkWord('3', 'c', 'z'), mkWord('4', 'd', 'w'), ko];
    const q = buildQuestion(all[0], all, 'def2word', () => 0.5);
    expect(q.options).not.toContain('사과');
  });
});

describe('blank choices in the form of the sentence', () => {
  const v = (id, word, extra = {}) => ({ id, lang: 'en', word, surface: word, meaning: 'm' + id, pos: 'v.', ...extra });
  const card = v('c', 'hesitate', { meaning: '망설이다', sentence: 'She hesitated at the door.' });
  test('a past tense blank has every choice in the past tense', () => {
    const all = [card, v('1', 'glower'), v('2', 'stop'), v('3', 'carry'), { ...v('4', 'apple'), pos: 'n.' }];
    const q = buildQuestion(card, all, 'cloze', () => 0.5);
    expect(q.answer).toBe('hesitated');
    expect(q.options.sort()).toEqual(['carried', 'glowered', 'hesitated', 'stopped']);
    expect(isCorrect(q, 'hesitated')).toBe(true);
    expect(isCorrect(q, 'stopped')).toBe(false);
  });
  test('a form read in a sentence is used over a rule; an irregular past is not guessed', () => {
    const all = [card, v('1', 'abet', { surface: 'abetted' }), v('2', 'run'), v('3', 'glower'), v('4', 'stop')];
    const q = buildQuestion(card, all, 'cloze', () => 0.5);
    expect(q.options).toContain('abetted');
    expect(q.options).not.toContain('runned');
    expect(q.options.length).toBe(4);
  });
  test('the start of a sentence does not make the choice a capital', () => {
    const c = { ...card, sentence: 'Hesitated, she turned.' };
    expect(buildQuestion(c, [c, v('1', 'glower'), v('2', 'stop'), v('3', 'carry')], 'cloze', () => 0.5).answer).toBe('hesitated');
  });
  test('a blank in the saved form keeps the saved forms', () => {
    const c = { ...card, sentence: 'Do not hesitate to ask.' };
    const q = buildQuestion(c, [c, v('1', 'glower'), v('2', 'stop'), v('3', 'carry')], 'cloze', () => 0.5);
    expect(q.options.sort()).toEqual(['carry', 'glower', 'hesitate', 'stop']);
  });
  test('a phrase blank shows the blanks as written, other phrases in the same form', () => {
    const p = { id: 'p', lang: 'en', word: 'make oneself scarce', surface: 'make oneself scarce', meaning: '자리를 피하다', pos: 'idiom', sentence: 'They made themselves scarce.' };
    const all = [p, { ...v('1', 'ask after'), pos: 'phr. v.' }, { ...v('2', 'cap off'), pos: 'phr. v.' }, { ...v('3', 'carve up'), pos: 'phr. v.' }, v('4', 'glower')];
    const q = buildQuestion(p, all, 'cloze', () => 0.5);
    expect(q.prompt).toBe('They _____ themselves _____.');
    expect(q.answer).toBe('made … scarce');
    expect(q.options.sort()).toEqual(['asked after', 'capped off', 'carved up', 'made … scarce']);
  });
  const common = new Map(['viciously', 'vicious', 'gently', 'gentle', 'briskly', 'brisk', 'sternly', 'stern', 'grim', 'grimly', 'yelp', 'shred'].map((w, i) => [w, 20000 + i]));
  const adj = (id, word, extra = {}) => ({ ...v(id, word), pos: 'adj.', ...extra });
  test('grim read as "grimly" is not asked as a blank: the answer is the word saved', () => {
    const c = adj('c', 'grim', { surface: 'grimly', sentence: '“Right,” Rachel said grimly.', examples: ['The news was grim for everyone there.'] });
    const all = [c, adj('1', 'drab'), adj('2', 'vicious'), adj('3', 'crude'), adj('4', 'mulish')];
    expect(sentencePool(c).map((x) => x.text)).toEqual(['The news was grim for everyone there.']);
    const q = buildQuestion(c, all, 'cloze', () => 0.5, common);
    expect(q.answer).toBe('grim');
    expect(q.prompt).toBe('The news was _____ for everyone there.');
    expect(availableTypes({ ...c, examples: [] }, all)).not.toContain('cloze');
  });
  test('a word saved as a noun but read as a verb is a past tense choice; shred is not a past', () => {
    const all = [card, { ...v('1', 'thwart'), pos: 'n.', sentence: 'They thwarted him.' }, { ...v('2', 'growl'), pos: 'n.' }, v('3', 'shred'), v('4', 'yelped'), v('5', 'stop'), v('6', 'daresay')];
    const q = buildQuestion(card, all, 'cloze', () => 0.5, common);
    expect(q.options.sort()).toEqual(['hesitated', 'stopped', 'thwarted', 'yelped']);
  });
  test('a plural blank leaves out plurals no rule gets right', () => {
    const n = (id, word) => ({ ...v(id, word), pos: 'n.' });
    const c = { ...n('c', 'peasant'), sentence: 'The peasants fled.' };
    const all = [c, n('1', 'footman'), n('2', 'stomach'), n('3', 'nuptials'), n('4', 'uncaring'), n('5', 'bard'), n('6', 'crevice'), n('7', 'church'), n('8', 'minstrel')];
    const q = buildQuestion(c, all, 'cloze', () => 0.5, common);
    expect(q.options.sort()).toEqual(['bards', 'crevices', 'minstrels', 'peasants']);
  });
  test('an -ly word saved on purpose is its own word: -ly choices, saved -ly words first', () => {
    const lyCommon = new Map([...common, ['crude', 1], ['crudely', 2], ['easterly', 5], ['east', 6]]);
    const grimly = { ...v('ly', 'grimly'), pos: 'adv.', sentence: 'He smiled grimly.' };
    const all = [grimly, adj('g', 'grim'), adj('1', 'crude'), { ...v('2', 'haphazardly'), pos: 'adv.' }, adj('3', 'drab'), adj('4', 'vicious')];
    const q = buildQuestion(grimly, all, 'cloze', () => 0.5, lyCommon);
    expect(q.answer).toBe('grimly');
    expect(q.options.sort()).toEqual(['crudely', 'grimly', 'haphazardly', 'viciously']);
    const typing = buildQuestion(all[1], all, 'typing');
    expect(isCorrect(typing, 'grimly')).toBe(false);
    expect(savedOther(all[1], all, 'grimly').id).toBe('ly');
    expect(savedOther(grimly, all, 'grim').id).toBe('g');
  });
  test('forms by rule', () => {
    expect(['stop', 'carry', 'bake', 'glower'].map((w) => inflect(w, 'ed'))).toEqual(['stopped', 'carried', 'baked', 'glowered']);
    expect(['lie', 'bake', 'see', 'run'].map((w) => inflect(w, 'ing'))).toEqual(['lying', 'baking', 'seeing', 'running']);
    expect(['box', 'city', 'day'].map((w) => inflect(w, 's'))).toEqual(['boxes', 'cities', 'days']);
    expect(['happy', 'gentle', 'basic', 'grim', 'due', 'true'].map((w) => inflect(w, 'ly'))).toEqual(['happily', 'gently', 'basically', 'grimly', 'duly', 'truly']);
    expect([formTag('run', 'ran'), formTag('abet', 'abetted'), formTag('child', 'children'), formTag('run', 'run'), formTag('fuzzy', 'fuzz')]).toEqual(['ed', 'ed', 's', '', null]);
  });
});

describe('typing the word for a meaning', () => {
  const w = (id, word, meaning, lang = 'en') => ({ id, lang, word, surface: word, meaning });
  const card = w('1', 'scowl', '노려보다');
  const all = [card, w('2', 'glower', '노려보다'), w('3', 'drab', '칙칙한'), w('4', 'glower', '노려보다', 'ko')];
  test('another saved word is told apart, in any form', () => {
    expect(savedOther(card, all, 'glower').id).toBe('2');
    expect(savedOther(card, all, ' Glowered ').id).toBe('2');
    expect(savedOther(card, all, 'scowl')).toBeNull();
    expect(savedOther(card, all, 'frown')).toBeNull();
    expect(savedOther(w('5', '노려보다', 'x', 'ko'), [w('5', '노려보다', 'x', 'ko'), w('6', '쏘아보다', 'y', 'ko')], '쏘아보다').id).toBe('6');
  });
  test('a hint shows the first letters of each word, one more each time', () => {
    expect(hintOf('glower', 1)).toBe('g _ _ _ _ _');
    expect(hintOf('glower', 2)).toBe('g l _ _ _ _');
    expect(hintOf('cut a figure', 1)).toBe('c _ _   a   f _ _ _ _ _');
    expect(hintOf("o'clock", 1)).toBe("o ' _ _ _ _ _");
    expect([hintMore('glower', 4), hintMore('glower', 5)]).toEqual([true, false]);
  });
});

describe('dict', () => {
  const enJson = [{ word: 'run', phonetic: '/rʌn/', phonetics: [{ text: '/rʌn/', audio: 'a.mp3' }], meanings: [{ partOfSpeech: 'verb', definitions: [{ definition: 'To move fast.', example: 'I run.' }, { definition: 'To operate.' }] }] }];
  test('parseEnglish', () => {
    const p = parseEnglish(enJson);
    expect(p.phonetic).toBe('/rʌn/');
    expect(p.senses.length).toBe(2);
    expect(p.senses[0]).toEqual({ pos: 'verb', def: 'To move fast.', example: 'I run.' });
    expect(parseEnglish({ title: 'No Definitions Found' })).toBeNull();
    expect(parseEnglish([])).toBeNull();
  });
  test('lookupEnglish 는 활용형 실패 시 기본형을 시도', async () => {
    const calls = [];
    const fake = async (url) => {
      calls.push(url);
      return url.endsWith('/run') ? { ok: true, json: async () => enJson } : { ok: false, status: 404, json: async () => ({}) };
    };
    const r = await lookupEnglish('Running', fake);
    expect(r.ok).toBe(true);
    expect(r.lemma).toBe('run');
    expect(calls.filter((u) => u.includes('dictionaryapi'))[0].endsWith('/running')).toBe(true);
  });
  test('사전에 활용형도 올라 있어도 저장은 원형으로', async () => {
    const adj = { ok: true, json: async () => [{ word: 'x', phonetics: [], meanings: [{ partOfSpeech: 'adjective', definitions: [{ definition: 'dull' }] }] }] };
    const make = (words) => async (url) => (words.some((w) => url.endsWith('/' + w)) ? { ok: true, json: async () => (url.endsWith('/interesting') ? adj.json() : enJson) } : { ok: false, status: 404, json: async () => ({}) });
    const all = ['running', 'run', 'studies', 'study', 'hoping', 'hope', 'hop', 'carried', 'carry', 'wolves', 'wolf', 'children', 'child', 'made', 'make', 'news', 'new', 'water', 'wate', 'bed', 'be', 'feed', 'fee', 'interesting', 'interest', 'evening', 'even', 'interested', 'interest'];
    const f = make(all);
    for (const [raw, want] of [['running', 'run'], ['studies', 'study'], ['hoping', 'hope'], ['carried', 'carry'], ['wolves', 'wolf'], ['children', 'child'], ['made', 'make'], ['news', 'news'], ['water', 'water'], ['bed', 'bed'], ['feed', 'feed'], ['interesting', 'interesting'], ['evening', 'evening'], ['interested', 'interested']]) {
      expect([raw, (await lookupEnglish(raw, f, { google: false })).lemma]).toEqual([raw, want]);
    }
  });
  test('네트워크 실패와 없는 단어를 구분', async () => {
    const boom = async () => { throw new Error('x'); };
    expect((await lookupEnglish('zzz', boom)).error).toBe('network');
    const nf = async () => ({ ok: false, json: async () => ({}) });
    expect((await lookupEnglish('zzz', nf)).error).toBe('notfound');
  });
  test('parseKoWiktionary 는 HTML 제거', () => {
    const p = parseKoWiktionary({ ko: [{ partOfSpeech: '명사', definitions: [{ definition: '<a href="x">사과</a>나무의 <b>열매</b>.' }] }] });
    expect(p.senses[0].def).toBe('사과나무의 열매.');
    expect(parseKoWiktionary({ en: [] })).toBeNull();
  });
  test('lookupKorean 빈 입력/실패', async () => {
    expect((await lookupKorean('  ')).error).toBe('empty');
    const nf = async () => ({ ok: false, json: async () => ({}) });
    expect((await lookupKorean('사과', nf)).error).toBe('notfound');
  });
  test('링크와 AI 질문', () => {
    expect(naverUrl('a b', 'en')).toBe('https://en.dict.naver.com/#/search?query=a%20b');
    expect(naverUrl('사과', 'ko')).toContain('ko.dict.naver.com');
    const p = aiPrompt({ word: 'run', sentence: 'They run it.', context: 'Before. They run it. After.' });
    expect(p).toContain('선택한 표현: run');
    expect(p).toContain('앞뒤 문맥: Before.');
  });

  test('a word typed in the Look up tab has no text, so neither prompt asks about one', async () => {
    const { wordPrompt } = await import('../src/llm.js');
    for (const p of [aiPrompt({ word: 'tenacious', sentence: '', context: '' }), wordPrompt({ word: 'tenacious', sentence: '', context: '' })]) {
      expect(p).toContain('표현: tenacious');
      expect(p).not.toMatch(/아래 글에서|이 문장에서|선택한 표현/);
    }
    expect(wordPrompt({ word: 'run', sentence: 'They run it.' })).toContain('이 문장에서 쓰인 뜻을 우선');
  });
});

describe('store', () => {
  const mk = () => createStore(memoryBackend(), () => 1000);
  test('같은 단어를 다시 저장하면 합쳐진다(문장만 추가)', async () => {
    const s = mk();
    const a = await s.saveWord({ lang: 'en', word: 'Run', meaning: 'move', sentence: 'I run.' });
    expect(a.created).toBe(true);
    const b = await s.saveWord({ lang: 'en', word: 'run', meaning: '', sentence: 'We run.' });
    expect(b.created).toBe(false);
    expect(b.word.meaning).toBe('move');
    expect(b.word.sentences.length).toBe(2);
    expect((await s.words()).length).toBe(1);
  });
  test('종류를 고르지 않음으로 다시 저장하면 지워지고, 고른 적 없는 저장은 그대로 둔다', async () => {
    const s = mk();
    await s.saveWord({ lang: 'en', word: 'volvo', meaning: 'car maker', ref: { rtype: 'Organization' } });
    expect((await s.saveWord({ lang: 'en', word: 'volvo', meaning: '', ref: { pending: true } })).word.rtype).toBe('Organization');
    expect((await s.saveWord({ lang: 'en', word: 'volvo', meaning: 'car maker', ref: { rtype: '', typePicked: true } })).word.rtype).toBe('');
  });
  test('여러 개를 지우고 되돌리면 메모·그림까지 돌아오고 다음 동기화에서 다시 지워지지 않는다', async () => {
    let t = 1000;
    const s = createStore(memoryBackend(), () => t);
    const a = await s.saveWord({ lang: 'en', word: 'fika', meaning: '커피 휴식', ref: { rtype: 'Food' } });
    const b = await s.saveWord({ lang: 'en', word: 'lagom', meaning: '알맞음' });
    const c = await s.saveWord({ lang: 'en', word: 'hygge', meaning: '아늑함' });
    await s.updateWord({ ...a.word, memo: '스웨덴의 커피 시간' });
    await s.setMeta('img:' + a.word.key, 'data:image/png;base64,AA');
    t = 2000;
    const gone = await s.deleteWords([a.word.id, b.word.id]);
    expect(gone.length).toBe(2);
    expect((await s.words()).map((w) => w.word)).toEqual(['hygge']);
    expect(await s.getMeta('img:' + a.word.key, '')).toBe('');
    expect(Object.keys(await s.getMeta('tomb', {})).sort()).toEqual(['w:en:fika', 'w:en:lagom']);
    t = 3000;
    await s.restoreWords(gone);
    const ws = await s.words();
    expect(ws.map((w) => w.word).sort()).toEqual(['fika', 'hygge', 'lagom']);
    const f = await s.withLong(ws.find((w) => w.word === 'fika'));
    expect(f.memo).toBe('스웨덴의 커피 시간');
    expect(f.rtype).toBe('Food');
    expect(f.updatedAt).toBe(3000);
    expect(await s.getMeta('img:' + a.word.key, '')).toBe('data:image/png;base64,AA');
    expect(await s.getMeta('tomb', {})).toEqual({});
    expect(c.word.id).toBeTruthy();
  });
  test('언어가 다르면 다른 단어', async () => {
    const s = mk();
    await s.saveWord({ lang: 'en', word: 'a', meaning: 'x' });
    await s.saveWord({ lang: 'ko', word: 'a', meaning: 'x' });
    expect((await s.words()).length).toBe(2);
  });
  test('내보내기-불러오기 왕복, 중복은 건너뜀', async () => {
    const s = mk();
    await s.saveWord({ lang: 'en', word: 'a', meaning: 'x' });
    await s.saveText({ title: 't', body: 'hello' });
    await s.logReview(Date.now());
    const json = await s.exportJson();
    const s2 = mk();
    expect(await s2.importJson(json)).toEqual({ added: 1, skipped: 0, texts: 1, sets: 0 });
    expect(await s2.importJson(json)).toEqual({ added: 0, skipped: 1, texts: 0, sets: 0 });
    expect((await s2.texts()).length).toBe(1);
    await expect(s2.importJson('{"x":1}')).rejects.toThrow();
  });
  test('날짜 없는 단어가 있어도 CSV 내보내기는 끝까지 된다, 깨진 파일은 알아듣는 오류', async () => {
    expect(() => toCsv([{ word: 'a', meaning: 'b', lang: 'en' }])).not.toThrow();
    await expect(createStore(memoryBackend()).importJson('not json')).rejects.toThrow('Not a valid wordbook file.');
  });
  test('CSV 는 따옴표·쉼표 이스케이프, Anki 는 탭 제거', () => {
    const w = [{ word: 'a,b', meaning: 'say "hi"\nnow', pos: '', phonetic: '', sentence: 'S.', lang: 'en', createdAt: 0 }];
    const csv = toCsv(w);
    expect(csv).toContain('"a,b","say ""hi""\nnow"');
    expect(toAnkiTsv(w)).toBe('a,b\tsay "hi" now<br><i>S.</i>');
  });
});

describe('review sentences', () => {
  const card = { id: 'a', lang: 'en', word: 'hesitate', surface: 'hesitated', meaning: '망설이다', sentence: 'She hesitated at the door.', sentences: [{ text: 'She hesitated at the door.' }], examples: ['Do not hesitate to ask.', 'No example here.'] };
  const others = ['x1', 'x2', 'x3'].map((w, i) => ({ id: 'o' + i, lang: 'en', word: w, meaning: 'm' + i }));
  test('원래 문장과 사전 예문이 함께 풀에 들어가고, 단어가 없는 예문은 빠진다', () => {
    expect(sentencePool(card).map((x) => x.text)).toEqual(['She hesitated at the door.', 'Do not hesitate to ask.']);
  });
  test('직전에 낸 문장은 피해서 번갈아 나온다', () => {
    const a = buildQuestion({ ...card, lastSent: 'She hesitated at the door.' }, [card, ...others], 'cloze', () => 0);
    expect(a.sentence).toBe('Do not hesitate to ask.');
    expect(a.prompt).toBe('Do not _____ to ask.');
    expect(isCorrect(a, 'hesitate')).toBe(true);
    const b = buildQuestion({ ...card, lastSent: 'Do not hesitate to ask.' }, [card, ...others], 'cloze', () => 0);
    expect(b.sentence).toBe('She hesitated at the door.');
  });
  test('활용형으로 쓰인 예문도 빈칸이 되고 활용형 정답을 받는다', () => {
    const c = { id: 'b', lang: 'en', word: 'run', surface: 'run', meaning: '달리다', sentence: '', sentences: [], examples: ['He was running home.'] };
    const q = buildQuestion(c, [c, ...others], 'cloze', () => 0);
    expect(q.prompt).toBe('He was _____ home.');
    expect(isCorrect(q, 'running')).toBe(true);
  });
  test('문장이 하나뿐이어도 그 문장으로 낸다', () => {
    const c = { ...card, examples: [] };
    expect(buildQuestion({ ...c, lastSent: c.sentence }, [c, ...others], 'cloze', () => 0).sentence).toBe(c.sentence);
  });
});

describe('passage ask', () => {
  test('isPassage: 한두 단어는 사전, 네 단어부터 AI', () => {
    expect(isPassage('run')).toBe(false);
    expect(isPassage('give up')).toBe(false);
    expect(isPassage('it was a dark night')).toBe(true);
  });
  test('paragraphAt 는 문단만, 길면 선택 주변만', () => {
    const t = 'One para.\nStill one.\n\nSecond para here.';
    expect(paragraphAt(t, t.indexOf('Still'))).toBe('One para. Still one.');
    expect(paragraphAt(t, t.indexOf('Second'))).toBe('Second para here.');
    expect(paragraphAt('x'.repeat(5000), 2500, 1000).length).toBe(1000);
  });
  test('문장/문단 질문에 선택 부분·문맥·질문이 들어간다', () => {
    const p = aiPrompt({ mode: 'explain', text: 'It was bitter cold.', context: 'Before. It was bitter cold. After.', question: 'bitter 가 왜 쓰였나요?' });
    expect(p).toContain('[선택한 부분]\nIt was bitter cold.');
    expect(p).toContain('[앞뒤 문맥]');
    expect(p).toContain('특히 궁금한 점: bitter 가 왜 쓰였나요?');
    const f = aiPrompt({ mode: 'free', text: 'X y z w.', question: '이 비유가 무슨 뜻이죠?' });
    expect(f.startsWith('이 비유가 무슨 뜻이죠?')).toBe(true);
    expect(f).not.toContain('[앞뒤 문맥]');
    expect(aiPrompt({ mode: 'translate', text: 'Hi there you all.' })).not.toContain('특히 궁금한 점');
  });
});

describe('google gtx 영한', () => {
  const g = [[['달리다', 'run', null, null, 10]], [['noun', ['달리기', '연속', '득점', '조업', 'x', 'y', 'z']], ['verb', ['달리다', '운영하다']]]];
  test('parseGoogle 과 koMeaning', () => {
    const p = parseGoogle(g);
    expect(p.text).toBe('달리다');
    expect(p.groups[0]).toEqual({ pos: '명사', words: ['달리기', '연속', '득점', '조업', 'x', 'y'] });
    expect(koMeaning(p)).toBe('n. 달리기, 연속, 득점 · v. 달리다, 운영하다');
    expect(koMeaning(parseGoogle([[['안녕', 'hi']]]))).toBe('안녕');
    expect(parseGoogle(null)).toBeNull();
    expect(koMeaning(null)).toBe('');
  });
  test('lookupEnglish 는 영영이 막혀도 한국어 뜻이 있으면 성공', async () => {
    const fake = async (u) => (u.includes('translate.googleapis') ? { ok: true, json: async () => g } : { ok: false, json: async () => ({}) });
    const r = await lookupEnglish('Running', fake);
    expect(r.ok).toBe(true);
    expect(r.senses).toEqual([]);
    expect(r.ko.groups.length).toBe(2);
  });
  test('활용형은 기본형으로 다시 번역한다', async () => {
    const urls = [];
    const fake = async (u) => {
      urls.push(u);
      if (u.includes('dictionaryapi') && u.endsWith('/run')) return { ok: true, json: async () => [{ word: 'run', meanings: [{ partOfSpeech: 'verb', definitions: [{ definition: 'move' }] }] }] };
      if (u.includes('translate.googleapis')) return { ok: true, json: async () => g };
      return { ok: false, json: async () => ({}) };
    };
    const r = await lookupEnglish('running', fake);
    expect(r.lemma).toBe('run');
    expect(urls.some((u) => u.includes('translate') && u.includes('q=run&') || u.endsWith('q=run'))).toBe(true);
  });
  test('번역 실패는 null', async () => {
    expect(await translateGoogle('hi', 'en', 'ko', async () => { throw new Error('x'); })).toBeNull();
    expect(await translateGoogle('  ', 'en', 'ko')).toBeNull();
  });
});

describe('구문별 해석 질문', () => {
  test('끊어서 해석, 짚을 점, 전체 번역을 요구한다', () => {
    const p = aiPrompt({ mode: 'grammar', text: 'He ended up giving in to her.', context: 'Ctx.' });
    for (const k of ['구(phrase)와 절(clause)', '한국어 번역', '관용표현·구동사', '전치사', '전체', '서론이나 인사말 없이']) expect(p).toContain(k);
    expect(ASK_MODES.grammar.label).toBe('Chunks');
  });
});

describe('llm (Gemini)', () => {
  const cfg = { key: ' K ', model: '' };
  const reply = (obj) => async (url, init) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] } }] }), _url: url, _init: init });
  test('키 없음은 호출 전에 막는다', async () => {
    let called = false;
    await expect(geminiCall({ key: '' }, 'x', {}, async () => { called = true; })).rejects.toThrow();
    expect(called).toBe(false);
    expect(hasKey({ key: '  ' })).toBe(false);
  });
  test('요청은 키를 헤더로, 모델 기본값 사용', async () => {
    let seen;
    const f = async (url, init) => { seen = { url, init }; return reply('ok')(url, init); };
    expect(await geminiCall(cfg, 'hi', {}, f)).toBe('ok');
    expect(seen.url).toContain('/models/gemini-3.5-flash-lite:generateContent');
    expect(seen.url).not.toContain('key=');
    expect(seen.init.headers['x-goog-api-key']).toBe('K');
  });
  test('parseJson 은 코드블록과 잡글을 견딘다', () => {
    expect(parseJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJson('결과: {"a":2} 끝')).toEqual({ a: 2 });
    expect(() => parseJson('no json')).toThrow();
  });
  test('aiWord 는 필드를 정리해 돌려준다', async () => {
    const r = await aiWord(cfg, { word: 'running', sentence: 'She was running.' }, reply({ lemma: 'Run', pos: '동사', meaning: ' 달리다 ', other: '운영하다', note: '' }));
    expect(r).toEqual({ lemma: 'run', pos: '동사', meaning: '달리다', basic: '', other: '운영하다', note: '' });
    await expect(aiWord(cfg, { word: 'x' }, reply({ pos: 'a' }))).rejects.toThrow();
  });
  test('aiRef 의 kind 는 여덟 종류 이름일 때만 쓴다', async () => {
    expect(refPrompt({ word: 'Volvo' })).toContain('Organization(회사, 브랜드, 단체)');
    expect((await aiRef(cfg, { word: 'Volvo' }, reply({ kind: 'Organization', type: '스웨덴 자동차 회사', what: '자동차 회사' }))).kind).toBe('Organization');
    expect((await aiRef(cfg, { word: 'Volvo2' }, reply({ kind: 'Brand', type: '브랜드', what: '자동차' }))).kind).toBe('');
    expect((await aiRef(cfg, { word: 'Volvo3' }, reply({ type: '브랜드', what: '자동차' }))).kind).toBe('');
  });
  test('aiKoWord 는 사전 결과 꼴로 돌려준다', async () => {
    const r = await aiKoWord(cfg, '사과', reply({ pos: '명사', meaning: '사과나무의 열매.', other: '잘못을 비는 일.', example: '사과를 먹다.' }));
    expect(r.ok).toBe(true);
    expect(r.senses.length).toBe(2);
    expect(r.senses[0]).toEqual({ pos: '명사', def: '사과나무의 열매.', example: '사과를 먹다.' });
  });
  test('오류 종류를 구분한다', async () => {
    const st = (status, message) => async () => ({ ok: false, status, json: async () => ({ error: { message } }) });
    const code = async (f) => { try { await geminiCall(cfg, 'x', {}, f); } catch (e) { return e.code; } };
    expect(await code(st(400, 'API key not valid'))).toBe('badkey');
    expect(await code(st(404, 'model'))).toBe('model');
    expect(await code(st(429, 'quota'))).toBe('quota');
    expect(await code(async () => { throw new Error('x'); })).toBe('network');
    expect(await code(async () => ({ ok: true, json: async () => ({ candidates: [] }) }))).toBe('empty');
  });
});

describe('읽기 좋은 결과 · 뜻 고르기 · 빠른 응답', () => {
  test('renderMd: 제목·굵게·목록·구분선, HTML 은 이스케이프', () => {
    const h = renderMd('### 1. 구조\n* **주어:** `He`\n  * 하위 <b>x</b>\n---\n> 참고\n1. 첫째\n일반 줄');
    expect(h).toContain('<h4>1. 구조</h4>');
    expect(h).toContain('<b>주어:</b> <code>He</code>');
    expect(h).toContain('margin-left:14px');
    expect(h).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(h).toContain('<hr>');
    expect(h).toContain('<blockquote>참고</blockquote>');
    expect(h).toContain('<p class="num">1. 첫째</p>');
    expect(h).not.toContain('**');
    expect(renderMd('<script>alert(1)</script>')).not.toContain('<script>');
  });
  test('buildCandidates: 문맥 뜻이 맨 위, 기본·다른 뜻, 중복 제거', () => {
    const ai = { meaning: '운영하다', basic: '달리다', other: '흐르다, 달리다', pos: '동사' };
    const ko = { text: '달리다', groups: [{ pos: '명사', words: ['달리기', '연속', '득점', 'x'] }] };
    const c = buildCandidates({ ai, ko, senses: [] });
    expect(c.map((x) => [x.label, x.text])).toEqual([['Context', '운영하다'], ['Basic', '달리다'], ['Other', '흐르다'], ['Dict', '달리기, 연속, 득점']]);
    expect(buildCandidates({ ai: null, ko: { text: '안녕', groups: [] }, senses: [] })[0].text).toBe('안녕');
    expect(buildCandidates({ ai: null, ko: null, senses: [{ pos: 'n', def: 'a fruit' }] })[0]).toEqual({ label: 'English', text: 'a fruit', pos: 'n' });
    expect(joinMeanings(['달리다', '운영하다'], ' 흐르다 ')).toBe('달리다 / 운영하다 / 흐르다');
    expect(joinMeanings([], '')).toBe('');
  });
  test('이미 있는 단어에 새 뜻을 더한다', async () => {
    const s = createStore(memoryBackend(), () => 1);
    await s.saveWord({ lang: 'en', word: 'run', meaning: '달리다', sentence: 'I run.' });
    const b = await s.saveWord({ lang: 'en', word: 'run', meaning: '운영하다', sentence: 'They run a shop.' });
    expect(b.addedMeaning).toBe(true);
    expect(b.word.meaning).toBe('달리다 / 운영하다');
    const c = await s.saveWord({ lang: 'en', word: 'run', meaning: '운영하다', sentence: 'x.' });
    expect(c.addedMeaning).toBe(false);
    expect(c.word.meaning).toBe('달리다 / 운영하다');
  });
  test('생각 시간 끄기 요청, 거부되면 빼고 재시도', async () => {
    const bodies = [];
    const f = async (url, init) => {
      const b = JSON.parse(init.body);
      bodies.push(b);
      if (b.generationConfig.thinkingConfig) return { ok: false, status: 400, clone() { return this; }, json: async () => ({ error: { message: 'thinking not supported' } }) };
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) };
    };
    expect(await geminiCall({ key: 'K' }, 'hi', {}, f)).toBe('ok');
    expect(bodies.length).toBe(2);
    expect(bodies[0].generationConfig.thinkingConfig.thinkingBudget).toBe(0);
    expect(bodies[1].generationConfig.thinkingConfig).toBeUndefined();
  });
  test('스트리밍은 조각이 올 때마다 전체 글을 넘긴다', async () => {
    const enc = new TextEncoder();
    const chunks = ['data: {"candidates":[{"content":{"parts":[{"text":"안"}]}}]}\n\ndata: {"candidates":[{"content":{"parts":[{"te', 'xt":"녕"}]}}]}\n\n'];
    let i = 0;
    const f = async () => ({ ok: true, status: 200, body: { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true }) }) } });
    const seen = [];
    const full = await geminiStream({ key: 'K' }, 'x', (t) => seen.push(t), f);
    expect(seen).toEqual(['안', '안녕']);
    expect(full.text).toBe('안녕');
  });
});

describe('속도와 오류 안내', () => {
  test('활용형 후보를 동시에 조회한다', async () => {
    let live = 0, peak = 0;
    const f = async (u) => {
      if (!u.includes('dictionaryapi')) return { ok: false, json: async () => ({}) };
      live++; peak = Math.max(peak, live);
      await new Promise((r) => setTimeout(r, 20));
      live--;
      return u.endsWith('/run') ? { ok: true, json: async () => [{ word: 'run', meanings: [{ partOfSpeech: 'verb', definitions: [{ definition: 'move' }] }] }] } : { ok: false, json: async () => ({}) };
    };
    const r = await lookupEnglish('running', f);
    expect(r.lemma).toBe('run');
    expect(peak).toBeGreaterThan(1);
  });
  test('오류 메시지에 이유가 붙고, 503 은 한 번 다시 시도', async () => {
    let n = 0;
    const f = async () => (++n === 1 ? { ok: false, status: 503, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) });
    expect(await geminiCall({ key: 'K' }, 'x', {}, f)).toBe('ok');
    expect(n).toBe(2);
    const bad = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'Invalid value at thing' } }) });
    await expect(geminiCall({ key: 'K' }, 'x', {}, bad)).rejects.toThrow('Invalid value at thing');
  });
});

describe('발음', () => {
  const v = (name, lang, localService = true) => ({ name, lang, localService });
  const voices = [v('A', 'en-GB'), v('B', 'en_US'), v('Google US English', 'en-US', false), v('K', 'ko-KR')];
  test('억양에 맞는 음성을 고르고 좋은 음성을 우선', () => {
    expect(pickVoice(voices, 'en', 'US').name).toBe('Google US English');
    expect(pickVoice(voices, 'en', 'UK').name).toBe('A');
    expect(hasVoice('ko')).toBe(false);
    expect(pickVoice(voices, 'ko').name).toBe('K');
  });
  test('원하는 억양이 없으면 다른 영어로, 아예 없으면 null', () => {
    expect(pickVoice([v('A', 'en-GB')], 'en', 'US').name).toBe('A');
    expect(pickVoice([v('K', 'ko-KR')], 'en', 'US')).toBeNull();
    expect(pickVoice([], 'en')).toBeNull();
    expect(speechLang('ko')).toBe('ko-KR');
  });
  test('고른 음성이 있으면 그것을, 이 기기에 없으면 저절로 고른 음성을', () => {
    expect(pickVoice(voices, 'en', 'US', 'B').name).toBe('B');
    expect(pickVoice(voices, 'en', 'US', 'Gone').name).toBe('Google US English');
    expect(pickVoice(voices, 'en', 'US', 'K').name).toBe('Google US English');
  });
  test('설정의 음성 목록은 고른 억양만, 이 기기 음성 먼저, 아이 음성·Multilingual 겹침 빼고', () => {
    const on = (n, lang = 'en-US') => v(`Microsoft ${n} Online (Natural) - English (United States)`, lang, false);
    const vs = [on('Aria'), on('Ana'), on('Andrew'), on('AndrewMultilingual'), on('EmmaMultilingual'), v('Microsoft Mark - English (United States)', 'en-US'), on('Natasha', 'en-AU'), v('A', 'en-GB'), v('K', 'ko-KR')];
    expect(voiceChoices(vs, 'en', 'US').map(shortName)).toEqual(['Mark', 'Andrew', 'Aria', 'EmmaMultilingual']);
    expect(voiceChoices(vs, 'en', 'UK').map((x) => x.name)).toEqual(['A']);
    expect(voiceChoices([on('Natasha', 'en-AU')], 'en', 'US').map(shortName)).toEqual(['Natasha']);
    expect(voiceChoices(vs, 'ko').map((x) => x.name)).toEqual(['K']);
    expect(pickVoice([on('Ana'), on('Aria')], 'en', 'US').name).toBe(on('Aria').name);
    expect(voiceLabel(vs[0])).toBe('Aria (US) · online');
    expect(voiceLabel(vs[5])).toBe('Mark (US) · on this device');
    expect(voiceName(vs[6])).toBe('Natasha (Australia)');
    expect(voiceName(vs[7])).toBe('A (UK)');
    expect(voiceName(vs[8])).toBe('K');
    expect(speechLang('en', 'UK')).toBe('en-GB');
  });
  test('음성이 수백 개여도 음성마다 한 번씩만 본다', () => {
    let reads = 0;
    const counted = (name, lang) => ({ get name() { reads++; return name; }, lang, localService: false });
    const many = [];
    for (let i = 0; i < 400; i++) many.push(counted(`Microsoft V${i}${i % 2 ? 'Multilingual' : ''} Online (Natural) - English (United States)`, 'en-US'));
    expect(voiceChoices(many, 'en', 'US').length).toBe(400);
    expect(reads).toBeLessThan(400 * 40);
  });
});

describe('multiple rounds a day', () => {
  const mk = (id, due) => ({ id, srs: { ...newCard(0), due } });
  test('upcomingWords: not-yet-due cards, soonest first, limited', () => {
    const r = upcomingWords([mk('a', 500), mk('b', 300), mk('c', 50), mk('d', 900)], 100, 2);
    expect(r.map((w) => w.id)).toEqual(['b', 'a']);
  });
  test('due and upcoming never overlap', () => {
    const ws = [mk('a', 50), mk('b', 150)];
    expect(dueWords(ws, 100).map((w) => w.id)).toEqual(['a']);
    expect(upcomingWords(ws, 100).map((w) => w.id)).toEqual(['b']);
  });
});

describe('model fallback', () => {
  const okRes = { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) };
  test('default model 404 falls back; custom model 404 does not', async () => {
    const urls = [];
    forgetModel();
    const dead = (u) => /3\.5-flash-lite|3\.1-flash-lite|flash-lite-latest/.test(u);
    const f = async (u) => { urls.push(u); return dead(u) ? { ok: false, status: 404, json: async () => ({}) } : okRes; };
    expect(await geminiCall({ key: 'k' }, 'hi', {}, f)).toBe('ok');
    expect(urls.length).toBe(4);
    expect(urls[3]).toContain('gemini-flash-latest');
    await geminiCall({ key: 'k' }, 'hi', {}, f);
    expect(urls.length).toBe(5);
    expect(urls[4]).toContain('gemini-flash-latest');
    forgetModel();
    const u2 = [];
    const g = async (u) => { u2.push(u); return { ok: false, status: 404, json: async () => ({}) }; };
    await expect(geminiCall({ key: 'k', model: 'x' }, 'hi', {}, g)).rejects.toThrow();
    expect(u2.length).toBe(1);
  });
});

describe('quota fallback', () => {
  test('429 on the default model tries the next model; a custom model is left alone; all busy gives the quota message', async () => {
    const urls = [];
    forgetModel();
    const f = async (u) => { urls.push(u); return u.includes('3.5-flash-lite') ? { ok: false, status: 429, json: async () => ({}) } : { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) }; };
    expect(await geminiCall({ key: 'k' }, 'hi', {}, f)).toBe('ok');
    expect(urls.length).toBe(2);
    const u2 = [];
    const g = async (u) => { u2.push(u); return { ok: false, status: 429, json: async () => ({}) }; };
    await expect(geminiCall({ key: 'k', model: 'x' }, 'hi', {}, g)).rejects.toThrow('Free quota reached');
    expect(u2.length).toBe(1);
    const u3 = [];
    const h = async (u) => { u3.push(u); return { ok: false, status: 429, json: async () => ({}) }; };
    await expect(geminiCall({ key: 'k' }, 'hi', {}, h)).rejects.toThrow('Free quota reached');
    expect(u3.length).toBe(5);
  });
});

describe('English definitions are pickable', () => {
  test('English senses come after Korean ones, up to 3, with the example', () => {
    const ko = { text: '등대', groups: [] };
    const senses = [{ pos: 'noun', def: 'a tower with a light', example: 'The lighthouse was lit.' }, { pos: 'noun', def: 'b' }, { pos: 'noun', def: 'c' }, { pos: 'noun', def: 'd' }];
    const c = buildCandidates({ ko, senses });
    expect(c.map((x) => x.label)).toEqual(['Translation', 'English', 'English', 'English']);
    expect(c[1].ex).toBe('The lighthouse was lit.');
    expect(c[0].text).toBe('등대');
  });
});

describe('reference candidates keep the picture', () => {
  test('wiki candidate carries img so English save can store it', () => {
    const c = buildCandidates({ refs: [{ wlang: 'en', title: 'Tokyo', desc: 'capital', url: 'u', img: 'http://x/i.jpg' }] });
    expect(c[0].img).toBe('http://x/i.jpg');
    expect(c[0].pos).toBe('reference');
  });
});

describe('backup AI', () => {
  const ok = (t) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: t } }] }) });
  const st = (c) => ({ ok: false, status: c, json: async () => ({}) });
  const gemOk = { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'gem' }] } }] }) };
  test('Gemini out of quota hands over to the backup; no backup key keeps the old error', async () => {
    const f = async (u) => (u.includes('groq.com') ? ok('backup answer') : st(429));
    expect(await geminiCall({ key: 'k', backupKey: 'g' }, 'hi', {}, f)).toBe('backup answer');
    await expect(geminiCall({ key: 'k' }, 'hi', {}, async () => st(429))).rejects.toThrow('Free quota reached');
    expect(await geminiCall({ key: 'k', backupKey: 'g' }, 'hi', {}, async (u) => (u.includes('groq.com') ? ok('no') : gemOk))).toBe('gem');
  });
  test('backup only works alone; a full backup model passes to the next; a bad key stops', async () => {
    const seen = [];
    const f = async (u, init) => { const m = JSON.parse(init.body).model; seen.push(m); return m === 'openai/gpt-oss-20b' ? st(429) : ok('<think>x</think>fine'); };
    expect(await geminiCall({ backupKey: 'g' }, 'hi', {}, f)).toBe('fine');
    expect(seen.length).toBe(2);
    await expect(geminiCall({ key: 'k', backupKey: 'g' }, 'hi', {}, async (u) => (u.includes('groq.com') ? st(401) : st(429)))).rejects.toThrow('backup AI key is not valid');
    await expect(geminiCall({ backupKey: 'g' }, 'hi', {}, async () => st(429))).rejects.toThrow('backup AI free quota');
  });
});

describe('book and chapter', () => {
  test('text keeps its book; word keeps book and chapter', async () => {
    const s = createStore(memoryBackend(), () => 1000);
    const t = await s.saveText({ title: 'Ch 1', book: ' Dune ', body: 'Sand.' });
    expect(t.book).toBe('Dune');
    expect((await s.saveText({ title: 'x', body: 'y' })).book).toBe('');
    const r = await s.saveWord({ lang: 'en', word: 'sand', meaning: 'x', sentence: 'Sand.', textId: t.id, textTitle: 'Ch 1', book: 'Dune' });
    expect(r.word.book).toBe('Dune');
    expect(r.word.chapter).toBe('Ch 1');
  });
});

describe('a meaning taken out stays out', () => {
  const W = (key, updatedAt, extra = {}) => ({ id: 'id-' + key, key, word: key.slice(3), meaning: 'm', createdAt: 1, updatedAt, sentences: [], ...extra });
  const D = (o = {}) => ({ v: 1, words: [], texts: [], log: {}, pos: {}, tomb: {}, ...o });
  test('an edit that removes a meaning is remembered, and putting it back forgets it', async () => {
    const s = createStore(memoryBackend(), () => 1000);
    const w = (await s.saveWord({ lang: 'en', word: 'happy', meaning: '행복한, 적절한' })).word;
    await s.updateWord({ ...w, meaning: '행복한' });
    const a = (await s.words())[0];
    expect(a.dropped).toEqual(['행복한, 적절한']);
    await s.updateWord({ ...a, meaning: '행복한 / 행복한, 적절한' });
    expect((await s.words())[0].dropped).toBeUndefined();
  });
  test('sync does not bring back a meaning removed on this device', () => {
    const here = D({ words: [W('en:happy', 20, { meaning: '행복한', dropped: ['행복한, 적절한'] })] });
    const there = D({ words: [W('en:happy', 10, { meaning: '행복한, 적절한' })] });
    for (const m of [mergeDocs(here, there, 30), mergeDocs(there, here, 30)]) {
      expect(m.words[0].meaning).toBe('행복한');
      expect(m.words[0].dropped).toEqual(['행복한, 적절한']);
    }
  });
  test('a word deleted and saved again does not take the meaning of the deleted copy', () => {
    const here = D({ words: [W('en:happy', 30, { meaning: '기쁜' })], tomb: { 'w:en:happy': 20 } });
    const there = D({ words: [W('en:happy', 10, { meaning: '행복한' })] });
    for (const m of [mergeDocs(here, there, 40), mergeDocs(there, here, 40)]) expect(m.words.map((w) => w.meaning)).toEqual(['기쁜']);
  });
  test('meanings added on two devices are still united', () => {
    const m = mergeDocs(D({ words: [W('en:run', 20, { meaning: '달리다' })] }), D({ words: [W('en:run', 10, { meaning: '운영하다' })] }), 30);
    expect(m.words[0].meaning).toBe('달리다 / 운영하다');
  });
});

describe('similar words', () => {
  test('the dictionary synonyms come once, without the word itself', () => {
    const r = parseEnglish([{ word: 'happy', meanings: [{ partOfSpeech: 'adjective', synonyms: ['glad', 'Content'], definitions: [{ definition: 'feeling joy', synonyms: ['glad', 'happy', 'merry'] }] }] }]);
    expect(r.syns).toEqual(['glad', 'content', 'merry']);
    expect(parseEnglish([{ word: 'x', meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'd' }] }] }]).syns).toBeUndefined();
  });
  test('Datamuse answers drop the word asked', () => {
    expect(parseDatamuse([{ word: 'glad' }, { word: 'Happy' }, { word: 'merry' }], 'happy')).toEqual(['glad', 'merry']);
    const big = [{ word: 'adult', tags: ['syn', 'f:20'] }, { word: 'large', tags: ['syn', 'f:300'] }, { word: 'blown up', tags: ['syn', 'f:900'] }, { word: 'huge', tags: ['f:90'] }];
    expect(parseDatamuse(big, 'big')).toEqual(['huge', 'large', 'adult']);
    expect(parseDatamuse(null, 'happy')).toEqual([]);
  });
  test('saved words in the synonyms come first, then the ones sharing a meaning', () => {
    const W = (id, word, meaning, o = {}) => ({ id, word, lang: 'en', meaning, ...o });
    const all = [W(2, 'glad', 'adj. 기쁜, 반가운'), W(3, 'cheerful', '쾌활한'), W(4, 'sad', '슬픈'), W(5, 'joy', '기쁨', { kind: 'sent' }), W(6, 'merry', '', { pending: true }), W(7, '기쁘다', '기쁜 마음이 들다', { lang: 'ko' })];
    const r = similarSaved(W(1, 'happy', 'adj. 행복한, 기쁜'), all, ['cheerful', 'merry']);
    expect(r.map((x) => [x.word.word, x.syn, x.shared])).toEqual([['cheerful', true, []], ['glad', false, ['기쁜']]]);
  });
});

import { mergeDocs, sameDoc, runSync, SyncError } from '../src/sync.js';

describe('gist sync', () => {
  const W = (key, updatedAt, extra = {}) => ({ id: 'id-' + key + updatedAt, key, word: key.slice(3), meaning: 'm', createdAt: 1, updatedAt, sentences: [], ...extra });
  const D = (o = {}) => ({ v: 1, words: [], texts: [], log: {}, pos: {}, tomb: {}, ...o });

  test('newer word wins, meanings and sentences are united', () => {
    const a = D({ words: [W('en:run', 10, { meaning: 'old', sentences: [{ text: 'A' }] })] });
    const b = D({ words: [W('en:run', 20, { meaning: 'new', sentences: [{ text: 'B' }] })] });
    const m = mergeDocs(a, b, 100);
    expect(m.words.length).toBe(1);
    expect(m.words[0].meaning).toBe('new / old');
    expect(m.words[0].sentences.map((s) => s.text).sort()).toEqual(['A', 'B']);
    expect(sameDoc(mergeDocs(a, b, 100), mergeDocs(b, a, 100))).toBe(true);
  });

  test('delete on one device removes the word everywhere, unless re-saved later', () => {
    const a = D({ tomb: { 'w:en:run': 50 } });
    const b = D({ words: [W('en:run', 40)] });
    expect(mergeDocs(a, b, 100).words.length).toBe(0);
    const c = D({ words: [W('en:run', 60)] });
    expect(mergeDocs(a, c, 100).words.length).toBe(1);
  });

  test('log takes the larger count, reading position the later one, orphans dropped', () => {
    const t = { id: 't1', title: 'x', body: 'y', updatedAt: 5 };
    const a = D({ texts: [t], log: { d1: 3, d2: 1 }, pos: { t1: { p: 10, t: 1 }, gone: { p: 5, t: 1 } } });
    const b = D({ texts: [t], log: { d1: 2, d3: 4 }, pos: { t1: { p: 99, t: 2 } } });
    const m = mergeDocs(a, b, 100);
    expect(m.log).toEqual({ d1: 3, d2: 1, d3: 4 });
    expect(m.pos).toEqual({ t1: { p: 99, t: 2 } });
  });

  test('two devices converge through a fake gist; first run creates it', async () => {
    const gist = { id: null, content: null };
    const f = async (url, init = {}) => {
      const j = (o, status = 200) => ({ ok: status < 300, status, json: async () => o, text: async () => '' });
      if (!init.method && url.includes('/gists?')) return j(gist.id ? [{ id: gist.id, description: 'wordbook-sync', files: { 'wordbook.json': {} } }] : []);
      if (init.method === 'POST') { gist.id = 'g1'; gist.content = JSON.parse(init.body).files['wordbook.json'].content; return j({ id: 'g1' }, 201); }
      if (init.method === 'PATCH') { gist.content = JSON.parse(init.body).files['wordbook.json'].content; return j({}); }
      return j({ files: { 'wordbook.json': { content: gist.content } } });
    };
    const A = createStore(memoryBackend(), () => 1000);
    const B = createStore(memoryBackend(), () => 2000);
    await A.saveWord({ lang: 'en', word: 'apple', meaning: 'red' });
    const r1 = await runSync({ token: 't', store: A, fetchFn: f, now: 3000 });
    expect(r1.created).toBe(true);
    await B.saveWord({ lang: 'en', word: 'pear', meaning: 'green' });
    const r2 = await runSync({ token: 't', store: B, fetchFn: f, now: 3000 });
    expect(r2.gistId).toBe('g1');
    expect((await B.words()).map((w) => w.word).sort()).toEqual(['apple', 'pear']);
    await runSync({ token: 't', gistId: 'g1', store: A, fetchFn: f, now: 3000 });
    expect((await A.words()).map((w) => w.word).sort()).toEqual(['apple', 'pear']);
    const w = (await A.words()).find((x) => x.word === 'apple');
    await A.deleteWord(w.id);
    await runSync({ token: 't', gistId: 'g1', store: A, fetchFn: f, now: 4000 });
    await runSync({ token: 't', gistId: 'g1', store: B, fetchFn: f, now: 4000 });
    expect((await B.words()).map((x) => x.word)).toEqual(['pear']);
    const again = await runSync({ token: 't', gistId: 'g1', store: B, fetchFn: f, now: 4000 });
    expect(again.pulled || again.pushed).toBe(false);
  });

  test('bad token gives a readable error', async () => {
    const f = async () => ({ ok: false, status: 401, json: async () => ({}) });
    const s = createStore(memoryBackend());
    await expect(runSync({ token: 'x', store: s, fetchFn: f })).rejects.toBeInstanceOf(SyncError);
  });

  test('하이픈과 소유격 어포스트로피는 따로 나누고, n\'t 축약만 한 낱말', () => {
    const w = (t) => tokenize(t).filter((x) => x.type === 'word').map((x) => x.text);
    expect(w('a well-known and self\u2011driving car')).toEqual(['a', 'well', 'known', 'and', 'self', 'driving', 'car']);
    expect(w("Mary's San Pellegrino-style, don't can\u2019t")).toEqual(['Mary', 'San', 'Pellegrino', 'style', "don't", 'can\u2019t']);
    expect(normKey('Well-Known')).toBe('well known');
    expect(normKey('well\u2011known')).toBe(normKey('well known'));
  });
  test('canBePhrase: 짧은 관용구만 구로 저장', () => {
    expect(canBePhrase('a piece of cake')).toBe(true);
    expect(canBePhrase('let the cat out of the bag')).toBe(true);
    expect(canBePhrase('x '.repeat(12))).toBe(false);
  });

  test('parseKoExtract: 번호 없는 뜻·번호 있는 뜻·메타 줄 건너뜀', () => {
    const apple = '\n== 한국어 ==\n(표준어/서울) IPA(표기): [x]\n\n\n=== 명사 1 ===\n\n어원: 한자 沙果\n사과나무의 열매.\n사과가 몹시 시다.\n파생어: 풋사과\n\n\n=== 명사 2 ===\n어원: 한자 謝過\n스스로의 잘못을 비는 일.\n유의어: 잘못을 빌다\n\n== 제주어 ==\n\n=== 명사 ===\n사과.';
    const r = parseKoExtract(apple);
    expect(r.senses.map((x) => x.def)).toEqual(['사과나무의 열매.', '스스로의 잘못을 비는 일.']);
    expect(r.senses[0].example).toBe('사과가 몹시 시다.');
    expect(r.senses[0].pos).toBe('명사');
    const eat = '\n== 한국어 ==\n=== 동사 ===\n==== 동사 1 ====\n1. 입에 넣어 씹어서 넘기다.\n동료들과 같이 밥을 먹었다.\n===== 관련 표현 =====\n속담\n먹기는 아귀같이: 설명\n2. 마음을 품다.\n마음을 독하게 먹고 공부하다.\n유의어: 품다';
    const e = parseKoExtract(eat);
    expect(e.senses.map((x) => x.def)).toEqual(['입에 넣어 씹어서 넘기다.', '마음을 품다.']);
    expect(parseKoExtract('== 영어 ==\nx')).toBeNull();
    expect(parseKoExtract('')).toBeNull();
  });
  test('translateGoogle: 첫 두 번 실패해도 세 번째로 성공', async () => {
    let n = 0;
    const f = async () => { n++; if (n < 3) throw new Error('x'); return { ok: true, json: async () => [[['버킷', 'bucket']]] }; };
    const r = await translateGoogle('bucket', 'en', 'ko', f, { cache: false });
    expect(r.text).toBe('버킷');
    expect(n).toBe(3);
  });
  test('translateGoogle: 앞 두 주소가 막혀도 세 번째 주소의 짧은 답으로 성공, 다시 시도는 더 오래 시도', async () => {
    const urls = [];
    const f = async (u) => { urls.push(String(u)); return String(u).includes('clients5') ? { ok: true, json: async () => ['망설이다'] } : { ok: false, status: 429, json: async () => null }; };
    const r = await translateGoogle('hesitate', 'en', 'ko', f, { cache: false });
    expect(r).toEqual({ text: '망설이다', groups: [] });
    expect(urls.length).toBe(3);
    let n = 0;
    const g = async () => { n++; return { ok: false, status: 429, json: async () => null }; };
    expect(await translateGoogle('x', 'en', 'ko', g, { cache: false, tries: 6 })).toBe(null);
    expect(n).toBe(6);
  });
  test('lookupKorean: 위키낱말사전이 비면 구글 영어 뜻으로', async () => {
    const f = async (u) => (String(u).includes('wiktionary') ? { ok: true, json: async () => ({ query: { pages: [{ missing: true }] } }) } : { ok: true, json: async () => [[['apple', '사과']], [['noun', ['apple', 'apology']]]] });
    const r = await lookupKorean('사과', f);
    expect(r.ok).toBe(true);
    expect(r.senses[0].def).toContain('apple');
  });
});

import { koCandidates } from '../src/dict.js';
describe('koCandidates', () => {
  test('tries base forms', () => {
    expect(koCandidates('사과')).toEqual(['사과', '사과다']);
    expect(koCandidates('공부했다')).toContain('공부하다');
    expect(koCandidates('학교에서')).toContain('학교');
    expect(koCandidates('먹다')).toEqual(['먹다']);
  });
});

import { forPaste, unfence, renderMd as md2 } from '../src/md.js';
describe('questions copied to another AI', () => {
  test('ask for the whole answer in one code block, marks kept', () => {
    const q = forPaste('문장을 풀어 주세요.');
    expect(q.startsWith('문장을 풀어 주세요.\n\n')).toBe(true);
    expect(q).toContain('```text');
    expect(q).toContain('**');
  });
  test('pasted code block fences come off, the marks inside still render', () => {
    const t = unfence('```text\n1. **give up**: 포기하다\n- 예문\n```');
    expect(t).toBe('1. **give up**: 포기하다\n- 예문');
    expect(md2(t)).toContain('<b>give up</b>');
    expect(unfence('  ```\r\n뜻\r\n```  ')).toBe('뜻');
    expect(unfence('그냥 답')).toBe('그냥 답');
    expect(unfence('정리했어요.\n\n```text\n**뜻**\n- 예문\n```\n\n더 궁금하면 물어보세요.')).toBe('**뜻**\n- 예문');
    expect(unfence('text\n1. **뜻**: 포기하다')).toBe('1. **뜻**: 포기하다');
    expect(unfence('text\n그냥 글')).toBe('text\n그냥 글');
    expect(unfence('뜻은\ntext\n- 하나')).toBe('뜻은\ntext\n- 하나');
  });
  test('answers saved with their fences still render, __bold__ too', () => {
    expect(md2('```text\n**a**\n```')).toBe('<p><b>a</b></p>');
    expect(md2('__굵게__ 글')).toBe('<p><b>굵게</b> 글</p>');
  });
});

import { isEnglishEntry } from '../src/text.js';
describe('look up box', () => {
  test('English words and phrases go to the English panel, anything with Korean stays Korean', () => {
    for (const w of ['run', 'Paris', 'give up', "o'clock", 'well-known', 'e.g.', 'COVID-19', 'MP3']) expect(isEnglishEntry(w)).toBe(true);
    for (const w of ['사과', 'MZ세대', 'ㅋㅋ', '', '123', 'café', 'run!']) expect(isEnglishEntry(w)).toBe(false);
  });
});

import { parseDictJson, lookupRelay, cleanRelayUrl } from '../src/relay.js';
describe('relay', () => {
  const sample = { channel: { item: [
    { word: '눈-치', pos: '명사', sense: [{ definition: '<FL>남의 마음을</FL> 알아차리는 힘.' }, { definition: '속셈을 드러냄.' }] },
    { word: '눈치', sense: { pos: '명사', definition: '한 가지 뜻.', type: '일반어' } },
    { word: '눈치코치', sense: { definition: '' } },
  ] } };
  test('parses list and object senses, strips marks', () => {
    const r = parseDictJson(JSON.stringify(sample), 'std');
    expect(r.map((x) => x.def)).toEqual(['남의 마음을 알아차리는 힘.', '속셈을 드러냄.', '한 가지 뜻.']);
    expect(r[0].word).toBe('눈치');
    expect(r[2].pos).toBe('명사');
  });
  test('bad input gives an empty list', () => {
    expect(parseDictJson('<xml>', 'open')).toEqual([]);
    expect(parseDictJson('{}', 'open')).toEqual([]);
  });
  test('lookupRelay keeps only exact words and survives failures', async () => {
    const ok = async () => ({ ok: true, text: async () => JSON.stringify(sample) });
    expect((await lookupRelay('https://x.example/', '눈치', 'std', ok)).length).toBe(3);
    expect(await lookupRelay('', '눈치', 'std', ok)).toEqual([]);
    expect(await lookupRelay('https://x.example', '눈치', 'std', async () => { throw new Error('net'); })).toEqual([]);
    expect(await lookupRelay('https://x.example', '눈치', 'std', async () => ({ ok: false }))).toEqual([]);
  });
  test('relay url must be https', () => {
    expect(cleanRelayUrl(' https://a.workers.dev ')).toBe('https://a.workers.dev');
    expect(cleanRelayUrl('http://a')).toBe('');
  });
});

import worker from '../relay/worker.js';
describe('relay worker', () => {
  const ORIGIN = 'http://localhost:5290';
  const env = { STDICT_KEY: 'k', OPENDICT_KEY: 'k' };
  let stored, realFetch, realCaches;
  const ctx = { waitUntil: (p) => p };
  const call = (q = '사과', src = 'std') => worker.fetch(new Request(`https://w.example/?src=${src}&q=${encodeURIComponent(q)}`, { headers: { Origin: ORIGIN } }), env, ctx);
  const upstream = (body, status = 200) => { globalThis.fetch = async () => new Response(body, { status }); };
  beforeEach(() => {
    stored = new Map(); realFetch = globalThis.fetch; realCaches = globalThis.caches;
    globalThis.caches = { default: { match: async (k) => stored.get(k.url), put: async (k, v) => { stored.set(k.url, v); } } };
  });
  afterEach(() => { globalThis.fetch = realFetch; globalThis.caches = realCaches; });
  test('a turned-down key reports the dictionary message and is not cached', async () => {
    upstream('<?xml version="1.0"?>\n<error>\n\t<error_code>020</error_code>\n\t<message>Unregistered key</message>\n</error>');
    const r = await call();
    expect(r.status).toBe(502);
    expect((await r.json()).error).toBe('Unregistered key');
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(stored.size).toBe(0);
  });
  test('empty and failed answers are errors, a good answer is cached', async () => {
    upstream('  ');
    expect((await (await call()).json()).error).toBe('empty answer');
    upstream('x', 500);
    expect((await (await call()).json()).error).toBe('dictionary answered 500');
    expect(stored.size).toBe(0);
    upstream('{"channel":{"item":[]}}');
    const r = await call();
    expect(r.status).toBe(200);
    expect(stored.size).toBe(1);
  });
  test('missing key and unknown origin', async () => {
    const r = await worker.fetch(new Request('https://w.example/?src=open&q=a', { headers: { Origin: ORIGIN } }), {}, ctx);
    expect(r.status).toBe(501);
    const f = await worker.fetch(new Request('https://w.example/?src=std&q=a', { headers: { Origin: 'https://evil.example' } }), env, ctx);
    expect(f.status).toBe(403);
    expect(f.headers.get('Access-Control-Allow-Origin')).toBe('https://evil.example');
  });
  test('a dead dictionary is a readable error; fresh skips the cache', async () => {
    globalThis.fetch = async () => { throw new Error('down'); };
    const r = await call();
    expect(r.status).toBe(502);
    expect((await r.json()).error).toBe('dictionary unreachable');
    upstream('{"channel":{"item":[]}}');
    await worker.fetch(new Request('https://w.example/?src=std&q=%EB%B0%B0&fresh=1', { headers: { Origin: ORIGIN } }), env, ctx);
    expect(stored.size).toBe(0);
  });
});

import { refPick, lookupReference } from '../src/dict.js';
describe('reference lookup', () => {
  const j = { query: { pages: [
    { index: 2, title: 'Nike (disambiguation)', extract: 'Nike may refer to:', description: '' },
    { index: 1, title: 'Nike, Inc.', extract: 'Nike, Inc. is an American company.', description: 'American athletic footwear company' },
    { index: 3, title: 'Nikon', extract: 'x', description: 'Japanese company' },
  ] } };
  test('keeps matching names, drops disambiguation and loose matches', () => {
    const r = refPick(j, 'Nike', 'en');
    expect(r.map((x) => x.title)).toEqual(['Nike, Inc.']);
    expect(r[0].text).toBe('American athletic footwear company');
    expect(r[0].url).toContain('en.wikipedia.org/wiki/Nike%2C_Inc.');
  });
  test('survives bad responses', async () => {
    expect(refPick(null, 'a', 'en')).toEqual([]);
    expect(await lookupReference('Nike', async () => { throw new Error('x'); })).toEqual([]);
    expect(await lookupReference('')).toEqual([]);
  });
});

describe('references and to-look-up names', () => {
  test('레퍼런스는 기본으로 복습에서 빠지고, 복습을 켜면 들어간다', async () => {
    const s = createStore(memoryBackend());
    await s.saveWord({ lang: 'ko', word: '볼랭저', meaning: '', ref: { pending: true } });
    await s.saveWord({ lang: 'ko', word: '사과', meaning: 'apple' });
    const all = await s.words();
    expect(dueWords(all, Date.now() + DAY * 400).map((w) => w.word)).toEqual(['사과']);
    expect(upcomingWords(all, 0).map((w) => w.word)).toEqual(['사과']);
    const r = all.find((w) => w.kind === 'ref');
    r.review = true;
    expect(dueWords(all, Date.now() + DAY * 400).length).toBe(1);
    r.pending = false;
    expect(dueWords(all, Date.now() + DAY * 400).length).toBe(2);
  });
  test('이름만 저장한 뒤 뜻을 채우면 대기 상태가 풀린다', async () => {
    const s = createStore(memoryBackend());
    const a = await s.saveWord({ lang: 'ko', word: '산펠레그리노', meaning: '', ref: { pending: true, rtype: 'Organization' } });
    expect(a.word.pending).toBe(true);
    expect(a.word.kind).toBe('ref');
    const b = await s.saveWord({ lang: 'ko', word: '산펠레그리노', meaning: '이탈리아 탄산수', ref: { ctx: '식당 장면', url: 'https://x' } });
    expect(b.created).toBe(false);
    expect(b.word.pending).toBe(false);
    expect(b.word.meaning).toBe('이탈리아 탄산수');
    expect(b.word.ctx).toBe('식당 장면');
    expect(b.word.rtype).toBe('Organization');
    expect((await s.words()).length).toBe(1);
  });
  test('일반 단어에는 레퍼런스 칸이 생기지 않는다', async () => {
    const s = createStore(memoryBackend());
    const a = await s.saveWord({ lang: 'en', word: 'run', meaning: 'x' });
    expect(a.word.kind).toBeUndefined();
  });
  test('레퍼런스를 지우면 저장된 그림도 같이 지운다', async () => {
    const s = createStore(memoryBackend());
    const a = await s.saveWord({ lang: 'ko', word: '튜더', meaning: 'x', ref: {} });
    await s.setMeta('img:' + a.word.key, 'data:image/jpeg;base64,AA');
    await s.deleteWord(a.word.id);
    expect(await s.getMeta('img:' + a.word.key, '')).toBe('');
  });
  test('주제에서 낱말로 바꾼 뒤 지워도 남겨 둔 그림까지 지운다', async () => {
    const s = createStore(memoryBackend());
    const a = await s.saveWord({ lang: 'en', word: 'paris', meaning: 'x' });
    await s.setMeta('img:' + a.word.key, 'data:image/jpeg;base64,AA');
    await s.deleteWord(a.word.id);
    expect(await s.getMeta('img:' + a.word.key, '')).toBe('');
  });
  test('위키 결과에 대표 그림 주소가 담긴다', () => {
    const json = { query: { pages: [{ title: 'Starbucks', extract: 'Starbucks is a coffee chain.', description: 'coffee chain', thumbnail: { source: 'https://u/x.jpg' } }] } };
    expect(refPick(json, 'Starbucks', 'en')[0].img).toBe('https://u/x.jpg');
  });
});

describe('name span', () => {
  const T = 'She ordered a San Pellegrino at the Tudor style house. Then Bollinger arrived. Bank of America opened.';
  const at = (w) => T.indexOf(w);
  test('대문자 이름을 앞뒤로 묶는다', () => {
    expect(nameSpan(T, at('Pellegrino'), 10).text).toBe('San Pellegrino');
    expect(nameSpan(T, at('San'), 3).text).toBe('San Pellegrino');
  });
  test('문장 첫머리 흔한 낱말은 이름에 안 붙는다', () => {
    expect(nameSpan(T, at('Bollinger'), 9).text).toBe('Bollinger');
    expect(nameSpan(T, at('Then'), 4).text).toBe('Then');
  });
  test('of 같은 이음말은 두 대문자 사이에서만 묶는다', () => {
    expect(nameSpan(T, at('Bank'), 4).text).toBe('Bank of America');
    expect(nameSpan(T, at('America'), 7).text).toBe('Bank of America');
  });
  test('소문자나 문장 첫 대문자 한 낱말은 그대로', () => {
    expect(nameSpan(T, at('house'), 5).text).toBe('house');
    expect(nameSpan(T, at('Tudor'), 5).text).toBe('Tudor');
    expect(nameSpan(T, at('She'), 3).text).toBe('She');
  });
});

describe('reference type guess', () => {
  test('위키 한 줄 설명으로 종류를 짐작한다', () => {
    expect(guessRefType('S.Pellegrino: Italian natural mineral water brand')).toBe('Organization');
    expect(guessRefType('Bollinger: French Champagne house')).toBe('Organization');
    expect(guessRefType('Nike, Inc.: American athletic equipment company')).toBe('Organization');
    expect(guessRefType('Mark Pellegrino: American actor (born 1965)')).toBe('Person');
    expect(guessRefType('Tudor Revival architecture: British domestic building style')).toBe('Term');
    expect(guessRefType('San Pellegrino Terme: Comune in Lombardy, Italy')).toBe('Place');
    expect(guessRefType('김치찌개: 한국의 찌개 요리')).toBe('Food');
    expect(guessRefType('')).toBe('');
    expect(guessRefType('something unclear')).toBe('');
  });
  // Real Wikipedia lines in English and Korean, eight types, plus kinds the AI gives. A wrong type is worse than none.
  const cases = JSON.parse(require('node:fs').readFileSync(require('node:path').join(import.meta.dir, 'ref-types.json'), 'utf8'));
  test('위키 설명 400여 개에서 틀린 짐작은 없고 대부분 맞힌다', () => {
    const wrong = cases.map((c) => ({ ...c, got: guessRefType(c.text) })).filter((c) => c.got && c.got !== c.expect);
    expect(wrong.map((c) => `${c.expect}->${c.got} ${c.text}`)).toEqual([]);
    const typed = cases.filter((c) => c.expect);
    for (const t of REF_TYPES) expect(typed.filter((c) => c.expect === t).length).toBeGreaterThan(30);
    expect(typed.filter((c) => guessRefType(c.text) === c.expect).length / typed.length).toBeGreaterThan(0.9);
    expect(new Set(cases.map((c) => c.lang))).toEqual(new Set(['en', 'ko']));
  });
  test('한 글자 종류는 다른 낱말 속에서 잡지 않는다', () => {
    expect(guessRefType('16세기 제국의회의 탄압에 항의한 사람들의 교파')).toBe('Term');
    expect(guessRefType('제국')).not.toBe('Food');
    expect(guessRefType('가시가 있는 덩굴성')).toBe('');
    expect(guessRefType('생산')).toBe('');
    expect(guessRefType('강원도에 위치한 산')).toBe('Place');
    expect(guessRefType('국가')).toBe('Place');
  });
  test('동음이의 안내나 종류 낱말로 끝나지 않는 설명은 종류를 정하지 않는다', () => {
    expect(guessRefType('Topics referred to by the same term')).toBe('');
    expect(guessRefType('위키미디어 동음이의어 문서')).toBe('');
    expect(guessRefType('특정 기간 동안 한 국가에서 생산된 재화와 용역의 시장 가치를 합한 것')).toBe('');
  });
  test('앞 글을 꾸미는 말이 아니라 끝의 종류 낱말을 본다', () => {
    expect(guessRefType('Village in Norway')).toBe('Place');
    expect(guessRefType('Line of smartphones by Apple')).toBe('Thing');
    expect(guessRefType('Swedish almond cake')).toBe('Food');
    expect(guessRefType('Form of government ruled by a monarch')).toBe('Term');
    expect(guessRefType('Major branch of Protestantism')).toBe('Term');
    expect(guessRefType('조선시대 머리에 쓰던 복식의 하나')).toBe('Thing');
    expect(guessRefType('한국의 독립운동가')).toBe('Person');
    expect(guessRefType('21세기 대한민국의 영화, 애니메이션 감독')).toBe('Person');
    expect(guessRefType('한국 최대의 명절, 음력 8월 보름 한가위')).toBe('Event');
  });
});

import { cget, cset, cclear, ccount } from '../src/offline.js';
describe('offline answers', () => {
  const dictOk = async (url) => {
    if (String(url).includes('dictionaryapi')) return { ok: true, json: async () => [{ word: 'bucket', phonetic: '/b/', phonetics: [], meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'a pail' }] }] }] };
    return { ok: true, json: async () => [[['양동이', 'bucket']], [['noun', ['양동이', '통']]]] };
  };
  const down = async () => { throw new Error('offline'); };
  test('한 번 본 영어 단어는 연결이 끊겨도 같은 결과', async () => {
    await cclear();
    const a = await lookupEnglish('bucket', dictOk, { cache: true });
    expect(a.ok).toBe(true);
    const b = await lookupEnglish('bucket', down, { cache: true });
    expect(b.ok).toBe(true);
    expect(b.ko.text).toBe(a.ko.text);
  });
  test('본 적 없는 단어는 연결이 없으면 network 오류', async () => {
    await cclear();
    expect((await lookupEnglish('never', down, { cache: true })).error).toBe('network');
  });
  test('오래된 저장본도 연결이 없으면 대신 보여 준다', async () => {
    await cclear();
    await lookupEnglish('bucket', dictOk, { cache: true });
    const e = await cget('en:bucket');
    e.t = Date.now() - 400 * 864e5;
    const r = await lookupEnglish('bucket', down, { cache: true });
    expect(r.ok).toBe(true);
  });
  test('번역도 저장되고 실패한 답은 저장되지 않는다', async () => {
    await cclear();
    expect(await translateGoogle('zzz', 'en', 'ko', down, { cache: true })).toBeNull();
    expect(await ccount()).toBe(0);
    const t = await translateGoogle('bucket', 'en', 'ko', dictOk, { cache: true });
    expect(await translateGoogle('bucket', 'en', 'ko', down, { cache: true })).toEqual(t);
  });
  test('위키 이름 조회도 저장되고 끊겨도 열린다', async () => {
    await cclear();
    const wiki = async () => ({ status: 200, ok: true, json: async () => ({ query: { pages: [{ title: 'Nike', extract: 'A company.', description: 'sportswear company', fullurl: 'https://x', index: 1 }] } }) });
    const a = await lookupReference('Nike', wiki, ['en'], { cache: true });
    expect(a.length).toBe(1);
    const b = await lookupReference('Nike', down, ['en'], { cache: true });
    expect(b).toEqual(a);
  });
  test('나중에 찾기 일반 단어는 복습에서 빠지고 뜻이 생기면 들어간다', async () => {
    const s = createStore(memoryBackend());
    const r = await s.saveWord({ lang: 'en', word: 'bucket', meaning: '', ref: { pending: true, plain: true } });
    expect(r.word.kind).toBeUndefined();
    expect(r.word.pending).toBe(true);
    expect(dueWords(await s.words(), Date.now() + DAY * 400).length).toBe(0);
    await s.saveWord({ lang: 'en', word: 'bucket', meaning: '양동이' });
    const w = (await s.words())[0];
    expect(w.pending).toBe(false);
    expect(dueWords(await s.words(), Date.now() + DAY * 400).length).toBe(1);
  });
});

describe('speech on phones', () => {
  test('a voice that fails silently is retried without the voice; real failure is reported', async () => {
    const { speak } = await import('../src/speech.js');
    const spoken = [];
    globalThis.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
    globalThis.speechSynthesis = {
      speaking: false, pending: false, cancel() {}, resume() {},
      getVoices: () => [{ name: 'Google US English', lang: 'en-US', localService: false }],
      speak(u) { spoken.push(u); },
    };
    let failed = null;
    speak('hello', { onFail: (e) => { failed = e; } });
    expect(spoken[0].voice).toBeTruthy();
    spoken[0].onerror({ error: 'synthesis-failed' });
    expect(spoken.length).toBe(2);
    expect(spoken[1].voice).toBeUndefined();
    spoken[1].onerror({ error: 'not-allowed' });
    expect(failed).toBe('not-allowed');
    delete globalThis.speechSynthesis; delete globalThis.SpeechSynthesisUtterance;
  });
  test('the word list does not ask the browser for its voices once per word', async () => {
    const { hasVoice } = await import('../src/speech.js');
    let asked = 0;
    globalThis.SpeechSynthesisUtterance = class {};
    globalThis.speechSynthesis = { getVoices: () => { asked++; return [{ name: 'K', lang: 'ko-KR', localService: true }]; } };
    for (let i = 0; i < 300; i++) { expect(hasVoice('ko')).toBe(true); expect(hasVoice('en')).toBe(false); }
    expect(asked).toBeLessThanOrEqual(1);
    delete globalThis.speechSynthesis; delete globalThis.SpeechSynthesisUtterance;
  });
});

describe('saved sentences', () => {
  test('a sentence is kept, never reviewed, and not treated as a word to look up', async () => {
    const { createStore, memoryBackend } = await import('../src/store.js');
    const { dueWords } = await import('../src/srs.js');
    const st = createStore(memoryBackend());
    const r = await st.saveWord({ lang: 'en', word: 'The rain had stopped before we left.', surface: 'The rain had stopped before we left.', meaning: '', textId: 't1', textTitle: 'Ch 1', ref: { sent: true } });
    expect(r.word.kind).toBe('sent');
    expect(r.word.pending).toBeUndefined();
    expect(dueWords([r.word], Date.now() + 9e9).length).toBe(0);
    const again = await st.saveWord({ lang: 'en', word: 'The rain had stopped before we left.', surface: 'x', meaning: '', ref: { sent: true } });
    expect(again.created).toBe(false);
  });
});

describe('AI question keeps the whole sentence', () => {
  test('the sentence goes along, the answer focuses on the selection; no duplicate when selection is the sentence', async () => {
    const { aiPrompt } = await import('../src/dict.js');
    const sentence = 'She had not expected him to turn up at the door after all those years.';
    const p = aiPrompt({ text: 'turn up at the door', sentence, context: sentence + ' More.', mode: 'grammar' });
    expect(p).toContain('[문장 전체]\n' + sentence);
    expect(p).toContain('[선택한 부분]\nturn up at the door');
    expect(p).toContain('선택한 부분]을 중심으로');
    const same = aiPrompt({ text: sentence, sentence, mode: 'grammar' });
    expect(same).not.toContain('[문장 전체]');
  });
});

describe('candidate tags', () => {
  test('every source gets one short tag, English included', () => {
    expect(['Context', 'Basic', 'Other', 'AI ref', 'AI ref · unsure'].map(tagOf)).toEqual(['AI', 'AI', 'AI', 'AI', 'AI']);
    expect(['Dict', 'Translation', 'noun'].map(tagOf)).toEqual(['Dict', 'Dict', 'Dict']);
    expect(tagOf('English')).toBe('EN');
    expect(['Wiki · en', 'Wiki · ko · closest'].map(tagOf)).toEqual(['Wiki', 'Wiki']);
  });
});

describe('dictionary file', () => {
  const { deflateSync } = require('node:zlib');
  const { parseK, parseEn, readEntry, findEntries, dictLookup } = require('../src/kdict.js');
  const kBody = 'K) quick·ly [kwíkli]\n－ adv. 빨리, 서둘러, 신속히(rapidly)\nㆍ arrive ∼ 곧 도착하다.\nO) quick·ly  [ˈkwɪkli]  adv\n1. fast\n　• She walked quickly away. \nThesaurus: x\nM) quickly adv\n1. at a fast speed';
  const rows = [['look', 'K) look [luk]\n－ v.i.\n1 보다; 눈을 향하다.\n－v.t.\n1 ...을 찾다.\nO) look  [lʊk]  v\n1. I  to turn your eyes\n　• Look at me. '], ['quickly', kBody]];
  const raw = rows.map(([l, b]) => l + '\x01' + b).join('\x00');
  const meta = { blocks: [rows[0][0]] };
  const reader = async () => deflateSync(Buffer.from(raw));
  test('Korean words come from the numbered meanings, with notes removed', () => {
    const k = parseK('K) quick·ly\n－ adv. 빨리, 서둘러, 신속히(rapidly)\nㆍ arrive ∼ 곧 도착하다.');
    expect(k.groups).toEqual([{ pos: '부사', words: ['빨리', '서둘러', '신속히'] }]);
    expect(k.example).toContain('arrive');
  });
  test('English meanings drop grammar codes and keep an example', () => {
    const e = parseEn('O) look  [lʊk]  v\n1. I  to turn your eyes\n　• Look at me. \nThesaurus: x');
    expect(e.phonetic).toBe('lʊk');
    expect(e.senses[0]).toEqual({ pos: 'verb', def: 'to turn your eyes', example: 'Look at me.' });
  });
  test('looks a word up through its base form', async () => {
    const r = await dictLookup('looked', { meta, reader });
    expect(r.lemma).toBe('look');
    expect(r.ko.groups[0].words).toEqual(['보다', '눈을 향하다', '찾다']);
    expect(await dictLookup('zzzz', { meta, reader })).toBeNull();
    expect((await findEntries('quickly', { meta, reader }))[0].label).toBe('quickly');
  });
});

describe('Kindle dictionary file', () => {
  const { palmdoc, plain, isPrc } = require('../src/prc.js');
  const { sections, toBlocks, readEntry } = require('../src/kdict.js');
  test('PalmDoc text unpacks literals, copies and space pairs', () => {
    const t = new TextDecoder().decode(palmdoc(Uint8Array.from([97, 98, 99, 0x80, 0x18, 0xc1])));
    expect(t).toBe('abcabc A');
  });
  test('formatting is removed and line breaks kept', () => {
    expect(plain('<b>run</b><br/> K) 달리다&amp;<i>x</i></p>&#233;')).toBe('run\n K) 달리다&x\né');
    const h = new Uint8Array(68);
    h.set([...'BOOKMOBI'].map((c) => c.charCodeAt(0)), 60);
    expect(isPrc(h)).toBe(true);
    expect(isPrc(new Uint8Array(68))).toBe(false);
  });
  test('every dictionary part is found, also after a leading space, and a letter counts once', () => {
    const s = sections('ability\n K) a·bil·i·ty\n1 능력\nC) /x/1) N-sing\nK) not a new part\nL) ability n\n1. skill');
    expect(s.map((x) => x[0])).toEqual(['', 'K', 'C', 'L']);
    expect(s[2][1]).toContain('K) not a new part');
    expect(sections('x\nO) x n\n1. a\nC) inside Oxford').map((p) => p[0])).toEqual(['', 'O']);
  });
  test('entries with the same headword stay in one block', () => {
    const rows = [['a', 'a', 'x'.repeat(10)], ['b', 'b', '1'], ['b', 'B', '2'], ['c', 'c', '3']];
    const b = toBlocks(rows, 5);
    expect(b.map((x) => x[0])).toEqual(['a', 'b', 'c']);
    expect(b[1][1]).toBe('b\x011\x00B\x012');
  });
  test('the whole entry comes back with each dictionary named, and Longman fills in English', () => {
    const r = readEntry([{ label: 'give up', body: 'give up\n C) 1) Ph-V If you give up\nL) give up ph-v\n1. to stop doing something\n　▪ He gave up smoking.' }], true);
    expect(r.full.map((f) => f.name)).toEqual(['Collins COBUILD', 'Longman']);
    expect(r.senses[0].def).toBe('to stop doing something');
  });
  test('the quick English-Korean part gives the Korean meaning when the main one has none', () => {
    const r = readEntry([{ label: 'abductor', body: 'abductor\n Q) [æbˈdʌktər] n, 유괴자, 외전근(근육)\nM) abductor n\n1. someone who abducts someone' }], false);
    expect(r.ko.groups).toEqual([{ pos: '명사', words: ['유괴자', '외전근'] }]);
    expect(r.phonetic).toBe('');
  });
});

describe('review meanings', () => {
  test('a long meaning is shown whole, never cut', () => {
    const m = '가'.repeat(150);
    expect(buildQuestion(mkWord('1', 'a', m), [], 'typing').prompt).toBe(m);
  });
});

describe('품사 통일·중복 찾기·합치기', () => {
  const mk = () => createStore(memoryBackend(), () => 1000);
  test('normPos 는 영/한 품사명을 한 꼴로', () => {
    expect(normPos('noun')).toBe('n.');
    expect(normPos('동사')).toBe('v.');
    expect(normPos('Adjective')).toBe('adj.');
    expect(normPos('')).toBe('');
  });
  test('findDupes: look/looked, give up/gave up 는 원형이 남는다', () => {
    const w = (id, word) => ({ id, lang: 'en', word });
    const r = findDupes([w('1', 'looked'), w('2', 'look'), w('3', 'gave up'), w('4', 'give up'), w('5', 'cat')]);
    const pair = (a) => r.find((x) => x.keep.id === a);
    expect(pair('2').drop.id).toBe('1');
    expect(pair('4').drop.id).toBe('3');
    expect(r.length).toBe(2);
    expect(sameWordIn('looked', [w('2', 'look')])?.id).toBe('2');
  });
  test('findDupes: 뜻이 다른 짝(glasses/glass)은 확인할 짝으로, 「둘 다 둠」 은 다시 안 뜸', () => {
    const w = (id, word, meaning = '') => ({ id, lang: 'en', word, meaning });
    const words = [w('1', 'glasses', 'n. 안경'), w('2', 'glass', 'n. 유리, 유리잔'), w('3', 'looked', 'v. 보았다'), w('4', 'look', 'v. 보다, 바라보다'), w('5', 'goods'), w('6', 'good', '좋은')];
    const r = findDupes(words);
    const of = (id) => r.find((p) => p.drop.id === id);
    expect(of('1').differ).toBe(true);
    expect(of('3').differ).toBe(false);
    expect(of('5').differ).toBe(true);
    const r2 = findDupes(words, new Set(['glasses|glass']));
    expect(r2.find((p) => p.drop.id === '1')).toBeUndefined();
    expect(r2.length).toBe(2);
  });
  test('findDupes: 같은 뜻이면 따로 뜻이 있는 꼴이라도 확실한 짝', () => {
    const w = (id, word, meaning) => ({ id, lang: 'en', word, meaning });
    const r = findDupes([w('1', 'glasses', '유리잔들'), w('2', 'glass', '유리잔')]);
    expect(r[0].differ).toBe(false);
  });
  test('「둘 다 둠」 짝은 동기화로 다른 기기에도 간다', async () => {
    const a = { words: [], texts: [], dupok: ['glasses|glass'] }, b = { words: [], texts: [], dupok: ['manners|manner'] };
    const m = mergeDocs(a, b);
    expect(m.dupok).toEqual(['glasses|glass', 'manners|manner']);
    const s = mk();
    await s.setMeta('dupok', ['looks|look']);
    await s.applySnapshot(m);
    expect((await s.getMeta('dupok', [])).sort()).toEqual(['glasses|glass', 'looks|look', 'manners|manner']);
    expect((await s.snapshot()).dupok.length).toBe(3);
  });
  test('sameWordIn: glasses 는 glass 로 접지 않는다', () => {
    const w = (id, word) => ({ id, lang: 'en', word });
    expect(sameWordIn('glasses', [w('2', 'glass')])).toBeNull();
    expect(sameWordIn('glasses', [w('1', 'glasses')])?.id).toBe('1');
    expect(sameWordIn('works', [w('3', 'work')])?.id).toBe('3');
    expect(findDupes([w('4', 'works'), w('3', 'work')])[0].differ).toBe(true);
  });
  test('mergeInto: 뜻·문장·횟수 합산, 뒤쪽 삭제', async () => {
    const s = mk();
    const a = await s.saveWord({ lang: 'en', word: 'look', meaning: '보다', sentence: 'Look.' });
    const b = await s.saveWord({ lang: 'en', word: 'looked', meaning: '봤다', sentence: 'I looked.' });
    const m = await s.mergeInto(a.word.id, b.word.id);
    expect(m.meaning).toBe('보다 / 봤다');
    expect(m.sentences.length).toBe(2);
    expect((await s.words()).length).toBe(1);
  });
  test('saveWord 는 품사를 통일해 저장', async () => {
    const s = mk();
    const a = await s.saveWord({ lang: 'en', word: 'run', meaning: '달리다', pos: 'verb' });
    expect(a.word.pos).toBe('v.');
  });
});

describe('done-reading sync', () => {
  test('a finished flag survives the merge even when the other side is newer', () => {
    const t = { id: 'a', title: 'T', body: 'x', updatedAt: 1 };
    const A = { words: [], texts: [t], log: {}, pos: { a: { p: 10, t: 5, d: 1 } }, tomb: {} };
    const B = { words: [], texts: [t], log: {}, pos: { a: { p: 3, t: 9 } }, tomb: {} };
    expect(mergeDocs(A, B).pos.a.d).toBe(1);
    expect(mergeDocs(B, A).pos.a.d).toBe(1);
    expect(mergeDocs(B, A).pos.a.p).toBe(3);
  });
  test('snapshot carries the flag and applying it restores it', async () => {
    const s1 = createStore(memoryBackend(), () => 1);
    await s1.saveText({ id: 'a', title: 'T', body: 'xyz' });
    await s1.setMeta('reading', { open: 'a', pos: { a: 1 }, at: { a: 7 }, done: { a: true } });
    const snap = await s1.snapshot();
    expect(snap.pos.a.d).toBe(1);
    const s2 = createStore(memoryBackend(), () => 1);
    await s2.applySnapshot(snap);
    expect((await s2.getMeta('reading')).done.a).toBe(true);
  });
});

describe('review fixes: data kept through sync and restore', () => {
  const D = (o = {}) => ({ v: 1, words: [], texts: [], log: {}, pos: {}, tomb: {}, ...o });
  const gistOf = (doc, during) => async (url, init = {}) => {
    if (!init.method) { if (during) await during(); return { ok: true, status: 200, json: async () => ({ files: { 'wordbook.json': { content: JSON.stringify(doc) } } }) }; }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  test('a word saved while sync waits on GitHub is kept', async () => {
    let t = 1000;
    const s = createStore(memoryBackend(), () => t++);
    await s.saveWord({ lang: 'en', word: 'old', meaning: 'x' });
    const remote = D({ words: (await s.words()).map((w) => ({ ...w, meaning: 'y', updatedAt: 999999 })) });
    await runSync({ token: 't', gistId: 'g', store: s, now: 5000, fetchFn: gistOf(remote, () => s.saveWord({ lang: 'en', word: 'typed', meaning: 'z' })) });
    expect((await s.words()).map((w) => w.word).sort()).toEqual(['old', 'typed']);
  });

  test('applying a merged doc keeps records written after its base snapshot, and drops only what the doc replaced', async () => {
    const s = createStore(memoryBackend(), () => 10);
    await s.saveWord({ lang: 'en', word: 'gone', meaning: 'x' });
    const base = await s.snapshot();
    await s.saveWord({ lang: 'en', word: 'late', meaning: 'y' });
    await s.applySnapshot(D(), base);
    expect((await s.words()).map((w) => w.word)).toEqual(['late']);
  });

  test('a reading place saved while a sync was on its way is kept; so is the place of a text whose body is missing here', async () => {
    const s = createStore(memoryBackend(), () => 10);
    await s.saveText({ id: 'a', title: 'A', body: 'Aa' });
    await s.saveText({ id: 'b', title: 'B', body: 'Bb' });
    await s.setMeta('reading', { open: 'a', pos: { a: 1, b: 7 }, at: { a: 1, b: 1 } });
    await s.backend.delete('meta', 'body:b');
    await s.backend.put('texts', { ...(await s.backend.get('texts', 'b')), len: 2 });
    const base = await s.snapshot();
    expect(base.texts.map((t) => t.id)).toEqual(['a']);
    await s.setMeta('reading', { open: 'a', pos: { a: 40, b: 7 }, at: { a: 50, b: 1 }, done: { a: 50 } });
    await s.applySnapshot({ ...base, pos: { a: { p: 1, t: 1 } } }, base);
    expect((await s.snapshot()).pos).toEqual({ a: { p: 40, t: 50, d: 50 }, b: { p: 7, t: 1 } });
    await s.applySnapshot({ ...base, pos: { a: { p: 3, t: 60 } } });
    expect((await s.snapshot()).pos).toEqual({ a: { p: 3, t: 60 }, b: { p: 7, t: 1 } });
  });

  test('a restored backup survives the tombstone of the delete it undoes', async () => {
    let t = 1000;
    const s = createStore(memoryBackend(), () => t);
    await s.saveWord({ lang: 'en', word: 'apple', meaning: 'red' });
    await s.saveText({ id: 'tx', title: 'T', body: 'b' });
    const backup = await s.exportJson();
    t = 2000;
    await s.deleteWord((await s.words())[0].id);
    await s.deleteText('tx');
    const tomb = await s.getMeta('tomb', {});
    t = 3000;
    expect((await s.importJson(backup)).added).toBe(1);
    const m = mergeDocs(await s.snapshot(), D({ tomb }), 4000);
    expect(m.words.map((w) => w.word)).toEqual(['apple']);
    expect(m.texts.map((x) => x.id)).toEqual(['tx']);
  });

  test('restore skips broken words, fills missing fields, keeps newer texts and counts texts', async () => {
    let t = 1000;
    const s = createStore(memoryBackend(), () => t);
    await s.saveText({ id: 'keep', title: 'Mine', body: 'new body' });
    const file = JSON.stringify({ version: 1, words: [
      { key: 'en:noid', word: 'noid', meaning: 'x' },
      { id: 'w2', key: 'en:bare', word: 'bare', lang: 'en' },
    ], texts: [
      { id: 'keep', title: 'Old', body: 'old body', updatedAt: 500 },
      { id: 'fresh', title: 'F', body: 'f', updatedAt: 500 },
    ] });
    const r = await s.importJson(file);
    expect(r).toEqual({ added: 1, skipped: 1, texts: 1, sets: 0 });
    const w = (await s.words())[0];
    expect(w.meaning).toBe('');
    expect(w.stats).toEqual({ right: 0, wrong: 0 });
    expect(w.srs.reps).toBe(0);
    expect(await s.body((await s.texts()).find((x) => x.id === 'keep'))).toBe('new body');
  });

  test('backups carry topic pictures and old backups without them still import', async () => {
    const s = createStore(memoryBackend(), () => 1000);
    await s.saveWord({ lang: 'en', word: 'london', meaning: 'city', ref: { rtype: 'Place' } });
    await s.setMeta('img:en:london', 'data:image/jpeg;base64,AAA');
    const json = await s.exportJson();
    const s2 = createStore(memoryBackend(), () => 1000);
    await s2.importJson(json);
    expect(await s2.getMeta('img:en:london', '')).toBe('data:image/jpeg;base64,AAA');
    const old = JSON.parse(json);
    delete old.pictures;
    const s3 = createStore(memoryBackend(), () => 1000);
    expect((await s3.importJson(JSON.stringify(old))).added).toBe(1);
  });

  test('sync merge unites meanings and keeps the larger count of each kind', () => {
    const W = (updatedAt, meaning, stats) => ({ id: 'a', key: 'en:run', word: 'run', meaning, updatedAt, stats, sentences: [] });
    const a = D({ words: [W(10, '달리다 / 뛰다', { right: 5, wrong: 1 })] });
    const b = D({ words: [W(20, '운영하다', { right: 2, wrong: 3 })] });
    const m = mergeDocs(a, b, 100);
    expect(m.words[0].meaning).toBe('운영하다 / 달리다 / 뛰다');
    expect(m.words[0].stats).toEqual({ right: 5, wrong: 3 });
    expect(sameDoc(m, mergeDocs(b, a, 100))).toBe(true);
    expect(sameDoc(mergeDocs(m, a, 100), m)).toBe(true);
  });

  test('a waiting word gets the meaning saved on the other device', () => {
    const a = D({ words: [{ id: 'a', key: 'en:look', word: 'look', meaning: '', pending: true, found: { text: 'x' }, updatedAt: 30 }] });
    const b = D({ words: [{ id: 'a', key: 'en:look', word: 'look', meaning: '보다', updatedAt: 20 }] });
    const w = mergeDocs(a, b, 100).words[0];
    expect(w.meaning).toBe('보다');
    expect(w.pending).toBe(false);
    expect(w.found).toBeUndefined();
  });

  test('sync drops the picture of a topic deleted on another device', async () => {
    const s = createStore(memoryBackend(), () => 10);
    await s.saveWord({ lang: 'en', word: 'paris', meaning: 'city', ref: { rtype: 'Place' } });
    await s.setMeta('img:en:paris', 'data:x');
    const base = await s.snapshot();
    await s.applySnapshot(D({ tomb: { 'w:en:paris': 50 } }), base);
    expect(await s.getMeta('img:en:paris', '')).toBe('');
  });

  test('a failed download of a large sync file is a GitHub error, not damaged data', async () => {
    const f = async (url, init = {}) => (url.includes('raw')
      ? { ok: false, status: 502, text: async () => 'Bad gateway' }
      : { ok: true, status: 200, json: async () => ({ files: { 'wordbook.json': { truncated: true, raw_url: 'https://raw/x' } } }) });
    const s = createStore(memoryBackend());
    let err;
    try { await runSync({ token: 't', gistId: 'g', store: s, fetchFn: f }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(SyncError);
    expect(err.code).toBe('http');
  });

  test('CSV shows the book and chapter, not an old group', () => {
    const csv = toCsv([{ word: 'a', meaning: 'b', lang: 'en', group: 'Old ch', chapter: 'Ch 2', book: 'Novel', sentences: [{ text: 's', textId: 't1', textTitle: 'Ch 1' }] }, { word: 'c', meaning: 'd', lang: 'en', sentences: [{ text: 's', textId: 't1', textTitle: 'Ch 1' }] }], { t1: 'Book1' });
    const rows = csv.replace('\ufeff', '').split('\r\n');
    expect(rows[0].endsWith('book,chapter')).toBe(true);
    expect(rows[1].endsWith('Novel,Ch 2')).toBe(true);
    expect(rows[2].endsWith('Book1,Ch 1')).toBe(true);
  });
});

describe('review fixes: quiz choices', () => {
  test('wrong choices come only from words in review', () => {
    const mk = (id, word, extra = {}) => ({ id, lang: 'en', word, meaning: 'm' + id, srs: {}, ...extra });
    const card = mk('1', 'apple');
    const all = [card, mk('2', 'the whole sentence i saved to read later.', { kind: 'sent', meaning: '' }), mk('3', 'pear', { pending: true, meaning: 'x' }), mk('4', 'plum'), mk('5', 'fig'), mk('6', 'paris', { kind: 'ref' })];
    expect(availableTypes(card, all)).toEqual(['typing']);
    all.push(mk('7', 'kiwi'));
    const q = buildQuestion(card, all, 'def2word', () => 0.1);
    expect([...q.options].sort()).toEqual(['apple', 'fig', 'kiwi', 'plum']);
  });
});

describe('meaning labels', () => {
  test('tidyMeaning changes only brackets that name a part of speech', () => {
    expect(tidyMeaning('[명사] 달리기 · [동사] 달리다')).toBe('n. 달리기 · v. 달리다');
    expect(tidyMeaning('[속어] 멋진')).toBe('[속어] 멋진');
    expect(tidyMeaning('n. 달리기')).toBe('n. 달리기');
  });
});

describe('commons pictures', () => {
  test('parseCommons keeps ordinary picture files in search order and drops the rest', () => {
    const j = { query: { pages: [
      { title: 'File:B.jpg', index: 2, imageinfo: [{ thumburl: 'https://x/B.jpg' }] },
      { title: 'File:A.png', index: 1, imageinfo: [{ thumburl: 'https://x/A.png' }] },
      { title: 'File:C.pdf', index: 3, imageinfo: [{ thumburl: 'https://x/C.pdf' }] },
      { title: 'File:D.jpg', index: 4 },
    ] } };
    const r = parseCommons(j);
    expect(r.map((x) => x.title)).toEqual(['A', 'B']);
    expect(parseCommons(null)).toEqual([]);
  });
});

import { parsePron, pickIpa, etymSources, partIndex } from '../src/ipa.js';
import { cleanSaved } from '../src/md.js';
describe('pronunciation from Wiktionary', () => {
  const li = (label, ipa) => `<li>${label ? `(<span>${label}</span>) ` : ''}<a>IPA</a><sup>(<a>key</a>)</sup>:&#32;<span class="IPA nowrap">${ipa}</span></li>`;
  test('the accent set in Settings picks its line, a rhyme is not a pronunciation', () => {
    const html = `<ul>${li('Received Pronunciation, US without the merger', '/ˈpæɹɪs/')}${li('General American', '/ˈpɛɹɪs/')}<li>Rhymes: <span class="IPA">-æɹɪs</span></li></ul>`;
    const p = parsePron(html);
    expect(p.ipas.map((x) => x.ipa)).toEqual(['/ˈpæɹɪs/', '/ˈpɛɹɪs/']);
    expect(pickIpa(p.ipas, 'US')).toBe('/ˈpɛɹɪs/');
    expect(pickIpa(p.ipas, 'UK')).toBe('/ˈpæɹɪs/');
    expect(pickIpa([{ ipa: '/x/', label: '' }], 'UK')).toBe('/x/');
  });
  test('a Korean word gives its hangul reading', () => {
    expect(parsePron('<li>IPA: <span class="IPA">[kuŋmuɭ]</span></li><tr><td>Phonetic hangul:</td><td>[<span>궁</span><span>물</span>]</td></tr>').hangul).toBe('[궁물]');
  });
  test('the etymology names the source language and word', () => {
    expect(etymSources('{{bor+|en|ko|떡볶이}}')).toEqual({ loan: true, links: [{ page: '떡볶이', lang: 'Korean' }] });
    expect(etymSources('{{etymon|en|:bor|ja:寿司}}\n{{bor+|en|ja|-}}').links[0]).toEqual({ page: '寿司', lang: 'Japanese' });
    expect(etymSources('{{ety|en|id=surname|text=*|:bor|de:Goethe<id:surname>}}').links[0]).toEqual({ page: 'Goethe', lang: 'German' });
    expect(etymSources('From {{bor|en|fr|Séoul}}, from {{der|en|ko|^서울}}').links.map((x) => x.page)).toEqual(['Séoul', '서울']);
  });
  test('a word from Latin or older English is not a loanword', () => {
    expect(etymSources('From {{der|en|la|tenāx}}').loan).toBe(false);
    expect(etymSources('From {{inh|en|enm|Parys}}, from {{der|en|fro|Paris}}').loan).toBe(false);
    expect(etymSources('From {{der|en|ja|寿司}}').loan).toBe(true);
  });
  test('a part is found inside its own language only', () => {
    const secs = [{ index: '1', level: '2', line: 'Translingual' }, { index: '2', level: '3', line: 'Etymology' }, { index: '7', level: '2', line: 'English' }, { index: '8', level: '3', line: 'Pronunciation' }, { index: '9', level: '3', line: 'Etymology 1' }];
    expect(partIndex(secs, 'English', 'Etymology')).toBe('9');
    expect(partIndex(secs, 'French', 'Pronunciation')).toBe(null);
  });
});

describe('cleaning saved explanations', () => {
  test('a line of chatter around the one code block goes', () => {
    expect(cleanSaved('네, 정리했어요.\n\n```text\n**뜻**: 끈질긴\n- 예\n```\n도움이 되길.')).toBe('**뜻**: 끈질긴\n- 예');
  });
  test('an answer that only shows a code block keeps its text', () => {
    const t = '이 문장은 이렇게 읽습니다.\n둘째 줄 설명.\n셋째 줄 설명.\n```\nHe ran.\n```\n끝.';
    expect(cleanSaved(t)).toBe(t);
  });
  test('a clean answer is left as it is', () => {
    expect(cleanSaved('**뜻**: x\n- y')).toBe('**뜻**: x\n- y');
  });
});

import { parseKoPron } from '../src/relay.js';
describe('Korean standard pronunciation', () => {
  test('the entry view gives the pronunciation in brackets, several joined', () => {
    expect(parseKoPron({ channel: { item: { wordInfo: { word: '국-물', pronunciation_info: '궁물', conju_info: [{ conjugation_info: { pronunciation_info: ['궁무리'] } }] } } } })).toBe('[궁물]');
    expect(parseKoPron({ channel: { item: { wordInfo: { pronunciation_info: [{ pronunciation: '맏따' }, { pronunciation: '맛따' }] } } } })).toBe('[맏따/맛따]');
    expect(parseKoPron({ channel: { item: { wordInfo: { word: 'x' } } } })).toBe('');
    expect(parseKoPron('not json')).toBe(null);
  });
});

import { parseKoSimilar, koSimilarRelay, koPronRelay } from '../src/relay.js';
describe('Korean similar words from Urimalsaem', () => {
  const VIEW = (rel) => JSON.stringify({ channel: { item: { target_code: '1', wordInfo: { word: '비웃다' }, senseInfo: { relation_info: rel } } } });
  const REL = [{ type: '비슷한말', word: '웃다003' }, { type: '비슷한말', word: '저소-하다001' }, { type: '방언', word: '비우스다001' }];
  test('only 비슷한말, written plain', () => {
    expect(parseKoSimilar(VIEW(REL))).toEqual(['웃다', '저소하다']);
    expect(parseKoSimilar(VIEW({ type: '비슷한말', word: '조소^하다' }))).toEqual(['조소하다']);
    expect(parseKoSimilar(VIEW(undefined))).toEqual([]);
    expect(parseKoSimilar('not json')).toEqual([]);
  });
  test('every entry of the same spelling is opened, the word itself and repeats dropped; a failed search is null', async () => {
    const asked = [];
    const fetchFn = async (u) => {
      asked.push(u);
      if (u.includes('q=')) return { ok: true, text: async () => JSON.stringify({ channel: { item: [{ word: '비웃다', target_code: '1' }, { word: '비-웃다', sense: [{ target_code: '2' }] }, { word: '비웃음', target_code: '3' }] } }) };
      if (u.endsWith('view=1')) return { ok: true, text: async () => VIEW(REL) };
      return { ok: true, text: async () => VIEW([{ type: '비슷한말', word: '웃다003' }, { type: '비슷한말', word: '비웃다001' }, { type: '비슷한말', word: '코웃음-치다' }]) };
    };
    expect(await koSimilarRelay('https://r.example/', '비웃다', fetchFn)).toEqual(['웃다', '저소하다', '코웃음치다']);
    expect(asked.filter((u) => u.includes('view=')).length).toBe(2);
    expect(await koSimilarRelay('https://r.example', '비웃다', async () => ({ ok: false }))).toBe(null);
    expect(await koSimilarRelay('', '비웃다')).toBe(null);
  });
  test('the pronunciation still opens the first entry of the same spelling', async () => {
    const fetchFn = async (u) => (u.includes('q=')
      ? { ok: true, text: async () => JSON.stringify({ channel: { item: [{ word: '국물', target_code: '7' }] } }) }
      : { ok: u.endsWith('view=7'), text: async () => JSON.stringify({ channel: { item: { wordInfo: { pronunciation_info: '궁물' } } } }) });
    expect(await koPronRelay('https://r.example', '국물', fetchFn)).toBe('[궁물]');
    expect(await koPronRelay('https://r.example', '없는말', async () => ({ ok: true, text: async () => '{"channel":{"item":[]}}' }))).toBe('');
  });
});

import { ipaPieces, symbolsOf, markIpa, soundIndex, blankFor, blankIpa, pairWords, buildRound, scoreAnswer, isWeak, topConfusion, PAIRS } from '../src/sounds.js';
describe('sounds', () => {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const W = (id, word, phonetic, extra = {}) => ({ id, lang: 'en', word, phonetic, ...extra });
  test('symbols are read the way the table lists them', () => {
    expect(symbolsOf('/ˈhæbɪt/')).toEqual(['h', 'æ', 'b', 'ɪ', 't']);
    expect(symbolsOf('/təˈneɪʃəs/')).toEqual(['t', 'ə', 'n', 'eɪ', 'ʃ', 's']);
    expect(symbolsOf('/ɡəʊ/')).toEqual(['g', 'oʊ']);
    expect(symbolsOf('/bed/')).toEqual(symbolsOf('/bɛd/'));
    expect(symbolsOf('/t͡ʃɛə/')).toEqual(['tʃ', 'ɛ', 'ə']);
    expect(markIpa('/t͡ʃɛə/', 'tʃ', esc)).toBe('/<em>t͡ʃ</em>ɛə/');
    expect(symbolsOf('/ɹaɪt/, /raɪt/')).toEqual(['ɹ', 'aɪ', 't']);
    expect(ipaPieces('/ˈhæbɪt/').map((p) => p.t).join('')).toBe('/ˈhæbɪt/');
  });
  test('the symbol is marked where the dictionary wrote it', () => {
    expect(markIpa('/ˈhæbɪt/', 'æ', esc)).toBe('/ˈh<em>æ</em>bɪt/');
    expect(markIpa('/ɡəʊ/', 'oʊ', esc)).toBe('/ɡ<em>əʊ</em>/');
  });
  test('the table counts words and topics, not sentences', () => {
    const ix = soundIndex([W(1, 'bad', '/bæd/'), W(2, 'Paris', '/ˈpæɹɪs/', { kind: 'ref' }), W(3, 'a bad day', '/x/', { kind: 'sent', surface: 'a bad day' }), W(4, 'cat', '')]);
    expect(ix.count).toBe(2);
    expect(ix.by['æ'].map((w) => w.word)).toEqual(['bad', 'Paris']);
  });
  test('blanks the letters only when they can be told apart', () => {
    expect(blankFor('bad', 'æ')).toBe('b_d');
    expect(blankFor('name', 'eɪ')).toBe('n_me');
    expect(blankFor('thin', 'θ')).toBe('_in');
    expect(blankFor('myth', 'ɪ')).toBe('m_th');
    expect(blankFor('beautiful', 'uː')).toBe('');
    expect(blankFor('ice cream', 'aɪ')).toBe('');
  });
  test('a word whose letters cannot be told apart shows the place of the sound in its pronunciation', () => {
    expect(blankIpa('/ˈɡæləɹi/', 'ɹ')).toBe('/ˈɡælə_i/');
    expect(blankIpa('/ˈbjuːtɪfəl/', 'uː')).toBe('/ˈbj_tɪfəl/');
    expect(blankIpa('/bæd/', 'ɛ')).toBe('');
  });
  test('a pair that differs only in the sound comes first', () => {
    const ws = [W(1, 'bat', '/bæt/'), W(2, 'bend', '/bɛnd/'), W(3, 'bad', '/bæd/'), W(4, 'bed', '/bɛd/')];
    const [p] = pairWords(ws, 'æ', 'ɛ', 1);
    expect([p.x.word, p.y.word]).toEqual(['bad', 'bed']);
    expect(pairWords([...ws, W(5, 'ambiguous', '/æmˈbɪɡjuəs/'), W(6, 'tenuous', '/ˈtɛnjuəs/')], 'æ', 'ɛ').map((p) => p.x.word)).toEqual(['bad']);
    expect(pairWords([W(5, 'ambiguous', '/æmˈbɪɡjuəs/'), W(6, 'tenuous', '/ˈtɛnjuəs/'), W(7, 'tenement', '/ˈtɛnəmənt/')], 'æ', 'ɛ')).toHaveLength(1);
  });
  const many = [W(1, 'tenacious', '/təˈneɪʃəs/'), W(2, 'tenuous', '/ˈtɛnjuəs/'), W(3, 'tedious', '/ˈtiːdiəs/'), W(4, 'tenement', '/ˈtɛnəmənt/'), W(5, 'zebra', '/ˈziːbɹə/'), W(6, 'bad', '/bæd/'), W(7, 'bed', '/bɛd/'),
    W(8, 'Goethe', '/ˈɡɜːtə/', { kind: 'ref' }), W(9, 'a bad bed', '/ə bæd bɛd/', { kind: 'sent', surface: 'a bad bed' })];
  test('word picks come with lookalike spellings from your own words', () => {
    const r = buildRound(many.slice(0, 5), { listen: false, rng: () => 0.1 });
    const q = r.find((x) => x.word === 'tenacious');
    expect(q.type).toBe('ipa');
    expect(q.options.map((o) => o.word).sort()).toEqual(['tedious', 'tenacious', 'tenement', 'tenuous']);
    expect(q.options[q.answer].word).toBe('tenacious');
  });
  test('topics and sentences are never asked', () => {
    for (let i = 0; i < 20; i++) {
      const r = buildRound(many, { limit: 50 });
      expect(r.some((q) => q.word === 'Goethe' || q.word === 'a bad bed')).toBe(false);
    }
  });
  test('practising a pair asks only that pair by ear', () => {
    const r = buildRound(many, { focus: PAIRS[0], limit: 50 });
    expect(r.map((q) => q.word).sort()).toEqual(['bad', 'bed', 'tenement', 'tenuous']);
    expect(r.every((q) => q.type === 'pair' && q.options.slice().sort().join() === 'æ,ɛ')).toBe(true);
    expect(r.find((q) => q.word === 'bad').blank).toBe('b_d');
    expect(r.every((q) => q.blank)).toBe(true);
  });
  test('a wrong answer marks the missed sound and what it was taken for', () => {
    const pq = { type: 'pair', sym: 'æ', other: 'ɛ', options: ['ɛ', 'æ'], answer: 1 };
    let s = scoreAnswer({}, pq, 0);
    expect(s.right).toBe(false);
    s = scoreAnswer(s.stats, pq, 0);
    s = scoreAnswer(s.stats, pq, 1);
    expect(s.stats['æ']).toEqual({ n: 3, bad: 2, as: { 'ɛ': 2 } });
    expect(isWeak(s.stats['æ'])).toBe(true);
    expect(topConfusion(s.stats['æ'])).toBe('ɛ');
    const q = { type: 'ipa', ipa: '/təˈneɪʃəs/', options: [{ ipa: '/ˈtɛnjuəs/' }, { ipa: '/təˈneɪʃəs/' }], answer: 1 };
    const r = scoreAnswer({}, q, 0);
    expect(r.miss).toBe('eɪ');
    expect(r.took).toBe('ɛ');
    expect(r.stats['eɪ'].bad).toBe(1);
    expect(r.stats['n'].bad).toBe(0);
    expect(isWeak({ n: 2, bad: 2 })).toBe(false);
  });
});

import { pronWord, pronStale } from '../src/ipa.js';
import { renderMd as renderMd2 } from '../src/md.js';
describe('pronunciation of the base form', () => {
  test('a word corrected to its base form is looked up by that form', () => {
    expect(pronWord({ lang: 'en', word: 'lead', surface: 'leads' })).toBe('lead');
    expect(pronWord({ lang: 'en', word: 'paris', surface: 'Paris' })).toBe('Paris');
    expect(pronWord({ lang: 'en', kind: 'ref', word: 'goethe', surface: 'Goethe' })).toBe('Goethe');
  });
  test('a pronunciation found for another form is looked up again', () => {
    expect(pronStale({ lang: 'en', word: 'lead', surface: 'leads', phonetic: '/liːdz/' })).toBe(true);
    expect(pronStale({ lang: 'en', word: 'lead', surface: 'leads', phonetic: '/liːd/', phFor: 'lead' })).toBe(false);
    expect(pronStale({ lang: 'en', word: 'lead', surface: 'lead', phonetic: '/liːdz/', phFor: 'leads' })).toBe(true);
    expect(pronStale({ lang: 'en', word: 'run', surface: 'run', phonetic: '/ɹʌn/' })).toBe(false);
    expect(pronStale({ lang: 'en', kind: 'ref', word: 'goethe', surface: 'Goethe!', phonetic: '/x/' })).toBe(false);
    expect(pronStale({ lang: 'en', word: 'lead', surface: 'leads', phonetic: '' })).toBe(false);
  });
  test('saving keeps which form the pronunciation is for', async () => {
    const s = createStore(memoryBackend());
    const r = await s.saveWord({ lang: 'en', word: 'lead', surface: 'leads', meaning: '이어지다', phonetic: '/liːdz/', phFor: 'leads' });
    expect(pronStale(r.word)).toBe(true);
    const r2 = await s.saveWord({ lang: 'en', word: 'lead', surface: 'leads', meaning: '이어지다', phonetic: '/liːd/', phFor: 'lead' });
    expect(pronStale(r2.word)).toBe(false);
  });
});
describe('numbered lines in an explanation', () => {
  const t = '1. 전체 뜻\n   - **이유:**\n     1) **lead**를 떠올리기 쉽습니다.\n2) 전치사 **off**가 붙어 있어 꺼지다로 오해하기 쉽지만 여기서는 바깥으로 갈라져 나가는 방향성을 나타냅니다.';
  test('only a short line at the left edge is a heading; the rest are items whose bold still shows', () => {
    const h = renderMd2(t);
    expect(h).toContain('<p class="num">1. 전체 뜻</p>');
    expect(h).toContain('<li class="n" style="margin-left:28px">1) <b>lead</b>를');
    expect(h).toContain('<li class="n" style="margin-left:0px">2) 전치사 <b>off</b>');
    expect(h).not.toMatch(/<p class="num">\s*(1\)|2\))/);
  });
});

import { pronForPos } from '../src/dict.js';
describe('words spelled alike', () => {
  const json = [
    { word: 'lead', phonetic: '/lɛd/', meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A heavy metal.' }, { definition: 'A plummet.' }] }, { partOfSpeech: 'verb', definitions: [{ definition: 'To cover with lead.' }] }] },
    { word: 'lead', phonetic: '/liːd/', meanings: [{ partOfSpeech: 'verb', definitions: [{ definition: 'To go first.' }, { definition: 'To go to a place.' }] }, { partOfSpeech: 'noun', definitions: [{ definition: 'The front.' }] }, { partOfSpeech: 'adjective', definitions: [{ definition: 'Main.' }] }] },
  ];
  test('the pronunciation follows the entry with most senses in that part of speech', () => {
    const r = parseEnglish(json);
    expect(pronForPos(r, 'adjective')).toBe('/liːd/');
    expect(pronForPos(r, 'adj.')).toBe('/liːd/');
    expect(pronForPos(r, 'v.')).toBe('/liːd/');
    expect(pronForPos(r, 'n.')).toBe('/lɛd/');
    expect(pronForPos(r, '')).toBe('/lɛd/');
    expect(parseEnglish([json[1]]).prons).toBeUndefined();
  });
});

describe('saving a saved word again as a topic', () => {
  test('it becomes a topic, keeping its meaning and sentences', async () => {
    const s = createStore(memoryBackend());
    await s.saveWord({ lang: 'en', word: 'hogsmeade', surface: 'Hogsmeade', meaning: '마을', sentence: 'They went to Hogsmeade.' });
    const r = await s.saveWord({ lang: 'en', word: 'hogsmeade', surface: 'Hogsmeade', meaning: '마을', ref: { rtype: 'Place', ctx: '', url: 'https://x', review: false, pending: false } });
    expect(r.madeRef).toBe(true);
    expect(r.word).toMatchObject({ kind: 'ref', rtype: 'Place', url: 'https://x', review: false, meaning: '마을' });
    expect(r.word.sentences).toHaveLength(1);
    expect((await s.saveWord({ lang: 'en', word: 'hogsmeade', meaning: '마을', ref: { rtype: 'Place' } })).madeRef).toBe(false);
  });
  test('a topic picked by itself from the meanings leaves a saved word a word', async () => {
    const s = createStore(memoryBackend());
    await s.saveWord({ lang: 'en', word: 'offhand', meaning: 'careless' });
    const r = await s.saveWord({ lang: 'en', word: 'offhand', meaning: 'careless', ref: { rtype: 'Place', keepKind: true } });
    expect(r.madeRef).toBe(false);
    expect(r.word.kind).toBeUndefined();
  });
  test('a sentence or a look-up-later save does not make a topic', async () => {
    const s = createStore(memoryBackend());
    await s.saveWord({ lang: 'ko', word: '사과', meaning: 'apple' });
    const r = await s.saveWord({ lang: 'ko', word: '사과', meaning: '', ref: { pending: true, plain: true } });
    expect(r.madeRef).toBe(false);
    expect(r.word.kind).toBeUndefined();
  });
});

describe('app files', () => {
  const read = (f) => require('node:fs').readFileSync(require('node:path').join(import.meta.dir, '..', f), 'utf8');
  const srcFiles = () => {
    const seen = new Set(), todo = ['src/app.js'];
    while (todo.length) {
      const f = todo.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      for (const m of read(f).matchAll(/(?:^|\n)\s*import\b[^'"]*['"]\.\/([\w.-]+\.js)['"]/g)) todo.push('src/' + m[1]);
    }
    return [...seen].sort();
  };
  test('every module is kept offline and fetched at once on start', () => {
    const shell = [...read('sw.js').matchAll(/'(src\/[\w.-]+\.js)'/g)].map((m) => m[1]).sort();
    const pre = [...read('index.html').matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]);
    const all = srcFiles();
    expect(shell).toEqual(all);
    expect([...pre, 'src/app.js'].sort()).toEqual(all);
  });
});

describe('long text kept apart', () => {
  const mk = () => { const b = memoryBackend(); return { b, s: createStore(b, () => 1000) }; };
  const sent = async (s) => (await s.saveWord({ lang: 'en', word: 'It rained all day.', surface: 'It rained all day.', meaning: '', ref: { sent: true } })).word;
  test('the word keeps only which it has, the text sits apart', async () => {
    const { b, s } = mk();
    const w = await sent(s);
    await s.updateWord({ ...w, drill: '**rained** is past', memo: '- my note' });
    const [raw] = await b.all('words');
    expect(raw.drill).toBeUndefined();
    expect(raw.memo).toBeUndefined();
    expect(raw.long).toEqual({ drill: true, memo: true });
    const [light] = await s.words();
    expect(hasLong(light, 'memo')).toBe(true);
    const full = await s.withLong(light);
    expect(full.drill).toBe('**rained** is past');
    expect(full.memo).toBe('- my note');
  });
  test('saving a word read from the list keeps its text; an empty one clears it', async () => {
    const { s } = mk();
    const w = await sent(s);
    await s.updateWord({ ...w, drill: 'D', memo: 'M' });
    const [light] = await s.words();
    await s.updateWord({ ...light, note: 'why?' });
    let full = await s.withLong((await s.words())[0]);
    expect([full.drill, full.memo, full.note]).toEqual(['D', 'M', 'why?']);
    await s.updateWord({ ...(await s.words())[0], memo: '' });
    full = await s.withLong((await s.words())[0]);
    expect([full.drill, full.memo]).toEqual(['D', undefined]);
    expect(hasLong((await s.words())[0], 'memo')).toBe(false);
  });
  test('sync and backups carry whole words, and a whole word without the text has none', async () => {
    const { b, s } = mk();
    const w = await sent(s);
    await s.updateWord({ ...w, drill: 'D', memo: 'M' });
    const snap = await s.snapshot();
    expect(snap.words[0].drill).toBe('D');
    expect(snap.words[0].memo).toBe('M');
    expect(snap.words[0].long).toBeUndefined();
    expect(JSON.parse(await s.exportJson()).words[0].memo).toBe('M');
    const { memo: _, ...noMemo } = snap.words[0];
    await s.applySnapshot({ ...snap, words: [{ ...noMemo, updatedAt: 2000 }] });
    const full = await s.withLong((await s.words())[0]);
    expect([full.drill, full.memo]).toEqual(['D', undefined]);
    const t = createStore(memoryBackend(), () => 1000);
    await t.importJson(await s.exportJson());
    expect((await t.withLong((await t.words())[0])).drill).toBe('D');
    await s.deleteWord(w.id);
    expect((await b.all('meta')).some((m) => String(m.key).startsWith('long:'))).toBe(false);
  });
  test('joining two saved copies keeps both memos', async () => {
    const { s } = mk();
    const a = (await s.saveWord({ lang: 'en', word: 'run', meaning: '달리다' })).word;
    const c = (await s.saveWord({ lang: 'en', word: 'runs', meaning: '운영하다' })).word;
    await s.updateWord({ ...a, memo: 'one' });
    await s.updateWord({ ...c, memo: 'two' });
    await s.mergeInto(a.id, c.id);
    expect((await s.withLong((await s.words()).find((x) => x.id === a.id))).memo).toBe('one\n\ntwo');
  });
});

describe('text bodies kept apart', () => {
  const mk = () => { const b = memoryBackend(); return { b, s: createStore(b, () => 1000) }; };
  const BODY = 'It rained all day. '.repeat(30);
  test('the row keeps its length and opening; the body is read back whole', async () => {
    const { b, s } = mk();
    const t = await s.saveText({ title: 'One', book: 'B', body: BODY });
    expect(t.body).toBe(BODY);
    const [raw] = await b.all('texts');
    expect(raw.body).toBeUndefined();
    expect([raw.len, raw.head]).toEqual([BODY.length, BODY.slice(0, HEAD)]);
    const [row] = await s.texts();
    expect(headOf(row)).toBe(BODY.slice(0, HEAD));
    expect(await s.body(row)).toBe(BODY);
    expect(readProgress({ pos: { [t.id]: BODY.length / 2 } }, row).pct).toBe(50);
    const snap = await s.snapshot();
    expect(snap.texts).toEqual([{ id: t.id, title: 'One', book: 'B', body: BODY, updatedAt: 1000 }]);
    expect(JSON.parse(await s.exportJson()).texts[0].body).toBe(BODY);
  });
  test('saving a row from the list changes its book and keeps its body', async () => {
    const { s } = mk();
    const t = await s.saveText({ title: 'One', book: 'B', body: BODY });
    const [row] = await s.texts();
    await s.saveText({ ...row, book: 'C' });
    expect((await s.texts())[0].book).toBe('C');
    expect(await s.body((await s.texts())[0])).toBe(BODY);
    expect((await s.snapshot()).texts[0]).toEqual({ id: t.id, title: 'One', book: 'C', body: BODY, updatedAt: 1000 });
  });
  test('a row whose body is gone is not sent or backed up, and a copy from elsewhere brings it back', async () => {
    const { b, s } = mk();
    const t = await s.saveText({ title: 'One', body: BODY });
    await b.delete('meta', 'body:' + t.id);
    const [row] = await s.texts();
    expect(await s.body(row)).toBeUndefined();
    await s.saveText({ ...row, title: '', book: 'C' });
    expect((await s.texts())[0]).toEqual({ id: t.id, title: BODY.slice(0, 30).trim(), book: 'C', len: BODY.length, head: BODY.slice(0, HEAD), updatedAt: 1000 });
    expect((await b.all('meta')).some((m) => String(m.key).startsWith('body:'))).toBe(false);
    expect((await s.snapshot()).texts).toEqual([]);
    expect(JSON.parse(await s.exportJson()).texts).toEqual([]);
    const there = { ...(await s.snapshot()), texts: [{ id: t.id, title: 'One', book: '', body: BODY, updatedAt: 1000 }] };
    const base = await s.snapshot();
    await s.applySnapshot(mergeDocs(base, there, 2000), base);
    expect(await s.body((await s.texts())[0])).toBe(BODY);
  });
  test('the row loses its body only once the body is stored', async () => {
    const b = memoryBackend();
    const full = { ...b, putMany: (st, vs) => (st === 'meta' ? Promise.reject(new Error('QuotaExceededError')) : b.putMany(st, vs)) };
    const s = createStore(full, () => 1000);
    await expect(s.saveText({ title: 'One', body: BODY })).rejects.toThrow('QuotaExceededError');
    expect(await b.all('texts')).toEqual([]);
    await b.put('texts', { id: 'old', title: 'Old', body: BODY, updatedAt: 5 });
    await expect(s.backend.putMany('texts', await s.texts())).rejects.toThrow('QuotaExceededError');
    expect(await b.all('texts')).toEqual([{ id: 'old', title: 'Old', body: BODY, updatedAt: 5 }]);
  });
  test('a row saved before 0.136.0 is read whole and moved without a new time', async () => {
    const { b, s } = mk();
    await b.put('texts', { id: 'old', title: 'Old', book: 'B', body: BODY, updatedAt: 5 });
    expect((await s.texts())[0].body).toBe(BODY);
    const before = await s.snapshot();
    await s.backend.putMany('texts', await s.texts());
    const [raw] = await b.all('texts');
    expect(raw.body).toBeUndefined();
    expect(raw.updatedAt).toBe(5);
    expect(sameDoc(await s.snapshot(), before)).toBe(true);
  });
  test('deleting a text deletes its body', async () => {
    const { b, s } = mk();
    const t = await s.saveText({ title: 'One', body: BODY });
    await s.deleteText(t.id);
    expect((await b.all('meta')).some((m) => String(m.key).startsWith('body:'))).toBe(false);
  });
  test('a text without its body from an older app beside this one does not replace the whole copy', () => {
    const D = (texts) => ({ v: 1, words: [], texts, log: {}, pos: {}, tomb: {}, dupok: [], sets: [] });
    const whole = { id: 'a', title: 'One', book: '', body: BODY, updatedAt: 10 };
    const bare = { id: 'a', title: 'One', book: 'C', len: BODY.length, head: 'x', updatedAt: 20 };
    for (const m of [mergeDocs(D([whole]), D([bare]), 30), mergeDocs(D([bare]), D([whole]), 30)]) expect(m.texts).toEqual([whole]);
  });
});

describe('notes search', () => {
  test('notes come back by word id, and only notes', async () => {
    const s = createStore(memoryBackend(), () => 1000);
    const a = (await s.saveWord({ lang: 'en', word: 'tide', meaning: '조수' })).word;
    const b = (await s.saveWord({ lang: 'en', word: 'ebb', meaning: '썰물' })).word;
    await s.updateWord({ ...a, memo: 'Moon pulls it' });
    await s.setMeta('img:en:tide', 'data:x');
    const n = await s.notes();
    expect([...n]).toEqual([[a.id, 'Moon pulls it']]);
    expect(n.has(b.id)).toBe(false);
  });
});

describe('saved words keep their own capitals', () => {
  const en = (word, surface, more = {}) => ({ lang: 'en', word, surface, meaning: 'm', ...more });
  test('a name met in the middle of a sentence keeps its capital', () => {
    expect(shownWord(en('aud', 'Aud', { sentence: 'Glasses were brought out, and Aud filled them all.' }))).toBe('Aud');
    expect(shownWord(en('hrafnsvik', 'Hrafnsvik', { sentence: 'We reached the village of Hrafnsvik at dusk.' }))).toBe('Hrafnsvik');
  });
  test('a capital that only starts the sentence is dropped', () => {
    expect(shownWord(en('peer review', 'Peer review', { kind: 'ref', sentence: 'Peer review?” she said.' }))).toBe('peer review');
    expect(shownWord(en('hearth', 'Hearth', { sentence: '“Hearth and home,” he said. Hearth fires burned.' }))).toBe('hearth');
  });
  test('another sentence of the same word can show it is a name', () => {
    expect(shownWord(en('finn', 'Finn', { sentence: 'Finn ran.', sentences: [{ text: 'Finn ran.' }, { text: 'Aud, Aslaug, and Finn fell into step.' }] }))).toBe('Finn');
  });
  test('capitals inside the word, a name type, or a word typed in by hand are kept', () => {
    expect(shownWord(en('mphil', 'MPhil', { kind: 'ref', sentence: 'MPhil students wrote.' }))).toBe('MPhil');
    expect(shownWord(en('krystjan', 'Krystjan', { kind: 'ref', rtype: 'Person', sentence: 'Krystjan nodded.' }))).toBe('Krystjan');
    expect(shownWord(en('toscakaka', 'Toscakaka', { kind: 'ref' }))).toBe('Toscakaka');
    expect(shownWord(en('lord', 'Lord', { sentence: 'Lord, help us.', cased: true }))).toBe('Lord');
  });
  test('a word saved under its base form or written in lower case is shown as saved', () => {
    expect(shownWord(en('lord', 'lords', { sentence: 'The lords came.' }))).toBe('lord');
    expect(shownWord(en('hon', 'Hons', { kind: 'ref', rtype: 'Person', sentence: 'a BSc Hons degree' }))).toBe('hon');
    expect(shownWord({ lang: 'ko', word: '사과', surface: '사과', meaning: 'apple' })).toBe('사과');
    expect(shownWord(en('apple', '', {}))).toBe('apple');
  });
  test('a word standing alone on its line keeps its capital, a longer line starting with it does not', () => {
    expect(shownWord(en('hons', 'Hons', { kind: 'ref', sentence: 'Hons.' }))).toBe('Hons');
    expect(shownWord(en('peer review', 'Peer review', { kind: 'ref', sentence: 'Peer review?”' }))).toBe('peer review');
    expect(shownWord(en('hearth', 'Hearth', { sentence: 'Hearth fires burned.' }))).toBe('hearth');
  });
  test('a saved sentence is shown as written', () => {
    expect(shownWord(en('i suppose so.', 'I suppose so.', { kind: 'sent' }))).toBe('I suppose so.');
  });
  test('exports and quiz answers use the capitals', () => {
    const w = en('aslaug', 'Aslaug', { kind: 'ref', rtype: 'Person', sentence: 'Mord and Aslaug came.' });
    expect(toCsv([w]).split('\r\n')[1].startsWith('Aslaug,')).toBe(true);
    expect(toAnkiTsv([w]).startsWith('Aslaug\t')).toBe(true);
    const q = buildQuestion(w, [w, en('bread', 'bread'), en('cake', 'cake'), en('tea', 'tea')], 'def2word', () => 0.5);
    expect(q.answer).toBe('Aslaug');
    expect(q.options).toContain('Aslaug');
    expect(isCorrect(q, 'aslaug')).toBe(true);
  });
});

describe('phrases in their dictionary form', () => {
  const { phraseForms, verbHead } = require('../src/lemma.js');
  const { phraseCloze } = require('../src/quiz.js');
  const { phraseBase, lookupPhrase } = require('../src/dict.js');
  const wikt = (obj) => async (url) => (String(url).includes('wiktionary') ? { ok: true, json: async () => obj } : { ok: false });
  const down = async () => { throw new Error('offline'); };
  test('the spellings to look up include the base form, with slots for the words that change', () => {
    expect(phraseForms('snuffed out')).toContain('snuff out');
    expect(phraseForms('had taken the liberty of').slice(0, 1)).toEqual(['take the liberty of']);
    expect(phraseForms('had taken the liberty of')).toContain('take the liberty');
    expect(phraseForms('left to his own devices')).toContain("leave to one's own devices");
    expect(phraseForms('cutting an impressive figure')).toContain('cut a figure');
    expect(phraseForms('make ourselves scarce')).toContain('make oneself scarce');
    expect(phraseForms('polished it off')).toContain('polish something off');
    expect(phraseForms('on my doorstep')).toContain("on someone's doorstep");
    expect(phraseForms('word')).toEqual([]);
    expect(verbHead('fell into step')).toBe('fell');
    expect(verbHead('the big dog')).toBe('');
  });
  test('Wiktionary decides the form, and a redirect gives the entry it points to', async () => {
    const r = await phraseBase('left to his own devices', wikt({ query: { redirects: [{ from: "leave to one's own devices", to: 'leave someone to their own devices' }], pages: { 1: { title: 'leave someone to their own devices' } } } }));
    expect(r).toEqual({ base: 'leave someone to their own devices', sure: true });
    expect(await phraseBase('snuffed out', wikt({ query: { pages: { 1: { title: 'snuff out' } } } }))).toEqual({ base: 'snuff out', sure: true });
  });
  test('a phrase Wiktionary does not have keeps its words, with only a known verb put into its base form', async () => {
    expect(await phraseBase('fell into step', wikt({ query: { pages: { '-1': { title: 'fall into step', missing: '' }, 2: { title: 'fall' } } } }))).toEqual({ base: 'fall into step', sure: false });
    expect(await phraseBase('the big dog', wikt({ query: { pages: {} } }))).toEqual({ base: '', sure: false });
  });
  test('without a connection only an irregular verb is put into its base form', async () => {
    expect(await phraseBase('fell into step', down)).toEqual({ base: 'fall into step', sure: false });
    expect(await phraseBase('snuffed out', down)).toEqual({ base: '', sure: false });
  });
  test('looking a phrase up gives its dictionary form with the Korean meaning', async () => {
    const f = async (url) => (String(url).includes('wiktionary')
      ? { ok: true, json: async () => ({ query: { pages: { 1: { title: 'snuff out' } } } }) }
      : { ok: true, json: async () => [[['끄다', 'snuffed out']]] });
    const r = await lookupPhrase('snuffed out', f);
    expect(r.lemma).toBe('snuff out');
    expect(r.ko.text).toBe('끄다');
  });
  test('a sentence blank finds the phrase in the form it was read', () => {
    expect(phraseCloze('The candle was snuffed out.', 'snuff out')).toMatchObject({ text: 'The candle was _____ _____.', answer: 'snuffed out', fill: 'snuffed out' });
    expect(phraseCloze('We polished it off in an hour.', 'polish off')).toMatchObject({ text: 'We _____ it _____ in an hour.', answer: 'polished it off', fill: 'polished … off' });
    expect(phraseCloze('He was cutting an impressive figure.', 'cut a figure').text).toBe('He was _____ _____ impressive _____.');
    expect(phraseCloze('We should make ourselves scarce.', 'make oneself scarce').answer).toBe('make ourselves scarce');
    expect(phraseCloze('They fell into step behind us.', 'fall into step').answer).toBe('fell into step');
    expect(phraseCloze('He was left to his own devices.', 'leave someone to their own devices').text).toBe('He was _____ _____ his _____ _____.');
    expect(phraseCloze('He never got round to it.', 'get round to').answer).toBe('got round to');
  });
  test('a sentence without the phrase gets no blank', () => {
    expect(phraseCloze('We will see it off.', 'come off')).toBeNull();
    expect(phraseCloze('A Rundown of events.', 'run down')).toBeNull();
  });
  test('a saved phrase can be asked as a blank in its sentence', () => {
    const card = { lang: 'en', word: 'fall into step', surface: 'fell into step', meaning: '보조를 맞추다', sentences: [{ text: 'She falls into step with him.' }] };
    expect(availableTypes(card, [card])).toEqual(['cloze', 'typing']);
  });
});

describe('how to make each sound', () => {
  const { VOWELS, CONSONANTS, PAIRS, TIPS, tipLines, missNote } = require('../src/sounds.js');
  test('every sound in the table has the steps, the usual slip and example words', () => {
    for (const s of [...VOWELS, ...CONSONANTS, 'l']) {
      const t = TIPS[s];
      expect(t && t.how.length >= 2 && t.slip && t.ex.split(', ').length >= 3).toBe(true);
      for (const line of [...t.how, t.slip]) expect(line.endsWith('.')).toBe(true);
    }
  });
  test('the sheet shows the steps, the slip and the examples', () => {
    expect(tipLines('θ')).toHaveLength(3);
    expect(tipLines('θ')[1].startsWith('자주 하는 실수: ')).toBe(true);
    expect(tipLines('zz')).toEqual([]);
  });
  test('after a wrong pick the note tells the pair apart, or says how to make the missed sound', () => {
    for (const p of PAIRS) expect(missNote(p.a, p.b)).toBe(p.diff);
    expect(missNote('ɛ', 'æ')).toBe(PAIRS[0].diff);
    expect(missNote('ŋ', 'ʃ')).toBe(TIPS['ŋ'].how.join(' '));
    expect(missNote('', '')).toBe('');
  });
});

describe('reading progress', () => {
  const t = { id: 'a', body: 'x'.repeat(1000) };
  test('a text read to the end shows 100% and counts as read, wherever its top line was', () => {
    expect(readProgress({ pos: { a: 830 }, done: { a: true } }, t)).toEqual({ pct: 100, state: 'done' });
    expect(readProgress({ pos: {}, done: { a: true } }, t)).toEqual({ pct: 100, state: 'done' });
  });
  test('the percent follows the last line seen; without a mark it never says read', () => {
    expect(readProgress({ pos: { a: 300 }, seen: { a: 700 } }, t)).toEqual({ pct: 70, state: 'reading' });
    expect(readProgress({ pos: { a: 960 }, seen: { a: 1000 } }, t)).toEqual({ pct: 99, state: 'reading' });
    expect(readProgress({ pos: { a: 960 } }, t)).toEqual({ pct: 96, state: 'reading' });
    expect(readProgress({ pos: { a: 500 } }, t)).toEqual({ pct: 50, state: 'reading' });
    expect(readProgress({ pos: {} }, t)).toEqual({ pct: 0, state: 'new' });
  });
});

describe('chapter order in a book', () => {
  test('one label and a number says the order', () => {
    expect(numberedTitles(['CHAPTER 2', 'CHAPTER 10', 'CHAPTER 1'])).toBe(true);
    expect(numberedTitles(['Chapter 1: The Storm', 'Chapter 2: After'])).toBe(true);
    expect(numberedTitles(['1', '2.', '10'])).toBe(true);
  });
  test('dates, names and mixed labels do not', () => {
    expect(numberedTitles(['4th December', '17th December', '30th January', '3rd February'])).toBe(false);
    expect(numberedTitles(['CHAPTER 1', 'CHAPTER 2', 'Acknowledgments'])).toBe(false);
    expect(numberedTitles(['Part 1', 'Chapter 2'])).toBe(false);
    expect(numberedTitles(['CHAPTER 1'])).toBe(false);
  });
});

describe('next chapter', () => {
  const at = (n) => (1797480000000 + n * 1000).toString(36) + 'ab';
  test('dated chapters follow the order they were added, not the first number', () => {
    const t = [['3rd February', 3], ['4th December', 0], ['13th February', 4], ['30th January', 2], ['17th December', 1], ['Acknowledgments', 5]].map(([title, n]) => ({ id: at(n), title }));
    expect(chapterOrder(t).map((x) => x.title)).toEqual(['4th December', '17th December', '30th January', '3rd February', '13th February', 'Acknowledgments']);
  });
  test('numbered chapters follow their numbers, wherever they were added', () => {
    const t = [['CHAPTER 10', 0], ['CHAPTER 2', 1], ['CHAPTER 1', 2]].map(([title, n]) => ({ id: at(n), title }));
    expect(chapterOrder(t).map((x) => x.title)).toEqual(['CHAPTER 1', 'CHAPTER 2', 'CHAPTER 10']);
  });
});

describe('read chapters in the list', () => {
  const t = ['A', 'B', 'C', 'D', 'E'].map((title) => ({ id: title, title, body: 'x'.repeat(100) }));
  test('read ones go to the bottom, both parts keep their order', () => {
    const rd = { done: { B: 1, D: 1 }, pos: { C: 40 } };
    expect(readLast(rd, t).map((x) => x.title)).toEqual(['A', 'C', 'E', 'B', 'D']);
  });
  test('only a mark counts as read, not a place near the end', () => {
    expect(readLast({ pos: { A: 99 }, seen: { A: 100 } }, t).map((x) => x.title)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(readLast({ pos: { A: 99 }, done: { A: 5 } }, t).map((x) => x.title)).toEqual(['B', 'C', 'D', 'E', 'A']);
  });
  test('Not finished shows new and half-read texts, not read ones', () => {
    const rd = { done: { B: 1, D: 1 }, pos: { C: 40 } };
    expect(t.filter((x) => shownBy(rd, x, 'notdone')).map((x) => x.title)).toEqual(['A', 'C', 'E']);
    expect(t.filter((x) => shownBy(rd, x, 'all')).length).toBe(5);
    expect(t.filter((x) => shownBy(rd, x, 'done')).map((x) => x.title)).toEqual(['B', 'D']);
    expect(t.filter((x) => shownBy(rd, x, 'reading')).map((x) => x.title)).toEqual(['C']);
    expect(t.filter((x) => shownBy(rd, x, 'new')).map((x) => x.title)).toEqual(['A', 'E']);
  });
  test('the chapters either side of one, in reading order, only within its book', () => {
    const b = [['c3', 'Chapter 3'], ['c1', 'Chapter 1'], ['c2', 'Chapter 2']].map(([id, title]) => ({ id, title, book: 'X', body: '' }));
    const all = [...b, { id: 'o', title: 'Other', book: 'Y', body: '' }, { id: 'n', title: 'Loose', book: '', body: '' }];
    const at = (id) => { const r = nearChapters(all, all.find((x) => x.id === id)); return [r.prev && r.prev.id, r.next && r.next.id]; };
    expect(at('c2')).toEqual(['c1', 'c3']);
    expect(at('c1')).toEqual([null, 'c2']);
    expect(at('c3')).toEqual(['c2', null]);
    expect(at('o')).toEqual([null, null]);
    expect(at('n')).toEqual([null, null]);
  });
  test('nothing read leaves the order alone', () => {
    expect(readLast({}, t.slice().reverse()).map((x) => x.title)).toEqual(['E', 'D', 'C', 'B', 'A']);
  });
});

describe('the title of a new chapter', () => {
  test('a heading on the first line is taken off the text', () => {
    expect(splitTitle('Chapter 13\n\nThe night was cold.')).toEqual({ title: 'Chapter 13', body: 'The night was cold.' });
    expect(splitTitle('\n4th December\r\nThe ice held.\n\nMore.')).toEqual({ title: '4th December', body: 'The ice held.\n\nMore.' });
    expect(splitTitle('The Rise of Quiet Cities\nBy noon they were empty.').title).toBe('The Rise of Quiet Cities');
  });
  test('a first line of the text itself stays', () => {
    for (const s of ['“Run,” she said\nHe ran.', 'The road was empty.\nHe ran.', 'She stopped—\nHe ran.', 'and then, at last,\nHe ran.',
      'The keeper walked along the narrow\nshingle path.', `${'x'.repeat(61)}\nHe ran.`, 'Chapter 13', 'Chapter 13\n\n']) expect(splitTitle(s)).toBeNull();
  });
  test('the number after the last chapter', () => {
    const book = (...titles) => titles.map((title, i) => ({ id: (1.7e12 + i).toString(36), title, book: 'X' }));
    expect(nextTitle(book('CHAPTER 2', 'CHAPTER 10', 'CHAPTER 9'), 'X')).toBe('CHAPTER 11');
    expect(nextTitle(book('Prologue', 'Chapter 1'), 'X')).toBe('Chapter 2');
    expect(nextTitle(book('7'), 'X')).toBe('8');
    for (const t of ['4th December', 'Chapter 2: After', '2026', 'Epilogue']) expect(nextTitle(book(t), 'X')).toBe('');
    expect(nextTitle(book('Chapter 1'), 'Y')).toBe('');
    expect(nextTitle(book('Chapter 1'), '')).toBe('');
  });
});

describe('read marks put on by switching tabs', () => {
  const long = { id: 'L', title: 'L', body: 'x'.repeat(5000), updatedAt: 1 };
  const short = { id: 'S', title: 'S', body: 'x'.repeat(800) };
  const end = { id: 'E', title: 'E', body: 'x'.repeat(5000) };
  test('a mark without a last line seen is lifted when more than a phone screen is left; one-screen texts and the end stay', () => {
    const near = { id: 'R', title: 'R', body: 'x'.repeat(5000) };
    const fits = { id: 'F', title: 'F', body: 'x'.repeat(1500) };
    const rd = { pos: { L: 2000, S: 0, E: 4000, N: 0, R: 4400, F: 0 }, at: { N: 1797000900000 }, done: { L: true, S: true, E: true, N: 1797000000000, R: 1797000000000, F: true } };
    expect(wrongReads(rd, [long, short, end, { id: 'N', title: 'N', body: 'x'.repeat(5000) }, near, fits])).toEqual(['L', 'E', 'N']);
  });
  test('a timed mark left where it was made stays, however much a screen held', () => {
    const rd = { pos: { L: 3900 }, at: { L: 1797000000005 }, done: { L: 1797000000000 } };
    expect(wrongReads(rd, [long])).toEqual([]);
    expect(wrongReads({ ...rd, at: { L: 1797000060000 } }, [long])).toEqual(['L']);
  });
  test('a mark made with the last line seen is never lifted', () => {
    expect(wrongReads({ pos: { L: 0 }, seen: { L: 5000 }, done: { L: 1797000000000 } }, [long])).toEqual([]);
    expect(wrongReads({ pos: { L: 0 }, seen: { L: 0 }, done: { L: 1797000000000 } }, [long])).toEqual([]);
  });
  test('the last line seen survives a backup round trip', async () => {
    const a = createStore(memoryBackend(), () => 1000);
    await a.saveText(long);
    await a.setMeta('reading', { open: null, pos: { L: 2000 }, at: { L: 5 }, done: { L: 9 }, undone: {}, seen: { L: 5000 } });
    const b = createStore(memoryBackend(), () => 1000);
    await b.applySnapshot(await a.snapshot());
    const rd = await b.getMeta('reading');
    expect([rd.seen.L, rd.done.L]).toEqual([5000, 9]);
    expect(wrongReads(rd, [long])).toEqual([]);
  });
  test('sync: the later of marking and unmarking wins, and an old mark loses to any unmarking', async () => {
    const { mergeDocs } = await import('../src/sync.js');
    const doc = (pos) => ({ words: [], texts: [long], log: {}, pos, tomb: {}, dupok: [] });
    expect(mergeDocs(doc({ L: { p: 2000, t: 5, u: 100 } }), doc({ L: { p: 2000, t: 4, d: 1 } })).pos.L).toEqual({ p: 2000, t: 5, u: 100 });
    expect(mergeDocs(doc({ L: { p: 2000, t: 5, u: 100 } }), doc({ L: { p: 4990, t: 9, d: 200 } })).pos.L).toEqual({ p: 4990, t: 9, d: 200, u: 100 });
    expect(mergeDocs(doc({ L: { p: 10, t: 5, d: 1 } }), doc({ L: { p: 20, t: 9 } })).pos.L).toEqual({ p: 20, t: 9, d: 1 });
  });
  test('a lifted mark and a new mark survive a backup round trip', async () => {
    const a = createStore(memoryBackend(), () => 1000);
    await a.saveText(long);
    await a.setMeta('reading', { open: null, pos: { L: 2000 }, at: { L: 5 }, done: {}, undone: { L: 100 } });
    const b = createStore(memoryBackend(), () => 1000);
    await b.applySnapshot(await a.snapshot());
    const rd = await b.getMeta('reading');
    expect([rd.done.L, rd.undone.L]).toEqual([undefined, 100]);
    expect(readProgress(rd, long).pct).toBe(40);
  });
});

import { recordings, recordingList } from '../src/dict.js';
import { pickRecording, recAccent } from '../src/speech.js';
describe('recordings of a word', () => {
  const rec = (ipa, accent) => ({ ipa, url: `https://x/read-${accent}.mp3` });
  test('the list keeps each recording once, with its pronunciation, and fixes a bare address', () => {
    const json = [{ phonetic: '/rɛd/', phonetics: [{ text: '/ɹiːd/', audio: '//x/read-us.mp3' }, { text: '', audio: '' }, { audio: 'https://x/read-uk.mp3' }] }, { phonetics: [{ text: '/ɹiːd/', audio: '//x/read-us.mp3' }] }];
    expect(recordingList(json)).toEqual([{ ipa: '/ɹiːd/', url: 'https://x/read-us.mp3' }, { ipa: '/rɛd/', url: 'https://x/read-uk.mp3' }]);
    expect(recordingList({ title: 'No Definitions Found' })).toEqual([]);
  });
  test('the accent comes from the end of the file name', () => {
    expect([recAccent('https://x/read-uk.mp3'), recAccent('https://x/read-us.ogg'), recAccent('https://x/read-au.mp3'), recAccent('https://x/read.mp3')]).toEqual(['UK', 'US', 'AU', '']);
  });
  test('one saying the saved pronunciation wins, in the accent picked when there are two', () => {
    const list = [rec('/ɹiːd/', 'uk'), rec('/rɛd/', 'us'), rec('/riːd/', 'us')];
    expect(pickRecording(list, { ipa: 'riːd', accent: 'US' })).toBe('https://x/read-us.mp3');
    expect(pickRecording([rec('/ɹiːd/', 'uk'), rec('/rɛd/', 'us')], { ipa: '/riːd/', accent: 'US' })).toBe('https://x/read-uk.mp3');
    expect(pickRecording([rec('/ɡəʊ/', 'uk')], { ipa: '/gəʊ/', accent: 'US' })).toBe('https://x/read-uk.mp3');
  });
  test('a word said two ways plays nothing unless one matches; another accent only plays nothing', () => {
    expect(pickRecording([rec('/riːd/', 'us'), rec('/rɛd/', 'us')], { ipa: '/rɛːd/', accent: 'US' })).toBe('');
    expect(pickRecording([rec('/riːd/', 'us'), rec('/rɛd/', 'us')], { accent: 'US' })).toBe('');
    expect(pickRecording([rec('/kæt/', 'uk')], { ipa: '/kat/', accent: 'US' })).toBe('');
    expect(pickRecording([rec('/kæt/', 'us')], { ipa: '/kat/', accent: 'US' })).toBe('https://x/read-us.mp3');
    expect(pickRecording([rec('/kæt/', 'us')], { accent: 'UK' })).toBe('');
    expect(pickRecording([], { ipa: '/kæt/' })).toBe('');
  });
  test('when the saved pronunciation matches none and the recordings disagree, the accent picked is not trusted', () => {
    const record = [{ ipa: '/ˈɹɛkɚd/', url: 'https://x/record-us.mp3' }, { ipa: '/ɹɪˈkɔːd/', url: 'https://x/record-uk.mp3' }];
    expect(pickRecording(record, { ipa: '/ˈrɛkərd/', accent: 'US' })).toBe('');
    expect(pickRecording(record, { accent: 'US' })).toBe('https://x/record-us.mp3');
  });
  test('an ogg file is skipped where it cannot play', () => {
    expect(pickRecording([{ ipa: '/kæt/', url: 'https://x/cat-us.ogg' }], { ipa: '/kæt/', ogg: false })).toBe('');
  });
  test('a word the dictionary does not have is an empty list; a failed fetch is no answer', async () => {
    const nf = async () => ({ ok: false, status: 404, json: async () => ({}) });
    expect(await recordings('zzzq', nf)).toEqual([]);
    expect(await recordings('cat', async () => { throw new Error('x'); })).toBeNull();
    expect(await recordings('two words', nf)).toEqual([]);
  });
});

describe('looking up a word as it is spelled', () => {
  const entry = (word, pos) => [{ word, phonetics: [], meanings: [{ partOfSpeech: pos, definitions: [{ definition: `${word} sense` }] }] }];
  const has = (words) => async (url) => { const w = decodeURIComponent(url.split('/').pop()); return words.includes(w) ? { ok: true, json: async () => entry(w, 'verb') } : { ok: false, status: 404, json: async () => ({}) }; };
  test('as spelled, the base form is not tried', async () => {
    const r = await lookupEnglish('polished', has(['polished', 'polish']), { google: false, exact: true, dict: false });
    expect([r.lemma, r.forms]).toEqual(['polished', ['polished']]);
    expect((await lookupEnglish('polishes', has(['polish']), { google: false, exact: true, dict: false })).ok).toBe(false);
  });
  test('otherwise the spellings the dictionary has come back, for the sheet to offer', async () => {
    const r = await lookupEnglish('polished', has(['polished', 'polish']), { google: false, dict: false });
    expect(r.forms).toEqual(expect.arrayContaining(['polished', 'polish']));
    expect(r.forms.every((f) => ['polished', 'polish'].includes(f))).toBe(true);
  });
});

import { bookKey, bookAliases } from '../src/store.js';
import { reviewState } from '../src/srs.js';
describe('book names', () => {
  test('names that differ only in quote marks or spaces are one book', () => {
    expect(bookKey('Emily Wilde’s')).toBe(bookKey("Emily Wilde's"));
    expect(bookKey('  The  Last Party ')).toBe('The Last Party');
    expect(bookKey('the last party')).not.toBe(bookKey('The Last Party'));
  });
  test('each other spelling goes to the one used most, or to plain quotes when even', () => {
    const many = [...Array(5).fill("Emily Wilde's"), 'Emily Wilde’s', 'Emily Wilde’s', 'The Last Party', '', null];
    expect([...bookAliases(many)]).toEqual([['Emily Wilde’s', "Emily Wilde's"]]);
    expect([...bookAliases(['A’s', 'A’s', 'A’s', "A's"])]).toEqual([["A's", 'A’s']]);
    expect([...bookAliases(['A’s', "A's"])]).toEqual([['A’s', "A's"]]);
    expect(bookAliases(['One', 'Two']).size).toBe(0);
  });
});
describe('review state of a saved item', () => {
  const now = 1797900000000;
  const card = (srs, extra = {}) => ({ word: 'x', srs: { ease: 2.5, interval: 0, reps: 0, lapses: 0, due: now - 1, ...srs }, ...extra });
  test('never shown, due again, or waiting', () => {
    expect(reviewState(card({}), now)).toBe('new');
    expect(reviewState(card({ reps: 2, due: now - 5 }), now)).toBe('due');
    expect(reviewState(card({ reps: 2, due: now + 5 }), now)).toBe('later');
  });
  test('a card missed once is not new again', () => {
    expect(reviewState(card({ reps: 0, lapses: 1, due: now + 5 }), now)).toBe('later');
  });
  test('sentences count; ones to look up and topics left out of review do not', () => {
    expect(reviewState(card({}, { kind: 'sent', surface: 'A b.' }), now)).toBe('new');
    expect(reviewState(card({}, { pending: true }), now)).toBe('');
    expect(reviewState(card({}, { kind: 'ref' }), now)).toBe('');
    expect(reviewState(card({}, { kind: 'ref', review: true }), now)).toBe('new');
    expect(reviewState({ word: 'x' }, now)).toBe('');
  });
});
import { stageOf, KNOWN_DAYS } from '../src/srs.js';
import { locate, contextAround } from '../src/text.js';
describe('stage of a saved item', () => {
  const srs = (o = {}) => ({ ease: 2.5, interval: 0, reps: 0, lapses: 0, due: 0, ...o });
  test('to do: a meaning to pick, a sentence with no explanation or one it no longer covers', () => {
    expect(stageOf({ word: 'x', pending: true, srs: srs() }, false)).toBe('todo');
    expect(stageOf({ kind: 'sent', surface: 'A b.', srs: srs() }, false)).toBe('todo');
    expect(stageOf({ kind: 'sent', surface: 'A b.', drillStale: true, srs: srs({ reps: 3, interval: 40 }) }, true)).toBe('todo');
    expect(stageOf({ kind: 'sent', surface: 'A b.', srs: srs() }, true)).toBe('learning');
  });
  test('known from three weeks between reviews', () => {
    expect(stageOf({ word: 'x', srs: srs({ reps: 4, interval: KNOWN_DAYS }) }, false)).toBe('known');
    expect(stageOf({ word: 'x', srs: srs({ reps: 4, interval: KNOWN_DAYS - 1 }) }, false)).toBe('learning');
    expect(stageOf({ kind: 'sent', surface: 'A b.', srs: srs({ reps: 3, interval: 30 }) }, true)).toBe('known');
  });
  test('a topic kept out of review is never known', () => {
    expect(stageOf({ kind: 'ref', review: false, srs: srs({ reps: 4, interval: 60 }) }, false)).toBe('learning');
    expect(stageOf({ word: 'x' }, false)).toBe('learning');
  });
});
describe('finding a saved item in its text', () => {
  const body = 'He ran.\n\nThe officer   snapped his gum, which was rude. She sniffed. Then the officer left.';
  test('a sentence saved with its spaces joined', () => {
    const at = locate(body, 'The officer snapped his gum, which was rude.');
    expect(body.slice(at.index, at.index + at.length)).toBe('The officer   snapped his gum, which was rude.');
  });
  test('a word inside its sentence, not an earlier one', () => {
    const at = locate(body, 'Then the officer left.', 'officer');
    expect(at.index).toBe(body.lastIndexOf('officer'));
    const sn = locate(body, 'She sniffed.', 'Sniffed');
    expect(body.slice(sn.index, sn.index + sn.length)).toBe('sniffed');
    expect(sn.exact).toBe(true);
  });
  test('a word saved in another form than its sentence has: the sentence, marked as not the word', () => {
    const at = locate(body, 'He ran.', 'run');
    expect(body.slice(at.index, at.index + at.length)).toBe('He ran.');
    expect(at.exact).toBe(false);
  });
  test('not in this text', () => {
    expect(locate(body, 'Nobody came.')).toBe(null);
    expect(locate(body, '', 'zebra')).toBe(null);
    expect(locate(body, '', 'gum').index).toBe(body.indexOf('gum'));
  });
  test('the words around a sentence, cut at sentence ends', () => {
    const t = 'One. Two two. Three three three. Four. Five.';
    const s = t.indexOf('Three'), e = s + 'Three three three.'.length;
    expect(contextAround(t, s, e, 6, 2)).toBe('Two two. Three three three. Four.');
    expect(contextAround(t, 0, 4, 600, 0)).toBe('One.');
  });
});

describe('an answer that did not reach its end', () => {
  const enc = new TextEncoder();
  const sse = (chunks) => async () => { let i = 0; return { ok: true, status: 200, body: { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true }), cancel: async () => {} }) } }; };
  const part = (t, fin) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] }, ...(fin ? { finishReason: fin } : {}) }] })}\n\n`;
  test('one that finished says so', async () => {
    expect(await geminiStream({ key: 'K' }, 'x', () => {}, sse([part('A'), part('B', 'STOP')]))).toEqual({ text: 'AB', cut: '' });
  });
  test('one stopped at the length limit is marked', async () => {
    expect(await geminiStream({ key: 'K' }, 'x', () => {}, sse([part('A'), part('B', 'MAX_TOKENS')]))).toEqual({ text: 'AB', cut: 'MAX_TOKENS' });
  });
  test('one whose stream ended with no finish is marked', async () => {
    expect(await geminiStream({ key: 'K' }, 'x', () => {}, sse([part('A'), part('B')]))).toEqual({ text: 'AB', cut: 'none' });
  });
  test('the backup AI: out of room is marked, a finished one is not', async () => {
    const groq = (fin) => async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'half' }, finish_reason: fin }] }) });
    expect(await geminiStream({ backupKey: 'G' }, 'x', () => {}, groq('length'))).toEqual({ text: 'half', cut: 'length' });
    expect(await geminiStream({ backupKey: 'G' }, 'x', () => {}, groq('stop'))).toEqual({ text: 'half', cut: '' });
  });
});
describe('other answers kept with a sentence', () => {
  const mk = () => { const b = memoryBackend(); return { b, s: createStore(b, () => 1000) }; };
  const sent = async (s) => (await s.saveWord({ lang: 'en', word: 'It rained all day.', surface: 'It rained all day.', meaning: '', ref: { sent: true } })).word;
  const A = (at, mode = 'explain', text = 'answer ' + at) => ({ mode, q: '', text, at });
  test('kept apart like an explanation, read back whole, and an empty list clears them', async () => {
    const { b, s } = mk();
    const w = await sent(s);
    await s.updateWord({ ...w, answers: [A(1), A(2, 'translate')] });
    const [raw] = await b.all('words');
    expect(raw.answers).toBeUndefined();
    expect(hasLong(raw, 'answers')).toBe(true);
    expect((await s.withLong(raw)).answers.map((a) => a.mode)).toEqual(['explain', 'translate']);
    await s.updateWord({ ...(await s.words())[0], note: 'why?' });
    expect((await s.withLong((await s.words())[0])).answers.length).toBe(2);
    await s.updateWord({ ...(await s.words())[0], answers: [] });
    expect(hasLong((await s.words())[0], 'answers')).toBe(false);
    expect((await s.withLong((await s.words())[0])).answers).toBeUndefined();
  });
  test('sync and backups carry them', async () => {
    const { s } = mk();
    const w = await sent(s);
    await s.updateWord({ ...w, answers: [A(1)] });
    expect((await s.snapshot()).words[0].answers).toEqual([A(1)]);
    const t = createStore(memoryBackend(), () => 1000);
    await t.importJson(await s.exportJson());
    expect((await t.withLong((await t.words())[0])).answers).toEqual([A(1)]);
  });
  test('two devices each adding one keep both, in the order asked', () => {
    const W = (updatedAt, extra) => ({ id: 'x', key: 'en:s', word: 's', kind: 'sent', meaning: '', createdAt: 1, updatedAt, sentences: [], ...extra });
    const D = (w) => ({ v: 1, words: [w], texts: [], log: {}, pos: {}, tomb: {} });
    const a = D(W(10, { answers: [A(1), A(5)] }));
    const b = D(W(20, { answers: [A(1), A(3)] }));
    for (const m of [mergeDocs(a, b, 100), mergeDocs(b, a, 100)]) expect(m.words[0].answers.map((x) => x.at)).toEqual([1, 3, 5]);
  });
  test('one deleted on one device does not come back from the other', () => {
    const W = (updatedAt, extra) => ({ id: 'x', key: 'en:s', word: 's', kind: 'sent', meaning: '', createdAt: 1, updatedAt, sentences: [], ...extra });
    const D = (w) => ({ v: 1, words: [w], texts: [], log: {}, pos: {}, tomb: {} });
    const here = D(W(30, { answers: [A(3)], ansGone: [1] }));
    const there = D(W(20, { answers: [A(1), A(3), A(4)] }));
    for (const m of [mergeDocs(here, there, 100), mergeDocs(there, here, 100)]) {
      expect(m.words[0].answers.map((x) => x.at)).toEqual([3, 4]);
      expect(m.words[0].ansGone).toEqual([1]);
    }
    const older = D(W(40, { answers: [A(1), A(3)] }));
    expect(mergeDocs(here, older, 100).words[0].answers.map((x) => x.at)).toEqual([3]);
  });
  test('joining two saved copies keeps the answers of both', async () => {
    const { s } = mk();
    const a = (await s.saveWord({ lang: 'en', word: 'run', meaning: '달리다' })).word;
    const c = (await s.saveWord({ lang: 'en', word: 'runs', meaning: '달리다' })).word;
    await s.updateWord({ ...a, answers: [A(1)] });
    await s.updateWord({ ...c, answers: [A(2)] });
    const m = await s.mergeInto(a.id, c.id);
    expect((await s.withLong(m)).answers.map((x) => x.at)).toEqual([1, 2]);
  });
});

test('a small word of a saved phrase is matched only as itself; other words in their forms', () => {
  expect(formOf('It', 'it')).toBe(true);
  expect(formOf('its', 'it')).toBe(false);
  expect(formOf('only', 'on')).toBe(false);
  expect(formOf('outer', 'out')).toBe(false);
  expect(formOf('looked', 'look')).toBe(true);
  expect(formOf('necks', 'neck')).toBe(true);
});

test('a word that only looks like a form of a saved one is not marked', () => {
  for (const [raw, saved] of [['early', 'ear'], ['number', 'numb'], ['quicker', 'quick'], ['quickly', 'quick'], ['interest', 'inter'], ["mother's", 'moth'], ['news', 'new'], ['seed', 'see'], ['hated', 'hat'], ['caring', 'car'], ['hoping', 'hop']]) {
    expect([raw, saved, formOf(raw, saved)]).toEqual([raw, saved, false]);
  }
  for (const [raw, saved] of [['Early', 'early'], ['hated', 'hate'], ['hopping', 'hop'], ['used', 'use'], ['died', 'die'], ['went', 'go'], ['agreed', 'agree'], ['boxed', 'box'], ['played', 'play'], ["dog's", 'dog'], ["teacher's", 'teacher'], ['countries', 'country'], ['interested', 'interest']]) {
    expect([raw, saved, formOf(raw, saved)]).toEqual([raw, saved, true]);
  }
});

test('a tapped word opens the saved word it is, not one it only looks like', () => {
  const w = (word, surface = word) => ({ id: word, lang: 'en', word, surface });
  expect(savedFor('early', [w('ear')])).toBeNull();
  expect(savedFor('early', [w('ear'), w('early')])?.id).toBe('early');
  expect(savedFor('Grimly', [w('grim', 'grimly')])?.id).toBe('grim');
  expect(savedFor('grimly', [w('grim')])).toBeNull();
  expect(savedFor('looked', [w('look')])?.id).toBe('look');
});
