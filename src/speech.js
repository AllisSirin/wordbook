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

export function canSpeak() {
  return typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function speak(text, { lang = 'en', accent = 'US', rate = 0.95 } = {}) {
  const t = String(text || '').trim();
  if (!t || !canSpeak()) return false;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(t);
  u.lang = speechLang(lang, accent);
  u.rate = rate;
  const v = pickVoice(speechSynthesis.getVoices(), lang, accent);
  if (v) u.voice = v;
  speechSynthesis.speak(u);
  return true;
}
