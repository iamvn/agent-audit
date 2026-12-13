# agent-audit

Checks how well a website works for AI agents (ChatGPT, Claude, Gemini, Perplexity) and writes a one-page report with a score and the top 5 fixes.

This is week 1 of the audit service: a command-line scanner you run on prospect sites. The same `audit()` function will later power the hosted "free scan" website.

## Setup

Requires Node 20+ and Google Chrome (or Edge) installed.

```bash
npm install
```

The browser checks use your installed Chrome. To use a different browser, set `CHROME_PATH=/path/to/chrome`. Without a browser, add `--no-render`; it's faster, but the scanner then skips the usability checks and the JavaScript comparison.

## Website

```bash
npm start            # http://localhost:3000
```

Type a site into the address bar and press **Run audit**. The page shows each step as it runs, then the full report in place, with buttons to save it as a PDF, open it on its own page, or download the data.

**Also ask the AI assistants** is off by default. When you turn it on, two fields appear: what the business does and where it is. The live AI test then runs as well. The switch is greyed out until the server has at least one AI API key.

Set these when you start the server:

| Variable | What it does |
| --- | --- |
| `PORT` | Port (default 3000) |
| `OPENAI_API_KEY`, `PERPLEXITY_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` | Turns on the live AI test for those assistants |
| `REPORT_BRAND`, `REPORT_CONTACT` | Name and contact line on every report |
| `MAX_CONCURRENT_SCANS` | Scans run at once (default 2); extra scans wait in line |
| `SCANS_PER_HOUR` | Limit per visitor IP (default 30) |
| `ALLOW_PRIVATE_URLS=1` | Allows localhost and private-network addresses. For testing only: on a public server, this lets anyone point the scanner at your internal network |

Reports aren't stored on the server: each one is sent straight to the browser. Saving reports in Supabase, with a shareable link, is the next step.

**Hosting on Vercel:** the project deploys as a container (Vercel's Container runtime, in beta on all plans), using the `Dockerfile`; `vercel.json` selects that preset. Each scan runs inside a single request that streams its progress and the finished report, so it works when Vercel runs several copies of the app. Limits on the Hobby plan: 5 minutes per scan and 2 GB of memory.

```bash
npx vercel login          # once
npx vercel deploy --prod  # from this folder
```

Add AI keys or report branding with `npx vercel env add OPENAI_API_KEY production` (and so on), then deploy again. The Hobby plan is for non-commercial use, so move to Pro before charging customers.

It also runs on Railway, Render or Fly.io with the same Dockerfile.

## Command line

```bash
# one site
node bin/agent-audit.js smilecare.example.com

# many sites, one per line, plus a summary.csv for your outreach sheet
node bin/agent-audit.js --file sites.txt --pages 5 --out reports

# your name and number on the report footer
# set the site type yourself
node bin/agent-audit.js developer.chrome.com/docs --type docs

node bin/agent-audit.js example.com --brand "Vinay Bharti · Agent-readiness audit" --contact "WhatsApp +91 9xxxx xxxxx"
```

### Live AI test

Asks real assistants, through their APIs with web search turned on, the questions a customer would ask. It then records whether the site is cited or named, which sites get cited instead, and whether the phone number and pincode they give match the site.

```bash
export OPENAI_API_KEY=...        # any of these; missing ones are skipped
export PERPLEXITY_API_KEY=...
export GEMINI_API_KEY=...
export ANTHROPIC_API_KEY=...

node bin/agent-audit.js smilecare.example.com --live --service "dental clinic" --area "Baner, Pune"
node bin/agent-audit.js example.com --live --area "Pune" --query "where can I buy kaju katli near FC Road?"
```

Questions asked per assistant: 3 generic customer questions built from `--service` and `--area` (plus any `--query`), one about the business by name, and one asking for its phone, address and hours. With all 4 keys that's 20 API calls per site. Check each provider's pricing, since web search is usually billed per search on top of tokens.

Models can be changed with `OPENAI_MODEL`, `PERPLEXITY_EFFORT`, `GEMINI_MODEL` and `ANTHROPIC_MODEL`. API answers can differ a little from the ChatGPT, Gemini and Perplexity apps, and they change from day to day, so the report shows the date.

The business name comes from the site's schema or `og:site_name`, otherwise from the page title. Use `--name` if it guesses wrong.

Each site produces `reports/<host>.html` (open it in a browser, or use Print → Save as PDF to send it) and `reports/<host>.json` (the raw results).

| Option | Default | What it does |
| --- | --- | --- |
| `-p, --pages` | 5 | Pages per site: the homepage plus the most useful pages from the sitemap (contact, services, prices, menu, booking…) |
| `-o, --out` | `reports` | Output folder |
| `-f, --file` | | Text file with one URL per line (`#` for comments) |
| `--no-render` | off | Skip headless Chrome |
| `--brand`, `--contact` | | Text shown on the report |
| `--json` | off | Print the JSON to stdout |

## What it checks

23 checks in 5 categories. Each one passes, fails, warns ("needs work"), or is marked "to check by hand".

| Category | Automated checks | Manual checks |
| --- | --- | --- |
| **Found** | robots.txt rules for 11 AI and search bots (training-only bots are reported but not penalised), noindex, sitemap, page titles and descriptions | Indexed in Google and Bing (links are generated), Google Business profile |
| **Readable** | Words in raw HTML vs the rendered page (catches client-only React/Vue apps), blocks and captchas when fetched as OAI-SearchBot, ChatGPT-User, Claude-User and PerplexityBot, HTTPS and redirects, speed and page weight, menus or prices stuck in PDFs and images | |
| **Complete** | Phone, email, address, hours and prices found as text, and how far down the page they sit (in tokens), "load more" buttons and collapsed content, h1/h2 structure, schema.org JSON-LD and microdata, llms.txt | |
| **Usable** | Buttons and links with no readable name, clickable divs posing as buttons, unlabeled form fields, popups covering the page, WebMCP forms | Lighthouse accessibility and agentic browsing scores |
| **Live AI test** | With `--live`: shown or cited for customer questions in ChatGPT, Perplexity, Gemini and Claude, competitors cited instead, phone and pincode accuracy | Without `--live` or API keys, the same questions to ask by hand |

**Site types.** The audit first works out what kind of site it is: local business, online store, documentation, blog or news, software/SaaS, or other. It decides from schema, page addresses (`/docs`, `/blog`), code samples, prices, "add to cart" and sign-up links, phone numbers and addresses, and business words in the title. Checks that don't fit the type are skipped:

| Type | What changes |
| --- | --- |
| Local business | Everything above, plus the Google Business profile and a phone and address check against the assistants' answers |
| Online store | Prices must be on the page as text; schema should be Product/Offer; the fact check asks for support contact |
| Documentation | No phone, address or Google Business checks; llms.txt counts more; adds a "pages available as Markdown" check |
| Blog or news | Like documentation, with Article/BlogPosting schema |
| Software or SaaS, Other | Contact details are a soft check only; no fact check |

Set the type yourself with `--type local|store|docs|blog|saas|other` on the command line, or with the "Type of site" picker on the website.

**Scoring:** high-impact checks count 3, medium 2, low 1. A pass scores 1, "needs work" 0.5, a fail 0. Manual and skipped checks aren't scored. Top fixes are ordered by score gained, with the cheaper fix first when two are tied.

Grades: 85+ Agent-ready · 65+ Mostly ready · 40+ Needs work · below 40 Hard for agents.

## Code map

```
bin/agent-audit.js   CLI
src/index.js         audit(url, opts) → result  (reuse this in the website)
src/http.js          fetch as a bot or browser, challenge-page detection
src/discover.js      robots.txt, sitemap, page selection
src/extract.js       HTML parsing, text, schema, fact patterns (Indian phone formats, ₹ prices, pincodes)
src/render.js        headless Chrome: rendered text, accessibility checks, overlays, links
src/classify.js      site-type detection
src/checks.js        all checks
src/score.js         scores, grade, top fixes
src/live.js          live AI test: provider calls, citation parsing, fact comparison
src/report.js        HTML report
server/server.js     web server: scan jobs, live progress (Server-Sent Events), report and JSON endpoints
public/              the web page (HTML, CSS, JS; no build step)
test/                4 fixture sites + assertions (run.js), live test against mocked API responses (live.js)
```

Run all tests with `npm test`: fixture sites (`test/run.js`), the live AI test against mocked API responses (`test/live.js`) and the website driven in Chrome (`test/web.js`). None of them need API keys.

## Known limits

- It scans what a public visitor sees; pages behind a login can't be checked.
- Sites with strong bot protection may block the scanner's browser too. The report says so, which is itself a finding.
- The bot user agents are copies of the real ones. A firewall that verifies bots by IP address may treat the real bots differently from the scanner, in either direction.
- Fact detection uses patterns tuned for Indian businesses; expect some misses or false hits, and review the report before sending it.
- The scanner never submits forms or makes payments.

## Next steps

1. Run it on 10 real sites and adjust any checks that give false alarms.
2. Run `--live` on a few sites and compare the answers with what the ChatGPT and Gemini apps say.
3. Deploy the website on Railway or Render, store scans and reports in Supabase, and add a shareable report link per business.
