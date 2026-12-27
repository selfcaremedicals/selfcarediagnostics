/* file: service-worker.js */
/**
 * Selfcare Diagnostics - Service Worker v26.8.0
 * Features:
 * - Global Broadcast Background & Lock-Screen Heads-Up Notifications (Captains + Customers)
 * - In-App + Outside-App Mobile Notification Bridge (FCM + SW showNotification + Bell Sync)
 * - Same-house household grouping in background order polling (Primary ₹200/₹300 + Extra Patient ₹50)
 * - App Icon Badge support (UPDATE_APP_BADGE via navigator.setAppBadge)
 * - Network-First fresh fetch for auth.js, bookings.js, api.js, home-collection.js, technician.js & Festival assets
 */

importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: "AIzaSyDGu9ZYCjHPVU4kZC2jADqoxcc4NLoNB3s",
  authDomain: "selfcare-diagnostics-84a53.firebaseapp.com",
  projectId: "selfcare-diagnostics-84a53",
  storageBucket: "selfcare-diagnostics-84a53.firebasestorage.app",
  messagingSenderId: "660066717689",
  appId: "1:660066717689:web:d80396d5cd05300deeb728"
});

const swMessaging = firebase.messaging();

const CACHE_VERSION = '26.8.0';
const CACHE_NAME = `selfcare-cache-v${CACHE_VERSION}`;
const MAX_DISPATCH_RADIUS_KM = 10;
const MAX_BG_RING_CYCLES = 40;
const MAX_BG_RING_TIMERS = 25;
const BG_RING_INTERVAL_MS = 2500;
const BG_POLL_TIMEOUT_MS = 8000;

const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './login.html',
  './customer.html',
  './tests.html',
  './packages.html',
  './cart.html',
  './refer.html',
  './reports.html',
  './bookings.html',
  './profile.html',
  './admin.html',
  './technician.html',
  './home-collection.html',
  './hclab.html',
  './wallet.html',
  './ild.html',
  './newbookings.html',
  './pdf.html',
  './upi-pay.html',
  './membership.html',
  './blood.html',
  './manifest.json',
  './assets/css/global.css',
  './assets/css/components.css',
  './assets/css/responsive.css',
  './assets/css/festival.css',
  './assets/css/login.css',
  './assets/css/customer.css',
  './assets/css/tests.css',
  './assets/css/packages.css',
  './assets/css/cart.css',
  './assets/css/refer.css',
  './assets/css/reports.css',
  './assets/css/bookings.css',
  './assets/css/profile.css',
  './assets/css/admin.css',
  './assets/css/technician.css',
  './assets/css/home-collection.css',
  './assets/css/wallet.css',
  './assets/css/ild.css',
  './assets/css/newbookings.css',
  './assets/css/pdf.css',
  './assets/css/membership.css',
  './assets/css/blood.css',
  './assets/js/config.js',
  './assets/js/festival-theme.js',
  './assets/js/login.js',
  './assets/js/api.js',
  './assets/js/utils.js',
  './assets/js/auth.js',
  './assets/js/ai-assistant.js',
  './assets/js/offline-db.js',
  './assets/js/offline-sync.js',
  './assets/js/app.js',
  './assets/js/customer.js',
  './assets/js/tests.js',
  './assets/js/packages.js',
  './assets/js/cart.js',
  './assets/js/refer.js',
  './assets/js/reports.js',
  './assets/js/bookings.js',
  './assets/js/profile.js',
  './assets/js/admin.js',
  './assets/js/technician.js',
  './assets/js/home-collection.js',
  './assets/js/hclab.js',
  './assets/js/wallet.js',
  './assets/js/ild.js',
  './assets/js/newbookings.js',
  './assets/js/pdf.js',
  './assets/js/membership.js',
  './assets/js/blood.js',
  './assets/images/logo.png',
  './assets/images/icon-192.png',
  './assets/images/icon-512.png'
];

let captainState = {
  isOnline: true,
  notificationsEnabled: true,
  captainId: '',
  customerPhone: '',
  lat: null,
  lng: null,
  broadcastAll: true,
  apiUrl: 'https://script.google.com/macros/s/AKfycbwHZxUVCks3RIOyPe_3YM1Y6zrdUNhbYgGCXDUXk-La3Zy9SrJrITHcsbQZVHmHimUggQ/exec',
  declinedIds: [],
  acceptedIds: []
};

const bgRingTimers = new Map();
const recentPushKeys = new Map();

function isDuplicatePush(key, ttlMs = 15000) {
  if (!key) return false;
  const now = Date.now();
  for (const [k, exp] of recentPushKeys.entries()) {
    if (exp <= now) recentPushKeys.delete(k);
  }
  if (recentPushKeys.has(key)) return true;
  recentPushKeys.set(key, now + ttlMs);
  return false;
}

function stopBgNotificationLoop(bookingId) {
  const id = String(bookingId || '').trim();
  if (!id) return;
  if (bgRingTimers.has(id)) {
    clearInterval(bgRingTimers.get(id));
    bgRingTimers.delete(id);
  }
}

function stopAllBgNotificationLoops() {
  Array.from(bgRingTimers.keys()).forEach((id) => {
    stopBgNotificationLoop(id);
    closeBookingNotifications(id);
  });
}

function clearStaleFamilyNotifications() {
  stopAllBgNotificationLoops();
  return self.registration.getNotifications().then((list) => {
    list.forEach((n) => {
      const tag = String(n.tag || '');
      if (tag.startsWith('hc-pickup-') || tag.startsWith('hc-missed-')) {
        n.close();
      }
    });
  }).catch(() => {});
}

function enforceBgTimerCap() {
  while (bgRingTimers.size >= MAX_BG_RING_TIMERS) {
    const oldestKey = bgRingTimers.keys().next().value;
    if (!oldestKey) break;
    stopBgNotificationLoop(oldestKey);
  }
}

function closeBookingNotifications(bookingId) {
  const id = String(bookingId || '').trim();
  if (!id) return Promise.resolve();
  return self.registration.getNotifications({ tag: `hc-pickup-${id}` }).then((list) => {
    list.forEach((n) => n.close());
  }).catch(() => {});
}

function addUniqueId(listKey, bookingId) {
  const id = String(bookingId || '').trim();
  if (!id) return;
  if (!Array.isArray(captainState[listKey])) captainState[listKey] = [];
  if (!captainState[listKey].includes(id)) {
    captainState[listKey].push(id);
    if (captainState[listKey].length > 250) {
      captainState[listKey] = captainState[listKey].slice(-250);
    }
  }
}

function isBookingHandled(bookingId) {
  const id = String(bookingId || '').trim();
  if (!id) return false;
  const declined = Array.isArray(captainState.declinedIds) && captainState.declinedIds.includes(id);
  const accepted = Array.isArray(captainState.acceptedIds) && captainState.acceptedIds.includes(id);
  return declined || accepted;
}

function getLocalYmd(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDayLabel(rawDate) {
  const todayYmd = getLocalYmd(new Date());
  const tmrwObj = new Date();
  tmrwObj.setDate(tmrwObj.getDate() + 1);
  const tmrwYmd = getLocalYmd(tmrwObj);

  const clean = String(rawDate || '').trim();
  let ymd = '';
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) ymd = clean.slice(0, 10);
  else {
    const parsed = new Date(clean);
    if (!isNaN(parsed.getTime())) ymd = getLocalYmd(parsed);
  }

  if (ymd === tmrwYmd) return `Tomorrow (Nalaikku) • ${ymd}`;
  return `Today (Innaikku) • ${ymd || todayYmd}`;
}

function getHouseholdGroupKey(b) {
  const clean = String(b.collectionDate || b.date || b.appointmentDate || '').trim();
  const ymd = /^\d{4}-\d{2}-\d{2}/.test(clean) ? clean.slice(0, 10) : getLocalYmd(new Date());
  const phone = String(b.patientPhone || b.PatientPhone || '').replace(/\D/g, '').slice(-10);
  const addr = String(b.address || b.CollectionAddress || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 28);
  return `${ymd}|${phone || 'nophone'}|${addr || 'noaddr'}`;
}

function extractCustomerCoords(b) {
  const directLat = Number(b.latitude || b.lat || b.customerLat || b.destCoords?.lat || 0);
  const directLng = Number(b.longitude || b.lng || b.customerLng || b.destCoords?.lng || 0);
  if (directLat && directLng && !b.destCoords?.isFallback) {
    return { lat: directLat, lng: directLng };
  }

  const rawLoc = String(b.location?.link || b.location || b.customerLocation || b.gpsLocation || '').trim();
  if (!rawLoc) return null;

  const patterns = [
    /[?&](?:q|query|destination|ll)=(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/i,
    /@(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/,
    /(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/
  ];

  for (const regex of patterns) {
    const m = rawLoc.match(regex);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && lat !== 0 && lng !== 0) {
        return { lat, lng };
      }
    }
  }
  return null;
}

function getDistanceKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

function buildBookingNotificationDetails(bOrData) {
  const b = bOrData || {};
  const bookingId = String(b.bookingId || 'LIVE_ORDER').trim();
  const patientName = String(b.patientName || 'Customer').trim();
  const patientCount = Math.max(1, Number(b.patientCount || 1));
  const dateRaw = b.collectionDate || b.date || b.appointmentDate || getLocalYmd(new Date());
  const slotRaw = String(b.timeSlot || b.slot || 'Scheduled Slot').trim();
  const dayAndSlot = `${formatDayLabel(dateRaw)} • ${slotRaw}`;

  const coords = extractCustomerCoords(b);
  let distText = 'Location Match on Open';
  if (coords && captainState.lat && captainState.lng) {
    distText = `${getDistanceKm(Number(captainState.lat), Number(captainState.lng), coords.lat, coords.lng)} km`;
  }

  const mode = String(b.paymentMode || b.paymentMethod || '').toUpperCase();
  const payStatus = String(b.paymentStatus || '').toUpperCase();
  const isCash = (mode.includes('CASH') || mode.includes('COD') || mode.includes('DOORSTEP')) && payStatus !== 'PAID';
  const payText = isCash ? `Cash ₹${b.finalAmount || b.totalAmount || 0}` : 'Paid Online';
  const groupSuffix = patientCount > 1 ? ` (+${patientCount - 1} Same House • Earn ₹${b.groupEarning || (200 + (patientCount - 1) * 50)})` : '';

  const title = b.title || `🛵 NEW PICKUP (${distText}) • ${patientName}${groupSuffix}`;
  const body = b.body || `${dayAndSlot}\n${payText} • Tap to open & ring until Accept/Decline`;

  return { bookingId, title, body };
}

async function notifyOpenClientsAboutPush(payload) {
  const data = payload?.data || {};
  const notif = payload?.notification || {};
  const merged = { ...notif, ...data };
  const bookingId = String(merged.bookingId || '').trim();

  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  clients.forEach((client) => {
    client.postMessage({
      type: 'FCM_PUSH_RECEIVED',
      bookingId,
      payload: merged
    });
  });
}

async function showMobileNotification(opts = {}) {
  if (captainState.notificationsEnabled === false) return null;

  const title = String(opts.title || 'Selfcare Diagnostics').trim();
  const body = String(opts.body || '').trim();
  const tag = String(opts.tag || `selfcare-notif-${Date.now()}`).trim();
  const url = String(opts.url || './bookings.html').trim();
  const bookingId = String(opts.bookingId || '').trim();
  const isCaptainPickup = Boolean(opts.isCaptainPickup);

  const options = {
    body,
    icon: './assets/images/logo.png',
    badge: './assets/images/logo.png',
    tag,
    renotify: true,
    requireInteraction: isCaptainPickup ? true : Boolean(opts.requireInteraction),
    silent: false,
    vibrate: isCaptainPickup ? [800, 200, 800, 200, 900] : [250, 120, 250],
    data: { bookingId, url, type: opts.type || 'general' }
  };

  if (isCaptainPickup) {
    options.actions = [
      { action: 'accept', title: '✓ Accept Pickup' },
      { action: 'decline', title: '✕ Decline' }
    ];
  }

  return self.registration.showNotification(title, options);
}

function handleIncomingPushPayload(payload, fromForeground = false) {
  const data = payload?.data || {};
  const notif = payload?.notification || {};
  const merged = { ...notif, ...data };
  const bookingId = String(merged.bookingId || 'LIVE_ORDER').trim();
  const stage = String(merged.stage || merged.bookingStage || merged.status || '').trim();
  const pushType = String(merged.type || merged.audience || '').toLowerCase();

  const dedupKey = `${fromForeground ? 'fg' : 'bg'}:${bookingId}:${stage}:${merged.title || ''}`;
  if (isDuplicatePush(dedupKey, 8000)) {
    return Promise.resolve();
  }

  notifyOpenClientsAboutPush(payload).catch(() => {});

  // Customer booking / report update notifications (works both in-app and outside app)
  if (pushType === 'customer' || stage === 'SAMPLE_COLLECTED' || stage === 'COMPLETED' || stage === 'REPORT_READY' || stage === 'ASSIGNED') {
    const title = merged.title || `🧪 Booking Update (${bookingId})`;
    const body = merged.body || `Status updated to ${stage || 'LIVE'}. Tap to view.`;
    const targetUrl = stage === 'REPORT_READY'
      ? './reports.html'
      : `./bookings.html?id=${encodeURIComponent(bookingId)}`;

    return showMobileNotification({
      title,
      body,
      tag: `scd-customer-${bookingId}-${stage || 'upd'}`,
      url: targetUrl,
      bookingId,
      type: 'customer_stage'
    });
  }

  if (isBookingHandled(bookingId)) return Promise.resolve();

  if (data.status === 'MISSED' || data.action === 'ORDER_TAKEN') {
    stopBgNotificationLoop(bookingId);
    closeBookingNotifications(bookingId);
    return showMobileNotification({
      title: '⚠️ You missed that order',
      body: 'Another technician accepted this home collection order.',
      tag: `hc-missed-${bookingId}`,
      url: './home-collection.html',
      bookingId,
      type: 'missed'
    });
  }

  const details = buildBookingNotificationDetails(merged);
  const targetOpenUrl = `./home-collection.html?hc_action=open&bookingId=${encodeURIComponent(bookingId)}`;

  const showHeadsUp = () => {
    if (isBookingHandled(bookingId) || captainState.isOnline === false || captainState.notificationsEnabled === false) {
      stopBgNotificationLoop(bookingId);
      closeBookingNotifications(bookingId);
      return Promise.resolve();
    }
    return showMobileNotification({
      title: details.title,
      body: details.body,
      tag: `hc-pickup-${bookingId}`,
      url: targetOpenUrl,
      bookingId,
      isCaptainPickup: true,
      requireInteraction: true,
      type: 'captain_pickup'
    });
  };

  if (!fromForeground) {
    stopBgNotificationLoop(bookingId);
    enforceBgTimerCap();
    let ringCount = 0;
    const timer = setInterval(() => {
      ringCount++;
      if (ringCount > MAX_BG_RING_CYCLES) {
        stopBgNotificationLoop(bookingId);
        return;
      }
      showHeadsUp();
    }, BG_RING_INTERVAL_MS);
    bgRingTimers.set(bookingId, timer);
  }

  return showHeadsUp();
}

swMessaging.onBackgroundMessage((payload) => {
  return handleIncomingPushPayload(payload, false);
});

async function checkNearbyOrdersInBackground() {
  if (captainState.notificationsEnabled === false) return;
  if (!captainState.apiUrl) return;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), BG_POLL_TIMEOUT_MS) : null;

  try {
    const todayYmd = getLocalYmd(new Date());
    const tmrw = new Date();
    tmrw.setDate(tmrw.getDate() + 1);
    const tomorrowYmd = getLocalYmd(tmrw);

    const url = new URL(captainState.apiUrl);
    url.searchParams.append('action', 'getPendingHomeCollections');

    const res = await fetch(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      signal: controller ? controller.signal : undefined,
      body: JSON.stringify({
        action: 'getPendingHomeCollections',
        todayDate: todayYmd,
        tomorrowDate: tomorrowYmd,
        customerOnly: true,
        broadcastAll: true,
        captainId: captainState.captainId,
        lat: captainState.lat,
        lng: captainState.lng
      })
    });

    if (!res.ok) return;
    const json = await res.json();
    const data = (json && json.data !== undefined) ? json.data : json;
    const list = data?.bookings || data?.data || (Array.isArray(data) ? data : []);
    if (!Array.isArray(list)) return;

    const hasCaptainCoords = Number.isFinite(Number(captainState.lat)) &&
      Number.isFinite(Number(captainState.lng)) &&
      Number(captainState.lat) !== 0 &&
      Number(captainState.lng) !== 0;

    const householdGroups = new Map();
    let pendingCount = 0;

    for (const b of list) {
      if (!b || !b.bookingId) continue;
      if (isBookingHandled(b.bookingId)) continue;

      const status = String(b.bookingStatus || 'CONFIRMED').toUpperCase();
      if (status === 'COMPLETED' || status === 'CANCELLED' || status === 'TECHNICIAN_ASSIGNED') continue;

      const assignedId = String(b.assignedTechId || b.captainId || '').trim();
      if (assignedId) continue;

      if (hasCaptainCoords) {
        const custCoords = extractCustomerCoords(b);
        if (custCoords) {
          const distKm = getDistanceKm(
            Number(captainState.lat),
            Number(captainState.lng),
            custCoords.lat,
            custCoords.lng
          );
          if (distKm > MAX_DISPATCH_RADIUS_KM) continue;
        }
      }

      const pts = Math.max(1, Number(b.patientCount || 1));
      pendingCount += pts;

      const hKey = getHouseholdGroupKey(b);
      if (!householdGroups.has(hKey)) {
        householdGroups.set(hKey, {
          ...b,
          patientCount: pts,
          finalAmount: Number(b.finalAmount || b.totalAmount || 0)
        });
      } else {
        const existing = householdGroups.get(hKey);
        existing.patientCount += pts;
        existing.finalAmount += Number(b.finalAmount || b.totalAmount || 0);
      }
    }

    for (const grp of householdGroups.values()) {
      grp.groupEarning = 200 + (Math.max(0, grp.patientCount - 1) * 50);
      const details = buildBookingNotificationDetails(grp);

      await showMobileNotification({
        title: details.title,
        body: details.body,
        tag: `hc-pickup-${grp.bookingId}`,
        url: `./home-collection.html?hc_action=open&bookingId=${encodeURIComponent(grp.bookingId)}`,
        bookingId: grp.bookingId,
        isCaptainPickup: true,
        requireInteraction: true,
        type: 'captain_pickup'
      });
    }

    if ('setAppBadge' in self.navigator) {
      if (pendingCount > 0) self.navigator.setAppBadge(pendingCount).catch(() => {});
      else if (self.navigator.clearAppBadge) self.navigator.clearAppBadge().catch(() => {});
    }
  } catch (e) {} finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cachePromises = ASSETS_TO_CACHE.map(async (url) => {
        try {
          const response = await fetch(url, { cache: 'reload' });
          if (response.ok) await cache.put(url, response);
        } catch (err) {}
      });
      await Promise.all(cachePromises);
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== CACHE_NAME) return caches.delete(cacheName);
        })
      );
    }).then(async () => {
      await self.clients.claim();
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      clients.forEach((client) => {
        client.postMessage({ type: 'SW_UPDATED', version: `v${CACHE_VERSION}` });
      });
    })
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  const { type, bookingId } = event.data;

  if (type === 'SKIP_WAITING' || event.data.action === 'skipWaiting') {
    self.skipWaiting();
  }
  if (type === 'SHOW_APP_NOTIFICATION') {
    const p = event.data.payload || event.data;
    event.waitUntil(
      handleIncomingPushPayload({ data: p, notification: { title: p.title, body: p.body } }, true)
    );
  }
  if (type === 'CAPTAIN_STATE_SYNC') {
    const prevDeclined = Array.isArray(captainState.declinedIds) ? captainState.declinedIds : [];
    const prevAccepted = Array.isArray(captainState.acceptedIds) ? captainState.acceptedIds : [];
    captainState = { ...captainState, ...event.data };
    captainState.declinedIds = Array.from(new Set([...prevDeclined, ...(event.data.declinedIds || [])]));
    captainState.acceptedIds = Array.from(new Set([...prevAccepted, ...(event.data.acceptedIds || [])]));

    if (captainState.isOnline === false || captainState.notificationsEnabled === false) {
      stopAllBgNotificationLoops();
    }
  }
  if (type === 'CLEAR_ALL_BG_RINGS') {
    stopAllBgNotificationLoops();
  }
  if (type === 'CLEAR_STALE_FAMILY_CACHE') {
    event.waitUntil(clearStaleFamilyNotifications());
  }
  if (type === 'STOP_BG_RING' || type === 'CLEAR_BOOKING_ALERT') {
    stopBgNotificationLoop(bookingId);
    closeBookingNotifications(bookingId);
  }
  if (type === 'MARK_BOOKING_HANDLED' && bookingId) {
    const mode = event.data.status === 'ACCEPTED' ? 'acceptedIds' : 'declinedIds';
    addUniqueId(mode, bookingId);
    stopBgNotificationLoop(bookingId);
    closeBookingNotifications(bookingId);
  }
  if (type === 'UPDATE_APP_BADGE' && 'setAppBadge' in self.navigator) {
    const count = Math.max(0, Number(event.data.count || 0));
    if (count > 0) self.navigator.setAppBadge(count).catch(() => {});
    else if (self.navigator.clearAppBadge) self.navigator.clearAppBadge().catch(() => {});
  }
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'selfcare-captain-poll') {
    event.waitUntil(checkNearbyOrdersInBackground());
  }
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'selfcare-captain-poll') {
    event.waitUntil(checkNearbyOrdersInBackground());
  }
});

self.addEventListener('notificationclose', (event) => {
  const bookingId = event.notification?.data?.bookingId;
  if (bookingId) {
    stopBgNotificationLoop(bookingId);
    closeBookingNotifications(bookingId);
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const action = event.action || '';
  const bookingId = String(data.bookingId || '').trim();

  if (bookingId) {
    stopBgNotificationLoop(bookingId);
    closeBookingNotifications(bookingId);
  }

  if (action === 'decline' && bookingId) {
    addUniqueId('declinedIds', bookingId);
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
        clientList.forEach((client) => {
          client.postMessage({ type: 'CAPTAIN_POPUP_ACTION', action: 'decline', bookingId });
        });
      })
    );
    return;
  }

  if (action === 'accept' && bookingId) {
    addUniqueId('acceptedIds', bookingId);
  }

  let targetUrl = data.url || './home-collection.html';
  if (action === 'accept' && bookingId) {
    targetUrl = `./home-collection.html?hc_action=accept&bookingId=${encodeURIComponent(bookingId)}`;
  } else if (bookingId && data.type === 'captain_pickup') {
    targetUrl = `./home-collection.html?hc_action=open&bookingId=${encodeURIComponent(bookingId)}`;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          if (bookingId) {
            client.postMessage({
              type: 'CAPTAIN_POPUP_ACTION',
              action: action === 'accept' ? 'accept' : 'open',
              bookingId
            });
          }
          if (client.url && client.url.includes('home-collection.html')) {
            return client.focus();
          }
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;

  if (
    url.origin !== location.origin ||
    url.pathname.includes('/exec') ||
    url.pathname.includes('/api/') ||
    url.search.includes('action=') ||
    url.hostname.includes('script.google.com') ||
    url.hostname.includes('script.googleusercontent.com') ||
    url.hostname.includes('razorpay.com') ||
    url.hostname.includes('wa.me') ||
    url.hostname.includes('whatsapp.com') ||
    url.hostname.includes('qrserver.com') ||
    url.hostname.includes('cdnjs.cloudflare.com') ||
    url.hostname.includes('gstatic.com') ||
    url.hostname.includes('googleapis.com') ||
    url.protocol.startsWith('chrome-extension')
  ) {
    return;
  }

  const isLocalDev = Boolean(
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.port !== '' ||
    url.protocol === 'file:'
  );

  if (isLocalDev) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' }).catch(() => caches.match(event.request, { ignoreSearch: true }))
    );
    return;
  }

  if (
    url.pathname.endsWith('/auth.js') ||
    url.pathname.endsWith('/festival.css') ||
    url.pathname.endsWith('/festival-theme.js') ||
    url.pathname.endsWith('/login.css') ||
    url.pathname.endsWith('/login.js') ||
    url.pathname.endsWith('/profile.js') ||
    url.pathname.endsWith('/technician.js') ||
    url.pathname.endsWith('/technician.css') ||
    url.pathname.endsWith('/home-collection.js') ||
    url.pathname.endsWith('/home-collection.css') ||
    url.pathname.endsWith('/hclab.js') ||
    url.pathname.endsWith('/wallet.js') ||
    url.pathname.endsWith('/wallet.css') ||
    url.pathname.endsWith('/ild.js') ||
    url.pathname.endsWith('/ild.css') ||
    url.pathname.endsWith('/newbookings.js') ||
    url.pathname.endsWith('/newbookings.css') ||
    url.pathname.endsWith('/pdf.js') ||
    url.pathname.endsWith('/pdf.css') ||
    url.pathname.endsWith('/bookings.js') ||
    url.pathname.endsWith('/customer.js') ||
    url.pathname.endsWith('/cart.js') ||
    url.pathname.endsWith('/blood.js') ||
    url.pathname.endsWith('/app.js') ||
    url.pathname.endsWith('/api.js') ||
    url.pathname.endsWith('/utils.js') ||
    url.pathname.endsWith('/admin.js')
  ) {
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return networkResponse;
        })
        .catch(() => caches.match(event.request, { ignoreSearch: true }))
    );
    return;
  }

  if (
    event.request.destination === 'script' ||
    event.request.destination === 'style' ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css')
  ) {
    event.respondWith(
      caches.match(event.request, { ignoreSearch: true }).then((cachedResponse) => {
        const fetchPromise = fetch(event.request, { cache: 'no-cache' })
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const clone = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);
        return cachedResponse || fetchPromise;
      })
    );
    return;
  }

  if (
    event.request.destination === 'document' ||
    url.pathname.endsWith('.html') ||
    url.pathname === '/' ||
    url.pathname.endsWith('/')
  ) {
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseClone));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedDirect = await caches.match(event.request, { ignoreSearch: true });
          if (cachedDirect) return cachedDirect;
          const cleanPath = url.pathname.split('/').pop() || 'customer.html';
          const matchedShell = await caches.match(`./${cleanPath}`, { ignoreSearch: true });
          if (matchedShell) return matchedShell;
          return (await caches.match('./customer.html')) || (await caches.match('./index.html'));
        })
    );
    return;
  }

  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cachedResponse) => {
      const fetchPromise = fetch(event.request).then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const responseClone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseClone));
        }
        return networkResponse;
      }).catch(() => cachedResponse);
      return cachedResponse || fetchPromise;
    })
  );
});
