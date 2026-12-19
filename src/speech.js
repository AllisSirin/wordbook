export function pickVoice(voices, lang = 'en', accent = 'US') {
  if (!voices || !voices.length) return null;
  const want = lang === 'ko' ? ['ko-KR', 'ko'] : accent === 'UK' ? ['en-GB', 'en-US', 'en'] : ['en-US', 'en-GB', 'en'];
  const norm = (v) => (v.lang || '').replace('_', '-');
  for (const code of want) {
    const hit = voices.filter((v) => (code.length === 2 ? norm(v).toLowerCase().startsWith(code) : norm(v).toLowerCase() === code.toLowerCase()));
    if (hit.length) return hit.find((v) => /natural|neural|google|online|premium|enhanced/i.test(v.name)) || hit.find((v) => !v.localService) || hit[0];
  }
  return null;
}

export function speechLang(lang, accent = 'US') {
  return lang === 'ko' ? 'ko-KR' : accent === 'UK' ? 'en-GB' : 'en-US';
}

// Without a voice for the language the browser reads it with another one, so the button is better left out.
export function hasVoice(lang) {
  if (!canSpeak()) return false;
  const vs = speechSynthesis.getVoices().length ? speechSynthesis.getVoices() : cached;
  return !vs.length || !!pickVoice(vs, lang);
}

export function canSpeak() {
  return typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
}

let cached = [];
if (typeof speechSynthesis !== 'undefined' && speechSynthesis.addEventListener) {
  const load = () => { try { cached = speechSynthesis.getVoices() || []; } catch {} };
  load();
  speechSynthesis.addEventListener('voiceschanged', load);
}

export function speak(text, { lang = 'en', accent = 'US', rate = 0.95, onFail } = {}) {
  const t = String(text || '').trim();
  if (!t || !canSpeak()) return false;
  const go = (useVoice) => {
    const u = new SpeechSynthesisUtterance(t);
    u.lang = speechLang(lang, accent);
    u.rate = rate;
    if (useVoice) {
      const v = pickVoice(speechSynthesis.getVoices().length ? speechSynthesis.getVoices() : cached, lang, accent);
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

export function unlockSpeech() {
  if (!canSpeak()) return;
  const once = () => {
    document.removeEventListener('pointerdown', once, true);
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {}
  };
  document.addEventListener('pointerdown', once, true);
}
