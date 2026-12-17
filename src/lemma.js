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

export function candidates(raw) {
  const w = raw.toLowerCase().replace(/[’]/g, "'").replace(/^[^a-z]+|[^a-z]+$/g, '');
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
  const w = String(raw || '').toLowerCase().replace(/[’]/g, "'").replace(/^[^a-z]+|[^a-z]+$/g, '');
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
