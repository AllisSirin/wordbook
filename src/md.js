const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^\w])__([^_]+)__(?!\w)/g, '$1<b>$2</b>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<i>$2</i>');
}

// A question copied to another AI asks for the answer as raw text in one code block, so its copy button
// keeps the ** and list marks that the chat window would otherwise turn into formatting and lose.
export const PASTE_NOTE = '답 전체를 코드 블록 하나(```text 로 시작해 ``` 로 끝남) 안에 넣어 주세요. 그 안의 굵게(**), 목록(-, 1.) 같은 마크다운 기호는 그대로 두세요. 코드 블록 밖에는 아무것도 쓰지 마세요.';
export const forPaste = (prompt) => `${prompt}\n\n${PASTE_NOTE}`;

// A pasted answer that still has its code block around it, maybe with a line of chatter before or after,
// or with the block's "text" label that some chat windows copy along.
const FENCE = /^```[\w-]*[^\S\n]*\n([\s\S]*?)\n?^```[^\S\n]*$/gm;
export function unfence(text) {
  const t = String(text || '').replace(/\r/g, '').trim();
  const blocks = [...t.matchAll(FENCE)];
  if (blocks.length === 1) return blocks[0][1].trim();
  if (blocks.length > 1) return t.replace(/^```[\w-]*[^\S\n]*$/gm, '').trim();
  const m = t.match(/^(text|markdown|md|plaintext)\n([\s\S]*)$/);
  return m && /\*\*|^\s*([-*]|\d+[.)])\s/m.test(m[2]) ? m[2].trim() : t;
}

const depthOf = (indent) => Math.min(3, Math.floor(indent.replace(/\t/g, '    ').length / 2));

export function renderMd(text) {
  const out = [];
  let list = false;
  const close = () => { if (list) { out.push('</ul>'); list = false; } };
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { close(); continue; }
    if (/^\s*```[\w-]*\s*$/.test(line)) continue;
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { close(); out.push('<hr>'); continue; }
    let m = line.match(/^\s*#{1,6}\s+(.*)$/);
    if (m) { close(); out.push(`<h4>${inline(m[1])}</h4>`); continue; }
    m = line.match(/^(\s*)[*\-•]\s+(.*)$/);
    if (m) {
      if (!list) { out.push('<ul>'); list = true; }
      out.push(`<li style="margin-left:${depthOf(m[1]) * 14}px">${inline(m[2])}</li>`);
      continue;
    }
    // Only a short number line at the left edge is a section heading. Indented under a list item or written
    // as a whole paragraph, it is a numbered item: in bold, the bold words inside it would not stand out.
    m = line.match(/^(\s*)(\d+[.)])\s+(.*)$/);
    if (m && (m[1] || m[3].length > 40)) {
      if (!list) { out.push('<ul>'); list = true; }
      out.push(`<li class="n" style="margin-left:${depthOf(m[1]) * 14}px">${inline(m[2] + ' ' + m[3])}</li>`);
      continue;
    }
    close();
    m = line.match(/^>\s?(.*)$/);
    if (m) { out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
    m = line.match(/^(\s*\d+[.)])\s+(.*)$/);
    if (m) { out.push(`<p class="num">${inline(m[1] + ' ' + m[2])}</p>`); continue; }
    out.push(`<p>${inline(line)}</p>`);
  }
  close();
  return out.join('');
}

// For an answer already saved: the chatter around its one code block goes only when it is a line or two,
// so an answer that merely shows a code block keeps everything around it.
export function cleanSaved(text) {
  const t = String(text || '').replace(/\r/g, '').trim();
  const blocks = [...t.matchAll(FENCE)];
  if (blocks.length === 1) {
    const rest = (t.slice(0, blocks[0].index) + '\n' + t.slice(blocks[0].index + blocks[0][0].length)).split('\n').filter((l) => l.trim());
    if (rest.length > 2 || rest.some((l) => l.length > 120)) return t;
  }
  return unfence(t);
}
