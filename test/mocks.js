// Mocked AI API responses in each provider's current format. No real API calls are made.
export function installMockAI(SITE) {
  const calls = [];

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === 'localhost') return realFetch(url, init);
    const body = JSON.parse(init.body);
    const q = JSON.stringify(body);
    const kind = /phone number, full address/.test(q) ? 'facts' : /Tell me about/.test(q) ? 'brand' : 'visibility';
    calls.push({ host: u.hostname, kind, headers: init.headers });
    const json = MOCKS[u.hostname]?.(kind);
    if (!json) return new Response('{"error":{"message":"unknown host"}}', { status: 404 });
    if (json === 'ERROR') return new Response('{"error":{"message":"Invalid API key"}}', { status: 401 });
    return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const MOCKS = {
    // OpenAI Responses API: cites the site for the brand question, Practo for generic ones; correct facts.
    'api.openai.com': (kind) => ({
      output: [
        { type: 'web_search_call', status: 'completed', action: { type: 'search', sources: [{ type: 'url', url: 'https://www.justdial.com/Pune/Dentists-in-Baner' }] } },
        {
          type: 'message',
          content: [{
            type: 'output_text',
            text: kind === 'facts' ? 'Smile Care: +91 98765 43210, 12 Baner Road, Pune 411045. Open Mon–Sat 10am–8pm.' : kind === 'brand' ? 'Smile Care is a family dental clinic in Baner with good reviews.' : 'Top picks: Dr. Joshi Dental and Pearl Dental Studio.',
            annotations: kind === 'visibility'
              ? [{ type: 'url_citation', url: 'https://www.practo.com/pune/dentist/baner', title: 'Practo' }]
              : [{ type: 'url_citation', url: SITE, title: 'Smile Care' }],
          }],
        },
      ],
    }),
    // Perplexity Agent API: sees the site in search results, names it in the text, no annotations.
    'api.perplexity.ai': (kind) => ({
      output: [
        { type: 'search_results', results: [{ id: 1, url: `${SITE}contact`, title: 'Contact Smile Care', snippet: '...' }, { id: 2, url: 'https://www.practo.com/x', title: 'Practo' }] },
        { type: 'message', content: [{ type: 'output_text', text: kind === 'facts' ? 'Phone 98765 43210, Baner, Pune.' : 'Smile Care Dental in Baner is well rated [1].', annotations: [] }] },
      ],
    }),
    // Gemini Interactions API: Google redirect links (domain in title); wrong phone for facts.
    'generativelanguage.googleapis.com': (kind) => ({
      steps: [
        { type: 'google_search_call', arguments: { queries: ['dentist baner'] } },
        {
          type: 'model_output',
          content: [{
            type: 'text',
            text: kind === 'facts' ? 'You can call them on +91 99999 00000. Address: Baner, Pune 411045.' : 'Consider Pearl Dental Studio in Baner.',
            annotations: [{ type: 'url_citation', url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbC123', title: 'justdial.com' }],
          }],
        },
      ],
    }),
    // Anthropic Messages API: searches, cites Sulekha, doesn't know the brand. Facts call fails.
    'api.anthropic.com': (kind) => kind === 'facts' ? 'ERROR' : ({
      content: [
        { type: 'server_tool_use', name: 'web_search', input: { query: 'dentist baner pune' } },
        { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://www.sulekha.com/dentists/pune', title: 'Sulekha' }] },
        {
          type: 'text',
          text: kind === 'brand' ? "I couldn't find reliable information about Smile Care in Baner." : 'Sulekha lists several dentists in Baner.',
          citations: [{ type: 'web_search_result_location', url: 'https://www.sulekha.com/dentists/pune', title: 'Sulekha', cited_text: '...' }],
        },
      ],
    }),
  };

  return { calls, MOCKS, restore: () => (globalThis.fetch = realFetch) };
}
