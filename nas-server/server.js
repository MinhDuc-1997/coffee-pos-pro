/**
 * Cà Phê POS Pro — Synology NAS Self-Hosted Server (Zero Dependencies!)
 * - Serves the full POS Web/PWA app on LAN (works 100% even if Internet goes down!)
 * - Realtime Sync API (/api/sync/:storeId) persisted to disk with automatic daily backups
 * - Remote Print Queue API (/api/print-queue/:storeId) for Phone -> Counter iPOS iTP76 printing
 *
 * Run on Synology Container Manager (Docker) or Synology Node.js Package:
 *   PORT=8088 NAS_SECRET=123456 node nas-server/server.js
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 8088);
const HOST = process.env.HOST || '0.0.0.0';
const NAS_SECRET = String(process.env.NAS_SECRET || '').trim();
const WEB_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

// In-memory print queue per store (auto-pruned after 2 minutes)
const printQueues = new Map();

function sanitizeStoreId(id) {
  return String(id || 'quan-cafe-01').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'quan-cafe-01';
}

function storeFilePath(storeId) {
  return path.join(DATA_DIR, `store_${sanitizeStoreId(storeId)}.json`);
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-NAS-Secret, Authorization',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const limit = maxBytes || 8 * 1024 * 1024;
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function checkSecret(req, urlObj) {
  if (!NAS_SECRET) return true;
  const hdr = req.headers['x-nas-secret'] || '';
  const q = urlObj.searchParams.get('secret') || '';
  return hdr === NAS_SECRET || q === NAS_SECRET;
}

function writeDailyBackupIfNeeded(storeId, jsonStr) {
  const today = new Date().toISOString().slice(0, 10);
  const bkPath = path.join(BACKUP_DIR, `store_${sanitizeStoreId(storeId)}_${today}.json`);
  try {
    fs.writeFileSync(bkPath, jsonStr, 'utf8');
  } catch (e) {}
}

function atomicWriteJson(filePath, obj) {
  const tmp = filePath + '.tmp';
  const jsonStr = JSON.stringify(obj);
  fs.writeFileSync(tmp, jsonStr, 'utf8');
  fs.renameSync(tmp, filePath);
  return jsonStr;
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try { rel = decodeURIComponent(rel); } catch (e) {}
  const full = path.resolve(WEB_ROOT, '.' + rel);
  // Prevent path traversal outside WEB_ROOT or into nas-server/data
  if (!full.startsWith(WEB_ROOT) || full.startsWith(DATA_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.stat(full, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600'
    });
    fs.createReadStream(full).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-NAS-Secret, Authorization'
    });
    res.end();
    return;
  }

  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  // Health check
  if (pathname === '/api/health') {
    sendJson(res, 200, { ok: true, server: 'Synology-Coffee-POS', time: Date.now() });
    return;
  }

  // Sync API: GET/PUT/POST /api/sync/:storeId
  const syncMatch = pathname.match(/^\/api\/sync\/([^/]+)$/);
  if (syncMatch) {
    if (!checkSecret(req, urlObj)) return sendJson(res, 401, { error: 'Sai mã bí mật NAS (X-NAS-Secret)' });
    const storeId = sanitizeStoreId(syncMatch[1]);
    const file = storeFilePath(storeId);

    if (req.method === 'GET') {
      if (!fs.existsSync(file)) return sendJson(res, 200, null);
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        return sendJson(res, 200, data);
      } catch (e) {
        return sendJson(res, 500, { error: 'Lỗi đọc file dữ liệu NAS' });
      }
    }

    if (req.method === 'PUT' || req.method === 'POST') {
      try {
        const raw = await readBody(req);
        const payload = JSON.parse(raw);
        if (!payload || typeof payload !== 'object') return sendJson(res, 400, { error: 'Payload không hợp lệ' });
        const jsonStr = atomicWriteJson(file, payload);
        writeDailyBackupIfNeeded(storeId, jsonStr);
        return sendJson(res, 200, { ok: true, updatedAt: payload.updatedAt || Date.now() });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  // Remote Print Queue API: GET/POST /api/print-queue/:storeId and DELETE /api/print-queue/:storeId/:jobId
  const pqMatch = pathname.match(/^\/api\/print-queue\/([^/]+)(?:\/([^/]+))?$/);
  if (pqMatch) {
    if (!checkSecret(req, urlObj)) return sendJson(res, 401, { error: 'Sai mã bí mật NAS' });
    const storeId = sanitizeStoreId(pqMatch[1]);
    const jobId = pqMatch[2] ? decodeURIComponent(pqMatch[2]) : null;
    if (!printQueues.has(storeId)) printQueues.set(storeId, new Map());
    const q = printQueues.get(storeId);

    // Prune stale jobs > 2 min
    const cutoff = Date.now() - 120000;
    for (const [id, j] of q.entries()) {
      if ((j.createdAt || 0) < cutoff) q.delete(id);
    }

    if (req.method === 'GET') {
      return sendJson(res, 200, Array.from(q.values()));
    }
    if (req.method === 'POST') {
      try {
        const job = JSON.parse(await readBody(req));
        if (!job || !job.id) return sendJson(res, 400, { error: 'Missing job.id' });
        q.set(job.id, job);
        return sendJson(res, 200, { ok: true, id: job.id });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }
    if (req.method === 'DELETE' && jobId) {
      q.delete(jobId);
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  // Serve static POS web app
  serveStatic(req, res, pathname);
});

server.listen(PORT, HOST, () => {
  console.log(`☕ Cà Phê POS Pro NAS Server đang chạy tại: http://${HOST}:${PORT}`);
  console.log(`📁 Thư mục lưu dữ liệu & sao lưu ngày: ${DATA_DIR}`);
});
