#!/usr/bin/env node
import { writeFile, mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import path from 'node:path';
import { audit } from '../src/index.js';
import { renderHtmlReport } from '../src/report.js';

const HELP = `agent-audit: check how well a website works for AI agents

Usage
  agent-audit <url> [options]
  agent-audit --file sites.txt [options]     one URL per line

Options
  -p, --pages <n>     pages to scan per site (default 5)
  -t, --type <type>   kind of site: auto (default), local, store, docs, blog, saas, other
  -o, --out <dir>     folder for reports (default ./reports)
      --no-render     skip the headless-Chrome checks (faster, less accurate)
      --brand <text>  name shown on the report (default "Agent-readiness audit")
      --contact <t>   line added to the report footer (your phone or email)
      --json          print the JSON result to stdout instead of a summary

Live AI test (asks real assistants with web search; needs API keys)
      --live            run it
      --service <text>  what the site offers, e.g. "dental clinic" or "browser AI APIs"
      --area <text>     where, e.g. "Baner, Pune" (optional for online businesses)
      --query <text>    your own customer question (repeatable)
      --name <text>     business name, if the site title doesn't show it
  Keys (any you have): OPENAI_API_KEY, PERPLEXITY_API_KEY, GEMINI_API_KEY, ANTHROPIC_API_KEY
  -h, --help

Chrome: uses Playwright's Chromium if installed, else your installed Chrome/Edge,
or the browser at CHROME_PATH.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    pages: { type: 'string', short: 'p', default: '5' },
    out: { type: 'string', short: 'o', default: 'reports' },
    'no-render': { type: 'boolean', default: false },
    brand: { type: 'string', default: 'Agent-readiness audit' },
    contact: { type: 'string', default: '' },
    json: { type: 'boolean', default: false },
    file: { type: 'string', short: 'f' },
    help: { type: 'boolean', short: 'h', default: false },
    live: { type: 'boolean', default: false },
    type: { type: 'string', short: 't', default: 'auto' },
    service: { type: 'string' },
    area: { type: 'string' },
    query: { type: 'string', multiple: true },
    name: { type: 'string' },
  },
});

if (values.help || (!positionals.length && !values.file)) {
  console.log(HELP);
  process.exit(values.help ? 0 : 1);
}

let targets = positionals;
if (values.file) {
  const { readFile } = await import('node:fs/promises');
  targets = (await readFile(values.file, 'utf8')).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

await mkdir(values.out, { recursive: true });
const log = values.json ? () => {} : (m) => console.error(`  · ${m}`);
const summary = [];

for (const target of targets) {
  if (!values.json) console.error(`\nAuditing ${target}`);
  try {
    const live = values.live ? { service: values.service, area: values.area, queries: values.query || [], name: values.name } : false;
    const result = await audit(target, { maxPages: Math.max(1, Number(values.pages) || 5), render: !values['no-render'], live, siteType: values.type, log });
    const slug = new URL(result.site.url).host.replace(/^www\./, '').replace(/[^a-z0-9.-]/gi, '_');
    const jsonPath = path.join(values.out, `${slug}.json`);
    const htmlPath = path.join(values.out, `${slug}.html`);
    await writeFile(jsonPath, JSON.stringify(result, null, 2));
    await writeFile(htmlPath, renderHtmlReport(result, { brand: values.brand, contact: values.contact }));

    if (values.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      printSummary(result, htmlPath);
    }
    summary.push({ site: result.site.host, score: result.overall, grade: result.grade, ...Object.fromEntries(result.categories.map((c) => [c.id, c.score])) });
  } catch (err) {
    console.error(`  ✗ ${target}: ${err.message}`);
    summary.push({ site: target, score: null, grade: 'error', error: err.message });
  }
}

if (targets.length > 1) {
  const csv = ['site,score,grade,found,readable,complete,usable,error', ...summary.map((s) => [s.site, s.score ?? '', s.grade, s.found ?? '', s.readable ?? '', s.complete ?? '', s.usable ?? '', JSON.stringify(s.error || '')].join(','))].join('\n');
  await writeFile(path.join(values.out, 'summary.csv'), csv);
  if (!values.json) console.error(`\nSummary of ${targets.length} sites: ${path.join(values.out, 'summary.csv')}`);
}

function printSummary(r, htmlPath) {
  const icon = { pass: '✓', warn: '!', fail: '✗', manual: '?', skip: '-' };
  console.error(`\n  ${r.site.host}: ${r.overall}/100 (${r.grade}) · ${r.site.typeLabel}${r.site.typeConfidence === 'set by hand' ? ' (set by hand)' : ''}`);
  for (const c of r.categories) console.error(`    ${c.name.padEnd(14)} ${c.score == null ? 'manual' : String(c.score).padStart(3)}`);
  console.error('\n  Top fixes');
  r.topFixes.forEach((f, i) => console.error(`    ${i + 1}. ${icon[f.status]} ${f.title}: ${f.summary}`));
  if (r.live && r.live.providers.length) {
    const l = r.live.summary;
    console.error(`\n  Live AI test (${r.live.providers.map((p) => p.name).join(', ')})`);
    if (l.visibilityAsked) console.error(`    Shown in ${l.visibilityShown}/${l.visibilityAsked} answers to customer questions`);
    console.error(`    Known by name: ${l.brandKnown}/${l.brandAsked} · facts correct: ${l.factsCorrect}/${l.factsAsked}, wrong: ${l.factsWrong}`);
    if (l.competitors.length) console.error(`    Cited instead: ${l.competitors.slice(0, 5).map((c) => c.domain).join(', ')}`);
    if (l.errors) console.error(`    ${l.errors} queries failed (see JSON)`);
  } else if (r.live) {
    console.error(`\n  Live AI test skipped: set at least one of ${r.live.missingKeys.join(', ')}`);
  }
  console.error(`\n  Report: ${htmlPath}`);
}
