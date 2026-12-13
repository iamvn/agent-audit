const $ = (id) => document.getElementById(id);
const form = $('scan-form');
const urlInput = $('url');
const runBtn = $('run');
const bar = $('bar');
const urlError = $('url-error');
const liveToggle = $('live');
const liveFields = $('live-fields');
const progressEl = $('progress');
const stepsEl = $('steps');
const current = $('current');
const resultEl = $('result');
const frame = $('report');

document.querySelectorAll('.year').forEach((el) => (el.textContent = new Date().getFullYear()));

let reportUrl = null;
let jsonUrl = null;

// Which assistants the server has keys for. The toggle stays off by default either way.
fetch('/api/config')
  .then((r) => r.json())
  .then(({ assistants }) => {
    const ready = assistants.filter((a) => a.ready).map((a) => a.name.replace(/ \(.+\)/, ''));
    if (!ready.length) {
      liveToggle.disabled = true;
      $('live-note').textContent = 'Not available yet: add an API key for ChatGPT, Perplexity, Gemini or Claude on the server to turn this on.';
    } else {
      $('assistants').textContent = `Will ask: ${ready.join(', ')}.`;
    }
  })
  .catch(() => {});

liveToggle.addEventListener('change', () => {
  liveFields.hidden = !liveToggle.checked;
  if (liveToggle.checked) $('service').focus();
});

urlInput.addEventListener('input', () => (urlError.textContent = ''));
urlInput.addEventListener('paste', () => setTimeout(() => (urlInput.value = urlInput.value.trim().replace(/^https?:\/\//i, '')), 0));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = urlInput.value.trim();
  if (!url) return showError('Enter a website address, like example.com.');
  const live = liveToggle.checked;
  const service = $('service').value.trim();
  const area = $('area').value.trim();
  const siteType = $('site-type').value;
  if (live && !service) return showError('For the live AI test, add what the site offers.');

  setBusy(true);
  buildSteps(live);
  resultEl.hidden = true;
  document.body.classList.remove('has-result');
  progressEl.hidden = false;
  $('progress-title').textContent = `Auditing ${url.replace(/^https?:\/\//i, '').replace(/\/$/, '')}`;
  current.textContent = '';

  let finished = false;
  try {
    const res = await fetch('/api/scans', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url, siteType, live, service, area }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'The scan could not start.');
    }
    // The whole scan arrives in this one response: progress events, then the report.
    await readEvents(res.body, {
      queued: ({ position }) => (current.textContent = `Waiting for a free scanner: number ${position} in line.`),
      progress: ({ message }) => onProgress(message),
      done: ({ result, reportHtml }) => {
        finished = true;
        finishSteps();
        showReport(result, reportHtml);
      },
      failed: ({ message }) => {
        finished = true;
        throw new Error(message);
      },
    });
    if (!finished) throw new Error('The connection closed before the report was ready. Run the audit again.');
  } catch (err) {
    progressEl.hidden = true;
    setBusy(false);
    showError(err.message === 'Failed to fetch' ? 'Lost the connection to the server. Check your internet and run the audit again.' : err.message);
  }
});

/** Read a Server-Sent Events stream from a fetch response body. */
async function readEvents(body, handlers) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let cut;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const type = block.match(/^event: (.+)$/m)?.[1];
      const data = block.match(/^data: (.*)$/m)?.[1];
      if (type && data && handlers[type]) handlers[type](JSON.parse(data));
    }
  }
}

// ----- progress steps -----

const STEPS = [
  { id: 'home', label: 'Open the homepage', match: /^(Starting|Fetching)/ },
  { id: 'robots', label: 'Read robots.txt and the sitemap', match: /^Reading robots/ },
  { id: 'bots', label: 'Visit as the ChatGPT, Claude and Perplexity bots', match: /^Testing access/ },
  { id: 'pages', label: 'Read the key pages in a real browser', match: /^Page \d+\/\d+|^No Chrome|^playwright/ },
  { id: 'type', label: 'Work out what kind of site it is', match: /^Site type/ },
  { id: 'live', label: 'Ask the AI assistants', match: /^Running live AI test|^(ChatGPT|Perplexity|Gemini|Claude)/, liveOnly: true },
  { id: 'report', label: 'Write the report', match: /^$/ },
];
let activeSteps = [];

function buildSteps(live) {
  activeSteps = STEPS.filter((s) => live || !s.liveOnly);
  stepsEl.innerHTML = activeSteps.map((s) => `<li data-step="${s.id}">${s.label}</li>`).join('');
}

function setStep(id) {
  const idx = activeSteps.findIndex((s) => s.id === id);
  if (idx < 0) return;
  [...stepsEl.children].forEach((li, i) => {
    li.classList.toggle('done', i < idx);
    li.classList.toggle('active', i === idx);
  });
}

function onProgress(message) {
  const step = activeSteps.find((s) => s.match.test(message));
  if (step) setStep(step.id);
  current.textContent = message.replace(/^Page (\d+)\/(\d+): /, 'Page $1 of $2: ').replace(/^Site type: /, 'Looks like: ');
}

function finishSteps() {
  setStep('report');
  [...stepsEl.children].forEach((li) => {
    li.classList.remove('active');
    li.classList.add('done');
  });
  current.textContent = '';
}

// ----- report -----

function showReport(result, reportHtml) {
  $('result-title').textContent = `Report for ${result.site.host}`;
  $('result-type').textContent = `${result.site.typeLabel}${result.site.typeConfidence === 'set by hand' ? ' (set by hand)' : ''}`;
  if (reportUrl) URL.revokeObjectURL(reportUrl);
  if (jsonUrl) URL.revokeObjectURL(jsonUrl);
  reportUrl = URL.createObjectURL(new Blob([reportHtml], { type: 'text/html' }));
  jsonUrl = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }));
  $('open-report').href = reportUrl;
  $('download-json').href = jsonUrl;
  $('download-json').download = `${result.site.host}-agent-audit.json`;

  frame.onload = () => {
    setBusy(false);
    progressEl.hidden = true;
    resultEl.hidden = false; // show first so the frame has a width to lay out at
    document.body.classList.add('has-result');
    fitFrame();
    // Refit when fonts or images in the report change its height.
    try {
      new ResizeObserver(fitFrame).observe(frame.contentDocument.body);
    } catch {}
    resultEl.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    $('result-title').focus({ preventScroll: true });
  };
  frame.srcdoc = reportHtml;
}

function fitFrame() {
  try {
    const doc = frame.contentDocument;
    frame.style.height = `${doc.documentElement.scrollHeight + 4}px`;
  } catch {}
}
window.addEventListener('resize', () => !resultEl.hidden && fitFrame());

$('print').addEventListener('click', () => frame.contentWindow?.print());
$('again').addEventListener('click', () => {
  resultEl.hidden = true;
  document.body.classList.remove('has-result');
  urlInput.value = '';
  window.scrollTo({ top: 0, behavior: 'smooth' });
  urlInput.focus();
});

// ----- helpers -----

function setBusy(busy) {
  runBtn.disabled = busy;
  runBtn.textContent = busy ? 'Auditing…' : 'Run audit';
  bar.classList.toggle('scanning', busy);
  urlInput.readOnly = busy;
}

function showError(msg) {
  urlError.textContent = msg;
}
