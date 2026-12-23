import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.yaml': 'text/plain; charset=utf-8',
  '.yml': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

export interface GalleryServer {
  url: string;
  server: Server;
  close: () => Promise<void>;
}

export async function startGalleryServer(root: string, options: { port?: number; host?: string } = {}): Promise<GalleryServer> {
  const base = resolve(root);
  if (!existsSync(base)) throw new Error('画廊目录不存在: ' + base);
  const host = options.host ?? '127.0.0.1';
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error('view 只允许绑定回环地址 127.0.0.1 或 localhost');
  const port = options.port ?? 4389;
  const server = createServer((req, res) => {
    const fail = (status: number, message: string): void => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end(message);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      fail(405, 'Method Not Allowed');
      return;
    }
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
    } catch {
      fail(400, 'Bad Request');
      return;
    }
    if (pathname.includes('\0') || pathname.includes('\\')) { fail(403, 'Forbidden'); return; }
    const candidate = resolve(base, '.' + pathname);
    if (candidate !== base && !candidate.startsWith(base + sep)) { fail(403, 'Forbidden'); return; }
    let file = candidate;
    try {
      if (statSync(file).isDirectory()) file = join(file, 'index.html');
      if (!statSync(file).isFile()) { fail(404, 'Not Found'); return; }
    } catch {
      fail(404, 'Not Found');
      return;
    }
    let data: Buffer;
    try {
      data = readFileSync(file);
    } catch {
      fail(500, 'Internal Server Error');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    });
    if (req.method === 'HEAD') res.end(); else res.end(data);
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });
  const address = server.address() as AddressInfo | null;
  const actualPort = address ? address.port : port;
  return {
    url: 'http://' + host + ':' + actualPort + '/',
    server,
    close: () => new Promise<void>((resolveClose, rejectClose) => server.close((error) => (error ? rejectClose(error) : resolveClose()))),
  };
}
