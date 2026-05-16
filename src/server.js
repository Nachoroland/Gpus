/**
 * server.js  v3.0
 * Express API + Web Push notifications
 */

require('dotenv').config();
const express  = require('express');
const cors     = require('cors');
const cron     = require('node-cron');
const fs       = require('fs');
const path     = require('path');
const { runScan }          = require('./scraper');
const {
  addSubscription,
  removeSubscription,
  countSubscriptions,
  sendAlerts,
  VAPID_PUBLIC,
} = require('./notifications');

const app  = express();
const PORT = process.env.PORT || 3000;

const RESULTS_PATH  = path.join(__dirname, '../data/results.json');
const ARTICLES_PATH = path.join(__dirname, '../config/articles.json');

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

// ─── STATE ────────────────────────────────────────────────────────────────────
let scanState = { running: false, lastScan: null, error: null };

// ─── HELPERS ──────────────────────────────────────────────────────────────────
function loadResults() {
  try {
    if (fs.existsSync(RESULTS_PATH))
      return JSON.parse(fs.readFileSync(RESULTS_PATH, 'utf8'));
  } catch (_) {}
  return null;
}

async function doScan() {
  scanState.running = true;
  scanState.error   = null;
  try {
    const result = await runScan();
    scanState.lastScan = new Date().toISOString();
    // Fire push notifications for new deals
    if (result && result.deals) await sendAlerts(result.deals);
  } catch (err) {
    scanState.error = err.message;
    console.error('[SERVER] Scan error:', err);
  } finally {
    scanState.running = false;
  }
}

// ─── PUSH NOTIFICATION ROUTES ─────────────────────────────────────────────────

// Return the VAPID public key so the frontend can subscribe
app.get('/api/push/vapid-key', (req, res) => {
  if (!VAPID_PUBLIC) {
    return res.status(503).json({ error: 'VAPID keys not configured. Run: node src/generate-vapid.js' });
  }
  res.json({ publicKey: VAPID_PUBLIC });
});

// Save a new push subscription
app.post('/api/push/subscribe', (req, res) => {
  const sub = req.body;
  if (!sub || !sub.endpoint) return res.status(400).json({ error: 'Invalid subscription object.' });
  const isNew = addSubscription(sub);
  res.json({ ok: true, isNew, subscribers: countSubscriptions() });
});

// Remove a subscription (user unsubscribed)
app.post('/api/push/unsubscribe', (req, res) => {
  const { endpoint } = req.body;
  if (!endpoint) return res.status(400).json({ error: 'Missing endpoint.' });
  removeSubscription(endpoint);
  res.json({ ok: true, subscribers: countSubscriptions() });
});

// Test: send a test push to all subscribers
app.post('/api/push/test', async (req, res) => {
  const { sendToAll } = require('./notifications');
  try {
    await sendToAll({
      title: '[GPUBOT] 🔔 Test de notificación',
      body:  '¡Las notificaciones funcionan! Recibirás alertas cuando haya errores de precio.',
      url:   '/',
      tag:   'gpubot-test',
      icon:  '/icon-192.png',
    });
    res.json({ ok: true, sent: countSubscriptions() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── EXISTING ROUTES ──────────────────────────────────────────────────────────

app.get('/api/results', (req, res) => {
  const data = loadResults();
  if (!data) return res.status(404).json({ error: 'No scan data yet.' });
  const { category, store, onlyErrors, onlyHot, minDiscount } = req.query;
  let deals = data.deals || [];
  if (category)          deals = deals.filter((d) => d.category === category.toUpperCase());
  if (store)             deals = deals.filter((d) => d.store.toLowerCase() === store.toLowerCase());
  if (onlyErrors === '1') deals = deals.filter((d) => d.isError);
  if (onlyHot    === '1') deals = deals.filter((d) => d.isHot);
  if (minDiscount)       deals = deals.filter((d) => d.discount >= parseInt(minDiscount));
  res.json({ ...data, deals });
});

app.get('/api/errors', (req, res) => {
  const data = loadResults();
  if (!data) return res.status(404).json({ error: 'No scan data yet.' });
  const errors = (data.deals || []).filter((d) => d.isError).sort((a, b) => b.discount - a.discount);
  res.json({ scannedAt: data.scannedAt, errorCount: errors.length, errors });
});

app.get('/api/categories', (req, res) => {
  try {
    res.json(JSON.parse(fs.readFileSync(ARTICLES_PATH, 'utf8')));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/categories', (req, res) => {
  try {
    fs.writeFileSync(ARTICLES_PATH, JSON.stringify(req.body, null, 2));
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/scan', async (req, res) => {
  if (scanState.running) return res.status(409).json({ error: 'Scan already running.' });
  res.json({ ok: true, message: 'Scan started' });
  doScan();
});

app.get('/api/status', (req, res) => {
  const data = loadResults();
  res.json({
    ...scanState,
    lastScan:      data?.scannedAt || null,
    totalListings: data?.totalListings || 0,
    errorCount:    data?.errorCount || 0,
    hotCount:      data?.hotCount || 0,
    threshold:     data?.threshold || 0.8,
    subscribers:   countSubscriptions(),
    pushEnabled:   !!VAPID_PUBLIC,
  });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// ─── CRON ─────────────────────────────────────────────────────────────────────
const CRON_SCHEDULE = process.env.CRON_SCHEDULE || '*/30 * * * *';
cron.schedule(CRON_SCHEDULE, () => {
  if (scanState.running) { console.log('[CRON] Skipping — already running'); return; }
  console.log('[CRON] Scheduled scan starting...');
  doScan();
});

// ─── START ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n╔══════════════════════════════════════════╗`);
  console.log(`║   GPUBOT Price Tracker — v3.0 (Push)    ║`);
  console.log(`║   http://localhost:${PORT}                 ║`);
  console.log(`║   Push subscribers: ${String(countSubscriptions()).padEnd(18)}║`);
  console.log(`╚══════════════════════════════════════════╝\n`);
  if (!VAPID_PUBLIC) console.log('  ⚠  Run: node src/generate-vapid.js   then add keys to .env\n');

  if (!fs.existsSync(RESULTS_PATH)) {
    console.log('[SERVER] No data — running initial scan...');
    doScan();
  }
});
