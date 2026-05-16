/**
 * notifications.js
 * Manages Web Push subscriptions and sends notifications when
 * price errors or hot deals are detected.
 *
 * Flow:
 *  1. Frontend asks permission → subscribes via /api/push/subscribe
 *  2. Backend stores subscription in data/subscriptions.json
 *  3. After every scan, sendAlerts() fires push to all subscribers
 *     for any NEW deals not seen in the previous scan
 */

require('dotenv').config();
const webpush = require('web-push');
const fs      = require('fs');
const path    = require('path');

const SUBS_PATH    = path.join(__dirname, '../data/subscriptions.json');
const SEEN_PATH    = path.join(__dirname, '../data/seen-deals.json');
const DATA_DIR     = path.join(__dirname, '../data');

// ─── VAPID SETUP ─────────────────────────────────────────────────────────────
const VAPID_PUBLIC  = process.env.VAPID_PUBLIC_KEY  || '';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY || '';
const VAPID_EMAIL   = process.env.VAPID_EMAIL       || 'mailto:admin@gpubot.local';

if (VAPID_PUBLIC && VAPID_PRIVATE) {
  webpush.setVapidDetails(VAPID_EMAIL, VAPID_PUBLIC, VAPID_PRIVATE);
  console.log('[PUSH] VAPID keys loaded ✓');
} else {
  console.warn('[PUSH] ⚠ VAPID keys not set. Run: node src/generate-vapid.js');
}

// ─── PERSISTENCE ─────────────────────────────────────────────────────────────
function loadJSON(filePath, defaultVal) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {}
  return defaultVal;
}

function saveJSON(filePath, data) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

// ─── SUBSCRIPTIONS ───────────────────────────────────────────────────────────

/** Save a new push subscription */
function addSubscription(subscription) {
  const subs = loadJSON(SUBS_PATH, []);
  // Avoid duplicates by endpoint
  const exists = subs.some((s) => s.endpoint === subscription.endpoint);
  if (!exists) {
    subs.push({ ...subscription, createdAt: new Date().toISOString() });
    saveJSON(SUBS_PATH, subs);
    console.log(`[PUSH] New subscriber. Total: ${subs.length}`);
  }
  return !exists;
}

/** Remove a subscription (unsubscribe) */
function removeSubscription(endpoint) {
  let subs = loadJSON(SUBS_PATH, []);
  const before = subs.length;
  subs = subs.filter((s) => s.endpoint !== endpoint);
  saveJSON(SUBS_PATH, subs);
  console.log(`[PUSH] Unsubscribed. Total: ${subs.length} (removed: ${before - subs.length})`);
}

/** Get all active subscriptions */
function getSubscriptions() {
  return loadJSON(SUBS_PATH, []);
}

/** Count active subscriptions */
function countSubscriptions() {
  return getSubscriptions().length;
}

// ─── DEDUPLICATION ───────────────────────────────────────────────────────────
/** Returns a stable key for a deal to detect if we already notified it */
function dealKey(deal) {
  return `${deal.itemId}::${deal.store}::${deal.price}`;
}

function loadSeenDeals() {
  return new Set(loadJSON(SEEN_PATH, []));
}

function saveSeenDeals(set) {
  // Keep only last 500 to avoid unbounded growth
  const arr = [...set].slice(-500);
  saveJSON(SEEN_PATH, arr);
}

// ─── SEND PUSH ───────────────────────────────────────────────────────────────

/**
 * Send a single push notification to all subscribers.
 * @param {object} payload  { title, body, url, tag }
 */
async function sendToAll(payload) {
  const subs = getSubscriptions();
  if (!subs.length) return;
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) {
    console.warn('[PUSH] Skipping — VAPID keys not configured.');
    return;
  }

  const message = JSON.stringify(payload);
  const dead = [];

  await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(sub, message, {
          TTL: 3600, // notification lives 1h if device is offline
        });
      } catch (err) {
        if (err.statusCode === 410 || err.statusCode === 404) {
          // Subscription expired or invalid — remove it
          dead.push(sub.endpoint);
        } else {
          console.error(`[PUSH] Send error (${sub.endpoint.slice(-20)}):`, err.message);
        }
      }
    })
  );

  // Cleanup dead subscriptions
  if (dead.length) {
    let subs2 = getSubscriptions().filter((s) => !dead.includes(s.endpoint));
    saveJSON(SUBS_PATH, subs2);
    console.log(`[PUSH] Removed ${dead.length} expired subscription(s).`);
  }
}

/**
 * After a scan completes, compare new deals against previously seen ones.
 * Send a push notification for each NEW error/hot deal.
 */
async function sendAlerts(deals) {
  if (!deals || !deals.length) return;

  const seen    = loadSeenDeals();
  const newSeen = new Set(seen);

  // Filter to only new errors/hot deals
  const newDeals = deals.filter((d) => {
    if (!d.isError && !d.isHot) return false;
    const key = dealKey(d);
    if (seen.has(key)) return false;
    newSeen.add(key);
    return true;
  });

  if (!newDeals.length) {
    console.log('[PUSH] No new deals to notify.');
    saveSeenDeals(newSeen);
    return;
  }

  console.log(`[PUSH] Sending notifications for ${newDeals.length} new deal(s)...`);

  // Group: send one summary notification if many deals, individual if few
  if (newDeals.length === 1) {
    const d = newDeals[0];
    const label = d.isHot ? '🔥 HOT DEAL' : '⚠️ ERROR DE PRECIO';
    await sendToAll({
      title: `[GPUBOT] ${label} — ${d.category}`,
      body:  `${d.name} · ${d.price}€ (ref: ${d.refPrice}€) · -${d.discount}% · ${d.store}`,
      url:   d.url || buildFallbackUrl(d),
      tag:   dealKey(d),
      icon:  '/icon-192.png',
      badge: '/icon-192.png',
    });
  } else {
    // Summarised notification
    const errors = newDeals.filter((d) => d.isError && !d.isHot).length;
    const hot    = newDeals.filter((d) => d.isHot).length;
    const parts  = [];
    if (hot)    parts.push(`${hot} hot deal${hot > 1 ? 's' : ''}`);
    if (errors) parts.push(`${errors} error${errors > 1 ? 's' : ''} de precio`);

    await sendToAll({
      title: `[GPUBOT] ${newDeals.length} nuevas alertas`,
      body:  parts.join(' · ') + ' — pulsa para ver',
      url:   '/',
      tag:   'gpubot-summary',
      icon:  '/icon-192.png',
      badge: '/icon-192.png',
    });
  }

  saveSeenDeals(newSeen);
}

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function buildFallbackUrl(deal) {
  const q = encodeURIComponent((deal.name || deal.itemId || '').trim());
  const store = (deal.store || '').toLowerCase();
  if (store.includes('pccomponentes')) return `https://www.pccomponentes.com/buscar/?query=${q}`;
  if (store.includes('coolmod'))       return `https://www.coolmod.com/busqueda?q=${q}`;
  if (store.includes('ldlc'))          return `https://www.ldlc.com/es-es/recherche/${q}/`;
  if (store.includes('deplatec'))      return `https://www.deplatec.es/search?controller=search&s=${q}`;
  return `https://www.google.com/search?q=${encodeURIComponent(deal.name + ' comprar')}`;
}

module.exports = {
  addSubscription,
  removeSubscription,
  getSubscriptions,
  countSubscriptions,
  sendAlerts,
  sendToAll,
  VAPID_PUBLIC,
};
