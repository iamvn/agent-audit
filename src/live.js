// Live AI test: ask real assistants (through their APIs, with web search on) the questions a
// customer would ask, then check whether this site is cited or named, who is cited instead,
// and whether the facts they give match the site.
//
// API keys come from the environment; providers without a key are skipped:
//   OPENAI_API_KEY, PERPLEXITY_API_KEY, GEMINI_API_KEY, ANTHROPIC_API_KEY
// Models can be overridden with OPENAI_MODEL, PERPLEXITY_EFFORT, GEMINI_MODEL, ANTHROPIC_MODEL.

const TIMEOUT_MS = 90000;

export const PROVIDERS = [
  {
    id: 'openai',
    name: 'ChatGPT (OpenAI)',
    env: 'OPENAI_API_KEY',
    async ask(q, key, loc) {
      const body = {
        model: process.env.OPENAI_MODEL || 'gpt-6.3-astra',
        input: q,
        tools: [{ type: 'web_search', user_location: { type: 'approximate', country: loc.country, city: loc.city, region: loc.region, timezone: loc.timezone } }],
        include: ['web_search_call.action.sources'],
      };
      return post('https://api.openai.com/v1/responses', body, { authorization: `Bearer ${key}` });
    },
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    env: 'PERPLEXITY_API_KEY',
    async ask(q, key, loc) {
      const body = {
        effort: process.env.PERPLEXITY_EFFORT || 'fast',
        input: q,
        tools: [{ type: 'web_search', max_results: 10, user_location: { city: loc.city, region: loc.region, country: loc.country } }],
      };
      return post('https://api.perplexity.ai/v1/agent', body, { authorization: `Bearer ${key}` });
    },
  },
  {
    id: 'gemini',
    name: 'Gemini (Google)',
    env: 'GEMINI_API_KEY',
    async ask(q, key, loc) {
      const body = {
        model: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
        input: `${q}\n\n(The user is in ${[loc.city, loc.region, 'India'].filter(Boolean).join(', ')}.)`,
        tools: [{ type: 'google_search' }],
      };
      return post('https://generativelanguage.googleapis.com/v1beta/interactions', body, { 'x-goog-api-key': key });
    },
  },
  {
    id: 'claude',
    name: 'Claude (Anthropic)',
    env: 'ANTHROPIC_API_KEY',
    async ask(q, key, loc) {
      const body = {
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
        max_tokens: 1500,
        messages: [{ role: 'user', content: q }],
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5, user_location: { type: 'approximate', city: loc.city, region: loc.region, country: loc.country, timezone: loc.timezone } }],
      };
      return post('https://api.anthropic.com/v1/messages', body, { 'x-api-key': key, 'anthropic-version': '2023-06-01' });
    },
  },
];

async function post(url, body, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) {
      const msg = json?.error?.message || json?.message || text.slice(0, 200);
      throw new Error(`HTTP ${res.status}: ${msg}`);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pull the answer text, cited URLs and all URLs seen from any of the four response formats.
 * Walks the JSON generically so small API changes don't break it.
 */
export function parseResponse(json) {
  const texts = [];
  const cited = [];
  const seen = [];
  const walk = (node, inCitation) => {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, inCitation));
    if (!node || typeof node !== 'object') return;
    // Answer text: OpenAI/Perplexity "output_text", Claude/Gemini "text" blocks. Skip tool inputs and search snippets.
    if (typeof node.text === 'string' && (node.type === 'output_text' || node.type === 'text') && !inCitation) texts.push(node.text);
    if (typeof node.url === 'string' && /^https?:\/\//.test(node.url)) {
      const src = { url: node.url, title: typeof node.title === 'string' ? node.title : '' };
      (inCitation ? cited : seen).push(src);
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'text' || k === 'url') continue;
      walk(v, inCitation || k === 'annotations' || k === 'citations');
    }
  };
  walk(json, false);
  // Legacy Sonar shape: citations as plain URL strings.
  if (Array.isArray(json?.citations)) json.citations.filter((c) => typeof c === 'string').forEach((url) => cited.push({ url, title: '' }));
  return { text: texts.join('\n').trim(), cited: dedupe(cited), seen: dedupe([...cited, ...seen]) };
}

const dedupe = (list) => [...new Map(list.map((s) => [s.url, s])).values()];

/** Domain of a source. Gemini may return Google redirect links whose title is the real domain. */
export function sourceDomain(src) {
  try {
    const host = new URL(src.url).hostname.replace(/^www\./, '');
    if (/vertexaisearch\.cloud\.google\.com|grounding-api-redirect/.test(src.url) && /^[\w.-]+\.[a-z]{2,}$/i.test(src.title || '')) return src.title.replace(/^www\./, '').toLowerCase();
    return host.toLowerCase();
  } catch {
    return '';
  }
}

const sameSite = (domain, host) => domain === host || domain.endsWith(`.${host}`);

/** Build the questions to ask. Questions depend on the kind of site. */
export function buildQueries({ name, service, area, queries = [], siteType = 'local' }) {
  const visibility = [...queries];
  const where = area ? ` in ${area}` : '';
  if (service) {
    if (siteType === 'local') {
      const place = area || 'my area';
      visibility.push(
        `What is the best ${service} in ${place}?`,
        `Recommend a good ${service} near ${place}, with prices if you can find them.`,
        `Which ${service} in ${place} is open on Sunday? Give me a phone number.`,
      );
    } else if (siteType === 'store') {
      visibility.push(`Where can I buy ${service} online${where}?`, `Recommend the best ${service} to buy${where}, with prices.`, `Which online shops sell good ${service}${where}?`);
    } else if (siteType === 'docs') {
      visibility.push(`How do I get started with ${service}?`, `Where is the official documentation for ${service}?`, `Show me an example of using ${service}.`);
    } else if (siteType === 'blog') {
      visibility.push(`What are the best articles about ${service}?`, `Explain ${service} and link to good sources.`, `What's the latest news on ${service}?`);
    } else {
      visibility.push(`What is the best ${service}${where}?`, `Compare the top ${service} options${where}, with pricing.`, `Which ${service} would you recommend for a small team${where}?`);
    }
  }
  const brand = `Tell me about ${name}${where}. Is it any good?`;
  // Fact-checking compares phone numbers and pincodes, which only local businesses and stores publish.
  const facts = siteType === 'local' ? `What are the phone number, full address and opening hours of ${name}${where}?`
    : siteType === 'store' ? `What is the customer support phone number or email of ${name}, and where are they based?`
    : null;
  return { visibility: [...new Set(visibility)], brand, facts };
}

function digits(s) {
  return String(s || '').replace(/\D/g, '');
}

/** Phone numbers in a text, normalised to their last 10 digits (Indian numbers). */
function phonesIn(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/(?:\+?\d[\d\s().-]{8,}\d)/g)) {
    const d = digits(m[0]);
    if (d.length >= 10 && d.length <= 13) out.add(d.slice(-10));
  }
  return out;
}

/** Compare the facts an assistant gave with the ones on the site. */
export function compareFacts(answer, siteFacts) {
  const result = {};
  const sitePhones = siteFacts.phones.map((p) => digits(p).slice(-10)).filter((p) => p.length === 10);
  if (sitePhones.length) {
    const given = phonesIn(answer);
    if (!given.size) result.phone = 'not given';
    else result.phone = [...given].some((g) => sitePhones.includes(g)) ? 'correct' : 'wrong';
  }
  if (siteFacts.pincode) {
    const pins = String(answer).match(/\b\d{6}\b/g) || [];
    result.pincode = !pins.length ? 'not given' : pins.includes(siteFacts.pincode) ? 'correct' : 'wrong';
  }
  return result;
}

const UNKNOWN_RE = /don'?t have (any )?(specific |reliable )?information|couldn'?t find|could not find|unable to (find|locate)|no (reliable |specific )?information|not able to find|wasn'?t able to find|no results/i;

/** Phones and pincode from the site's own text, to check assistants' answers against. */
export function extractSiteFacts(texts) {
  const all = texts.join('\n');
  const pin = all.match(/\b[1-9]\d{5}\b/);
  return { phones: [...phonesIn(all)], pincode: pin ? pin[0] : null };
}

/**
 * Run the live test.
 * @returns {Promise<{providers, queries, runs, summary}>}
 */
export async function runLiveTest({ host, name, siteFacts, service, area, queries, siteType = 'local', location = {}, log = () => {} }) {
  const loc = { country: 'IN', timezone: 'Asia/Kolkata', ...location };
  if (!area) delete loc.city;
  if (!loc.city && area) loc.city = area.split(',').map((s) => s.trim()).filter(Boolean).pop();
  const active = PROVIDERS.filter((p) => process.env[p.env]);
  const q = buildQueries({ name, service, area, queries, siteType });
  const plan = [
    ...q.visibility.map((text) => ({ kind: 'visibility', text })),
    { kind: 'brand', text: q.brand },
    ...(q.facts ? [{ kind: 'facts', text: q.facts }] : []),
  ];

  const runs = [];
  await Promise.all(
    active.map(async (p) => {
      for (const item of plan) {
        log(`${p.name}: ${item.text}`);
        const started = Date.now();
        try {
          const json = await p.ask(item.text, process.env[p.env], loc);
          const { text, cited, seen } = parseResponse(json);
          const citedDomains = [...new Set(cited.map(sourceDomain).filter(Boolean))];
          const seenDomains = [...new Set(seen.map(sourceDomain).filter(Boolean))];
          const nameRe = name && name.length > 3 ? new RegExp(escapeRe(name), 'i') : null;
          runs.push({
            provider: p.id,
            providerName: p.name,
            kind: item.kind,
            query: item.text,
            ms: Date.now() - started,
            siteCited: citedDomains.some((d) => sameSite(d, host)),
            siteSeen: seenDomains.some((d) => sameSite(d, host)),
            nameMentioned: (nameRe && nameRe.test(text)) || new RegExp(escapeRe(host), 'i').test(text),
            saysUnknown: UNKNOWN_RE.test(text),
            citedDomains,
            answer: text.slice(0, 1500),
            facts: item.kind === 'facts' ? compareFacts(text, siteFacts) : undefined,
          });
        } catch (err) {
          runs.push({ provider: p.id, providerName: p.name, kind: item.kind, query: item.text, error: err.name === 'AbortError' ? 'timed out' : err.message });
        }
      }
    }),
  );

  return { providers: active.map((p) => ({ id: p.id, name: p.name })), missingKeys: PROVIDERS.filter((p) => !process.env[p.env]).map((p) => p.env), queries: plan, runs, summary: summarise(runs, host) };
}

function summarise(runs, host) {
  const ok = runs.filter((r) => !r.error);
  const vis = ok.filter((r) => r.kind === 'visibility');
  const shown = vis.filter((r) => r.siteCited || r.nameMentioned);
  const competitorCounts = {};
  for (const r of vis) for (const d of r.citedDomains) if (!sameSite(d, host)) competitorCounts[d] = (competitorCounts[d] || 0) + 1;
  const competitors = Object.entries(competitorCounts).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([domain, count]) => ({ domain, count }));

  const factRuns = ok.filter((r) => r.kind === 'facts');
  const wrong = factRuns.filter((r) => Object.values(r.facts || {}).includes('wrong'));
  const correct = factRuns.filter((r) => r.facts && Object.values(r.facts).includes('correct') && !Object.values(r.facts).includes('wrong'));
  const brand = ok.filter((r) => r.kind === 'brand');

  return {
    visibilityAsked: vis.length,
    visibilityShown: shown.length,
    shownRate: vis.length ? shown.length / vis.length : null,
    // The brand question contains the name, so a mention alone isn't enough there.
    brandKnown: brand.filter((r) => r.siteCited || (r.nameMentioned && !r.saysUnknown)).length,
    brandAsked: brand.length,
    factsAsked: factRuns.length,
    factsCorrect: correct.length,
    factsWrong: wrong.length,
    competitors,
    errors: runs.filter((r) => r.error).length,
  };
}

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
