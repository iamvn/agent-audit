import { BROWSER_UA, CHALLENGE_MARKERS } from './constants.js';

const MAX_BODY = 5 * 1024 * 1024;

/**
 * Fetch a URL the way a simple agent fetcher would: one request, no JavaScript, no cookies.
 * Never throws; network errors come back in `error`.
 */
export async function fetchAs(url, { ua = BROWSER_UA, timeoutMs = 15000, accept } = {}) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'user-agent': ua,
        accept: accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-IN,en;q=0.9',
      },
    });
    const buf = Buffer.from(await res.arrayBuffer());
    const body = buf.subarray(0, MAX_BODY).toString('utf8');
    return {
      url,
      finalUrl: res.url || url,
      redirected: res.redirected,
      status: res.status,
      ok: res.ok,
      contentType: res.headers.get('content-type') || '',
      bytes: buf.length,
      ms: Date.now() - started,
      body,
      challenged: looksLikeChallenge(res.status, body),
    };
  } catch (err) {
    return {
      url,
      finalUrl: url,
      status: 0,
      ok: false,
      contentType: '',
      bytes: 0,
      ms: Date.now() - started,
      body: '',
      challenged: false,
      error: err.name === 'AbortError' ? `timed out after ${timeoutMs / 1000}s` : err.cause?.code || err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function looksLikeChallenge(status, body) {
  if (!body) return false;
  const head = body.slice(0, 60000);
  const marker = CHALLENGE_MARKERS.some((m) => head.includes(m));
  // Captcha widgets can appear on normal pages (e.g. a contact form), so on a 200
  // only count it when the page is also nearly empty.
  if (status >= 400) return marker;
  return marker && head.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').length < 3000;
}

export function isBlocked(r) {
  return !!r.error || r.status === 0 || r.status === 401 || r.status === 403 || r.status === 429 || r.status >= 500 || r.challenged;
}
