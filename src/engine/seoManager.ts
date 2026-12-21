import { SEO_PAGES, getTabFromPath, getPathForTab } from './seoPages.ts';

export { SEO_PAGES, getTabFromPath, getPathForTab };

function setMetaTag(attr: 'name' | 'property', key: string, content: string) {
  let el = document.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function applySeoForTab(tab: string) {
  if (typeof document === 'undefined') return;
  const meta = SEO_PAGES[tab] || SEO_PAGES.converter;
  const origin = window.location.origin;
  const canonicalUrl = `${origin}${meta.path === '/' ? '' : meta.path}`;
  const fullOgImage = `${origin}${meta.ogImage}`;

  document.title = meta.title;
  setMetaTag('name', 'description', meta.description);
  setMetaTag('name', 'keywords', meta.keywords);
  setMetaTag('property', 'og:title', meta.title);
  setMetaTag('property', 'og:description', meta.description);
  setMetaTag('property', 'og:url', canonicalUrl);
  setMetaTag('property', 'og:image', fullOgImage);
  setMetaTag('name', 'twitter:title', meta.title);
  setMetaTag('name', 'twitter:description', meta.description);
  setMetaTag('name', 'twitter:image', fullOgImage);

  let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', canonicalUrl);
}
