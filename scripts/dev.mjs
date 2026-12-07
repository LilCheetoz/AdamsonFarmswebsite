// Local preview: serves the site and runs the /api functions the way Vercel
// does, with an in-memory store (bookings vanish on restart).
// Usage: npm run dev   then open http://localhost:3000

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

process.env.ADMIN_PASSWORD ||= 'sleigh';
process.env.SESSION_SECRET ||= 'local-development-secret-not-for-production';

const root = process.cwd();
const PORT = Number(process.env.PORT) || 3000;
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };

function vercelish(req, res, url, raw) {
  req.query = Object.fromEntries(url.searchParams);
  try { req.body = raw ? JSON.parse(raw) : undefined; } catch { req.body = undefined; }
  res.status = code => { res.statusCode = code; return res; };
  res.json = obj => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); return res; };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5).replace(/[^a-z-]/g, '');
      const mod = await import(pathToFileURL(path.join(root, 'api', name + '.js')));
      let raw = '';
      for await (const chunk of req) raw += chunk;
      vercelish(req, res, url, raw);
      return await mod.default(req, res);
    }
    let file = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
    if (!file.startsWith(root) || /[\\/](api|scripts)[\\/]|[\\/]\./.test(file.slice(root.length))) throw Object.assign(new Error(), { code: 'ENOENT' });
    if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
    else if (!path.extname(file)) file += '.html';
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch (e) {
    if (e.code !== 'ENOENT' && e.code !== 'ERR_MODULE_NOT_FOUND') console.error(e);
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}).listen(PORT, () => console.log(`Adamson Farms running at http://localhost:${PORT}  (admin password: ${process.env.ADMIN_PASSWORD})`));
