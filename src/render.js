import { BROWSER_UA } from './constants.js';
import { normalise, countWords } from './extract.js';

/**
 * Starts a real Chrome so we can see the page the way a browser agent does.
 * Uses Playwright's own Chromium if installed, otherwise the Chrome on this machine
 * (or CHROME_PATH). Returns null if no browser can be started.
 */
export async function startBrowser({ log = () => {} } = {}) {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    log('playwright-core not installed: skipping rendered checks');
    return null;
  }
  const attempts = [];
  if (process.env.CHROME_PATH) attempts.push({ executablePath: process.env.CHROME_PATH });
  attempts.push({}, { channel: 'chrome' }, { channel: 'msedge' }, { executablePath: '/usr/bin/google-chrome' }, { executablePath: '/usr/bin/chromium' });
  for (const opts of attempts) {
    try {
      // --disable-dev-shm-usage: containers often have a tiny /dev/shm, which crashes Chrome.
      const browser = await chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'], ...opts });
      return browser;
    } catch {}
  }
  log('No Chrome found (set CHROME_PATH): skipping rendered checks');
  return null;
}

/** Render one page and inspect its accessibility-relevant structure. */
export async function renderPage(browser, url, { timeoutMs = 30000 } = {}) {
  const context = await browser.newContext({ userAgent: BROWSER_UA, viewport: { width: 1280, height: 800 }, locale: 'en-IN' });
  const page = await context.newPage();
  let transferred = 0;
  page.on('response', async (res) => {
    const len = Number(res.headers()['content-length'] || 0);
    if (len) transferred += len;
  });
  const started = Date.now();
  try {
    try {
      await page.goto(url, { waitUntil: 'networkidle', timeout: timeoutMs });
    } catch {
      // Sites with polling or analytics never go idle; "load" is good enough.
      await page.goto(url, { waitUntil: 'load', timeout: timeoutMs });
    }
    const loadMs = Date.now() - started;
    await page.waitForTimeout(800);

    const data = await page.evaluate(inspectPage);
    return {
      ok: true,
      loadMs,
      transferredBytes: transferred,
      text: normalise(data.text),
      words: countWords(data.text),
      ...data,
    };
  } catch (err) {
    return { ok: false, error: err.message.split('\n')[0] };
  } finally {
    await context.close();
  }
}

// Runs inside the page. Must be self-contained.
function inspectPage() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const describe = (el) => {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : '';
    const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return (tag + id + cls).slice(0, 80);
  };
  const accessibleName = (el) => {
    const byIds = (el.getAttribute('aria-labelledby') || '')
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent || '')
      .join(' ');
    const imgAlt = [...el.querySelectorAll('img[alt]')].map((i) => i.alt).join(' ');
    return (el.getAttribute('aria-label') || byIds || el.innerText || imgAlt || el.getAttribute('title') || el.value || '').trim();
  };

  // Buttons and links with no accessible name.
  const controls = [...document.querySelectorAll('button, a[href], [role="button"], [role="link"], input[type="submit"], input[type="button"]')].filter(visible);
  const unlabeled = controls.filter((el) => !accessibleName(el)).map(describe);

  // Things that act like buttons but aren't exposed as buttons.
  const interactiveTags = new Set(['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'SUMMARY', 'OPTION']);
  const fakeButtons = [...document.querySelectorAll('body *')]
    .filter((el) => !interactiveTags.has(el.tagName) && !el.getAttribute('role') && !el.closest('a, button, [role]'))
    .filter((el) => el.hasAttribute('onclick') || (getComputedStyle(el).cursor === 'pointer' && getComputedStyle(el.parentElement || el).cursor !== 'pointer'))
    .filter(visible)
    .map(describe);

  // Form fields and whether they're labelled.
  const fields = [...document.querySelectorAll('input, select, textarea')]
    .filter((el) => !['hidden', 'submit', 'button', 'reset', 'image'].includes((el.type || '').toLowerCase()))
    .filter(visible);
  const fieldInfo = fields.map((el) => {
    const hasLabel =
      !!el.getAttribute('aria-label') ||
      !!el.getAttribute('aria-labelledby') ||
      !!(el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ||
      !!el.closest('label');
    return {
      field: describe(el) + (el.name ? `[name=${el.name}]` : ''),
      labelled: hasLabel,
      placeholderOnly: !hasLabel && !!el.getAttribute('placeholder'),
    };
  });

  // Content that only appears after a click.
  const moreRe = /^(load|show|view|see|read)\s+(more|all)\b/i;
  const loadMore = [...document.querySelectorAll('button, a, [role="button"]')]
    .filter(visible)
    .map((el) => (el.innerText || '').trim())
    .filter((t) => moreRe.test(t))
    .slice(0, 10);
  const collapsed = document.querySelectorAll('[aria-expanded="false"]').length;

  // Overlays covering most of the screen on load (cookie walls, popups, app banners).
  const overlays = [...document.querySelectorAll('body *')]
    .filter((el) => {
      const s = getComputedStyle(el);
      if (s.position !== 'fixed' && s.position !== 'sticky') return false;
      if (!visible(el)) return false;
      const r = el.getBoundingClientRect();
      return (r.width * r.height) / (vw * vh) > 0.4 && Number(s.zIndex || 0) > 0 && el.innerText.trim().length > 0;
    })
    .map((el) => describe(el) + ': ' + el.innerText.trim().slice(0, 60).replace(/\s+/g, ' '));

  const hasModelContext = typeof navigator !== 'undefined' && 'modelContext' in navigator;

  const links = [...document.querySelectorAll('a[href]')].map((a) => a.href.split('#')[0]);

  return {
    text: document.body ? document.body.innerText : '',
    links: [...new Set(links)].slice(0, 500),
    controlCount: controls.length,
    unlabeled: unlabeled.slice(0, 20),
    unlabeledCount: unlabeled.length,
    fakeButtons: fakeButtons.slice(0, 20),
    fakeButtonCount: fakeButtons.length,
    fields: fieldInfo.slice(0, 40),
    loadMore,
    collapsed,
    overlays: overlays.slice(0, 5),
    formCount: document.forms.length,
    declarativeTools: [...document.querySelectorAll('form[toolname]')].map((f) => f.getAttribute('toolname')),
    hasModelContext,
  };
}
