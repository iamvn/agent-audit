// Four fake sites that cover the main cases: a good SSR site, a client-only React-style SPA,
// a site that blocks AI bots, and an old-style site. Each runs on its own port.
import http from 'node:http';

const page = (title, body, head = '') => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;

const SITES = {
  good: {
    '/robots.txt': () => ['text/plain', 'User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nDisallow: /\n\nSitemap: {origin}/sitemap.xml\n'],
    '/sitemap.xml': () => ['application/xml', '<?xml version="1.0"?><urlset><url><loc>{origin}/</loc></url><url><loc>{origin}/contact</loc></url><url><loc>{origin}/services</loc></url><url><loc>{origin}/blog/2024/old-post</loc></url></urlset>'],
    '/llms.txt': () => ['text/plain', '# Smile Care Dental, Baner\n\nFamily dental clinic in Baner, Pune.\n\n- [Services and prices]({origin}/services)\n- [Contact and timings]({origin}/contact)\n'],
    '/': () => ['text/html', page('Smile Care Dental Clinic in Baner, Pune | Smile Care',
      `<header><nav><a href="/">Home</a><a href="/services">Services</a><a href="/contact">Contact</a><button aria-label="Open menu">☰</button></nav></header>
       <main><h1>Smile Care Dental Clinic, Baner</h1><p>Family dentistry in Baner, Pune since 2012. Call +91 98765 43210 or email hello@smilecare.example.</p>
       <h2>Timings</h2><p>Mon to Sat, 10:00 am - 8:00 pm. Sunday closed.</p>
       <h2>Address</h2><p>12, Baner Road, Baner, Pune 411045</p>
       <h2>Popular treatments</h2><ul><li>Cleaning from ₹800</li><li>Root canal from ₹4,500</li><li>Braces consultation free</li></ul>
       <p>${'Our dentists explain every step before treatment and share written estimates. '.repeat(20)}</p></main>`,
      `<meta name="description" content="Family dental clinic in Baner, Pune. Cleaning, root canal, braces and implants. Open Mon–Sat 10am–8pm.">
       <script type="application/ld+json">{"@context":"https://schema.org","@type":"Dentist","name":"Smile Care","telephone":"+919876543210","address":{"@type":"PostalAddress","streetAddress":"12 Baner Road","addressLocality":"Pune","postalCode":"411045"},"openingHours":"Mo-Sa 10:00-20:00"}</script>`)],
    '/contact': () => ['text/html', page('Contact Smile Care Dental, Baner Pune',
      `<h1>Book an appointment</h1><h2>Form</h2><form toolname="book_appointment" tooldescription="Book a dental appointment">
         <label for="n">Name</label><input id="n" name="name"><label for="p">Phone</label><input id="p" name="phone" type="tel">
         <label>Date <input name="date" type="date"></label><button type="submit">Book</button></form>
       <p>Phone +91 98765 43210, 12 Baner Road, Pune 411045.</p>`,
      '<meta name="description" content="Book a dental appointment at Smile Care, Baner, Pune. Call or use the online form; we reply within one hour.">')],
    '/services': () => ['text/html', page('Dental services and prices | Smile Care Baner',
      `<h1>Services and prices</h1><h2>Cleaning</h2><p>₹800 per visit.</p><h2>Root canal</h2><p>From ₹4,500.</p><p>${'Each treatment includes a follow-up check. '.repeat(15)}</p>`,
      '<meta name="description" content="Prices for cleaning, root canal, braces, implants and whitening at Smile Care Dental Clinic in Baner, Pune.">')],
  },

  spa: {
    '/about': () => SITES.spa['/'](),
    '/robots.txt': () => ['text/plain', 'User-agent: *\nAllow: /\n'],
    '/': () => ['text/html', page('Urban Threads',
      `<div id="root"></div>
       <script>
         setTimeout(() => {
           document.getElementById('root').innerHTML = \`
             <div class="nav"><div class="logo" onclick="location='/'">Urban Threads</div><span class="icon" style="cursor:pointer" onclick="1">🛒</span><button class="search"><svg width="10" height="10"></svg></button></div>
             <h1>New arrivals</h1><a href="/about">About us</a>
             ${Array.from({ length: 12 }, (_, i) => `<div class=card><h3>Cotton shirt ${i + 1}</h3><p>Soft breathable cotton, regular fit, available in 5 colours. Price ₹1,299. Free delivery in Pune.</p><div class=btn style=cursor:pointer onclick=1>Add to cart</div></div>`).join('')}
             <button>Load more</button>
             <p>Customer care: 98220 12345, support@urbanthreads.example</p>
             <input placeholder="Email for offers"><button>Subscribe</button>\`;
         }, 300);
       </script>`)],
  },

  blocked: {
    '/robots.txt': () => ['text/plain', 'User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: PerplexityBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n'],
    '/': (req) => /bot|ChatGPT-User|Claude-User|Perplexity/i.test(req.headers['user-agent'] || '')
      ? ['text/html', '<html><head><title>Just a moment...</title></head><body><div class="cf-challenge">Checking your browser</div></body></html>', 403]
      : ['text/html', page('Sharma Sweets Pune', '<h1>Sharma Sweets</h1><p>Fresh sweets daily. Call 020 2445 6789.</p><h2>Menu</h2><p>Kaju katli ₹1,200/kg</p>')],
  },

  old: {
    '/': () => ['text/html', page('Home',
      `<table width="100%"><tr><td><img src="/logo.gif"><img src="/banner1.jpg"><img src="/banner2.jpg"><img src="/banner3.jpg"><img src="/offer.jpg" alt=""></td></tr>
       <tr><td><font size="4">Welcome to Hotel Annapurna</font><br><a href="/menu.pdf">Download our Menu</a> | <a href="/rates-2023.pdf">Room tariff</a>
       <div class="btn" onclick="location='/enquiry'">Enquire now</div><a href="/enquiry"><img src="/arrow.png"></a></td></tr></table>
       <div id="popup" style="position:fixed;top:0;left:0;width:100%;height:100%;background:#000a;z-index:999;color:#fff">Diwali offer! 20% off. <span onclick="this.parentNode.remove()" style="cursor:pointer">X</span></div>`)],
    '/enquiry': () => ['text/html', page('Enquiry', `<form><input name="nm" placeholder="Name"><input name="mob"><textarea name="msg"></textarea><input type="submit" value="Send"></form>`)],
  },
};

// A developer-docs site, like developer.chrome.com: no phone, no address, lots of code.
SITES.docs = {
  '/robots.txt': () => ['text/plain', 'User-agent: *\nAllow: /\nSitemap: {origin}/sitemap.xml\n'],
  '/sitemap.xml': () => ['application/xml', '<urlset><url><loc>{origin}/</loc></url><url><loc>{origin}/docs/getting-started</loc></url><url><loc>{origin}/docs/api/tools</loc></url></urlset>'],
  '/': () => ['text/html', page('WebKit Tools documentation | ToolKit Docs',
    `<nav><a href="/docs/getting-started">Getting started</a><a href="/docs/api/tools">API reference</a></nav>
     <main><h1>ToolKit documentation</h1><h2>Install</h2><pre><code>npm install toolkit</code></pre>
     <p>${'ToolKit lets a page register tools that browser agents can call. '.repeat(12)}</p></main>`,
    '<meta name="description" content="Guides and API reference for ToolKit: register tools on your page so browser agents can call them.">')],
  '/docs/getting-started': () => ['text/html', page('Getting started | ToolKit Docs',
    `<main><h1>Getting started</h1><h2>Install</h2><pre><code>npm install toolkit</code></pre><h2>Register a tool</h2><pre><code>toolkit.register({ name: 'search' })</code></pre>
     <pre><code>toolkit.call('search')</code></pre><p>${'Each tool has a name, a description and an input schema. '.repeat(15)}</p></main>`,
    '<meta name="description" content="Install ToolKit and register your first tool for browser agents in five minutes.">')],
  '/docs/api/tools': () => ['text/html', page('Tools API reference | ToolKit Docs',
    `<main><h1>Tools API</h1><h2>Parameters</h2><pre><code>register(options)</code></pre><h2>Returns</h2><pre><code>Promise&lt;void&gt;</code></pre><p>${'The options object accepts name, description and inputSchema. '.repeat(15)}</p></main>`,
    '<meta name="description" content="API reference for registering, listing and calling ToolKit tools, with parameters and return values.">')],
};

export function startFixtures(basePort = 4600) {
  const servers = [];
  const urls = {};
  Object.entries(SITES).forEach(([name, routes], i) => {
    const port = basePort + i;
    const origin = `http://localhost:${port}`;
    urls[name] = origin + '/';
    const server = http.createServer((req, res) => {
      const pathname = new URL(req.url, origin).pathname.replace(/\/$/, '') || '/';
      const route = routes[pathname];
      if (!route) {
        res.writeHead(404, { 'content-type': 'text/html' });
        return res.end('<h1>Not found</h1>');
      }
      const [type, body, status = 200] = route(req);
      res.writeHead(status, { 'content-type': `${type}; charset=utf-8` });
      res.end(body.replaceAll('{origin}', origin));
    });
    server.listen(port);
    servers.push(server);
  });
  return { urls, close: () => servers.forEach((s) => s.close()) };
}
