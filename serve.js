#!/usr/bin/env node
/**
 * 零依赖静态服务器：node serve.js [port]
 * 必须走 http，不能双击 index.html —— glb/json 用 fetch，file:// 会被 CORS 拦
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2] || 8080);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.css': 'text/css; charset=utf-8',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const raw = (req.url || '/').split('?')[0];
  let pathname = '/';
  try { pathname = decodeURIComponent(raw) || '/'; } catch { pathname = '/'; }
  let filePath = path.join(ROOT, pathname.replace(/^\/+/, ''));
  if (pathname === '/' || pathname === '//') filePath = path.join(ROOT, 'index.html');

  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('404 ' + pathname);
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store, no-cache, must-revalidate',
      'access-control-allow-origin': '*',
    });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`gun-feel-lab → http://localhost:${PORT}/`);
  console.log('（Ctrl+C 结束）');
});
