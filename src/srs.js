const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

export const GRADES = ['again', 'hard', 'good', 'easy'];

export function newCard(now = Date.now()) {
  return { ease: 2.5, interval: 0, reps: 0, lapses: 0, due: now };
}

export function review(card, grade, now = Date.now()) {
  if (!GRADES.includes(grade)) throw new Error('unknown grade: ' + grade);
  let { ease, interval, reps, lapses } = card;
  if (grade === 'again') {
    return { ease: Math.max(1.3, ease - 0.2), interval: 0, reps: 0, lapses: lapses + 1, due: now + 10 * MIN };
  }
  if (reps === 0) interval = grade === 'easy' ? 4 : 1;
  else if (reps === 1) interval = grade === 'hard' ? 2 : grade === 'easy' ? 7 : 3;
  else if (grade === 'hard') interval = Math.max(interval + 1, Math.round(interval * 1.2));
  else if (grade === 'good') interval = Math.round(interval * ease);
  else interval = Math.round(interval * ease * 1.3);
  if (grade === 'hard') ease = Math.max(1.3, ease - 0.15);
  if (grade === 'easy') ease = ease + 0.15;
  return { ease, interval, reps: reps + 1, lapses, due: now + interval * DAY };
}

export function previewIntervals(card, now = Date.now()) {
  const out = {};
  for (const g of GRADES) {
    const next = review(card, g, now);
    out[g] = next.interval === 0 ? '10m' : next.interval + 'd';
  }
  return out;
}

export function isDue(card, now = Date.now()) {
  return card.due <= now;
}

export const inReview = (w) => !w.pending && w.kind !== 'sent' && (w.kind !== 'ref' || !!w.review);

// Where a saved item stands in its review: never shown yet, due again, or waiting for its day. Not in any review: ''.
export function reviewState(w, now = Date.now()) {
  if (!w.srs || !(inReview(w) || (w.kind === 'sent' && w.surface))) return '';
  // Again sets reps back to 0, so a card missed once counts its lapse to stay out of the never-shown ones.
  if (!w.srs.reps && !w.srs.lapses) return 'new';
  return isDue(w.srs, now) ? 'due' : 'later';
}

// Anki calls a card mature from three weeks between reviews; here that is known, and it leaves the everyday list.
export const KNOWN_DAYS = 21;
// To do is what still needs you: a meaning not picked yet, a sentence with no explanation or one that no longer covers it.
export function stageOf(w, hasDrill) {
  if (w.pending) return 'todo';
  if (w.kind === 'sent' && (!hasDrill || w.drillStale)) return 'todo';
  return reviewState(w) && (w.srs.interval || 0) >= KNOWN_DAYS ? 'known' : 'learning';
}

export function dueWords(words, now = Date.now(), limit = Infinity) {
  return words
    .filter((w) => w.srs && inReview(w) && isDue(w.srs, now))
    .sort((a, b) => a.srs.due - b.srs.due)
    .slice(0, limit);
}

export function upcomingWords(words, now = Date.now(), limit = Infinity) {
  return words
    .filter((w) => w.srs && inReview(w) && !isDue(w.srs, now))
    .sort((a, b) => a.srs.due - b.srs.due)
    .slice(0, limit);
}

export function dayKey(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function streak(log, now = Date.now()) {
  let n = 0;
  let t = now;
  if (!log[dayKey(t)]) t -= DAY;
  while (log[dayKey(t)]) {
    n++;
    t -= DAY;
  }
  return n;
}
