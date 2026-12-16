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
  men: 'man', women: 'woman', children: 'child', people: 'person', feet: 'foot', teeth: 'tooth',
  better: 'good', best: 'good', worse: 'bad', worst: 'bad',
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
    add(b.slice(0, -3));
    add(b.slice(0, -3) + 'e');
    if (/([^aeiou])\1ing$/.test(b)) add(b.slice(0, -4));
    if (b.endsWith('ying')) add(b.slice(0, -4) + 'ie');
  }
  if (b.endsWith('ier') || b.endsWith('iest')) add(b.replace(/ier$|iest$/, 'y'));
  if (b.endsWith('er')) { add(b.slice(0, -2)); add(b.slice(0, -1)); }
  if (b.endsWith('est')) { add(b.slice(0, -3)); add(b.slice(0, -2)); }
  if (b.endsWith('ly')) add(b.slice(0, -2));
  return out;
}
