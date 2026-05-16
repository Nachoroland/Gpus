/**
 * scrapers.js
 * One scraper per store. Each returns an array of:
 * { name, price, url, store, inStock }
 *
 * Strategy:
 *  - PcComponentes / Coolmod / LDLC: axios + cheerio (fast, no JS needed)
 *  - Deplatec: playwright (JS-rendered)
 *  - All scrapers accept a `keywords` array and `exclude` array
 */

const axios = require('axios');
const cheerio = require('cheerio');

// ─── SHARED HEADERS ────────────────────────────────────────────────────────
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept-Language': 'es-ES,es;q=0.9',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parsePrice(str) {
  if (!str) return null;
  const clean = str.replace(/[^\d,\.]/g, '').replace(',', '.');
  const n = parseFloat(clean);
  return isNaN(n) ? null : n;
}

function matchesKeywords(text, keywords, exclude) {
  const lower = text.toLowerCase();
  const hasAll = keywords.every((k) => lower.includes(k.toLowerCase()));
  const hasExcluded = exclude.some((e) => lower.includes(e.toLowerCase()));
  return hasAll && !hasExcluded;
}

// ─── PCCOMPONENTES ──────────────────────────────────────────────────────────
async function scrapePcComponentes(keywords, exclude = []) {
  const query = keywords.join(' ');
  const url = `https://www.pccomponentes.com/buscar/?query=${encodeURIComponent(query)}&or-relevance`;

  try {
    const { data } = await axios.get(url, { headers: HEADERS, timeout: 15000 });
    const $ = cheerio.load(data);
    const results = [];

    $('article.c-product-card, div[data-testid="product-card"]').each((_, el) => {
      const name = $(el).find('[class*="product-title"], [class*="title"], h2, h3').first().text().trim();
      if (!name || !matchesKeywords(name, keywords, exclude)) return;

      const priceRaw = $(el).find('[class*="price"], [data-testid*="price"]').first().text().trim();
      const price = parsePrice(priceRaw);
      if (!price) return;

      const relHref = $(el).find('a').first().attr('href') || '';
      const productUrl = relHref.startsWith('http')
        ? relHref
        : `https://www.pccomponentes.com${relHref}`;

      const stockText = $(el).find('[class*="stock"], [class*="disponib"]').text().toLowerCase();
      const inStock = !stockText.includes('no disponible') && !stockText.includes('agotado');

      results.push({ name, price, url: productUrl, store: 'PcComponentes', inStock });
    });

    return results;
  } catch (err) {
    console.error(`[PcComponentes] Error scraping "${query}":`, err.message);
    return [];
  }
}

// ─── COOLMOD ────────────────────────────────────────────────────────────────
async function scrapeCoolmod(keywords, exclude = []) {
  const query = keywords.join(' ');
  const url = `https://www.coolmod.com/busqueda?q=${encodeURIComponent(query)}`;

  try {
    const { data } = await axios.get(url, { headers: HEADERS, timeout: 15000 });
    const $ = cheerio.load(data);
    const results = [];

    $('.productList .product, .product-item, [class*="product-card"]').each((_, el) => {
      const name = $(el).find('.productName, .product-title, h2, h3').first().text().trim();
      if (!name || !matchesKeywords(name, keywords, exclude)) return;

      const priceRaw = $(el).find('.productPrice, .price, [class*="price"]').first().text().trim();
      const price = parsePrice(priceRaw);
      if (!price) return;

      const relHref = $(el).find('a').first().attr('href') || '';
      const productUrl = relHref.startsWith('http')
        ? relHref
        : `https://www.coolmod.com${relHref}`;

      const stockText = $(el).find('[class*="stock"], [class*="disponib"]').text().toLowerCase();
      const inStock = !stockText.includes('no disponible') && !stockText.includes('agotado');

      results.push({ name, price, url: productUrl, store: 'Coolmod', inStock });
    });

    return results;
  } catch (err) {
    console.error(`[Coolmod] Error scraping "${query}":`, err.message);
    return [];
  }
}

// ─── LDLC ───────────────────────────────────────────────────────────────────
async function scrapeLDLC(keywords, exclude = []) {
  const query = keywords.join(' ');
  const url = `https://www.ldlc.com/es-es/recherche/${encodeURIComponent(query)}/`;

  try {
    const { data } = await axios.get(url, { headers: HEADERS, timeout: 15000 });
    const $ = cheerio.load(data);
    const results = [];

    $('.listing-product li.pdt-item, article.product').each((_, el) => {
      const name = $(el).find('.title-3, h3, .pdt-desc').first().text().trim();
      if (!name || !matchesKeywords(name, keywords, exclude)) return;

      const priceRaw = $(el).find('.price, .price-box, [class*="price"]').first().text().trim();
      const price = parsePrice(priceRaw);
      if (!price) return;

      const relHref = $(el).find('a').first().attr('href') || '';
      const productUrl = relHref.startsWith('http')
        ? relHref
        : `https://www.ldlc.com${relHref}`;

      const stockEl = $(el).find('[class*="stock"], [class*="dispo"]').text().toLowerCase();
      const inStock = !stockEl.includes('agotado') && !stockEl.includes('no disponible');

      results.push({ name, price, url: productUrl, store: 'LDLC', inStock });
    });

    return results;
  } catch (err) {
    console.error(`[LDLC] Error scraping "${query}":`, err.message);
    return [];
  }
}

// ─── DEPLATEC (JS-rendered — uses Playwright) ──────────────────────────────
async function scrapeDeplatec(keywords, exclude = []) {
  let playwright, browser;
  const query = keywords.join(' ');

  try {
    playwright = require('playwright');
    browser = await playwright.chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.setExtraHTTPHeaders(HEADERS);

    const url = `https://www.deplatec.es/search?controller=search&s=${encodeURIComponent(query)}`;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForSelector('.product-miniature, .product_list article', { timeout: 8000 }).catch(() => {});

    const html = await page.content();
    const $ = cheerio.load(html);
    const results = [];

    $('.product-miniature, .product_list article').each((_, el) => {
      const name = $(el).find('.product-title, h2, h3').first().text().trim();
      if (!name || !matchesKeywords(name, keywords, exclude)) return;

      const priceRaw = $(el).find('.price, [class*="price"]').first().text().trim();
      const price = parsePrice(priceRaw);
      if (!price) return;

      const relHref = $(el).find('a').first().attr('href') || '';
      const productUrl = relHref.startsWith('http') ? relHref : `https://www.deplatec.es${relHref}`;

      const stockText = $(el).find('[class*="stock"], [class*="dispo"]').text().toLowerCase();
      const inStock = !stockText.includes('agotado') && !stockText.includes('no disponible');

      results.push({ name, price, url: productUrl, store: 'Deplatec', inStock });
    });

    return results;
  } catch (err) {
    console.error(`[Deplatec] Error scraping "${query}":`, err.message);
    return [];
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

// ─── EXPORTS ────────────────────────────────────────────────────────────────
module.exports = {
  scrapePcComponentes,
  scrapeCoolmod,
  scrapeLDLC,
  scrapeDeplatec,
  matchesKeywords,
  parsePrice,
  sleep,
};
