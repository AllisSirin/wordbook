const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<i>$2</i>');
}

// A question copied to another AI asks for the answer as raw text in one code block, so its copy button
// keeps the ** and list marks that the chat window would otherwise turn into formatting and lose.
export const PASTE_NOTE = '답 전체를 코드 블록 하나(```text 로 시작해 ``` 로 끝남) 안에 넣어 주세요. 그 안의 굵게(**), 목록(-, 1.) 같은 마크다운 기호는 그대로 두세요. 코드 블록 밖에는 아무것도 쓰지 마세요.';
export const forPaste = (prompt) => `${prompt}\n\n${PASTE_NOTE}`;

// A pasted answer that still has the code block fences around it.
export function unfence(text) {
  const t = String(text || '').replace(/\r/g, '').trim();
  const m = t.match(/^```[\w-]*[^\S\n]*\n([\s\S]*?)\n?```$/);
  return m ? m[1].trim() : t;
}

export function renderMd(text) {
  const out = [];
  let list = false;
  const close = () => { if (list) { out.push('</ul>'); list = false; } };
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { close(); continue; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { close(); out.push('<hr>'); continue; }
    let m = line.match(/^\s*#{1,6}\s+(.*)$/);
    if (m) { close(); out.push(`<h4>${inline(m[1])}</h4>`); continue; }
    m = line.match(/^(\s*)[*\-•]\s+(.*)$/);
    if (m) {
      if (!list) { out.push('<ul>'); list = true; }
      const depth = Math.min(3, Math.floor(m[1].replace(/\t/g, '    ').length / 2));
      out.push(`<li style="margin-left:${depth * 14}px">${inline(m[2])}</li>`);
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
