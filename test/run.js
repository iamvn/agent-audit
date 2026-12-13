// Runs the audit against the four fixture sites and checks the key verdicts.
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { startFixtures } from './fixtures.js';
import { audit } from '../src/index.js';
import { renderHtmlReport } from '../src/report.js';

const { urls, close } = startFixtures();
const status = (r, id) => r.checks.find((c) => c.id === id).status;
await mkdir('test/out', { recursive: true });

try {
  const results = {};
  for (const [name, url] of Object.entries(urls)) {
    results[name] = await audit(url, { maxPages: 4 });
    await writeFile(`test/out/${name}.json`, JSON.stringify(results[name], null, 2));
    await writeFile(`test/out/${name}.html`, renderHtmlReport(results[name]));
    const r = results[name];
    console.log(`${name.padEnd(8)} ${String(r.overall).padStart(3)}  ${r.site.type.padEnd(6)} ${r.grade.padEnd(16)} ` + r.checks.map((c) => `${c.id}:${c.status}`).join(' '));
  }
  const { good, spa, blocked, old, docs } = results;

  // Site type detection
  assert.equal(good.site.type, 'local');
  assert.equal(spa.site.type, 'store');
  assert.equal(docs.site.type, 'docs');
  assert.equal(blocked.site.type, 'local'); // sweet shop
  assert.equal(old.site.type, 'local'); // hotel
  // Docs sites aren't asked for phone numbers, Google Business profiles or fact checks.
  assert.equal(status(docs, 'key_facts'), 'skip');
  assert.equal(status(docs, 'gbp'), 'skip');
  assert.equal(status(docs, 'ai_accuracy'), 'skip');
  assert.equal(status(docs, 'markdown'), 'warn');
  assert.ok(!docs.topFixes.some((f) => f.id === 'key_facts'));
  // Local business keeps them.
  assert.equal(status(good, 'gbp'), 'manual');
  assert.ok(!good.checks.some((c) => c.id === 'markdown'));
  // Choosing the type by hand overrides detection.
  const forced = await audit(urls.good, { maxPages: 1, render: false, siteType: 'docs' });
  assert.equal(forced.site.type, 'docs');
  assert.equal(forced.site.typeConfidence, 'set by hand');
  assert.equal(status(forced, 'key_facts'), 'skip');

  assert.ok(good.rendered, 'browser should start');
  // Good SSR site
  assert.equal(status(good, 'raw_content'), 'pass');
  assert.equal(status(good, 'robots_ai'), 'pass'); // only GPTBot (training) blocked
  assert.equal(status(good, 'sitemap'), 'pass');
  assert.equal(status(good, 'schema'), 'pass');
  assert.equal(status(good, 'llms_txt'), 'pass');
  assert.equal(status(good, 'key_facts'), 'pass');
  assert.equal(status(good, 'form_labels'), 'pass');
  assert.equal(status(good, 'webmcp'), 'pass');
  assert.equal(status(good, 'bot_access'), 'pass');
  assert.ok(good.pages.some((p) => p.url.endsWith('/contact')), 'contact page picked from sitemap');
  assert.ok(!good.pages.some((p) => p.url.includes('old-post')) || good.pages.length >= 4);

  // Client-only SPA
  assert.equal(status(spa, 'raw_content'), 'fail');
  assert.ok(spa.pages.some((p) => p.url.endsWith('/about')), 'SPA links found from the rendered page');
  assert.equal(status(spa, 'hidden_content'), 'warn');
  assert.ok(['warn', 'fail'].includes(status(spa, 'fake_buttons')));
  assert.ok(['warn', 'fail'].includes(status(spa, 'labels')));
  assert.equal(status(spa, 'schema'), 'fail');
  assert.ok(['warn', 'fail'].includes(status(spa, 'key_facts')));

  // Blocks AI bots
  assert.equal(status(blocked, 'robots_ai'), 'fail');
  assert.equal(status(blocked, 'bot_access'), 'fail');

  // Old-style site
  assert.equal(status(old, 'text_in_media'), 'warn');
  assert.equal(status(old, 'overlays'), 'warn');
  assert.equal(status(old, 'form_labels'), 'fail');
  assert.equal(status(old, 'headings'), 'fail');
  assert.equal(status(old, 'meta'), 'fail');

  assert.ok(good.overall > spa.overall && good.overall > old.overall && good.overall > blocked.overall, 'good site scores highest');
  console.log(`\nTypes: ${Object.entries(results).map(([n, r]) => `${n}=${r.site.type}`).join(', ')}`);
  console.log('\nAll assertions passed.');
} finally {
  close();
}
