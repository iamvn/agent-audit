import robotsParser from 'robots-parser';
import { fetchAs } from './http.js';
import { PRIORITY_PATH_WORDS } from './constants.js';

export async function loadRobots(origin) {
  const url = `${origin}/robots.txt`;
  const res = await fetchAs(url, { accept: 'text/plain,*/*' });
  const exists = res.status === 200 && !/text\/html/i.test(res.contentType);
  const robots = robotsParser(url, exists ? res.body : '');
  return { url, status: res.status, exists, body: exists ? res.body : '', robots, sitemaps: exists ? robots.getSitemaps() : [] };
}

/** Read the sitemap (following one level of sitemap index) and return page URLs. */
export async function loadSitemap(origin, declared = []) {
  const candidates = [...new Set([...declared, `${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`])];
  for (const url of candidates) {
    const res = await fetchAs(url, { accept: 'application/xml,text/xml,*/*' });
    if (res.status !== 200 || !/<(urlset|sitemapindex)/i.test(res.body)) continue;
    let locs = extractLocs(res.body);
    if (/<sitemapindex/i.test(res.body)) {
      const children = locs.slice(0, 5);
      locs = [];
      for (const child of children) {
        const c = await fetchAs(child, { accept: 'application/xml,text/xml,*/*' });
        if (c.status === 200) locs.push(...extractLocs(c.body));
        if (locs.length > 2000) break;
      }
    }
    return { url, found: true, urls: [...new Set(locs)] };
  }
  return { url: null, found: false, urls: [] };
}

function extractLocs(xml) {
  return [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1].trim());
}

/** Choose which pages to audit: the homepage first, then the pages most likely to hold key facts. */
export function pickPages(homeUrl, candidateUrls, max) {
  const home = new URL(homeUrl);
  const seen = new Set([normalise(home.href)]);
  const scored = [];
  for (const raw of candidateUrls) {
    let u;
    try {
      u = new URL(raw, home);
    } catch {
      continue;
    }
    if (u.hostname.replace(/^www\./, '') !== home.hostname.replace(/^www\./, '')) continue;
    if (/\.(pdf|jpe?g|png|gif|webp|svg|zip|mp4|xml|txt|css|js)$/i.test(u.pathname)) continue;
    const key = normalise(u.href);
    if (seen.has(key)) continue;
    seen.add(key);
    const path = u.pathname.toLowerCase();
    const depth = path.split('/').filter(Boolean).length;
    const hit = PRIORITY_PATH_WORDS.findIndex((w) => path.includes(w));
    scored.push({ url: u.href.split('#')[0], score: (hit >= 0 ? 100 - hit : 0) - depth * 5 });
  }
  scored.sort((a, b) => b.score - a.score);
  return [home.href, ...scored.slice(0, Math.max(0, max - 1)).map((s) => s.url)];
}

function normalise(href) {
  const u = new URL(href);
  return (u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/$/, '') + u.search).toLowerCase();
}
