import * as cheerio from 'cheerio';

const DROP = 'script, style, noscript, template, svg, iframe, canvas';

/** Pull out everything the checks need from raw (unrendered) HTML. */
export function parseHtml(html, pageUrl) {
  const $ = cheerio.load(html || '');

  const jsonLdTypes = [];
  const jsonLdNames = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const data = JSON.parse($(el).text());
      collectTypes(data, jsonLdTypes);
      collectNames(data, jsonLdNames);
    } catch {
      jsonLdTypes.push('(invalid JSON-LD)');
    }
  });
  const microdataTypes = $('[itemtype]')
    .map((_, el) => String($(el).attr('itemtype')).split('/').pop())
    .get();

  const links = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    try {
      links.push({ url: new URL(href, pageUrl).href.split('#')[0], text: $(el).text().trim().slice(0, 80) });
    } catch {}
  });

  const images = $('img').map((_, el) => ({ src: $(el).attr('src') || '', alt: $(el).attr('alt') ?? null })).get();
  const declarativeTools = $('form[toolname]').map((_, el) => $(el).attr('toolname')).get();
  const scriptText = $('script:not([src])').text();

  const $body = $('body').clone();
  $body.find(DROP).remove();
  const text = normalise($body.text());

  // A client-rendered "shell": a near-empty mount point plus scripts.
  const mount = $('#root, #app, #__next, #__nuxt, [data-reactroot], app-root').first();
  const emptyMount = mount.length > 0 && normalise(mount.text()).length < 30;

  return {
    title: normalise($('title').first().text()),
    siteName: normalise($('meta[property="og:site_name"]').attr('content') || '') || jsonLdNames[0] || null,
    metaDescription: normalise($('meta[name="description" i]').attr('content') || ''),
    canonical: $('link[rel="canonical"]').attr('href') || null,
    robotsMeta: ($('meta[name="robots" i]').attr('content') || '').toLowerCase(),
    lang: $('html').attr('lang') || null,
    headings: {
      h1: $('h1').map((_, el) => normalise($(el).text())).get(),
      h2: $('h2').length,
      h3: $('h3').length,
    },
    jsonLdTypes: [...new Set(jsonLdTypes)],
    microdataTypes: [...new Set(microdataTypes)],
    links,
    images,
    text,
    words: countWords(text),
    scriptCount: $('script').length,
    emptyMount,
    declarativeTools,
    usesWebMcpImperative: /navigator\.modelContext/.test(scriptText),
    // Signals for working out what kind of site this is (see classify.js).
    signals: {
      codeBlocks: $('pre').length + Math.floor($('code').length / 4),
      articles: $('article').length,
      timeTags: $('time[datetime]').length,
      authorMeta: $('meta[name="author" i], [rel="author"], [itemprop="author"]').length > 0,
      telLinks: $('a[href^="tel:"]').length,
      mailtoLinks: $('a[href^="mailto:"]').length,
      mapsEmbed: $('iframe[src*="google.com/maps"], iframe[src*="maps.google"], a[href*="maps.app.goo.gl"], a[href*="google.com/maps"]').length > 0,
      markdownAlternate: $('link[rel="alternate"][type="text/markdown"]').attr('href') || null,
      linkTexts: links.map((l) => l.text.toLowerCase()).filter(Boolean).slice(0, 400),
    },
  };
}

function collectTypes(node, out) {
  if (Array.isArray(node)) return node.forEach((n) => collectTypes(n, out));
  if (!node || typeof node !== 'object') return;
  const t = node['@type'];
  if (t) (Array.isArray(t) ? t : [t]).forEach((x) => out.push(String(x)));
  if (node['@graph']) collectTypes(node['@graph'], out);
  for (const v of Object.values(node)) if (v && typeof v === 'object') collectTypes(v, out);
}

// Business name from schema (LocalBusiness/Organization and their subtypes), not page or product names.
function collectNames(node, out) {
  if (Array.isArray(node)) return node.forEach((n) => collectNames(n, out));
  if (!node || typeof node !== 'object') return;
  const t = [].concat(node['@type'] || []).join(' ');
  if (typeof node.name === 'string' && t && !/WebPage|WebSite|BreadcrumbList|Product|Offer|Article|ImageObject|Person|ListItem|Question|Answer/i.test(t)) out.push(node.name.trim());
  if (node['@graph']) collectNames(node['@graph'], out);
}

export function normalise(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

export function countWords(s) {
  const m = String(s || '').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return m ? m.length : 0;
}

// Roughly 4 characters per token for English text.
export const approxTokens = (chars) => Math.round(chars / 4);

const FACT_PATTERNS = {
  phone: /(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b|\b0\d{2,4}[\s-]?\d{3,4}[\s-]?\d{4}\b|\+\d{1,3}[\s-]?\(?\d{2,4}\)?[\s-]?\d{3,4}[\s-]?\d{3,4}/,
  email: /[\w.+-]+@[\w-]+\.[\w.-]{2,}/,
  price: /(?:₹|rs\.?|inr|\$|€|£|aed)\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*\s?(?:₹|rs\.?|inr|\/-)/i,
  hours: /\b(?:\d{1,2}(?::\d{2})?\s?(?:am|pm)\s?(?:-|–|to)\s?\d{1,2}(?::\d{2})?\s?(?:am|pm))|\b(?:mon|monday)\s?(?:-|–|to)\s?(?:sat|saturday|sun|sunday|fri|friday)\b|opening hours|open 24/i,
  address: /\b\d{6}\b|\b(?:road|rd\.|nagar|street|st\.|lane|sector|colony|marg|chowk)\b/i,
};

/** Where (in tokens from the top of the extracted text) each key fact first appears. */
export function findFacts(text) {
  const found = {};
  for (const [name, re] of Object.entries(FACT_PATTERNS)) {
    const m = re.exec(text);
    if (m) found[name] = { sample: m[0].trim(), atToken: approxTokens(m.index) };
  }
  return found;
}
