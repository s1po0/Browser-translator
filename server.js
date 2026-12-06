/* AI UltraCam — server: static files + wireless share (QR/link) uploads */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUB = path.join(__dirname, 'public');
const UPDIR = process.env.UPDIR || '/tmp/xucam-uploads';

fs.mkdirSync(UPDIR, { recursive: true });

const META = new Map(); // id -> { ext, mime, ts }
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};
const EXT_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const ID_RE = /^[a-f0-9]{16}$/;

function safeStaticPath(urlPath) {
  let p = urlPath.split('?')[0].split('#')[0];
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUB, p));
  if (!file.startsWith(PUB + path.sep) && file !== PUB) return null;
  return file;
}

function sendJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit, cb) {
  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > limit) { req.destroy(); cb(new Error('too_large'), null); cb = () => {}; return; }
    chunks.push(c);
  });
  req.on('end', () => cb(null, Buffer.concat(chunks)));
  req.on('error', (e) => cb(e, null));
}

const SHARE_PAGE = (id, meta) => {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = new Date(meta.ts).toLocaleString();
  return `<!doctype html>
<html lang="ckb" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>وێنە — AI UltraCam</title>
<style>
  body{margin:0;background:#05070d;color:#eaf2ff;font-family:"Segoe UI",Tahoma,system-ui,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center}
  .card{max-width:820px;width:94%;padding:22px;text-align:center}
  img{max-width:100%;max-height:76vh;border-radius:14px;box-shadow:0 10px 50px rgba(34,211,238,.15)}
  .bar{margin-top:16px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
  a.btn,button{background:linear-gradient(135deg,#22d3ee,#8b5cf6);color:#04121c;font-weight:700;border:0;border-radius:12px;padding:12px 22px;text-decoration:none;font-size:15px;cursor:pointer}
  .meta{color:#9fb0cc;font-size:13px;margin-top:10px}
  .logo{color:#9fb0cc;font-size:13px;letter-spacing:.5px;margin-bottom:14px}
  .logo b{background:linear-gradient(135deg,#22d3ee,#8b5cf6);-webkit-background-clip:text;background-clip:text;color:transparent}
</style></head><body>
<div class="card">
  <div class="logo">✨ بڵاوکراوە بە <b>AI UltraCam</b></div>
  <img src="/f/${esc(id)}.${esc(meta.ext)}" alt="وێنە">
  <div class="bar"><a class="btn" href="/f/${esc(id)}.${esc(meta.ext)}" download="AI-UltraCam-${esc(id)}.${esc(meta.ext)}">داگرتنی وێنە</a></div>
  <p class="meta">وەرگیراوە: ${esc(when)}</p>
</div>
</body></html>`;
};

function serveUploadFile(req, res, id, download) {
  const meta = META.get(id);
  if (!meta) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('404'); }
  const file = path.join(UPDIR, id + '.' + meta.ext);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('404'); }
    const headers = { 'Content-Type': meta.mime, 'Cache-Control': 'no-cache' };
    if (download) headers['Content-Disposition'] = 'attachment; filename="AI-UltraCam-' + id + '.' + meta.ext + '"';
    res.writeHead(200, headers);
    res.end(data);
  });
}

function handleUpload(req, res) {
  const rawExt = String(req.headers['x-ext'] || 'jpg').toLowerCase().replace(/[^a-z]/g, '');
  const ext = EXT_MIME[rawExt] ? rawExt : 'jpg';
  readBody(req, 25 * 1024 * 1024, (err, buf) => {
    if (err || !buf || buf.length < 100) return sendJSON(res, 400, { error: 'bad_upload' });
    const id = crypto.randomBytes(8).toString('hex');
    try { fs.writeFileSync(path.join(UPDIR, id + '.' + ext), buf); }
    catch (e) { return sendJSON(res, 500, { error: 'write_failed' }); }
    META.set(id, { ext, mime: EXT_MIME[ext], ts: Date.now() });
    sendJSON(res, 200, { id });
  });
}

const server = http.createServer((req, res) => {
  const url = req.url || '/';

  if (req.method === 'POST' && url === '/api/upload') return handleUpload(req, res);
  if (req.method === 'GET' && url === '/api/health') return sendJSON(res, 200, { ok: true, app: 'AI UltraCam' });

  let m = url.match(/^\/p\/([a-f0-9]{16})\/?$/);
  if (req.method === 'GET' && m) {
    const id = m[1], meta = META.get(id);
    if (!meta) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('ئەم وێنەیە بوونی نییە (سێرڤەر ڕەستەکراوە؟ دووبارە بڵاوی بکەوە)'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(SHARE_PAGE(id, meta));
  }

  m = url.match(/^\/f\/([a-f0-9]{16})\.(jpg|jpeg|png|webp)$/);
  if (req.method === 'GET' && m) return serveUploadFile(req, res, m[1], /download/.test(req.headers.referer || ''));

  const file = safeStaticPath(url);
  if (!file) { res.writeHead(403); return res.end('403'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`AI UltraCam server → http://${HOST}:${PORT}`);
});
