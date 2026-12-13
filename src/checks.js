import { AI_BOTS } from './constants.js';
import { isBlocked } from './http.js';
import { findFacts } from './extract.js';

/**
 * Every check returns:
 * { id, category, title, status: pass|warn|fail|manual|skip, impact: high|medium|low,
 *   effort: low|medium|high, summary, fix, evidence }
 */
const check = (id, category, title, impact, effort, status, summary, fix = '', evidence = null) => ({
  id, category, title, impact, effort, status, summary, fix: status === 'pass' ? '' : fix, evidence,
});

/** Combine per-page results: fail if most pages fail, warn if any page has a problem. */
function combine(statuses) {
  const s = statuses.filter((x) => x === 'pass' || x === 'warn' || x === 'fail');
  if (!s.length) return 'skip';
  const fails = s.filter((x) => x === 'fail').length;
  if (fails / s.length > 0.5) return 'fail';
  if (fails || s.includes('warn')) return 'warn';
  return 'pass';
}

const shortUrl = (u) => {
  try {
    const x = new URL(u);
    return x.pathname === '/' ? x.hostname : x.pathname + x.search;
  } catch {
    return u;
  }
};

export function runChecks(ctx) {
  return [
    ...foundChecks(ctx),
    ...readableChecks(ctx),
    ...completeChecks(ctx),
    ...usableChecks(ctx),
    ...liveChecks(ctx),
  ];
}

// ---------- 1. Found ----------

const TYPE_LABEL = { local: 'local businesses', store: 'online stores', docs: 'documentation sites', blog: 'blogs and news sites', saas: 'software sites', other: 'this kind of site' };
const notRelevant = (id, category, title, impact, siteType) =>
  check(id, category, title, impact, 'low', 'skip', `Not relevant for ${TYPE_LABEL[siteType] || 'this kind of site'}.`);

function foundChecks({ host, homeUrl, robotsInfo, sitemap, pages, siteType }) {
  const out = [];
  const q = encodeURIComponent(`site:${host}`);
  out.push(
    check('indexed', 'found', 'Indexed in Google and Bing', 'high', 'medium', 'manual',
      'Check that both search engines list the site. ChatGPT and Copilot lean on Bing; Gemini on Google.',
      'If missing: verify the site in Google Search Console and Bing Webmaster Tools and submit the sitemap.',
      { google: `https://www.google.com/search?q=${q}`, bing: `https://www.bing.com/search?q=${q}` }),
  );

  // robots.txt rules per AI bot
  const perBot = AI_BOTS.map((b) => ({
    token: b.token,
    kind: b.kind,
    owner: b.owner,
    allowed: robotsInfo.robots.isAllowed(homeUrl, b.token) !== false,
  }));
  const blockedFinding = perBot.filter((b) => !b.allowed && b.kind !== 'training');
  const blockedTraining = perBot.filter((b) => !b.allowed && b.kind === 'training');
  const homeNoindex = pages[0]?.parsed?.robotsMeta?.includes('noindex');
  let status = 'pass';
  let summary = robotsInfo.exists ? 'robots.txt lets the AI search and browsing bots in.' : 'No robots.txt, so every bot is allowed by default.';
  if (blockedFinding.length || homeNoindex) {
    status = 'fail';
    summary = [
      blockedFinding.length ? `robots.txt blocks ${blockedFinding.map((b) => b.token).join(', ')}: these bots decide whether the site appears in AI answers.` : '',
      homeNoindex ? 'The homepage has a noindex meta tag, so search engines drop it.' : '',
    ].filter(Boolean).join(' ');
  } else if (blockedTraining.length) {
    status = 'pass';
    summary += ` Training bots blocked (${blockedTraining.map((b) => b.token).join(', ')}): that's the owner's choice and doesn't affect AI answers.`;
  }
  out.push(
    check('robots_ai', 'found', 'AI bots allowed in robots.txt', 'high', 'low', status, summary,
      'Remove the Disallow rules for search and browsing bots (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Bingbot, Googlebot) and any noindex tag on public pages.',
      { robotsTxt: robotsInfo.url, exists: robotsInfo.exists, bots: perBot }),
  );

  out.push(
    check('sitemap', 'found', 'Sitemap present', 'medium', 'low',
      sitemap.found && sitemap.urls.length ? 'pass' : 'fail',
      sitemap.found ? `Sitemap at ${sitemap.url} lists ${sitemap.urls.length} URLs.` : 'No sitemap found in robots.txt or at /sitemap.xml.',
      'Generate a sitemap.xml (most CMSs have a setting or plugin), link it from robots.txt and submit it in Search Console and Bing Webmaster Tools.',
      { url: sitemap.url, count: sitemap.urls.length }),
  );

  const metaRows = pages.filter((p) => p.parsed).map((p) => {
    const t = p.parsed.title;
    const d = p.parsed.metaDescription;
    const tOk = t.length >= 10 && t.length <= 70;
    const dOk = d.length >= 50 && d.length <= 170;
    // A missing or one-word title ("Home") with no description tells an agent nothing.
    const status = !t || (t.length < 10 && !d) ? 'fail' : tOk && dOk ? 'pass' : 'warn';
    return { page: shortUrl(p.url), title: t, titleLength: t.length, descriptionLength: d.length, status };
  });
  const dupTitles = metaRows.length > 1 && new Set(metaRows.map((r) => r.title)).size < metaRows.length;
  let metaStatus = combine(metaRows.map((r) => r.status));
  if (dupTitles && metaStatus === 'pass') metaStatus = 'warn';
  out.push(
    check('meta', 'found', 'Clear title and description on each page', 'medium', 'low', metaStatus,
      metaStatus === 'pass'
        ? 'Every page has a clear title and description.'
        : `${metaRows.filter((r) => r.status !== 'pass').length} of ${metaRows.length} pages have a missing, too short or too long title or description${dupTitles ? '; some pages share the same title' : ''}. Agents pick links from these.`,
      'Give every page a unique title (10–70 characters: what + where, e.g. "Dental clinic in Baner, Pune | Smile Care") and a 50–170 character description that answers what the page offers.',
      metaRows),
  );

  out.push(
    siteType === 'local'
      ? check('gbp', 'found', 'Google Business profile complete', 'high', 'low', 'manual',
          'For local businesses, assistants pull hours, phone, address and reviews from the Google Business profile.',
          'Claim the profile; fill hours, phone, website link, categories, services and photos; keep it in sync with the site.')
      : notRelevant('gbp', 'found', 'Google Business profile complete', 'high', siteType),
  );
  return out;
}

// ---------- 2. Readable ----------

function readableChecks({ pages, botProbes, browserProbe, httpProbe, rendered }) {
  const out = [];

  // Raw HTML vs rendered text
  const rows = pages.map((p) => {
    const rawWords = p.parsed?.words ?? 0;
    const renderedWords = p.rendered?.ok ? p.rendered.words : null;
    let status;
    if (!p.raw.ok) status = 'skip';
    else if (renderedWords == null) status = rawWords < 50 && p.parsed.emptyMount ? 'fail' : rawWords < 50 ? 'warn' : 'pass';
    else {
      const ratio = renderedWords ? rawWords / renderedWords : 1;
      status = (renderedWords >= 100 && ratio < 0.3) || (rawWords < 50 && renderedWords >= 100) ? 'fail' : renderedWords >= 100 && ratio < 0.7 ? 'warn' : 'pass';
    }
    return {
      page: shortUrl(p.url),
      rawWords,
      renderedWords,
      percentWithoutJs: renderedWords ? Math.min(100, Math.round((rawWords / renderedWords) * 100)) : null,
      emptyAppShell: p.parsed?.emptyMount ?? false,
      status,
    };
  });
  const rawStatus = combine(rows.map((r) => r.status));
  const worst = rows.filter((r) => r.status === 'fail' || r.status === 'warn').map((r) => `${r.page} (${r.percentWithoutJs ?? 0}% without JS)`);
  out.push(
    check('raw_content', 'readable', 'Content is in the HTML, not only after JavaScript', 'high', 'high', rawStatus,
      rawStatus === 'pass'
        ? `Agents that don't run JavaScript still get the content${rendered ? '' : ' (rendered comparison skipped: no browser)'}.`
        : `Most AI fetchers don't run JavaScript. These pages show little or no text without it: ${worst.join(', ')}.`,
      'Serve the content in the initial HTML: server-side rendering or static generation (Next.js, Nuxt, Astro), or a prerender service for an existing React/Vue SPA.',
      rows),
  );

  // Bot access
  const browserOk = !isBlocked(browserProbe);
  const probeRows = botProbes.map((b) => ({ bot: b.token, status: b.res.status, blocked: isBlocked(b.res), challenge: b.res.challenged, error: b.res.error || null }));
  const blockedBots = probeRows.filter((r) => r.blocked);
  let accessStatus = 'pass';
  let accessSummary = 'AI bots get the same page as a normal browser.';
  if (!browserOk) {
    accessStatus = 'fail';
    accessSummary = `Even a normal browser request fails (${browserProbe.error || 'HTTP ' + browserProbe.status}${browserProbe.challenged ? ', challenge page' : ''}). Every simple fetcher is shut out.`;
  } else if (blockedBots.length) {
    accessStatus = blockedBots.length === probeRows.length ? 'fail' : 'warn';
    accessSummary = `The server or firewall turns away ${blockedBots.map((b) => `${b.bot} (${b.error || 'HTTP ' + b.status}${b.challenge ? ', challenge' : ''})`).join(', ')}. Agents asked about this business get an error page.`;
  }
  out.push(
    check('bot_access', 'readable', 'No blocks or captchas for AI bots', 'high', 'low', accessStatus, accessSummary,
      'Allow verified AI search and browsing bots in the firewall or CDN (Cloudflare: Security > Bots, "verified bots" allow list; WordPress: security plugin bot rules). Keep blocking unknown scrapers if needed.',
      { browser: { status: browserProbe.status, challenge: browserProbe.challenged, error: browserProbe.error || null }, bots: probeRows }),
  );

  // HTTPS and redirects
  const home = pages[0].raw;
  const finalHttps = home.finalUrl.startsWith('https://');
  const httpRedirects = httpProbe ? httpProbe.finalUrl.startsWith('https://') : null;
  const httpsStatus = !finalHttps ? 'fail' : httpRedirects === false ? 'warn' : 'pass';
  out.push(
    check('https', 'readable', 'HTTPS with clean redirects', 'medium', 'low', httpsStatus,
      httpsStatus === 'pass' ? 'Site is on HTTPS and the http:// version redirects to it.' : !finalHttps ? 'The site does not end up on HTTPS. Many agents skip or distrust plain-HTTP pages.' : 'The http:// address does not redirect to HTTPS.',
      'Install a free TLS certificate (Let’s Encrypt or the host’s option) and redirect every http:// URL to https:// with a single 301.',
      { finalUrl: home.finalUrl, httpVersionEndsAt: httpProbe?.finalUrl ?? null }),
  );

  // Speed and weight
  const speedRows = pages.filter((p) => p.raw.ok).map((p) => {
    const htmlKb = Math.round(p.raw.bytes / 1024);
    const loadMs = p.rendered?.ok ? p.rendered.loadMs : null;
    const status = p.raw.ms > 8000 || (loadMs && loadMs > 15000) ? 'fail' : p.raw.ms > 3000 || htmlKb > 1500 || (loadMs && loadMs > 8000) ? 'warn' : 'pass';
    return { page: shortUrl(p.url), htmlKb, htmlMs: p.raw.ms, renderedLoadMs: loadMs, status };
  });
  const speedStatus = combine(speedRows.map((r) => r.status));
  out.push(
    check('speed', 'readable', 'Pages load fast enough for agents', 'medium', 'medium', speedStatus,
      speedStatus === 'pass' ? 'HTML arrives quickly and pages finish loading in reasonable time.' : 'Some pages are slow or heavy. Agent fetchers give up after a few seconds.',
      'Use caching or a CDN, compress images, remove unused scripts and plugins; aim for HTML in under 1 second and full load under 5 seconds.',
      speedRows),
  );

  // Text locked in images and PDFs
  const factPdf = /(menu|price|pricing|rate|tariff|brochure|catalog|catalogue|fees|timings)/i;
  const pdfs = [];
  const imageHeavy = [];
  for (const p of pages) {
    if (!p.parsed) continue;
    p.parsed.links.filter((l) => /\.pdf($|\?)/i.test(l.url) && (factPdf.test(l.url) || factPdf.test(l.text))).forEach((l) => pdfs.push(l.url));
    const words = p.rendered?.ok ? p.rendered.words : p.parsed.words;
    const imgs = p.parsed.images.length;
    const noAlt = p.parsed.images.filter((i) => i.alt == null || i.alt.trim() === '').length;
    if (imgs >= 5 && words < 150) imageHeavy.push({ page: shortUrl(p.url), images: imgs, imagesWithoutAlt: noAlt, words });
  }
  const mediaStatus = pdfs.length || imageHeavy.length ? 'warn' : 'pass';
  out.push(
    check('text_in_media', 'readable', 'Key info not locked in images or PDFs', 'medium', 'medium', mediaStatus,
      mediaStatus === 'pass' ? 'No signs of menus, prices or brochures that exist only as images or PDFs.' :
        [pdfs.length ? `Key info appears to live in PDFs: ${[...new Set(pdfs)].slice(0, 5).map(shortUrl).join(', ')}.` : '', imageHeavy.length ? `Pages that are mostly images with little text: ${imageHeavy.map((r) => r.page).join(', ')}.` : ''].filter(Boolean).join(' '),
      'Put menus, price lists, timings and services on the page as real text (a simple HTML table is fine). Keep the PDF as an extra download. Add alt text to images.',
      { pdfs: [...new Set(pdfs)], imageHeavy }),
  );
  return out;
}

// ---------- 3. Complete ----------

function completeChecks({ pages, llms, siteType, markdownProbe }) {
  const out = [];

  // Key facts: present at all, and early enough to survive truncation.
  const LIMIT = 6000; // tokens: a conservative slice many agents keep per page
  const facts = {};
  for (const p of pages) {
    const text = p.parsed?.text || '';
    for (const [k, v] of Object.entries(findFacts(text))) {
      if (!facts[k] || facts[k].atToken > v.atToken) facts[k] = { ...v, page: shortUrl(p.url), inRawHtml: true };
    }
    if (p.rendered?.ok) {
      for (const [k, v] of Object.entries(findFacts(p.rendered.text))) {
        if (!facts[k]) facts[k] = { ...v, page: shortUrl(p.url), inRawHtml: false };
      }
    }
  }
  const jsOnly = Object.entries(facts).filter(([, v]) => !v.inRawHtml).map(([k]) => k);
  const late = Object.entries(facts).filter(([, v]) => v.atToken > LIMIT).map(([k]) => k);
  const hasContact = !!(facts.phone || facts.email);
  const extras = [
    jsOnly.length ? `Only visible after JavaScript: ${jsOnly.join(', ')}.` : '',
    late.length ? `Appear only far down the page (past ~${LIMIT} tokens), where agents may cut off: ${late.join(', ')}.` : '',
  ];

  // Which facts matter depends on the kind of site.
  if (siteType === 'docs' || siteType === 'blog') {
    out.push(notRelevant('key_facts', 'complete', 'Key facts are on the page, near the top', 'high', siteType));
  } else {
    let factStatus;
    let lead;
    let fix;
    if (siteType === 'local') {
      const missing = ['phone', 'email', 'address', 'hours', 'price'].filter((k) => !facts[k]);
      factStatus = !hasContact ? 'fail' : missing.length >= 3 ? 'warn' : 'pass';
      lead = !hasContact ? 'No phone number or email found in the page text.' : missing.length ? `Not found as text: ${missing.join(', ')}.` : '';
      fix = 'Put phone, email, address, opening hours and starting prices as plain text on the homepage or contact page (footer is fine), not in images, maps or widgets.';
    } else if (siteType === 'store') {
      factStatus = !facts.price ? 'fail' : !hasContact ? 'warn' : 'pass';
      lead = [!facts.price ? 'No prices found as text, so agents can\'t compare or recommend products.' : '', !hasContact ? 'No support phone or email found.' : ''].filter(Boolean).join(' ');
      fix = 'Show prices as text next to each product (not only in images or after picking options), and put a support email or phone in the footer.';
    } else {
      factStatus = !hasContact && !facts.price ? 'warn' : 'pass';
      lead = !hasContact ? 'No contact email or phone found as text.' : '';
      fix = siteType === 'saas'
        ? 'Put a contact or support email on the site and show plan prices as text on the pricing page.'
        : 'Put a contact email or phone on the site as plain text.';
    }
    if (factStatus === 'pass' && (jsOnly.length || late.length)) factStatus = 'warn';
    out.push(
      check('key_facts', 'complete', 'Key facts are on the page, near the top', siteType === 'local' || siteType === 'store' ? 'high' : 'medium', 'low', factStatus,
        [lead, ...extras, factStatus === 'pass' ? 'Contact details and other key facts are in the page text where agents read them.' : ''].filter(Boolean).join(' '),
        fix, { facts }),
    );
  }

  // Content hidden behind clicks
  const hidden = pages.filter((p) => p.rendered?.ok && (p.rendered.loadMore.length || p.rendered.collapsed > 3))
    .map((p) => ({ page: shortUrl(p.url), loadMoreButtons: p.rendered.loadMore, collapsedSections: p.rendered.collapsed }));
  const anyRendered = pages.some((p) => p.rendered?.ok);
  out.push(
    check('hidden_content', 'complete', 'No content hidden behind "load more" or clicks', 'medium', 'medium',
      !anyRendered ? 'skip' : hidden.length ? 'warn' : 'pass',
      !anyRendered ? 'Needs a browser to check.' : hidden.length ? `Some content only appears after a click: ${hidden.map((h) => h.page).join(', ')}. Fetchers never click.` : 'No "load more" buttons or large collapsed sections found.',
      'Render the full list in the HTML (paginate with real links instead of "load more"), and keep accordion text in the HTML even when collapsed.',
      hidden),
  );

  // Headings
  const headRows = pages.filter((p) => p.parsed && p.raw.ok).map((p) => {
    const { h1, h2 } = p.parsed.headings;
    const status = h1.length === 0 ? 'fail' : h1.length > 1 || h2 === 0 ? 'warn' : 'pass';
    return { page: shortUrl(p.url), h1: h1.slice(0, 3), h1Count: h1.length, h2Count: h2, status };
  });
  const headStatus = combine(headRows.map((r) => r.status));
  out.push(
    check('headings', 'complete', 'Clear heading structure', 'low', 'low', headStatus,
      headStatus === 'pass' ? 'Each page has one main heading and sub-headings.' : 'Some pages have no main heading (h1), several h1s, or no sub-headings, so agents struggle to find sections.',
      'One h1 per page that says what the page is; h2s for each section (Services, Prices, Timings, Contact).',
      headRows),
  );

  // Structured data: which schema types help depends on the kind of site.
  const SCHEMA_BY_TYPE = {
    local: { re: /LocalBusiness|Organization|Restaurant|Store|MedicalBusiness|Dentist|Physician|Clinic|School|EducationalOrganization|Hotel|ProfessionalService|AutoRepair|BeautySalon|HealthClub|FoodEstablishment/i, want: 'LocalBusiness (or the specific type: Restaurant, Dentist, Store…) with name, address, phone, hours, geo and sameAs links; FAQPage for FAQs' },
    store: { re: /^(Product|Offer|AggregateOffer|ProductGroup)$|Organization|OnlineStore/i, want: 'Product with Offer (price, currency, availability) on product pages, Organization with contact details, BreadcrumbList for categories' },
    docs: { re: /TechArticle|Article|HowTo|BreadcrumbList|FAQPage|SoftwareSourceCode|APIReference/i, want: 'TechArticle (or Article) with headline and dateModified on each page, BreadcrumbList for the section path' },
    blog: { re: /Article|BlogPosting|NewsArticle|BreadcrumbList/i, want: 'Article or BlogPosting with headline, author, datePublished and dateModified on each post' },
    saas: { re: /SoftwareApplication|WebApplication|Organization|Product|Offer|FAQPage/i, want: 'Organization, SoftwareApplication (with offers for your plans) and FAQPage for pricing questions' },
    other: { re: /LocalBusiness|Organization|Product|Offer|Service|Article|FAQPage|Event|Corporation|Person/i, want: 'Organization (or the type that describes you) with name, logo, contact details and sameAs links' },
  };
  const want = SCHEMA_BY_TYPE[siteType] || SCHEMA_BY_TYPE.other;
  const types = [...new Set(pages.flatMap((p) => [...(p.parsed?.jsonLdTypes || []), ...(p.parsed?.microdataTypes || [])]))];
  const useful = types.filter((t) => want.re.test(t));
  const schemaStatus = useful.length ? 'pass' : types.length ? 'warn' : 'fail';
  out.push(
    check('schema', 'complete', 'Structured data (schema.org)', siteType === 'docs' || siteType === 'blog' ? 'medium' : 'high', 'low', schemaStatus,
      schemaStatus === 'pass' ? `Found useful schema types: ${useful.join(', ')}.` : types.length ? `Schema found (${types.join(', ')}), but none that describes what this site offers.` : 'No structured data found. Agents have to guess what the site offers from the text.',
      `Add JSON-LD: ${want.want}.`,
      { types }),
  );

  // Markdown copies: docs and blogs are read by agents as text, and Markdown is the cheapest form.
  if (markdownProbe) {
    const ok = markdownProbe.negotiated || !!markdownProbe.alternate;
    out.push(
      check('markdown', 'complete', 'Pages available as Markdown', 'low', 'low', ok ? 'pass' : 'warn',
        ok ? `Agents can get a Markdown copy of the pages${markdownProbe.negotiated ? ' by asking for text/markdown' : ' through a linked Markdown version'}.` : 'Agents can only get the HTML. A Markdown copy of each page uses far fewer tokens, so more of it fits in what an agent reads.',
        'Serve a Markdown version of each page: respond to "Accept: text/markdown" (Cloudflare and some hosts can do this for you), or publish page.md files and link them with <link rel="alternate" type="text/markdown">.',
        markdownProbe),
    );
  }

  // llms.txt
  const llmsOk = llms.status === 200 && !/text\/html/i.test(llms.contentType) && llms.body.trim().length > 20;
  out.push(
    check('llms_txt', 'complete', 'llms.txt file', siteType === 'docs' ? 'medium' : 'low', 'low', llmsOk ? 'pass' : 'fail',
      llmsOk ? `llms.txt found (${llms.body.length} characters).` : 'No /llms.txt. It is a short Markdown map of what the business does and which pages matter.',
      siteType === 'docs' ? 'Add /llms.txt: a title, a one-paragraph summary and links to the main guides and API reference, one line each (and /llms-full.txt with the full docs if you can).' : 'Add /llms.txt: a title, one-paragraph summary, and links to the key pages (services, prices, contact, booking) with one line each.',
      { status: llms.status }),
  );
  return out;
}

// ---------- 4. Usable ----------

function usableChecks({ pages, rendered }) {
  const out = [];
  const R = pages.filter((p) => p.rendered?.ok);
  if (!rendered || !R.length) {
    for (const [id, title, impact] of [
      ['labels', 'Buttons and links have names', 'high'],
      ['fake_buttons', 'No clickable divs posing as buttons', 'medium'],
      ['form_labels', 'Form fields are labelled', 'high'],
      ['overlays', 'No popups covering the page', 'medium'],
    ]) out.push(check(id, 'usable', title, impact, 'low', 'skip', 'Needs a browser to check (no Chrome found).'));
  } else {
    const labelRows = R.map((p) => ({
      page: shortUrl(p.url), controls: p.rendered.controlCount, unlabeled: p.rendered.unlabeledCount, examples: p.rendered.unlabeled.slice(0, 5),
      status: p.rendered.unlabeledCount === 0 ? 'pass' : p.rendered.unlabeledCount > 5 ? 'fail' : 'warn',
    }));
    const total = labelRows.reduce((a, r) => a + r.unlabeled, 0);
    out.push(
      check('labels', 'usable', 'Buttons and links have names', 'high', 'low', combine(labelRows.map((r) => r.status)),
        total ? `${total} buttons or links have no readable name (icon-only buttons, empty links). A browser agent sees them as "button" with no idea what they do.` : 'Every button and link has a readable name.',
        'Give icon buttons an aria-label ("Search", "Open menu", "Add to cart") and make sure every link has text or an image with alt text.',
        labelRows),
    );

    const fakeRows = R.map((p) => ({ page: shortUrl(p.url), count: p.rendered.fakeButtonCount, examples: p.rendered.fakeButtons.slice(0, 5), status: p.rendered.fakeButtonCount === 0 ? 'pass' : p.rendered.fakeButtonCount > 5 ? 'fail' : 'warn' }));
    const fakeTotal = fakeRows.reduce((a, r) => a + r.count, 0);
    out.push(
      check('fake_buttons', 'usable', 'No clickable divs posing as buttons', 'medium', 'medium', combine(fakeRows.map((r) => r.status)),
        fakeTotal ? `${fakeTotal} clickable elements are plain divs or spans. They don't appear as buttons to agents or screen readers.` : 'Clickable things are real buttons and links.',
        'Use <button> for actions and <a href> for navigation, or add role="button" and keyboard support to custom elements.',
        fakeRows),
    );

    const fieldRows = R.filter((p) => p.rendered.fields.length).map((p) => {
      const bad = p.rendered.fields.filter((f) => !f.labelled);
      const placeholderOnly = bad.filter((f) => f.placeholderOnly).length;
      return { page: shortUrl(p.url), fields: p.rendered.fields.length, unlabeled: bad.length, placeholderOnly, examples: bad.slice(0, 5).map((f) => f.field), status: bad.length === 0 ? 'pass' : bad.length === placeholderOnly ? 'warn' : 'fail' };
    });
    out.push(
      check('form_labels', 'usable', 'Form fields are labelled', 'high', 'low', fieldRows.length ? combine(fieldRows.map((r) => r.status)) : 'skip',
        !fieldRows.length ? 'No forms found on the scanned pages.' : fieldRows.some((r) => r.unlabeled) ? `${fieldRows.reduce((a, r) => a + r.unlabeled, 0)} form fields have no proper label${fieldRows.some((r) => r.placeholderOnly) ? ' (some rely on placeholder text only)' : ''}. Agents can't tell which box is the name, phone or date.` : 'All form fields have labels.',
        'Add a <label for="…"> (or aria-label) to every input: name, phone, email, date, message. Placeholders alone are not enough.',
        fieldRows),
    );

    const overlayRows = R.filter((p) => p.rendered.overlays.length).map((p) => ({ page: shortUrl(p.url), overlays: p.rendered.overlays }));
    out.push(
      check('overlays', 'usable', 'No popups covering the page', 'medium', 'low', overlayRows.length ? 'warn' : 'pass',
        overlayRows.length ? `Large popups or banners cover the page on load: ${overlayRows.map((r) => r.page).join(', ')}. Agents can get stuck behind them.` : 'No large popups or overlays on load.',
        'Delay promo popups or show them only after interaction; keep cookie banners small and easy to dismiss.',
        overlayRows),
    );
  }

  out.push(
    check('lighthouse', 'usable', 'Lighthouse accessibility and agentic browsing scores', 'medium', 'low', 'manual',
      'Run Lighthouse in Chrome DevTools (or `npx lighthouse <url> --view`) and note the Accessibility and Agentic Browsing scores.',
      'Fix the issues Lighthouse lists; aim for Accessibility 90+.'),
  );

  const tools = [...new Set(pages.flatMap((p) => [...(p.parsed?.declarativeTools || []), ...(p.rendered?.declarativeTools || [])]))];
  const imperative = pages.some((p) => p.parsed?.usesWebMcpImperative);
  const hasForms = R.some((p) => p.rendered.formCount > 0) || pages.some((p) => p.parsed && /<form/i.test(p.raw.body));
  out.push(
    check('webmcp', 'usable', 'WebMCP tools for key actions (early)', 'low', 'medium',
      tools.length || imperative ? 'pass' : hasForms ? 'warn' : 'skip',
      tools.length || imperative ? `WebMCP in use${tools.length ? `: ${tools.join(', ')}` : ' (JavaScript API)'}.` : hasForms ? 'Forms exist but none are exposed as WebMCP tools. Optional today, since WebMCP is still in Chrome origin trial.' : 'No forms to expose.',
      'Add toolname and tooldescription attributes to the booking, enquiry or search form so browser agents can call it directly.',
      { tools }),
  );
  return out;
}

// ---------- 5. Live AI test ----------

function liveChecks({ live, businessName, liveOptions, siteType }) {
  const VIS_FIX = siteType === 'local' ? VIS_FIX_LOCAL : VIS_FIX_ONLINE;
  const name = businessName;
  const manualVisibility = check('ai_visibility', 'live', 'Shows up when customers ask AI', 'high', 'medium', 'manual',
    'Ask ChatGPT, Perplexity and Gemini 5 questions a customer would ask (e.g. "best <service> in <area>", "<service> near <landmark> open on Sunday"). Record whether this site appears and which competitors do.',
    VIS_FIX,
    { prompts: ['best <service> in <area>', '<service> near <landmark> with prices', `what are the timings and phone number of ${name}?`] });
  const manualAccuracy = check('ai_accuracy', 'live', 'AI gets the facts right', 'high', 'low', 'manual',
    `Ask each assistant "${name}: timings, phone number, address and price range?" and compare with the real details.`,
    ACC_FIX);

  const accuracyRelevant = siteType === 'local' || siteType === 'store';
  if (!live) return [manualVisibility, accuracyRelevant ? manualAccuracy : notRelevant('ai_accuracy', 'live', 'AI gets the facts right', 'high', siteType)];
  if (!live.providers.length) {
    const note = ` (Live test skipped: no API keys set. Set ${live.missingKeys.join(', ')}.)`;
    return [{ ...manualVisibility, summary: manualVisibility.summary + note }, { ...manualAccuracy, summary: manualAccuracy.summary + note }];
  }

  const s = live.summary;
  const providers = live.providers.map((p) => p.name).join(', ');
  const competitors = s.competitors.slice(0, 5).map((c) => c.domain).join(', ');

  // Visibility: generic customer questions if we have them, otherwise the brand question.
  let visStatus;
  let visSummary;
  if (s.visibilityAsked) {
    visStatus = s.shownRate >= 0.5 ? 'pass' : s.visibilityShown > 0 ? 'warn' : 'fail';
    visSummary = `Shown in ${s.visibilityShown} of ${s.visibilityAsked} answers to customer questions (${providers}).` +
      (competitors ? ` Sources the assistants cited instead: ${competitors}.` : '');
  } else if (s.brandAsked) {
    visStatus = s.brandKnown === s.brandAsked ? 'pass' : s.brandKnown ? 'warn' : 'fail';
    visSummary = `When asked about ${name} by name, ${s.brandKnown} of ${s.brandAsked} assistants found it. Say what the site offers to also test real customer questions.`;
  } else {
    visStatus = 'skip';
    visSummary = 'All live queries failed; see the errors in the JSON.';
  }
  if (s.brandAsked && s.visibilityAsked) visSummary += ` Asked by name, ${s.brandKnown} of ${s.brandAsked} assistants knew the business.`;

  let accStatus = 'skip';
  let accSummary = siteType === 'local' || siteType === 'store' ? 'Fact question failed for every assistant.' : `Not checked for ${TYPE_LABEL[siteType] || 'this kind of site'}: there's no phone number or address to compare.`;
  if (s.factsAsked) {
    const notGiven = s.factsAsked - s.factsCorrect - s.factsWrong;
    accStatus = s.factsWrong ? 'fail' : s.factsCorrect === s.factsAsked ? 'pass' : 'warn';
    accSummary = `Asked for phone, address and hours: ${s.factsCorrect} gave matching details, ${s.factsWrong} gave a wrong phone or pincode, ${notGiven} didn't give them.`;
  }
  const runs = live.runs.map((r) => ({ provider: r.providerName, kind: r.kind, query: r.query, shown: r.siteCited || r.nameMentioned || false, cited: r.siteCited || false, facts: r.facts, error: r.error }));

  return [
    check('ai_visibility', 'live', 'Shows up when customers ask AI', 'high', 'medium', visStatus, visSummary, VIS_FIX, { competitors: s.competitors, runs, service: liveOptions?.service, area: liveOptions?.area }),
    check('ai_accuracy', 'live', 'AI gets the facts right', 'high', 'low', accStatus, accSummary, ACC_FIX, { runs: runs.filter((r) => r.kind === 'facts') }),
  ];
}

const VIS_FIX_LOCAL = 'Fix the failed checks above, then build citations: complete the Google Business profile and get listed and reviewed on the directories the assistants cite (Justdial, Practo, Zomato, Sulekha, local news).';
const VIS_FIX_ONLINE = 'Fix the failed checks above, then get mentioned on the sites the assistants cite instead: comparison and review sites, community forums (Reddit, Stack Overflow), GitHub and industry publications.';
const ACC_FIX = 'Wrong or missing facts usually trace back to the key-facts and schema checks (and, for local businesses, the Google Business profile). Make the details identical everywhere they appear.';
