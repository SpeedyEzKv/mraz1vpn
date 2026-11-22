import { createServer, request } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

export function createGateway({ webDir, apiPort, isApiReady = () => true, botUsername = 'mraz1vpn_bot' }) {
  const root = resolve(webDir);
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors https://web.telegram.org https://*.telegram.org");
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        if (!isApiReady()) {
          if (url.pathname === '/api/public-config') return json(200, { botUsername });
          return json(503, { error: 'service_starting' });
        }
        const upstream = request({ hostname: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${apiPort}` } }, (response) => {
          res.writeHead(response.statusCode ?? 502, { ...response.headers, 'Cache-Control': 'no-store' });
          response.pipe(res);
          response.on('error', () => res.destroy());
        });
        upstream.setTimeout(30000, () => upstream.destroy());
        upstream.on('error', () => {
          if (!res.headersSent) json(503, { error: 'service_unavailable' });
          else res.destroy();
        });
        req.on('aborted', () => upstream.destroy());
        req.pipe(upstream);
        return;
      }
      if (!['GET', 'HEAD'].includes(req.method)) return json(405, { error: 'method_not_allowed' });
      const path = decodeURIComponent(url.pathname);
      if (!['/', '/index.html', '/open', '/paid'].includes(path) && !path.startsWith('/assets/') && !path.startsWith('/brand/') && !path.startsWith('/legal/')) return json(404, { error: 'not_found' });
      const file = resolve(root, ['/', '/open', '/paid'].includes(path) ? 'index.html' : `.${path}`);
      if (!file.startsWith(root + sep) || !mime[extname(file)]) return json(404, { error: 'not_found' });
      const info = await stat(file);
      if (!info.isFile()) return json(404, { error: 'not_found' });
      res.writeHead(200, { 'Content-Type': mime[extname(file)], 'Content-Length': info.size, 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
      if (req.method === 'HEAD') return res.end();
      createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch {
      if (!res.headersSent) json(404, { error: 'not_found' });
      else res.destroy();
    }
  });
}
