import { AI_BOTS, PROBE_BOTS } from './constants.js';
import { fetchAs } from './http.js';
import { parseHtml } from './extract.js';
import { loadRobots, loadSitemap, pickPages } from './discover.js';
import { startBrowser, renderPage } from './render.js';
import { runChecks } from './checks.js';
import { score } from './score.js';
import { runLiveTest, extractSiteFacts } from './live.js';
import { classifySite, manualType, SITE_TYPES } from './classify.js';

/**
 * Audit how well a website works for AI agents.
 * @param {string} input  URL or bare domain
 * @param {{maxPages?: number, render?: boolean, log?: (msg: string) => void,
 *   live?: false | {service?: string, area?: string, queries?: string[], name?: string},
 *   siteType?: 'auto' | 'local' | 'store' | 'docs' | 'blog' | 'saas' | 'other'}} opts
 */
export async function audit(input, { maxPages = 5, render = true, live = false, siteType = 'auto', log = () => {} } = {}) {
  const startedAt = new Date();
  const homeUrl = normaliseInput(input);

  log(`Fetching ${homeUrl}`);
  let home = await fetchAs(homeUrl);
  if (home.error && !/^https?:\/\//i.test(String(input).trim())) {
    // Older sites without a certificate: fall back to plain http.
    const httpHome = await fetchAs(homeUrl.replace(/^https:/, 'http:'));
    if (!httpHome.error) home = httpHome;
  }
  const base = new URL(home.finalUrl || homeUrl);
  const origin = base.origin;
  const host = base.hostname.replace(/^www\./, '');

  log('Reading robots.txt and sitemap');
  const robotsInfo = await loadRobots(origin);
  const sitemap = await loadSitemap(origin, robotsInfo.sitemaps);

  const homeParsed = home.ok ? parseHtml(home.body, base.href) : null;

  log(`Testing access as ${PROBE_BOTS.length} AI bots`);
  const botProbes = [];
  for (const token of PROBE_BOTS) {
    const bot = AI_BOTS.find((b) => b.token === token);
    botProbes.push({ token, res: await fetchAs(base.href, { ua: bot.ua }) });
  }
  const httpProbe = base.protocol === 'https:' ? await fetchAs(`http://${base.host}${base.pathname}`) : null;
  const llms = await fetchAs(`${origin}/llms.txt`, { accept: 'text/plain,text/markdown,*/*' });

  const browser = render ? await startBrowser({ log }) : null;
  const pages = [];
  try {
    // A client-rendered site has no links in its raw HTML, so also take them from the rendered homepage.
    const homeRendered = browser ? await renderPage(browser, base.href) : null;
    const candidates = sitemap.urls.length
      ? sitemap.urls
      : [...(homeParsed?.links || []).map((l) => l.url), ...(homeRendered?.ok ? homeRendered.links : [])];
    const pageUrls = pickPages(base.href, candidates, maxPages);

    for (const [i, url] of pageUrls.entries()) {
      log(`Page ${i + 1}/${pageUrls.length}: ${url}`);
      const raw = i === 0 ? home : await fetchAs(url);
      const parsed = raw.ok ? (i === 0 ? homeParsed : parseHtml(raw.body, raw.finalUrl)) : null;
      const rendered = i === 0 ? homeRendered : browser ? await renderPage(browser, url) : null;
      pages.push({ url, raw, parsed, rendered });
    }
  } finally {
    if (browser) await browser.close();
  }

  const site = SITE_TYPES[siteType] && siteType !== 'auto' ? manualType(siteType) : classifySite({ host, pages });
  log(`Site type: ${site.label}${site.confidence === 'set by hand' ? ' (set by hand)' : ''}`);

  // Docs and blogs: can agents get a clean Markdown copy of a page?
  let markdownProbe = null;
  if (site.type === 'docs' || site.type === 'blog') {
    const target = pages.find((p) => p.raw.ok && p.url !== base.href)?.url || base.href;
    const res = await fetchAs(target, { accept: 'text/markdown, text/plain;q=0.5' });
    markdownProbe = { url: target, contentType: res.contentType, negotiated: /markdown/i.test(res.contentType), alternate: pages.find((p) => p.parsed?.signals?.markdownAlternate)?.parsed.signals.markdownAlternate || null };
  }

  const businessName = (live && live.name) || pages[0]?.parsed?.siteName || nameFromTitle(pages[0]?.parsed?.title) || host;
  let liveResult = null;
  if (live) {
    log('Running live AI test');
    const texts = pages.flatMap((p) => [p.parsed?.text || '', p.rendered?.ok ? p.rendered.text : '']);
    liveResult = await runLiveTest({ host, name: businessName, siteFacts: extractSiteFacts(texts), service: live.service, area: live.area, queries: live.queries || [], siteType: site.type, log });
  }

  const checks = runChecks({ host, homeUrl: base.href, robotsInfo, sitemap, pages, botProbes, browserProbe: home, httpProbe, llms, rendered: !!browser, live: liveResult, businessName, liveOptions: live || null, siteType: site.type, markdownProbe });
  const scores = score(checks);

  return {
    tool: 'agent-audit',
    version: '0.1.0',
    site: { input, url: base.href, host, name: businessName, type: site.type, typeLabel: site.label, typeConfidence: site.confidence, typeReasons: site.reasons },
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    rendered: !!browser,
    ...scores,
    checks,
    live: liveResult,
    pages: pages.map((p) => ({
      url: p.url,
      status: p.raw.status,
      error: p.raw.error || null,
      title: p.parsed?.title || null,
      rawWords: p.parsed?.words ?? 0,
      renderedWords: p.rendered?.ok ? p.rendered.words : null,
      renderError: p.rendered && !p.rendered.ok ? p.rendered.error : null,
    })),
  };
}

export function normaliseInput(input) {
  let s = String(input).trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  const u = new URL(s);
  return u.href;
}


/** "Dental clinic in Baner | Smile Care" → "Smile Care" (brands usually sit after the last separator). */
function nameFromTitle(title) {
  if (!title) return null;
  const parts = title.split(/\s[|–—-]\s|\s\|\s?|\|/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return title.length <= 40 ? title : null;
  return parts[parts.length - 1].length <= 40 ? parts[parts.length - 1] : parts[0];
}
