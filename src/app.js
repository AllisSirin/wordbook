import { createStore, idbBackend, toCsv, toAnkiTsv } from './store.js';
import { tokenize, sentenceAt, sentenceBounds, paragraphAt, isPassage, wordCounts, escapeHtml as esc } from './text.js';
import { candidates } from './lemma.js';
import { lookup, naverUrl, aiPrompt, ASK_MODES, koMeaning, translateGoogle } from './dict.js';
import { hasKey, aiWord, aiKoWord, aiAsk, geminiCall, DEFAULT_MODEL } from './llm.js';
import { speak, canSpeak } from './speech.js';
import { renderMd } from './md.js';
import { buildCandidates, joinMeanings } from './cands.js';
import { review, previewIntervals, dueWords, streak, dayKey } from './srs.js';
import { buildQuestion, pickType, isCorrect } from './quiz.js';

const $ = (id) => document.getElementById(id);
const SAY = (lang) => canSpeak() ? `<button class="say" data-say aria-label="듣기" title="듣기">듣기</button><button class="say acc" data-accent aria-label="발음 바꾸기" title="미국식/영국식 바꾸기">${state.settings.accent === 'UK' ? 'UK' : 'US'}</button>` : '';
function say(text, lang) { if (!speak(text, { lang, accent: state.settings.accent })) toast('이 브라우저는 소리 내어 읽기를 지원하지 않아요.'); }
const store = createStore(idbBackend());
const state = { text: null, savedEn: new Set(), settings: { limit: 20, ai: 'https://chatgpt.com/', key: '', model: '', accent: 'US' }, session: null, lookupSeq: 0 };

const STOP = new Set('the a an and or but if of to in on at by for with from as is are was were be been it its this that these those he she they we you i his her their our your not no so than then there here which who whom what when where while will would can could should may might do does did have has had also into over about up out more most some any such only just very'.split(' '));

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.id);
  toast.id = setTimeout(() => (t.hidden = true), 1800);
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
  const words = await store.words();
  state.savedEn = new Set(words.filter((w) => w.lang === 'en').map((w) => w.word));
  return words;
}

async function refreshBadge() {
  const words = await store.words();
  const log = await store.getMeta('log', {});
  const done = log[dayKey(Date.now())] || 0;
  const left = Math.max(0, state.settings.limit - done);
  const n = Math.min(dueWords(words).length, left);
  const b = $('badge');
  b.hidden = n === 0;
  b.textContent = n;
  return { n, words, done };
}

/* ---------- tabs ---------- */
function showTab(name) {
  document.querySelectorAll('.tab').forEach((s) => (s.hidden = s.id !== 'tab-' + name));
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  closeSheet();
  if (name === 'words') renderWords();
  if (name === 'review') renderReviewHome();
  if (name === 'ko') renderKoRecent();
  if (name === 'read') renderTextList();
}
$('nav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) showTab(b.dataset.tab);
});

/* ---------- sheet ---------- */
function syncSheetPad() {
  const sh = $('sheet');
  const h = sh.hidden ? 0 : Math.ceil($('sheet-body').getBoundingClientRect().height);
  document.documentElement.style.setProperty('--sheet-h', h + 'px');
}
function openSheet(html) {
  $('sheet-body').innerHTML = html;
  $('sheet-body').classList.remove('folded');
  $('sheet').hidden = false;
  syncSheetPad();
}
function toggleFold(on) {
  const b = $('sheet-body');
  if ($('sheet').hidden) return;
  b.classList.toggle('folded', on ?? !b.classList.contains('folded'));
  const f = b.querySelector('[data-fold]');
  if (f) f.textContent = b.classList.contains('folded') ? '펼치기' : '접기';
  syncSheetPad();
}
if (typeof ResizeObserver !== 'undefined') new ResizeObserver(syncSheetPad).observe($('sheet-body'));
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') toggleFold(true); });
function closeSheet() {
  $('sheet').hidden = true;
  syncSheetPad();
  document.querySelectorAll('.w.on').forEach((n) => n.classList.remove('on'));
}

/* ---------- reading ---------- */
async function renderTextList() {
  const texts = await store.texts();
  $('text-list').innerHTML = texts.length
    ? texts
        .map(
          (t) => `<li data-id="${t.id}"><div class="t">${esc(t.title)}</div><div class="s">${esc(t.body.slice(0, 80).replace(/\s+/g, ' '))}</div>
          <div class="acts"><button data-act="open">읽기</button><button data-act="del" class="danger">삭제</button></div></li>`,
        )
        .join('')
    : '<li class="muted">아직 저장한 글이 없어요.</li>';
}

$('text-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('li').dataset.id;
  const t = (await store.texts()).find((x) => x.id === id);
  if (btn.dataset.act === 'open') openReader(t);
  if (btn.dataset.act === 'del' && confirm('이 글을 삭제할까요? 단어장은 그대로 남아요.')) {
    await store.deleteText(id);
    renderTextList();
  }
});

$('btn-start').addEventListener('click', async () => {
  const body = $('text-body').value;
  if (!body.trim()) return toast('글을 먼저 붙여 넣어 주세요.');
  const t = await store.saveText({ id: state.text && state.editing ? state.text.id : undefined, title: $('text-title').value.trim(), body });
  state.editing = false;
  openReader(t);
});

async function openReader(t) {
  state.text = t;
  await refreshSaved();
  $('read-input').hidden = true;
  $('read-view').hidden = false;
  $('read-title').textContent = t.title;
  renderReader();
  window.scrollTo(0, 0);
}

function isKnown(raw) {
  return candidates(raw).some((c) => state.savedEn.has(c));
}

function renderReader() {
  const html = tokenize(state.text.body)
    .map((tk) =>
      tk.type === 'word'
        ? `<span class="w${isKnown(tk.text) ? ' known' : ''}" data-start="${tk.start}">${esc(tk.text)}</span>`
        : esc(tk.text),
    )
    .join('');
  $('reader').innerHTML = html;
}

$('btn-back').addEventListener('click', () => {
  closeSheet();
  $('read-view').hidden = true;
  $('read-input').hidden = false;
  renderTextList();
});
$('btn-edit').addEventListener('click', () => {
  $('text-body').value = state.text.body;
  $('text-title').value = state.text.title;
  state.editing = true;
  $('read-view').hidden = true;
  $('read-input').hidden = false;
});

$('btn-preview').addEventListener('click', async () => {
  await refreshSaved();
  const counts = [...wordCounts(state.text.body)]
    .filter(([w]) => w.length > 2 && !STOP.has(w) && !isKnown(w))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 60);
  openSheet(`<div class="row between"><b>아직 단어장에 없는 단어 (${counts.length}개)</b><button data-close>닫기</button></div>
    <p class="muted">많이 나온 순서예요. 눌러서 뜻을 확인하세요.</p>
    <div class="pv">${counts.map(([w, n]) => `<span><a href="#" data-preview="${esc(w)}">${esc(w)}</a>${n > 1 ? ' ×' + n : ''}</span>`).join('')}</div>`);
});

$('sheet-body').addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) return closeSheet();
  if (e.target.closest('[data-fold]')) return toggleFold();
  const ac = e.target.closest('[data-accent]');
  if (ac) {
    state.settings.accent = state.settings.accent === 'UK' ? 'US' : 'UK';
    store.setMeta('settings', state.settings);
    $('set-accent').value = state.settings.accent;
    document.querySelectorAll('[data-accent]').forEach((b) => (b.textContent = state.settings.accent));
    const w = $('lk-word') ? $('lk-word').textContent : '';
    if (w) say(w, 'en');
    return;
  }
  const p = e.target.closest('[data-preview]');
  if (p) {
    e.preventDefault();
    const w = p.dataset.preview;
    const idx = state.text.body.toLowerCase().search(new RegExp('(^|[^a-z])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z])'));
    const at = idx < 0 ? 0 : idx + (state.text.body[idx].match(/[a-z]/i) ? 0 : 1);
    openLookup({ phrase: w, index: at });
  }
});

let selTimer;
function handleSelection(e) {
  clearTimeout(selTimer);
  selTimer = setTimeout(() => {
    const sel = window.getSelection();
    const reader = $('reader');
    if (sel && !sel.isCollapsed && reader.contains(sel.anchorNode) && reader.contains(sel.focusNode)) {
      const phrase = sel.toString().replace(/\s+/g, ' ').trim();
      if (!phrase || phrase.length > 4000) return;
      const first = (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode).closest?.('.w');
      const last = (sel.focusNode.nodeType === 3 ? sel.focusNode.parentElement : sel.focusNode).closest?.('.w');
      const starts = [first, last].filter(Boolean).map((n) => Number(n.dataset.start));
      const index = starts.length ? Math.min(...starts) : 0;
      sel.removeAllRanges();
      if (isPassage(phrase)) openAsk({ text: phrase, index });
      else openLookup({ phrase, index });
    }
  }, 250);
}
$('reader').addEventListener('pointerup', handleSelection);
$('reader').addEventListener('click', (e) => {
  const span = e.target.closest('.w');
  if (!span) return;
  if (!window.getSelection().isCollapsed) return;
  document.querySelectorAll('.w.on').forEach((n) => n.classList.remove('on'));
  span.classList.add('on');
  openLookup({ phrase: span.textContent, index: Number(span.dataset.start), single: true });
});

async function openLookup({ phrase, index }) {
  const body = state.text.body;
  const at = Math.min(index, body.length - 1);
  const [s0, e0] = sentenceBounds(body, at);
  const sentence = sentenceAt(body, at);
  const context = body.slice(Math.max(0, s0 - 200), Math.min(body.length, e0 + 200)).replace(/\s+/g, ' ').trim();
  const multi = /\s/.test(phrase);
  const seq = ++state.lookupSeq;
  const ctx = { phrase, sentence, context, index, multi, lang: 'en', textId: state.text.id, textTitle: state.text.title };
  const data = { ok: false, ko: null, senses: [], ai: null, aiError: '', phonetic: '', lemma: '', dictDone: false, aiDone: !hasKey(state.settings), picked: null, saved: null };
  buildLookupSheet(ctx, data);
  const alive = () => seq === state.lookupSeq;
  (async () => {
    const forms = candidates(phrase);
    data.saved = multi ? (await store.words()).find((w) => w.lang === 'en' && w.word === phrase.toLowerCase()) : (await store.words()).find((w) => w.lang === 'en' && forms.includes(w.word));
    if (alive()) paintLookup(ctx, data);
  })();
  const dictP = multi ? translateGoogle(phrase, 'en', 'ko').then((ko) => ({ ok: false, error: 'phrase', ko })) : lookup(phrase, 'en');
  dictP
    .then((r) => { if (alive()) { Object.assign(data, r, { dictDone: true }); paintLookup(ctx, data); } })
    .catch(() => { if (alive()) { data.dictDone = true; paintLookup(ctx, data); } });
  if (hasKey(state.settings)) {
    aiWord(state.settings, { word: phrase, sentence, context })
      .then((a) => { if (alive()) { data.ai = a; data.aiDone = true; paintLookup(ctx, data); } })
      .catch((e) => { if (alive()) { data.aiError = e.message || 'AI 호출에 실패했어요.'; data.aiDone = true; paintLookup(ctx, data); } });
  }
}

async function sendToAi(prompt) {
  try { await navigator.clipboard.writeText(prompt); toast('질문을 복사했어요. 열린 창에 붙여 넣으세요.'); }
  catch { toast('복사하지 못했어요. 창이 열리면 직접 적어 주세요.'); }
  window.open(state.settings.ai, '_blank', 'noopener');
}

async function streamInto(out, prompt) {
  out.hidden = false;
  out.classList.add('md');
  out.textContent = '답을 만드는 중이에요…';
  let raf = 0;
  let latest = '';
  const paint = () => { raf = 0; out.innerHTML = renderMd(latest); };
  try {
    await aiAsk(state.settings, prompt, (t) => { latest = t; if (!raf) raf = setTimeout(paint, 60); });
    clearTimeout(raf);
    paint();
  } catch (e) {
    out.textContent = e.message;
  }
}

function openAsk({ text, index, mode = 'grammar' }) {
  const body = state.text.body;
  const at = Math.min(index, body.length - 1);
  const context = paragraphAt(body, at);
  const shown = text.length > 300 ? text.slice(0, 300) + '…' : text;
  openSheet(`<div class="row between"><b>AI에게 묻기</b><span class="hbtns"><button data-fold>접기</button><button data-close>닫기</button></span></div>
    <div class="sent">${esc(shown)} ${canSpeak() ? '<button class="say" id="ask-say">듣기</button>' : ''}</div>
    <div class="modes">${Object.entries(ASK_MODES).map(([k, m]) => `<button data-mode="${k}" class="${k === mode ? 'primary' : ''}">${m.label}</button>`).join('')}</div>
    <input class="meaning" id="ask-q" placeholder="궁금한 점이 있으면 적어 주세요 (선택)" autocomplete="off">
    <details class="pvw"><summary>보낼 질문 미리 보기</summary><pre id="ask-pre"></pre></details>
    <div class="actions"><button class="primary" id="ask-copy">질문 복사만</button><button id="ask-go">복사하고 AI 열기</button><button id="ask-ctx">문단 전체로 묻기</button><button id="ask-tr">바로 번역</button>${hasKey(state.settings) ? '<button id="ask-run" class="primary">앱에서 답 받기</button>' : ''}</div>
    <div id="ask-out" class="sent" hidden></div>`);
  let cur = mode;
  let sel = text;
  const build = () => aiPrompt({ text: sel, context, mode: cur, question: $('ask-q').value });
  const refresh = () => {
    $('ask-pre').textContent = build();
    document.querySelectorAll('.modes button').forEach((b) => b.classList.toggle('primary', b.dataset.mode === cur));
  };
  document.querySelectorAll('.modes button').forEach((b) => (b.onclick = () => { cur = b.dataset.mode; if (cur === 'free') $('ask-q').focus(); refresh(); }));
  $('ask-q').oninput = refresh;
  $('ask-ctx').onclick = () => { sel = context; $('ask-ctx').disabled = true; refresh(); toast('문단 전체를 질문에 담았어요.'); };
  if ($('ask-say')) $('ask-say').onclick = () => say(text.slice(0, 600), 'en');
  $('ask-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(build()); toast('질문을 복사했어요.'); }
    catch { $('ask-pre').parentElement.open = true; toast('복사하지 못했어요. 미리 보기의 글을 직접 복사해 주세요.'); }
  };
  $('ask-go').onclick = () => sendToAi(build());
  $('ask-tr').onclick = async () => {
    const out = $('ask-out');
    out.hidden = false;
    out.textContent = '번역하는 중이에요…';
    if (hasKey(state.settings)) return streamInto(out, aiPrompt({ text: text.slice(0, 3000), context, mode: 'translate' }));
    const r = await translateGoogle(text.slice(0, 1500), 'en', 'ko');
    out.textContent = r ? r.text : '번역하지 못했어요. 잠시 뒤 다시 해 보거나 AI에게 물어보세요.';
  };
  if ($('ask-run')) $('ask-run').onclick = async () => {
    const out = $('ask-out');
    out.hidden = false;
    streamInto(out, build());
  };
  refresh();
}

function senseHtml(senses, n = 3) {
  return senses
    .slice(0, n)
    .map((s) => `<div class="sense"><span class="pos">${esc(s.pos)}</span>${esc(s.def)}${s.example ? `<div class="ex">“${esc(s.example)}”</div>` : ''}</div>`)
    .join('');
}

const NOTE = {
  network: '사전에 연결하지 못했어요. 네이버 사전에서 확인하거나 뜻을 직접 적어 주세요.',
  notfound: '자동으로 뜻을 찾지 못했어요. 네이버 사전에서 확인하거나 뜻을 직접 적어 주세요.',
  phrase: '표현은 자동 조회를 하지 않아요. 네이버 사전이나 AI로 확인하고 뜻을 적어 두세요.',
};

function buildLookupSheet(ctx, data) {
  const { phrase, sentence, lang } = ctx;
  const hl = sentence ? esc(sentence).replace(esc(phrase), `<b>${esc(phrase)}</b>`) : '';
  openSheet(`<div class="row between"><div><span class="word" id="lk-word">${esc(phrase)}</span><span class="ph" id="lk-ph"></span> ${SAY()}</div><span class="hbtns"><button data-fold>접기</button><button data-close aria-label="닫기">닫기</button></span></div>
    <div id="lk-saved" class="saved" hidden></div>
    <div id="lk-cands" class="cands"></div>
    <p id="lk-status" class="muted"></p>
    <details id="lk-en" hidden><summary>영영 뜻</summary><div id="lk-en-body"></div></details>
    ${hl ? `<div class="sent">${hl} ${canSpeak() ? '<button class="say" data-say-sent aria-label="문장 듣기" title="문장 듣기">문장 듣기</button>' : ''}</div>` : ''}
    <input class="meaning" id="my-meaning" placeholder="직접 적은 뜻도 함께 저장돼요 (선택)" autocomplete="off">
    <div class="actions">
      <button class="primary" id="btn-save">선택한 뜻 저장</button>
      <a class="btn" id="lk-naver" href="${naverUrl(phrase, lang)}" target="_blank" rel="noopener">네이버 사전</a>
      <button id="btn-ai">AI에게 묻기</button>
      <button id="btn-copy">질문 복사만</button>
      ${sentence ? '<button id="btn-ask-s">문장 통째로 묻기</button>' : ''}
    </div>`);
  $('lk-cands').addEventListener('change', (e) => {
    const c = e.target.closest('input[type=checkbox]');
    if (!c) return;
    data.picked = [...$('lk-cands').querySelectorAll('input:checked')].map((x) => x.value);
  });
  $('btn-save').onclick = async () => {
    const chosen = data.picked || (data.cands?.length ? [data.cands[0].text] : []);
    const meaning = joinMeanings(chosen, $('my-meaning').value);
    if (!meaning) return toast('저장할 뜻을 고르거나 적어 주세요.');
    const lemma = (!ctx.multi && data.ai?.lemma) || data.lemma || phrase.toLowerCase();
    const pos = data.ai?.pos || data.senses?.[0]?.pos || data.ko?.groups?.[0]?.pos || '';
    const r = await store.saveWord({ lang, word: lemma, surface: phrase, meaning, pos, phonetic: data.phonetic || '', sentence, textId: ctx.textId, textTitle: ctx.textTitle });
    toast(r.created ? '저장했어요.' : r.addedMeaning ? '이미 있는 단어라 새 뜻과 문장을 더했어요.' : '이미 있는 뜻이라 문장만 더했어요.');
    await refreshSaved();
    renderReader();
    refreshBadge();
    closeSheet();
  };
  const sw = document.querySelector('#sheet-body [data-say]');
  if (sw) sw.onclick = () => say(ctx.phrase, 'en');
  const ss = document.querySelector('#sheet-body [data-say-sent]');
  if (ss) ss.onclick = () => say(ctx.sentence, 'en');
  $('btn-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(aiPrompt({ word: phrase, sentence, context: ctx.context })); toast('질문을 복사했어요.'); }
    catch { toast('복사하지 못했어요.'); }
  };
  $('btn-ai').onclick = () => sendToAi(aiPrompt({ word: phrase, sentence, context: ctx.context }));
  if ($('btn-ask-s')) $('btn-ask-s').onclick = () => openAsk({ text: sentence, index: ctx.index, mode: 'grammar' });
  paintLookup(ctx, data);
}

function paintLookup(ctx, data) {
  if (!$('lk-cands')) return;
  data.cands = buildCandidates(data);
  const pick = data.picked || (data.cands[0] ? [data.cands[0].text] : []);
  $('lk-word').textContent = (!ctx.multi && data.ai?.lemma) || data.lemma || ctx.phrase;
  $('lk-ph').textContent = data.phonetic || '';
  $('lk-cands').innerHTML = data.cands
    .map((c, i) => `<label class="cand"><input type="checkbox" value="${esc(c.text)}"${pick.includes(c.text) ? ' checked' : ''}><span class="tag${i === 0 && data.ai ? ' ctx' : ''}">${esc(c.label)}</span><span class="ct">${c.pos && c.pos !== c.label ? `<i>${esc(c.pos)}</i> ` : ''}${esc(c.text)}</span></label>`)
    .join('');
  const wait = [];
  if (!data.dictDone) wait.push('사전을 찾는 중');
  if (!data.aiDone) wait.push('AI가 문맥 뜻을 만드는 중');
  let st = wait.length ? wait.join(', ') + '이에요…' : '';
  if (!wait.length && !data.cands.length) st = NOTE[data.error] || NOTE.notfound;
  if (data.aiError) st += ` AI: ${data.aiError}`;
  if (data.ai?.note) st += ` ${data.ai.note}`;
  $('lk-status').textContent = st.trim();
  const sv = $('lk-saved');
  sv.hidden = !data.saved;
  if (data.saved) sv.innerHTML = `이미 저장한 단어예요. <b>${esc(data.saved.meaning)}</b><br><span class="muted">다른 뜻을 고르고 저장하면 뜻이 추가돼요.</span>`;
  $('lk-en').hidden = !data.senses?.length;
  if (data.senses?.length) $('lk-en-body').innerHTML = senseHtml(data.senses, 3);
  const w = data.lemma || ctx.phrase;
  $('lk-naver').href = naverUrl(w, ctx.lang);
}

/* ---------- korean quick tab ---------- */
let koTimer;
let koCur = null;
$('ko-word').addEventListener('input', () => {
  clearTimeout(koTimer);
  const w = $('ko-word').value.trim();
  if (!w) { koCur = null; $('ko-result').hidden = true; return; }
  koTimer = setTimeout(() => koLookup(w), 350);
});
$('ko-word').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  koSave();
});

async function koLookup(w) {
  const seq = ++state.lookupSeq;
  let r = null;
  if (hasKey(state.settings)) {
    try { r = await aiKoWord(state.settings, w); } catch (e) { r = null; state.koErr = e.message; }
  }
  if (!r) r = await lookup(w, 'ko');
  if (seq !== state.lookupSeq || $('ko-word').value.trim() !== w) return;
  koCur = { word: w, result: r };
  const box = $('ko-result');
  box.hidden = false;
  const first = r.ok ? r.senses[0] : null;
  box.innerHTML = `<div class="word">${esc(w)}</div>
    ${r.ok ? `<div class="sense"><span class="pos">${esc(first.pos)}</span>${esc(first.def)}</div>
      ${r.senses.length > 1 ? `<details><summary>뜻 더 보기 (${r.senses.length - 1})</summary>${senseHtml(r.senses.slice(1), 8)}</details>` : ''}`
      : `<p class="muted">${NOTE[r.error] || NOTE.notfound}</p><input class="meaning" id="ko-meaning" placeholder="뜻을 직접 적고 Enter" autocomplete="off">`}
    <div class="actions"><a class="btn" href="${naverUrl(w, 'ko')}" target="_blank" rel="noopener">네이버 국어사전</a></div>
    <p class="muted">Enter 를 누르면 저장해요.</p>`;
  const mi = $('ko-meaning');
  if (mi) mi.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); koSave(); } });
}

async function koSave() {
  const w = $('ko-word').value.trim();
  if (!w) return;
  if (!koCur || koCur.word !== w) { await koLookup(w); }
  const r = koCur.result;
  const my = $('ko-meaning')?.value.trim();
  const meaning = my || (r.ok ? r.senses[0].def : '');
  if (!meaning) { $('ko-meaning')?.focus(); return toast('뜻을 적어 주세요.'); }
  const { created } = await store.saveWord({ lang: 'ko', word: w, surface: w, meaning, pos: r.ok ? r.senses[0].pos : '' });
  toast(created ? `‘${w}’ 저장했어요.` : `‘${w}’ 는 이미 있어요.`);
  $('ko-word').value = '';
  $('ko-result').hidden = true;
  koCur = null;
  $('ko-word').focus();
  renderKoRecent();
  refreshBadge();
}

async function renderKoRecent() {
  const list = (await store.words()).filter((w) => w.lang === 'ko').sort((a, b) => b.createdAt - a.createdAt).slice(0, 10);
  $('ko-recent').innerHTML = list.length
    ? list.map((w) => `<li><span class="t">${esc(w.word)}</span> <span class="s">${esc(w.meaning.slice(0, 60))}</span></li>`).join('')
    : '<li class="muted">아직 저장한 한국어 단어가 없어요.</li>';
}

/* ---------- word list ---------- */
async function renderWords() {
  const words = await store.words();
  const q = $('w-search').value.trim().toLowerCase();
  const lang = $('w-lang').value;
  const list = words
    .filter((w) => (!lang || w.lang === lang) && (!q || w.word.includes(q) || w.meaning.toLowerCase().includes(q)))
    .sort((a, b) => b.createdAt - a.createdAt);
  $('w-count').textContent = `${list.length}개`;
  $('w-list').innerHTML = list.length
    ? list
        .slice(0, 300)
        .map(
          (w) => `<li data-id="${w.id}"><div><span class="t">${esc(w.word)}</span>${w.phonetic ? ` <span class="s">${esc(w.phonetic)}</span>` : ''} <span class="s">${w.lang === 'ko' ? '한국어' : '영어'}</span></div>
          <div>${esc(w.meaning)}</div>
          ${w.sentence ? `<div class="s">“${esc(w.sentence)}”</div>` : ''}
          <div class="s">${w.stats.right}번 맞힘 · ${w.stats.wrong}번 틀림 · 다음 복습 ${new Date(w.srs.due).toLocaleDateString('ko-KR')}</div>
          <div class="acts">${canSpeak() ? '<button data-act="say">듣기</button>' : ''}<button data-act="edit">뜻 고치기</button><a class="btn" href="${naverUrl(w.word, w.lang)}" target="_blank" rel="noopener">네이버 사전</a><button data-act="del" class="danger">삭제</button></div></li>`,
        )
        .join('')
    : '<li class="muted">저장한 단어가 없어요.</li>';
  const log = await store.getMeta('log', {});
  const total = Object.values(log).reduce((a, b) => a + b, 0);
  $('stats').textContent = `연속 학습 ${streak(log)}일 · 오늘 복습 ${log[dayKey(Date.now())] || 0}개 · 지금까지 복습 ${total}번`;
}
$('w-search').addEventListener('input', renderWords);
$('w-lang').addEventListener('change', renderWords);
$('w-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('li').dataset.id;
  const w = (await store.words()).find((x) => x.id === id);
  if (btn.dataset.act === 'say') return say(w.word, w.lang);
  if (btn.dataset.act === 'del' && confirm(`‘${w.word}’ 를 삭제할까요?`)) {
    await store.deleteWord(id);
    await refreshSaved();
    renderWords();
    refreshBadge();
  }
  if (btn.dataset.act === 'edit') {
    const m = prompt('뜻을 고쳐 주세요.', w.meaning);
    if (m && m.trim()) { w.meaning = m.trim(); await store.updateWord(w); renderWords(); }
  }
});

$('set-limit').addEventListener('change', async () => {
  const v = Math.min(200, Math.max(5, Number($('set-limit').value) || 20));
  state.settings.limit = v;
  $('set-limit').value = v;
  await store.setMeta('settings', state.settings);
  refreshBadge();
});
$('set-accent').addEventListener('change', async () => { state.settings.accent = $('set-accent').value; await store.setMeta('settings', state.settings); say('hello', 'en'); });
$('set-auto').addEventListener('change', async () => { state.settings.autoSay = $('set-auto').checked; await store.setMeta('settings', state.settings); });
$('set-ai').addEventListener('change', async () => {
  state.settings.ai = $('set-ai').value;
  await store.setMeta('settings', state.settings);
});
$('set-key').addEventListener('change', async () => { state.settings.key = $('set-key').value.trim(); await store.setMeta('settings', state.settings); $('set-msg').textContent = state.settings.key ? '저장했어요. 연결 확인을 눌러 보세요.' : '키를 지웠어요.'; });
$('set-model').addEventListener('change', async () => { state.settings.model = $('set-model').value.trim(); await store.setMeta('settings', state.settings); });
$('set-test').onclick = async () => {
  state.settings.key = $('set-key').value.trim();
  state.settings.model = $('set-model').value.trim();
  await store.setMeta('settings', state.settings);
  $('set-msg').textContent = '확인하는 중이에요…';
  try { await geminiCall(state.settings, '1+1 의 답을 숫자 하나로만 답하세요.'); $('set-msg').textContent = '연결됐어요.'; }
  catch (e) { $('set-msg').textContent = e.message; }
};
$('x-json').onclick = async () => download(`wordbook-${dayKey(Date.now())}.json`, await store.exportJson(), 'application/json');
$('x-csv').onclick = async () => download('wordbook.csv', toCsv(await store.words()), 'text/csv;charset=utf-8');
$('x-anki').onclick = async () => download('wordbook-anki.txt', toAnkiTsv(await store.words()), 'text/plain;charset=utf-8');
$('x-import').onclick = () => $('x-file').click();
$('x-file').onchange = async () => {
  const f = $('x-file').files[0];
  if (!f) return;
  try {
    const r = await store.importJson(await f.text());
    toast(`${r.added}개 불러왔고 ${r.skipped}개는 이미 있어서 건너뛰었어요.`);
    await refreshSaved();
    renderWords();
    refreshBadge();
  } catch (err) {
    toast(err.message || '불러오지 못했어요.');
  }
  $('x-file').value = '';
};

/* ---------- review ---------- */
async function renderReviewHome() {
  $('review-home').hidden = false;
  $('review-run').hidden = true;
  const { n, words, done } = await refreshBadge();
  const totalDue = dueWords(words).length;
  $('due-line').textContent = n ? `오늘 복습 ${n}개` : '오늘 복습할 단어가 없어요';
  $('btn-review').hidden = n === 0;
  $('review-note').textContent =
    totalDue > n ? `오늘 한도(${state.settings.limit}개) 때문에 ${totalDue - n}개는 내일로 넘겨요.`
    : words.length === 0 ? '읽기 탭에서 단어를 저장하면 여기에 쌓여요.'
    : done ? `오늘 ${done}개 복습했어요.` : '';
}

$('btn-review').addEventListener('click', async () => {
  const { n, words } = await refreshBadge();
  const queue = dueWords(words, Date.now(), n).map((w) => w.id);
  if (!queue.length) return;
  state.session = { queue, all: words, requeued: new Set(), done: 0, total: queue.length, unique: queue.length, right: 0 };
  $('review-home').hidden = true;
  $('review-run').hidden = false;
  nextCard();
});
$('r-quit').addEventListener('click', () => { state.session = null; renderReviewHome(); });

async function nextCard() {
  const s = state.session;
  if (!s) return;
  if (!s.queue.length) {
    $('r-progress').textContent = '';
    $('r-card').innerHTML = `<h2 style="margin:0">끝났어요</h2><p>${s.unique}개 중 ${s.right}개를 한 번에 맞혔어요.</p><button class="primary" id="r-home">처음으로</button>`;
    $('r-home').onclick = () => { state.session = null; renderReviewHome(); };
    return;
  }
  const words = await store.words();
  s.all = words;
  const card = words.find((w) => w.id === s.queue[0]);
  if (!card) { s.queue.shift(); return nextCard(); }
  const q = buildQuestion(card, words, pickType(card, words));
  s.cur = { card, q };
  $('r-progress').textContent = `${s.done + 1} / ${s.total}`;
  const label = { cloze: '빈칸에 들어갈 단어는?', def2word: '이 뜻의 단어는?', word2def: '이 단어의 뜻은?', typing: '이 뜻의 단어를 써 보세요.' }[q.type];
  const hint = q.type === 'cloze' && q.hint ? `<div class="muted">뜻: ${esc(q.hint)}</div>` : '';
  $('r-card').innerHTML = `<div class="muted">${label}</div><div class="q">${esc(q.prompt)}</div>${hint}
    ${q.options ? `<div class="opts">${q.options.map((o, i) => `<button data-i="${i}">${esc(o)}</button>`).join('')}</div>`
      : `<div class="row" style="margin-top:12px"><input id="r-input" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="정답 입력"><button class="primary" id="r-ok">확인</button></div>`}
    <div style="margin-top:12px"><button id="r-skip">모르겠어요</button></div>`;
  $('r-skip').onclick = () => reveal(false, null);
  if (q.options) {
    $('r-card').querySelectorAll('.opts button').forEach((b) => (b.onclick = () => reveal(isCorrect(q, q.options[Number(b.dataset.i)]), q.options[Number(b.dataset.i)])));
  } else {
    const submit = () => { const v = $('r-input').value; if (v.trim()) reveal(isCorrect(q, v), v); };
    $('r-ok').onclick = submit;
    $('r-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) submit(); });
    $('r-input').focus();
  }
}

function reveal(ok, given) {
  const s = state.session;
  const { card, q } = s.cur;
  $('r-card').querySelectorAll('.opts button').forEach((b) => {
    b.disabled = true;
    if (b.textContent === q.answer) b.classList.add('right');
    else if (b.textContent === given) b.classList.add('wrong');
  });
  $('r-card').querySelectorAll('#r-skip,#r-ok,#r-input').forEach((n) => (n.disabled = true));
  const fullSentence = card.sentence ? `<div class="sent muted">“${esc(card.sentence)}”</div>` : '';
  const verdict = `<p class="verdict ${ok ? 'ok' : 'no'}">${ok ? '맞아요.' : given === null ? '정답은 이거예요.' : '아쉬워요.'} <span style="color:var(--fg)">${esc(card.word)}</span></p>
    <div>${esc(card.meaning)}</div>${fullSentence}${canSpeak() ? '<div style="margin-top:8px"><button data-rsay>단어 듣기</button></div>' : ''}`;
  const wrap = document.createElement('div');
  if (ok) {
    const pv = previewIntervals(card.srs);
    wrap.innerHTML = `${verdict}<div class="grades">
      <button data-g="hard">어려웠어요<small>${pv.hard} 뒤</small></button>
      <button data-g="good" class="primary">괜찮았어요<small>${pv.good} 뒤</small></button>
      <button data-g="easy">쉬웠어요<small>${pv.easy} 뒤</small></button></div>`;
  } else {
    wrap.innerHTML = `${verdict}<div class="grades" style="grid-template-columns:1fr"><button class="primary" data-g="again">다음 <small>10분 뒤 다시 나와요</small></button></div>`;
  }
  $('r-card').appendChild(wrap);
  const rs = wrap.querySelector('[data-rsay]');
  if (rs) rs.onclick = () => say(card.word, card.lang);
  if (state.settings.autoSay) say(card.word, card.lang);
  wrap.querySelectorAll('[data-g]').forEach((b) => (b.onclick = () => grade(b.dataset.g, ok)));
  wrap.querySelector('[data-g]:last-child, [data-g="good"]')?.focus();
}

async function grade(g, ok) {
  const s = state.session;
  const { card } = s.cur;
  const now = Date.now();
  card.srs = review(card.srs, g, now);
  card.stats = { right: card.stats.right + (ok ? 1 : 0), wrong: card.stats.wrong + (ok ? 0 : 1) };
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

/* ---------- boot ---------- */
(async function boot() {
  const saved = await store.getMeta('settings', null);
  if (saved) Object.assign(state.settings, saved);
  $('set-limit').value = state.settings.limit;
  $('set-ai').value = state.settings.ai;
  $('set-accent').value = state.settings.accent || 'US';
  $('set-auto').checked = !!state.settings.autoSay;
  $('set-key').value = state.settings.key || '';
  $('set-model').value = state.settings.model || '';
  $('set-model').placeholder = DEFAULT_MODEL;
  await refreshSaved();
  renderTextList();
  refreshBadge();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && location.hostname !== 'localhost') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
