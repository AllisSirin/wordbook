const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<i>$2</i>');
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
