// User agents and robots.txt tokens for the AI agents we test against.
// kind: "search" = builds the index agents answer from, "user" = fetches a page live
// when a person asks, "training" = collects data for model training (blocking it is a
// business choice, not an error).

export const AI_BOTS = [
  {
    token: 'OAI-SearchBot',
    kind: 'search',
    owner: 'OpenAI (ChatGPT search)',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)',
  },
  {
    token: 'ChatGPT-User',
    kind: 'user',
    owner: 'OpenAI (ChatGPT browsing)',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
  },
  {
    token: 'GPTBot',
    kind: 'training',
    owner: 'OpenAI (training)',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.1; +https://openai.com/gptbot)',
  },
  {
    token: 'Claude-SearchBot',
    kind: 'search',
    owner: 'Anthropic (Claude search)',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)',
  },
  {
    token: 'Claude-User',
    kind: 'user',
    owner: 'Anthropic (Claude browsing)',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)',
  },
  {
    token: 'ClaudeBot',
    kind: 'training',
    owner: 'Anthropic (training)',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  },
  {
    token: 'PerplexityBot',
    kind: 'search',
    owner: 'Perplexity (search)',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  },
  {
    token: 'Perplexity-User',
    kind: 'user',
    owner: 'Perplexity (browsing)',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)',
  },
  {
    token: 'Bingbot',
    kind: 'search',
    owner: 'Microsoft Bing (used by ChatGPT and Copilot)',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/131.0.0.0 Safari/537.36',
  },
  {
    token: 'Googlebot',
    kind: 'search',
    owner: 'Google Search (used by Gemini)',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/131.0.0.0 Safari/537.36',
  },
  {
    token: 'Google-Extended',
    kind: 'training',
    owner: 'Google (Gemini training)',
    ua: null, // robots.txt token only, never sent as a user agent
  },
];

export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Bots we actually send requests as when testing for blocks (one per company keeps it fast).
export const PROBE_BOTS = ['OAI-SearchBot', 'ChatGPT-User', 'Claude-User', 'PerplexityBot'];

// Pages most likely to hold the facts an agent needs.
export const PRIORITY_PATH_WORDS = [
  'contact', 'about', 'menu', 'price', 'pricing', 'rates', 'services', 'service',
  'product', 'products', 'shop', 'store', 'collections', 'book', 'booking',
  'appointment', 'faq', 'location', 'timings', 'hours',
];

export const CHALLENGE_MARKERS = [
  'cf-challenge', 'challenge-platform', 'cf_chl_', 'Just a moment...', 'Attention Required! | Cloudflare',
  'g-recaptcha', 'h-captcha', 'hcaptcha.com', 'px-captcha', '_Incapsula_Resource', 'Access Denied</title>',
  'Request unsuccessful. Incapsula', 'datadome', 'Pardon Our Interruption',
];

export const IMPACT = { high: 3, medium: 2, low: 1 };

export const CATEGORIES = [
  { id: 'found', name: 'Found', question: 'Can agents find the site in search?' },
  { id: 'readable', name: 'Readable', question: 'Can agents fetch and read the pages?' },
  { id: 'complete', name: 'Complete', question: 'Do agents get the key facts, in full?' },
  { id: 'usable', name: 'Usable', question: 'Can browser agents use buttons and forms?' },
  { id: 'live', name: 'Live AI test', question: 'Do real assistants show and describe the site correctly?' },
];
