const IRREGULAR = {
  was: 'be', were: 'be', is: 'be', are: 'be', am: 'be', been: 'be', being: 'be',
  had: 'have', has: 'have', did: 'do', does: 'do', done: 'do', went: 'go', gone: 'go', goes: 'go',
  made: 'make', said: 'say', took: 'take', taken: 'take', came: 'come', saw: 'see', seen: 'see',
  knew: 'know', known: 'know', got: 'get', gotten: 'get', gave: 'give', given: 'give',
  found: 'find', thought: 'think', told: 'tell', became: 'become', left: 'leave', felt: 'feel',
  brought: 'bring', began: 'begin', begun: 'begin', kept: 'keep', held: 'hold', wrote: 'write',
  written: 'write', stood: 'stand', heard: 'hear', ran: 'run', met: 'meet', paid: 'pay',
  sat: 'sit', spoke: 'speak', spoken: 'speak', lost: 'lose', built: 'build', sent: 'send',
  fell: 'fall', fallen: 'fall', chose: 'choose', chosen: 'choose', drew: 'draw', drawn: 'draw',
  broke: 'break', broken: 'break', wore: 'wear', worn: 'wear', rose: 'rise', risen: 'rise',
  ate: 'eat', eaten: 'eat', flew: 'fly', flown: 'fly', grew: 'grow', grown: 'grow', threw: 'throw', thrown: 'throw', drove: 'drive', driven: 'drive', rode: 'ride', ridden: 'ride', sang: 'sing', sung: 'sing', swam: 'swim', swum: 'swim', hid: 'hide', hidden: 'hide', bit: 'bite', bitten: 'bite', forgot: 'forget', forgotten: 'forget', woke: 'wake', woken: 'wake', stole: 'steal', stolen: 'steal', froze: 'freeze', frozen: 'freeze', shook: 'shake', shaken: 'shake', drank: 'drink', drunk: 'drink', taught: 'teach', caught: 'catch', bought: 'buy', fought: 'fight', sold: 'sell', understood: 'understand', slept: 'sleep', spent: 'spend', lent: 'lend', bent: 'bend', meant: 'mean', dealt: 'deal', led: 'lead', fed: 'feed', wrote: 'write', blew: 'blow', blown: 'blow', tore: 'tear', torn: 'tear', hung: 'hang', dug: 'dig', won: 'win', lit: 'light', swore: 'swear', sworn: 'swear', beaten: 'beat', forgave: 'forgive', forgiven: 'forgive',
  men: 'man', women: 'woman', children: 'child', feet: 'foot', teeth: 'tooth',
};

// Accented letters stay part of the word: "fiancé" is not "fianc".
const EDGE = /^[^a-z\u00df-\u00f6\u00f8-\u024f\u1e00-\u1eff\u0300-\u036f]+|[^a-z\u00df-\u00f6\u00f8-\u024f\u1e00-\u1eff\u0300-\u036f]+$/g;

export function candidates(raw) {
  // A number has no other forms, and its letters are not a word: "21st" is not "st".
  const num = String(raw).toLowerCase().trim();
  if (/^[$£€¥]?\d/.test(num)) return [num];
  const w = raw.toLowerCase().replace(/[’]/g, "'").replace(EDGE, '');
  if (!w) return [];
  const out = [w];
  const add = (x) => {
    if (x.length >= 2 && !out.includes(x)) out.push(x);
  };
  if (IRREGULAR[w]) add(IRREGULAR[w]);
  const base = w.replace(/'s$/, '').replace(/s'$/, 's');
  if (base !== w) add(base);
  const b = base;
  if (b.endsWith('ies')) add(b.slice(0, -3) + 'y');
  if (b.endsWith('ves')) { add(b.slice(0, -3) + 'f'); add(b.slice(0, -3) + 'fe'); }
  if (/(ches|shes|sses|xes|zes|oes)$/.test(b)) add(b.slice(0, -2));
  if (b.endsWith('s') && !b.endsWith('ss')) add(b.slice(0, -1));
  if (b.endsWith('ied')) add(b.slice(0, -3) + 'y');
  if (b.endsWith('ed')) {
    add(b.slice(0, -1));
    add(b.slice(0, -2));
    if (/([^aeiou])\1ed$/.test(b)) add(b.slice(0, -3));
  }
  if (b.endsWith('ing')) {
    add(b.slice(0, -3) + 'e');
    add(b.slice(0, -3));
    if (/([^aeiou])\1ing$/.test(b)) add(b.slice(0, -4));
    if (b.endsWith('ying')) add(b.slice(0, -4) + 'ie');
  }
  if (b.endsWith('ier') || b.endsWith('iest')) add(b.replace(/ier$|iest$/, 'y'));
  if (b.endsWith('er')) { add(b.slice(0, -2)); add(b.slice(0, -1)); }
  if (b.endsWith('est')) { add(b.slice(0, -3)); add(b.slice(0, -2)); }
  if (b.endsWith('ly')) add(b.slice(0, -2));
  return out;
}

const KEEP_S = new Set(['news', 'series', 'species', 'means', 'always', 'perhaps', 'sometimes', 'its', 'yes', 'plus', 'gas', 'lens', 'bias', 'atlas', 'canvas', 'thanks', 'pants', 'clothes', 'scissors', 'physics', 'politics', 'mathematics', 'economics', 'athletics', 'ethics', 'diabetes', 'headquarters', 'crossroads', 'billiards', 'outskirts', 'regards', 'whereas', 'afterwards', 'towards', 'besides', 'sundays', 'overseas', 'arms']);

const KEEP_ING = new Set(['morning', 'evening', 'something', 'nothing', 'anything', 'everything', 'during', 'spring', 'string', 'ceiling', 'darling', 'sibling', 'bring', 'sting', 'swing', 'thing', 'wedding', 'earring', 'viking', 'pudding', 'shilling', 'icing', 'sibling']);

const KEEP_ADJ = new Set('interesting interested boring bored exciting excited surprising surprised amazing amazed tired tiring confusing confused annoying annoyed frightening frightened disappointing disappointed shocking shocked relaxing relaxed satisfying satisfied embarrassing embarrassed depressing depressed pleased pleasing worried worrying married crowded talented limited advanced experienced beloved naked wicked learned aged mixed closed pissed fascinating fascinated terrifying terrified thrilling thrilled challenging charming convincing demanding disturbing exhausting exhausted inspiring puzzling stunning touching willing missing missed broken'.split(' '));

// Base forms for a plain inflection (plural, -ed, -ing, irregular). Comparatives (-er, -est) and -ly are left alone: water, early, fast.
export function baseForms(raw) {
  const w = String(raw || '').toLowerCase().replace(/[’]/g, "'").replace(EDGE, '');
  if (!w) return [];
  if (IRREGULAR[w]) return [IRREGULAR[w]];
  if (KEEP_ADJ.has(w)) return [];
  const all = candidates(w).slice(1);
  if (/'s$/.test(w)) return [];
  if (/ing$/.test(w)) return w.length >= 5 && !KEEP_ING.has(w) ? all : [];
  if (/ed$/.test(w)) return w.length >= 5 && !/eed$/.test(w) ? all : [];
  if (/s$/.test(w) && !/(ss|us|is)$/.test(w) && !KEEP_S.has(w)) return all;
  return [];
}

// Dictionaries list a phrase in one form: the verb as its base, "someone" or "something" for the person or thing,
// "one's" and "oneself" for the owner ("made ourselves scarce" is under "make oneself scarce").
const OBJ = new Set(['me', 'you', 'him', 'her', 'us', 'them', 'it']);
const POSS = new Set(['my', 'your', 'his', 'her', 'its', 'our', 'their']);
const REFL = new Set(['myself', 'yourself', 'himself', 'herself', 'itself', 'ourselves', 'yourselves', 'themselves']);
const AUX = new Set(['had', 'has', 'have', "'ve", 'was', 'were', 'is', 'are', 'be', 'been', 'will', 'would', 'to', 'even', 'just', 'never', 'ever', 'already', 'always', 'still', 'also', 'not', 'really', 'only']);
const SMALL = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'into', 'onto', 'upon', 'out', 'off', 'up', 'down', 'over', 'away', 'back', 'round', 'around', 'about', 'after', 'behind', 'through', 'along', 'across', 'under', 'one', "one's", 'oneself']);
const PARTICLE = new Set([...SMALL, ...OBJ, ...POSS, ...REFL].filter((w) => !['one', "one's", 'oneself'].includes(w)));

export const phraseWords = (raw) => String(raw || '').toLowerCase().replace(/[’]/g, "'").replace(/[“”"]/g, '').replace(/[^a-z' -]+/g, ' ').trim().split(/\s+/).filter(Boolean);

function slotsFor(w) {
  const out = [];
  if (OBJ.has(w)) out.push(...(w === 'it' ? ['something', 'someone'] : ['someone', 'something']), 'somebody', 'sb', 'sth', '');
  if (POSS.has(w)) out.push("one's", "someone's", 'their', "somebody's", "sb's");
  if (REFL.has(w)) out.push('oneself');
  if (w === 'an') out.push('a');
  return out;
}

// Spelled like a form of another word, but a word of its own.
const NOT_FORM = new Set('news>new his>hi yes>ye has>ha does>doe doing>doe being>bee dying>dye singing>singe added>ad adding>ad bed>be wing>we seed>see feed>fee weed>wee weed>we shed>she evening>even morning>morn wedding>wed willing>will wicked>wick rugged>rug ragged>rag ceiling>ceil shilling>shill pudding>pud'.split(' '));
// A short word doubles its last letter before -ed and -ing, so "hated" is not "hat" and "caring" is not "car".
const DOUBLES = /^[^aeiou]*[aeiou][^aeiouwxy]$/;

// Whether a word of a text is a form of a saved one: a plural, -ed, -ing, irregular or possessive.
// -er, -est and -ly make other words too often ("early" is not "ear", "number" is not "numb"). Small words have no forms: "its" is not "it".
export function formOf(raw, saved) {
  const c = candidates(raw);
  if (c[0] === saved) return true;
  if (PARTICLE.has(saved) || !c.includes(saved)) return false;
  const w = c[0].replace(/'s$/, '').replace(/s'$/, 's');
  if (w === saved) return true;
  if (/(er|est|ly)$/.test(w) || NOT_FORM.has(`${w}>${saved}`)) return false;
  return !(DOUBLES.test(saved) && (w === saved + 'ed' || w === saved + 'ing'));
}

// Spellings to look up for a phrase, the likeliest dictionary forms first. The phrase as read is among them.
export function phraseForms(raw, max = 50) {
  // phraseWords leaves numbers out, so "born in 1984" would become "born in".
  if (/\d/.test(raw)) return [];
  let ws = phraseWords(raw);
  if (ws.length < 2) return [];
  while (AUX.has(ws[0]) && ws.length > 2 && !SMALL.has(ws[1])) ws = ws.slice(1);
  const heads = [...baseForms(ws[0]), ws[0]];
  const out = [];
  const add = (arr) => { const t = arr.filter(Boolean).join(' '); if (t.includes(' ') && !out.includes(t)) out.push(t); };
  const variants = (rest, limit) => {
    const res = [[rest, 0]];
    rest.forEach((w, i) => {
      for (const s of slotsFor(w)) {
        for (const [r, n] of res.slice()) if (n < limit && r[i] === w) res.push([r.map((x, j) => (j === i ? s : x)), n + 1]);
      }
    });
    return res.sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  };
  const rest = ws.slice(1);
  for (const h of heads) for (const r of variants(rest, 2)) add([h, ...r]);
  add(phraseWords(raw));
  if (rest.length >= 2 && SMALL.has(rest[rest.length - 1])) for (const h of heads) add([h, ...rest.slice(0, -1)]);
  for (let i = 0; i < rest.length - 1; i++) {
    if (SMALL.has(rest[i])) continue;
    const dropped = rest.filter((_, j) => j !== i);
    for (const h of heads) for (const r of variants(dropped, 1)) add([h, ...r]);
  }
  for (const h of heads.slice(0, 2)) for (const s of ['something', 'someone', 'somebody', 'sth', 'sb']) add([h, ...rest, s]);
  return out.slice(0, max);
}

// Without a dictionary: only a verb followed by a small word ("fell into", "snuffed out") is put into its base form.
export function verbHead(raw) {
  const ws = phraseWords(raw);
  return ws.length >= 2 && PARTICLE.has(ws[1]) && baseForms(ws[0]).length ? ws[0] : '';
}

// Forms a base word can take in a sentence, including irregular ones (fall: falls, fell, fallen).
export function irregularOf(base) {
  return Object.keys(IRREGULAR).filter((k) => IRREGULAR[k] === base);
}
