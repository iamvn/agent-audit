// Works out what kind of site this is, so the audit only applies checks that make sense:
// a docs site doesn't need a phone number, a local shop doesn't need code samples.

export const SITE_TYPES = {
  local: { label: 'Local business', examples: 'clinic, restaurant, shop, salon, coaching centre' },
  store: { label: 'Online store', examples: 'products with prices and a cart' },
  docs: { label: 'Documentation', examples: 'developer docs, help centre, API reference' },
  blog: { label: 'Blog or news', examples: 'articles, posts, news' },
  saas: { label: 'Software or SaaS', examples: 'app or service with sign-up and pricing plans' },
  other: { label: 'Other', examples: 'anything else' },
};

const LOCAL_SCHEMA = /LocalBusiness|Restaurant|Store|Dentist|Physician|MedicalBusiness|MedicalClinic|Hospital|Pharmacy|Hotel|LodgingBusiness|BeautySalon|HairSalon|HealthClub|AutoRepair|ProfessionalService|FoodEstablishment|CafeOrCoffeeShop|Bakery|EducationalOrganization|School|RealEstateAgent|LegalService|HomeAndConstructionBusiness/i;
const LOCAL_WORDS = /\b(sweets|mithai|restaurant|hotel|resort|dhaba|caf[eé]|bakery|clinic|dental|dentist|hospital|pharmacy|chemist|salon|spa|parlour|gym|fitness centre|academy|coaching|classes|tuition|school|caterers?|tailors?|boutique|jewell?ers?|opticians?|garage|car service|pet shop|kirana|supermarket|showroom|travels|tours and travels)\b/i;
const STORE_SCHEMA = /^(Product|Offer|AggregateOffer|ProductGroup|ItemList)$/i;
const DOCS_SCHEMA = /TechArticle|APIReference|SoftwareSourceCode|HowTo/i;
const BLOG_SCHEMA = /^(Article|BlogPosting|NewsArticle|Blog|Report|OpinionNewsArticle)$/i;
const SAAS_SCHEMA = /SoftwareApplication|WebApplication|MobileApplication/i;

/**
 * @param {{host: string, pages: Array<{url, raw, parsed, rendered}>}} input
 * @returns {{type: string, label: string, confidence: 'high'|'medium'|'low', scores: object, reasons: object}}
 */
export function classifySite({ host, pages }) {
  const scores = { local: 0, store: 0, docs: 0, blog: 0, saas: 0 };
  const reasons = { local: [], store: [], docs: [], blog: [], saas: [] };
  const add = (type, points, why) => {
    scores[type] += points;
    reasons[type].push(why);
  };

  const parsed = pages.map((p) => p.parsed).filter(Boolean);
  const types = parsed.flatMap((p) => [...p.jsonLdTypes, ...p.microdataTypes]);
  const paths = pages.map((p) => safePath(p.url));
  const text = pages.map((p) => (p.rendered?.ok ? p.rendered.text : p.parsed?.text || '')).join('\n').slice(0, 200000);
  const html = pages.map((p) => p.raw?.body || '').join('\n').slice(0, 2_000_000);
  const linkText = parsed.flatMap((p) => p.signals?.linkTexts || []).join(' | ');
  const sig = (k) => parsed.reduce((a, p) => a + (Number(p.signals?.[k]) || 0), 0);

  // Documentation
  if (/^(docs|developer|developers|dev|api|learn|help|support|kb|wiki)\./i.test(host)) add('docs', 3, `address starts with "${host.split('.')[0]}."`);
  const docPaths = paths.filter((p) => /\/(docs?|documentation|reference|api|guides?|tutorials?|manual|handbook|kb|knowledge-base|help-center)(\/|$)/i.test(p)).length;
  if (docPaths) add('docs', Math.min(3, docPaths + 1), 'pages under /docs, /reference or /guide');
  if (sig('codeBlocks') >= 3) add('docs', 2, 'code samples on the pages');
  if (types.some((t) => DOCS_SCHEMA.test(t))) add('docs', 3, 'TechArticle or HowTo schema');
  if (/\b(npm install|pip install|API reference|SDK|parameters|returns|example request|getting started)\b/i.test(text)) add('docs', 1, 'developer wording (API, SDK, install)');

  // Blog or news
  if (types.some((t) => BLOG_SCHEMA.test(t))) add('blog', 3, 'Article or BlogPosting schema');
  if (paths.some((p) => /\/(blog|news|posts?|articles?|stories|magazine)(\/|$)|\/20\d\d\/\d\d\//i.test(p))) add('blog', 2, 'pages under /blog or /news');
  if (sig('timeTags') >= 2 && parsed.some((p) => p.signals?.authorMeta)) add('blog', 2, 'dates and authors on posts');
  if (sig('articles') >= 3) add('blog', 1, 'several <article> blocks');

  // Online store
  if (types.some((t) => STORE_SCHEMA.test(t))) add('store', 3, 'Product or Offer schema');
  if (/\b(add to (cart|bag|basket)|buy now|checkout|view cart)\b/i.test(text + ' ' + linkText)) add('store', 3, '"add to cart" or "checkout"');
  if (/cdn\.shopify\.com|woocommerce|Shopify\.theme|bigcommerce|magento/i.test(html)) add('store', 3, 'Shopify, WooCommerce or similar');
  const prices = (text.match(/(?:₹|rs\.?\s?|inr\s?|\$|€|£)\s?\d[\d,]*/gi) || []).length;
  if (prices >= 6) add('store', 2, `${prices} prices on the pages`);

  // Local business
  if (types.some((t) => LOCAL_SCHEMA.test(t))) add('local', 4, 'LocalBusiness schema');
  if (sig('telLinks') || /(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b|\b0\d{2,4}[\s-]?\d{3,4}[\s-]?\d{4}\b/.test(text)) add('local', 2, 'a phone number');
  if (/\b[1-9]\d{5}\b/.test(text) && /\b(road|rd\.|nagar|street|lane|sector|colony|marg|chowk|near)\b/i.test(text)) add('local', 2, 'a street address');
  if (/\b(opening hours|timings|open (today|now|daily)|mon(day)?\s?(-|–|to)\s?(sat|sun|fri))/i.test(text)) add('local', 1, 'opening hours');
  if (parsed.some((p) => p.signals?.mapsEmbed)) add('local', 2, 'a Google Maps link or map');
  if (/\b(book (an )?appointment|visit us|get directions|walk-?in|call now|our clinic|our store|our restaurant|enquire now|enquiry|room tariff|book a table|reservations?)\b/i.test(text)) add('local', 1, '"book appointment", "enquiry" or "visit us"');
  // What the business is, from the title, main heading or opening text.
  const headline = parsed.slice(0, 2).map((p) => `${p.title} ${p.headings.h1.join(' ')} ${p.text.slice(0, 300)}`).join(' ');
  if (LOCAL_WORDS.test(headline)) add('local', 2, `"${headline.match(LOCAL_WORDS)[0].toLowerCase()}" in the title or heading`);

  // Software or SaaS
  if (types.some((t) => SAAS_SCHEMA.test(t))) add('saas', 3, 'SoftwareApplication schema');
  if (/\b(pricing|plans)\b/.test(linkText)) add('saas', 2, 'a pricing page');
  if (/\b(sign ?up|get started|start (your )?free trial|free trial|log ?in|sign in|book a demo|request a demo)\b/.test(linkText)) add('saas', 2, 'sign-up or log-in links');
  if (/\b(integrations?|dashboard|workspace|per (user|seat|month)|\/mo\b|SOC ?2)\b/i.test(text)) add('saas', 1, 'software wording (integrations, per month)');

  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [top, topScore] = ranked[0];
  const second = ranked[1][1];
  if (topScore < 3) return result('other', 'low', scores, reasons);
  const confidence = topScore >= 6 && topScore - second >= 3 ? 'high' : topScore - second >= 2 ? 'medium' : 'low';
  return result(top, confidence, scores, reasons);
}

function result(type, confidence, scores, reasons) {
  return { type, label: SITE_TYPES[type].label, confidence, scores, reasons: reasons[type] || [] };
}

function safePath(u) {
  try {
    return new URL(u).pathname.toLowerCase();
  } catch {
    return '';
  }
}

/** For a type someone chose by hand. */
export function manualType(type) {
  return { type, label: SITE_TYPES[type].label, confidence: 'set by hand', scores: null, reasons: [] };
}
