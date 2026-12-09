// Site checks run by the CI (no network, no dependency):
//  - every JSON-LD block of the public pages parses; no top-level app item without rating/offers (Google marks it invalid);
//  - the FAQPage JSON-LD of the home pages matches the visible FAQ (<details> in <div class="faq">);
//  - /fr/tarifs/ and /en/pricing/ declare the same prices in their JSON-LD;
//  - internal links and assets exist, hreflang alternates link back;
//  - unique titles, meta descriptions, canonical and analytics on every public page;
//  - sitemap.xml lists exactly the indexable public pages, with a lastmod not older than the page's dates;
//    redirect pages are noindex and point to real pages.
//  - guides: listed in their index and in every "other guides" block, visible date = dateModified, FR/EN same structure.
// Usage: node scripts/check-site.mjs
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const PAGES = [
  'index.html', 'en/pricing/index.html', 'en/contact/index.html',
  'en/guides/index.html', 'en/guides/publish-lovable-bolt-app/index.html', 'en/guides/app-store-rejection/index.html', 'en/guides/google-play-12-testers/index.html', 'en/guides/in-app-account-deletion/index.html', 'en/guides/google-play-target-api-level/index.html', 'en/guides/google-play-data-safety/index.html',
  'work/airbox/index.html', 'privacy/airbox/index.html',
  'fr/index.html', 'fr/tarifs/index.html', 'fr/contact/index.html',
  'fr/guides/index.html', 'fr/guides/publier-app-lovable-bolt/index.html', 'fr/guides/app-refusee-apple/index.html', 'fr/guides/google-play-12-testeurs/index.html', 'fr/guides/supprimer-compte-app/index.html', 'fr/guides/google-play-version-android-cible/index.html', 'fr/guides/google-play-securite-des-donnees/index.html',
  'fr/realisations/airbox/index.html', 'fr/confidentialite/airbox/index.html',
  'mentions-legales.html', 'privacy.html', 'privacy-en.html', '404.html', 'cgv/index.html',
];
const errors = [];

const entities = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&middot;': '·' };
const text = (s) => s
  .replace(/<[^>]+>/g, '')
  .replace(/&[a-z#0-9]+;/g, (e) => entities[e] ?? e)
  .replace(/ /g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const jsonLd = {};
for (const page of PAGES) {
  const blocks = [...read(page).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  jsonLd[page] = [];
  for (const [, body] of blocks) {
    try { jsonLd[page].push(JSON.parse(body)); } catch (e) { errors.push(`${page}: JSON-LD does not parse (${e.message})`); }
  }
}

// Google's Software App rich result needs offers.price and aggregateRating or review:
// a top-level app item without them shows as invalid in Search Console. Nest it as "about" of an Article instead.
for (const page of PAGES) {
  for (const b of jsonLd[page].flat()) {
    if (/Application$/.test(b['@type'] ?? '') && (!b.offers || !(b.aggregateRating || b.review))) {
      errors.push(`${page}: top-level ${b['@type']} JSON-LD without offers and rating: put it under "about" of an Article`);
    }
  }
}

for (const page of ['index.html', 'fr/index.html']) {
  const html = read(page);
  const faq = html.match(/<div class="faq">([\s\S]*?)<\/div>/);
  const visible = faq ? [...faq[1].matchAll(/<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)].map(([, q, a]) => [text(q), text(a)]) : [];
  const ld = jsonLd[page].find((b) => b['@type'] === 'FAQPage');
  if (!ld) { errors.push(`${page}: FAQPage JSON-LD missing`); continue; }
  const declared = ld.mainEntity.map((q) => [q.name, q.acceptedAnswer.text]);
  if (JSON.stringify(visible) !== JSON.stringify(declared)) {
    errors.push(`${page}: FAQPage JSON-LD differs from the visible FAQ. Update the JSON-LD in <head> with the same questions and answers.`);
  }
}

// Internal links and assets: each /path (or relative path, or https://pomwik.com/path) must exist in the repo.
const exists = (path) => {
  let p = decodeURI(path.split('#')[0].split('?')[0]).replace(/^\//, '');
  if (p === '' || p.endsWith('/')) p += 'index.html';
  try { readFileSync(new URL(p, root)); return true; } catch { return false; }
};
for (const page of PAGES) {
  const dir = page.includes('/') ? '/' + page.slice(0, page.lastIndexOf('/') + 1) : '/';
  for (const [, url] of read(page).matchAll(/(?:href|src)="([^"]+)"/g)) {
    if (/^(mailto:|#|data:)/.test(url)) continue;
    if (/^https?:/.test(url)) {
      if (url.startsWith('https://pomwik.com/') && !exists(url.slice('https://pomwik.com'.length))) errors.push(`${page}: broken link ${url}`);
      continue;
    }
    if (!exists(url.startsWith('/') ? url : dir + url)) errors.push(`${page}: broken link ${url}`);
  }
}

// hreflang: each alternate page links back to the page that declares it.
for (const page of PAGES) {
  const self = read(page).match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  for (const [, lang, href] of read(page).matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)) {
    if (!href.startsWith('https://pomwik.com/') || href === self) continue;
    let target = href.slice('https://pomwik.com/'.length);
    if (target === '' || target.endsWith('/')) target += 'index.html';
    const back = PAGES.includes(target) &&
      [...read(target).matchAll(/<link rel="alternate" hreflang="[^"]+" href="([^"]+)"/g)].some(([, h]) => h === self);
    if (!back) errors.push(`${page}: hreflang ${lang} -> ${href} does not link back to ${self}`);
  }
}

// English visitors stay on English pages: links to French pages (/fr/…, privacy.html) must point to the
// English version (EN pages), or carry data-href-en (pages with both languages, swapped by lang.js).
// The FR/EN switch (hreflang="fr") is the only exception.
const FR_ONLY = /^\/(fr\/[a-z0-9\/-]*|privacy\.html)(#[a-z-]+)?$/;
for (const page of PAGES) {
  const html = read(page);
  const english = html.match(/<html[^>]*\blang="en"/) !== null;
  const bilingual = /<html[^>]*\bdata-show=/.test(html);
  if (!english && !bilingual) continue;
  for (const [tag, href] of html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>/g)) {
    if (!FR_ONLY.test(href) || /hreflang="fr"/.test(tag)) continue;
    if (english) errors.push(`${page}: English page links to the French page ${href}`);
    else if (!/data-href-en="/.test(tag)) errors.push(`${page}: link ${href} needs data-href-en (English address)`);
  }
}

// SEO basics on every public page: unique <title>, meta description, canonical, Cloudflare Web Analytics.
const titles = new Map();
for (const page of PAGES) {
  const html = read(page);
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1]?.trim();
  if (!title) errors.push(`${page}: <title> missing`);
  else if (titles.has(title)) errors.push(`${page}: same <title> as ${titles.get(title)}`);
  else titles.set(title, page);
  const desc = html.match(/<meta\s+name="description"\s+content="([^"]*)"/)?.[1] ?? '';
  const noindex = /<meta name="robots" content="[^"]*noindex/.test(html);
  if (!noindex && page !== '404.html' && desc.length < 50) errors.push(`${page}: meta description missing or shorter than 50 characters`);
  if (desc.length > 200) errors.push(`${page}: meta description longer than 200 characters`);
  if (page !== '404.html' && !/<link rel="canonical" href="https:\/\/pomwik\.com\//.test(html)) errors.push(`${page}: canonical missing`);
  if (/hreflang="(fr|en)" href=/.test(html) && /<link rel="alternate" hreflang/.test(html) && !/<link rel="alternate" hreflang="x-default"/.test(html)) errors.push(`${page}: hreflang alternates without x-default`);
  if (!noindex && page !== '404.html' && !/<meta property="og:title"/.test(html)) errors.push(`${page}: og:title missing`);
  if (!html.includes('static.cloudflareinsights.com/beacon.min.js')) errors.push(`${page}: Cloudflare Web Analytics snippet missing`);
}

// Sitemap: every URL is a public page (in PAGES), indexable, and declares itself as canonical.
const sitemap = read('sitemap.xml');
const listed = [...sitemap.matchAll(/<loc>https:\/\/pomwik\.com\/([^<]*)<\/loc>/g)].map((m) => m[1]);
for (const path of listed) {
  const file = path === '' || path.endsWith('/') ? path + 'index.html' : path;
  if (!PAGES.includes(file)) { errors.push(`sitemap.xml: ${path || '/'} is not in PAGES`); continue; }
  const html = read(file);
  if (/<meta name="robots" content="[^"]*noindex/.test(html)) errors.push(`sitemap.xml: ${path || '/'} is noindex`);
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  if (canonical !== `https://pomwik.com/${path}`) errors.push(`sitemap.xml: ${path || '/'} has canonical ${canonical}`);
}
// Public pages that should be indexed are in the sitemap (404 and CGV are noindex).
for (const page of PAGES) {
  if (/<meta name="robots" content="[^"]*noindex/.test(read(page))) continue;
  const path = page.replace(/index\.html$/, '');
  if (!listed.includes(path)) errors.push(`${page}: indexable page missing from sitemap.xml`);
}

// Redirect pages (old addresses): noindex, and the target exists.
const { readdirSync, statSync } = await import('node:fs');
const walk = (dir) => readdirSync(new URL(dir, root)).flatMap((name) => {
  if (['worker', 'node_modules', '.git', 'tests', 'fonts', 'brand'].includes(name)) return [];
  const rel = dir + name;
  return statSync(new URL(rel, root)).isDirectory() ? walk(rel + '/') : rel.endsWith('.html') ? [rel] : [];
});
for (const file of walk('')) {
  const html = read(file);
  const target = html.match(/<meta http-equiv="refresh" content="0; url=([^"]+)">/)?.[1];
  if (!target) continue;
  if (!/<meta name="robots" content="noindex/.test(html)) errors.push(`${file}: redirect page without noindex`);
  if (!exists(target)) errors.push(`${file}: redirects to missing page ${target}`);
}

// Guides: each guide of /fr/guides/ and /en/guides/ is in PAGES, listed in its language's index (visible list and
// JSON-LD hasPart) and in the "Other guides" block of every other guide; its visible "updated" date equals the
// JSON-LD dateModified; it has the same structure as its translation (same number of <h2> and <li> in <main>).
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const isoDate = (s) => {
  const m = text(s ?? '').toLowerCase().match(/(\d{1,2})(?:er)? ([a-zéû]+) (\d{4})/);
  const month = m ? MONTHS.indexOf(m[2]) % 12 + 1 : 0;
  return month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
};
const mainOf = (page) => read(page).match(/<main[\s\S]*?<\/main>/)?.[0] ?? '';
const count = (html, tag) => (html.match(new RegExp(`<${tag}[ >]`, 'g')) ?? []).length;
for (const lang of ['fr', 'en']) {
  const guides = readdirSync(new URL(`${lang}/guides/`, root)).filter((n) => statSync(new URL(`${lang}/guides/${n}`, root)).isDirectory());
  const index = `${lang}/guides/index.html`;
  const hasPart = (jsonLd[index] ?? []).flat().flatMap((b) => b.hasPart ?? []).map((a) => a.url);
  for (const slug of guides) {
    const page = `${lang}/guides/${slug}/index.html`;
    const href = `/${lang}/guides/${slug}/`;
    if (!PAGES.includes(page)) { errors.push(`${page}: guide missing from PAGES`); continue; }
    if (!mainOf(index).includes(`href="${href}"`)) errors.push(`${index}: guide ${href} not listed`);
    if (!hasPart.includes(`https://pomwik.com${href}`)) errors.push(`${index}: guide ${href} missing from JSON-LD hasPart`);
    for (const other of guides) {
      if (other === slug) continue;
      const block = read(`${lang}/guides/${other}/index.html`).match(/<ul class="guides">[\s\S]*?<\/ul>/)?.[0] ?? '';
      if (!block.includes(`href="${href}"`)) errors.push(`${lang}/guides/${other}/index.html: "other guides" block misses ${href}`);
    }
    const article = jsonLd[page].flat().find((b) => b['@type'] === 'Article');
    const shown = isoDate(read(page).match(/<p class="updated">([\s\S]*?)<\/p>/)?.[1]);
    if (!shown) errors.push(`${page}: visible "updated" date missing or unreadable`);
    else if (article?.dateModified !== shown) errors.push(`${page}: visible date ${shown} differs from JSON-LD dateModified ${article?.dateModified}`);
    if (lang !== 'fr') continue;
    const alt = read(page).match(/<link rel="alternate" hreflang="en" href="https:\/\/pomwik\.com\/([^"]+)"/)?.[1];
    const en = alt && alt + 'index.html';
    if (!en || !PAGES.includes(en)) { errors.push(`${page}: no English translation in PAGES`); continue; }
    for (const tag of ['h2', 'li']) {
      const [a, b] = [count(mainOf(page), tag), count(mainOf(en), tag)];
      if (a !== b) errors.push(`${page} and ${en}: ${a} vs ${b} <${tag}> in <main> (translations should match)`);
    }
  }
}

// Sitemap lastmod: not older than the page's own dates (JSON-LD dateModified, visible "last updated" date),
// so Google re-crawls a page as soon as it changes.
const lastmods = Object.fromEntries([...sitemap.matchAll(/<loc>https:\/\/pomwik\.com\/([^<]*)<\/loc><lastmod>([^<]+)<\/lastmod>/g)].map((m) => [m[1], m[2]]));
const datesModified = (node) => (Array.isArray(node) ? node.flatMap(datesModified)
  : node && typeof node === 'object' ? [node.dateModified, ...Object.values(node).flatMap(datesModified)].filter((d) => typeof d === 'string') : []);
for (const path of listed) {
  const file = path === '' || path.endsWith('/') ? path + 'index.html' : path;
  if (!PAGES.includes(file)) continue;
  const lastmod = lastmods[path];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastmod ?? '')) { errors.push(`sitemap.xml: ${path || '/'} has no lastmod`); continue; }
  const visible = text(read(file).replace(/<script[\s\S]*?<\/script>/g, '')).match(/(?:last updated|mise à jour)\s*:?\s*(\d{1,2}(?:er)? [a-zéû]+ \d{4})/i)?.[1];
  for (const date of [...datesModified(jsonLd[file]), isoDate(visible)].filter(Boolean)) {
    if (date.slice(0, 10) > lastmod) errors.push(`sitemap.xml: ${path || '/'} lastmod ${lastmod} is older than the page date ${date.slice(0, 10)}`);
  }
}

const prices = (page) => JSON.stringify([...read(page).matchAll(/"price": *"([0-9.]+)"/g)].map((m) => m[1]));
if (prices('fr/tarifs/index.html') !== prices('en/pricing/index.html')) errors.push('fr/tarifs/ and en/pricing/: JSON-LD prices differ');

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`Site checks OK (${PAGES.length} pages).`);
