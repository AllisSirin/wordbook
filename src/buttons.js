// Which buttons the word and sentence sheets show, in what order, and which wait under More. Kept on this device.
export const BUTTONS = {
  word: ['sentence', 'topic', 'naver', 'web', 'images', 'ai', 'copyq'],
  sent: ['phrase', 'para', 'ai', 'copyq'],
};
export const FIRST_MODE = 'grammar';

export function readLayout(raw, modes = []) {
  let o = raw;
  if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch { o = null; } }
  if (!o || typeof o !== 'object') o = {};
  const out = {};
  for (const [k, ids] of Object.entries(BUTTONS)) {
    const c = o[k] && typeof o[k] === 'object' ? o[k] : {};
    const pick = (l) => (Array.isArray(l) ? l : []).filter((id, i, a) => ids.includes(id) && a.indexOf(id) === i);
    const more = pick(c.more);
    const shown = pick(c.shown).filter((id) => !more.includes(id));
    // A button this layout has never seen (one added later) shows, in its own place.
    for (const id of ids) if (!shown.includes(id) && !more.includes(id)) shown.splice(Math.min(ids.indexOf(id), shown.length), 0, id);
    out[k] = { shown, more };
  }
  out.first = modes.includes(o.first) ? o.first : FIRST_MODE;
  return out;
}

export function moveButton(layout, kind, id, toMore) {
  const c = layout[kind];
  const shown = c.shown.filter((x) => x !== id), more = c.more.filter((x) => x !== id);
  return { ...layout, [kind]: toMore ? { shown, more: [...more, id] } : { shown: [...shown, id], more } };
}
