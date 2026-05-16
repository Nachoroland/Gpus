/**
 * scraper.js
 * Orchestrates all store scrapers for every article in articles.json.
 * Detects price errors, writes results to data/results.json
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pLimit = require('p-limit');

const { scrapePcComponentes, scrapeCoolmod, scrapeLDLC, scrapeDeplatec, sleep } = require('./scrapers');

const ARTICLES_PATH = path.join(__dirname, '../config/articles.json');
const RESULTS_PATH  = path.join(__dirname, '../data/results.json');
const DATA_DIR      = path.join(__dirname, '../data');

// Error price threshold: deal if currentPrice <= refPrice * THRESHOLD
const ERROR_THRESHOLD = parseFloat(process.env.ERROR_THRESHOLD || '0.80'); // 80% of ref = 20% off
const HOT_THRESHOLD   = parseFloat(process.env.HOT_THRESHOLD   || '0.65'); // 65% of ref = 35% off
const CONCURRENCY     = parseInt(process.env.CONCURRENCY       || '3');    // parallel requests per store

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ─── SCRAPE ONE ITEM ACROSS ALL STORES ──────────────────────────────────────
async function scrapeItem(item, categoryId) {
  const { id, keywords, exclude, refPrice } = item;
  const allResults = [];

  // Run all stores in parallel (with concurrency limit applied upstream)
  const [pcc, cool, ldlc, dep] = await Promise.allSettled([
    scrapePcComponentes(keywords, exclude),
    scrapeCoolmod(keywords, exclude),
    scrapeLDLC(keywords, exclude),
    scrapeDeplatec(keywords, exclude),
  ]);

  [pcc, cool, ldlc, dep].forEach((settled) => {
    if (settled.status === 'fulfilled') allResults.push(...settled.value);
  });

  // Enrich with deal metadata
  const enriched = allResults.map((r) => {
    const discount = refPrice ? Math.round((1 - r.price / refPrice) * 100) : 0;
    const ratio = refPrice ? r.price / refPrice : 1;
    return {
      ...r,
      itemId: id,
      category: categoryId,
      refPrice,
      discount,
      isError:  ratio <= ERROR_THRESHOLD,
      isHot:    ratio <= HOT_THRESHOLD,
      scrapedAt: new Date().toISOString(),
    };
  });

  // Sort by price ascending
  enriched.sort((a, b) => a.price - b.price);

  return enriched;
}

// ─── MAIN SCAN ───────────────────────────────────────────────────────────────
async function runScan() {
  console.log(`\n[GPUBOT] Starting scan at ${new Date().toLocaleString('es-ES')}`);
  console.log(`[GPUBOT] Error threshold: ≤${Math.round(ERROR_THRESHOLD * 100)}% of reference price`);

  const articles = JSON.parse(fs.readFileSync(ARTICLES_PATH, 'utf8'));
  const limit = pLimit(CONCURRENCY);
  const scanStart = Date.now();

  // Flatten all items with their category
  const tasks = [];
  for (const [catId, cat] of Object.entries(articles)) {
    for (const section of cat.sections) {
      for (const item of section.items) {
        tasks.push({ item, catId, section: section.title });
      }
    }
  }

  console.log(`[GPUBOT] Scanning ${tasks.length} items across 4 stores...`);

  const allDeals = [];
  let done = 0;

  await Promise.all(
    tasks.map(({ item, catId }) =>
      limit(async () => {
        const results = await scrapeItem(item, catId);
        allDeals.push(...results);
        done++;
        if (done % 10 === 0 || done === tasks.length) {
          process.stdout.write(`\r[GPUBOT] Progress: ${done}/${tasks.length} items`);
        }
        await sleep(300); // polite delay between requests
      })
    )
  );

  console.log('\n[GPUBOT] Scan complete.');

  // Summarise
  const errors = allDeals.filter((d) => d.isError);
  const hot    = allDeals.filter((d) => d.isHot);
  console.log(`[GPUBOT] Found ${allDeals.length} total listings`);
  console.log(`[GPUBOT] Price errors detected: ${errors.length}`);
  console.log(`[GPUBOT] Hot deals (≥35% off): ${hot.length}`);

  const output = {
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - scanStart,
    threshold: ERROR_THRESHOLD,
    totalListings: allDeals.length,
    errorCount: errors.length,
    hotCount: hot.length,
    deals: allDeals,
  };

  fs.writeFileSync(RESULTS_PATH, JSON.stringify(output, null, 2));
  console.log(`[GPUBOT] Results saved to ${RESULTS_PATH}`);

  return output;
}

// Run directly if called as main
if (require.main === module) {
  runScan().catch(console.error);
}

module.exports = { runScan };
