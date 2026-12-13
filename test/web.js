// End-to-end test of the website: drives the page in Chrome against the fixture sites,
// once with the live AI test off (the default) and once with it on (mocked AI APIs).
// Screenshots go to test/out/.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { startFixtures } from './fixtures.js';
import { installMockAI } from './mocks.js';

const { urls, close: closeFixtures } = startFixtures(4900);
const mock = installMockAI(urls.good);
Object.assign(process.env, { OPENAI_API_KEY: 'test', PERPLEXITY_API_KEY: 'test', GEMINI_API_KEY: 'test', ANTHROPIC_API_KEY: 'test' });
const { createServer } = await import('../server/server.js');
const server = createServer({ allowPrivate: true }).listen(3100);
const APP = 'http://localhost:3100/';
await mkdir('test/out', { recursive: true });

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }).catch(() => chromium.launch({ executablePath: '/usr/bin/google-chrome' }));
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(APP);
  await page.screenshot({ path: 'test/out/web-1-home.png' });

  // Site type defaults to automatic detection.
  assert.equal(await page.inputValue('#site-type'), 'auto');

  // Toggle is off by default and the extra fields are hidden.
  assert.equal(await page.isChecked('#live'), false);
  assert.equal(await page.isHidden('#live-fields'), true);
  await page.waitForFunction(() => document.getElementById('assistants').textContent.includes('ChatGPT'));

  // Empty submit shows an error.
  await page.click('#run');
  assert.match(await page.textContent('#url-error'), /Enter a website address/);

  // Audit with the toggle off.
  await page.fill('#url', 'localhost:4901'); // the client-only SPA fixture
  await page.click('#run');
  await page.waitForSelector('#progress:not([hidden]) li.active');
  await page.screenshot({ path: 'test/out/web-2-progress.png' });
  await page.waitForSelector('#result:not([hidden])', { timeout: 120000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test/out/web-3-result.png' });
  await page.screenshot({ path: 'test/out/web-3-result-full.png', fullPage: true });
  console.log('frame height', await page.evaluate(() => document.getElementById('report').offsetHeight));
  const frame = await (await page.$('#report')).contentFrame();
  assert.ok(frame, 'report iframe loaded');
  assert.ok((await frame.textContent('body')).includes('Top fixes'));
  assert.ok(!(await frame.textContent('body')).includes('Live AI test\n') && !(await frame.$('text=Asked through each assistant')), 'no live section when toggle is off');
  assert.equal(mock.calls.length, 0, 'no AI calls with toggle off');
  assert.match(await page.textContent('#result-title'), /localhost/);
  assert.equal(await page.textContent('#result-type'), 'Online store'); // the SPA fixture
  assert.ok((await frame.textContent('body')).includes('Site type: Online store'));

  // JSON download works.
  const json = await page.evaluate(async () => (await fetch(document.getElementById('download-json').href)).json());
  assert.equal(typeof json.overall, 'number');

  // Audit with the toggle on.
  await page.click('#again');
  await page.click('.switch');
  assert.equal(await page.isChecked('#live'), true);
  assert.equal(await page.isVisible('#live-fields'), true);
  await page.fill('#url', 'localhost:4900');
  await page.click('#run');
  assert.match(await page.textContent('#url-error'), /add what the site offers/);
  await page.fill('#service', 'dental clinic');
  await page.fill('#area', 'Baner, Pune');
  await page.screenshot({ path: 'test/out/web-4-live-form.png' });
  await page.click('#run');
  await page.waitForSelector('li[data-step="live"]');
  await page.waitForSelector('#result:not([hidden])', { timeout: 180000 });
  await page.waitForTimeout(500);
  const frame2 = await (await page.$('#report')).contentFrame();
  assert.ok(await frame2.$('text=Asked through each assistant'), 'live section shown');
  assert.equal(mock.calls.length, 20);
  await page.screenshot({ path: 'test/out/web-5-live-result.png', fullPage: false });

  // Private addresses are refused when not allowed.
  const strict = createServer({ allowPrivate: false }).listen(3101);
  const res = await fetch('http://localhost:3101/api/scans', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'http://127.0.0.1:4900/' }) });
  assert.equal(res.status, 400);
  strict.close();

  // Footer and About page
  assert.match(await page.textContent('.site-footer'), /© \d{4} · Developed by Vinay Bharti/);
  assert.doesNotMatch(await page.textContent('.site-footer'), /reserved/);
  assert.equal(await page.getAttribute('.site-footer a[href*="issues"]', 'href'), 'https://github.com/iamvn/agent-audit/issues/new');
  await page.click('.site-footer a[href="/about"]');
  await page.waitForURL(/\/about$/);
  assert.match(await page.textContent('h1'), /second kind of visitor/);
  assert.ok(await page.isVisible('text=What the audit does'));
  assert.ok(await page.isVisible("text=What's next"));
  await page.screenshot({ path: 'test/out/web-7-about.png', fullPage: true });
  assert.equal((await fetch(APP + 'missing-page')).status, 404);

  // Mobile layout
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await phone.goto(APP);
  await phone.click('.switch');
  await phone.screenshot({ path: 'test/out/web-6-mobile.png' });

  assert.deepEqual(errors, []);
  console.log('All website assertions passed.');
} finally {
  await browser.close();
  server.close();
  closeFixtures();
  mock.restore();
}
process.exit(0);
