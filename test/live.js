// Tests the live AI test against mocked API responses in each provider's format.
// No real API calls are made.
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { startFixtures } from './fixtures.js';
import { audit } from '../src/index.js';
import { renderHtmlReport } from '../src/report.js';
import { parseResponse, sourceDomain } from '../src/live.js';
import { installMockAI } from './mocks.js';

const { urls, close } = startFixtures(4800);
const SITE = urls.good; // http://localhost:4800/
const { calls, MOCKS, restore } = installMockAI(SITE);

Object.assign(process.env, { OPENAI_API_KEY: 'test', PERPLEXITY_API_KEY: 'test', GEMINI_API_KEY: 'test', ANTHROPIC_API_KEY: 'test' });

try {
  // Parser unit checks
  const p = parseResponse(MOCKS['api.anthropic.com']('visibility'));
  assert.equal(p.text, 'Sulekha lists several dentists in Baner.');
  assert.equal(p.cited.length, 1);
  assert.equal(sourceDomain({ url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/x', title: 'justdial.com' }), 'justdial.com');
  assert.deepEqual(parseResponse({ citations: ['https://a.com/x'], choices: [] }).cited.map((c) => c.url), ['https://a.com/x']);

  const r = await audit(SITE, { maxPages: 3, live: { service: 'dental clinic', area: 'Baner, Pune' } });
  await mkdir('test/out', { recursive: true });
  await writeFile('test/out/live.html', renderHtmlReport(r));
  await writeFile('test/out/live.json', JSON.stringify(r, null, 2));

  const L = r.live;
  assert.equal(r.site.name, 'Smile Care');
  assert.equal(L.providers.length, 4);
  assert.equal(L.queries.length, 5); // 3 customer questions + brand + facts
  assert.equal(calls.length, 20);
  assert.ok(calls.some((c) => c.host === 'api.anthropic.com' && c.headers['anthropic-version']));

  const s = L.summary;
  assert.equal(s.visibilityAsked, 12 - 0); // 4 providers × 3 questions
  assert.equal(s.visibilityShown, 3); // only Perplexity names it for generic questions…
  assert.equal(s.brandKnown, 2); // …OpenAI (cited) and Perplexity (named) know it by name; Claude says it couldn't find it
  assert.equal(s.factsAsked, 3); // Claude's facts call errored
  assert.equal(s.factsCorrect, 2); // OpenAI, Perplexity
  assert.equal(s.factsWrong, 1); // Gemini's phone
  assert.equal(s.errors, 1);
  assert.deepEqual(s.competitors.map((c) => c.domain).sort(), ['justdial.com', 'practo.com', 'sulekha.com']);

  const vis = r.checks.find((c) => c.id === 'ai_visibility');
  const acc = r.checks.find((c) => c.id === 'ai_accuracy');
  assert.equal(vis.status, 'warn'); // 3 of 12
  assert.equal(acc.status, 'fail');
  assert.equal(r.categories.find((c) => c.id === 'live').score, 25); // warn (1.5) + fail (0) out of 6
  assert.ok(renderHtmlReport(r).includes('Live AI test'));

  // No keys → falls back to manual with a note
  for (const k of ['OPENAI_API_KEY', 'PERPLEXITY_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY']) delete process.env[k];
  const r2 = await audit(SITE, { maxPages: 1, render: false, live: { service: 'dental clinic', area: 'Baner, Pune' } });
  assert.equal(r2.checks.find((c) => c.id === 'ai_visibility').status, 'manual');
  assert.match(r2.checks.find((c) => c.id === 'ai_visibility').summary, /no API keys/);

  console.log(`Live test: ${vis.summary}\n${acc.summary}\nAll live-test assertions passed.`);
} finally {
  close();
  restore();
}
