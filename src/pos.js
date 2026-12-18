// One short form for a part of speech, whichever dictionary it came from (English or Korean names).
const MAP = [
  [/^(noun|명사|n)\.?$/i, 'n.'], [/^(verb|동사|v|vi|vt)\.?$/i, 'v.'], [/^(adjective|형용사|adj)\.?$/i, 'adj.'], [/^(adverb|부사|adv)\.?$/i, 'adv.'],
  [/^(preposition|전치사|prep)\.?$/i, 'prep.'], [/^(conjunction|접속사|conj)\.?$/i, 'conj.'], [/^(pronoun|대명사|pron)\.?$/i, 'pron.'],
  [/^(interjection|exclamation|감탄사|int|exclam)\.?$/i, 'int.'], [/^(determiner|article|한정사|관사|det)\.?$/i, 'det.'],
  [/^(phrasal verb|구동사|ph-v)$/i, 'phr. v.'], [/^(idiom|phrase|숙어|관용구|구)$/i, 'idiom'], [/^(abbreviation|약어|abbr)\.?$/i, 'abbr.'],
];
export function normPos(p) {
  const s = String(p || '').trim();
  if (!s) return '';
  for (const [re, v] of MAP) if (re.test(s)) return v;
  return /^[a-z.\- ]{1,8}\.$/.test(s) ? s : '';
}

// "[명사] 달리기" -> "n. 달리기" (only brackets that name a part of speech; other brackets stay).
export function tidyMeaning(text) {
  return String(text || '').replace(/\[([^\]\[]{1,12})\]\s*/g, (m, p) => (normPos(p) ? normPos(p) + ' ' : m));
}
