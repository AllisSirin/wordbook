import { createStore, idbBackend, hasLong, wordKey, shownWord, toCsv, toAnkiTsv, bookOf as bookIn, chapterOf, bookKey, bookAliases, headOf } from './store.js';
import { tokenize, sentenceAt, sentenceBounds, paragraphAt, isPassage, normKey, unitsOf, sentenceMark, sentenceMarks, canBePhrase, isEnglishEntry, nameSpan, readProgress, chapterOrder, readLast, wrongReads, shownBy, nearChapters, splitTitle, nextTitle, addedAt, contextAround, locate, sameWords, EDGE_A, EDGE_B, escapeHtml as esc } from './text.js';
import { candidates, formOf } from './lemma.js';
import { sameWordIn, savedFor, findDupes, hasOwnMeaning, pairKey, similarSaved } from './dupes.js';
import { normPos, tidyMeaning } from './pos.js';
import { dictMeta, importDict, removeDict, dictSupported, dictLookup } from './kdict.js';
import { ccount, cclear, ctrim, keepStorage, storageUsage } from './offline.js';
import { phraseBase, recordings, lookup, lookupPhrase, lookupEnglish, pronForPos, lookupReference, lookupReferenceDeep, lookupSimilar, refSearchUrl, imgSearchUrl, searchCommons, guessRefType, REF_TYPES, OLD_REF_TYPES, naverUrl, aiPrompt, ASK_MODES, koMeaning, translateGoogle } from './dict.js';
import { hasKey, aiWord, aiRef, aiKoWord, aiExample, aiAsk, geminiCall, backupCall, DEFAULT_MODEL } from './llm.js';
import { speak, canSpeak, unlockSpeech, hasVoice, pickVoice, speechLang, voiceChoices, voiceLabel, voiceName, listVoices, pickRecording } from './speech.js';
import { pronWord, pronStale, wiktPron } from './ipa.js';
import { renderMd, forPaste, unfence, cleanSaved } from './md.js';
import { ic, iconBtn, toolBtn, toolLink, markBtn, markLink } from './icons.js';
import { runSync, leaveGist, SyncError } from './sync.js';
import { runRepoSync, connectRepo } from './repo.js';
import { buildCandidates, joinMeanings, tagOf } from './cands.js';
import { lookupRelay, cleanRelayUrl, parseDictJson, koSimilarRelay } from './relay.js';
import { review, previewIntervals, dueWords, upcomingWords, streak, dayKey, reviewState, stageOf } from './srs.js';
import { shrinkImage, fetchShrunk } from './img.js';
import { buildQuestion, pickType, isCorrect, sentencePool, savedOther, hintOf, hintMore, normalize } from './quiz.js';
import { fullHtml, tabsOf } from './fullview.js';
import { isSent, dueSentences, upcomingSentences, markParts, drillPrompt, hasExplanation, explanationOf, otherAnswers } from './sentrev.js';
import { BUTTONS, readLayout, moveButton } from './buttons.js';
import { parseSet, setText, fillSet, findIn, lacking, allWords, makePrompt, fillPrompt, makeKoPrompt, fillKoPrompt, termKey } from './nuance.js';
import { VOWELS, CONSONANTS, PAIRS, tipLines, missNote, soundIndex, markIpa, isWeak, topConfusion, pairOf, pairWords, buildRound, scoreAnswer } from './sounds.js';

const $ = (id) => document.getElementById(id);
const SAY = () => canSpeak() ? iconBtn('speaker', 'Listen', 'data-say', 'sm') + `<button class="chip" data-accent title="Switch US / UK accent">${state.settings.accent === 'UK' ? 'UK' : 'US'}</button>` : '';
// A sentence sheet heads with the sentence and its Listen, as a word sheet heads with the word.
const sentTop = (html, hbtns) => `<div class="row between"><div><span class="word stx clamp" id="sh-text">${html}</span>${SAY()}</div><span class="hbtns">${hbtns}</span></div>`;
function wireSentTop(text) {
  state.sayText = text;
  $('sh-text').onclick = () => $('sh-text').classList.toggle('clamp');
  const sw = $('sheet-body').querySelector('[data-say]');
  if (sw) sw.onclick = () => say(text, 'en');
}
unlockSpeech();
// Voices differ from device to device, so the one picked is kept on this device only, per accent.
const voiceKey = (lang) => 'wb-voice:' + speechLang(lang, state.settings.accent);
const myVoice = (lang) => { try { return localStorage.getItem(voiceKey(lang)) || ''; } catch { return ''; } };
function fillVoices() {
  for (const lang of ['en', 'ko']) {
    const vs = voiceChoices(listVoices(), lang, state.settings.accent);
    $(`set-voice-${lang}-l`).hidden = !vs.length;
    const cur = myVoice(lang);
    const group = (label, list) => (list.length ? `<optgroup label="${label}">${list.map((v) => `<option value="${esc(v.name)}">${esc(voiceName(v))}</option>`).join('')}</optgroup>` : '');
    $(`set-voice-${lang}`).innerHTML = `<option value="">Automatic${vs.length ? `: ${esc(voiceLabel(pickVoice(vs, lang, state.settings.accent)))}` : ''}</option>` + group('On this device', vs.filter((v) => v.localService)) + group('Online, starts a little later', vs.filter((v) => !v.localService));
    $(`set-voice-${lang}`).value = vs.some((v) => v.name === cur) ? cur : '';
  }
}
if (canSpeak() && speechSynthesis.addEventListener) speechSynthesis.addEventListener('voiceschanged', fillVoices);
function speakIt(text, lang) { if (!speak(text, { lang, accent: state.settings.accent, voice: myVoice(lang), onFail: () => toast('No sound? Check media volume and silent mode.') })) toast('Speech is not supported in this browser.'); }
// A single English word is played from a person's recording when the dictionary has one that fits (speech.js pickRecording);
// the voice reads everything else, and the word too when the recording does not come or will not play.
const recMem = new Map();
const recKey = (w) => String(w || '').trim().toLowerCase().replace(/’/g, "'");
const isNumber = (w) => /^[$£€¥]?\d/.test(w) && !/\s/.test(w);
const isOneWord = (w) => /^[A-Za-z][A-Za-z'’-]*$/.test(String(w || '').trim());
let oggOk = null;
const canOgg = () => { if (oggOk === null) { try { oggOk = !!new Audio().canPlayType('audio/ogg; codecs="vorbis"'); } catch { oggOk = false; } } return oggOk; };
function warmRec(w) {
  const k = recKey(w);
  if (!isOneWord(k) || recMem.has(k) || !navigator.onLine) return Promise.resolve(recMem.get(k) || null);
  return recordings(k).then((list) => { if (list) recMem.set(k, list); return list; }).catch(() => null);
}
let recEl = null;
function playRec(url, text) {
  try { speechSynthesis.cancel(); } catch {}
  const a = recEl || (recEl = new Audio());
  let fell = false;
  const fall = () => { if (fell) return; fell = true; speakIt(text, 'en'); };
  a.pause();
  a.onerror = fall;
  a.src = url;
  const p = a.play();
  if (p && p.catch) p.catch((e) => { if (!e || e.name !== 'AbortError') fall(); });
}
function say(text, lang, ipa = '') {
  if (lang !== 'en' || !isOneWord(text) || !navigator.onLine) return speakIt(text, lang);
  const k = recKey(text);
  const pick = (list) => pickRecording(list || [], { ipa, accent: state.settings.accent, ogg: canOgg() });
  if (recMem.has(k)) { const u = pick(recMem.get(k)); return u ? playRec(u, text) : speakIt(text, lang); }
  let late = false;
  const slow = setTimeout(() => { late = true; speakIt(text, lang); }, 1500);
  warmRec(k).then((list) => { if (late) return; clearTimeout(slow); const u = pick(list); if (u) playRec(u, text); else speakIt(text, lang); });
}
const rawBackend = idbBackend();
let muted = false;
const NOISY = new Set(['settings', 'reading']);
// Reading every word from the database again on each tab open and each save is what slowed a phone once the list grew.
// The rows are kept in memory, frozen so nothing changes them without saving; store.words() still hands out copies.
const KEPT = new Set(['words', 'texts']);
const kept = new Map();
// Counts changes to the texts, so a result worked out from them can tell it is out of date without comparing every text.
let textsVer = 0;
let notesKept = null;
const keptBus = typeof BroadcastChannel === 'function' ? new BroadcastChannel('wb-store') : null;
const forget = (st, tell) => { if (st === 'meta') { notesKept = null; if (tell && keptBus) keptBus.postMessage(st); return; } if (!KEPT.has(st)) return; if (st === 'texts') textsVer++; kept.delete(st); if (tell && keptBus) keptBus.postMessage(st); };
if (keptBus) keptBus.onmessage = (e) => forget(e.data, false);
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };
function view(st) {
  if (!kept.has(st)) {
    const p = rawBackend.all(st).then(deepFreeze);
    kept.set(st, p);
    p.catch(() => { if (kept.get(st) === p) kept.delete(st); });
  }
  return kept.get(st);
}
// A save changes one row in the kept list; dropping the list made the next read fetch and freeze every word again.
const keyOf = (st, v) => (st === 'meta' ? v.key : v.id);
// A read begun before the save does not have it yet, one begun after already has it: applying the change to either gives the same rows.
async function written(st, job, change) {
  try {
    const r = await job();
    const cur = KEPT.has(st) && kept.get(st);
    if (st === 'texts') textsVer++;
    if (cur) {
      const next = cur.then((rows) => Object.freeze(change(rows)));
      kept.set(st, next);
      next.catch(() => { if (kept.get(st) === next) kept.delete(st); });
    } else forget(st, false);
    if (keptBus) keptBus.postMessage(st);
    return r;
  } catch (e) { forget(st, true); throw e; }
}
const putRow = (st, v) => (rows) => {
  const row = deepFreeze(structuredClone(v));
  const i = rows.findIndex((x) => keyOf(st, x) === keyOf(st, v));
  return i < 0 ? [...rows, row] : rows.map((x, j) => (j === i ? row : x));
};
const dropRow = (st, k) => (rows) => rows.filter((x) => keyOf(st, x) !== k);
const putRows = (st, vs) => (rows) => {
  const next = new Map(vs.map((v) => [keyOf(st, v), deepFreeze(structuredClone(v))]));
  const out = rows.map((x) => { const k = keyOf(st, x); const v = next.get(k); next.delete(k); return v || x; });
  return [...out, ...next.values()];
};
// Callers change a row and its lists (sentences.push, w.srs = ...) but nothing deeper, and copying every row whole took most of a tab's time once the list grew.
const thaw = (v) => (Array.isArray(v) ? v.slice() : v && typeof v === 'object' ? { ...v } : v);
const copyRow = (r) => { const o = {}; for (const k in r) o[k] = thaw(r[k]); return o; };
const dropRows = (st, ks) => { const gone = new Set(ks); return (rows) => rows.filter((x) => !gone.has(keyOf(st, x))); };
const cached = (st, ks) => st !== 'meta' || ks.some((k) => String(k).startsWith('long:'));
const backend = {
  ...rawBackend,
  all: (st) => (KEPT.has(st) ? view(st).then((rows) => rows.map(copyRow)) : rawBackend.all(st)),
  put: async (st, v) => { const r = await (st === 'meta' && !String(v.key).startsWith('long:') ? rawBackend.put(st, v) : written(st, () => rawBackend.put(st, v), putRow(st, v))); if (!muted && !(st === 'meta' && (NOISY.has(v.key) || String(v.key).startsWith('img:')))) scheduleSync(); return r; },
  delete: async (st, k) => { const r = await (st === 'meta' && !String(k).startsWith('long:') ? rawBackend.delete(st, k) : written(st, () => rawBackend.delete(st, k), dropRow(st, k))); if (!muted) scheduleSync(); return r; },
  putMany: async (st, vs) => { if (!vs.length) return; const r = await (cached(st, vs.map((v) => keyOf(st, v))) ? written(st, () => rawBackend.putMany(st, vs), putRows(st, vs)) : rawBackend.putMany(st, vs)); if (!muted) scheduleSync(); return r; },
  deleteMany: async (st, ks) => { if (!ks.length) return; const r = await (cached(st, ks) ? written(st, () => rawBackend.deleteMany(st, ks), dropRows(st, ks)) : rawBackend.deleteMany(st, ks)); if (!muted) scheduleSync(); return r; },
  clear: async () => { try { return await rawBackend.clear(); } finally { for (const st of [...KEPT, 'meta']) forget(st, true); } },
};
const store = createStore(backend);
const state = { text: null, savedEn: new Set(), savedNorm: new Set(), phrases: [], settings: { limit: 20, ai: 'https://chatgpt.com/', key: '', model: '', accent: 'US' }, session: null, lookupSeq: 0, koSeq: 0, bookByText: {} };

function toast(msg, act = null) {
  const t = $('toast');
  t.textContent = msg;
  if (act) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = act.label;
    b.onclick = () => { t.hidden = true; act.run(); };
    t.append(' ', b);
  }
  // Above the selection bar of the Words tab while it is open.
  const bar = $('w-bulk');
  t.style.bottom = bar && !bar.hidden && !$('tab-words').hidden ? `calc(${Math.ceil($('wb-body').getBoundingClientRect().height) + 64}px + env(safe-area-inset-bottom))` : '';
  t.hidden = false;
  clearTimeout(toast.id);
  toast.id = setTimeout(() => (t.hidden = true), act ? 8000 : 2800);
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function refreshSaved() {
  const words = await view('words');
  const en = words.filter((w) => w.lang === 'en');
  const kindOf = (w) => (w.pending ? 'pend' : w.kind === 'ref' ? 'topic' : 'word');
  state.savedEn = new Set(en.map((w) => w.word));
  state.savedNorm = new Set(en.flatMap((w) => [normKey(w.word), normKey(w.surface || '')]).filter(Boolean));
  state.kinds = new Map();
  const ph = new Map();
  for (const w of en) {
    if (w.kind === 'sent') continue;
    const k = kindOf(w);
    for (const key of [w.word, normKey(w.word), normKey(w.surface || '')]) {
      if (!key) continue;
      state.kinds.set(key, k);
      if (key.includes(' ') && !ph.has(key)) ph.set(key, k);
    }
  }
  state.phrases = [...ph].filter(([key]) => key === normKey(key)).map(([key, kind]) => ({ u: unitsOf(key), kind })).filter((p) => p.u.length);
  state.sents = en.filter((w) => w.kind === 'sent').map((w) => sentenceMark(w.surface || w.word, w.focus));
  state.bookByText = Object.fromEntries((await view('texts')).filter((t) => t.book).map((t) => [t.id, t.book]));
  return words;
}

async function refreshBadge() {
  const words = await view('words');
  const log = await store.getMeta('log', {});
  const done = log[dayKey(Date.now())] || 0;
  const n = dueWords(words).length;
  const b = $('badge');
  b.hidden = n === 0;
  b.textContent = n > 99 ? '99+' : n;
  return { n, words, done, log };
}

/* ---------- tabs ---------- */
try { history.scrollRestoration = 'manual'; } catch {}
const tabY = {};
function showTab(name) {
  const curEl = [...document.querySelectorAll('.tab')].find((s) => !s.hidden);
  const cur = curEl ? curEl.id.slice(4) : '';
  if (cur === 'ko' && name !== 'ko') koFor = '';
  if (name !== 'words') wSel = null;
  if (cur && cur !== name) { if (cur === 'read') savePos(); else tabY[cur] = window.scrollY; }
  try { localStorage.setItem('wb-tab', name); } catch {}
  document.querySelectorAll('.tab').forEach((s) => (s.hidden = s.id !== 'tab-' + name));
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  closeSheet();
  const jobs = [];
  if (name === 'words') jobs.push(renderWords());
  if (name === 'review') jobs.push(renderReviewHome());
  if (name === 'ko') jobs.push(renderKoRecent());
  if (name === 'read') jobs.push(renderTextList());
  const back = () => {
    if (name === 'settings') return window.scrollTo(0, 0);
    if (name === 'read' && state.text && !$('read-view').hidden && state.hold) return scrollToPos(state.hold.pos, state.hold.off);
    window.scrollTo(0, tabY[name] || 0);
  };
  back();
  Promise.all(jobs).then(back, back);
}
$('nav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b && b.dataset.tab === 'read' && b.classList.contains('on') && !$('read-view').hidden) return leaveReader();
  if (b) showTab(b.dataset.tab);
});

/* ---------- sheet ---------- */
// The page keeps room under the text for the sheet, and a find in the page stops short of it (--sheet-sp).
// Not while text is selected: the browser then scrolls the moving end of the selection clear of that room,
// the text slides under the finger and the selection runs on.
function syncSheetPad() {
  const sh = $('sheet');
  const h = sh.hidden ? 0 : Math.ceil($('sheet-body').getBoundingClientRect().height);
  const sel = window.getSelection && window.getSelection();
  const st = document.documentElement.style;
  st.setProperty('--sheet-h', h + 'px');
  st.setProperty('--sheet-sp', (sel && !sel.isCollapsed ? 0 : h) + 'px');
}
async function saveSentence(sentence, focus, note = '', memo = null) {
  const a = readingPlace();
  const k = await keepSentence(sentence, focus, note);
  if (!k) return toast('No sentence found here.');
  if (memo !== null) await keepMemo(k.w.id, memo);
  const { r, newPart, newQ } = k;
  toast(r.created ? 'Saved in Words, under Sentences.' : newPart || newQ ? `Sentence already saved. Added this ${newPart ? 'part' : 'question'} too.` : 'This sentence is already saved.');
  await refreshSaved(); refreshKnown(); refreshBadge(); closeKeepingPlace(a);
}
async function keepSentence(sentence, focus, note = '') {
  const clean = String(sentence || '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const f = String(focus || '').replace(/\s+/g, ' ').trim();
  const r = await store.saveWord({ lang: 'en', word: clean, surface: clean, meaning: '', textId: state.text.id, textTitle: state.text.title, book: state.text.book || '', ref: { sent: true } });
  const w = r.word;
  const q = String(note || '').trim();
  let dirty = false;
  const isPart = f && !sameWords(f, clean);
  if (isPart && !(w.focus || []).includes(f)) { w.focus = [...(w.focus || []), f].slice(-6); dirty = true; }
  const newPart = isPart && dirty;
  const newQ = q && !(w.note || '').split('\n').includes(q);
  if (newQ) { w.note = w.note ? `${w.note}\n${q}` : q; dirty = true; }
  // The saved explanation does not cover a new part or question: it is kept, and asked again when the AI is next reachable.
  if (dirty && hasLong(w, 'drill')) w.drillStale = true;
  if (dirty) await store.updateWord(w);
  return { r, w, newPart, newQ };
}
function openSheet(html) {
  const dlg = $('edit-dlg');
  if (dlg && $('sheet-body').contains(dlg)) { dlg.hidden = true; document.body.appendChild(dlg); }
  koCardHome();
  typedFrom = null;
  $('sheet-body').innerHTML = html;
  $('sheet-body').classList.remove('folded', 'tall');
  $('sheet').hidden = false;
  syncSheetPad();
}
function toggleFold(on) {
  const b = $('sheet-body');
  if ($('sheet').hidden) return;
  b.classList.toggle('folded', on ?? !b.classList.contains('folded'));
  const f = b.querySelector('[data-fold]');
  if (f) { const fo = b.classList.contains('folded'); f.innerHTML = ic(fo ? 'up' : 'down'); f.title = f.ariaLabel = fo ? 'Expand' : 'Collapse'; }
  syncSheetPad();
}
if (typeof ResizeObserver !== 'undefined') new ResizeObserver(syncSheetPad).observe($('sheet-body'));
// A swipe or a wheel over the sheet moves the sheet only. At its top or bottom, or with nothing to scroll in it, it went on
// to the text behind (styles.css overscroll-behavior covers the first two where the browser has it).
function canScrollIn(el, root, dy) {
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1 && (dy < 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1)) return true;
    if (n === root) return false;
  }
  return false;
}
{
  const sb = $('sheet-body');
  sb.addEventListener('wheel', (e) => { if (!e.ctrlKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX) && !canScrollIn(e.target, sb, e.deltaY)) e.preventDefault(); }, { passive: false });
  let ty = null, tx = null;
  sb.addEventListener('touchstart', (e) => { ty = e.touches[0].clientY; tx = e.touches[0].clientX; }, { passive: true });
  sb.addEventListener('touchmove', (e) => {
    if (ty === null || e.touches.length !== 1) return;
    const dy = ty - e.touches[0].clientY, dx = tx - e.touches[0].clientX;
    if (Math.abs(dy) < Math.abs(dx)) return;
    if (e.cancelable && !canScrollIn(e.target, sb, dy)) e.preventDefault();
    ty = e.touches[0].clientY; tx = e.touches[0].clientX;
  }, { passive: false });
  sb.addEventListener('touchend', () => { ty = tx = null; }, { passive: true });
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') toggleFold(true); });
// A phone's keyboard can push the text out of place while you type in the sheet, so the place to go back to is the one
// from before it opened, unless you moved the text yourself since.
let typedFrom = null;
$('sheet').addEventListener('focusin', (e) => { if (!typedFrom && !$('read-view').hidden && e.target.matches('textarea, input')) typedFrom = firstVisible(); });
['wheel', 'touchmove', 'mousedown'].forEach((n) => document.addEventListener(n, (e) => { if (!$('sheet').contains(e.target)) typedFrom = null; }, { passive: true }));
const readingPlace = () => typedFrom || firstVisible();
function closeSheet() {
  koCardHome();
  typedFrom = null;
  const sel = window.getSelection && window.getSelection();
  if (sel && !sel.isCollapsed && $('reader').contains(sel.anchorNode)) sel.removeAllRanges();
  document.documentElement.classList.remove('selmove');
  $('sheet').hidden = true;
  syncSheetPad();
  document.querySelectorAll('.w.on').forEach((n) => n.classList.remove('on'));
}

/* ---------- reading ---------- */
const FONTS = { sans: 'system-ui, -apple-system, "Segoe UI", "Malgun Gothic", sans-serif', serif: 'Georgia, "Noto Serif", "Times New Roman", "Batang", serif', mono: 'ui-monospace, Consolas, Menlo, monospace' };
const READER_DEFAULT = { font: 'sans', size: 19, ls: 0, lh: 2, ui: 'auto' };
// Auto leaves the size of buttons and notes to the screen (styles.css --uz); a number is picked by hand.
const UI_SIZES = [['auto', 'Auto'], [1, '100%'], [1.2, '120%'], [1.4, '140%']];
const readerPrefs = () => ({ ...READER_DEFAULT, ...(state.settings.reader || {}) });
function applyReaderPrefs() {
  const p = readerPrefs();
  const st = document.documentElement.style;
  st.setProperty('--rd-font', FONTS[p.font] || FONTS.sans);
  st.setProperty('--rd-size', p.size + 'px');
  st.setProperty('--rd-ls', p.ls + 'em');
  st.setProperty('--rd-lh', String(p.lh));
  if (p.ui === 'auto') st.removeProperty('--uz'); else st.setProperty('--uz', String(p.ui));
}
function openTextSettings() {
  const p = readerPrefs();
  const row = (id, label, min, max, step, val) => `<label class="rng"><span>${label}</span><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}"><output id="${id}-o">${val}</output></label>`;
  openSheet(`<div class="row between"><b>Text settings</b><span class="hbtns">${iconBtn('x', 'Close', 'data-close', 'sm')}</span></div>
    <div class="modes" id="rp-font">${Object.keys(FONTS).map((k) => `<button data-font="${k}" class="${k === p.font ? 'primary' : ''}">${{ sans: 'Sans', serif: 'Serif', mono: 'Mono' }[k]}</button>`).join('')}</div>
    ${row('rp-size', 'Size', 14, 32, 1, p.size)}${row('rp-ls', 'Letter spacing', 0, 0.12, 0.01, p.ls)}${row('rp-lh', 'Line spacing', 1.4, 2.6, 0.1, p.lh)}
    <div class="fl">Buttons and notes</div>
    <div class="modes" id="rp-ui">${UI_SIZES.map(([v, l]) => `<button data-ui="${v}" class="${String(v) === String(p.ui) ? 'primary' : ''}">${l}</button>`).join('')}</div>
    <div class="actions"><button id="rp-reset">Reset</button></div>`);
  const save = async (patch) => {
    const at = firstVisible();
    state.settings.reader = { ...readerPrefs(), ...patch };
    applyReaderPrefs();
    if (!$('read-view').hidden) scrollToPos(at.pos, at.off);
    await store.setMeta('settings', state.settings);
  };
  for (const [id, key] of [['rp-size', 'size'], ['rp-ls', 'ls'], ['rp-lh', 'lh']]) {
    $(id).oninput = () => { const v = Number($(id).value); $(id + '-o').textContent = v; save({ [key]: v }); };
  }
  $('rp-font').onclick = (e) => {
    const b = e.target.closest('[data-font]');
    if (!b) return;
    document.querySelectorAll('#rp-font button').forEach((x) => x.classList.toggle('primary', x === b));
    save({ font: b.dataset.font });
  };
  $('rp-ui').onclick = (e) => {
    const b = e.target.closest('[data-ui]');
    if (!b) return;
    document.querySelectorAll('#rp-ui button').forEach((x) => x.classList.toggle('primary', x === b));
    save({ ui: b.dataset.ui === 'auto' ? 'auto' : Number(b.dataset.ui) });
  };
  $('rp-reset').onclick = async () => { delete state.settings.reader; applyReaderPrefs(); await store.setMeta('settings', state.settings); openTextSettings(); };
}
$('btn-aa').addEventListener('click', openTextSettings);

const FOLD_AFTER = 12;
async function renderTextList() {
  const texts = await store.texts();
  const rd = await readingMeta();
  const q = ($('lib-search').value || '').trim().toLowerCase();
  const curBook = (texts.find((x) => x.id === rd.open) || {}).book || '';
  const fold = state.settings.libFold || {};
  const hasBooks = texts.some((x) => x.book);
  const folded = (key) => (q || (state.settings.libShow || 'all') !== 'all' ? false : key in fold ? fold[key] : texts.length > FOLD_AFTER && key !== curBook);
  const sortBy = state.settings.libSort || 'title';
  const showOnly = state.settings.libShow || 'all';
  $('lib-sort').value = sortBy;
  $('lib-show').value = showOnly;
  const stateOf = (t) => readProgress(rd, t).state;
  const shown = texts.filter((t) => (!q || `${t.title} ${t.book || ''} ${headOf(t)}`.toLowerCase().includes(q)) && shownBy(rd, t, showOnly));
  const when = (t) => (sortBy === 'added' ? addedAt(t) : t.updatedAt || 0);
  const groups = new Map();
  const totals = new Map();
  for (const t of texts) { const k = t.book || ''; const o = totals.get(k) || { n: 0, done: 0 }; o.n++; if (stateOf(t) === 'done') o.done++; totals.set(k, o); }
  for (const t of shown) { const k = t.book || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
  const latest = (k) => Math.max(...groups.get(k).map(when));
  const finished = (k) => { const o = totals.get(k); return !!o && o.done === o.n; };
  const keys = [...groups.keys()].sort((x, y) => finished(x) - finished(y) || (x ? 0 : 1) - (y ? 0 : 1) || (sortBy === 'title' ? x.localeCompare(y, undefined, { numeric: true }) : latest(y) - latest(x)));
  const rows = [];
  for (const k of keys) {
    const byName = (x, y) => x.title.localeCompare(y.title, undefined, { numeric: true });
    const list = readLast(rd, sortBy === 'edited' || (sortBy === 'added' && !k) ? groups.get(k).sort((x, y) => when(y) - when(x)) : k ? chapterOrder(groups.get(k)) : groups.get(k).sort(byName));
    const isF = folded(k);
    if (hasBooks) {
      const tot = totals.get(k) || { n: list.length, done: 0 };
      const done = tot.done;
      rows.push(`<li class="hd" data-fold="${esc(k)}" data-folded="${isF ? 1 : 0}">${ic(isF ? 'down' : 'up', 18)}<span class="grow">${esc(k || 'Other')}</span><span class="cnt">${done ? done + '/' : ''}${tot.n}</span>${k ? iconBtn('plus', 'Add a chapter to this book', `data-add="${esc(k)}"`, 'sm') : ''}</li>`);
    }
    if (isF) continue;
    for (const t of list) {
      const { pct } = readProgress(rd, t);
      rows.push(`<li data-id="${t.id}"><div class="grow" data-act="open"><div class="t">${esc(t.title || 'Untitled')}</div><div class="s">${pct ? pct + '% read · ' : ''}${esc(headOf(t).slice(0, 70).replace(/\s+/g, ' '))}</div></div>
      <div class="acts"><button class="primary" data-act="open">${pct ? 'Continue' : 'Read'}</button>${iconBtn('edit', 'Edit', 'data-act="edit"')}${iconBtn('trash', 'Delete', 'data-act="del"', 'danger')}</div></li>`);
    }
  }
  $('text-list').innerHTML = rows.length ? rows.join('') : `<li class="muted">${q || showOnly !== 'all' ? 'No texts match.' : 'No saved texts yet. Tap New text to add one.'}</li>`;
}
$('lib-search').addEventListener('input', () => renderTextList());
for (const id of ['lib-sort', 'lib-show']) {
  $(id).addEventListener('change', async () => {
    state.settings[id === 'lib-sort' ? 'libSort' : 'libShow'] = $(id).value;
    await store.setMeta('settings', state.settings);
    renderTextList();
  });
}

function showCompose(on) {
  $('lib').hidden = on;
  $('compose').hidden = !on;
  if (on) renderBookChips(); else renderTextList();
  window.scrollTo(0, 0);
}
/* ---------- pick-or-add dropdown ---------- */
const NEW_OPT = '__new__';
const MANAGE_OPT = '__manage__';
function fillPicker(id, values, cur, none = 'None') {
  const sel = $(id);
  const vs = [...new Set([...values, cur].filter(Boolean))].sort((x, y) => x.localeCompare(y));
  sel.innerHTML = `<option value="">${none}</option>` + vs.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('') + `<option value="${NEW_OPT}">+ New…</option>` + (sel.hasAttribute('data-books') && vs.length ? `<option value="${MANAGE_OPT}">Manage…</option>` : '');
  sel.value = cur || '';
  sel.dataset.prev = sel.value;
  sel.hidden = false;
  $(id + '-new').hidden = true;
  closeBookMan(sel);
}
const pickerNames = (sel) => [...sel.options].map((o) => o.value).filter((v) => v && v !== NEW_OPT && v !== MANAGE_OPT && v !== KEEP);
function commitPicker(id, keep = true) {
  const sel = $(id), inp = $(id + '-new');
  const v = inp.value.trim();
  inp.hidden = true; inp.value = ''; sel.hidden = false;
  if (!v || !keep) { sel.value = sel.dataset.prev || ''; return; }
  // A book typed again with other quote marks is the one already there.
  const same = sel.hasAttribute('data-books') && pickerNames(sel).find((o) => bookKey(o) === bookKey(v));
  if (same) { sel.value = same; sel.dataset.prev = same; sel.dispatchEvent(new Event('change', { bubbles: true })); return; }
  if (![...sel.options].some((o) => o.value === v)) {
    const o = document.createElement('option');
    o.value = v; o.textContent = v;
    sel.insertBefore(o, sel.querySelector(`option[value="${NEW_OPT}"]`));
  }
  closeBookMan(sel);
  sel.value = v;
  sel.dataset.prev = v;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}
function pickerValue(id) { if (!$(id + '-new').hidden) commitPicker(id); return $(id).value === NEW_OPT ? '' : $(id).value.trim(); }
document.addEventListener('change', (e) => {
  const sel = e.target.closest && e.target.closest('select[data-picker]');
  if (!sel) return;
  if (sel.value === NEW_OPT) {
    const inp = $(sel.id + '-new');
    sel.hidden = true; inp.hidden = false; inp.focus();
  } else if (sel.value === MANAGE_OPT) {
    sel.value = sel.dataset.prev || '';
    openBookMan(sel);
  } else sel.dataset.prev = sel.value;
});

/* ---------- rename / remove book names, from any book picker ---------- */
// Every word and text under the name moves with it; a name already there joins the two books, and no name leaves them with no book.
async function renameBook(from, to) {
  const ws = (await store.words()).filter((w) => bookOf(w) === from);
  for (const w of ws) w.book = to || null;
  if (ws.length) await putQuiet(ws);
  for (const t of await store.texts()) if (t.book === from) await store.saveText({ ...t, book: to || '' });
  await refreshSaved();
  renderTextList();
  if (!$('tab-words').hidden) renderWords();
}
function closeBookMan(sel) { const box = $(sel.id + '-man'); if (box) box.remove(); }
async function openBookMan(sel, editing = '') {
  let box = $(sel.id + '-man');
  if (!box) { box = document.createElement('div'); box.id = sel.id + '-man'; box.className = 'bkman'; sel.closest('.picker').after(box); }
  const words = await store.words(), texts = await store.texts();
  const count = (b) => words.filter((w) => bookOf(w) === b).length + texts.filter((t) => t.book === b).length;
  const names = pickerNames(sel);
  box.innerHTML = `<div class="bkhead"><b>Books</b>${iconBtn('x', 'Close', 'data-bk-close', 'sm')}</div><ul>${names.map((b) => b === editing
    ? `<li data-bk="${esc(b)}"><input data-bk-name value="${esc(b)}" aria-label="New name" autocomplete="off">${iconBtn('check', 'Rename', 'data-bk-ok', 'sm')}${iconBtn('x', 'Cancel', 'data-bk-no', 'sm')}</li>`
    : `<li data-bk="${esc(b)}"><span>${esc(b)} <span class="muted">· ${count(b)}</span></span>${iconBtn('edit', 'Rename', 'data-bk-edit', 'sm')}${iconBtn('trash', 'Remove', 'data-bk-del', 'sm danger')}</li>`).join('')}</ul>`;
  const inp = box.querySelector('[data-bk-name]');
  if (inp) { inp.focus(); inp.select(); }
  const apply = async (from, to) => {
    // Matched across every book, not only the ones this picker lists, so a book kept only in texts is joined too.
    const into = to && [...new Set(words.map((w) => bookOf(w)).concat(texts.map((t) => t.book)))].find((o) => o && o !== from && bookKey(o) === bookKey(to));
    const name = into || to;
    await renameBook(from, name);
    const opt = [...sel.options].find((o) => o.value === from);
    if (!name || (into && pickerNames(sel).includes(into))) opt.remove(); else { opt.value = name; opt.textContent = name; }
    if (sel.dataset.prev === from) { sel.value = name || ''; sel.dataset.prev = sel.value; }
    else sel.value = sel.dataset.prev || '';
    if (!pickerNames(sel).length) { const m = sel.querySelector(`option[value="${MANAGE_OPT}"]`); if (m) m.remove(); return closeBookMan(sel); }
    openBookMan(sel);
  };
  box.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    e.preventDefault();
    if (b.hasAttribute('data-bk-close')) return closeBookMan(sel);
    const from = b.closest('[data-bk]').dataset.bk;
    if (b.hasAttribute('data-bk-edit')) return openBookMan(sel, from);
    if (b.hasAttribute('data-bk-no')) return openBookMan(sel);
    if (b.hasAttribute('data-bk-ok')) { const to = box.querySelector('[data-bk-name]').value.trim(); return to && to !== from ? apply(from, to) : openBookMan(sel); }
    if (b.hasAttribute('data-bk-del')) { const n = count(from); if (confirm(`Remove the book “${from}”? ${n === 1 ? 'Its item stays' : `Its ${n} items stay`}, with no book.`)) apply(from, ''); }
  };
  if (inp) inp.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); box.querySelector('[data-bk-ok]').click(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); openBookMan(sel); }
  };
}
document.addEventListener('keydown', (e) => {
  const inp = e.target.closest && e.target.closest('input[id$="-new"]');
  if (!inp) return;
  const id = inp.id.slice(0, -4);
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commitPicker(id); }
  if (e.key === 'Escape') commitPicker(id, false);
});
document.addEventListener('focusout', (e) => {
  const inp = e.target.closest && e.target.closest('input[id$="-new"]');
  if (inp && !inp.hidden) commitPicker(inp.id.slice(0, -4));
});

async function renderBookChips(cur) {
  const books = (await store.texts()).map((t) => t.book).filter(Boolean);
  fillPicker('text-book', books, cur === undefined ? $('text-book').value : cur, 'No book');
}
// A text from the list carries no body; it is read when the text is opened or edited.
async function withBody(t) {
  if (typeof t.body === 'string') return t;
  const body = await store.body(t);
  if (typeof body === 'string') return { ...t, body };
  toast('This text is not on this device. Sync to get it back.');
  return null;
}
async function openCompose({ text = null, book = '', from = 'lib' } = {}) {
  if (text && !(text = await withBody(text))) return;
  state.editing = !!text;
  state.editFrom = from;
  // A text only looked into stays looked into after an edit, so saving does not start reading it.
  state.editPeekAt = from === 'reader' && state.peek ? firstVisible().pos : null;
  if (text) state.text = text;
  $('text-body').value = text ? text.body : '';
  $('text-title').value = text ? text.title : '';
  await renderBookChips(text ? text.book || '' : book);
  state.autoTitle = '';
  state.lineTitle = false;
  if (!text) await putNextTitle();
  $('compose-title').textContent = text ? 'Edit text' : 'New text';
  $('btn-saveread').hidden = !!text;
  closeSheet();
  $('read-view').hidden = true;
  $('read-input').hidden = false;
  showCompose(true);
}
$('btn-new').addEventListener('click', () => openCompose());

// The title box is filled for you until you type in it.
const titleFree = () => !$('text-title').value.trim() || $('text-title').value === state.autoTitle;
function putTitle(v) { $('text-title').value = state.autoTitle = v; }
async function putNextTitle() {
  const v = nextTitle(await store.texts(), $('text-book').value);
  if (titleFree()) putTitle(v);
}
let pastedOver = false;
$('text-body').addEventListener('beforeinput', (e) => {
  const t = e.target;
  pastedOver = !t.value.trim() || (t.selectionStart === 0 && t.selectionEnd === t.value.length);
});
$('text-body').addEventListener('input', (e) => {
  const t = e.target;
  if (!pastedOver || state.editing || !titleFree() || t.value.trim().length < 2) return;
  const cut = splitTitle(t.value);
  if (cut) {
    // One insertion can report itself more than once; the line under the one taken off is not another title.
    pastedOver = false;
    t.value = cut.body;
    putTitle(cut.title);
    state.lineTitle = true;
  } else if (state.lineTitle) {
    state.lineTitle = false;
    putNextTitle();
  }
});
// A title taken off the first line stays when the book changes: that line is no longer in the text.
$('text-book').addEventListener('change', () => {
  if (!state.editing && !state.lineTitle && $('text-book').value !== MANAGE_OPT) putNextTitle();
});

$('text-list').addEventListener('click', async (e) => {
  const add = e.target.closest('[data-add]');
  if (add) return openCompose({ book: add.dataset.add });
  const hd = e.target.closest('li.hd');
  if (hd) {
    const k = hd.dataset.fold;
    const f = state.settings.libFold || (state.settings.libFold = {});
    f[k] = hd.dataset.folded !== '1';
    await store.setMeta('settings', state.settings);
    return renderTextList();
  }
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.closest('li').dataset.id;
  const t = (await store.texts()).find((x) => x.id === id);
  if (!t) return;
  if (btn.dataset.act === 'open') openReader(t);
  if (btn.dataset.act === 'edit') openCompose({ text: t, from: 'lib' });
  if (btn.dataset.act === 'del' && confirm('Delete this text? Saved words are kept.')) {
    await store.deleteText(id);
    renderTextList();
  }
});

async function saveCompose(readNow) {
  const body = $('text-body').value;
  if (!body.trim()) return toast('Paste some text first.');
  const back = state.editing && state.editFrom === 'reader';
  const t = await store.saveText({ id: state.text && state.editing ? state.text.id : undefined, title: $('text-title').value.trim(), book: pickerValue('text-book'), body });
  state.editing = false;
  clearForm();
  if (back) return openReader(t, { at: state.editPeekAt });
  if (readNow) return openReader(t);
  if (state.editFrom === 'reader' && history.state && history.state.reader) history.back();
  showCompose(false);
  await renderTextList();
  toast(`Saved “${t.title}”.`);
}
$('btn-start').addEventListener('click', () => saveCompose(false));
$('btn-saveread').addEventListener('click', () => saveCompose(true));
function clearForm() {
  $('text-body').value = '';
  $('text-title').value = '';
  $('text-book').value = '';
  $('text-book').dataset.prev = '';
  state.autoTitle = '';
  state.lineTitle = false;
}
$('btn-cancel').addEventListener('click', () => {
  const editing = state.editing;
  state.editing = false;
  clearForm();
  if (state.editFrom !== 'reader') return showCompose(false);
  if (!editing) return openReader(state.text, { at: state.editPeekAt });
  $('read-input').hidden = true;
  $('read-view').hidden = false;
});

async function readingMeta() {
  const r = await store.getMeta('reading', null);
  return r && r.pos ? r : { open: null, pos: {} };
}

// Opened at a to-do from the Words tab, the text is only looked into: the reading place and the read mark stay as they were,
// until you read on past where you had got to and past the spot it opened at.
let readingNow = null;
async function openReader(t, { resume = false, quiet = false, at = null } = {}) {
  if (!(t = await withBody(t))) return;
  state.peek = at != null;
  if (!state.peek) readingNow = t.id;
  if (!state.peek) wBack = false;
  state.text = t;
  state.restoring = true;
  if (!quiet && !(history.state && history.state.reader)) history.pushState({ reader: 1 }, '');
  await refreshSaved();
  $('read-input').hidden = true;
  $('read-view').hidden = false;
  showBar(true);
  $('read-title').innerHTML = t.book && t.title ? `<span class="rt-book">${esc(t.book)} · </span>${esc(t.title)}` : esc(t.title || t.book || '');
  renderReader();
  const rd = await readingMeta();
  if (!state.peek) { rd.open = t.id; await store.setMeta('reading', rd); }
  const pos = state.peek ? at : rd.pos[t.id] || 0;
  const off = state.peek ? Math.round(window.innerHeight * 0.25) : (rd.off && rd.off[t.id]) || 84;
  state.hold = { pos, off };
  if (!quiet) {
    window.scrollTo(0, 0);
    if (pos > 0) {
      scrollToPos(pos, off);
      if (!resume && !state.peek) toast('Resumed where you left off.');
    }
  }
  // Landing there scrolls the page too; only reading on from it counts.
  state.peekSeen = state.peek ? lastSeen() : 0;
  updateProgress();
  setTimeout(() => { state.restoring = false; }, 200);
}

function scrollToPos(pos, off = 84) {
  const ws = state.ws;
  if (!ws || !ws.length) return;
  let lo = 0, hi = ws.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (Number(ws[mid].dataset.start) <= pos) lo = mid; else hi = mid - 1;
  }
  window.scrollTo(0, ws[lo].getBoundingClientRect().top + window.scrollY - Math.max(64, Number(off) || 84));
}

function firstVisible() {
  const ws = state.ws;
  if (!ws || !ws.length) return { pos: 0, off: 84 };
  let lo = 0, hi = ws.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ws[mid].getBoundingClientRect().top >= 64) hi = mid; else lo = mid + 1;
  }
  return { pos: Number(ws[lo].dataset.start), off: Math.round(ws[lo].getBoundingClientRect().top) };
}

// The top line is kept for picking up there. The percent is the last line seen whole, and the end is reached when the
// last line shows: above the tab bar, and above the sheet when one is open over the text.
function seenBottom(withSheet = true) {
  const nav = $('nav').getBoundingClientRect().top;
  const sh = $('sheet-body');
  return withSheet && !$('sheet').hidden && sh.getBoundingClientRect().height ? Math.min(nav, sh.getBoundingClientRect().top) : nav;
}
// Hidden (the tab switched while saving): the words have no boxes, and their 0 would pass as on screen.
function measurable() {
  const ws = state.ws;
  if (!ws || !ws.length) return false;
  const r = ws[ws.length - 1].getBoundingClientRect();
  return !!(r.width || r.height);
}
function endInView(withSheet = true) {
  if (!measurable()) return false;
  const r = state.ws[state.ws.length - 1].getBoundingClientRect();
  return (r.top + r.bottom) / 2 <= seenBottom(withSheet);
}
function lastSeen() {
  const ws = state.ws;
  if (!measurable()) return 0;
  const bottom = seenBottom();
  let lo = -1, hi = ws.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ws[mid].getBoundingClientRect().bottom <= bottom) lo = mid; else hi = mid - 1;
  }
  return lo < 0 ? 0 : Number(ws[lo].dataset.start) + ws[lo].textContent.length;
}
function updateProgress() {
  if (!state.text || !measurable()) return;
  $('read-prog').style.width = (endInView() ? 100 : Math.min(99, (lastSeen() / Math.max(1, state.text.body.length)) * 100)) + '%';
}

let posTimer;
async function savePos() {
  clearTimeout(posTimer);
  if (!state.text || $('read-view').hidden || $('tab-read').hidden || state.restoring || !measurable()) return;
  // Measured before waiting: the screen can change under the await.
  const id = state.text.id;
  if (state.otherPlace) {
    if (state.otherPlace.id === id && lastMoveAt < state.otherPlace.at) return;
    state.otherPlace = null;
  }
  const { pos, off } = firstVisible();
  const seen = lastSeen();
  const end = endInView();
  const gone = !endInView(false);
  state.hold = { pos, off };
  updateProgress();
  const rd = await readingMeta();
  let keepDone = false;
  if (state.peek) {
    const before = Math.max(rd.seen && rd.seen[id] != null ? rd.seen[id] : (rd.pos && rd.pos[id]) || 0, state.peekSeen || 0);
    if (seen <= before) return;
    state.peek = false;
    keepDone = true;
  }
  const was = !!(rd.done && rd.done[id]);
  // A sheet over the last line does not take the mark off; leaving the text in its middle does.
  const mark = end && !was;
  const unmark = was && gone && !keepDone;
  if (mark) { rd.done = rd.done || {}; rd.done[id] = Date.now(); }
  if (unmark) { delete rd.done[id]; rd.undone = rd.undone || {}; rd.undone[id] = Date.now(); }
  if (mark || unmark) scheduleSync();
  rd.seen = rd.seen || {};
  rd.off = rd.off || {};
  if (!mark && !unmark && rd.pos[id] === pos && rd.open === id && rd.off[id] === off && rd.seen[id] === seen) return;
  rd.pos[id] = pos;
  rd.off[id] = off;
  rd.seen[id] = seen;
  rd.at = rd.at || {};
  rd.at[id] = Date.now();
  rd.open = id;
  await store.setMeta('reading', rd);
}
window.addEventListener('scroll', () => { clearTimeout(posTimer); posTimer = setTimeout(savePos, 350); }, { passive: true });
// Reading on down, the bar steps out of the way as a phone browser's address bar does; a little scroll up brings it back.
// Jumps the app makes itself (resuming, keeping a word in place while a sheet opens) and moving selection handles do not count.
let barY = 0;
let barRun = 0;
function showBar(on) { $('read-view').classList.toggle('barhid', !on); }
window.addEventListener('scroll', () => {
  const y = window.scrollY;
  const d = y - barY;
  barY = y;
  if ($('read-view').hidden || state.restoring || document.documentElement.classList.contains('selmove')) { barRun = 0; return; }
  if (y < 80) { barRun = 0; showBar(true); return; }
  barRun = d * barRun > 0 ? barRun + d : d;
  if (barRun > 24) showBar(false);
  else if (barRun < -24) showBar(true);
}, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) savePos(); });
window.addEventListener('pagehide', savePos);

function isKnown(raw) {
  for (const c of candidates(raw)) { const k = state.kinds && state.kinds.get(c); if (k && formOf(raw, c)) return k; }
  return (state.kinds && state.kinds.get(normKey(raw))) || '';
}

function phraseHits(tokens) {
  const units = [];
  tokens.forEach((tk, i) => { if (tk.type === 'word') for (const u of unitsOf(tk.text)) units.push({ u, i }); });
  const hit = new Map();
  const same = (a, p) => a === p || formOf(a, p);
  let id = 0;
  const mark = (kind, from, to) => {
    id++;
    for (let k = from; k < to; k++) { const { i } = units[k]; if (!hit.has(i)) hit.set(i, []); hit.get(i).push({ kind, id }); }
  };
  for (const { u: ph, kind } of state.phrases) {
    for (let k = 0; k + ph.length <= units.length; k++) if (ph.every((p, j) => same(units[k + j].u, p))) mark(kind, k, k + ph.length);
  }
  for (const m of sentenceMarks(tokens, units, state.sents)) mark(m.kind, m.from, m.to);
  return hit;
}

const KIND_RANK = { topic: 5, word: 4, foc: 3, pend: 2, sent: 1 };
const bestKind = (list) => list.reduce((a, b) => ((KIND_RANK[b] || 0) > (KIND_RANK[a] || 0) ? b : a), '');
function wordKind(tk, hits, i) {
  return bestKind([isKnown(tk.text), ...(hits.get(i) || []).map((h) => h.kind)]);
}
// Punctuation between two words of a stuck part is not part of it: "said, “It" is marked as said and It.
const PUNCT = /[^\s\-\u2010\u2011'’]/;
function gapKind(tokens, hits, i) {
  let p = i - 1;
  let n = i + 1;
  while (p >= 0 && tokens[p].type !== 'word') p--;
  while (n < tokens.length && tokens[n].type !== 'word') n++;
  const a = hits.get(p);
  const b = hits.get(n);
  if (!a || !b) return '';
  const cut = PUNCT.test(tokens[i].text);
  return bestKind(a.filter((x) => b.some((y) => y.id === x.id) && !(cut && x.kind === 'foc')).map((x) => x.kind));
}
const KCLS = { word: ' known', topic: ' topic', pend: ' pend', sent: ' sent', foc: ' foc' };
// A saved sentence is drawn as a line under it, also under the saved words inside it, whose own color wins.
const SENTK = new Set(['sent', 'foc']);
const wordIns = (hits, i) => (hits.get(i) || []).some((h) => SENTK.has(h.kind));
function gapIns(tokens, hits, i) {
  let p = i - 1, n = i + 1;
  while (p >= 0 && tokens[p].type !== 'word') p--;
  while (n < tokens.length && tokens[n].type !== 'word') n++;
  const a = hits.get(p) || [], b = hits.get(n) || [];
  return a.some((x) => SENTK.has(x.kind) && b.some((y) => y.id === x.id));
}
const kcls = (kind, ins) => (KCLS[kind] || '') + (ins && !SENTK.has(kind) ? ' ins' : '');
const TAIL = /^[.,!?;:…"'”’)\]]+/;
function tailKind(tokens, hits, i) {
  let p = i - 1;
  while (p >= 0 && tokens[p].type !== 'word') p--;
  const a = hits.get(p);
  if (!a) return '';
  let n = i + 1;
  while (n < tokens.length && tokens[n].type !== 'word') n++;
  const b = hits.get(n) || [];
  return bestKind(a.filter((x) => x.kind !== 'foc' && !b.some((y) => y.id === x.id)).map((x) => x.kind));
}
// Quotation marks are left out of the sentence line, so a line under a quote ends at its last word or period.
const QUOTES = /["“”„‟«»]+/g;
const HAS_QUOTE = /["“”„‟«»]/;
const quoted = (t, cls) => {
  let out = '', at = 0;
  for (const m of t.matchAll(QUOTES)) {
    if (m.index > at) out += `<span class="${cls}">${esc(t.slice(at, m.index))}</span>`;
    out += `<span class="q">${esc(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  return at < t.length ? out + `<span class="${cls}">${esc(t.slice(at))}</span>` : out;
};
function gapHtml(tokens, hits, i) {
  const t = tokens[i].text;
  const m = TAIL.exec(t);
  const tk = m ? tailKind(tokens, hits, i) : '';
  const gp = `gp${KCLS[tk] || ''}`;
  const rest = m ? t.slice(m[0].length) : t;
  const cls = kcls(gapKind(tokens, hits, i), gapIns(tokens, hits, i));
  if (!HAS_QUOTE.test(t)) return `<span class="g${cls}" data-t="${i}">${m ? `<span class="${gp}">${esc(m[0])}</span>` : ''}${esc(rest)}</span>`;
  return `<span class="g hq${cls}" data-t="${i}">${m ? quoted(m[0], gp) : ''}${quoted(rest, 'gt')}</span>`;
}

function renderReader() {
  const tokens = tokenize(state.text.body);
  const hits = phraseHits(tokens);
  const html = tokens
    .map((tk, i) =>
      tk.type === 'word'
        ? `<span class="w${kcls(wordKind(tk, hits, i), wordIns(hits, i))}" data-start="${tk.start}">${esc(tk.text)}</span>`
        : gapHtml(tokens, hits, i),
    )
    .join('');
  $('reader').innerHTML = html;
  state.ws = $('reader').querySelectorAll('.w');
  state.gs = $('reader').querySelectorAll('.g');
  renderEnd();
  refreshTodo();
}

async function todoList() {
  const body = state.text ? state.text.body : '';
  const out = [];
  for (const w of await store.words()) {
    if (!w.pending || w.meaning || w.kind === 'sent' || w.lang !== 'en') continue;
    const t = (w.surface || w.word).trim();
    if (!t) continue;
    const re = new RegExp(EDGE_A + '(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') + ')' + EDGE_B, 'i');
    const m = re.exec(body);
    if (m) out.push({ index: m.index + m[1].length, text: m[2].replace(/\s+/g, ' ') });
  }
  return out.sort((a, b) => a.index - b.index);
}
async function refreshTodo() {
  const b = $('btn-todo');
  if (!b || !state.text) return;
  const n = (await todoList()).length;
  b.hidden = n === 0;
  b.querySelector('.badge').textContent = n > 99 ? '99+' : String(n);
  b.setAttribute('aria-label', `Look up ${n}`);
}
async function gotoNextTodo(from, skipSame = false) {
  const list = await todoList();
  const next = list.find((x) => x.index > from) || list.find((x) => x.index !== from || !skipSame);
  if (!next || (skipSame && next.index === from)) { state.todoRun = false; closeSheet(); toast(list.length ? 'No other words to look up in this text.' : 'Nothing left to look up in this text.'); return; }
  scrollToPos(next.index, Math.round(window.innerHeight * 0.25));
  openLookup({ phrase: next.text, index: next.index, todo: true });
}

function refreshKnown() {
  if (!state.text) return;
  refreshTodo();
  const tokens = tokenize(state.text.body);
  const hits = phraseHits(tokens);
  let k = 0;
  const paint = (el, kind, ins = false) => { if (!el) return; el.classList.toggle('ins', ins && !SENTK.has(kind)); el.classList.toggle('known', kind === 'word'); el.classList.toggle('pend', kind === 'pend'); el.classList.toggle('sent', kind === 'sent'); el.classList.toggle('foc', kind === 'foc'); el.classList.toggle('topic', kind === 'topic'); };
  tokens.forEach((tk, i) => { if (tk.type === 'word') paint(state.ws[k++], wordKind(tk, hits, i), wordIns(hits, i)); });
  let g = 0;
  tokens.forEach((tk, i) => {
    if (tk.type === 'word') return;
    const el = state.gs[g++];
    paint(el, gapKind(tokens, hits, i), gapIns(tokens, hits, i));
    if (!el) return;
    const gps = el.getElementsByClassName('gp');
    if (gps.length) { const kind = tailKind(tokens, hits, i); for (const gp of gps) paint(gp, kind); }
  });
}

let keepRun = 0;
const closeKeepingPlace = (anchor) => holdPlace(anchor, true);
function holdPlace(anchor, close = false) {
  const run = ++keepRun;
  state.restoring = true;
  const ae = document.activeElement;
  if (ae && ae !== document.body && ae.blur && $('sheet').contains(ae)) ae.blur();
  typedFrom = null;
  if (close) closeSheet();
  const back = () => scrollToPos(anchor.pos, anchor.off);
  back();
  const t0 = performance.now();
  let touched = false;
  const stop = () => { touched = true; };
  const evs = ['touchstart', 'wheel', 'keydown', 'mousedown'];
  evs.forEach((e) => window.addEventListener(e, stop, { once: true, passive: true }));
  const tick = () => {
    if (run !== keepRun) return;
    const gone = touched || performance.now() - t0 > 1000;
    if (!gone) { back(); return requestAnimationFrame(tick); }
    evs.forEach((e) => window.removeEventListener(e, stop));
    state.restoring = false;
  };
  requestAnimationFrame(tick);
}

// The same row starts and ends a text: previous chapter, library, next chapter; at the end also back to the top, and
// after the last chapter of a book the way to add the one that follows.
function chapterNav(prev, next, end, book) {
  const side = (t, dir) => {
    if (!t) return '<span></span>';
    const label = dir === 'next' ? 'Next' : 'Previous';
    return `<button class="chp${dir === 'next' ? ' primary' : ''}" data-ch="${dir}" title="${label}: ${esc(t.title)}">${dir === 'prev' ? ic('back') : ''}<span><small>${label}</small><b>${esc(t.title)}</b></span>${dir === 'next' ? ic('fwd') : ''}</button>`;
  };
  return `${side(prev, 'prev')}<span class="chmid">${iconBtn('book', 'Back to library', 'data-ch="lib"')}${end ? iconBtn('up', 'Back to top', 'data-ch="top"') : ''}</span>${end && !next && book ? `<button class="chp primary" data-ch="add">${ic('plus')}<span><b>Add next chapter</b></span></button>` : side(next, 'next')}`;
}
async function renderEnd() {
  const t = state.text;
  const { prev, next } = nearChapters(await store.texts(), t);
  const box = (id, put) => {
    let b = $(id);
    if (!b) { b = document.createElement('div'); b.id = id; b.className = 'chnav'; b.setAttribute('role', 'navigation'); b.setAttribute('aria-label', 'Chapters'); put(b); }
    return b;
  };
  const head = box('read-start', (b) => $('reader').before(b));
  const end = box('read-end', (b) => $('reader').after(b));
  head.hidden = !prev && !next;
  head.innerHTML = chapterNav(prev, next, false);
  end.innerHTML = chapterNav(prev, next, true, t.book);
  const onClick = async (e) => {
    const b = e.target.closest('[data-ch]');
    if (!b) return;
    const k = b.dataset.ch;
    if (k === 'lib') return leaveReader();
    if (k === 'top') return window.scrollTo({ top: 0, behavior: 'smooth' });
    await savePos();
    if (k === 'add') return openCompose({ book: t.book, from: 'reader' });
    openReader(k === 'next' ? next : prev);
  };
  head.onclick = onClick;
  end.onclick = onClick;
}

async function leaveReader() {
  if (history.state && history.state.reader) return history.back();
  await doLeave();
}
async function doLeave() {
  await savePos();
  const rd = await readingMeta();
  // A text only looked into leaves the one being read where it was, open in the Read tab, if one was open there.
  const was = state.peek && readingNow && (await store.texts()).find((x) => x.id === readingNow);
  if (!state.peek) { rd.open = null; readingNow = null; await store.setMeta('reading', rd); }
  closeSheet();
  $('read-view').hidden = true;
  $('read-input').hidden = false;
  showCompose(false);
  state.peek = false;
  if (wBack) { wBack = false; showTab('words'); }
  if (was) await openReader(was, { resume: true, quiet: true });
}
// Back from a to-do opened in its text goes back to the list it was opened from.
let wBack = false;
async function openInText(w) {
  const ver = textsVer;
  const at = await whereKeptIn(w, await store.texts(), ver, bodyReader());
  if (!at) return toast('Its text is not in the library any more.');
  showTab('read');
  await openReader(at.text, { at: at.index });
  if (!state.text || state.text.id !== at.text.id) return;
  wBack = true;
  if (w.kind === 'sent') return openSentSheet(w);
  openLookup({ phrase: at.exact ? state.text.body.slice(at.index, at.index + at.length).replace(/\s+/g, ' ') : w.surface || w.word, index: at.index, todo: true });
}
function openSentSheet(w) {
  openSheet(`<div class="sh-top">${sentTop(markParts(w.surface, w.focus, esc), iconBtn('down', 'Collapse', 'data-fold', 'sm') + iconBtn('x', 'Close', 'data-close', 'sm'))}</div>
    ${w.note ? `<p class="muted">Your question: ${esc(w.note)}</p>` : ''}<div id="ss-one"></div><div id="ss-ans"></div>${noteBox('ss-note', true)}`);
  wireSentTop(w.surface.slice(0, 600));
  drillInto($('ss-one'), w);
  paintAnswers($('ss-ans'), w);
  wireNote($('ss-note'), (m) => keepMemo(w.id, m));
  fillNote($('ss-note'), w);
}
$('btn-back').addEventListener('click', leaveReader);
window.addEventListener('popstate', () => { if (!$('read-view').hidden) doLeave(); });
$('btn-edit').addEventListener('click', () => openCompose({ text: state.text, from: 'reader' }));

$('btn-todo').addEventListener('click', () => gotoNextTodo(-1));
// English words, most common first (src/freq.txt, from wordfreq).
let freqP = null;
function freqRanks() {
  if (!freqP) {
    freqP = fetch('src/freq.txt').then((r) => (r.ok ? r.text() : null)).then((t) => {
      if (!t) return null;
      const m = new Map();
      for (const l of t.split('\n')) if (l && l[0] !== '#') m.set(l.trim(), m.size);
      return m;
    }).catch(() => null);
    freqP.then((m) => { if (!m) freqP = null; });
  }
  return freqP;
}

function switchAccent() {
  state.settings.accent = state.settings.accent === 'UK' ? 'US' : 'UK';
  store.setMeta('settings', state.settings);
  $('set-accent').value = state.settings.accent;
  fillVoices();
  document.querySelectorAll('[data-accent]').forEach((b) => (b.textContent = state.settings.accent));
  const w = $('lk-word') ? $('lk-word').textContent : $('sh-text') ? state.sayText : '';
  if (w) say(w, 'en');
}
$('sheet-body').addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) return closeSheet();
  if (e.target.closest('[data-fold]')) return toggleFold();
  if (e.target.closest('[data-accent]')) return switchAccent();
  const sw = e.target.closest('[data-sayw]');
  if (sw) return say(sw.dataset.sayw, 'en');
});

let selTimer;
let selKey = '';
let lastScrollAt = 0;
let selDown = false;
window.addEventListener('scroll', () => { lastScrollAt = Date.now(); }, { passive: true });
// A mouse still held down is still choosing. A finger moving the handles sends the page nothing, so only the pause counts there.
$('reader').addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') selDown = true; });
window.addEventListener('pointerup', () => { selDown = false; }, true);
// The selection stays, so its handles can still widen or narrow it; the sheet follows once they rest.
// The AI is not asked for a selection by itself: each change of it would be a paid request.
function handleSelection(wait, tries = 0) {
  clearTimeout(selTimer);
  selTimer = setTimeout(() => {
    if ((selDown || Date.now() - lastScrollAt < 500) && tries < 8) return handleSelection(wait, tries + 1);
    document.documentElement.classList.remove('selmove');
    const sel = window.getSelection();
    const reader = $('reader');
    if (!sel || sel.isCollapsed || !reader.contains(sel.anchorNode) || !reader.contains(sel.focusNode)) return;
    const rawPhrase = sel.toString().replace(/\s+/g, ' ').trim();
    if (!rawPhrase || rawPhrase.length > 4000) return;
    const range = sel.getRangeAt(0);
    const hit = [...reader.querySelectorAll('.w')].filter((n) => range.intersectsNode(n));
    const starts = hit.map((n) => Number(n.dataset.start));
    const index = starts.length ? Math.min(...starts) : 0;
    let phrase = rawPhrase;
    if (hit.length) {
      const last = hit[hit.length - 1];
      phrase = state.text.body.slice(index, Number(last.dataset.start) + last.textContent.length).replace(/\s+/g, ' ').trim();
    }
    // Part of one word ("polish" out of "polished") is looked up as it was picked.
    const part = hit.length === 1 && rawPhrase.length >= 2 && rawPhrase.length < phrase.length && /^[A-Za-z][A-Za-z'’-]*$/.test(rawPhrase) && phrase.toLowerCase().includes(rawPhrase.toLowerCase());
    const whole = part ? phrase : '';
    if (part) phrase = rawPhrase;
    const key = `${index}:${phrase}`;
    if (key === selKey && !$('sheet').hidden) return;
    selKey = key;
    const anchorEl = hit[0];
    const top0 = anchorEl ? anchorEl.getBoundingClientRect().top : 0;
    state.restoring = true;
    if (isPassage(phrase)) openAsk({ text: phrase, index });
    else openLookup({ phrase, index, noAi: true, exact: part, whole });
    const keep = () => {
      if (!anchorEl) return;
      const d = anchorEl.getBoundingClientRect().top - top0;
      if (Math.abs(d) > 1) window.scrollBy(0, d);
    };
    keep();
    requestAnimationFrame(keep);
    setTimeout(() => { keep(); state.restoring = false; }, 300);
  }, wait);
}
$('reader').addEventListener('pointerup', () => handleSelection(120));
// While the selection in the text changes, the sheet steps aside as a phone's copy menu does while its handles move,
// and the tab bar lets the text under it be picked: over either, a handle reached into them and the selection jumped
// to the end of the page.
document.addEventListener('selectionchange', () => {
  syncSheetPad();
  const sel = window.getSelection && window.getSelection();
  const cl = document.documentElement.classList;
  if (!sel || sel.isCollapsed) { cl.remove('selmove'); return; }
  if ($('read-view').hidden || !$('reader').contains(sel.anchorNode)) return;
  cl.add('selmove');
  handleSelection(500);
});
$('reader').addEventListener('click', (e) => {
  const span = e.target.closest('.w');
  if (!span) { if (window.getSelection().isCollapsed && !$('sheet').hidden) closeSheet(); return; }
  if (!window.getSelection().isCollapsed) return;
  document.querySelectorAll('.w.on').forEach((n) => n.classList.remove('on'));
  span.classList.add('on');
  const st = Number(span.dataset.start);
  const nm = nameSpan(state.text.body, st, span.textContent.length);
  if (nm.text !== span.textContent) {
    document.querySelectorAll('.w').forEach((n) => { const k = Number(n.dataset.start); if (k >= nm.start && k < nm.start + nm.text.length) n.classList.add('on'); });
    return openLookup({ phrase: nm.text, index: nm.start });
  }
  // The AI is a paid request, and a number seldom needs it: it waits for its button.
  openLookup({ phrase: span.textContent, index: st, noAi: isNumber(span.textContent) });
});

// free: a word typed in the Look up tab, with no text around it ({ book(), done, typing }).
// While typing, the AI is not asked for every half-typed word; Enter or the button asks it.
// noAi: opened from a selection, so the AI waits for its button. exact: looked up as spelled, not as its base form.
async function openLookup({ phrase, index, todo = false, free = null, noAi = false, exact = false, knownForms = [], whole = '' }) {
  state.copyText = phrase;
  let sentence = '', context = '';
  if (!free) {
    const body = state.text.body;
    const at = Math.min(index, body.length - 1);
    const [s0, e0] = sentenceBounds(body, at);
    sentence = sentenceAt(body, at);
    context = body.slice(Math.max(0, s0 - 200), Math.min(body.length, e0 + 200)).replace(/\s+/g, ' ').trim();
  }
  const multi = /\s/.test(phrase);
  const seq = ++state.lookupSeq;
  const ctx = { phrase, sentence, context, index, multi, todo, seq, lang: 'en', free, noAi, exact, knownForms, whole, textId: free ? '' : state.text.id, textTitle: free ? '' : state.text.title, get book() { return free ? free.book() : state.text.book || ''; } };
  const data = { ok: false, ko: null, senses: [], ai: null, aiError: '', phonetic: '', lemma: '', dictDone: false, aiDone: !hasKey(state.settings), picked: null, saved: null };
  buildLookupSheet(ctx, data);
  const alive = () => seq === state.lookupSeq;
  (async () => {
    data.saved = multi ? (await store.words()).find((w) => w.lang === 'en' && (w.word === phrase.toLowerCase() || normKey(w.surface || '') === normKey(phrase))) || data.saved : exact ? (await store.words()).find((w) => w.lang === 'en' && w.word === phrase.toLowerCase()) : savedFor(phrase, await store.words());
    if (alive()) paintLookup(ctx, data);
  })();
  const dictP = multi ? lookupPhrase(phrase) : lookup(phrase, 'en', undefined, { exact });
  if (!multi) dictP.catch(() => null).then((r) => synonymsOf((r && r.word) || phrase, (r && r.syns) || [])).then((list) => { if (alive()) { data.sim = list; paintSim(data); } });
  dictP
    .then(async (r) => {
      if (!alive()) return;
      Object.assign(data, r, { dictDone: true });
      if (data.phonetic) data.phFor = String(data.word || phrase).toLowerCase();
      if (multi && !data.saved && data.lemma) data.saved = (await store.words()).find((w) => w.lang === 'en' && w.word === data.lemma.toLowerCase()) || null;
      if (alive()) paintLookup(ctx, data);
      if (!multi && alive()) { warmRec(phrase); paintForms(ctx, data); }
    })
    .catch(() => { if (alive()) { data.dictDone = true; paintLookup(ctx, data); } })
    .then(() => (alive() && !data.phonetic ? wiktPron(data.lemma || phrase, { accent: state.settings.accent }) : null))
    .then((p) => { if (p && !p.error && alive() && (p.phonetic || p.native)) { if (!data.phonetic && p.phonetic) data.phFor = String(data.lemma || phrase).toLowerCase(); data.phonetic = data.phonetic || p.phonetic; data.phNative = p.native; paintLookup(ctx, data); } });
  const runAi = () => {
    data.aiDone = false;
    data.aiSkipped = false;
    paintLookup(ctx, data);
    aiWord(state.settings, { word: phrase, sentence, context })
      .then((a) => { if (alive()) { data.ai = a; data.aiDone = true; paintLookup(ctx, data); } })
      .catch((e) => { if (alive()) { data.aiError = e.message || 'AI request failed.'; data.aiDone = true; paintLookup(ctx, data); } });
  };
  $('btn-aiw').onclick = runAi;
  if (!hasKey(state.settings)) return;
  if ((free && free.typing) || noAi) { data.aiSkipped = true; data.aiDone = true; paintLookup(ctx, data); return; }
  // With a dictionary file that knows the word, the AI is asked only when you tap the button.
  const own = (await dictMeta()) ? await dictLookup(phrase).catch(() => null) : null;
  if (!alive()) return;
  if (own && own.ok) { data.aiSkipped = true; data.aiDone = true; paintLookup(ctx, data); } else runAi();
}

async function sendToAi(prompt) {
  try { await navigator.clipboard.writeText(forPaste(prompt)); toast('Copied. Paste it in the window that opened.'); }
  catch { toast('Could not copy. Type your question in the window.'); }
  window.open(state.settings.ai, '_blank', 'noopener');
}

// The answer lands below the question tools, often under the sheet's lower edge: the sheet keeps the answer's first line
// under its top row while it comes in, until you scroll or tap in the sheet. It stays its usual height, so the text you
// asked about is still in view above it.
function showAnswer(out) {
  const sb = $('sheet-body');
  if (!sb.contains(out) || out.pin) return;
  const pin = () => {
    if (!out.isConnected || out.hidden || !sb.contains(out)) return stop();
    const top = sb.querySelector('.sh-top') || sb.firstElementChild;
    for (let i = 0; i < 2; i++) {
      const d = out.getBoundingClientRect().top - (top && top !== out ? top.getBoundingClientRect().bottom : sb.getBoundingClientRect().top) - 8;
      if (Math.abs(d) < 1) break;
      sb.scrollTop += d;
    }
  };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(pin) : null;
  const evs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  function stop() { if (ro) ro.disconnect(); evs.forEach((e) => sb.removeEventListener(e, stop)); out.pin = null; }
  evs.forEach((e) => sb.addEventListener(e, stop, { passive: true }));
  out.pin = stop;
  if (ro) ro.observe(out);
  pin();
}
// On failure the part that arrived stays on `out.partial`, in its own form, so the paste box can start from it instead of a copy of the screen.
async function streamInto(out, prompt) {
  out.partial = '';
  out.cut = '';
  out.hidden = false;
  showAnswer(out);
  out.classList.add('md');
  out.textContent = 'Writing the answer…';
  let raf = 0;
  let latest = '';
  const paint = () => { raf = 0; out.innerHTML = renderMd(latest); };
  try {
    const r = await aiAsk(state.settings, prompt, (t) => { latest = t; if (!raf) raf = setTimeout(paint, 60); });
    clearTimeout(raf);
    paint();
    out.cut = r.cut;
    return latest;
  } catch (e) {
    // A paint still waiting would put the cut-off answer back over the error, as if it had arrived whole.
    clearTimeout(raf);
    out.partial = latest.trim();
    if (latest.trim()) out.innerHTML = renderMd(latest) + `<p class="muted">${esc(e.message)} This part was not saved. It is in the box below as it arrived; save it or ask again.</p>`;
    else out.textContent = e.message;
    return '';
  }
}

// An answer is kept only when you say so. One that stopped before its end says so, and can still be kept.
function offerSave(out, save, discard) {
  const box = document.createElement('div');
  box.innerHTML = `${out.cut ? '<p class="muted">The AI stopped before the end of this answer.</p>' : ''}<div class="row"><button class="primary" data-ks>${ic('check')}<span>Save answer</span></button><button data-kd>Discard</button></div>`;
  out.appendChild(box);
  box.querySelector('[data-ks]').onclick = async () => { box.remove(); await save(); };
  box.querySelector('[data-kd]').onclick = () => { box.remove(); discard(); };
}

const modeLabel = (m) => (m === 'drill' ? 'Break down' : (ASK_MODES[m] && ASK_MODES[m].label) || 'Answer');
const answersHtml = (list, del = false) => (list || []).map((a) => {
  const about = a.q || a.part || '';
  return `<details class="pvw ans1" data-at="${a.at}"><summary>${esc(modeLabel(a.mode))}${about ? ': ' + esc(about.length > 80 ? about.slice(0, 80) + '…' : about) : ''}</summary><div class="md">${renderMd(a.text)}</div>${del ? `<div class="tools">${markBtn('trash', 'Delete', 'data-ans-del')}</div>` : ''}</details>`;
}).join('');
// The other answers kept with a sentence, under its explanation.
async function paintAnswers(box, w) {
  if (!box) return;
  const list = !hasLong(w, 'answers') ? [] : otherAnswers(Array.isArray(w.answers) ? w : await store.withLong(w));
  if (box.isConnected) box.innerHTML = answersHtml(list);
}
// Another kind of answer standing as the explanation says which kind it is.
const explHtml = (e) => (e.mode === 'drill' ? '' : `<p class="muted">${esc(modeLabel(e.mode))}</p>`) + renderMd(e.text);
async function keepOther(w, a) {
  const cur = (await store.words()).find((x) => x.id === w.id);
  if (!cur) return;
  const have = (await store.withLong(cur)).answers || [];
  await store.updateWord({ ...cur, answers: [...have, { ...a, at: Date.now() }] });
}

// A note written while reading is the Note of Edit.
const noteBox = (id, canSave) => `<details class="pvw note" id="${id}"><summary>Note</summary><textarea rows="3" aria-label="Note"></textarea><div class="row"${canSave ? '' : ' hidden'}><button data-note-save>${ic('check')}<span>Save note</span></button></div></details>`;
const noteText = (box) => box.querySelector('textarea').value.replace(/^(\s*\n)+/, '').trimEnd();
const noteTouched = (box) => !!(box && box.querySelector('textarea').dataset.touched);
function wireNote(box, save) {
  const ta = box.querySelector('textarea');
  ta.oninput = () => { ta.dataset.touched = '1'; };
  box.querySelector('[data-note-save]').onclick = async () => { if (await save(noteText(box))) { ta.dataset.touched = ''; toast('Note saved.'); } };
}
async function keepTypedNote(box, id) {
  if (noteTouched(box) && await keepMemo(id, noteText(box))) box.querySelector('textarea').dataset.touched = '';
}
async function fillNote(box, w) {
  if (!box || !w || !hasLong(w, 'memo')) return;
  const memo = typeof w.memo === 'string' ? w.memo : (await store.withLong(w)).memo || '';
  const ta = box.querySelector('textarea');
  if (!ta.dataset.touched && !ta.value && memo) { ta.value = memo; box.open = true; }
}
async function keepMemo(id, memo) {
  const cur = (await store.words()).find((x) => x.id === id);
  if (!cur) return false;
  await store.updateWord({ ...cur, memo });
  return true;
}

// The explanation of a saved sentence: the saved one when there is one, otherwise asked once and kept,
// so it opens again offline and in review.
async function drillInto(out, w, { again = false } = {}) {
  out.hidden = false;
  out.classList.add('md');
  const canAsk = hasKey(state.settings) && navigator.onLine;
  if (again && !canAsk) { toast(navigator.onLine ? 'Add an AI key in Settings to ask again.' : 'You are offline. Try again when you are connected.'); return false; }
  if ((hasLong(w, 'drill') && typeof w.drill !== 'string') || (hasLong(w, 'answers') && !Array.isArray(w.answers))) Object.assign(w, await store.withLong(w));
  const e = explanationOf(w);
  if (e && e.text && !again) {
    out.innerHTML = explHtml(e) + (w.drillStale ? `<p class="muted">You added a part or a question after this was saved.</p><div class="tools">${drillTools()}</div>` : '');
    if (w.drillStale) bindDrillTools(out, out, w);
    return true;
  }
  if (again) return askDrill(out, w);
  pasteDrill(out, w, 'No explanation saved yet.');
  return false;
}

// Two ways to get an explanation, side by side: the app's AI answers now, or the question is copied for any AI and its answer pasted.
const drillTools = () => `${hasKey(state.settings) ? markBtn('sparkle', 'Ask AI', 'data-da') : ''}${markBtn('qcopy', 'Copy question', 'data-dq')}`;
function bindDrillTools(box, out, w) {
  const da = box.querySelector('[data-da]');
  if (da) da.onclick = () => askDrill(out, w);
  box.querySelector('[data-dq]').onclick = () => copyDrill(out, w);
}
// Asked away from the text too, the AI gets the sentences around it, found in the library.
async function drillQ(w) {
  const ver = textsVer;
  const at = await whereKeptIn(w, await store.texts(), ver, bodyReader());
  const body = at && (await store.body(at.text));
  return drillPrompt({ sentence: w.surface, focus: w.focus, note: w.note || '', context: typeof body === 'string' ? contextAround(body, at.index, at.index + at.length) : '' });
}
async function copyDrill(out, w) {
  const prompt = forPaste(await drillQ(w));
  let ok = true;
  try { await navigator.clipboard.writeText(prompt); } catch { ok = false; }
  pasteDrill(out, w, ok ? 'Copied. Ask any AI and paste its answer here.' : 'Could not copy. Copy the question from below.', { tools: false, showQ: !ok, q: prompt });
}

async function askDrill(out, w) {
  if (!navigator.onLine) { toast('You are offline. Copy the question and ask later.'); return false; }
  const t = await streamInto(out, await drillQ(w));
  if (!t.trim()) {
    const part = out.partial;
    pasteDrill(out, w, part ? 'The answer stopped partway and was not saved. What arrived is in the box as it came; save it or ask again.' : `${out.textContent} You can ask an AI yourself and paste the answer here.`, { draft: part });
    return false;
  }
  offerSave(out, async () => { await keepDrill(w, t); await drillSaved(out, w); }, () => drillInto(out, w));
  return true;
}

async function keepDrill(w, t) {
  const cur = (await store.words()).find((x) => x.id === w.id);
  if (cur) { cur.drill = t; delete cur.drillStale; await store.updateWord(cur); }
  w.drill = t;
  delete w.drillStale;
}

// A saved answer stays open to be read; only the text behind goes back to its place.
async function drillSaved(out, w) {
  toast('Saved. It opens here and in review from now on.');
  if (out.id !== 'ss-one') return;
  const a = readingPlace();
  await keepTypedNote($('ss-note'), w.id);
  holdPlace(a);
}

// Ask the AI here, or copy the same question to any AI and paste its answer to keep it.
function pasteDrill(out, w, msg, { tools = true, showQ = false, draft = '', q = '' } = {}) {
  out.hidden = false;
  out.classList.add('md');
  out.innerHTML = `<p>${esc(msg)}</p>
    ${tools ? `<div class="tools">${drillTools()}</div>` : ''}
    ${showQ ? `<pre class="pvw">${esc(q)}</pre>` : ''}
    <textarea data-dt rows="5" placeholder="Paste the answer here" style="margin-top:8px">${esc(draft || w.drill || '')}</textarea>
    <div class="row"><button class="primary" data-ds>${ic('check')}<span>Save answer</span></button></div>`;
  if (tools) bindDrillTools(out, out, w);
  out.querySelector('[data-ds]').onclick = async () => {
    const t = unfence(out.querySelector('[data-dt]').value);
    if (!t) return toast('Paste the answer first.');
    await keepDrill(w, t);
    out.innerHTML = renderMd(t);
    await drillSaved(out, w);
  };
}

function openAsk({ text, index, mode = btnLayout.first }) {
  state.copyText = text;
  const body = state.text.body;
  const at = Math.min(index, body.length - 1);
  const context = paragraphAt(body, at);
  const s0 = sentenceBounds(body, at)[0], s1 = sentenceBounds(body, Math.min(body.length - 1, at + text.length - 1))[1];
  const sentence = body.slice(s0, s1).replace(/\s+/g, ' ').trim().slice(0, 1500);
  const around = contextAround(body, s0, s1);
  const shown = text.length > 300 ? text.slice(0, 300) + '…' : text;
  openSheet(`<div class="sh-top">${sentTop(esc(shown), iconBtn('copy', 'Copy the selected text', 'data-copytext', 'sm') + iconBtn('down', 'Collapse', 'data-fold', 'sm') + iconBtn('x', 'Close', 'data-close', 'sm'))}
    ${btnRow('sent', { phrase: canBePhrase(text) ? markBtn('swap', 'Phrase', 'id="ask-phrase"') : '', para: markBtn('para', 'Paragraph', 'id="ask-ctx"'), ai: markBtn('sparkle', 'Ask AI', 'id="ask-go"'), copyq: markBtn('qcopy', 'Copy question', 'id="ask-copy"', hasKey(state.settings) ? '' : 'primary') })}</div>
    <div id="ask-sent" hidden></div>
    <div class="modes"><button data-mode="drill" class="${mode === 'drill' ? 'primary' : ''}">Break down</button>${Object.entries(ASK_MODES).map(([k, m]) => `<button data-mode="${k}" class="${k === mode ? 'primary' : ''}">${m.label}</button>`).join('')}</div>
    <input class="meaning" id="ask-q" placeholder="Your question (optional)" autocomplete="off">
    <details class="pvw"><summary>Preview prompt</summary><pre id="ask-pre"></pre></details>
    <div id="ask-out" class="sent" hidden></div>
    <div id="ask-paste" hidden><textarea id="ask-pt" rows="4" placeholder="Paste the AI's answer here to keep it with the sentence"></textarea><div class="row"><button id="ask-keep">${ic('check')}<span>Save answer</span></button></div></div>
    ${noteBox('ask-note', true)}
    <div class="actions">${hasKey(state.settings) ? `<button id="ask-run" class="primary">${ic('sparkle')}<span>Answer here</span></button>` : ''}${canBePhrase(text) ? `<button id="ask-pend" title="Save only the words and look them up later">${ic('clock')}<span>Later</span></button>` : ''}<button id="ask-later" title="Save the sentence">${ic('bookmark')}<span>Mark</span></button></div>`);
  let cur = mode;
  let sel = text;
  // The paste box is for an answer from another AI app, which may have been asked before this window opened.
  let wantPaste = true;
  const part = () => (sameWords(text.replace(/\s+/g, ' ').trim(), sentence) ? [] : [text.replace(/\s+/g, ' ').trim()]);
  const build = () => cur === 'drill'
    ? drillPrompt({ sentence, focus: part(), note: $('ask-q').value, context: sel === context ? context : around })
    : aiPrompt({ text: sel, sentence: sel === text ? sentence : '', context, mode: cur, question: $('ask-q').value });
  const toCopy = () => forPaste(build());
  // A Break down answer is the sentence's explanation and comes up in review; the others are kept with the sentence beside it,
  // and the first of them stands as the explanation until there is a Break down one.
  const keepAnswer = async (t, mode, q) => {
    const a = readingPlace();
    const out = $('ask-out');
    const k = await keepSentence(sentence, part().join(' '), mode === 'drill' ? q : '');
    if (!k) { toast('No sentence found here.'); return false; }
    const first = !hasExplanation(k.w);
    if (mode === 'drill') await keepDrill(k.w, t);
    else await keepOther(k.w, { mode, q: String(q || '').trim(), part: part().join(' '), text: t });
    await keepTypedNote($('ask-note'), k.w.id);
    await refreshSaved(); refreshKnown(); refreshBadge();
    toast(mode === 'drill' || first ? 'Saved with the sentence. It comes up in review.' : 'Saved with the sentence.');
    if (!out.isConnected) return false;
    // The Saved sentence row comes in above the answer: the line being read stays where it is.
    const top = out.getBoundingClientRect().top;
    await paintSentStrip($('ask-sent'), sentence);
    if (!out.hidden) $('sheet-body').scrollTop += out.getBoundingClientRect().top - top;
    holdPlace(a);
    return true;
  };
  const hideOut = () => { const out = $('ask-out'); out.hidden = true; out.innerHTML = ''; wantPaste = true; refresh(); };
  const refresh = () => {
    $('ask-pre').textContent = toCopy();
    $('ask-paste').hidden = !wantPaste;
    document.querySelectorAll('.modes button').forEach((b) => b.classList.toggle('primary', b.dataset.mode === cur));
  };
  document.querySelectorAll('.modes button').forEach((b) => (b.onclick = () => { if (cur !== b.dataset.mode) wantPaste = true; cur = b.dataset.mode; if (cur === 'free') $('ask-q').focus(); refresh(); }));
  // The question type to start with may sit past the edge of its row.
  { const mb = $('sheet-body').querySelector('.modes .primary'), row = mb && mb.parentElement; if (mb && mb.getBoundingClientRect().right > row.getBoundingClientRect().right) row.scrollLeft += mb.getBoundingClientRect().left - row.getBoundingClientRect().left - 8; }
  $('ask-q').oninput = refresh;
  if ($('ask-phrase')) $('ask-phrase').onclick = () => openLookup({ phrase: text.replace(/\s+/g, ' ').trim(), index });
  $('ask-later').onclick = () => saveSentence(sentence, text, $('ask-q').value, noteTouched($('ask-note')) ? noteText($('ask-note')) : null);
  // As Later in the word sheet: the words are kept under their dictionary form and looked up when you get to them.
  if ($('ask-pend')) $('ask-pend').onclick = async () => {
    const p = text.replace(/\s+/g, ' ').trim();
    const a = readingPlace();
    $('ask-pend').disabled = true;
    const same = sameWordIn(p, await store.words());
    const pb = same ? null : await phraseBase(p).catch(() => null);
    const base = same ? same.word : pb && pb.sure ? pb.base : p.toLowerCase();
    const r = await store.saveWord({ lang: 'en', word: base, surface: p, meaning: '', sentence: sentenceAt(body, at), textId: state.text.id, textTitle: state.text.title, book: state.text.book || '', ref: { pending: true, plain: true } });
    if (noteTouched($('ask-note'))) await saveNote(noteText($('ask-note')));
    toast(r.created ? 'Saved to look up later.' : 'Already saved. Added the sentence.');
    await refreshSaved(); refreshKnown(); refreshBadge();
    closeKeepingPlace(a);
  };
  $('ask-ctx').onclick = () => { sel = context; $('ask-ctx').disabled = true; refresh(); toast('Paragraph added to the prompt.'); };
  wireSentTop(text.slice(0, 600));
  $('ask-copy').onclick = async () => {
    wantPaste = true;
    refresh();
    try { await navigator.clipboard.writeText(toCopy()); toast('Copied.'); }
    catch { $('ask-pre').parentElement.open = true; toast('Could not copy. Copy from the preview.'); }
  };
  $('ask-go').onclick = () => { wantPaste = true; refresh(); sendToAi(build()); };
  if ($('ask-run')) $('ask-run').onclick = async () => {
    const out = $('ask-out');
    out.hidden = false;
    showAnswer(out);
    if (!navigator.onLine) { out.textContent = 'You are offline. The AI answer needs a connection. Copy the prompt and ask later.'; return; }
    const mode = cur, q = $('ask-q').value;
    const t = await streamInto(out, build());
    wantPaste = !t.trim();
    refresh();
    if (!t.trim()) { if (out.partial) $('ask-pt').value = out.partial; return; }
    offerSave(out, () => keepAnswer(t, mode, q), hideOut);
  };
  $('ask-keep').onclick = async () => {
    const t = unfence($('ask-pt').value);
    if (!t) return toast('Paste the answer first.');
    if (!await keepAnswer(t, cur, $('ask-q').value)) return;
    const out = $('ask-out');
    $('ask-pt').value = '';
    wantPaste = false;
    refresh();
    out.hidden = false;
    out.classList.add('md');
    out.innerHTML = renderMd(t);
    showAnswer(out);
  };
  const saveNote = async (m) => {
    const k = await keepSentence(sentence, part().join(' '), '');
    if (!k) { toast('No sentence found here.'); return false; }
    await keepMemo(k.w.id, m);
    await refreshSaved(); refreshKnown(); refreshBadge();
    paintSentStrip($('ask-sent'), sentence);
    return true;
  };
  wireNote($('ask-note'), saveNote);
  store.words().then((ws) => fillNote($('ask-note'), ws.find((w) => w.kind === 'sent' && w.lang === 'en' && w.surface === sentence)));
  refresh();
  paintSentStrip($('ask-sent'), sentence);
}

// The base form of a single word, from the dictionary file when there is one ("looked" -> "look").
async function baseOf(w) {
  try { const d = await dictLookup(w); if (d && d.lemma && !/\s/.test(d.lemma)) return d.lemma; } catch {}
  return w.toLowerCase();
}

const NOTE = {
  network: 'Dictionary unreachable. Use the Naver button or type a meaning.',
  offline: 'Offline, and not looked up before. Tap Later and it fills in when you are back online.',
  notfound: 'No meaning found. Use the Naver button or type one.',
  phrase: 'Phrases are not looked up automatically. Use Naver or Ask AI, then type the meaning.',
};

// The saved sentence a word or a selection sits in: its explanation, edit and delete, without leaving the text.
async function paintSentStrip(el, sentence) {
  if (!el) return;
  const clean = String(sentence || '').replace(/\s+/g, ' ').trim();
  const list = clean ? (await store.words()).filter((w) => w.kind === 'sent' && w.lang === 'en' && w.surface && (clean.includes(w.surface) || w.surface.includes(clean))) : [];
  if (!el.isConnected) return;
  el.hidden = !list.length;
  el.innerHTML = list.map((w) => `<div class="saved" data-sid="${w.id}"><div class="row between"><b>Saved sentence</b><div class="acts2">${hasExplanation(w) || w.drill ? iconBtn('sentence', 'Show explanation', 'data-ss-show', 'sm') : iconBtn('sparkle', 'Get an explanation', 'data-ss-show', 'sm')}${iconBtn('edit', 'Edit saved sentence', 'data-ss-edit', 'sm')}${iconBtn('trash', 'Delete saved sentence', 'data-ss-del', 'sm danger')}</div></div><div class="md" data-ss-out hidden></div><div data-ss-ans></div></div>`).join('');
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    const box = b && b.closest('[data-sid]');
    if (!box) return;
    const w = (await store.words()).find((x) => x.id === box.dataset.sid);
    if (!w) return paintSentStrip(el, sentence);
    const after = async () => { await refreshSaved(); refreshKnown(); refreshBadge(); paintSentStrip(el, sentence); };
    if (b.hasAttribute('data-ss-show')) {
      const out = box.querySelector('[data-ss-out]');
      const ans = box.querySelector('[data-ss-ans]');
      if (!out.hidden) { out.hidden = true; ans.innerHTML = ''; return; }
      paintAnswers(ans, w);
      return drillInto(out, w);
    }
    if (b.hasAttribute('data-ss-edit')) { if (await editWord(w, box)) after(); return; }
    if (b.hasAttribute('data-ss-del') && confirm(`Delete “${shownWord(w)}”?`)) { await store.deleteWord(w.id); toast('Deleted.'); after(); }
  };
}

// The other spelling of a word, each looked up as it is spelled: "polished" opened as itself offers "polish", "running" opened
// as "run" offers "running", and "polish" picked out of "polished" offers "polished". Only spellings the dictionary has are offered.
async function paintForms(ctx, data) {
  const el = $('lk-forms');
  if (!el || ctx.multi || ctx.free || isNumber(ctx.phrase)) return;
  const bare = (w) => recKey(w).replace(/^[^a-z]+|[^a-z]+$/g, '');
  const surf = bare(ctx.phrase);
  const from = ctx.whole ? bare(ctx.whole) : surf;
  const shown = String(data.lemma || surf).toLowerCase();
  const known = new Set([...ctx.knownForms, ...(data.forms || [])]);
  const own = data.source === 'dict' || !!(await dictMeta());
  // The web lookup already tried these and kept the ones it found in data.forms.
  const tried = own ? [] : ctx.exact ? [surf] : candidates(surf).slice(0, 4);
  const opts = [...new Set([...known, surf, from, ...candidates(from).slice(0, 4)])].filter((f) => f && f !== shown);
  const have = [];
  for (const f of opts) {
    if (known.has(f)) { have.push(f); continue; }
    if (tried.includes(f)) continue;
    const d = own ? await dictLookup(f, { exact: true }).catch(() => null) : await lookupEnglish(f, fetch, { exact: true, google: false }).catch(() => null);
    if (ctx.seq !== state.lookupSeq) return;
    if (d && d.ok) have.push(f);
  }
  if (ctx.seq !== state.lookupSeq || !el.isConnected) return;
  el.hidden = !have.length;
  el.innerHTML = have.length ? `<span class="muted">Look up as</span>${have.map((f) => `<button class="chip" data-form="${esc(f)}">${esc(f)}</button>`).join('')}` : '';
  el.onclick = (e) => {
    const b = e.target.closest('[data-form]');
    if (b) openLookup({ phrase: b.dataset.form, index: ctx.index, todo: ctx.todo, noAi: ctx.noAi, exact: true, knownForms: [...new Set([...known, ...have, shown])], whole: ctx.whole });
  };
}

// The tools of the word and sentence sheets: one row in the order picked in Edit buttons, the rest under More.
const BTN_KEY = 'wb-buttons';
const askModes = () => ['drill', ...Object.keys(ASK_MODES)];
let btnLayout = readLayout(null, askModes());
try { btnLayout = readLayout(localStorage.getItem(BTN_KEY), askModes()); } catch {}
const BTN_INFO = {
  word: { sentence: ['swap', 'Sentence'], topic: ['check', 'Topic', 'while reading'], naver: ['naver', 'Naver'], web: ['globe', 'Web'], images: ['image', 'Images'], ai: ['sparkle', 'Ask AI'], copyq: ['qcopy', 'Copy question'] },
  sent: { phrase: ['swap', 'Phrase', 'short selections'], para: ['para', 'Paragraph'], ai: ['sparkle', 'Ask AI'], copyq: ['qcopy', 'Copy question'] },
};
const tagB = (html, id) => html.replace(/^<(button|a) /, `<$1 data-b="${id}" `);
function btnRow(kind, html) {
  const c = btnLayout[kind];
  const one = (id) => (html[id] ? tagB(html[id], id) : '');
  return `<div class="tools strip" data-bset="${kind}">${c.shown.map(one).join('')}${markBtn('more', 'More', 'type="button" data-bm aria-expanded="false"')}</div>
    <div class="tools" data-bmore hidden>${c.more.map(one).join('')}${toolBtn('edit', 'Edit buttons', 'type="button" data-bedit')}</div>`;
}
// Moved, not drawn again: each button keeps what it was wired to.
function layRow(row) {
  const c = btnLayout[row.dataset.bset], box = row.nextElementSibling;
  const all = new Map([...row.querySelectorAll('[data-b]'), ...box.querySelectorAll('[data-b]')].map((e) => [e.dataset.b, e]));
  for (const id of c.shown) if (all.has(id)) row.insertBefore(all.get(id), row.querySelector('[data-bm]'));
  for (const id of c.more) if (all.has(id)) box.insertBefore(all.get(id), box.querySelector('[data-bedit]'));
}
document.addEventListener('click', (e) => {
  const m = e.target.closest('[data-bm]');
  if (m) {
    const box = m.parentElement.nextElementSibling;
    box.hidden = !box.hidden;
    m.setAttribute('aria-expanded', String(!box.hidden));
    return;
  }
  if (e.target.closest('[data-bedit]')) openButtonEditor();
});
function saveLayout(l) {
  btnLayout = readLayout(l, askModes());
  try { localStorage.setItem(BTN_KEY, JSON.stringify(btnLayout)); } catch {}
  document.querySelectorAll('[data-bset]').forEach(layRow);
}
// Opened over a sheet, it puts that sheet back as it was when closed.
function openButtonEditor() {
  const body = $('sheet-body');
  const back = !$('sheet').hidden && !koInSheet() && !body.contains($('edit-dlg')) ? { nodes: [...body.childNodes], cls: body.className, top: body.scrollTop } : null;
  if (back) body.replaceChildren();
  openSheet(`<div class="sh-top"><div class="row between"><b>Edit buttons</b><span class="hbtns">${iconBtn('x', 'Close', 'data-bclose', 'sm')}</span></div></div><div id="be-body" class="be"></div>`);
  body.classList.add('tall');
  const item = (kind, id, on) => {
    const [icon, label, note] = BTN_INFO[kind][id];
    return `<li data-id="${id}">${on ? `<span class="hd" aria-label="Drag to reorder" title="Drag to reorder">${ic('grip', 18)}</span>` : ''}${ic(icon, 18)}<span class="nm">${label}${note ? ` <span class="muted">(${note})</span>` : ''}</span><button type="button" data-mv>${on ? 'Move to More' : 'Show'}</button></li>`;
  };
  const list = (kind, title) => `<h3>${title}</h3><div class="grp">Shown</div><ul data-k="${kind}" data-on="1">${btnLayout[kind].shown.map((id) => item(kind, id, true)).join('')}</ul>
    <div class="grp">In More</div><ul data-k="${kind}" data-on="0">${btnLayout[kind].more.map((id) => item(kind, id, false)).join('')}</ul>`;
  const paint = () => {
    const box = $('be-body');
    if (!box) return;
    box.innerHTML = `${list('word', 'Word')}${list('sent', 'Sentence')}
      <label class="fl">Question type to start with<div class="picker"><select id="be-first">${askModes().map((m) => `<option value="${m}"${m === btnLayout.first ? ' selected' : ''}>${esc(modeLabel(m))}</option>`).join('')}</select></div></label>
      <div class="actions"><button type="button" id="be-reset">Reset</button></div>`;
    box.querySelectorAll('[data-mv]').forEach((b) => (b.onclick = () => {
      const ul = b.closest('ul');
      saveLayout(moveButton(btnLayout, ul.dataset.k, b.closest('li').dataset.id, ul.dataset.on === '1'));
      paint();
    }));
    box.querySelectorAll('ul[data-on="1"]').forEach(dragSort);
    $('be-first').onchange = () => saveLayout({ ...btnLayout, first: $('be-first').value });
    $('be-reset').onclick = () => { saveLayout(null); try { localStorage.removeItem(BTN_KEY); } catch {} paint(); };
  };
  // Dragged by its handle, a button takes the place it is let go at.
  const dragSort = (ul) => ul.querySelectorAll('.hd').forEach((h) => h.addEventListener('pointerdown', (e) => {
    const li = h.closest('li');
    e.preventDefault();
    li.classList.add('drag');
    const move = (ev) => {
      const after = [...ul.children].filter((x) => x !== li).find((x) => ev.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
      ul.insertBefore(li, after || null);
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      li.classList.remove('drag');
      const k = ul.dataset.k;
      saveLayout({ ...btnLayout, [k]: { ...btnLayout[k], shown: [...ul.children].map((x) => x.dataset.id) } });
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  }));
  paint();
  body.querySelector('[data-bclose]').onclick = () => {
    if (!back || !$('be-body')) return closeSheet();
    body.replaceChildren(...back.nodes);
    body.className = back.cls;
    document.querySelectorAll('[data-bset]').forEach(layRow);
    syncSheetPad();
    body.scrollTop = back.top;
  };
}
$('set-buttons').onclick = () => openButtonEditor();

function buildLookupSheet(ctx, data) {
  const { phrase, sentence, lang } = ctx;
  const live = () => ctx.seq === state.lookupSeq;
  const hl = sentence ? esc(sentence).replace(esc(phrase), `<b>${esc(phrase)}</b>`) : '';
  const html = `<div class="sh-top"><div class="row between"><div><span class="word" id="lk-word">${esc(phrase)}</span><span class="ph" id="lk-ph"></span> ${SAY()}</div>${ctx.free ? '' : `<span class="hbtns">${iconBtn('copy', 'Copy the selected text', 'data-copytext', 'sm')}${iconBtn('down', 'Collapse', 'data-fold', 'sm')}${iconBtn('x', 'Close', 'data-close', 'sm')}</span>`}</div>
    <div id="lk-forms" class="forms" hidden></div>
    ${btnRow('word', {
      sentence: sentence && lang === 'en' ? markBtn('swap', 'Sentence', 'id="btn-drill"') : '',
      topic: ctx.free ? '' : `<button type="button" class="tl" id="lk-kind" aria-pressed="false" title="Save as a topic">${ic('check', 18)}<span>Topic</span></button>`,
      naver: markLink('naver', 'Naver', naverUrl(phrase, lang), 'id="lk-naver"'),
      web: markLink('globe', 'Web', refSearchUrl(phrase), 'id="lk-search"'),
      images: markLink('image', 'Images', imgSearchUrl(phrase), 'id="lk-imgs"'),
      ai: markBtn('sparkle', 'Ask AI', 'id="btn-ai"'),
      copyq: markBtn('qcopy', 'Copy question', 'id="btn-copy"'),
    })}
    </div>
    <div id="lk-saved" class="saved" hidden></div>
    <div id="lk-sent" hidden></div>
    <div id="lk-cands" class="cands"></div>
    <details class="pvw" id="lk-simf" hidden><summary>Similar words <span class="muted" id="lk-simn"></span></summary><div id="lk-sim" class="sim"></div></details>
    ${ctx.free ? '' : refFields('lk') + picField('lk')}
    <input class="meaning" id="my-meaning" placeholder="Your own meaning (optional)" autocomplete="off">
    ${noteBox('lk-note', false)}
    <p id="lk-status" class="muted"></p>
    <div id="lk-ref" class="row" hidden><button id="btn-ref">${ic('sparkle')}<span>${hasKey(state.settings) ? 'Explain this topic in context' : 'Look up this topic'}</span></button></div>
    <div id="lk-aiw" class="row" hidden><button id="btn-aiw">${ic('sparkle')}<span>${ctx.free ? 'Ask AI for the meaning' : 'Write the meaning in context'}</span></button></div>
    <div id="lk-retry" class="row" hidden><button id="btn-retry-ko">${ic('refresh')}<span>Retry Korean meaning</span></button></div>
    <details class="pvw" id="lk-full" hidden><summary>Full entry</summary><div id="lk-full-body"></div></details>
    ${hl ? `<div class="sent sx"><span>${hl}</span>${canSpeak() ? iconBtn('speaker', 'Listen to sentence', 'data-say-sent', 'sm') : ''}</div>` : ''}
    <div class="actions">
      <button class="primary" id="btn-save">${ic('check')}<span>Save</span></button>
      <button id="btn-later" title="Save only the word and look it up later">${ic('clock')}<span>Later</span></button>
      ${sentence ? `<button id="btn-sent" title="Save the sentence">${ic('bookmark')}<span>Mark</span></button>` : ''}
    </div>`;
  // Typed in the Look up tab: the panel sits under the box like a Korean result, not over the screen.
  // Only one panel may hold the lk- ids at a time, or the lookup paints into the hidden one.
  if (ctx.free) { if (!koInSheet()) { closeSheet(); $('sheet-body').innerHTML = ''; } $('ko-result').innerHTML = `<div class="lkin">${html}</div>`; $('ko-result').hidden = false; }
  else { if ($('ko-result').querySelector('.lkin')) { $('ko-result').innerHTML = ''; $('ko-result').hidden = true; } openSheet(html); }
  const root = ctx.free ? $('ko-result') : $('sheet-body');
  if ($('lk-kind')) $('lk-kind').addEventListener('click', () => {
    data.kindTouched = true;
    lkSetRef(!lkRef());
    paintLookup(ctx, data);
    // As in the Look up tab, a topic brings its Wikipedia pages, with their pictures.
    if (lkRef() && !data.refsDone && navigator.onLine) runRef({ ai: false }).then(() => { if (live() && $('btn-ref')) $('btn-ref').disabled = false; });
  });
  $('lk-cands').addEventListener('change', (e) => {
    const c = e.target.closest('input[type=checkbox]');
    if (!c) return;
    data.picked = [...$('lk-cands').querySelectorAll('input:checked')].map((x) => x.value);
    const onlyRef = data.picked.length && data.picked.every((t) => (data.cands || []).some((x) => x.text === t && x.pos === 'reference'));
    if (onlyRef && !data.kindTouched && !ctx.free) lkSetRef(true);
    lkPaintPic(data);
  });
  $('lk-sim').addEventListener('click', (e) => { const b = e.target.closest('[data-sim]'); if (b) openSimilar(b.dataset.sim); });
  if ($('lk-rtype')) {
    $('lk-rtype').onchange = () => { data.typeSet = true; };
    $('lk-review').onchange = () => { data.reviewSet = true; };
  }
  // Until one is picked here, the topic keeps the picture of the page ticked above.
  if ($('lk-pic')) data.paintPic = wirePicField('lk', { query: () => phrase, set: (d) => { data.pic = d; } });
  const refOf = (chosen) => {
    const u = (data.cands || []).find((x) => x.url && chosen.includes(x.text));
    // Topic picked by hand turns a saved word into a topic; picked by itself from the meanings it does not.
    return { rtype: $('lk-rtype').value, typePicked: true, ctx: '', url: u ? u.url : '', review: $('lk-review').checked, pending: false, ...(data.kindTouched ? {} : { keepKind: true }) };
  };
  // A topic written with a capital is a name or an abbreviation, and its dictionary base form is another word (Hons is not hon).
  const nameAsTyped = (p) => lkRef() && /\p{Lu}/u.test(p);
  const closeAfterSave = (anchor) => { if (ctx.free) ctx.free.done(); else closeKeepingPlace(anchor); };
  const afterSave = async (msg) => { const a = readingPlace(); toast(msg); await refreshSaved(); refreshKnown(); refreshBadge(); closeAfterSave(a); if (ctx.todo) setTimeout(() => gotoNextTodo(ctx.index), 350); };
  // Written before the word is saved, the note goes with Save or Later; on a saved word it can be saved by itself.
  const savedW = () => (data.saved && data.saved.kind !== 'sent' ? data.saved : null);
  wireNote($('lk-note'), (m) => (savedW() ? keepMemo(savedW().id, m) : false));
  const noteWith = (id) => (noteTouched($('lk-note')) ? keepMemo(id, noteText($('lk-note'))) : null);
  if ($('btn-sent')) $('btn-sent').onclick = () => saveSentence(sentence, phrase);
  if ($('btn-drill')) $('btn-drill').onclick = () => openAsk({ text: phrase, index: ctx.index, mode: 'drill' });
  $('btn-later').onclick = async () => {
    const same = lang === 'en' ? sameWordIn(phrase, await store.words()) : null;
    const base = same ? same.word : ctx.multi && !lkRef() && data.lemma ? data.lemma.toLowerCase() : lang === 'en' && !ctx.multi && !ctx.exact && !hasOwnMeaning(phrase) && !nameAsTyped(phrase) ? await baseOf(phrase) : phrase.toLowerCase();
    const r = await store.saveWord({ lang, word: base, surface: phrase, meaning: '', sentence, textId: ctx.textId, textTitle: ctx.textTitle, book: ctx.book, ref: lkRef() ? { pending: true } : { pending: true, plain: true } });
    await noteWith(r.word.id);
    await afterSave(r.created ? 'Saved to look up later.' : sentence ? 'Already saved. Added the sentence.' : 'Already saved.');
  };
  $('btn-save').onclick = async () => {
    const chosen = data.picked || (data.cands?.length ? [data.cands[0].text] : []);
    const meaning = joinMeanings(chosen, $('my-meaning').value);
    if (!meaning) return toast('Pick or type a meaning.');
    const lemma = data.saved && data.saved.kind !== 'sent' ? data.saved.word : ctx.multi && !lkRef() && data.lemma ? data.lemma.toLowerCase() : ctx.multi || ctx.exact || hasOwnMeaning(phrase) || /[-\u2010-\u2012]/.test(phrase) || nameAsTyped(phrase) ? phrase.toLowerCase() : (data.ai?.lemma) || data.lemma || phrase.toLowerCase();
    const pos = data.ai?.pos || data.senses?.[0]?.pos || data.ko?.groups?.[0]?.pos || '';
    const phonetic = data.prons ? pronForPos(data, pos) : data.phonetic;
    const anchor = readingPlace();
    const asRef = lkRef();
    const picU = asRef && data.pic === undefined ? (data.cands || []).find((x) => x.img && chosen.includes(x.text)) : null;
    let img = asRef && data.pic ? data.pic : '';
    let imgFail = false;
    if (picU) { try { img = await fetchShrunk(picU.img); } catch { imgFail = true; } }
    const r = await store.saveWord({ lang, word: lemma, surface: phrase, meaning, pos, phonetic: phonetic || '', phFor: data.phFor || '', phNative: data.phNative || null, sentence, textId: ctx.textId, textTitle: ctx.textTitle, book: ctx.book, ref: lkRef() ? refOf(chosen) : null, examples: (data.senses || []).map((x) => x.example).filter((x) => x && x.length < 160 && x.split(/\s+/).length >= 5).slice(0, 3) });
    if (img && r.word.kind === 'ref') await store.setMeta('img:' + r.word.key, img);
    let replaced = false;
    if (!r.created && data.saved && r.word.kind !== 'sent' && (data.preDone || !data.saved.meaning || data.saved.pending) && r.word.meaning !== meaning) {
      r.word.meaning = meaning;
      r.word.pending = false;
      delete r.word.found;
      await store.updateWord(r.word);
      replaced = true;
    }
    await noteWith(r.word.id);
    const stayed = asRef && r.word.kind !== 'ref';
    toast((r.madeRef ? 'Changed to a topic.' : r.created ? 'Saved.' : replaced ? 'Updated the meaning.' : r.addedMeaning ? 'Already saved. Added the new meaning.' : sentence ? 'Already saved. Added the sentence.' : 'Already saved.') + (stayed ? ` It stays a word${picU || img ? ', so the picture was not kept' : ''}.` : imgFail ? ' The picture could not be saved.' : ''));
    await refreshSaved();
    refreshKnown();
    refreshBadge();
    closeAfterSave(anchor);
    addPron(r.word.id);
    if (ctx.todo) setTimeout(() => gotoNextTodo(ctx.index), 350);
  };
  const sw = root.querySelector('[data-say]');
  if (sw) sw.onclick = () => say(ctx.phrase, 'en', data.phFor === ctx.phrase.toLowerCase() ? data.phonetic : '');
  const ss = root.querySelector('[data-say-sent]');
  if (ss) ss.onclick = () => say(ctx.sentence, 'en');
  $('btn-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(forPaste(aiPrompt({ word: phrase, sentence, context: ctx.context }))); toast('Copied.'); }
    catch { toast('Could not copy.'); }
  };
  $('btn-ai').onclick = () => sendToAi(aiPrompt({ word: phrase, sentence, context: ctx.context }));
  $('btn-retry-ko').onclick = async () => {
    $('btn-retry-ko').disabled = true;
    const ko = await translateGoogle(data.lemma || ctx.phrase, 'en', 'ko', fetch, { tries: 6 });
    if (!live()) return;
    $('btn-retry-ko') && ($('btn-retry-ko').disabled = false);
    if (ko) { data.ko = ko; paintLookup(ctx, data); } else toast('Still could not load. The translation service may be busy or blocked on this network. Try the Naver button, or tap Later.');
  };
  const runRef = async ({ ai }) => {
    $('btn-ref').disabled = true;
    const jobs = [];
    if (!data.refsDone) jobs.push(lookupReference(ctx.phrase, fetch, ['en', 'ko']).then((r) => { data.refs = r; data.refsDone = true; }));
    if (ai && hasKey(state.settings) && !data.refAi) {
      data.refBusy = true;
      jobs.push(aiRef(state.settings, { word: ctx.phrase, sentence: ctx.sentence, context: ctx.context }).then((r) => { data.refAi = r; }).catch((e) => { data.aiError = e.message || 'AI request failed.'; }));
    }
    paintLookup(ctx, data);
    await Promise.all(jobs);
    if (!live()) return;
    data.refBusy = false;
    if (!data.refs?.length && !data.refAi) toast('Nothing found. Try the search link.');
    paintLookup(ctx, data);
  };
  $('btn-ref').onclick = () => runRef({ ai: true });
  if (!ctx.free) paintSentStrip($('lk-sent'), sentence);
  const capital = /^[A-Z]/.test(phrase) && !sentence.trimStart().startsWith(phrase);
  if (capital) runRef({ ai: false }).then(() => { if (live()) $('btn-ref').disabled = false; });
  paintLookup(ctx, data);
}

// The whole entry from the dictionary file, one dictionary at a time, as it is in the file.
function paintFull(full) {
  const el = $('lk-full');
  if (!el) return;
  el.hidden = !full.length;
  const key = full.map((f) => f.tag + f.text.length).join();
  if (el.dataset.k === key) return;
  el.dataset.k = key;
  el.open = true;
  const body = $('lk-full-body');
  let last = '';
  try { last = localStorage.getItem('wb-ftab') || ''; } catch {}
  const paint = (want) => { body.innerHTML = fullHtml(full, want); };
  paint(last);
  body.onclick = (e) => {
    const b = e.target.closest('[data-ftab]');
    if (!b) return;
    const i = +b.dataset.ftab, t = tabsOf(full).tabs[i];
    if (!t) return;
    try { localStorage.setItem('wb-ftab', t.tag); } catch {}
    paint(i);
  };
}

// Words of like meaning from Datamuse. The dictionary's own list is odd senses first ("nicked, pinched" for walk), so it only tops up.
async function synonymsOf(word, given = []) {
  const got = await lookupSimilar(word);
  if (got.length < 4) got.push(...given);
  const own = String(word).toLowerCase();
  return [...new Set(got)].filter((s) => s !== own);
}
const simChips = (list, saved) => list.map((s) => `<button type="button" class="chip" data-sim="${esc(s)}"${saved.has(s) ? ' title="Saved"' : ''}>${saved.has(s) ? ic('check', 14) : ''}${esc(s)}</button>`).join('');
const openSimilar = (s) => resolveRef({ lang: 'en', word: s, surface: s });
function paintSim(data) {
  const box = $('lk-sim');
  if (!box) return;
  const list = lkRef() || !data.sim ? [] : data.sim.slice(0, 12);
  $('lk-simf').hidden = !list.length;
  if (!list.length) return;
  $('lk-simn').textContent = `(${list.length})`;
  box.innerHTML = simChips(list, state.savedEn);
}
async function showSimilar(li, w) {
  const box = document.createElement('div');
  box.className = 'simbox';
  box.innerHTML = '<div class="s">Looking for similar words…</div>';
  li.querySelector('.wf').before(box);
  const all = await store.words();
  let syns = [];
  if (w.lang === 'en' && w.kind !== 'ref') { const r = await lookup(w.word, 'en').catch(() => null); syns = await synonymsOf(w.word, (r && r.syns) || []); }
  const near = similarSaved(w, all, syns);
  const savedEn = new Set(all.filter((x) => x.lang === 'en').map((x) => x.word));
  const fresh = syns.filter((s) => !savedEn.has(s)).slice(0, 12);
  box.innerHTML = (near.length ? `<div class="s">Saved</div><div class="sim">${near.map((n) => `<button type="button" class="chip" data-simid="${esc(n.word.id)}" title="${esc(n.word.meaning || '')}">${esc(shownWord(n.word))}${n.shared.length ? ` <span class="muted">${esc(n.shared.slice(0, 2).join(', '))}</span>` : ''}</button>`).join('')}</div>` : '<div class="s">No similar saved words.</div>')
    + (fresh.length ? `<div class="s">Not saved yet</div><div class="sim">${simChips(fresh, savedEn)}</div>` : '');
}
async function gotoSaved(id) {
  let li = $('w-list').querySelector(`li[data-id="${CSS.escape(id)}"]`);
  if (!li) {
    const x = (await store.words()).find((y) => y.id === id);
    if (!x) return;
    $('w-search').value = x.word;
    wShown = PAGE;
    await renderWords();
    li = $('w-list').querySelector(`li[data-id="${CSS.escape(id)}"]`);
  }
  if (!li) return;
  li.scrollIntoView({ block: 'center', behavior: 'smooth' });
  li.classList.add('hl');
  setTimeout(() => li.classList.remove('hl'), 1600);
}

/* ---------- similar word sets ---------- */
// A set is studied on its own page in the Words tab: its rows of words, and one word at a time in the sheet.
let setPage = { at: 'list', id: '' };
let setLang = (() => { try { return localStorage.getItem('wb-setlang') === 'ko' ? 'ko' : 'en'; } catch { return 'en'; } })();
const langOf = (x) => (x && x.lang === 'ko' ? 'ko' : 'en');
const plural = (n, one) => `${n} ${n === 1 ? one : one + 's'}`;
function chooseSetLang(l) {
  setLang = l;
  try { localStorage.setItem('wb-setlang', l); } catch {}
}
function openSetPage(id) {
  chooseSetLang('ko');
  showTab('words');
  setPage = { at: 'set', id };
  showSets(true);
}
const setChip = (w) => `<button type="button" class="chip" data-sw="${esc(w.w)}">${esc(w.w)}${w.tag ? `<small>${esc(w.tag)}</small>` : ''}</button>`;
function showSets(on) {
  $('w-main').hidden = on;
  $('sets-view').hidden = !on;
  closeSheet();
  window.scrollTo(0, 0);
  if (on) paintSets(); else renderWords();
}
function goSets(at, id = '') { setPage = { at, id }; closeSheet(); window.scrollTo(0, 0); paintSets(); }
async function paintSets() {
  const box = $('sets-view');
  const sets = await store.sets();
  const cur = sets.find((x) => x.id === setPage.id) || null;
  if (setPage.at === 'edit') return paintSetEdit(box, cur);
  if (setPage.at === 'set' && cur) return paintSet(box, cur);
  setPage = { at: 'list', id: '' };
  const shown = sets.filter((x) => langOf(x) === setLang);
  box.innerHTML = `<div class="bar stop">${iconBtn('back', 'Back to words', 'data-sback')}<h1>Similar words</h1><button type="button" class="primary" data-snew>${ic('plus')}<span>New set</span></button></div>
    <div class="seg sm" role="group" aria-label="Language">${[['en', 'English'], ['ko', 'Korean']].map(([k, l]) => `<button type="button" data-slang="${k}"${k === setLang ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`).join('')}</div>
    <ul class="list">${shown.length ? shown.map((x) => { const n = allWords(x).length; return `<li data-sid="${esc(x.id)}"><div class="grow" data-sopen><div class="t">${esc(x.name || 'Untitled')}</div><div class="s">${n} ${n === 1 ? 'word' : 'words'}</div></div></li>`; }).join('') : '<li class="muted">Nothing here yet.</li>'}</ul>`;
}
function paintSet(box, set) {
  const n = lacking(set);
  if (langOf(set) === 'ko') {
    const koRow = (r) => `${r.name ? `<div class="sgrp">${esc(r.name)}</div>` : ''}<ul class="scf">${r.words.map((w) => `<li>${setChip(w)}<span>${esc(w.m || '')}</span></li>`).join('')}</ul>`;
    box.innerHTML = `<div class="bar stop">${iconBtn('back', 'Back to sets', 'data-sback')}<h1>${esc(set.name || 'Untitled')}</h1>${iconBtn('edit', 'Edit', 'data-sedit')}</div>
    <p class="muted">${plural(n.words, 'word')}</p>
    ${set.rows.map(koRow).join('')}`;
    return;
  }
  const rowHtml = (r) => `${r.name ? `<div class="sgrp">${esc(r.name)}</div>` : ''}<div class="srow">${r.words.map(setChip).join('')}</div>`;
  const main = set.rows.filter((r) => !r.look), look = set.rows.filter((r) => r.look);
  const miss = [n.ex ? `${n.ex} without an example` : '', n.cf ? `${n.cf} without words to tell apart` : ''].filter(Boolean).join(', ');
  box.innerHTML = `<div class="bar stop">${iconBtn('back', 'Back to sets', 'data-sback')}<h1>${esc(set.name || 'Untitled')}</h1>${iconBtn('edit', 'Edit', 'data-sedit')}</div>
    <p class="muted">${n.words} ${n.words === 1 ? 'word' : 'words'}</p>
    ${miss ? `<div class="notes"><div class="catman"><span>${esc(miss)}.</span><button type="button" data-sedit>Fill in</button></div></div>` : ''}
    ${set.scale ? '<div class="sscale"><span>Light</span><span>Strong</span></div>' : ''}
    ${main.map(rowHtml).join('')}
    ${look.length ? `<div class="saside">${look.map(rowHtml).join('')}</div>` : ''}`;
}
function openSetWord(set, term) {
  const w = findIn(set, term);
  if (!w) return;
  if (langOf(set) === 'ko') { const k = w.w.split(' / ')[0]; return resolveRef({ id: '', lang: 'ko', word: k, surface: k }); }
  const sayBtn = (t) => (canSpeak() ? iconBtn('speaker', 'Listen', `data-sayw="${esc(t)}"`, 'sm') : '');
  openSheet(`<div class="row between"><b class="sword">${esc(w.w)}${w.tag ? ` <span class="muted">${esc(w.tag)}</span>` : ''}</b><span class="hbtns">${sayBtn(w.w.split(' / ')[0])}${iconBtn('x', 'Close', 'data-close', 'sm')}</span></div>
    ${w.m ? `<p>${esc(w.m)}</p>` : ''}
    ${w.ex ? `<p class="sex">${esc(w.ex)} ${sayBtn(w.ex)}</p>` : ''}
    ${(w.cf || []).length ? `<div class="fl">Easy to mix up</div><ul class="scf">${w.cf.map((c) => `<li>${findIn(set, c.w) ? `<button type="button" class="chip" data-sw="${esc(c.w)}">${esc(c.w)}</button>` : `<b>${esc(c.w)}</b>`}<span>${esc(c.d)}</span></li>`).join('')}</ul>` : ''}
    <div class="tools">${markBtn('search', 'Look up', `data-slook="${esc(w.w.split(' / ')[0])}"`)}</div>`);
  $('sheet-body').querySelectorAll('[data-sw]').forEach((b) => (b.onclick = () => openSetWord(set, b.dataset.sw)));
  $('sheet-body').querySelector('[data-slook]').onclick = (e) => openSimilar(e.currentTarget.dataset.slook);
}
function paintSetEdit(box, set) {
  const lang = set ? langOf(set) : setLang;
  const ko = lang === 'ko';
  const relay = ko ? cleanRelayUrl(state.settings.relay) : '';
  box.innerHTML = `<div class="bar stop">${iconBtn('back', 'Back', 'data-sback')}<h1>${set ? 'Edit set' : ko ? 'New Korean set' : 'New set'}</h1>${set ? iconBtn('trash', 'Delete', 'data-sdel', 'danger') : ''}</div>
    <label class="fld" for="st-name">Name</label>
    <div class="row st-row"><input id="st-name" autocomplete="off" placeholder="${ko ? 'e.g. 비웃다' : 'e.g. 비웃다 or scoff'}">${hasKey(state.settings) ? iconBtn('sparkle', 'Ask AI', 'id="st-ask"') : ''}${iconBtn('qcopy', 'Copy question', 'id="st-copy"', hasKey(state.settings) || relay ? '' : 'primary')}${relay ? iconBtn('dict', 'From dictionary', 'id="st-dict"') : ''}</div>
    <div id="st-out" class="sent" hidden></div>
    <div id="st-paste" hidden><textarea id="st-pt" rows="5" placeholder="Paste the answer here"></textarea><div class="row"><button type="button" id="st-use">${ic('check')}<span>Use answer</span></button></div></div>
    <label class="fld">List<textarea id="st-text" rows="14" spellcheck="false" placeholder="${ko ? '비웃다, 조소하다, 코웃음 치다' : 'word: meaning'}"></textarea></label>
    <p id="st-read" class="muted"></p>
    <details id="st-left" class="pvw" hidden><summary></summary><pre></pre></details>
    <div class="actions"><button type="button" class="primary" id="st-save">${ic('check')}<span>Save</span></button><button type="button" id="st-cancel">Cancel</button></div>`;
  let scale = !!(set && set.scale);
  $('st-name').value = set ? set.name || '' : '';
  $('st-text').value = set ? setText(set) : '';
  const read = () => parseSet($('st-text').value, lang);
  const paintRead = () => {
    const r = read();
    const n = lacking(r);
    $('st-read').textContent = !n.words ? '' : ko ? `${r.rows.length > 1 ? plural(r.rows.length, 'row') + ', ' : ''}${plural(n.words, 'word')}${n.m ? ` · ${n.m} without a note` : ''}.` : `${r.rows.length} ${r.rows.length === 1 ? 'row' : 'rows'}, ${n.words} ${n.words === 1 ? 'word' : 'words'}${n.ex ? ` · ${n.ex} without an example` : ''}${n.cf ? ` · ${n.cf} without words to tell apart` : ''}.`;
    const lb = $('st-left');
    lb.hidden = !r.left.length;
    lb.querySelector('summary').textContent = `${r.left.length} ${r.left.length === 1 ? 'line' : 'lines'} not read`;
    lb.querySelector('pre').textContent = r.left.join('\n');
  };
  // With words in the list the AI fills in what is missing; with none it makes the list from the name.
  const question = () => {
    const r = read();
    if (allWords(r).length) return ko ? fillKoPrompt(r) : fillPrompt(r);
    const name = $('st-name').value.trim();
    if (!name) { toast('Write a name first.'); $('st-name').focus(); return ''; }
    return ko ? makeKoPrompt(name) : makePrompt(name);
  };
  const useAnswer = (t) => {
    const ans = parseSet(unfence(t), lang);
    const cur = read();
    if (!allWords(ans).length) { toast('No words found in the answer.'); return false; }
    if (allWords(cur).length) {
      const f = fillSet(cur, ans);
      $('st-text').value = setText(f.set);
      toast(f.filled ? `Filled in ${f.filled} ${f.filled === 1 ? 'part' : 'parts'}. Save to keep them.` : 'The answer had nothing to add.');
    } else {
      $('st-text').value = setText(ans);
      scale = !ko;
      if (!$('st-name').value.trim()) $('st-name').value = ans.rows[0].words[0].w;
      toast('Save to keep the list.');
    }
    paintRead();
    return true;
  };
  $('st-text').oninput = paintRead;
  if ($('st-dict')) $('st-dict').onclick = async () => {
    const r = read();
    const have = allWords(r);
    const name = $('st-name').value.trim() || (have[0] && have[0].w) || '';
    if (!name) { toast('Write a name first.'); $('st-name').focus(); return; }
    if (!navigator.onLine) return toast('You are offline.');
    $('st-dict').disabled = true;
    const got = await koSimilarRelay(relay, name);
    $('st-dict').disabled = false;
    if (got === null) return toast('Could not reach the dictionary.');
    if (!got.length) return toast(`The dictionary lists no similar words for “${name}”.`);
    const keys = new Set(have.map((w) => termKey(w.w)));
    const add = [name, ...got].filter((x) => !keys.has(termKey(x)) && keys.add(termKey(x)));
    if (!add.length) return toast('The dictionary’s similar words are already in the list.');
    const cur = $('st-text').value.trimEnd();
    $('st-text').value = (cur ? cur + '\n' : '') + add.join('\n');
    paintRead();
    toast(`Added ${plural(add.length, 'word')}. Save to keep them.`);
  };
  $('st-copy').onclick = async () => {
    const q = question();
    if (!q) return;
    $('st-paste').hidden = false;
    try { await navigator.clipboard.writeText(forPaste(q)); toast('Copied. Ask any AI and paste its answer here.'); }
    catch { $('st-pt').value = forPaste(q); $('st-pt').select(); toast('Could not copy. Copy the question from the box.'); }
  };
  $('st-use').onclick = () => { if ($('st-pt').value.trim() && useAnswer($('st-pt').value)) { $('st-pt').value = ''; $('st-paste').hidden = true; } };
  if ($('st-ask')) $('st-ask').onclick = async () => {
    const q = question();
    if (!q) return;
    if (!navigator.onLine) return toast('You are offline. Copy the question and ask later.');
    const out = $('st-out');
    $('st-ask').disabled = true;
    const t = await streamInto(out, q);
    $('st-ask').disabled = false;
    if (!t.trim()) {
      if (out.partial) { $('st-paste').hidden = false; $('st-pt').value = out.partial; }
      return;
    }
    const cut = out.cut;
    if (useAnswer(t)) { out.hidden = !cut; out.innerHTML = cut ? '<p class="muted">The AI stopped before the end of this answer.</p>' : ''; }
  };
  $('st-save').onclick = async () => {
    const r = read();
    if (!allWords(r).length) return toast(ko ? 'Write at least one word.' : 'Write each word as "word: meaning".');
    const saved = await store.saveSet({ ...(set || {}), name: $('st-name').value.trim() || r.rows[0].words[0].w, rows: r.rows, scale, ...(ko ? { lang: 'ko' } : {}) });
    toast('Saved.');
    goSets('set', saved.id);
  };
  $('st-cancel').onclick = () => goSets(set ? 'set' : 'list', set ? set.id : '');
  paintRead();
}
$('w-sets-open').onclick = () => { setPage = { at: 'list', id: '' }; showSets(true); };
$('sets-view').addEventListener('click', async (e) => {
  const t = e.target;
  if (t.closest('[data-sback]')) {
    if (setPage.at === 'list') return showSets(false);
    if (setPage.at === 'edit' && setPage.id) return goSets('set', setPage.id);
    return goSets('list');
  }
  if (t.closest('[data-snew]')) return goSets('edit');
  const sl = t.closest('[data-slang]');
  if (sl) {
    chooseSetLang(sl.dataset.slang);
    return paintSets();
  }
  const open = t.closest('[data-sopen]');
  if (open) return goSets('set', open.closest('li').dataset.sid);
  const set = (await store.sets()).find((x) => x.id === setPage.id);
  if (!set) return;
  if (t.closest('[data-sedit]')) return goSets('edit', set.id);
  const sw = t.closest('[data-sw]');
  if (sw) return openSetWord(set, sw.dataset.sw);
  if (t.closest('[data-sdel]') && confirm('Delete this set?')) {
    await store.deleteSet(set.id);
    goSets('list');
    toast('Set deleted.', { label: 'Undo', run: async () => { await store.restoreSet(set); goSets('set', set.id); } });
  }
});

// The topic fields of the edit window, offered wherever a topic is saved.
const typeOptions = () => ['', ...REF_TYPES].map((t) => `<option value="${t}">${t || 'No type'}</option>`).join('');
function refFields(id) {
  return `<div class="reff" id="${id}-reff"><label>Type<select id="${id}-rtype">${typeOptions()}</select></label><label class="chk"><input type="checkbox" id="${id}-review"><span>Include in review</span></label></div>`;
}
// The kind the AI picked, else a guess from the short lines: the AI's kind in words, and the Wikipedia lines ticked. Never the meaning.
function topicType(refAi, wikiLines) {
  if (refAi && REF_TYPES.includes(refAi.kind)) return refAi.kind;
  return guessRefType(refAi && refAi.type, ...wikiLines, refAi && refAi.what);
}
// The picture box of the edit window, offered wherever a topic is saved.
function picField(id) {
  return `<div class="fl picf" id="${id}-pic">Picture
      <div class="photo-row tools"><img id="${id}-img" alt="" hidden>${toolBtn('image', 'Search', `type="button" id="${id}-imgfind"`)}${markBtn('trash', 'Remove', `type="button" id="${id}-imgdel" hidden`, 'danger')}</div>
      <input id="${id}-imgurl" type="url" placeholder="Or paste a picture link, or the picture itself" autocomplete="off">
      <div id="${id}-imgres" class="imgres" hidden></div>
    </div>`;
}
// set gets the picture picked, or '' when it is removed. The returned paint shows a picture without picking it.
function wirePicField(id, { query, shown = '', set, pasteOn = null, when = () => true }) {
  const paint = (d) => { $(id + '-img').hidden = !d; if (d) $(id + '-img').src = d; $(id + '-imgdel').hidden = !d; };
  const pick = async (get) => { try { const d = await get(); set(d); paint(d); $(id + '-imgurl').value = ''; return true; } catch { toast('That picture could not be loaded. Some sites block it. Copy the picture and paste it here instead.'); return false; } };
  paint(shown);
  $(id + '-imgdel').onclick = () => { set(''); paint(''); };
  $(id + '-imgres').hidden = true;
  $(id + '-imgfind').onclick = async () => {
    const box = $(id + '-imgres');
    box.hidden = false;
    box.innerHTML = '<span class="muted">Searching…</span>';
    const q = query();
    let list = [];
    try { list = await searchCommons(q); } catch { box.innerHTML = '<span class="muted">Could not search. Check your connection.</span>'; return; }
    box.innerHTML = (list.length ? list.map((x, i) => `<button type="button" data-i="${i}" title="${esc(x.title)}"><img src="${esc(x.thumb)}" alt="${esc(x.title)}" loading="lazy"></button>`).join('') : '<span class="muted">No pictures found here.</span>') + `<div class="more">${toolLink('link', 'Google', imgSearchUrl(q))}</div>`;
    box.onclick = (ev) => { const b = ev.target.closest('button[data-i]'); if (b) pick(() => fetchShrunk(list[Number(b.dataset.i)].thumb)).then((ok) => { if (ok) box.hidden = true; }); };
  };
  $(id + '-imgurl').value = '';
  $(id + '-imgurl').onchange = () => { const u = $(id + '-imgurl').value.trim(); if (u) pick(() => fetchShrunk(u)); };
  (pasteOn || $(id + '-imgurl')).onpaste = (ev) => { const f = [...(ev.clipboardData ? ev.clipboardData.items : [])].find((i) => i.type.startsWith('image/')); if (f && when()) { ev.preventDefault(); pick(() => shrinkImage(f.getAsFile())); } };
  return paint;
}

const lkRef = () => !!$('lk-kind') && $('lk-kind').getAttribute('aria-pressed') === 'true';
function lkPaintPic(data) {
  if (!$('lk-pic')) return;
  $('lk-pic').hidden = !lkRef();
  $('lk-reff').hidden = !lkRef();
  const was = data.saved && data.saved.kind === 'ref' ? data.saved : null;
  if (!data.typeSet) $('lk-rtype').value = (was && was.rtype) || topicType(data.refAi, (data.cands || []).filter((x) => x.url && [...$('lk-cands').querySelectorAll('input:checked')].some((i) => i.value === x.text)).map((x) => x.text));
  if (!data.reviewSet) $('lk-review').checked = !!(was && was.review);
  if (data.pic !== undefined || !data.paintPic) return;
  const on = [...$('lk-cands').querySelectorAll('input:checked')].map((x) => x.value);
  data.paintPic(((data.cands || []).find((x) => x.img && on.includes(x.text)) || {}).img || '');
}
function lkSetRef(on) {
  const b = $('lk-kind');
  if (!b) return;
  b.setAttribute('aria-pressed', String(on));
  b.classList.toggle('on', on);
}

function paintLookup(ctx, data) {
  if (!$('lk-cands')) return;
  data.cands = buildCandidates(data);
  if (lkRef()) data.cands.sort((a, b) => (b.pos === 'reference' && !!b.url) - (a.pos === 'reference' && !!a.url));
  if (data.saved && !data.saved.pending && data.saved.meaning && !data.preDone && data.dictDone && data.aiDone) {
    let rest = data.saved.meaning;
    data.picked = [];
    for (const c of data.cands) if (rest.includes(c.text)) { data.picked.push(c.text); rest = rest.replace(c.text, ''); }
    rest = rest.split('/').map((x) => x.trim()).filter(Boolean).join(' / ');
    const mm = $('my-meaning');
    if (rest && mm) mm.value = rest + (mm.value.trim() ? ' / ' + mm.value.trim() : '');
    data.preDone = true;
  }
  const pick = data.picked || (data.cands[0] ? [data.cands[0].text] : []);
  $('lk-word').textContent = (!ctx.multi && !ctx.exact && data.ai?.lemma) || data.lemma || ctx.phrase;
  $('lk-ph').textContent = [data.phonetic, data.phNative && `${data.phNative.lang} ${data.phNative.ipa}`].filter(Boolean).join('  ·  ');
  if (data.cands.length && pick.every((t) => data.cands.some((x) => x.text === t && x.pos === 'reference')) && !data.kindTouched && !ctx.free) lkSetRef(true);
  $('lk-cands').innerHTML = data.cands
    .map((c, i) => `<label class="cand"><input type="checkbox" value="${esc(c.text)}"${pick.includes(c.text) ? ' checked' : ''}><span class="tag t-${tagOf(c.label).toLowerCase()}" title="${esc(c.label)}">${tagOf(c.label)}</span><span class="ct">${lkRef() && c.img ? `<img class="thumb" src="${esc(c.img)}" alt="" loading="lazy" onerror="this.hidden=true">` : ''}${c.pos && c.pos !== c.label && c.pos !== 'reference' ? `<i>${esc(c.pos)}</i> ` : ''}${esc(c.text)}${c.ex ? `<span class="ex">“${esc(c.ex)}”</span>` : ''}${c.url ? ` <a class="ib sm" href="${esc(c.url)}" target="_blank" rel="noopener" aria-label="Open source" title="Open source">${ic('link', 14)}</a>` : ''}</span></label>`)
    .join('');
  lkPaintPic(data);
  paintSim(data);
  const wait = [];
  if (!data.dictDone) wait.push('Looking up');
  if (!data.aiDone) wait.push('Writing the meaning in context');
  let st = wait.length ? wait.join(' · ') + '…' : '';
  if (!wait.length && !data.cands.length) st = !navigator.onLine ? NOTE.offline : (!isNumber(ctx.phrase) && NOTE[data.error]) || NOTE.notfound;
  if (data.aiError) st += ` AI: ${data.aiError}`;
  if (data.ai?.note) st += ` ${data.ai.note}`;
  const koMissing = data.dictDone && !ctx.multi && !data.ko && !data.ai && ctx.lang === 'en' && !isNumber(ctx.phrase);
  if (koMissing && navigator.onLine) st = 'Korean meaning did not load. ' + st;
  if (data.dictDone && !data.ko && !data.ai && !navigator.onLine && data.cands.length) st = 'No Korean meaning offline. Read the English meaning, then write your own or tap Later. ' + st;
  $('lk-retry').hidden = !koMissing || !navigator.onLine;
  $('lk-aiw').hidden = !data.aiSkipped || !navigator.onLine || lkRef();
  $('lk-ref').hidden = !lkRef() || !navigator.onLine || !!data.refAi || (!hasKey(state.settings) && !!data.refsDone);
  if (data.refBusy) st = 'Explaining the topic…';
  if (data.refsDone && !data.refs?.length && !data.refAi && !data.refBusy && navigator.onLine) st += ' No Wikipedia page found for this topic. Try the web search button, or tap Later.';
  $('lk-status').textContent = st.trim();
  const nb = $('lk-note');
  const noteOn = !!(data.saved && data.saved.kind !== 'sent');
  if (nb) {
    nb.querySelector('.row').hidden = !noteOn;
    if (noteOn && nb.dataset.for !== data.saved.id) { nb.dataset.for = data.saved.id; fillNote(nb, data.saved); }
  }
  const sv = $('lk-saved');
  sv.hidden = !data.saved;
  if (data.saved) {
    const pend = !!data.saved.pending && !data.saved.meaning;
    if (pend) sv.innerHTML = `<div><b>Not looked up yet.</b> <span class="muted">Pick or type a meaning, then Save.</span></div><div class="acts2"><button data-lk-rm>${ic('trash', 16)}<span>Remove</span></button>${ctx.free ? '' : `<button data-lk-next>${ic('play', 16)}<span>Next</span></button>`}</div>`;
    else sv.innerHTML = `<div>Saved: <b>${esc(data.saved.meaning)}</b> <span class="muted">Save replaces it with what you pick below.</span></div><div class="acts2">${iconBtn('edit', 'Edit saved word', 'data-lk-edit', 'sm')}${iconBtn('trash', 'Delete saved word', 'data-lk-del', 'sm danger')}</div>`;
    sv.onclick = async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const w = data.saved;
      const live = () => ctx.seq === state.lookupSeq;
      const after = async () => {
        await refreshSaved(); refreshKnown(); refreshBadge();
        if (ctx.free) renderKoRecent();

        data.saved = (await store.words()).find((x) => x.id === w.id) || null;
        if (live()) paintLookup(ctx, data);
      };
      if (b.hasAttribute('data-lk-next')) { ctx.todo = true; return gotoNextTodo(ctx.index, true); }
      if (b.hasAttribute('data-lk-rm')) {
        await store.deleteWord(w.id);
        await refreshSaved(); refreshKnown(); refreshBadge();
        toast('Removed.');
        if (ctx.free) renderKoRecent();
        if (!live()) return;
        if (ctx.todo) return gotoNextTodo(ctx.index);
        data.saved = null;
        return paintLookup(ctx, data);
      }
      if (b.hasAttribute('data-lk-del')) {
        if (!confirm(`Delete “${shownWord(w)}”?`)) return;
        await store.deleteWord(w.id);
        return after();
      }
      if (b.hasAttribute('data-lk-edit') && await editWord(w, sv)) after();
    };
  }
  paintFull(data.full || []);
  const w = data.lemma || ctx.phrase;
  $('lk-naver').href = naverUrl(w, ctx.lang);
  if ($('lk-search')) $('lk-search').href = refSearchUrl(ctx.phrase);
}

$('sheet-body').addEventListener('click', async (e) => {
  if (!e.target.closest('[data-copytext]')) return;
  const t = state.copyText || '';
  try { await navigator.clipboard.writeText(t); toast('Copied.'); }
  catch {
    const ta = document.createElement('textarea');
    ta.value = t; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('Copied.'); } catch { toast('Could not copy.'); }
    ta.remove();
  }
});

/* ---------- edit dialog (all words) ---------- */
function fitDlg() {
  const dlg = $('edit-dlg'), v = window.visualViewport;
  if (!v) return;
  dlg.style.top = v.offsetTop + 'px';
  dlg.style.height = v.height + 'px';
}
if (window.visualViewport) { visualViewport.addEventListener('resize', () => !$('edit-dlg').hidden && fitDlg()); visualViewport.addEventListener('scroll', () => !$('edit-dlg').hidden && fitDlg()); }
function editWord(w0, li) {
  return new Promise(async (resolve) => {
    const dlg = $('edit-dlg');
    const w = await store.withLong(w0);
    const all = await store.words();
    $('ed-word').value = w.word;
    $('ed-meaning').value = w.meaning || '';
    fillPicker('ed-book', all.filter((x) => x.lang === w.lang).map((x) => bookOf(x)), bookOf(w), 'None');
    $('ed-chap').value = chapterOf(w);
    $('ed-chap-l').hidden = w.lang === 'ko';
    const isSentW = w.kind === 'sent';

    $('ed-word-l').firstChild.textContent = isSentW ? 'Sentence' : 'Word';
    $('ed-word').value = isSentW ? w.surface || w.word : shownWord(w);
    $('ed-mean-l').hidden = isSentW;
    $('ed-ph-row').hidden = isSentW;
    $('ed-ph').value = w.phonetic || '';
    $('ed-ph2-l').hidden = !w.phNative;
    $('ed-ph2').value = w.phNative ? w.phNative.ipa : '';
    $('ed-ph2-n').textContent = w.phNative ? `In ${w.phNative.lang} (${w.phNative.word})` : '';
    $('ed-sent').hidden = !isSentW;
    $('ed-focus').value = (w.focus || []).join('\n');
    $('ed-note').value = w.note || '';
    const ex = isSentW ? explanationOf(w) : null;
    const byAns = !!ex && ex.mode !== 'drill';
    $('ed-drill').value = ex ? ex.text : w.drill || '';
    $('ed-drill').parentElement.firstChild.textContent = byAns ? `Explanation · ${modeLabel(ex.mode)}` : 'Explanation';
    $('ed-memo').value = w.memo || '';
    const ansGone = new Set();
    $('ed-ans').hidden = !isSentW || !otherAnswers(w).length;
    $('ed-ans-list').innerHTML = isSentW ? answersHtml(otherAnswers(w), true) : '';
    $('ed-ans-list').onclick = (e) => {
      const b = e.target.closest('[data-ans-del]');
      if (!b) return;
      const d = b.closest('[data-at]');
      ansGone.add(Number(d.dataset.at));
      d.remove();
      $('ed-ans').hidden = !$('ed-ans-list').children.length;
    };
    let isRef = w.kind === 'ref';
    const paintKind = () => {
      $('ed-title').textContent = isSentW ? 'Edit sentence' : isRef ? 'Edit topic' : w.lang === 'ko' ? 'Edit Korean word' : 'Edit word';
      $('ed-ref').hidden = !isRef;
      $('ed-kind').querySelectorAll('button').forEach((b) => b.classList.toggle('on', (b.dataset.k === 'ref') === isRef));
    };
    $('ed-kind').hidden = isSentW;
    $('ed-kind').onclick = (e) => { const b = e.target.closest('button'); if (b) { isRef = b.dataset.k === 'ref'; paintKind(); } };
    paintKind();
    let photo;
    if (!$('ed-imgfind')) $('ed-pic').outerHTML = picField('ed');
    if (!isSentW) {
      $('ed-rtype').innerHTML = typeOptions();
      $('ed-rtype').value = w.rtype || '';
      $('ed-review').checked = !!w.review;
      wirePicField('ed', { query: () => $('ed-word').value.trim() || w.surface || w.word, shown: await store.getMeta('img:' + w.key, ''), set: (d) => { photo = d; }, pasteOn: $('edit-form'), when: () => isRef });
    } else {
      $('edit-form').onpaste = null;
      $('ed-imgurl').onchange = null;
    }
    const done = (ok) => { closeBookMan($('ed-book')); dlg.hidden = true; resolve(ok); };
    $('ed-cancel').onclick = () => done(false);
    $('ed-del').onclick = async () => {
      if (!confirm(`Delete “${isSentW ? (w.surface || w.word).slice(0, 80) : shownWord(w)}”?`)) return;
      await store.deleteWord(w.id);
      refreshBadge();
      done(true);
    };
    $('edit-form').onsubmit = async (e) => {
      e.preventDefault();
      const nw = $('ed-word').value.trim();
      if (!isSentW && nw && nw.toLowerCase() !== w.word && all.some((x) => x.lang === w.lang && x.id !== w.id && x.word === nw.toLowerCase())) { toast('That word already exists.'); return; }
      const nm = $('ed-meaning').value.trim();
      if (!nm && w.meaning && w.kind !== 'sent') {
        if (!confirm(`The meaning is empty. Delete “${shownWord(w)}”?\nCancel keeps editing.`)) return;
        await store.deleteWord(w.id);
        return done(true);
      }
      const oldKey = w.key;
      const oldImg = isSentW ? '' : await store.getMeta('img:' + oldKey, '');
      const u = { ...w };
      u.memo = $('ed-memo').value.replace(/^(\s*\n)+/, '').trimEnd();
      if (isSentW) {
        const s2 = nw.replace(/\s+/g, ' ');
        if (s2 && s2 !== (w.surface || w.word)) { u.word = s2; u.surface = s2; u.key = wordKey(u.lang, s2); if (all.some((x) => x.id !== w.id && x.key === u.key)) { toast('That sentence is already saved.'); return; } }
        u.focus = [...new Set($('ed-focus').value.split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean))];
        u.note = $('ed-note').value.trim();
        const d = unfence($('ed-drill').value);
        // An answer standing as the explanation stays an answer until it is changed here; changed, it is the explanation.
        if (byAns && d === unfence(ex.text)) u.drill = '';
        else { u.drill = d; if (byAns) ansGone.add(ex.at); }
        if (ansGone.size) { u.answers = (w.answers || []).filter((a) => !ansGone.has(a.at)); u.ansGone = [...(w.ansGone || []), ...ansGone].slice(-50); }
        if (d !== (byAns ? unfence(ex.text) : w.drill || '') || u.focus.join() !== (w.focus || []).join() || u.note !== (w.note || '')) delete u.drillStale;
      } else if (nw && nw !== shownWord(w)) { u.word = nw.toLowerCase(); u.key = wordKey(u.lang, u.word); u.surface = nw; if (nw !== u.word) u.cased = true; else delete u.cased; }
      if (!isSentW) {
        u.meaning = nm;
        u.phonetic = $('ed-ph').value.trim();
        if (w.phNative) { const p2 = $('ed-ph2').value.trim(); if (p2) u.phNative = { ...w.phNative, ipa: p2 }; else delete u.phNative; }
        // Cleared on purpose, so Fill pronunciations does not put it straight back.
        if (!u.phonetic && w.phonetic) u.phNone = Date.now();
        // Typed by hand, it belongs to the word as it now reads; left as it was, it still belongs to the old form.
        if (u.phonetic && u.phonetic !== (w.phonetic || '')) u.phFor = u.word;
        else if (u.phonetic && u.word !== w.word) u.phFor = w.phFor || w.word;
      }
      if (u.meaning && u.pending) { u.pending = false; delete u.found; }
      u.book = pickerValue('ed-book') || null;
      if (u.lang !== 'ko') u.chapter = $('ed-chap').value.trim() || null;
      delete u.group;
      if (isRef) {
        u.kind = 'ref';
        u.rtype = $('ed-rtype').value;
        u.review = $('ed-review').checked;
        if (u.meaning) { u.pending = false; delete u.found; }
      } else if (w.kind === 'ref') {
        // Back to a word: the topic fields go, the picture is kept in case it becomes a topic again.
        for (const k of ['kind', 'rtype', 'ctx', 'url', 'review']) delete u[k];
      }
      if (!isSentW) {
        const img = photo === undefined ? oldImg : photo;
        if (u.key !== oldKey) await store.backend.delete('meta', 'img:' + oldKey);
        if (img) await store.setMeta('img:' + u.key, img);
        else if (photo === '') await store.backend.delete('meta', 'img:' + u.key);
      }
      if (u.key !== oldKey) await store.tombstone('w:' + oldKey);
      await store.updateWord(u);
      if (pronStale(u)) addPron(u.id);
      done(true);
    };
    document.body.appendChild(dlg);
    dlg.hidden = false;
    fitDlg();
    (isSentW ? $('ed-drill') : $('ed-meaning')).focus();
  });
}

/* ---------- korean quick tab ---------- */
let koCat = '';
try { koCat = localStorage.getItem('wb-kocat') || ''; } catch {}
let koTimer;
let koCur = null;
// In Word mode an English entry opens the same word panel as in reading; Topic mode keeps one search for both.
const isEnEntry = (w) => koKind === 'word' && isEnglishEntry(w);
// A mark typed at the end (run!) does not make it a Korean entry.
const lookupEntry = (w, typing = false) => { const e = w.replace(/[!?,;:]+$/, ''); return isEnEntry(e) ? enLookup(e, typing) : koLookup(w); };
function enLookup(w, typing = false) {
  koCur = null;
  state.koSeq++;
  return openLookup({ phrase: w, index: 0, free: { book: koRememberCat, done: koDone, typing } });
}
// A word saved while reading keeps its text only on its sentences.
const tabWord = (w) => w.lang === 'ko' || (w.lang === 'en' && w.kind !== 'sent' && !(w.sentences || []).some((s) => s.textId));
$('ko-word').addEventListener('input', () => {
  clearTimeout(koTimer);
  const w = $('ko-word').value.trim();
  if (!w) { koCur = null; $('ko-result').hidden = true; return; }
  koTimer = setTimeout(() => lookupEntry(w, true), 700);
});
$('ko-word').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  clearTimeout(koTimer);
  const w = $('ko-word').value.trim();
  if (w) lookupEntry(w);
});

const KO_SRC = { ref: 'Wikipedia reference', mine: 'Saved', std: 'Standard Korean Dictionary', ai: 'AI, check it', dict: 'Dictionary', open: 'Urimalsaem (user-written)', wiki: 'Wikipedia', mt: 'Machine translation' };
const koSrcOf = (x) => (x.pos === 'machine translation' ? 'mt' : x.pos === '위키백과' ? 'wiki' : 'dict');
let koKind = 'word';
let koFor = ''; // id of the waiting card this search is for
try { koKind = localStorage.getItem('wb-kokind') === 'ref' ? 'ref' : 'word'; } catch {}
function paintKoKind() {
  $('ko-kind').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === koKind));
  $('ko-word').placeholder = koKind === 'ref' ? 'Type a topic: person, place, brand, food…' : 'Type a word in English or Korean, press Enter to look up';
}
$('ko-kind').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  koKind = b.dataset.k;
  try { localStorage.setItem('wb-kokind', koKind); } catch {}
  paintKoKind();
  koCur = null;
  const w = $('ko-word').value.trim();
  if (w) lookupEntry(w); else $('ko-result').hidden = true;
});
paintKoKind();

// Each source reports as soon as it answers, so the first meanings show up while slower ones are still loading.
async function koCandidates(w, onPart) {
  const relay = cleanRelayUrl(state.settings.relay);
  const got = { ai: null, dict: null, saved: null, std: [], open: [], refs: [], aiError: '' };
  const left = new Set(['ai', 'dict', 'saved', 'std', 'open', 'refs']);
  const part = (k) => (v) => { got[k] = v; left.delete(k); if (onPart) onPart(build(), [...left]); return v; };
  const never = () => null;
  const refsP = lookupReferenceDeep(w).then((refs) => Promise.all(refs.map(async (r) => {
    if (r.wlang !== 'en') return r;
    const k = await translateGoogle(r.desc || r.extract, 'en', 'ko').catch(never);
    return k && k.text ? { ...r, desc: k.text, extract: k.text } : r;
  })));
  await Promise.all([
    (hasKey(state.settings) ? aiKoWord(state.settings, w).catch((e) => { got.aiError = e.message || 'AI request failed.'; return null; }) : Promise.resolve(null)).then(part('ai')),
    lookup(w, 'ko').catch(never).then(part('dict')),
    store.words().then((all) => all.find((x) => x.lang === 'ko' && x.word === w.toLowerCase())).then(part('saved')),
    lookupRelay(relay, w, 'std').catch(() => []).then(part('std')),
    lookupRelay(relay, w, 'open').catch(() => []).then(part('open')),
    refsP.catch(() => []).then(part('refs')),
  ]);
  return build();
  function build() {
  const { ai, dict, saved, std, open, refs } = got;
  const list = [];
  const seen = new Set();
  const add = (src, def, pos = '', extra = {}) => {
    const t = String(def || '').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    list.push({ src, text: t, pos: src === 'mt' ? '' : pos, ...extra });
  };
  if (saved) add('mine', saved.meaning, saved.pos);
  std.forEach((x) => add('std', x.def, x.pos));
  if (ai && ai.ok) ai.senses.forEach((x) => add('ai', x.def, x.pos));
  if (dict && dict.ok) {
    const order = { dict: 0, wiki: 1, mt: 2 };
    dict.senses.filter((x) => koSrcOf(x) !== 'wiki').sort((a, b) => order[koSrcOf(a)] - order[koSrcOf(b)]).slice(0, 8).forEach((x) => add(koSrcOf(x), x.def, x.pos));
  }
  open.forEach((x) => add('open', x.def, x.pos));
  for (const r of refs) {
    add('ref', r.desc ? `${r.title}: ${r.desc}` : `${r.title}: ${r.extract}`, 'reference', { url: r.url, img: r.img || '' });
  }
  const rank = koKind === 'ref'
    ? { mine: 0, ref: 1, ai: 2, std: 3, dict: 4, open: 5, wiki: 6, mt: 7 }
    : { mine: 0, std: 1, ai: 2, dict: 3, open: 4, ref: 5, wiki: 6, mt: 7 };
  list.sort((a, b) => rank[a.src] - rank[b.src]);
  return { list, error: dict && !dict.ok ? dict.error : '', aiError: got.aiError };
  }
}

// Under a Korean result: the Korean sets the word is in, and the sets it can be added to.
let koSetPick = false;
async function paintKoSets(w) {
  const sets = (await store.sets()).filter((x) => langOf(x) === 'ko');
  const el = $('ko-sets');
  if (!el || $('ko-word').value.trim() !== w) return;
  const inSets = sets.filter((x) => findIn(x, w));
  const others = sets.filter((x) => !findIn(x, w));
  const chip = (x, attr) => `<button type="button" class="chip" ${attr}="${esc(x.id)}">${esc(x.name || 'Untitled')}</button>`;
  el.hidden = !inSets.length && !koSetPick;
  el.innerHTML = (inSets.length ? `<div class="srow"><span class="muted">In sets</span>${inSets.map((x) => chip(x, 'data-kgo')).join('')}</div>` : '')
    + (koSetPick ? `<div class="srow"><span class="muted">Add to</span>${others.map((x) => chip(x, 'data-kadd')).join('')}<button type="button" class="chip" data-knew>${ic('plus', 14)}New set</button></div>` : '');
  el.onclick = async (e) => {
    const go = e.target.closest('[data-kgo]');
    if (go) return openSetPage(go.dataset.kgo);
    const addTo = e.target.closest('[data-kadd]');
    if (addTo) {
      const set = sets.find((x) => x.id === addTo.dataset.kadd);
      if (!set) return;
      const rows = set.rows.map((r) => ({ ...r, words: [...r.words] }));
      let row = [...rows].reverse().find((r) => !r.look);
      if (!row) { row = { name: '', words: [] }; rows.push(row); }
      row.words.push({ w, m: '', ex: '', cf: [] });
      await store.saveSet({ ...set, rows });
      koSetPick = false;
      paintKoSets(w);
      toast(`Added to “${set.name || 'Untitled'}”.`, { label: 'Undo', run: async () => { await store.saveSet(set); paintKoSets(w); } });
      return;
    }
    if (e.target.closest('[data-knew]')) {
      const made = await store.saveSet({ name: w, lang: 'ko', rows: [{ name: '', words: [{ w, m: '', ex: '', cf: [] }] }] });
      koSetPick = false;
      paintKoSets(w);
      toast('Saved to a new set.', { label: 'Open', run: () => openSetPage(made.id) });
    }
  };
}

async function koLookup(w) {
  state.lookupSeq++;
  const seq = ++state.koSeq;
  koSetPick = false;
  const box = $('ko-result');
  const isRef = koKind === 'ref';
  box.hidden = false;
  box.innerHTML = `<div class="word">${esc(w)}</div><p class="muted">Looking up…</p>`;
  let touched = false;
  let pron = '';
  let prior = null;
  if (!isRef) wiktPron(w, { lang: 'ko', relay: state.settings.relay }).then((r) => {
    if (!r || !r.phonetic || seq !== state.koSeq) return;
    pron = r.phonetic;
    const ph = box.querySelector('.word .ph');
    if (ph) ph.textContent = pron;
  });
  const paint = (got, pending) => {
  if (seq !== state.koSeq || $('ko-word').value.trim() !== w) return;
  const keep = $('ko-meaning') ? $('ko-meaning').value : '';
  const hadFocus = document.activeElement && document.activeElement.id === 'ko-meaning';
  const ticked = new Set(touched ? [...box.querySelectorAll('input[name=ko-pick]:checked')].map((x) => koCur && koCur.cands[Number(x.value)] && koCur.cands[Number(x.value)].text) : []);
  const list = got.list;
  const error = !list.length && !navigator.onLine ? 'offline' : got.error;
  const same = koCur && koCur.word === w;
  koCur = { word: w, cands: list, pic: same ? koCur.pic : undefined, rtype: same ? koCur.rtype : undefined, review: same ? koCur.review : undefined };
  const pre = touched ? -1 : list.findIndex((x) => x.src !== 'mt' && x.src !== 'open' && (isRef || x.src !== 'ref'));
  const onlyMt = list.length > 0 && list.every((x) => x.src === 'mt');
  const none = error === 'offline' ? 'You are offline and have not looked this up before. Save it now with Later and it fills in when you are back online.' : `${NOTE[error] || NOTE.notfound}${isRef ? ' Save it to look up later, or type what you know.' : ''}`;
  box.innerHTML = `<div class="word">${esc(w)}<span class="ph">${esc(pron)}</span>${hasVoice('ko') ? ` ${iconBtn('speaker', 'Listen', 'data-ksay', 'sm')}` : ''}</div>
    <div class="tools">${markLink('naver', 'Naver', naverUrl(w, 'ko'))}${isRef ? `${markLink('globe', 'Web', refSearchUrl(w))}${markLink('image', 'Images', imgSearchUrl(w))}` : ''}${isRef && !list.length ? markBtn('sparkle', 'Ask AI', 'id="ko-askai"') : ''}${isRef ? '' : toolBtn('similar', 'Add to set', 'id="ko-setadd"')}</div>
    ${isRef ? '' : '<div id="ko-sets" class="ksets" hidden></div>'}
    ${list.length ? `<div class="cands" id="ko-cands">${list.map((x, i) => `<label class="cand${x.src === 'mt' ? ' weak' : ''}"><input type="checkbox" name="ko-pick" value="${i}"${i === pre || ticked.has(x.text) ? ' checked' : ''}><span>${isRef && x.img ? `<img class="thumb" src="${esc(x.img)}" alt="" loading="lazy" onerror="this.hidden=true">` : ''}<span class="ct">${esc(x.text)}</span><span class="muted"> ${x.pos && x.pos !== 'reference' ? esc(x.pos) + ' · ' : ''}${KO_SRC[x.src]}</span>${x.url ? ` <a href="${esc(x.url)}" target="_blank" rel="noopener" class="muted">source</a>` : ''}</span></label>`).join('')}</div>`
      : pending.length ? '' : `<p class="muted">${none}</p>`}
    ${pending.length ? '<p class="muted">Looking up more…</p>' : ''}
    ${got.aiError && !pending.length ? `<p class="muted">AI: ${esc(got.aiError)}</p>` : ''}
    ${onlyMt && !pending.length ? '<p class="muted">Only a machine translation was found. Pick it if it looks right, or type your own below.</p>' : ''}
    ${isRef ? refFields('ko') + picField('ko') : ''}
    <input class="meaning" id="ko-meaning" placeholder="${list.length ? 'Add your own meaning (saved together with the ones you tick)' : 'Type the meaning'}" autocomplete="off">
    <div class="actions"><button class="primary grow" id="ko-save">${ic('check')}<span>Save</span></button>${koFor ? '' : `<button id="ko-later" title="Save only the word and look it up later">${ic('clock')}<span>Later</span></button>`}</div>`;
  const sync = () => { $('ko-save').disabled = !($('ko-meaning').value.trim() || box.querySelector('input[name=ko-pick]:checked')); };
  if (box.querySelector('[data-ksay]')) box.querySelector('[data-ksay]').onclick = () => say(w, 'ko');
  if ($('ko-setadd')) { $('ko-setadd').onclick = () => { koSetPick = !koSetPick; paintKoSets(w); }; paintKoSets(w); }
  $('ko-save').onclick = koSave;
  if ($('ko-later')) $('ko-later').onclick = koLater;
  if ($('ko-askai')) $('ko-askai').onclick = () => sendToAi(`다음 이름이 무엇인지 한국어로 간단히 설명해 주세요. 사람, 장소, 단체, 사건, 작품, 물건, 음식, 용어 중 무엇인지도 알려 주세요: ${w}`);
  $('ko-meaning').value = keep;
  if (hadFocus) $('ko-meaning').focus();
  $('ko-meaning').addEventListener('input', sync);
  box.querySelectorAll('input[name=ko-pick]').forEach((r) => r.addEventListener('change', () => { touched = true; sync(); }));
  $('ko-meaning').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); koSave(); } });
  if (isRef) {
    const cur = koCur;
    const paintPic = wirePicField('ko', { query: () => w, shown: cur.pic || '', set: (d) => { cur.pic = d; } });
    const auto = () => { if (cur.pic === undefined) paintPic(([...box.querySelectorAll('input[name=ko-pick]:checked')].map((x) => list[Number(x.value)]).find((x) => x && x.img) || {}).img || ''); };
    box.querySelectorAll('input[name=ko-pick]').forEach((r) => r.addEventListener('change', auto));
    auto();
    const type = () => { if (cur.rtype === undefined) $('ko-rtype').value = (prior && prior.rtype) || topicType(null, [...box.querySelectorAll('input[name=ko-pick]:checked')].map((x) => list[Number(x.value)]).filter((x) => x && x.url).map((x) => x.text)); };
    box.querySelectorAll('input[name=ko-pick]').forEach((r) => r.addEventListener('change', type));
    type();
    $('ko-rtype').onchange = () => { cur.rtype = $('ko-rtype').value; };
    $('ko-review').checked = cur.review !== undefined ? cur.review : !!(prior && prior.review);
    $('ko-review').onchange = () => { cur.review = $('ko-review').checked; };
  }
  sync();
  };
  paint({ list: [], error: '' }, ['all']);
  if (isRef) {
    const ws = await store.words();
    prior = ws.find((x) => x.id === koFor) || ws.find((x) => x.lang === 'ko' && x.kind === 'ref' && x.word === w.toLowerCase()) || null;
  }
  paint(await koCandidates(w, (g, left) => { if (g.list.length) paint(g, left); }), []);
}

function koDone() {
  if (koInSheet()) { closeSheet(); if (!$('tab-words').hidden) renderWords(); }
  $('ko-word').value = '';
  $('ko-result').hidden = true;
  koCur = null;
  $('ko-word').focus();
  renderKoRecent();
  refreshBadge();
}
function koRememberCat() {
  const cat = pickerValue('ko-cat');
  koCat = cat;
  try { localStorage.setItem('wb-kocat', cat); } catch {}
  return cat;
}

async function koSave() {
  const w = $('ko-word').value.trim();
  if (!w) return;
  if (!koCur || koCur.word !== w) { await koLookup(w); return; }
  const my = $('ko-meaning')?.value.trim();
  const picks = [...$('ko-result').querySelectorAll('input[name=ko-pick]:checked')].map((x) => koCur.cands[Number(x.value)]);
  const c = picks.find((x) => x.pos && x.pos !== 'reference') || null;
  const meaning = joinMeanings(picks.map((x) => x.text), my);
  if (!meaning) return toast('Pick a meaning or type one.');
  const cat = koRememberCat();
  const isRef = koKind === 'ref';
  const ref = isRef ? { rtype: $('ko-rtype').value, typePicked: true, ctx: '', url: (picks.find((x) => x.url) || {}).url || '', review: $('ko-review').checked, pending: false } : null;
  let img = '';
  let imgFail = false;
  if (isRef && koCur.pic) img = koCur.pic;
  else if (isRef && koCur.pic === undefined) {
    const u = (picks.find((x) => x.img) || {}).img;
    if (u) { try { img = await fetchShrunk(u); } catch { imgFail = true; } }
  }
  let target = koFor && (await store.words()).find((x) => x.id === koFor);
  if (target && target.word !== w.toLowerCase() && target.surface !== w) { target = null; koFor = ''; }
  if (target) {
    const had = target.pending ? [] : String(target.meaning || '').split(/\s*\/\s*/).filter(Boolean);
    const merged = [...new Set([...had, ...meaning.split(/\s*\/\s*/).filter(Boolean)])].join(' / ');
    Object.assign(target, { meaning: merged, pending: false, url: (ref && ref.url) || target.url });
    if (ref && target.kind === 'ref') Object.assign(target, { rtype: ref.rtype, review: ref.review });
    delete target.found;
    await store.updateWord(target);
    if (img) await store.setMeta('img:' + target.key, img);
    koFor = '';
    toast(`Saved “${shownWord(target)}”.` + (imgFail ? ' The picture could not be saved.' : ''));
    addPron(target.id);
    return koDone();
  }
  const res = await store.saveWord({ lang: 'ko', word: w, surface: w, meaning, pos: c ? c.pos : '', book: cat, ref });
  if (img && res.word.kind === 'ref') await store.setMeta('img:' + res.word.key, img);
  const stayed = isRef && res.word.kind !== 'ref';
  toast((res.madeRef ? `Changed “${w}” to a topic.` : res.created ? `Saved “${w}”.` : res.addedMeaning ? `“${w}” was already saved. Added the new meaning.` : `“${w}” already exists.`) + (stayed ? ` It stays a word${img ? ', so the picture was not kept' : ''}.` : imgFail ? ' The picture could not be saved.' : ''));
  addPron(res.word.id);
  koDone();
}

async function koLater() {
  const w = $('ko-word').value.trim();
  if (!w) return;
  const cat = koRememberCat();
  const res = await store.saveWord({ lang: 'ko', word: w, surface: w, meaning: '', book: cat, ref: koKind === 'ref' ? { rtype: '', ctx: '', pending: true } : { pending: true, plain: true } });
  toast(res.created ? `“${w}” saved to look up later.` : `“${w}” is already saved.`);
  koDone();
}

function resolveRef(w) {
  const en = w.lang === 'en' && w.kind !== 'ref';
  koKind = w.kind === 'ref' ? 'ref' : 'word';
  try { localStorage.setItem('wb-kokind', koKind); } catch {}
  paintKoKind();
  // From another tab the search opens over the list, so you stay where you were.
  if ($('tab-ko').hidden) {
    openSheet(`<div class="sh-top"><div class="row between"><span class="word">${esc(w.surface || w.word)}</span><span class="hbtns">${iconBtn('x', 'Close', 'data-close', 'sm')}</span></div></div>`);
    $('sheet-body').appendChild($('ko-result'));
  } else window.scrollTo(0, 0);
  koFor = en ? '' : w.id;
  $('ko-word').value = w.surface || w.word;
  if (en) enLookup($('ko-word').value); else koLookup($('ko-word').value);
}
$('ko-result').addEventListener('click', (e) => { if (e.target.closest('[data-accent]')) switchAccent(); });
const koInSheet = () => $('sheet-body').contains($('ko-result'));
// The Korean result card borrowed by the sheet goes back under the Look up box.
function koCardHome() {
  if (!koInSheet()) return;
  const box = $('ko-result');
  box.hidden = true;
  $('ko-word').after(box);
  $('ko-word').value = '';
  koCur = null;
  koFor = '';
}

async function renderKoRecent() {
  const all = (await store.words()).filter(tabWord);
  const cats = [...new Set(all.map((w) => w.book).filter(Boolean))].sort((x, y) => x.localeCompare(y));
  fillPicker('ko-cat', cats, koCat, 'No category');
  paintCatMan();
  const list = all.sort((x, y) => y.createdAt - x.createdAt).slice(0, 30);
  $('ko-recent').innerHTML = list.length
    ? list.map((w) => `<li data-id="${w.id}"><div class="grow"><div class="t">${esc(shownWord(w))}${w.kind === 'ref' ? ` <span class="s">${w.pending ? 'To look up' : esc(w.rtype || 'Topic')}</span>` : ''}${w.book ? ` <span class="s">· ${esc(w.book)}</span>` : ''}</div><div class="s">${esc(w.meaning.slice(0, 80))}</div></div><div class="acts">${w.pending ? iconBtn('search', 'Look up now', 'data-resolve', 'sm') : ''}${iconBtn('edit', 'Edit', 'data-edit', 'sm')}${iconBtn('trash', 'Delete', 'data-del', 'danger')}</div></li>`).join('')
    : '<li class="muted">No words yet.</li>';
}

async function paintCatMan(mode = '') {
  const box = $('ko-catman');
  const c = $('ko-cat').value;
  box.hidden = !c || c === NEW_OPT;
  if (box.hidden) return;
  const n = (await store.words()).filter((w) => tabWord(w) && w.book === c).length;
  if (mode === 'rename') {
    box.innerHTML = `<input id="catman-name" value="${esc(c)}" aria-label="New name" autocomplete="off">${iconBtn('check', 'Rename', 'id="catman-ok"', 'sm')}${iconBtn('x', 'Cancel', 'id="catman-no"', 'sm')}`;
    $('catman-name').focus();
    $('catman-name').select();
  } else {
    box.innerHTML = `<span class="muted">${n} word${n === 1 ? '' : 's'}</span>${iconBtn('edit', 'Rename category', 'id="catman-rename"', 'sm')}${iconBtn('trash', 'Remove category', 'id="catman-remove"', 'sm danger')}`;
  }
  const go = async (to) => {
    if (mode === 'rename' && (!to || to === c)) return paintCatMan();
    for (const w of (await store.words()).filter((x) => tabWord(x) && x.book === c)) { w.book = to || null; await store.updateWord(w); }
    koCat = to;
    try { localStorage.setItem('wb-kocat', koCat); } catch {}
    await renderKoRecent();
    paintCatMan();
  };
  if ($('catman-rename')) $('catman-rename').onclick = () => paintCatMan('rename');
  if ($('catman-remove')) $('catman-remove').onclick = () => { if (confirm(`Remove the category “${c}”? ${n === 1 ? 'Its word stays' : `Its ${n} words stay`}, with no category.`)) go(''); };
  if ($('catman-no')) $('catman-no').onclick = () => paintCatMan();
  if ($('catman-ok')) $('catman-ok').onclick = () => go(mode === 'rename' ? $('catman-name').value.trim() : '');
  if ($('catman-name')) $('catman-name').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('catman-ok').click(); } if (e.key === 'Escape') paintCatMan(); });
}
$('ko-cat').addEventListener('change', () => {
  if ($('ko-cat').value === NEW_OPT) return;
  koCat = $('ko-cat').value;
  try { localStorage.setItem('wb-kocat', koCat); } catch {}
  paintCatMan();
});

$('ko-recent').addEventListener('click', async (e) => {
  const id = e.target.closest('li')?.dataset.id;
  if (!id) return;
  const w = (await store.words()).find((x) => x.id === id);
  if (!w) return;
  if (e.target.closest('[data-resolve]')) return resolveRef(w);
  if (e.target.closest('[data-edit]')) { if (await editWord(w, e.target.closest('li'))) renderKoRecent(); return; }
  if (!e.target.closest('[data-del]') || !confirm(`Delete “${shownWord(w)}”?`)) return;
  await store.deleteWord(id);
  renderKoRecent();
  refreshBadge();
});

/* ---------- word list ---------- */
const bookOf = (w) => bookIn(w, state.bookByText);
function fillScope(bookSel, chapSel, words, status) {
  const books = new Map();
  for (const w of words) { const b = bookOf(w); books.set(b, (books.get(b) || 0) + 1); }
  const named = [...books].filter(([b]) => b).sort((a, b) => a[0].localeCompare(b[0]));
  const none = books.get('') || 0;
  const keep = bookSel.value;
  bookSel.innerHTML = '<option value="*">All books</option>' + named.map(([b, n]) => `<option value="b:${esc(b)}">${esc(b)} (${n})</option>`).join('') + (none && named.length ? `<option value="-">No book (${none})</option>` : '');
  bookSel.value = [...bookSel.options].some((o) => o.value === keep) ? keep : '*';
  const inBook = words.filter((w) => bookMatch(w, bookSel.value));
  const chaps = new Map();
  for (const w of inBook) { const c = chapterOf(w); if (c) chaps.set(c, (chaps.get(c) || 0) + 1); }
  const keepC = chapSel.value;
  chapSel.innerHTML = '<option value="*">All chapters</option>' + [...chaps].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).map(([c, n]) => `<option value="c:${esc(c)}">${esc(c)} (${n})</option>`).join('');
  chapSel.value = [...chapSel.options].some((o) => o.value === keepC) ? keepC : '*';
  chapSel.hidden = bookSel.value === '*' || chaps.size === 0;
  if (chapSel.hidden) chapSel.value = '*';
  bookSel.hidden = books.size === 1 && !named.length && chaps.size < 2 ? true : false;
  if (status) status.hidden = bookSel.hidden;
}
const bookMatch = (w, v) => v === '*' || (v === '-' ? !bookOf(w) : bookOf(w) === v.slice(2));
const inScope = (w, bv, cv) => bookMatch(w, bv) && (cv === '*' || chapterOf(w) === cv.slice(2));

const foundPicks = (w, firstOnly = false) => {
  const cs = w.found.cands && w.found.cands.length ? w.found.cands : [{ label: '', text: w.found.text }];
  return `<div class="cands" data-found>${cs.map((c, i) => `<label class="cand"><input type="checkbox" data-i="${i}"${(firstOnly ? i > 0 : (w.meaning || '').includes(c.text)) ? '' : ' checked'}>${c.label ? `<span class="tag">${esc(c.label)}</span>` : ''}<span class="ct">${c.pos && c.pos !== 'reference' ? `<i>${esc(c.pos)}</i> ` : ''}${esc(c.text)}${c.ex ? `<span class="ex">“${esc(c.ex)}”</span>` : ''}</span></label>`).join('')}</div>`;
};
const wordLi = (w) => {
  const ref = w.kind === 'ref';
  const bk = $('w-book') ? $('w-book').value : '';
  const placeText = [bk ? '' : bookOf(w), chapterOf(w)].filter(Boolean).join(' · ');
  const place = bookOf(w) || chapterOf(w) ? `<button class="chip place" data-act="group" title="${esc([bookOf(w), chapterOf(w)].filter(Boolean).join(' · '))}">${esc(placeText || bookOf(w))}</button>` : '';
  const sent = w.kind === 'sent';
  const byAns = sent && !hasLong(w, 'drill') && hasLong(w, 'answers');
  const sentHtml = sent ? markParts(w.surface, w.focus, esc) : '';
  const tags = sent ? '<span class="s">Sentence</span>' : w.pending ? '<span class="s">To look up</span>' : ref ? `<span class="s">${esc(w.rtype || 'Topic')}</span>` : '';
  const src = w.found ? (w.found.url ? ` <a href="${esc(w.found.url)}" target="_blank" rel="noopener">source</a>` : '') : '';
  const stuck = w.pending && !w.found && (w.noAuto || w.tryAt) && w.kind !== 'ref';
  const found = stuck ? `<div class="s">${w.noAuto ? 'None of the found meanings fit.' : 'Not found automatically.'}</div><div class="tools">${hasKey(state.settings) ? markBtn('sparkle', 'Ask AI', 'data-act="aiw"') : ''}${toolBtn('edit', 'Type', 'data-act="edit"')}${markLink('globe', 'Web', refSearchUrl(w.surface || w.word))}</div>`
    : !w.found ? (ref && !w.pending ? '' : w.pending && w.kind === 'ref' ? '<div class="s">' + (w.tryAt ? 'Not found automatically. ' : '') + '<button data-act="resolve">Search by hand</button></div>' : '') : w.pending ? `<div class="s">Found${src}</div>${foundPicks(w, true)}<div class="acts2"><button data-act="use" class="primary">Use ticked</button><button data-act="nofit">None fit</button></div>` : `<div class="s">New info${src}</div>${foundPicks(w)}<div class="acts2"><button data-act="add">Add</button> <button data-act="replace">Replace</button> <button data-act="dismiss">Dismiss</button></div>`;
  const st = w.stats || {};
  const stat = sent ? `<span class="s">${sentWhen(w)}</span>` : (!ref || w.review) && (st.right || st.wrong) ? `<span class="s">${st.right || 0} right · ${st.wrong || 0} wrong</span>` : '';
  const acts = [
    wWhere.has(w.id) ? iconBtn('book', 'Open in text', 'data-act="intext"', 'sm') : '',
    hasVoice(w.lang) && !ref ? iconBtn('speaker', 'Listen', 'data-act="say"', 'sm') : '',
    sent || w.pending ? '' : iconBtn('similar', 'Similar words', 'data-act="sim"', 'sm'),
    sent ? iconBtn('sparkle', hasExplanation(w) ? 'Ask AI again' : 'Ask AI', 'data-act="redrill"', 'sm') + iconBtn('qcopy', 'Copy question', 'data-act="dq"', 'sm') : w.pending ? iconBtn('search', 'Look up now', 'data-act="resolve"', 'sm') : (ref ? iconBtn('search', 'Search more info', 'data-act="resolve"', 'sm') : iconBtn('refresh', 'Check for new info', 'data-act="renew"', 'sm')),
    iconBtn('edit', 'Edit', 'data-act="edit"', 'sm'),
    sent ? '' : w.url ? `<a class="ib sm" href="${esc(w.url)}" target="_blank" rel="noopener" aria-label="Source" title="Source">${ic('link')}</a>` : `<a class="ib sm" href="${naverUrl(w.word, w.lang)}" target="_blank" rel="noopener" aria-label="Naver dictionary" title="Naver dictionary">${ic('naver')}</a>`,
    iconBtn('trash', 'Delete', 'data-act="del"', 'sm danger'),
  ].join('');
  return `<li data-id="${w.id}"${wSel && wSel.has(w.id) ? ' class="picked"' : ''}>${wSel ? `<input type="checkbox" class="wpick" tabindex="-1" aria-hidden="true"${wSel.has(w.id) ? ' checked' : ''}>` : ''}<div class="wh"><span class="wm"><span class="t">${sent ? sentHtml : esc(shownWord(w))}</span>${w.phonetic ? `<span class="s">${esc(w.phonetic)}</span>` : ''}${w.phNative ? `<span class="s" title="${esc(w.phNative.word)}">${esc(w.phNative.lang)} ${esc(w.phNative.ipa)}</span>` : ''}${normPos(w.pos) && !sent && !ref ? `<span class="s">${esc(normPos(w.pos))}</span>` : ''}${tags}</span></div>
    ${w.meaning || ref ? `<div class="wb">${ref ? `<img class="thumb" data-key="${esc(w.key)}" alt="" hidden>` : ''}${esc(w.meaning || '')}</div>` : ''}
    ${w.sentence ? `<div class="s">“${esc(w.sentence)}”</div>` : ''}
    ${sent && w.note ? `<div class="s">Your question: ${esc(w.note)}</div>` : ''}
    ${sent && hasExplanation(w) ? `<details class="pvw drill" data-long="drill"${byAns ? ' data-byans' : ''}><summary>Explanation${byAns ? ' <span class="muted" data-em></span>' : ''}</summary><div class="md"></div><div class="tools">${markBtn('edit', 'Edit', 'data-act="edit"')}</div></details>` : ''}
    ${sent && !hasExplanation(w) ? '<div class="s">No explanation yet.</div>' : ''}
    ${sent && hasLong(w, 'drill') && w.drillStale ? '<div class="s">You added a part or a question after the explanation was saved.</div>' : ''}
    ${sent && hasLong(w, 'answers') ? `<details class="pvw ans" data-long="answers"${byAns ? ' hidden' : ''}><summary>Other answers</summary><div class="md"></div></details>` : ''}
    ${hasLong(w, 'memo') ? `<details class="pvw memo" data-long="memo"><summary>Note</summary><div class="md"></div><div class="tools">${markBtn('edit', 'Edit', 'data-act="edit"')}</div></details>` : ''}
    ${found}
    <div class="wf">${place}${stat}<div class="acts">${acts}</div></div></li>`;
};

function sentWhen(w, now = Date.now()) {
  const r = reviewState(w, now);
  if (r === 'new') return 'Not reviewed yet';
  if (r === 'due') return 'Due for review';
  if (!r) return '';
  const d = Math.round((w.srs.due - now) / 86400000);
  return d <= 0 ? 'Next review today' : d === 1 ? 'Next review tomorrow' : `Next review in ${d} days`;
}
const stage = (w) => stageOf(w, hasExplanation(w));
const STAGES = [['', 'Not known yet'], ['todo', 'To do'], ['learning', 'Learning'], ['known', 'Known'], ['all', 'All stages']];
// Kept apart from the select, whose options are drawn again with their counts: a stage asked for from elsewhere waits here.
let wStage = '';
function paintStageFilter(base) {
  const n = { todo: 0, learning: 0, known: 0 };
  for (const w of base) n[stage(w)]++;
  const cnt = { '': n.todo + n.learning, todo: n.todo, learning: n.learning, known: n.known, all: base.length };
  // A stage emptied by settling its last item, or asked for by a jump, shows what is left rather than an empty list.
  if (wStage && !cnt[wStage]) wStage = '';
  const sel = $('w-stage');
  sel.innerHTML = STAGES.filter(([k]) => k === wStage || k === '' || (k === 'all' ? n.known : cnt[k])).map(([k, l]) => `<option value="${k}">${l} (${cnt[k]})</option>`).join('');
  sel.value = wStage;
  return n;
}
// Finding each to-do in the texts again on every keystroke of a search froze a phone; it is found again only when the item or a text changes.
const whereKept = new Map();
// `ver` is read before the texts are, so a text saved in between leaves the result marked old.
const keptKey = (w, ver) => `${w.updatedAt || w.createdAt}|${ver}`;
const keptAt = (w, ver) => { const hit = whereKept.get(w.id); return !!hit && hit.k === keptKey(w, ver); };
async function whereKeptIn(w, texts, ver, bodies) {
  if (keptAt(w, ver)) return whereKept.get(w.id).at;
  const at = await whereIn(w, texts, bodies);
  whereKept.set(w.id, { k: keptKey(w, ver), at });
  return at;
}
// Bodies for finding items in the texts, read only as they are needed and let go of afterwards, so they are not kept in memory.
// An item is nearly always in its own text or chapter, read one at a time; looking through the rest reads them all in one go.
function bodyReader() {
  const one = new Map();
  let all = null;
  return {
    one: async (t) => { if (all) return all.get(t.id); if (!one.has(t.id)) one.set(t.id, await store.body(t)); return one.get(t.id); },
    all: async () => (all = all || new Map((await store.wholeTexts()).map((t) => [t.id, t.body]))),
  };
}
// Where a saved item is in its text: the text it was saved from first, then its chapter, its book, and the rest.
async function whereIn(w, texts, bodies) {
  const sent = w.kind === 'sent' ? w.surface : ((w.sentences || []).find((s) => s.text) || {}).text || w.sentence || '';
  if (!sent) return null;
  const part = w.kind === 'sent' ? '' : w.surface || w.word;
  const ids = new Set((w.sentences || []).map((s) => s.textId).filter(Boolean));
  const b = bookOf(w), c = chapterOf(w);
  const rank = (t) => (ids.has(t.id) ? 0 : (t.book || '') === b && t.title === c ? 1 : (t.book || '') === b ? 2 : 3);
  // Grouped in one pass: sorting every text for every item froze the to-do list once there were many texts.
  const tiers = [[], [], [], []];
  for (const t of texts) tiers[rank(t)].push(t);
  for (const [i, tier] of tiers.entries()) {
    const all = i === 3 && tier.length ? await bodies.all() : null;
    for (const t of tier) {
      const body = all ? all.get(t.id) : await bodies.one(t);
      const at = typeof body === 'string' && locate(body, sent, part);
      if (at) return { text: t, ...at };
    }
  }
  return null;
}
// The order of the library: books by name, each book's chapters in reading order.
function textOrder(texts) {
  const order = new Map();
  const books = [...new Set(texts.map((t) => t.book || ''))].sort((x, y) => (x ? 0 : 1) - (y ? 0 : 1) || x.localeCompare(y, undefined, { numeric: true }));
  for (const b of books) for (const t of chapterOrder(texts.filter((x) => (x.book || '') === b))) order.set(t.id, order.size);
  return order;
}
let wWhere = new Map();
const noteIndex = () => (notesKept = notesKept || store.notes().catch(() => { notesKept = null; return new Map(); }));
const PAGE = 300;
let wShown = PAGE;
// Reading bodies to find the to-dos can take a while; a list started later is the one shown.
let wRender = 0;
async function renderWords() {
  const seq = ++wRender;
  const words = await store.words();
  const q = $('w-search').value.trim().toLowerCase();
  const lang = $('w-lang').value;
  const kind = $('w-kind').value;
  fillScope($('w-book'), $('w-chap'), words);
  paintTypeFilter(words, kind);
  const rt = kind === 'ref' ? $('w-rtype').value : '*';
  const bv = $('w-book').value, cv = $('w-chap').value;
  const kindOk = (w) => !kind || (kind === 'word' ? w.kind !== 'ref' && w.kind !== 'sent' : kind === 'sent' ? w.kind === 'sent' : w.kind === 'ref');
  const notes = q ? await noteIndex() : null;
  const base = words.filter((w) => (!lang || w.lang === lang) && kindOk(w) && (rt === '*' || (w.rtype || '-') === rt) && inScope(w, bv, cv) && (!q || w.word.includes(q) || w.meaning.toLowerCase().includes(q) || (notes.get(w.id) || '').toLowerCase().includes(q)));
  const n = paintStageFilter(base);
  const sv = wStage;
  const list = base.filter((w) => sv === 'all' || (sv ? stage(w) === sv : stage(w) !== 'known'));
  const ver = textsVer;
  const texts = await store.texts();
  const where = new Map();
  const bodies = bodyReader();
  for (const w of list) if (stage(w) === 'todo') { const at = keptAt(w, ver) ? whereKept.get(w.id).at : await whereKeptIn(w, texts, ver, bodies); if (at) where.set(w.id, at); }
  if (seq !== wRender) return;
  wWhere = where;
  // What is left to do goes in reading order, so each one is settled with the ones around it.
  if (sv === 'todo') {
    const order = textOrder(texts);
    list.sort((a, b) => { const x = wWhere.get(a.id), y = wWhere.get(b.id); return x && y ? order.get(x.text.id) - order.get(y.text.id) || x.index - y.index : x ? -1 : y ? 1 : b.createdAt - a.createdAt; });
  } else list.sort((a, b) => b.createdAt - a.createdAt);
  wMatch = list.map((w) => w.id);
  const shown = Math.min(wShown, list.length);
  $('w-count').textContent = `${list.length} ${list.length === 1 ? 'item' : 'items'}` + (!sv && n.known ? ` · ${n.known} known not shown` : '') + (shown < list.length ? ` · ${sv === 'todo' ? 'first' : 'newest'} ${shown} shown` : '');
  paintSum(base, bv, cv);
  $('w-list').innerHTML = list.length ? list.slice(0, shown).map(wordLi).join('') : '<li class="muted">Nothing here yet.</li>';
  $('w-more-row').hidden = shown >= list.length;
  $('w-more').textContent = `Show ${Math.min(PAGE, list.length - shown)} more`;
  // Explained by another kind of answer: its kind beside Explanation, and Other answers only if there are more.
  $('w-list').querySelectorAll('details[data-byans]').forEach(async (d) => {
    const w = list.find((x) => x.id === d.closest('li').dataset.id);
    const full = w && (await store.withLong(w));
    const e = full && explanationOf(full);
    if (!e || !d.isConnected) return;
    d.querySelector('[data-em]').textContent = '· ' + modeLabel(e.mode);
    const o = d.closest('li').querySelector('details.ans');
    if (o) o.hidden = !otherAnswers(full).length;
  });
  $('w-list').querySelectorAll('img[data-key]').forEach(async (im) => {
    const d = await store.getMeta('img:' + im.dataset.key, '');
    if (d) { im.src = d; im.hidden = false; }
  });
  paintPending(words);
  paintTools(words);
  paintWMan();
  paintBulk();
}
// Each book, or each chapter of the book chosen: how much is saved there and how much still needs you.
let sumOpen = false;
function paintSum(words, bv, cv) {
  const box = $('w-sum');
  const byBook = bv === '*';
  const rows = new Map();
  for (const w of words) {
    if (!byBook && !bookMatch(w, bv)) continue;
    const k = byBook ? bookOf(w) : chapterOf(w);
    const r = rows.get(k) || { words: 0, sents: 0, todo: 0, known: 0 };
    if (w.kind === 'sent') r.sents++; else r.words++;
    const s = stage(w);
    if (s === 'todo') r.todo++;
    if (s === 'known') r.known++;
    rows.set(k, r);
  }
  box.hidden = cv !== '*' || rows.size < 2;
  if (box.hidden) return;
  const keys = [...rows.keys()].sort((x, y) => (x ? 0 : 1) - (y ? 0 : 1) || x.localeCompare(y, undefined, { numeric: true }));
  let todo = 0, known = 0;
  for (const r of rows.values()) { todo += r.todo; known += r.known; }
  const cell = (k) => {
    const name = k || (byBook ? 'No book' : 'No chapter');
    const pick = k ? (byBook ? 'b:' : 'c:') + k : byBook ? '-' : '';
    return pick ? `<button class="chip place" data-pick="${esc(pick)}">${esc(name)}</button>` : `<span class="muted">${name}</span>`;
  };
  box.innerHTML = `<summary>${byBook ? 'By book' : 'By chapter'} <span class="muted">· ${todo} to do · ${known} known</span></summary><table class="bsum"><thead><tr><th></th><th>Words</th><th>Sentences</th><th>To do</th><th>Known</th></tr></thead><tbody>${keys.map((k) => { const r = rows.get(k); return `<tr><td>${cell(k)}</td><td>${r.words}</td><td>${r.sents}</td><td>${r.todo}</td><td>${r.known}</td></tr>`; }).join('')}</tbody></table>`;
  box.open = sumOpen;
}
$('w-sum').addEventListener('toggle', () => { sumOpen = $('w-sum').open; });
$('w-sum').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pick]');
  if (!b) return;
  const p = b.dataset.pick;
  if (p.startsWith('c:')) $('w-chap').value = p;
  else { $('w-book').value = p; $('w-chap').value = '*'; }
  refilter();
});
function paintTypeFilter(words, kind) {
  const sel = $('w-rtype');
  sel.hidden = kind !== 'ref';
  if (sel.hidden) return;
  const n = new Map();
  for (const w of words) if (w.kind === 'ref') n.set(w.rtype || '-', (n.get(w.rtype || '-') || 0) + 1);
  const cur = sel.value || '*';
  sel.innerHTML = `<option value="*">All topics</option>` + [...REF_TYPES, '-'].filter((t) => n.has(t) || t === cur).map((t) => `<option value="${t}">${t === '-' ? 'No type' : t} (${n.get(t) || 0})</option>`).join('');
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : '*';
}

/* ---------- choose several and change them together ---------- */
// null while not choosing. Picked ids are kept beyond the rows shown, so Select all reaches every match.
let wSel = null;
let wMatch = [];
const KEEP = '__keep__';
async function paintBulk() {
  const on = !!wSel;
  $('w-sel').hidden = on;
  $('w-list').classList.toggle('selecting', on);
  $('w-bulk').hidden = !on;
  if (!on) { $('wb-form').hidden = true; $('tab-words').style.paddingBottom = ''; return; }
  const shownIds = new Set(wMatch);
  for (const id of [...wSel]) if (!shownIds.has(id)) wSel.delete(id);
  const n = wSel.size;
  $('wb-n').textContent = `${n} selected`;
  $('wb-all').textContent = n < wMatch.length ? `Select all ${wMatch.length}` : 'Clear';
  $('wb-all').hidden = !wMatch.length;
  $('wb-edit').disabled = $('wb-del').disabled = !n;
  if (!n) $('wb-form').hidden = true;
  $('wb-edit').classList.toggle('on', !$('wb-form').hidden);
  await bulkCounts();
  $('tab-words').style.paddingBottom = Math.ceil($('wb-body').getBoundingClientRect().height) + 16 + 'px';
}
const picked = async () => (await store.words()).filter((w) => wSel && wSel.has(w.id));
// Type and Include in review belong to topics: they are offered for the ones that are or become topics.
async function bulkCounts() {
  if ($('wb-form').hidden) return;
  const ws = await picked();
  const toRef = $('wb-kind').value;
  const topics = ws.filter((w) => (toRef === 'ref' ? w.kind !== 'sent' : toRef === 'word' ? false : w.kind === 'ref')).length;
  const part = topics && topics < ws.length ? ` (${topics} ${topics === 1 ? 'topic' : 'topics'})` : '';
  $('wb-rtype-n').textContent = 'Type' + part;
  $('wb-review-n').textContent = 'Include in review' + part;
  $('wb-rtype-l').hidden = $('wb-review-l').hidden = !topics;
  $('wb-chap-l').hidden = !ws.some((w) => w.lang !== 'ko');
  $('wb-kind-l').hidden = ws.every((w) => w.kind === 'sent');
}
async function openBulkForm() {
  const all = await store.words();
  const keep = (id) => { const s = $(id); s.insertAdjacentHTML('afterbegin', `<option value="${KEEP}">Leave as is</option>`); s.value = KEEP; s.dataset.prev = KEEP; };
  fillPicker('wb-book', all.map((w) => bookOf(w)), '', 'None');
  keep('wb-book');
  fillPicker('wb-chap', all.filter((w) => w.lang !== 'ko').map((w) => chapterOf(w)), '', 'None');
  keep('wb-chap');
  $('wb-rtype').innerHTML = typeOptions();
  keep('wb-rtype');
  $('wb-kind').value = KEEP;
  $('wb-review').value = KEEP;
  $('wb-form').hidden = false;
  paintBulk();
}
// Many rows, one sync after: each save would otherwise schedule its own.
async function putQuiet(ws) {
  muted = true;
  try { await store.putWords(ws); } finally { muted = false; }
  scheduleSync();
}
async function afterBulk() {
  await refreshSaved();
  refreshBadge();
  renderTextList();
  await renderWords();
}
async function bulkApply() {
  const book = pickerValue('wb-book'), chap = pickerValue('wb-chap');
  const kind = $('wb-kind').value, rtype = $('wb-rtype').value, review = $('wb-review').value;
  const before = [], after = [];
  for (const w of await picked()) {
    const u = structuredClone(w);
    if (book !== KEEP) { u.book = book || null; delete u.group; }
    if (chap !== KEEP && u.lang !== 'ko') { u.chapter = chap || null; delete u.group; }
    if (kind === 'ref' && u.kind !== 'ref' && u.kind !== 'sent') Object.assign(u, { kind: 'ref', rtype: '', review: false });
    if (kind === 'word' && u.kind === 'ref') for (const k of ['kind', 'rtype', 'ctx', 'url', 'review']) delete u[k];
    if (u.kind === 'ref') { if (rtype !== KEEP) u.rtype = rtype; if (review !== KEEP) u.review = review === 'on'; }
    if (JSON.stringify(u) !== JSON.stringify(w)) { before.push(w); after.push(u); }
  }
  if (!after.length) return toast('Nothing to change.');
  await putQuiet(after);
  $('wb-form').hidden = true;
  await afterBulk();
  toast(`Changed ${after.length} ${after.length === 1 ? 'item' : 'items'}.`, { label: 'Undo', run: async () => { await putQuiet(before); await afterBulk(); toast('Undone.'); } });
}
async function bulkDelete() {
  const ids = [...wSel];
  if (!ids.length || !confirm(`Delete ${ids.length} ${ids.length === 1 ? 'item' : 'items'}?`)) return;
  muted = true;
  let gone;
  try { gone = await store.deleteWords(ids); } finally { muted = false; }
  scheduleSync();
  wSel.clear();
  await afterBulk();
  toast(`Deleted ${gone.length} ${gone.length === 1 ? 'item' : 'items'}.`, { label: 'Undo', run: async () => {
    muted = true;
    try { await store.restoreWords(gone); } finally { muted = false; }
    scheduleSync();
    await afterBulk();
    toast('Undone.');
  } });
}
$('wb-edit').innerHTML = `${ic('edit')}<span>Change</span>`;
$('wb-del').innerHTML = `${ic('trash')}<span>Delete</span>`;
$('wb-done').innerHTML = `${ic('check')}<span>Done</span>`;
$('w-sel').onclick = () => { wSel = new Set(); renderWords(); };
$('wb-done').onclick = () => { wSel = null; renderWords(); };
$('wb-all').onclick = () => { wSel = wSel.size < wMatch.length ? new Set(wMatch) : new Set(); renderWords(); };
$('wb-edit').onclick = () => { if ($('wb-form').hidden) openBulkForm(); else { $('wb-form').hidden = true; paintBulk(); } };
$('wb-kind').onchange = paintBulk;
$('wb-apply').onclick = bulkApply;
$('wb-del').onclick = bulkDelete;

/* ---------- names to look up later ---------- */
let fetching = false;
let phBusy = false;
// Pairs the person said are two different words (like "glasses" and "glass") are kept in meta and never shown again.
const dupOk = async () => new Set(await store.getMeta('dupok', []));
async function paintDupNote(words) {
  const dup = findDupes(words, await dupOk());
  const box = $('w-dup');
  box.hidden = !dup.length;
  if (!dup.length) return;
  const odd = dup.filter((p) => p.differ).length;
  const sure = dup.length - odd;
  const s = (n) => (n === 1 ? '' : 's');
  box.innerHTML = `<span class="muted">${sure ? `${sure} word${s(sure)} saved twice in different forms${odd ? `, ${odd} more to check` : ''}` : `${odd} pair${s(odd)} of similar words to check`}</span><button id="dup-open">Review</button>`;
}
function paintTools(words) {
  paintDupNote(words);
  const tidy = words.filter((w) => w.meaning && tidyMeaning(w.meaning) !== w.meaning);
  const tb = $('w-tidy');
  tb.hidden = !tidy.length;
  if (tidy.length) tb.innerHTML = `<span class="muted">${tidy.length} meaning${tidy.length === 1 ? ' has' : 's have'} [명사]-style labels</span><button id="tidy-run">Change to n. v. adj.</button>`;
  const noPh = words.filter(needsPhonetic).length;
  const old = words.filter((w) => needsPhonetic(w) && pronStale(w)).length;
  const ph = $('w-ph');
  ph.hidden = !noPh && !phBusy;
  if (!ph.hidden && !phBusy) ph.innerHTML = `<span class="muted">${[noPh - old && `${noPh - old} word${noPh - old === 1 ? ' has' : 's have'} no pronunciation`, old && `${old} still ha${old === 1 ? 's' : 've'} the pronunciation of the form you saved, not the base form`].filter(Boolean).join(' · ')}</span><button id="ph-fill"${navigator.onLine ? '' : ' disabled'}>Fill pronunciations</button>`;
}
const PH_RETRY = 30 * 864e5;
// English words and topics want their phonetic symbols (a topic also its own language's); a Korean word
// its hangul reading when that differs from the spelling. A try that found nothing waits a month.
function needsPhonetic(w) {
  if (w.pending || w.kind === 'sent' || (w.phNone && Date.now() - w.phNone < PH_RETRY)) return false;
  if (w.lang === 'ko') return w.kind !== 'ref' && (!w.phonetic || (!!state.settings.relay && !w.phDict));
  return !w.phonetic || pronStale(w) || (w.kind === 'ref' && !w.phNative);
}

// The pronunciation is filled in after saving, so saving never waits on Wiktionary.
async function addPron(id) {
  if (!navigator.onLine) return;
  const w = (await store.words()).find((x) => x.id === id);
  if (!w || !needsPhonetic(w)) return;
  const r = await wiktPron(pronWord(w), { lang: w.lang, accent: state.settings.accent, topic: w.kind === 'ref', relay: state.settings.relay });
  if (!r || r.error) return;
  const cur = (await store.words()).find((x) => x.id === id);
  if (cur && takePron(cur, r)) { await store.updateWord(cur); if (!$('tab-words').hidden) renderWords(); }
}

function takePron(w, r) {
  let got = false;
  // The dictionary's standard pronunciation replaces one taken from Wiktionary before.
  if (r.src === 'dict' && r.phonetic) { got = r.phonetic !== w.phonetic || !w.phDict; w.phonetic = r.phonetic; w.phDict = true; }
  else if (r.phonetic && (!w.phonetic || pronStale(w))) { got = r.phonetic !== w.phonetic || pronStale(w); w.phonetic = r.phonetic; }
  if (r.phonetic && w.lang === 'en' && w.kind !== 'ref') w.phFor = w.word;
  if (r.native && !w.phNative) { w.phNative = r.native; got = true; }
  if (got) delete w.phNone; else w.phNone = Date.now();
  return got;
}
$('w-tidy').addEventListener('click', async (e) => {
  if (!e.target.closest('#tidy-run')) return;
  const todo = (await store.words()).filter((w) => w.meaning && tidyMeaning(w.meaning) !== w.meaning);
  if (!confirm(`Change the labels in ${todo.length} meanings, like [명사] to n.? A backup file is saved to your downloads first.`)) return;
  download(`wordbook-before-tidy-${dayKey(Date.now())}.json`, await store.exportJson(), 'application/json');
  for (const w of todo) { w.meaning = tidyMeaning(w.meaning); await store.updateWord(w); }
  toast(`Changed ${todo.length}.`);
  renderWords();
});
$('w-ph').addEventListener('click', async (e) => {
  if (!e.target.closest('#ph-fill') || phBusy) return;
  phBusy = true;
  const todo = (await store.words()).filter(needsPhonetic);
  let got = 0, i = 0, fails = 0;
  for (const w of todo) {
    $('w-ph').innerHTML = `<span class="muted">Looking up pronunciations… ${i} / ${todo.length}</span>`;
    i++;
    if (!navigator.onLine) break;
    let r = null;
    if (w.lang === 'en' && w.kind !== 'ref' && (!w.phonetic || pronStale(w))) {
      r = await lookupEnglish(w.word, fetch, { google: false }).catch(() => null);
      if (!(r && r.ok && r.phonetic) && !/\s/.test(w.word)) r = await lookupEnglish(w.word, fetch, { google: false, dict: false }).catch(() => r);
      if (r && r.error === 'network') { if (++fails >= 3) break; continue; }
    }
    const k = r && r.ok && r.phonetic ? null : await wiktPron(pronWord(w), { lang: w.lang, accent: state.settings.accent, topic: w.kind === 'ref', relay: state.settings.relay });
    if (k && k.error) { if (++fails >= 3) break; await new Promise((ok) => setTimeout(ok, 3000)); continue; }
    const cur = (await store.words()).find((x) => x.id === w.id);
    if (!cur) continue;
    if (r && r.ok && r.phonetic && !cur.pos) cur.pos = normPos(r.senses && r.senses[0] && r.senses[0].pos);
    if (takePron(cur, { phonetic: (r && r.ok && pronForPos(r, cur.pos)) || (k && k.phonetic) || '', native: k && k.native, src: k && k.src })) got++;
    fails = 0;
    await store.updateWord(cur);
    await new Promise((ok) => setTimeout(ok, 500));
  }
  phBusy = false;
  toast(got ? `Filled ${got} of ${todo.length}. The rest have no pronunciation in the dictionaries.` : 'No pronunciation found for these.');
  renderWords();
});
$('w-dup').addEventListener('click', async (e) => {
  const words = await store.words();
  const pairs = findDupes(words, await dupOk());
  const row = e.target.closest('[data-merge]');
  const both = e.target.closest('[data-both]');
  const paintList = () => {
    const one = (p) => `<div class="dup"><span><b>${esc(shownWord(p.drop))}</b> → <b>${esc(shownWord(p.keep))}</b><span class="s"> ${esc((p.drop.meaning || 'not looked up yet').slice(0, 60))} | ${esc((p.keep.meaning || 'not looked up yet').slice(0, 60))}</span></span><span class="row"><button data-merge="${p.drop.id}">Join</button>${p.differ ? `<button data-both="${p.drop.id}">Keep both</button>` : ''}</span></div>`;
    const sure = pairs.filter((p) => !p.differ), odd = pairs.filter((p) => p.differ);
    $('w-dup').innerHTML = `<div class="dups">${sure.map(one).join('')}${odd.length ? `<p class="muted">The meanings differ, so these may be different words, like glass and glasses.</p>${odd.map(one).join('')}` : ''}</div><div class="row">${sure.length ? `<button id="dup-all" class="primary">Join all ${sure.length}</button>` : ''}<button id="dup-close">Close</button></div>`;
  };
  if (e.target.closest('#dup-open')) return paintList();
  if (e.target.closest('#dup-close')) { $('w-dup').innerHTML = ''; return renderWords(); }
  if (both) {
    const p = pairs.find((x) => x.drop.id === both.dataset.both);
    if (!p) return;
    const ok = await dupOk();
    ok.add(pairKey(p));
    await store.setMeta('dupok', [...ok]);
    toast(`Kept ${shownWord(p.drop)} and ${shownWord(p.keep)} as two words.`);
    pairs.splice(pairs.indexOf(p), 1);
    if (!pairs.length) { $('w-dup').innerHTML = ''; return renderWords(); }
    return paintList();
  }
  const todoPairs = row ? pairs.filter((p) => p.drop.id === row.dataset.merge) : e.target.closest('#dup-all') ? pairs.filter((p) => !p.differ) : [];
  if (!todoPairs.length) return;
  if (!row && !confirm(`Join ${todoPairs.length} pairs? The meanings, sentences and counts of each pair are combined into the base word. Back up first in Settings if you like.`)) return;
  for (const p of todoPairs) await store.mergeInto(p.keep.id, p.drop.id);
  await refreshSaved(); if (state.text) refreshKnown(); refreshBadge();
  toast(`Joined ${todoPairs.length}.`);
  renderWords();
});
// The notice shows only what one tap can still do: look up the ones not tried yet, or go to the ones that need you.
function paintPending(words) {
  const fresh = words.filter((w) => w.pending && !w.found && !w.noAuto && !w.tryAt);
  const todo = words.filter((w) => stage(w) === 'todo').length;
  const box = $('w-pend');
  const canFetch = fresh.length && (navigator.onLine || state.dictOn);
  const showing = wStage === 'todo';
  box.hidden = !canFetch && (!todo || showing);
  if (box.hidden) return;
  box.innerHTML = `<span class="muted">${todo} to do${canFetch ? ` · ${fresh.length} not looked up yet${!navigator.onLine ? ' (offline: words from the dictionary file now, names when you are back online)' : ''}` : ''}</span>${showing ? '' : '<button id="w-pshow">Show them</button>'}${canFetch ? `<button id="w-fetch"${fetching ? ' disabled' : ''}>${fetching ? 'Looking up…' : 'Look up all'}</button>` : ''}`;
}
// Look one waiting word up and keep the answer on it. Names go to Wikipedia, plain words to the dictionary.
async function fillFound(w) {
  let found;
  if (w.kind === 'ref') {
    const r = w.lang === 'ko' ? await lookupReferenceDeep(w.surface || w.word) : await lookupReference(w.surface || w.word, fetch, ['en', 'ko']);
    if (!r[0]) return false;
    found = { text: r[0].desc ? `${r[0].title}: ${r[0].desc}` : `${r[0].title}: ${r[0].extract}`, url: r[0].url, img: r[0].img || '', cands: buildCandidates({ refs: r }) };
  } else if (w.lang === 'ko' && state.settings.relay && (found = await koDictFound(w.surface || w.word))) {
    // A Korean word goes by the national dictionaries when they are connected, as the Look up tab does.
  } else {
    const phrase = w.lang === 'en' && /\s/.test(w.word);
    const r = phrase ? await lookupPhrase(w.surface || w.word) : await lookup(w.surface || w.word, w.lang);
    if (!r || !(r.ok || (phrase && r.ko))) return false;
    const s0 = (r.senses || [])[0];
    const text = w.lang === 'ko' ? (s0 && s0.def) || '' : koMeaning(r.ko) || (s0 && s0.def) || '';
    if (!text) return false;
    const fpos = normPos((r.senses && r.senses[0] && r.senses[0].pos) || (r.ko && r.ko.groups[0] && r.ko.groups[0].pos) || '');
    found = { text, url: '', img: '', pos: fpos, phonetic: pronForPos(r, w.pos || fpos), lemma: w.lang === 'en' && r.lemma && (phrase || !/[\s\-\u2010-\u2012]/.test(w.word)) ? String(r.lemma).toLowerCase() : '', cands: buildCandidates({ ko: r.ko, senses: r.senses || [] }) };
  }
  const cur = (await store.words()).find((x) => x.id === w.id);
  if (!cur || (w.pending && (!cur.pending || cur.meaning))) return false;
  w.found = cur.found = found;
  await store.updateWord(cur);
  return cur;
}
async function koDictFound(word) {
  const relay = state.settings.relay;
  const [std, open] = await Promise.all([lookupRelay(relay, word, 'std').catch(() => []), lookupRelay(relay, word, 'open').catch(() => [])]);
  const seen = new Set();
  const cands = [...std.map((x) => ({ ...x, label: KO_SRC.std })), ...open.map((x) => ({ ...x, label: KO_SRC.open }))]
    .filter((x) => x.def && !seen.has(x.def) && seen.add(x.def))
    .slice(0, 8)
    .map((x) => ({ label: x.label, text: x.def, pos: normPos(x.pos) || x.pos || '' }));
  if (!cands.length) return null;
  return { text: cands[0].text, url: '', img: '', pos: cands[0].pos, phonetic: '', lemma: '', cands };
}

// Words that were tried and not found go to the back of the line, so a few stubborn names never block the rest.
async function fetchPending(all = false) {
  if (fetching || (!navigator.onLine && !state.dictOn)) return 0;
  fetching = true;
  let n = 0;
  try {
    const open = (await store.words()).filter((w) => w.pending && !w.found && !w.noAuto).sort((a, b) => (a.tryAt || 0) - (b.tryAt || 0));
    const todo = all ? open : open.filter((w) => !w.tryAt || Date.now() - w.tryAt > 864e5).slice(0, 8);
    let i = 0;
    for (const w of todo) {
      if (!navigator.onLine && (w.kind === 'ref' || w.lang !== 'en')) continue;
      if (all) $('w-pend').innerHTML = `<span class="muted">Looking up… ${i++} / ${todo.length}</span>`;
      let ok = false;
      try { ok = await fillFound(w); } catch {}
      if (ok) n++;
      else { const cur = (await store.words()).find((x) => x.id === w.id); if (cur && !cur.found) { cur.tryAt = Date.now(); await store.updateWord(cur); } }
      await new Promise((ok2) => setTimeout(ok2, 700));
    }
  } finally { fetching = false; }
  return n;
}
$('w-pend').addEventListener('click', async (e) => {
  if (e.target.closest('#w-pshow')) { $('w-kind').value = ''; wStage = 'todo'; return refilter(); }
  if (!e.target.closest('#w-fetch')) return;
  const left = (await store.words()).filter((w) => w.pending && !w.found).length;
  paintPending(await store.words());
  const n = await fetchPending(true);
  toast(n ? `Found ${n} of ${left}. Tick what fits and tap Use ticked.` : 'Nothing found. Each card now has Ask AI and Type a meaning.');
  renderWords();
});
window.addEventListener('online', async () => {
  const n = await fetchPending();
  if (n) { toast(`Back online. Found ${n} item${n === 1 ? '' : 's'}.`); if (!$('tab-words').hidden) renderWords(); }
});
setTimeout(async () => { if (await fetchPending() && !$('tab-words').hidden) renderWords(); }, 5000);

/* ---------- rename / remove a book or chapter ---------- */
async function paintWMan(mode = '') {
  const box = $('w-man');
  const bv = $('w-book').value, cv = $('w-chap').value;
  const isChap = !$('w-chap').hidden && cv !== '*';
  const isBook = !isChap && bv.startsWith('b:');
  box.hidden = !(isChap || isBook);
  if (box.hidden) return;
  const label = isChap ? cv.slice(2) : bv.slice(2);
  const noun = isChap ? 'chapter' : 'book';
  const items = (await store.words()).filter((w) => inScope(w, bv, isChap ? cv : '*'));
  const n = items.length;
  if (mode === 'rename') {
    box.innerHTML = `<input id="wman-name" value="${esc(label)}" aria-label="New name" autocomplete="off">${iconBtn('check', 'Rename', 'id="wman-ok"', 'sm')}${iconBtn('x', 'Cancel', 'id="wman-no"', 'sm')}`;
    $('wman-name').focus();
    $('wman-name').select();
  } else {
    box.innerHTML = `<span class="muted">${esc(label)} · ${n} item${n === 1 ? '' : 's'}</span>${iconBtn('edit', `Rename ${noun}`, 'id="wman-rename"', 'sm')}${iconBtn('trash', `Remove ${noun}`, 'id="wman-remove"', 'sm danger')}`;
  }
  const go = async (to) => {
    if (mode === 'rename' && (!to || to === label)) return paintWMan();
    if (isBook) {
      const into = to && [...new Set((await store.words()).map((w) => bookOf(w)).concat((await store.texts()).map((t) => t.book)))].find((b) => b && b !== label && bookKey(b) === bookKey(to));
      await renameBook(label, into || to);
      fillScope($('w-book'), $('w-chap'), await store.words());
      $('w-book').value = into || to ? 'b:' + (into || to) : '*'; $('w-chap').value = '*';
      return renderWords();
    }
    for (const w of items) {
      if (isChap) { w.chapter = to || null; delete w.group; } else w.book = to || null;
      await store.updateWord(w);
    }
    const tb = bv.startsWith('b:') ? bv.slice(2) : '';
    for (const t of await store.texts()) {
      if (isBook && t.book === label) await store.saveText({ ...t, book: to });
      else if (isChap && to && t.book === tb && t.title === label) await store.saveText({ ...t, title: to });
    }
    fillScope($('w-book'), $('w-chap'), await store.words());
    if (isChap) $('w-chap').value = to ? 'c:' + to : '*';
    else { $('w-book').value = to ? 'b:' + to : '*'; $('w-chap').value = '*'; }
    await refreshSaved();
    renderTextList();
    renderWords();
  };
  if ($('wman-rename')) $('wman-rename').onclick = () => paintWMan('rename');
  if ($('wman-remove')) $('wman-remove').onclick = () => { if (confirm(`Remove the ${noun} “${label}”? ${n === 1 ? 'Its item stays' : `Its ${n} items stay`}, with no ${noun}.`)) go(''); };
  if ($('wman-no')) $('wman-no').onclick = () => paintWMan();
  if ($('wman-ok')) $('wman-ok').onclick = () => go(mode === 'rename' ? $('wman-name').value.trim() : '');
  if ($('wman-name')) $('wman-name').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('wman-ok').click(); } if (e.key === 'Escape') paintWMan(); });
}
const refilter = () => { wShown = PAGE; if (wSel) wSel = new Set(); renderWords(); };
$('w-rtype').addEventListener('change', refilter);
$('w-stage').addEventListener('change', () => { wStage = $('w-stage').value; refilter(); });
$('w-search').addEventListener('input', refilter);
$('w-lang').addEventListener('change', refilter);
$('w-kind').addEventListener('change', refilter);
$('w-book').addEventListener('change', () => { $('w-chap').value = '*'; refilter(); });
$('w-chap').addEventListener('change', refilter);
$('w-list').addEventListener('toggle', async (e) => {
  const d = e.target;
  if (!d.open || !d.dataset || !d.dataset.long || d.dataset.done) return;
  d.dataset.done = '1';
  const w = (await view('words')).find((x) => x.id === d.closest('li').dataset.id);
  if (!w) return;
  const full = await store.withLong(w);
  const ex = d.dataset.long === 'drill' && explanationOf(full);
  d.querySelector('.md').innerHTML = d.dataset.long === 'answers' ? answersHtml(otherAnswers(full)) : ex ? renderMd(ex.text) : renderMd(full[d.dataset.long] || '');
}, true);
$('w-more').addEventListener('click', () => { wShown += PAGE; renderWords(); });
$('w-list').addEventListener('click', async (e) => {
  if (wSel) {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    e.preventDefault();
    const id = li.dataset.id;
    if (wSel.has(id)) wSel.delete(id); else wSel.add(id);
    li.classList.toggle('picked', wSel.has(id));
    li.querySelector('.wpick').checked = wSel.has(id);
    return paintBulk();
  }
  const sim = e.target.closest('[data-sim],[data-simid]');
  if (sim) return sim.dataset.sim ? openSimilar(sim.dataset.sim) : gotoSaved(sim.dataset.simid);
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('li').dataset.id;
  const w = (await store.words()).find((x) => x.id === id);
  if (btn.dataset.act === 'intext') return openInText(w);
  if (btn.dataset.act === 'say') return say(w.kind === 'sent' ? w.surface : w.word, w.lang, w.kind === 'sent' ? '' : w.phonetic);
  if (btn.dataset.act === 'sim') { const li = btn.closest('li'); const open = li.querySelector('.simbox'); btn.setAttribute('aria-expanded', String(!open)); return open ? open.remove() : showSimilar(li, w); }
  if (btn.dataset.act === 'drill' || btn.dataset.act === 'redrill' || btn.dataset.act === 'dq') {
    const li = btn.closest('li');
    const saved = li.querySelector('details.drill');
    if (btn.dataset.act === 'drill' && saved) { saved.open = !saved.open; return; }
    Object.assign(w, await store.withLong(w));
    if (saved) { saved.dataset.done = '1'; saved.querySelector('.md').innerHTML = renderMd((explanationOf(w) || {}).text || ''); }
    if (btn.dataset.act === 'redrill' && !hasKey(state.settings)) return toast('Add an AI key in Settings to ask here, or use Copy question.');
    if (saved) saved.open = true;
    btn.disabled = true;
    let out = saved ? saved.querySelector('.md') : li.querySelector('.tr-out');
    if (!out) { out = document.createElement('div'); out.className = 'sent tr-out'; li.querySelector('.wf').before(out); }
    if (btn.dataset.act === 'dq') await copyDrill(out, w);
    else await drillInto(out, w, { again: btn.dataset.act === 'redrill' });
    btn.disabled = false;
    return;
  }
  if (btn.dataset.act === 'resolve') {
    if (w.kind === 'ref') return resolveRef(w);
    if (!navigator.onLine) return toast('You are offline. It fills in when you are back online.');
    btn.disabled = true;
    const ok = await fillFound(w);
    const cur = !ok && (await store.words()).find((x) => x.id === w.id);
    if (cur && cur.pending) { cur.tryAt = Date.now(); await store.updateWord(cur); }
    toast(ok ? 'Found. Tick what fits and tap Use ticked.' : 'Nothing found. Ask AI or type a meaning.');
    return renderWords();
  }
  if (btn.dataset.act === 'renew') {
    if (!navigator.onLine) return toast('You are offline. Try again when you are connected.');
    btn.disabled = true;
    if (w.lang === 'ko' && w.kind !== 'ref' && state.settings.relay) { delete w.phNone; await store.updateWord({ ...w, phDict: false }); await addPron(w.id); Object.assign(w, (await store.words()).find((x) => x.id === w.id)); }
    const had = w.found;
    const ok = await fillFound(w);
    if (!ok) { if (had) w.found = had; toast('Nothing new found. Try the Naver button.'); return renderWords(); }
    const f = w.found;
    const cs = f.cands && f.cands.length ? f.cands : [{ text: f.text }];
    const same = cs.every((c) => (w.meaning || '').includes(c.text));
    const photo = w.kind === 'ref' && f.img && !(await store.getMeta('img:' + w.key, ''));
    if (same && !photo && !(f.pos && !w.pos) && !(f.phonetic && !w.phonetic) && !(f.url && !w.url)) { delete ok.found; await store.updateWord(ok); toast('Already up to date.'); return renderWords(); }
    toast(same ? 'Found missing details. Tap Add.' : 'Found new info. Add it or replace the meaning.');
    return renderWords();
  }
  if (btn.dataset.act === 'dismiss' && w.found) { delete w.found; await store.updateWord(w); return renderWords(); }
  if ((btn.dataset.act === 'add' || btn.dataset.act === 'replace') && w.found) {
    const f = w.found;
    const rep = btn.dataset.act === 'replace';
    const cs = f.cands && f.cands.length ? f.cands : [{ text: f.text, img: f.img, url: f.url }];
    const picks = [...btn.closest('li').querySelectorAll('[data-found] input:checked')].map((x) => cs[Number(x.dataset.i)]).filter(Boolean);
    if (!picks.length) return toast('Tick what to use first.');
    const text = joinMeanings(picks.map((x) => x.text), '');
    if (rep) w.meaning = text;
    else { const fresh = picks.filter((x) => !(w.meaning || '').includes(x.text)); if (fresh.length) w.meaning = joinMeanings([w.meaning || '', ...fresh.map((x) => x.text)], ''); }
    const exs = picks.map((x) => x.ex).filter((x) => x && x.length < 160 && x.split(/\s+/).length >= 5);
    if (exs.length) w.examples = [...new Set([...(w.examples || []), ...exs])].slice(0, 6);
    const withUrl = picks.find((x) => x.url);
    if (w.kind === 'ref') w.rtype = w.rtype || guessRefType(...picks.filter((x) => x.url).map((x) => x.text));
    else { if (f.pos && (rep || !w.pos)) w.pos = f.pos; if (f.phonetic && (rep || !w.phonetic)) w.phonetic = f.phonetic; }
    if (withUrl && (rep || !w.url)) w.url = withUrl.url;
    const img = (picks.find((x) => x.img) || {}).img || '';
    delete w.found;
    await store.updateWord(w);
    let imgFail = false;
    if (w.kind === 'ref' && img && (rep || !(await store.getMeta('img:' + w.key, '')))) { try { await store.setMeta('img:' + w.key, await fetchShrunk(img)); } catch { imgFail = true; } }
    toast(imgFail ? 'Updated. The picture could not be saved.' : 'Updated.');
    return renderWords();
  }
  if (btn.dataset.act === 'nofit') {
    delete w.found;
    w.noAuto = Date.now();
    await store.updateWord(w);
    return renderWords();
  }
  if (btn.dataset.act === 'aiw') {
    if (!navigator.onLine) return toast('You are offline. Try again when you are connected.');
    btn.disabled = true;
    try {
      const r = await aiWord(state.settings, { word: w.surface || w.word, sentence: w.sentence || '', context: w.sentence || '' });
      const cands = [r.meaning, r.basic, r.other].filter((x, i, a) => x && a.indexOf(x) === i).map((text) => ({ label: 'AI', text, pos: normPos(r.pos) }));
      const cur = (await store.words()).find((x) => x.id === w.id);
      if (cur) { cur.found = { text: r.meaning, url: '', img: '', pos: normPos(r.pos), phonetic: '', lemma: '', cands }; await store.updateWord(cur); }
      toast('AI answer. Tick what fits and tap Use ticked.');
    } catch (e) { toast(e.message || 'The AI could not answer. Type a meaning instead.'); }
    return renderWords();
  }
  if (btn.dataset.act === 'use' && w.found) {
    const img = w.found.img;
    const cs0 = w.found.cands && w.found.cands.length ? w.found.cands : [{ text: w.found.text }];
    const ticked = [...btn.closest('li').querySelectorAll('[data-found] input:checked')].map((x) => cs0[Number(x.dataset.i)]).filter(Boolean);
    if (!ticked.length) return toast('Tick a meaning first, or tap None fit.');
    w.meaning = joinMeanings(ticked.map((x) => x.text), '');
    delete w.noAuto;
    if (w.kind === 'ref') w.rtype = w.rtype || guessRefType(...ticked.filter((x) => x.url).map((x) => x.text));
    else { w.pos = w.found.pos || w.pos; w.phonetic = w.found.phonetic || w.phonetic; }
    w.url = w.found.url || w.url;
    const lem = w.found.lemma;
    const twin = lem && lem !== w.word ? (await store.words()).find((x) => x.lang === w.lang && x.id !== w.id && x.word === lem) : null;
    if (lem && lem !== w.word && !twin) {
      await store.tombstone('w:' + w.key);
      if (w.phonetic) w.phFor = w.found.phonetic ? lem : w.phFor || w.word;
      w.word = lem; w.key = wordKey(w.lang, lem);
    }
    w.pending = false;
    delete w.found;
    await store.updateWord(w);
    if (twin) { await store.mergeInto(twin.id, w.id); await refreshSaved(); refreshKnown(); refreshBadge(); toast('Saved. It was already in your list, so they were joined.'); return renderWords(); }
    if (pronStale(w)) addPron(w.id);
    let imgFail = false;
    if (img) { try { await store.setMeta('img:' + w.key, await fetchShrunk(img)); } catch { imgFail = true; } }
    toast(imgFail ? 'Saved. The picture could not be saved.' : 'Saved.');
    return renderWords();
  }
  if (btn.dataset.act === 'del' && confirm(`Delete “${shownWord(w)}”?`)) {
    await store.deleteWord(id);
    await refreshSaved();
    renderWords();
    refreshBadge();
  }
  if (btn.dataset.act === 'group') { if (await editWord(w, btn.closest('li'))) { await refreshSaved(); renderWords(); } return; }
  if (btn.dataset.act === 'edit') { if (await editWord(w, btn.closest('li'))) { await refreshSaved(); renderWords(); } }
});

$('set-limit').addEventListener('change', async () => {
  const v = Math.min(200, Math.max(5, Number($('set-limit').value) || 20));
  state.settings.limit = v;
  $('set-limit').value = v;
  await store.setMeta('settings', state.settings);
  refreshBadge();
});
$('set-accent').addEventListener('change', async () => { state.settings.accent = $('set-accent').value; await store.setMeta('settings', state.settings); fillVoices(); speakIt('hello', 'en'); });
for (const lang of ['en', 'ko']) $(`set-voice-${lang}`).addEventListener('change', (e) => {
  try { if (e.target.value) localStorage.setItem(voiceKey(lang), e.target.value); else localStorage.removeItem(voiceKey(lang)); } catch {}
  toast('Saved.');
  speakIt(lang === 'ko' ? '안녕하세요' : 'hello', lang);
});
$('set-auto').addEventListener('change', async () => { state.settings.autoSay = $('set-auto').checked; await store.setMeta('settings', state.settings); });
$('set-ai').addEventListener('change', async () => {
  state.settings.ai = $('set-ai').value;
  await store.setMeta('settings', state.settings);
});
$('set-key').addEventListener('change', async () => { state.settings.key = $('set-key').value.trim(); await store.setMeta('settings', state.settings); $('set-msg').textContent = state.settings.key ? 'Saved. Tap Test.' : 'Key removed.'; });
$('set-bkey').addEventListener('change', async () => { state.settings.backupKey = $('set-bkey').value.trim(); await store.setMeta('settings', state.settings); $('set-msg').textContent = state.settings.backupKey ? 'Saved. Tap Test.' : 'Backup key removed.'; });
$('set-btest').onclick = async () => {
  state.settings.backupKey = $('set-bkey').value.trim();
  await store.setMeta('settings', state.settings);
  if (!navigator.onLine) { $('set-msg').textContent = 'You are offline. Test again when you are connected.'; return; }
  if (!state.settings.backupKey) { $('set-msg').textContent = 'Paste a Groq key first.'; return; }
  $('set-msg').textContent = 'Checking…';
  try { await backupCall(state.settings, 'Answer with a single digit: 1+1'); $('set-msg').textContent = 'Backup connected.'; }
  catch (e) { $('set-msg').textContent = e.message; }
};
$('set-model').addEventListener('change', async () => { state.settings.model = $('set-model').value.trim(); await store.setMeta('settings', state.settings); });
$('set-test').onclick = async () => {
  state.settings.key = $('set-key').value.trim();
  state.settings.model = $('set-model').value.trim();
  await store.setMeta('settings', state.settings);
  if (!navigator.onLine) { $('set-msg').textContent = 'You are offline. Test again when you are connected.'; return; }
  if (!state.settings.key) { $('set-msg').textContent = 'Paste a Gemini key first.'; return; }
  $('set-msg').textContent = 'Checking…';
  try { await geminiCall(state.settings, 'Answer with a single digit: 1+1'); $('set-msg').textContent = 'Connected.'; }
  catch (e) { $('set-msg').textContent = e.message; }
};
$('x-json').onclick = async () => download(`wordbook-${dayKey(Date.now())}.json`, await store.exportJson(), 'application/json');
$('x-csv').onclick = async () => download('wordbook.csv', toCsv(await store.words(), state.bookByText), 'text/csv;charset=utf-8');
$('x-anki').onclick = async () => download('wordbook-anki.txt', toAnkiTsv(await store.words()), 'text/plain;charset=utf-8');
$('x-import').onclick = () => $('x-file').click();
$('x-file').onchange = async () => {
  const f = $('x-file').files[0];
  if (!f) return;
  try {
    const r = await store.importJson(await f.text());
    toast(`${r.added} imported, ${r.skipped} skipped${r.texts ? `, ${r.texts} text${r.texts === 1 ? '' : 's'} restored` : ''}.`);
    await upgradeOld();
    await refreshSaved();
    renderWords();
    refreshBadge();
  } catch (err) {
    toast(err.message || 'Could not import.');
  }
  $('x-file').value = '';
};

$('set-relay').addEventListener('change', async () => {
  const v = cleanRelayUrl($('set-relay').value);
  state.settings.relay = v;
  $('set-relay').value = v;
  await store.setMeta('settings', state.settings);
  $('relay-msg').textContent = v ? 'Saved. Tap Test.' : 'Relay removed.';
});
$('set-relay-test').onclick = async () => {
  const v = cleanRelayUrl($('set-relay').value);
  if (!v) return ($('relay-msg').textContent = 'Enter an https:// address first.');
  if (!navigator.onLine) return ($('relay-msg').textContent = 'You are offline. Test again when you are connected.');
  $('relay-msg').textContent = 'Checking…';
  const out = [];
  for (const [src, name] of [['std', 'Standard'], ['open', 'Urimalsaem']]) {
    try {
      // fresh: past the relay's day-long cache, so a key turned down since then shows up now.
      const r = await fetch(`${v.replace(/\/+$/, '')}/?src=${src}&q=${encodeURIComponent('사과')}&fresh=1`, { cache: 'no-store' });
      const why = r.ok ? '' : await r.json().then((j) => j.error, () => '');
      out.push(`${name}: ${r.ok ? (parseDictJson(await r.text(), src).length ? 'works' : 'no result') : r.status === 501 ? 'no key set' : r.status === 403 ? 'this app address is not listed in the relay' : why || 'error ' + r.status}`);
    } catch { out.push(`${name}: cannot reach`); }
  }
  $('relay-msg').textContent = out.join(' · ');
};

['set-limit', 'set-accent', 'set-auto', 'set-ai', 'set-model'].forEach((id) => $(id).addEventListener('change', () => toast('Saved.')));

/* ---------- review ---------- */
let rLang = '*';
try { rLang = localStorage.getItem('wb-rlang') || '*'; } catch {}
let rMode = 'word';
try { const m = localStorage.getItem('wb-rmode'); rMode = m === 'sent' || m === 'sounds' ? m : 'word'; } catch {}
$('r-mode').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-m]');
  if (!b) return;
  rMode = b.dataset.m;
  try { localStorage.setItem('wb-rmode', rMode); } catch {}
  renderReviewHome();
});
// Words and saved sentences are reviewed apart: each has its own due list.
// A sentence comes to review only once it has an explanation: there is nothing to check yourself against without one.
const poolOf = (ws, mode = rMode) => (mode === 'sent' ? ws.filter((w) => isSent(w) && hasExplanation(w)) : byLang(ws));
const dueOf = (ws, now, lim, mode = rMode) => (mode === 'sent' ? dueSentences : dueWords)(ws, now, lim);
const upOf = (ws, now, lim, mode = rMode) => (mode === 'sent' ? upcomingSentences : upcomingWords)(ws, now, lim);
const byLang = (ws) => (rLang === '*' ? ws : ws.filter((w) => w.lang === rLang));
$('r-lang').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-l]');
  if (!b) return;
  rLang = b.dataset.l;
  try { localStorage.setItem('wb-rlang', rLang); } catch {}
  renderReviewHome();
});
async function renderReviewHome() {
  $('review-home').hidden = false;
  $('review-run').hidden = true;
  const { words: allWords, log } = await refreshBadge();
  const nowT = Date.now();
  $('r-lang').querySelectorAll('button').forEach((b) => {
    const l = b.dataset.l, ws = l === '*' ? allWords : allWords.filter((w) => w.lang === l);
    const d = dueWords(ws, nowT).length;
    b.classList.toggle('on', l === rLang);
    b.textContent = `${{ '*': 'All', en: 'English', ko: 'Korean' }[l]}${d ? ` · ${d}` : ''}`;
  });
  $('r-mode').querySelectorAll('button').forEach((b) => {
    const m = b.dataset.m, d = m === 'sounds' ? 0 : dueOf(poolOf(allWords, m), nowT, Infinity, m).length;
    b.classList.toggle('on', m === rMode);
    b.textContent = `${{ word: 'Words', sent: 'Sentences', sounds: 'Sounds' }[m]}${d ? ` · ${d}` : ''}`;
  });
  $('r-sounds').hidden = rMode !== 'sounds';
  if (rMode === 'sounds') {
    for (const id of ['r-lang', 'r-scope', 'btn-review', 'btn-ahead', 'r-nodrill', 'stats']) $(id).hidden = true;
    $('review-note').textContent = '';
    return renderSounds(allWords);
  }
  $('r-lang').hidden = rMode === 'sent';
  const noDrill = rMode === 'sent' ? allWords.filter((w) => isSent(w) && !hasExplanation(w)).length : 0;
  const words = poolOf(allWords);
  fillScope($('r-book'), $('r-chap'), words, $('r-scope'));
  const bv = $('r-book').value, cv = $('r-chap').value;
  const scoped = words.filter((w) => inScope(w, bv, cv));
  const n = dueOf(scoped).length;
  const up = upOf(scoped, Date.now(), state.settings.limit).length;
  $('due-line').textContent = n ? `${n} due` : words.length ? 'All caught up' : 'Nothing to review yet';
  $('btn-review').hidden = n === 0;
  $('btn-review').querySelector('span').textContent = n > state.settings.limit ? `Start (${state.settings.limit} of ${n})` : 'Start';
  $('btn-ahead').hidden = n > 0 || up === 0;
  $('review-note').textContent =
    words.length === 0 && !noDrill ? (rMode === 'sent' ? 'Save a sentence from Ask AI while reading, and it comes back here until it reads easily.' : 'Save words while reading and they will show up here.')
    : n === 0 && up ? `Nothing is due. You can review ${up > state.settings.limit ? 'the next ' + state.settings.limit : up} cards ahead of schedule.`
    : '';
  $('r-nodrill').hidden = !noDrill;
  if (noDrill) $('r-nodrill').innerHTML = `<span class="muted">${noDrill} saved sentence${noDrill === 1 ? ' has' : 's have'} no explanation yet, so ${noDrill === 1 ? 'it is' : 'they are'} not in review.</span><button id="r-nodrill-go">Add explanations</button>`;
  const total = Object.values(log).reduce((a, b) => a + b, 0);
  $('stats').hidden = !total;
  $('stats').textContent = `Streak ${streak(log)} days · Today ${log[dayKey(Date.now())] || 0} · Total ${total} reviews`;
}

async function startRound(kind) {
  const all = await store.words();
  const words = poolOf(all).filter((w) => inScope(w, $('r-book').value, $('r-chap').value));
  const now = Date.now();
  const list = kind === 'ahead' ? upOf(words, now, state.settings.limit) : dueOf(words, now, state.settings.limit);
  const queue = list.map((w) => w.id);
  if (!queue.length) return renderReviewHome();
  state.session = { mode: rMode, queue, all: words, requeued: new Set(), done: 0, total: queue.length, unique: queue.length, right: 0 };
  $('review-home').hidden = true;
  $('review-run').hidden = false;
  nextCard();
}
$('btn-review').addEventListener('click', () => startRound('due'));
$('r-book').addEventListener('change', () => { $('r-chap').value = '*'; renderReviewHome(); });
$('r-chap').addEventListener('change', renderReviewHome);
$('btn-ahead').addEventListener('click', () => startRound('ahead'));
$('r-nodrill').addEventListener('click', (e) => {
  if (!e.target.closest('#r-nodrill-go')) return;
  $('w-kind').value = 'sent';
  wStage = 'todo';
  wShown = PAGE;
  showTab('words');
});
$('r-quit').addEventListener('click', () => { state.session = null; renderReviewHome(); });

/* ---------- sounds ---------- */
const exHtml = (e) => e.split('|').map((x, i) => (i === 1 ? `<em>${esc(x)}</em>` : esc(x))).join('');
async function renderSounds(all) {
  const stats = await store.getMeta('sound-stats', {});
  const ix = soundIndex(all);
  const n = (s) => (ix.by[s] || []).length;
  const can = buildRound(all, { limit: 1, listen: canSpeak() }).length > 0;
  $('due-line').textContent = ix.count ? `${ix.count} word${ix.count === 1 ? ' has' : 's have'} symbols` : 'No words have symbols yet';
  const cell = (s) => `<button class="sym${n(s) ? '' : ' none'}${isWeak(stats[s]) ? ' weak' : ''}" data-sym="${esc(s)}">${esc(s)}<small>${n(s)}</small></button>`;
  $('r-sounds').innerHTML = `${can ? `<div class="row wrap"><button class="primary" id="s-go">${ic('play')}<span>Practice</span></button>${canSpeak() ? `<select id="s-accent" aria-label="Accent"><option value="US">US</option><option value="UK">UK</option></select>` : ''}</div>`
      : `<p class="muted">Practice starts once four of your English words have symbols.</p>`}
    <div class="grp">Often confused</div>
    <div class="pairs">${PAIRS.map((p) => `<button class="pair" data-sym="${esc(p.a)}"><b>${esc(p.label || `${p.a} · ${p.b}`)}</b><span class="ipa">${exHtml(p.ex[0])} · ${exHtml(p.ex[1])}</span><span class="muted">${n(p.a)} · ${n(p.b)}</span></button>`).join('')}</div>
    <div class="grp">Vowels</div><div class="syms">${VOWELS.map(cell).join('')}</div>
    <div class="grp">Consonants <span class="muted">(p b t d k g … are left out, they read as written)</span></div><div class="syms">${CONSONANTS.map(cell).join('')}</div>`;
  if ($('s-accent')) $('s-accent').value = state.settings.accent === 'UK' ? 'UK' : 'US';
}
$('r-sounds').addEventListener('click', (e) => {
  if (e.target.closest('#s-go')) return startSounds(null);
  const b = e.target.closest('[data-sym]');
  if (b) openSoundSheet(b.dataset.sym);
});
$('r-sounds').addEventListener('change', (e) => {
  if (e.target.id !== 's-accent') return;
  $('set-accent').value = e.target.value;
  $('set-accent').dispatchEvent(new Event('change'));
});
async function openSoundSheet(sym) {
  const all = await store.words();
  const st = (await store.getMeta('sound-stats', {}))[sym];
  const list = soundIndex(all).by[sym] || [];
  const pair = pairOf(sym), other = pair && (pair.a === sym ? pair.b : pair.a);
  const focus = pair || { a: sym };
  const can = buildRound(all, { limit: 1, focus, listen: canSpeak() }).length > 0;
  const listen = (text, label = 'Listen') => (canSpeak() ? iconBtn('speaker', label, `data-sayw="${esc(text)}"`, 'sm') : '');
  const row = (w) => `<li><span><b>${esc(shownWord(w))}</b> <span class="ipa">${markIpa(w.phonetic, sym, esc)}</span>${w.phNative ? ` <span class="muted">${esc(w.phNative.lang)} ${esc(w.phNative.ipa)}</span>` : ''}</span>${listen(w.word)}</li>`;
  const pw = pair ? pairWords(all, sym, other) : [];
  const conf = topConfusion(st);
  openSheet(`<div class="row between"><span class="word" style="font-size:28px">${esc(sym)}</span><span class="hbtns">${iconBtn('x', 'Close', 'data-close', 'sm')}</span></div>
    ${tipLines(sym).map((t) => `<p class="muted" style="margin:4px 0 0">${esc(t)}</p>`).join('')}
    <p class="muted" style="margin:2px 0 0">${st && st.n ? `Practice wrong ${st.bad} of ${st.n}${conf ? ` · often heard as ${esc(conf)}` : ''}` : 'Not practiced yet.'}</p>
    ${list.length ? `<ul class="wl">${list.map(row).join('')}</ul>` : '<p class="muted">None of your words has this sound yet.</p>'}
    ${pw.length ? `<div class="grp">With ${esc(other)} next to it</div><ul class="wl">${pw.map(({ x, y }) => `<li><span><b>${esc(shownWord(x))}</b> <span class="ipa">${markIpa(x.phonetic, sym, esc)}</span> · <b>${esc(shownWord(y))}</b> <span class="ipa">${markIpa(y.phonetic, other, esc)}</span></span>${listen(`${x.word}, ${y.word}`, 'Listen to both')}</li>`).join('')}</ul>` : ''}
    ${can ? `<div class="row" style="margin-top:12px"><button class="primary grow" id="s-pgo">${ic('play')}<span>Practice ${pair ? `${esc(pair.a)} and ${esc(pair.b)}` : esc(sym)}</span></button></div>` : ''}`);
  if ($('s-pgo')) $('s-pgo').onclick = () => startSounds(focus);
}
async function startSounds(focus) {
  const all = await store.words();
  const items = buildRound(all, { limit: state.settings.limit, stats: await store.getMeta('sound-stats', {}), focus, listen: canSpeak() });
  if (!items.length) return;
  closeSheet();
  state.session = { mode: 'sounds', items, focus, done: 0, total: items.length, right: 0 };
  $('review-home').hidden = true;
  $('review-run').hidden = false;
  soundCard();
}
function soundCard() {
  const s = state.session;
  if (!s) return;
  const q = s.items[s.done];
  if (!q) {
    $('r-progress').textContent = '';
    $('r-card').innerHTML = `<h2 style="margin:0">Round complete</h2><p>${s.right} of ${s.total} right on the first try.</p>
      <div class="row wrap"><button class="primary" id="r-more">${ic('play')}<span>Next round</span></button><button id="r-home">Done</button></div>`;
    $('r-more').onclick = () => startSounds(s.focus);
    $('r-home').onclick = () => { state.session = null; renderReviewHome(); };
    return;
  }
  $('r-progress').textContent = `${s.done + 1} / ${s.total}`;
  const opts = (labels, cls = '') => `<div class="opts${cls}">${labels.map((o, i) => `<button data-i="${i}">${esc(o)}</button>`).join('')}</div>`;
  $('r-card').innerHTML = q.type === 'pair'
    ? `<div class="muted">Listen. Which sound is in it?</div><div class="s-play"><button class="primary" id="s-play">${ic('speaker')}<span>Play again</span></button></div>${q.blank ? `<p class="muted s-blank${q.blankIsIpa ? ' ipa' : ''}">${esc(q.blank)}</p>` : ''}${opts(q.options, ' two')}`
    : `<div class="muted">Which word is this?</div><p class="big-ipa">${esc(q.ipa)}</p>${opts(q.options.map((o) => o.word))}`;
  $('r-card').insertAdjacentHTML('beforeend', `<div style="margin-top:12px"><button id="r-skip">I don't know</button></div>`);
  if ($('s-play')) { $('s-play').onclick = () => say(q.word, 'en', q.ipa); say(q.word, 'en', q.ipa); }
  $('r-skip').onclick = () => soundAnswer(-1);
  $('r-card').querySelectorAll('.opts button').forEach((b) => (b.onclick = () => soundAnswer(Number(b.dataset.i))));
}
async function soundAnswer(picked) {
  const s = state.session;
  const q = s && s.items[s.done];
  if (!q || s.answered === s.done) return;
  s.answered = s.done;
  const r = scoreAnswer(await store.getMeta('sound-stats', {}), q, picked);
  await store.setMeta('sound-stats', r.stats);
  if (r.right) s.right++;
  $('r-card').querySelectorAll('.opts button').forEach((b) => {
    const i = Number(b.dataset.i);
    b.disabled = true;
    if (i === q.answer) b.classList.add('right');
    else if (i === picked) b.classList.add('wrong');
  });
  $('r-skip').disabled = true;
  const mark = q.type === 'pair' ? q.sym : r.miss;
  const note = r.right ? '' : missNote(r.miss, r.took);
  const why = (r.miss && r.took ? `<div class="muted">${esc(r.miss)}, not ${esc(r.took)}.</div>` : '') + (note ? `<div class="muted" style="margin-top:4px">${esc(note)}</div>` : '');
  const wrap = document.createElement('div');
  wrap.innerHTML = `<p class="verdict ${r.right ? 'ok' : 'no'}">${r.right ? 'Correct' : picked < 0 ? 'Answer' : 'Not quite'} <span style="color:var(--fg)">${esc(q.word)}</span></p>
    <div class="ipa">${mark ? markIpa(q.ipa, mark, esc) : esc(q.ipa)}</div>${why}${canSpeak() ? `<div style="margin-top:8px">${iconBtn('speaker', 'Listen', 'data-rsay', 'sm')}</div>` : ''}
    <div class="grades" style="grid-template-columns:1fr"><button class="primary" data-next>Next</button></div>`;
  $('r-card').appendChild(wrap);
  const rs = wrap.querySelector('[data-rsay]');
  if (rs) rs.onclick = () => say(q.word, 'en', q.ipa);
  const nx = wrap.querySelector('[data-next]');
  nx.onclick = () => { s.done++; soundCard(); };
  nx.focus();
}

// A card with only the sentence you read is too easy: you remember the sentence, not the word.
// Before asking, add one or two other sentences from the dictionary, then an AI sentence if a key is set. Tried once a week at most.
async function ensureExamples(card) {
  if (card.lang !== 'en' || card.kind === 'ref' || (!navigator.onLine && !state.dictOn)) return;
  if (sentencePool(card).length >= 2 || Date.now() - (card.exTried || 0) < 7 * 864e5) return;
  const add = [];
  const job = (async () => {
    try {
      const r = await lookup(card.word, 'en');
      for (const x of (r && r.senses) || []) if (x.example && x.example.length < 160 && x.example.split(/\s+/).length >= 5) add.push(x.example);
    } catch {}
    card.examples = [...new Set([...(card.examples || []), ...add])].slice(0, 6);
    if (sentencePool(card).length < 2 && hasKey(state.settings) && navigator.onLine) {
      try { const t = await aiExample(state.settings, { word: card.word, meaning: card.meaning, pos: card.pos }); if (t) card.examples = [...(card.examples || []), t].slice(0, 6); } catch {}
    }
  })();
  await Promise.race([job, new Promise((r) => setTimeout(r, 8000))]);
  // Read again: the card may have been answered while this was fetched. Not an edit, so updatedAt stays and a real edit on another device wins the sync.
  const cur = (await view('words')).find((x) => x.id === card.id);
  if (cur) await store.backend.put('words', { ...cur, examples: [...new Set([...(cur.examples || []), ...(card.examples || [])])].slice(0, 6), exTried: Date.now() }).catch(() => {});
}
// Fetched for the next cards while you answer this one: waiting for the dictionary before each card is what made a card slow to show.
const exJobs = new Map();
function prefetchExamples(id) {
  if (!exJobs.has(id)) {
    exJobs.set(id, (async () => {
      const w = (await view('words')).find((x) => x.id === id);
      if (w) await ensureExamples(structuredClone(w));
    })().catch(() => {}).finally(() => exJobs.delete(id)));
  }
  return exJobs.get(id);
}

async function nextCard() {
  const s = state.session;
  if (!s) return;
  if (!s.queue.length) {
    $('r-progress').textContent = '';
    const scoped = poolOf(await store.words(), s.mode).filter((w) => inScope(w, $('r-book').value, $('r-chap').value));
    const dueN = dueOf(scoped, Date.now(), Infinity, s.mode).length;
    const upN = upOf(scoped, Date.now(), Infinity, s.mode).length;
    $('r-card').innerHTML = `<h2 style="margin:0">Round complete</h2><p>${s.right} of ${s.unique} ${s.mode === 'sent' ? 'read without Again' : 'right on the first try'}.</p>
      <div class="row wrap">${dueN ? `<button class="primary" id="r-more">${ic('play')}<span>Next round (${dueN} due)</span></button>` : upN ? `<button id="r-more">${ic('fast')}<span>Review ahead</span></button>` : ''}<button id="r-home">Done</button></div>`;
    if ($('r-more')) $('r-more').onclick = () => startRound(dueN ? 'due' : 'ahead');
    $('r-home').onclick = () => { state.session = null; renderReviewHome(); };
    return;
  }
  if (s.mode !== 'sent') {
    await Promise.race([prefetchExamples(s.queue[0]), new Promise((r) => setTimeout(r, 300))]);
    for (const id of s.queue.slice(1, 4)) prefetchExamples(id);
  }
  const common = s.mode === 'sent' ? null : await freqRanks();
  if (state.session !== s) return;
  const words = await view('words');
  s.all = words;
  const card = structuredClone(words.find((w) => w.id === s.queue[0]));
  if (!card) { s.queue.shift(); return nextCard(); }
  if (s.mode === 'sent') return sentCard(card);
  if (card.lang === 'en') warmRec(card.word);
  const q = buildQuestion(card, words, pickType(card, words), Math.random, common);
  if (q.sentence && card.lastSent !== q.sentence) { card.lastSent = q.sentence; store.backend.put('words', card).catch(() => {}); }
  s.cur = { card, q };
  $('r-progress').textContent = `${s.done + 1} / ${s.total}`;
  const label = { cloze: 'Fill in the blank', def2word: 'Which word matches this meaning?', word2def: 'What does this word mean?', typing: 'Type the word for this meaning' }[q.type];
  const hint = q.type === 'cloze' && q.hint ? `<div class="muted">Meaning: ${esc(q.hint)}</div>` : '';
  $('r-card').innerHTML = `<div class="muted">${label}</div><div class="q">${esc(q.prompt)}</div>${hint}
    ${q.options ? `<div class="opts">${q.options.map((o, i) => `<button data-i="${i}">${esc(o)}</button>`).join('')}</div>`
      : `<p class="muted" id="r-hintv"></p><div class="row" style="margin-top:12px"><input id="r-input" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Your answer"><button class="primary" id="r-ok">${ic('check')}<span>Check</span></button></div><p class="muted" id="r-other"></p>`}
    <div class="row wrap" style="margin-top:12px"><button id="r-skip">I don't know</button>${q.options ? '' : '<button id="r-hint">Hint</button>'}</div>`;
  $('r-skip').onclick = () => reveal(false, null);
  if (q.options) {
    $('r-card').querySelectorAll('.opts button').forEach((b) => (b.onclick = () => reveal(isCorrect(q, q.options[Number(b.dataset.i)]), q.options[Number(b.dataset.i)])));
  } else {
    const submit = () => {
      const v = $('r-input').value;
      if (!v.trim()) return;
      const other = !isCorrect(q, v) && savedOther(card, words, v);
      if (!other) return reveal(isCorrect(q, v), v);
      const m = String(other.meaning || '');
      $('r-other').textContent = `You also saved ${shownWord(other)}${m ? ` (${m.length > 100 ? m.slice(0, 100) + '…' : m})` : ''}. This card is a different word.`;
      $('r-input').value = '';
      $('r-input').focus();
    };
    $('r-hint').onclick = () => {
      s.cur.hints = (s.cur.hints || 0) + 1;
      $('r-hintv').textContent = hintOf(q.answer, s.cur.hints);
      $('r-hint').disabled = !hintMore(q.answer, s.cur.hints);
      $('r-input').focus();
    };
    $('r-ok').onclick = submit;
    // Without preventDefault the same Enter press also clicks the grade button that reveal() focuses, skipping the answer.
    $('r-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } });
    $('r-input').focus();
  }
}

// A saved sentence: read it with the stuck parts marked, then open the explanation and say how it went.
function sentCard(card) {
  const s = state.session;
  s.cur = { card };
  $('r-progress').textContent = `${s.done + 1} / ${s.total}`;
  $('r-card').innerHTML = `<div class="muted">Can you read it now?</div>
    <div class="sq">${markParts(card.surface, card.focus, esc)}</div>
    ${card.note ? `<div class="muted" style="margin-top:8px">Your question: ${esc(card.note)}</div>` : ''}
    ${(card.textTitle || bookOf(card)) ? `<div class="muted" style="margin-top:4px">${esc(bookOf(card) || card.textTitle)}</div>` : ''}
    <div class="row wrap" style="margin-top:12px"><button class="primary" id="r-show">${ic('sparkle')}<span>Show explanation</span></button>${canSpeak() ? iconBtn('speaker', 'Listen', 'id="r-ssay"') : ''}<button id="r-sedit" hidden>${ic('edit')}<span>Edit</span></button></div>
    <div id="r-drill" hidden></div><div id="r-ans"></div>`;
  if ($('r-ssay')) $('r-ssay').onclick = () => say(card.surface.slice(0, 600), 'en');
  $('r-sedit').onclick = async () => {
    if (!(await editWord(card))) return;
    const cur = (await store.words()).find((x) => x.id === card.id);
    if (state.session !== s || s.cur.card !== card) return;
    if (!cur) { s.cur.graded = true; s.queue.shift(); s.total--; return nextCard(); }
    for (const f of ['drill', 'memo', 'answers']) delete card[f];
    Object.assign(card, await store.withLong(cur));
    $('r-card').querySelector('.sq').innerHTML = markParts(card.surface, card.focus, esc);
    const e = explanationOf(card);
    if (e && e.text) $('r-drill').innerHTML = explHtml(e);
    paintMemo($('r-drill'), card, true);
    paintAnswers($('r-ans'), card);
  };
  $('r-show').onclick = async () => {
    $('r-show').disabled = true;
    await drillInto($('r-drill'), card);
    if (state.session !== s || s.cur.card !== card) return;
    $('r-show').hidden = true;
    $('r-sedit').hidden = false;
    await paintMemo($('r-drill'), card, true);
    await paintAnswers($('r-ans'), card);
    const pv = previewIntervals(card.srs);
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="grades g4">
      <button data-g="again">Again<small>${pv.again}</small></button>
      <button data-g="hard">Hard<small>${pv.hard}</small></button>
      <button data-g="good" class="primary">Good<small>${pv.good}</small></button>
      <button data-g="easy">Easy<small>${pv.easy}</small></button></div>`;
    $('r-card').appendChild(wrap);
    wrap.querySelectorAll('[data-g]').forEach((b) => (b.onclick = () => grade(b.dataset.g, b.dataset.g !== 'again')));
  };
}

// Your memo on the back of the card, after the answer.
async function paintMemo(box, card, after = false) {
  let m = box.querySelector('.md.memo');
  if (!hasLong(card, 'memo')) { if (m) m.remove(); return; }
  if (typeof card.memo !== 'string') Object.assign(card, await store.withLong(card));
  if (!m) {
    m = document.createElement('div');
    m.className = 'md memo';
    const g = box.querySelector('.grades');
    if (g && !after) g.before(m); else box.appendChild(m);
  }
  m.innerHTML = renderMd(card.memo);
}

function reveal(ok, given) {
  const s = state.session;
  const { card, q } = s.cur;
  $('r-card').querySelectorAll('.opts button').forEach((b) => {
    b.disabled = true;
    if (b.textContent === q.answer) b.classList.add('right');
    else if (b.textContent === given) b.classList.add('wrong');
  });
  $('r-card').querySelectorAll('#r-skip,#r-ok,#r-input,#r-hint').forEach((n) => (n.disabled = true));
  const fullSentence = card.sentence ? `<div class="sent muted">“${esc(card.sentence)}”</div>` : '';
  // A blank asked "hesitated": that is the answer, with the word as saved beside it.
  const asIn = q.type === 'cloze' && normalize(q.answer) !== normalize(shownWord(card));
  const verdict = `<p class="verdict ${ok ? 'ok' : 'no'}">${ok ? 'Correct' : given === null ? 'Answer' : 'Not quite'} <span style="color:var(--fg)">${esc(asIn ? q.answer : shownWord(card))}</span>${asIn ? ` <span class="muted">${esc(shownWord(card))}</span>` : ''}</p>
    <div>${esc(card.meaning)}</div>${fullSentence}${hasVoice(card.lang) ? '<div style="margin-top:8px">' + iconBtn('speaker', 'Listen', 'data-rsay', 'sm') + '</div>' : ''}`;
  const wrap = document.createElement('div');
  if (ok) {
    const pv = previewIntervals(card.srs);
    wrap.innerHTML = `${verdict}<div class="grades">
      <button data-g="hard">Hard<small>${pv.hard}</small></button>
      <button data-g="good" class="primary">Good<small>${pv.good}</small></button>
      <button data-g="easy">Easy<small>${pv.easy}</small></button></div>`;
  } else {
    wrap.innerHTML = `${verdict}<div class="grades" style="grid-template-columns:1fr"><button class="primary" data-g="again">Next<small>again in 10m</small></button></div>`;
  }
  $('r-card').appendChild(wrap);
  paintMemo(wrap, card);
  const rs = wrap.querySelector('[data-rsay]');
  if (rs) rs.onclick = () => say(card.word, card.lang, card.phonetic);
  if (rs && state.settings.autoSay) say(card.word, card.lang, card.phonetic);
  wrap.querySelectorAll('[data-g]').forEach((b) => (b.onclick = () => grade(b.dataset.g, ok)));
  // Found with a hint: Enter gives Hard, not Good.
  wrap.querySelector(s.cur.hints && ok ? '[data-g="hard"]' : '[data-g]:last-child, [data-g="good"]')?.focus();
}

async function grade(g, ok) {
  const s = state.session;
  if (!s || !s.cur || s.cur.graded) return;
  s.cur.graded = true;
  $('r-card').querySelectorAll('[data-g]').forEach((b) => (b.disabled = true));
  const { card } = s.cur;
  const now = Date.now();
  card.srs = review(card.srs, g, now);
  const st = card.stats || { right: 0, wrong: 0 };
  card.stats = { right: (st.right || 0) + (ok ? 1 : 0), wrong: (st.wrong || 0) + (ok ? 0 : 1) };
  // Examples fetched while the card was shown are kept.
  const cur = (await view('words')).find((x) => x.id === card.id);
  if (cur) { card.examples = [...new Set([...(cur.examples || []), ...(card.examples || [])])].slice(0, 6); if (cur.exTried) card.exTried = cur.exTried; }
  // Deleted while it was shown: writing it would bring it back.
  if (!cur) { s.queue.shift(); s.total--; return nextCard(); }
  await store.updateWord(card);
  await store.logReview(now);
  s.queue.shift();
  if (ok && !s.requeued.has(card.id)) s.right++;
  if (!ok && !s.requeued.has(card.id)) {
    s.requeued.add(card.id);
    s.queue.push(card.id);
    s.total++;
  }
  s.done++;
  refreshBadge();
  nextCard();
}

/* ---------- sync ---------- */
// Another device read this open text to somewhere else. As Kindle asks before going to the furthest page read,
// the place is offered, not jumped to; until you move, this device does not send its own place over it.
let lastMoveAt = 0;
['touchstart', 'wheel', 'keydown', 'mousedown'].forEach((e) => window.addEventListener(e, () => { lastMoveAt = Date.now(); }, { passive: true, capture: true }));
async function offerOtherPlace(id, before) {
  const rd = await readingMeta();
  const pos = rd.pos[id];
  if (pos == null || pos === before || pos === firstVisible().pos) return;
  state.otherPlace = { id, at: Date.now() };
  toast(`Another device is at ${readProgress(rd, state.text).pct}% of this text.`, { label: 'Go there', run: () => {
    state.otherPlace = null;
    scrollToPos(pos, (rd.off && rd.off[id]) || 84);
  } });
}
let syncTimer, syncing = false, syncAgain = false;
const onRepo = () => !!(state.settings.repoToken && state.settings.repoOwner);
const onGist = () => !onRepo() && !!(state.settings.gistToken && state.settings.gistToken.trim());
const canSync = () => onRepo() || onGist();
// What a sync writes in is not a change of this device's own to send back.
const quietStore = () => ({ ...store, applySnapshot: async (...a) => { muted = true; try { return await store.applySnapshot(...a); } finally { muted = false; } } });
const repoRecord = async () => ((await rawBackend.get('meta', 'syncRepo')) || {}).value || null;
function scheduleSync(delay = 12000) {
  if (!canSync()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), delay);
}
function syncStatus(msg, bad = false) {
  const el = $('sync-msg');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('bad', bad);
}
function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}
function paintSync() {
  const on = canSync();
  $('sync-off').hidden = onRepo();
  $('sync-move').hidden = !onGist();
  $('sync-on').hidden = !on;
  if (on && !$('sync-msg').classList.contains('bad')) syncStatus(state.settings.lastSync ? `Synced ${ago(state.settings.lastSync)}.` : 'Connected.');
}
async function afterPull(openId, placeBefore) {
  await moveLong();
  await moveBodies();
  await foldCtx();
  await upgradeOld();
  await refreshSaved();
  refreshBadge();
  if (!$('tab-read').hidden && $('read-view').hidden) renderTextList();
  if (!$('tab-words').hidden) renderWords();
  if (!$('tab-review').hidden && $('review-run').hidden) renderReviewHome();
  if (openId && state.text && state.text.id === openId && !$('read-view').hidden) await offerOtherPlace(openId, placeBefore);
}
async function syncNow({ quiet = true } = {}) {
  if (!canSync()) return;
  if (!navigator.onLine) { syncStatus('Offline. It syncs when you are back online.'); return; }
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  syncStatus('Syncing…');
  try {
    const openId = state.text && !$('read-view').hidden ? state.text.id : null;
    const placeBefore = openId ? (await readingMeta()).pos[openId] : null;
    let r;
    if (onRepo()) {
      r = await runRepoSync({ link: { token: state.settings.repoToken, owner: state.settings.repoOwner, branch: state.settings.repoBranch || 'main' }, store: quietStore(), record: await repoRecord() });
      await rawBackend.put('meta', { key: 'syncRepo', value: r.record });
    } else {
      r = await runSync({ token: state.settings.gistToken.trim(), gistId: state.settings.gistId || '', store: quietStore() });
      state.settings.gistId = r.gistId;
    }
    state.settings.lastSync = Date.now();
    await rawBackend.put('meta', { key: 'settings', value: state.settings });
    if (r.pulled) await afterPull(openId, placeBefore);
    syncStatus(r.created ? 'Sync created. Connect your other devices with the same token.' : r.pulled ? 'Synced. Updates from another device were applied.' : 'Synced just now.');
  } catch (e) {
    if (e.pulled) await afterPull(null, null).catch(() => {});
    if (e.code === 'busy') syncAgain = true;
    syncStatus(e instanceof SyncError ? e.message : 'Sync failed: ' + (e.message || e), true);
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; scheduleSync(2000); }
  }
}
$('sync-connect').onclick = async () => {
  const t = $('sync-token').value.trim();
  if (!t) return syncStatus('Paste a GitHub token first.', true);
  if (!navigator.onLine) return syncStatus('Offline. Connect when you are back online.', true);
  if (syncing) return syncStatus('Wait for the sync to finish, then connect.', true);
  syncing = true;
  syncStatus('Connecting…');
  let note = '';
  try {
    const link = await connectRepo(t);
    if (onGist()) {
      // What this device has not sent to the gist yet comes along; a gist that cannot be read does not stop the move,
      // since every device brings its own words when it connects.
      try {
        const g = await leaveGist({ token: state.settings.gistToken.trim(), gistId: state.settings.gistId || '', store: quietStore() });
        if (g.pulled) await afterPull(null, null);
      } catch (e) {
        if (e instanceof SyncError && e.code === 'network') throw e;
        note = ' The old Gist could not be read, so connect your other devices too.';
      }
    }
    state.settings.repoToken = t;
    state.settings.repoOwner = link.owner;
    state.settings.repoBranch = link.branch;
    delete state.settings.gistToken;
    delete state.settings.gistId;
    delete state.settings.lastSync;
    await rawBackend.delete('meta', 'syncRepo');
    await rawBackend.put('meta', { key: 'settings', value: state.settings });
    $('sync-token').value = '';
  } catch (e) {
    syncing = false;
    return syncStatus(e instanceof SyncError ? e.message : 'Could not connect: ' + (e.message || e), true);
  }
  syncing = false;
  paintSync();
  await syncNow();
  if (note) syncStatus($('sync-msg').textContent + note, $('sync-msg').classList.contains('bad'));
};
$('sync-now').onclick = () => syncNow();
$('sync-off-btn').onclick = async () => {
  if (!confirm('Disconnect sync on this device? Your words stay here and in the cloud copy.')) return;
  for (const k of ['gistToken', 'gistId', 'repoToken', 'repoOwner', 'repoBranch', 'lastSync']) delete state.settings[k];
  await rawBackend.delete('meta', 'syncRepo');
  await store.setMeta('settings', state.settings);
  paintSync();
};
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (canSync()) syncNow(); } else if (canSync() && Date.now() - (state.settings.lastSync || 0) > 60000) syncNow(); });
window.addEventListener('online', () => scheduleSync(1000));

/* ---------- offline ---------- */
let keepState = '';
async function paintOffInfo() {
  const el = $('off-info');
  if (!el) return;
  const n = await ccount();
  const u = await storageUsage();
  const mb = u.used ? ` · ${(u.used / 1048576).toFixed(1)} MB used on this device` : '';
  const keep = keepState === 'not-kept' ? 'Add the app to your home screen so the browser keeps it.' : '';
  el.textContent = `${n} looked-up answer${n === 1 ? '' : 's'} saved for offline${mb}. ${keep}`.trim();
}
$('off-clear').addEventListener('click', async () => {
  if (!confirm('Clear the saved lookups? Your words and texts stay.')) return;
  await cclear();
  paintOffInfo();
  toast('Cleared.');
});
async function paintDictInfo(msg = '') {
  const el = $('dict-info');
  if (!el) return;
  const m = await dictMeta();
  state.dictOn = !!m;
  el.textContent = msg || (m ? `Installed: ${m.name ? `${m.name}, ` : ''}${m.n.toLocaleString()} entries, ${(m.size / 1048576).toFixed(0)} MB on this device.` : dictSupported() ? 'Not installed.' : 'This browser cannot use a dictionary file.');
  $('dict-remove').hidden = !m;
  $('dict-import').textContent = m ? 'Replace dictionary' : 'Import dictionary';
}
$('dict-import').addEventListener('click', () => $('dict-file').click());
$('dict-file').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  if (!dictSupported()) return paintDictInfo('This browser cannot use a dictionary file.');
  $('dict-import').disabled = true;
  try {
    await importDict(f, (p) => { $('dict-info').textContent = `Importing… ${Math.round(p * 100)}%`; });
    await paintDictInfo();
    toast('Dictionary ready.');
  } catch (err) {
    const why = { format: 'This is not a dictionary file.', notdict: 'This is not a dictionary file.', locked: 'This file is locked (DRM) and cannot be read.', compression: 'This dictionary file is packed in a way the app cannot read.', unsupported: 'This browser cannot use a dictionary file.' };
    await paintDictInfo(why[err.message] || ((await dictMeta()) ? 'Could not import. The old dictionary is kept. Free some space, or remove it first, and try again.' : 'Could not import. Free some space and try again.'));
  }
  $('dict-import').disabled = false;
});
$('dict-remove').addEventListener('click', async () => {
  if (!confirm('Remove the dictionary file from this device?')) return;
  await removeDict();
  paintDictInfo();
});
paintDictInfo();
// The reader's bar sticks below the offline bar; on top of each other, the bar's buttons could not be reached.
function paintOnline() {
  $('offline-bar').hidden = navigator.onLine;
  document.documentElement.style.setProperty('--offh', navigator.onLine ? '0px' : $('offline-bar').offsetHeight + 'px');
}
window.addEventListener('online', paintOnline);
window.addEventListener('offline', paintOnline);
window.addEventListener('resize', paintOnline);
paintOnline();

/* ---------- boot ---------- */
// Answers pasted before the paste box cleaned them still carry their code block or a line of chatter.
// The text before cleaning is kept on this device in case something was taken that should not have been.
async function cleanDrills() {
  const todo = structuredClone((await view('words')).filter((w) => w.drill && cleanSaved(w.drill) && cleanSaved(w.drill) !== w.drill.trim()));
  if (!todo.length) return;
  const was = await store.getMeta('drill-before-clean', {});
  for (const w of todo) was[w.id] = w.drill;
  await store.setMeta('drill-before-clean', was);
  for (const w of todo) { w.drill = cleanSaved(w.drill); await store.updateWord(w); }
}
// Words saved before explanations and memos were kept apart still carry them; moved once, not an edit.
async function moveLong() {
  const todo = (await view('words')).filter((w) => !w.long && (typeof w.drill === 'string' || typeof w.memo === 'string'));
  if (!todo.length) return;
  muted = true;
  try { for (const w of todo) await store.backend.put('words', w); } finally { muted = false; }
}
// Texts saved before 0.136.0 carry their body in the row; moved once, not an edit.
async function moveBodies() {
  const todo = (await view('texts')).filter((t) => typeof t.body === 'string');
  if (!todo.length) return;
  muted = true;
  try { await store.backend.putMany('texts', todo); } finally { muted = false; }
}
// A topic's one-line note became the start of its Note. A copy from a device not yet updated can bring one back.
async function foldCtx() {
  const todo = (await view('words')).filter((w) => w.ctx && String(w.ctx).trim());
  for (const w0 of todo) {
    const w = await store.withLong(w0);
    const c = String(w.ctx).trim();
    w.memo = (w.memo || '').includes(c) ? w.memo : [c, w.memo].filter(Boolean).join('\n\n');
    delete w.ctx;
    await store.updateWord(w);
  }
}
// 0.112.0 folded Brand, Style and Other into the eight types.
// 0.114.0 stopped cutting a capitalised topic to a dictionary base form, so Hons saved as "hon" goes back to "hons".
// 0.121.0 joined book names that differ only in their quote marks.
async function joinBookSpellings() {
  const ws = await view('words'), ts = await view('texts');
  const alias = bookAliases([...ws.map((w) => w.book), ...ts.map((t) => t.book)]);
  if (!alias.size) return;
  const moved = ws.filter((w) => alias.has(w.book)).map((w) => ({ ...w, book: alias.get(w.book) }));
  if (moved.length) await putQuiet(moved);
  for (const t of ts) if (alias.has(t.book)) await store.saveText({ ...t, book: alias.get(t.book) });
  scheduleSync();
}
async function upgradeOld() {
  await joinBookSpellings();
  const rd = await readingMeta();
  const wrong = wrongReads(rd, await store.texts());
  if (wrong.length) {
    rd.undone = rd.undone || {};
    for (const id of wrong) { delete rd.done[id]; rd.undone[id] = Date.now(); }
    await store.setMeta('reading', rd);
    scheduleSync();
  }
  for (const w0 of (await view('words')).filter((w) => w.rtype && Object.hasOwn(OLD_REF_TYPES, w.rtype))) {
    const w = await store.withLong(w0);
    w.rtype = OLD_REF_TYPES[w.rtype];
    await store.updateWord(w);
  }
  const all = await view('words');
  const keys = new Set(all.map((w) => w.key));
  const cut = all.filter((w) => w.lang === 'en' && w.kind === 'ref' && /\p{Lu}/u.test(w.surface || '') && w.surface.toLowerCase().trim() !== w.word && !keys.has(wordKey('en', w.surface)));
  for (const w0 of cut) {
    const w = await store.withLong(w0);
    const oldKey = w.key;
    const img = await store.getMeta('img:' + oldKey, '');
    w.word = w.surface.toLowerCase().trim();
    w.key = wordKey('en', w.word);
    if (w.phFor === w0.word) { w.phonetic = ''; for (const f of ['phFor', 'phDict', 'phNone']) delete w[f]; }
    await store.updateWord(w);
    if (img) { await store.setMeta('img:' + w.key, img); await store.backend.delete('meta', 'img:' + oldKey); }
    await store.tombstone('w:' + oldKey);
    addPron(w.id);
  }
}

// Phrases saved from a text before 0.115.0 kept the form they had there ("snuffed out"); they move to the dictionary form
// when Wiktionary knows it. One you typed in yourself, or changed, is left alone.
async function basePhrases() {
  if (!navigator.onLine) return;
  const all = await view('words');
  const todo = all.filter((w) => w.lang === 'en' && !w.kind && !w.pending && /\s/.test(w.word) && w.word === normKey(w.surface || '') && (w.sentences || []).some((s) => normKey(s.text).includes(w.word)));
  let moved = 0;
  for (const w0 of todo) {
    const { base, sure } = await phraseBase(w0.surface || w0.word).catch(() => ({}));
    if (!sure || !base || base === w0.word) continue;
    const twin = (await store.words()).find((x) => x.lang === 'en' && x.id !== w0.id && x.word === base);
    moved++;
    // Joined before any rename: the drop's tombstone must be its old key, not the twin's.
    if (twin) { await store.mergeInto(twin.id, w0.id); continue; }
    const w = await store.withLong(w0);
    const oldKey = w.key;
    w.word = base;
    w.key = wordKey('en', base);
    await store.updateWord(w);
    await store.tombstone('w:' + oldKey);
  }
  if (!moved) return;
  await refreshSaved();
  if (!$('tab-words').hidden) renderWords();
}

(async function boot() {
  const saved = await store.getMeta('settings', null);
  if (saved) Object.assign(state.settings, saved);
  applyReaderPrefs();
  $('set-limit').value = state.settings.limit;
  $('set-relay').value = state.settings.relay || '';
  $('set-ai').value = state.settings.ai;
  $('set-accent').value = state.settings.accent || 'US';
  if (canSpeak()) fillVoices();
  $('set-auto').checked = !!state.settings.autoSay;
  $('set-key').value = state.settings.key || '';
  $('set-bkey').value = state.settings.backupKey || '';
  $('set-model').value = state.settings.model || '';
  $('set-model').placeholder = DEFAULT_MODEL;
  await cleanDrills();
  await moveLong();
  await moveBodies();
  await foldCtx();
  await upgradeOld();
  await refreshSaved();
  renderTextList();
  refreshBadge();
  paintSync();
  (canSync() ? syncNow() : Promise.resolve()).then(basePhrases).catch(() => {});
  let last = 'read';
  try { last = localStorage.getItem('wb-tab') || 'read'; } catch {}
  if (last !== 'read' && $('tab-' + last)) showTab(last);
  // The Read tab starts on the library, not the text read last: that one may be at an older place than another device
  // got to, and reading on from it would send the older place back.
  keepStorage().then((s) => { keepState = s; paintOffInfo(); });
  setTimeout(() => ctrim(), 8000);
  paintOffInfo();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && location.hostname !== 'localhost') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
