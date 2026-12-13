const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const STATUS_LABEL = { pass: 'Pass', warn: 'Needs work', fail: 'Fail', manual: 'To check', skip: 'Skipped' };

function scoreColor(s) {
  if (s == null) return 'var(--muted)';
  if (s >= 85) return 'var(--good)';
  if (s >= 65) return 'var(--ok)';
  if (s >= 40) return 'var(--warn)';
  return 'var(--bad)';
}

/** One self-contained HTML page, printable to PDF from any browser. */
export function renderHtmlReport(r, { brand = 'Agent-readiness audit', contact = '' } = {}) {
  const date = new Date(r.startedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  const manual = r.checks.filter((c) => c.status === 'manual');

  const categoryRows = r.categories.map((c) => `
    <div class="cat">
      <div class="cat-head"><span class="cat-name">${esc(c.name)}</span><span class="cat-score" style="color:${scoreColor(c.score)}">${c.score == null ? 'Manual' : c.score}</span></div>
      <div class="bar"><div style="width:${c.score ?? 0}%;background:${scoreColor(c.score)}"></div></div>
      <div class="cat-q">${esc(c.question)}</div>
    </div>`).join('');

  const fixes = r.topFixes.length
    ? r.topFixes.map((f, i) => `
      <li class="fix">
        <div class="fix-head"><span class="n">${i + 1}</span><span class="fix-title">${esc(f.title)}</span>
          <span class="tag ${f.status}">${STATUS_LABEL[f.status]}</span>
          <span class="tag meta">Impact: ${f.impact}</span><span class="tag meta">Effort: ${f.effort}</span></div>
        <p class="problem">${esc(f.summary)}</p>
        <p class="how"><b>Fix:</b> ${esc(f.fix)}</p>
      </li>`).join('')
    : '<p>No automated issues found. Complete the manual checks below.</p>';

  const groups = r.categories.map((cat) => {
    const rows = r.checks.filter((c) => c.category === cat.id).map((c) => `
      <tr>
        <td><span class="dot ${c.status}"></span>${esc(c.title)}</td>
        <td><span class="tag ${c.status}">${STATUS_LABEL[c.status]}</span></td>
        <td>${esc(c.summary)}${c.fix ? `<div class="fixline"><b>Fix:</b> ${esc(c.fix)}</div>` : ''}${evidenceLinks(c)}</td>
      </tr>`).join('');
    return `<h3>${esc(cat.name)} <span class="sub">${esc(cat.question)}</span></h3>
      <table class="checks"><colgroup><col style="width:28%"><col style="width:13%"><col></colgroup><tbody>${rows}</tbody></table>`;
  }).join('');

  const pageRows = r.pages.map((p) => `
    <tr><td class="url">${esc(p.url)}</td><td>${p.error ? esc(p.error) : p.status}</td>
      <td>${p.rawWords}</td><td>${p.renderedWords ?? '–'}</td>
      <td>${p.renderedWords ? Math.min(100, Math.round((p.rawWords / Math.max(1, p.renderedWords)) * 100)) + '%' : '–'}</td></tr>`).join('');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(brand)}: ${esc(r.site.host)}</title>
<style>
:root{--ink:#1d1d1f;--muted:#6b6b70;--line:#e5e5ea;--bg:#fafafa;--good:#1f8f5f;--ok:#5a9e2f;--warn:#c27c0e;--bad:#c4372c;--accent:#4b47b8}
*{box-sizing:border-box}body{margin:0;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Inter,sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:920px;margin:0 auto;padding:40px 28px 64px;background:#fff}
header{display:flex;gap:28px;align-items:center;border-bottom:1px solid var(--line);padding-bottom:24px}
.ring{flex:none;width:120px;height:120px;border-radius:50%;display:grid;place-items:center;background:conic-gradient(var(--c) calc(var(--v)*1%),var(--line) 0)}
.ring div{width:96px;height:96px;border-radius:50%;background:#fff;display:grid;place-items:center;font-size:34px;font-weight:650}
.kicker{color:var(--accent);font-weight:600;font-size:13px;letter-spacing:.02em}
h1{margin:2px 0 4px;font-size:26px}h2{font-size:19px;margin:36px 0 12px}h3{font-size:16px;margin:28px 0 8px}
.sitetype{font-size:13.5px;margin-top:6px;color:#333}.sub{color:var(--muted);font-weight:400;font-size:13px;margin-left:6px}.grade{font-weight:600}
.cats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px;margin-top:8px}
.cat{border:1px solid var(--line);border-radius:10px;padding:12px}.cat-head{display:flex;justify-content:space-between;font-weight:600}
.cat-score{font-size:20px}.bar{height:6px;background:var(--line);border-radius:3px;margin:8px 0}.bar div{height:100%;border-radius:3px}
.cat-q{color:var(--muted);font-size:12.5px}
ol.fixes{list-style:none;padding:0;margin:0}.fix{border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin-bottom:10px}
.fix-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.fix-title{font-weight:600;margin-right:auto}
.n{width:24px;height:24px;border-radius:50%;background:var(--accent);color:#fff;display:grid;place-items:center;font-size:13px;font-weight:600}
.problem{margin:8px 0 4px}.how{margin:0;color:#333}
.tag{font-size:12px;padding:2px 8px;border-radius:99px;background:#f0f0f3;color:#444;white-space:nowrap}
.tag.pass{background:#e3f4ec;color:var(--good)}.tag.warn{background:#fbf0dc;color:#8a5a08}.tag.fail{background:#fbe5e3;color:var(--bad)}
.tag.manual{background:#ecebfb;color:var(--accent)}.tag.skip{background:#f0f0f3;color:var(--muted)}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:8px;background:var(--muted)}
.dot.pass{background:var(--good)}.dot.warn{background:var(--warn)}.dot.fail{background:var(--bad)}.dot.manual{background:var(--accent)}
table{width:100%;border-collapse:collapse;font-size:13.5px}td,th{padding:9px 8px;border-top:1px solid var(--line);vertical-align:top;text-align:left}
th{font-weight:600;color:var(--muted);font-size:12.5px}.fixline{margin-top:4px;color:#444}.url{word-break:break-all}
.links a{font-size:12.5px;margin-right:10px;color:var(--accent)}
ul.manual li{margin-bottom:6px}.yes{color:var(--good);font-weight:600}.no{color:var(--bad);font-weight:600}.answer{color:#444;font-size:12.5px;margin-top:4px}.chips span{display:inline-block;margin:0 6px 6px 0}.note{color:var(--muted);font-size:12.5px;margin-top:40px;border-top:1px solid var(--line);padding-top:12px}
@media print{body{background:#fff}main{padding:0}.fix,.cat,tr{break-inside:avoid}h2{break-after:avoid}}
</style></head>
<body><main>
<header>
  <div class="ring" style="--v:${r.overall ?? 0};--c:${scoreColor(r.overall)}"><div>${r.overall ?? '–'}</div></div>
  <div>
    <div class="kicker">${esc(brand.toUpperCase())}</div>
    <h1>${esc(r.site.host)}</h1>
    <div><span class="grade" style="color:${scoreColor(r.overall)}">${esc(r.grade)}</span> · ${esc(date)} · ${r.pages.length} page${r.pages.length === 1 ? '' : 's'} scanned${r.rendered ? '' : ' · browser checks skipped'}</div>
    <div class="sitetype">Site type: <b>${esc(r.site.typeLabel || 'Other')}</b>${r.site.typeConfidence === 'set by hand' ? ' (set by hand)' : r.site.typeReasons?.length ? `, detected from ${esc(r.site.typeReasons.slice(0, 3).join(', '))}` : ''}. Checks that don't apply to this kind of site are skipped.</div>
    <div class="sub" style="margin:6px 0 0">How easily AI assistants like ChatGPT, Gemini, Claude and Perplexity can find this site, read its pages and act on them.</div>
  </div>
</header>

<h2>Scores</h2>
<div class="cats">${categoryRows}</div>

<h2>Top fixes</h2>
<ol class="fixes">${fixes}</ol>

${liveSection(r)}

${manual.length ? `<h2>Still to check by hand</h2><ul class="manual">${manual.map((c) => `<li><b>${esc(c.title)}:</b> ${esc(c.summary)}${evidenceLinks(c)}</li>`).join('')}</ul>` : ''}

<h2>All checks</h2>
${groups}

<h2>Pages scanned</h2>
<table><thead><tr><th>Page</th><th>HTTP</th><th>Words without JS</th><th>Words in browser</th><th>Readable without JS</th></tr></thead><tbody>${pageRows}</tbody></table>

<p class="note">Scores are based on automated checks run on ${esc(date)}; manual checks are not scored. A higher score makes it easier for AI assistants to find and use the site, but no one can guarantee that an assistant will recommend it.${contact ? ' ' + esc(contact) : ''}</p>
</main></body></html>`;
}

function evidenceLinks(c) {
  const e = c.evidence;
  if (!e) return '';
  const links = [];
  if (e.google) links.push(`<a href="${esc(e.google)}">Google: site search</a>`);
  if (e.bing) links.push(`<a href="${esc(e.bing)}">Bing: site search</a>`);
  if (e.prompts) links.push(...e.prompts.map((p) => `<span class="tag">${esc(p)}</span>`));
  return links.length ? `<div class="links">${links.join(' ')}</div>` : '';
}

function liveSection(r) {
  const live = r.live;
  if (!live || !live.providers.length) return '';
  const ok = live.runs.filter((x) => !x.error);
  const providers = live.providers;
  const questions = [...new Set(live.runs.filter((x) => x.kind !== 'facts').map((x) => x.query))];
  const cell = (q, p) => {
    const run = live.runs.find((x) => x.query === q && x.provider === p.id);
    if (!run) return '<td>–</td>';
    if (run.error) return `<td title="${esc(run.error)}">error</td>`;
    const shown = run.siteCited || (run.nameMentioned && !(run.kind === 'brand' && run.saysUnknown));
    return `<td><span class="${shown ? 'yes' : 'no'}">${shown ? (run.siteCited ? 'Cited' : 'Named') : 'Not shown'}</span></td>`;
  };
  const grid = `<table><thead><tr><th>Question</th>${providers.map((p) => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>
    ${questions.map((q) => `<tr><td>${esc(q)}</td>${providers.map((p) => cell(q, p)).join('')}</tr>`).join('')}</tbody></table>`;

  const comps = live.summary.competitors.length
    ? `<h3>Sites the assistants cited instead</h3><div class="chips">${live.summary.competitors.map((c) => `<span class="tag">${esc(c.domain)} · ${c.count}</span>`).join('')}</div>`
    : '';

  const label = { correct: '<span class="yes">correct</span>', wrong: '<span class="no">wrong</span>', 'not given': 'not given' };
  const facts = ok.filter((x) => x.kind === 'facts').map((x) => `
    <tr><td>${esc(x.providerName)}</td><td>${x.facts?.phone ? label[x.facts.phone] : '–'}</td><td>${x.facts?.pincode ? label[x.facts.pincode] : '–'}</td>
      <td><div class="answer">${esc(x.answer.slice(0, 400))}${x.answer.length > 400 ? '…' : ''}</div></td></tr>`).join('') +
    live.runs.filter((x) => x.kind === 'facts' && x.error).map((x) => `<tr><td>${esc(x.providerName)}</td><td colspan="3" class="answer">Request failed: ${esc(x.error)}</td></tr>`).join('');
  const factTable = facts ? `<h3>Do they get the facts right?</h3><table><thead><tr><th>Assistant</th><th>Phone</th><th>Pincode</th><th>What it said (excerpt)</th></tr></thead><tbody>${facts}</tbody></table>` : '';

  const date = new Date(r.startedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  return `<h2>Live AI test</h2>
    <p class="sub" style="margin:0 0 10px">Asked through each assistant's API with web search on, on ${esc(date)}. Answers change from day to day and can differ slightly from the consumer apps.</p>
    ${grid}${comps}${factTable}`;
}
