const port = Number(process.env.PORT || 5290);
Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = Bun.file('.' + path);
    if (path.includes('..') || !(await file.exists())) return new Response('not found', { status: 404 });
    return new Response(file);
  },
});
console.log('http://localhost:' + port);
