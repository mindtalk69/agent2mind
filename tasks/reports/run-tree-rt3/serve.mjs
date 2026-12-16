import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = new URL('../../../public', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };
export function serve(port) {
  const s = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); let p = u.pathname === '/' ? '/index.html' : u.pathname;
    if (p.startsWith('/api/')) {
      if (p.includes('stream')) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': ok\n\n'); return; }
      res.writeHead(200, { 'content-type': 'application/json' });
      if (p === '/api/state') return res.end(JSON.stringify({ scan: { agents: [], projects: [{ name: 'demo-app', path: '/x/demo-app', dispatches: 0, lanes: [] }], home: '/h', host: 'rt3', generatedAt: '2026-12-15T10:10:00.000Z', coordinators: [], agentHomeWritable: true, orca: 'n/a' }, strategy: { agents: [], projects: {} }, summary: { agents: 0, projects: 1 }, health: { agents: {} }, capabilities: { agents: [] }, roleProfiles: {} }));
      return res.end('{}');
    }
    const f = path.join(ROOT, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('nf'); }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  return new Promise((r) => s.listen(port, '127.0.0.1', () => r(s)));
}
