import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createApiApp } from './app.ts';
import { SEO_PAGES, getTabFromPath } from '../src/engine/seoPages.ts';

const PORT = process.env.PORT ? Number(process.env.PORT) : 8080;
const app = createApiApp();

function getBaseOrigin(req: express.Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
  return `${proto}://${host}`;
}

function escapeAttr(val: string): string {
  return val.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Dynamic robots.txt pointing to the live domain's sitemap.xml
app.get('/robots.txt', (req, res) => {
  const origin = getBaseOrigin(req);
  res.type('text/plain').send(
    `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /u/\n\nSitemap: ${origin}/sitemap.xml\n`
  );
});

// Dynamic XML Sitemap for Google, Bing & AI Search Crawlers
app.get('/sitemap.xml', (req, res) => {
  const origin = getBaseOrigin(req);
  const lastmod = new Date().toISOString().slice(0, 10);
  const urls = Object.values(SEO_PAGES)
    .map(
      (p) => `  <url>
    <loc>${escapeAttr(`${origin}${p.path === '/' ? '' : p.path}`)}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`
    )
    .join('\n');

  res
    .type('application/xml')
    .send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
    );
});

// Serve built React/Vite frontend in production (Azure Web App / Node hosting)
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  const indexHtmlPath = path.join(distDir, 'index.html');
  const baseIndexHtml = fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf8') : '';

  app.use(express.static(distDir, { index: false }));

  // Server-side SEO meta tag injection for every clean route (even non-JS crawlers & social previews!)
  app.get(/^\/(?!api\/).*/, (req, res) => {
    if (!baseIndexHtml) {
      res.sendFile(indexHtmlPath);
      return;
    }
    const origin = getBaseOrigin(req);
    const matchedTab = getTabFromPath(req.path);
    const meta = (matchedTab && SEO_PAGES[matchedTab]) || SEO_PAGES.converter;
    const canonical = `${origin}${meta.path === '/' ? '' : meta.path}`;
    const ogImg = `${origin}${meta.ogImage}`;

    let html = baseIndexHtml
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeAttr(meta.title)}</title>`)
      .replace(
        /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="description" content="${escapeAttr(meta.description)}" />`
      )
      .replace(
        /<meta\s+name="keywords"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="keywords" content="${escapeAttr(meta.keywords)}" />`
      )
      .replace(
        /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
        `<link rel="canonical" href="${escapeAttr(canonical)}" />`
      )
      .replace(
        /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
        `<meta property="og:title" content="${escapeAttr(meta.title)}" />`
      )
      .replace(
        /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
        `<meta property="og:description" content="${escapeAttr(meta.description)}" />`
      )
      .replace(
        /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
        `<meta property="og:url" content="${escapeAttr(canonical)}" />`
      )
      .replace(
        /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
        `<meta property="og:image" content="${escapeAttr(ogImg)}" />`
      )
      .replace(
        /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="twitter:title" content="${escapeAttr(meta.title)}" />`
      )
      .replace(
        /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="twitter:description" content="${escapeAttr(meta.description)}" />`
      )
      .replace(
        /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="twitter:image" content="${escapeAttr(ogImg)}" />`
      );

    // Prevent private /u/<uuid> account URLs from being indexed
    if (req.path.startsWith('/u/')) {
      html = html.replace(
        /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="robots" content="noindex, nofollow" />`
      );
    }

    res.type('text/html').send(html);
  });
}

app.listen(PORT, () => {
  console.log(`My GeoCenter server running on port ${PORT}`);
});
