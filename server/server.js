// Web app: serves the page in public/ and runs audits.
//   POST /api/scans   { url, siteType, live, service, area, pages }
//                     → a stream of Server-Sent Events in the same response:
//                       queued, progress, done ({ result, reportHtml }), failed
//   GET  /api/config  which AI assistants have API keys, and the site types
// Each scan lives entirely inside one request, so the server keeps no state between
// requests and can run as several instances (e.g. on Vercel).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import { audit, normaliseInput } from '../src/index.js';
import { renderHtmlReport } from '../src/report.js';
import { PROVIDERS } from '../src/live.js';
import { SITE_TYPES } from '../src/classify.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };

export function createServer({
  allowPrivate = process.env.ALLOW_PRIVATE_URLS === '1',
  maxConcurrent = Number(process.env.MAX_CONCURRENT_SCANS || 2),
  scansPerHour = Number(process.env.SCANS_PER_HOUR || 30),
  brand = process.env.REPORT_BRAND || 'Agent-readiness audit',
  contact = process.env.REPORT_CONTACT || '',
} = {}) {
  const queue = [];
  const hits = new Map(); // ip → timestamps
  let running = 0;

  function emit(job, type, data) {
    if (!job.res.writableEnded) job.res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function pump() {
    while (running < maxConcurrent && queue.length) {
      const job = queue.shift();
      if (job.cancelled) continue;
      running++;
      emit(job, 'progress', { message: 'Starting' });
      audit(job.input.url, {
        maxPages: job.input.pages,
        live: job.input.live ? { service: job.input.service, area: job.input.area, queries: [] } : false,
        siteType: job.input.siteType,
        log: (message) => emit(job, 'progress', { message }),
      })
        .then((result) => emit(job, 'done', { result, reportHtml: renderHtmlReport(result, { brand, contact }) }))
        .catch((err) => emit(job, 'failed', { message: `The scan stopped: ${err.message}` }))
        .finally(() => {
          running--;
          clearInterval(job.ping);
          job.res.end();
          pump();
        });
    }
    queue.forEach((job, i) => emit(job, 'queued', { position: i + 1 }));
  }

  async function createScan(req, res) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    const now = Date.now();
    const recent = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
    if (recent.length >= scansPerHour) return json(res, 429, { error: 'Too many scans from this address. Try again in an hour.' });

    let body;
    try {
      body = JSON.parse(await readBody(req, 10_000));
    } catch {
      return json(res, 400, { error: 'Send the scan details as JSON.' });
    }
    let url;
    try {
      url = normaliseInput(String(body.url || ''));
      if (!/^https?:$/.test(new URL(url).protocol) || !new URL(url).hostname.includes('.') && !allowPrivate) throw new Error();
    } catch {
      return json(res, 400, { error: 'Enter a website address, like example.com.' });
    }
    if (!allowPrivate && (await isPrivateHost(new URL(url).hostname))) {
      return json(res, 400, { error: 'That address points to a private network. Enter a public website.' });
    }
    const live = body.live === true;
    const service = clean(body.service);
    const area = clean(body.area);
    if (live && !PROVIDERS.some((p) => process.env[p.env])) return json(res, 400, { error: 'The live AI test needs at least one AI API key on the server.' });
    if (live && !service) return json(res, 400, { error: 'For the live AI test, add what the site offers.' });
    const siteType = SITE_TYPES[body.siteType] ? body.siteType : 'auto';
    const pages = Math.min(10, Math.max(1, Number(body.pages) || 5));

    recent.push(now);
    hits.set(ip, recent);
    // Pass on what the person typed: without a scheme, the scanner tries https first, then http for older sites.
    const typed = String(body.url).trim().slice(0, 500);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
    const job = { res, input: { url: typed, live, service, area, pages, siteType }, cancelled: false };
    job.ping = setInterval(() => res.write(': ping\n\n'), 15000);
    res.on('close', () => {
      job.cancelled = true;
      clearInterval(job.ping);
    });
    queue.push(job);
    pump();
  }

  return http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://x');
      if (req.method === 'POST' && pathname === '/api/scans') return await createScan(req, res);
      if (req.method === 'GET' && pathname === '/api/config') {
        return json(res, 200, {
          assistants: PROVIDERS.map((p) => ({ id: p.id, name: p.name, ready: !!process.env[p.env] })),
          siteTypes: Object.entries(SITE_TYPES).map(([id, t]) => ({ id, label: t.label, examples: t.examples })),
        });
      }
      if (req.method === 'GET') return await serveStatic(pathname, res);
      text(res, 405, 'Method not allowed');
    } catch (err) {
      console.error(err);
      if (!res.headersSent) text(res, 500, 'Something went wrong on the server.');
    }
  });
}

async function serveStatic(pathname, res) {
  // Clean URLs: /about serves about.html.
  const name = pathname === '/' ? 'index.html' : path.extname(pathname) ? pathname : `${pathname.replace(/\/$/, '')}.html`;
  const file = path.normalize(path.join(PUBLIC_DIR, name));
  if (!file.startsWith(PUBLIC_DIR)) return text(res, 404, 'Not found');
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    text(res, 404, 'Not found');
  }
}

/** Block localhost, private and link-local ranges so the scanner can't be pointed at internal services. */
export async function isPrivateHost(hostname) {
  const h = hostname.replace(/^\[|\]$/g, '');
  let addrs;
  try {
    addrs = net.isIP(h) ? [h] : (await dns.lookup(h, { all: true })).map((a) => a.address);
  } catch {
    return false; // unresolvable: let the scan report the error
  }
  return addrs.some((a) => {
    if (net.isIPv4(a)) {
      const [x, y] = a.split('.').map(Number);
      return x === 10 || x === 127 || x === 0 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127);
    }
    const l = a.toLowerCase();
    return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:127.') || l.startsWith('::ffff:10.') || l.startsWith('::ffff:192.168.');
  });
}

const clean = (s) => (typeof s === 'string' ? s.trim().slice(0, 100) : '');
function json(res, status, data, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(data));
}
function text(res, status, msg) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(msg);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, () => {
    const ready = PROVIDERS.filter((p) => process.env[p.env]).map((p) => p.name);
    console.log(`Agent audit running at http://localhost:${port}`);
    console.log(ready.length ? `Live AI test available with: ${ready.join(', ')}` : 'Live AI test off: no AI API keys set.');
  });
}
