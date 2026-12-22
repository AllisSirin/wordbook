const norm = (v) => (v.lang || '').replace('_', '-');
const wantOf = (lang, accent) => (lang === 'ko' ? ['ko-KR', 'ko'] : accent === 'UK' ? ['en-GB', 'en-US', 'en'] : ['en-US', 'en-GB', 'en']);
const fits = (v, code) => (code.length === 2 ? norm(v).toLowerCase().startsWith(code) : norm(v).toLowerCase() === code.toLowerCase());

// `chosen` is a voice name picked in Settings; voices differ by device, so one missing here falls back to the automatic pick.
// Edge lists a child voice among its online ones (Ana, Maisie), and a Multilingual twin of several; neither is offered or picked.
const CHILD = /\b(Ana|Maisie)\b/;
const baseName = (v) => shortName(v).replace(/Multilingual$/, '');
// Edge lists hundreds of voices; comparing each twin with every other voice froze the Words tab, which asks once per word.
const plain = (vs) => {
  const single = new Set(vs.filter((v) => !/Multilingual/.test(v.name)).map(baseName));
  return vs.filter((v) => !CHILD.test(v.name) && !(/Multilingual/.test(v.name) && single.has(baseName(v))));
};

export function pickVoice(voices, lang = 'en', accent = 'US', chosen = '') {
  if (!voices || !voices.length) return null;
  voices = plain(voices);
  const want = wantOf(lang, accent);
  const mine = chosen && voices.find((v) => v.name === chosen && fits(v, want[want.length - 1]));
  if (mine) return mine;
  for (const code of want) {
    const hit = voices.filter((v) => fits(v, code));
    if (hit.length) return hit.find((v) => /natural|neural|google|online|premium|enhanced/i.test(v.name)) || hit.find((v) => !v.localService) || hit[0];
  }
  return null;
}

// Only the voices of the accent picked; other English accents only when there is none of it.
export function voiceChoices(voices, lang = 'en', accent = 'US') {
  const vs = plain(voices || []);
  for (const code of wantOf(lang, accent)) {
    const hit = vs.filter((v) => fits(v, code));
    if (hit.length) return hit.sort((a, b) => b.localService - a.localService || shortName(a).localeCompare(shortName(b)));
  }
  return [];
}

export const shortName = (v) => v.name.replace(/\s+-\s+.*$/, '').replace(/^Microsoft\s+/, '').replace(/\s+Online\s*\(Natural\)$/, '').trim();
const REGION = { US: 'US', GB: 'UK', AU: 'Australia', CA: 'Canada', IN: 'India', IE: 'Ireland', NZ: 'New Zealand', ZA: 'South Africa', SG: 'Singapore', PH: 'Philippines', NG: 'Nigeria', KE: 'Kenya', TZ: 'Tanzania', HK: 'Hong Kong' };
// The accent of an English voice, from its language code: en-GB is UK.
export const accentOf = (v) => { const m = norm(v).match(/^en-([A-Za-z]{2})/i); return m ? REGION[m[1].toUpperCase()] || m[1].toUpperCase() : ''; };
export const voiceName = (v) => (accentOf(v) ? `${shortName(v)} (${accentOf(v)})` : shortName(v));
// An online voice is fetched from the internet each time it speaks, so it starts later than one on this device.
export const voiceLabel = (v) => `${voiceName(v)} · ${v.localService ? 'on this device' : 'online'}`;

export const listVoices = () => (canSpeak() && speechSynthesis.getVoices().length ? speechSynthesis.getVoices() : cached);

export function speechLang(lang, accent = 'US') {
  return lang === 'ko' ? 'ko-KR' : accent === 'UK' ? 'en-GB' : 'en-US';
}

// Without a voice for the language the browser reads it with another one, so the button is better left out.
// Asked once per word in the list: each getVoices() call makes Edge build its hundreds of voices again, so the list kept here is used.
const voiceFor = new Map();
let lastLook = 0;
export function hasVoice(lang) {
  if (!canSpeak()) return false;
  if (!cached.length && Date.now() - lastLook > 2000) {
    lastLook = Date.now();
    try { cached = speechSynthesis.getVoices() || []; } catch {}
  }
  if (!cached.length) return true;
  if (!voiceFor.has(lang)) voiceFor.set(lang, !!pickVoice(cached, lang));
  return voiceFor.get(lang);
}

export function canSpeak() {
  return typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
}

let cached = [];
if (typeof speechSynthesis !== 'undefined' && speechSynthesis.addEventListener) {
  const load = () => { voiceFor.clear(); try { cached = speechSynthesis.getVoices() || []; } catch {} };
  load();
  speechSynthesis.addEventListener('voiceschanged', load);
}

export function speak(text, { lang = 'en', accent = 'US', rate = 0.95, voice = '', onFail } = {}) {
  const t = String(text || '').trim();
  if (!t || !canSpeak()) return false;
  const go = (useVoice) => {
    const u = new SpeechSynthesisUtterance(t);
    u.lang = speechLang(lang, accent);
    u.rate = rate;
    if (useVoice) {
      const v = pickVoice(listVoices(), lang, accent, voice);
      if (v) u.voice = v;
    }
    let started = false;
    u.onstart = () => { started = true; };
    u.onerror = (e) => {
      if (e && (e.error === 'canceled' || e.error === 'interrupted')) return;
      if (useVoice && !started) go(false);
      else if (onFail) onFail(e && e.error);
    };
    speechSynthesis.speak(u);
  };
  const busy = speechSynthesis.speaking || speechSynthesis.pending;
  if (busy) { speechSynthesis.cancel(); setTimeout(() => go(true), 80); } else go(true);
  try { speechSynthesis.resume(); } catch {}
  return true;
}

// Which recording to play for a word, or '' to let the voice read it.
// One saying the saved pronunciation wins. Otherwise one in the accent picked, when the word has only one way to say it there:
// a word said two ways (read: /riːd/, /rɛd/) needs the one saved. A recording in another accent only is not played.
const ipaKey = (x) => String(x || '').toLowerCase().replace(/[/[\]().\s‿]/g, '').replace(/ɹ/g, 'r').replace(/ɡ/g, 'g');
export const recAccent = (url) => { const m = String(url).match(/-(uk|us|au|ca|ie|nz|sc)\.(mp3|ogg|wav)$/i); return m ? m[1].toUpperCase() : ''; };
export function pickRecording(list, { ipa = '', accent = 'US', ogg = true } = {}) {
  const ok = (list || []).filter((r) => r.url && (ogg || !/\.ogg$/i.test(r.url)));
  const mine = ok.filter((r) => recAccent(r.url) === (accent === 'UK' ? 'UK' : 'US'));
  const want = ipaKey(ipa);
  if (want) {
    const same = ok.filter((r) => ipaKey(r.ipa) === want);
    if (same.length) return (same.find((r) => mine.includes(r)) || same[0]).url;
  }
  const ways = new Set(ok.map((r) => ipaKey(r.ipa)).filter(Boolean));
  if (want && ways.size > 1) return '';
  return mine.length && new Set(mine.map((r) => ipaKey(r.ipa))).size === 1 ? mine[0].url : '';
}

export function unlockSpeech() {
  if (!canSpeak()) return;
  const once = () => {
    document.removeEventListener('pointerdown', once, true);
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {}
  };
  document.addEventListener('pointerdown', once, true);
}
