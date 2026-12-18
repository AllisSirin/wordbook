// Reads a Kindle dictionary file (.prc / .mobi, PalmDoc-compressed, no DRM) as it is, with every dictionary inside it.
// Gives back each headword with its full entry as plain text: line breaks kept, formatting tags removed.

const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

export function isPrc(head) {
  const t = String.fromCharCode(...head.slice(60, 68));
  return t === 'BOOKMOBI' || t === 'TEXtREAd';
}

// PalmDoc (LZ77) decompression of one text record.
export function palmdoc(src) {
  const out = new Uint8Array(src.length * 9);
  let o = 0;
  for (let i = 0; i < src.length;) {
    const c = src[i++];
    if (c === 0 || (c >= 9 && c <= 0x7f)) out[o++] = c;
    else if (c <= 8) { for (let k = 0; k < c && i < src.length; k++) out[o++] = src[i++]; }
    else if (c >= 0xc0) { out[o++] = 32; out[o++] = c ^ 0x80; }
    else {
      if (i >= src.length) break;
      const x = (c << 8) | src[i++];
      const dist = (x >> 3) & 0x7ff;
      const len = (x & 7) + 3;
      if (dist === 0 || dist > o) break;
      for (let k = 0; k < len; k++) { out[o] = out[o - dist]; o++; }
    }
  }
  return out.subarray(0, o);
}

// Text records can end with extra data (marked by the header flags); it is not part of the text.
function stripTrailing(rec, flags) {
  let size = rec.length;
  let num = 0;
  for (let f = flags >> 1; f; f >>= 1) {
    if (f & 1) {
      let s = size - num;
      let bp = 0;
      let res = 0;
      for (;;) {
        const v = rec[s - 1];
        res |= (v & 0x7f) << bp;
        bp += 7;
        s--;
        if ((v & 0x80) || bp >= 28 || s === 0) break;
      }
      num += res;
    }
  }
  if (flags & 1) num += (rec[size - num - 1] & 3) + 1;
  return rec.subarray(0, Math.max(0, size - num));
}

function vint(b, o) {
  let v = 0;
  for (;;) {
    const c = b[o++];
    v = (v << 7) | (c & 0x7f);
    if (c & 0x80) return [v >>> 0, o];
  }
}

function tagx(r) {
  let o = -1;
  for (let i = 0; i < r.length - 4; i++) if (r[i] === 84 && r[i + 1] === 65 && r[i + 2] === 71 && r[i + 3] === 88) { o = i; break; }
  if (o < 0) throw new Error('format');
  const len = u32(r, o + 4);
  const cc = u32(r, o + 8);
  const tags = [];
  for (let i = o + 12; i < o + len; i += 4) tags.push([r[i], r[i + 1], r[i + 2], r[i + 3]]);
  return { cc, tags };
}

const bits = (m) => { let n = 0; for (; m; m >>= 1) n += m & 1; return n; };

// Index entries of one INDX record: [label bytes, start, length].
function indexEntries(r, { cc, tags }, out) {
  const idxt = u32(r, 20);
  const n = u32(r, 24);
  const offs = [];
  for (let i = 0; i < n; i++) offs.push(u16(r, idxt + 4 + 2 * i));
  for (let i = 0; i < n; i++) {
    let o = offs[i];
    const L = r[o++];
    const label = r.subarray(o, o + L);
    o += L;
    const ctrl = r.subarray(o, o + cc);
    o += cc;
    let ci = 0;
    let cb = cc ? ctrl[0] : 0;
    const list = [];
    for (const [t, nv, mask, eof] of tags) {
      if (eof === 1) { ci++; cb = ci < cc ? ctrl[ci] : 0; continue; }
      const v = cb & mask;
      if (!v) continue;
      if (v === mask) {
        if (bits(mask) > 1) { let cnt; [cnt, o] = vint(r, o); list.push([t, nv, 0, cnt]); } else list.push([t, nv, 1, -1]);
      } else {
        let sh = 0;
        while (!(mask & (1 << sh))) sh++;
        list.push([t, nv, v >> sh, -1]);
      }
    }
    const vals = {};
    for (const [t, nv, mult, bytes] of list) {
      const vs = [];
      if (bytes >= 0) { const end = o + bytes; while (o < end) { let x; [x, o] = vint(r, o); vs.push(x); } } else for (let k = 0; k < mult * nv; k++) { let x; [x, o] = vint(r, o); vs.push(x); }
      vals[t] = vs;
    }
    if (vals[1] && vals[2]) out.push([label, vals[1][0], vals[2][0]]);
  }
}

const ENT = /&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function plain(html) {
  return html
    .replace(/<(?:br|\/p|\/div|mbp:pagebreak|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(ENT, (m, e) => {
      if (e[0] !== '#') return NAMED[e.toLowerCase()];
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Lets the page draw between chunks. A message is not slowed down in a background tab the way a timer is.
const breath = () => new Promise((r) => { if (typeof MessageChannel === 'undefined') return setTimeout(r, 0); const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

// Calls onEntry(label, text) for every headword, in file order. Text is decompressed one record at a time.
export async function readPrc(buf, { onEntry, onProgress = () => {} }) {
  const d = new Uint8Array(buf);
  if (!isPrc(d)) throw new Error('format');
  const n = u16(d, 76);
  const offs = [];
  for (let i = 0; i < n; i++) offs.push(u32(d, 78 + 8 * i));
  offs.push(d.length);
  const rec = (i) => d.subarray(offs[i], offs[i + 1]);
  const r0 = rec(0);
  const comp = u16(r0, 0);
  if (u16(r0, 12) !== 0) throw new Error('locked');
  if (comp !== 2 && comp !== 1) throw new Error('compression');
  const ntext = u16(r0, 8);
  const enc = u32(r0, 28);
  const orth = u32(r0, 16 + 0x18);
  const flags = r0.length >= 0xf4 ? u16(r0, 0xf2) : 0;
  if (!orth || orth === 0xffffffff || orth >= n) throw new Error('notdict');
  const dec = new TextDecoder(enc === 65001 ? 'utf-8' : 'windows-1252');
  const head = rec(orth);
  const tx = tagx(head);
  const nIdx = u32(head, 24);
  const ents = [];
  for (let k = orth + 1; k <= orth + nIdx && k < n; k++) {
    const r = rec(k);
    if (u32(r, 0) !== 0x494e4458) break;
    indexEntries(r, tx, ents);
  }
  if (!ents.length) throw new Error('notdict');
  ents.sort((a, b) => a[1] - b[1]);
  // Walk the text once, keeping only the part not yet handed out.
  let pending = new Uint8Array(0);
  let base = 0;
  let e = 0;
  const parts = [];
  let partLen = 0;
  for (let i = 1; i <= ntext && e < ents.length; i++) {
    const raw = stripTrailing(rec(i), flags);
    const t = comp === 2 ? palmdoc(raw) : raw;
    parts.push(t);
    partLen += t.length;
    const have = base + pending.length + partLen;
    if (e < ents.length && ents[e][1] + ents[e][2] > have && i < ntext) continue;
    const joined = new Uint8Array(pending.length + partLen);
    joined.set(pending, 0);
    let p = pending.length;
    for (const x of parts) { joined.set(x, p); p += x.length; }
    parts.length = 0;
    partLen = 0;
    while (e < ents.length && ents[e][1] + ents[e][2] <= base + joined.length) {
      const [lab, st, ln] = ents[e++];
      if (st < base) continue;
      onEntry(dec.decode(lab), plain(dec.decode(joined.subarray(st - base, st - base + ln))));
    }
    const keepFrom = e < ents.length ? Math.max(0, Math.min(joined.length, ents[e][1] - base)) : joined.length;
    pending = joined.slice(keepFrom);
    base += keepFrom;
    if (i % 200 === 0) { onProgress(i / ntext); await breath(); }
  }
  onProgress(1);
  return ents.length;
}
