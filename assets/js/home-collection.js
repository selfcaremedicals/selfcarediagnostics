/* file: assets/js/home-collection.js */
/**
 * Selfcare Diagnostics - Home Collection Captain Portal v6.8.1 (Trimmed & HTML-Aligned)
 * - Silent GPS with cache fallback (no "Location ON Pannunga" modal popup)
 * - Full handler aliases for home-collection.html (OTP, photo upload, drop, stats, history)
 * - Staff session isolation, same-house grouping, 2-cycle FBS+PPBS, Drive photo upload & redispatch
 */

const HomeCollectionApp = {
  FEES: {
    FASTING_BASE: 200,
    FBS_PP_BASE: 300,
    EXTRA_PATIENT: 50,
    SINGLE: 200,
    MULTI: 300,
    SAME_DAY_ADDON: 50,
    PPBS_ONLY: 200,
    FASTING_CREDIT: 100
  },
  ADMIN_WA: '917010174890',
  FROM_LAB: 'SELFCARE DIAGNOSTICS',
  LAB_MAPS_URL: 'https://maps.app.goo.gl/h4yrC5sJkFUDT57v7?g_st=ac',
  DEFAULT_DRIVE_FOLDER: '12kDQYfcK6-4lac3YhYZUGELV8GLngHau',

  isOnline: true,
  notificationsEnabled: false,
  pollTimer: null,
  silentGpsTimer: null,
  dayFilter: 'ALL',
  selectedDashboardBox: 'ACTIVE',
  historyPeriodFilter: 'DAY',
  historyTypeFilter: 'ALL',

  _fcmBound: false,
  _audioCtx: null,
  _wakeLock: null,
  _photoId: null,
  _photoStage: 'SAMPLE',
  _otpMode: 'SINGLE',
  _photos: [],
  _locReady: false,

  currentCaptain: null,
  incomingOrders: [],
  groupedIncomingOrders: [],
  activeTrips: [],
  completedTrips: [],
  rejectedTrips: [],
  otpTargetBookingId: null,
  popupOrder: null,
  alertLoopTimerId: null,

  seenAlertIds: new Set(),
  declinedIds: new Set(),
  acceptedIds: new Set(),

  ratingsData: { average: 4.9, totalCount: 0, breakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }, reviews: [] },
  wallet: {
    availableBalance: 0, totalEarned: 0, totalPaidOut: 0, codCashHeld: 0,
    codPendingSinceDate: '', cashSettlementStatus: '', lastSettlementRef: '', lastSettledAt: '',
    bank: { holderName: '', upiId: '', accountNo: '', ifsc: '' }, ledger: []
  },

  json(raw, fallback) {
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  },
  ymd(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },
  tomorrowYmd() {
    const t = new Date();
    t.setDate(t.getDate() + 1);
    return this.ymd(t);
  },
  normYmd(raw) {
    if (!raw) return '';
    const s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    const dt = new Date(s);
    return Number.isNaN(dt.getTime()) ? '' : this.ymd(dt);
  },
  setText(id, v) { const el = document.getElementById(id); if (el) el.textContent = v; },
  setVal(id, v) { const el = document.getElementById(id); if (el) el.value = v || ''; },
  closeModal(id) { const el = document.getElementById(id); if (el) el.style.display = 'none'; },

  cleanupCustomerArtifacts() {
    try {
      if (typeof Auth !== 'undefined' && typeof Auth.purgeLegacyPiiStorage === 'function') {
        Auth.purgeLegacyPiiStorage();
      }
      localStorage.setItem('selfcare_user_role', 'captain');
      localStorage.setItem('selfcare_tech_workspace', 'home-collection.html');
    } catch {}
  },

  async hydrateCaptain() {
    if (typeof Auth === 'undefined' || typeof Auth.checkSession !== 'function') return null;
    try {
      const sess = await Promise.race([
        Auth.checkSession().catch(() => null),
        new Promise((r) => setTimeout(() => r(null), 4000))
      ]);
      if (!sess?.authenticated || String(sess.accountType || '').toUpperCase() !== 'STAFF') return null;
      if (['technician', 'lab'].includes(String(sess.role || '').toLowerCase())) {
        window.location.replace('technician.html');
        return null;
      }
      const cap = {
        id: sess.activeId || sess.user?.staffId || 'SCDTECH001',
        name: sess.user?.name || 'Selfcare Captain',
        address: sess.user?.zone || 'Chennai Zone',
        rating: 4.9,
        ratingCount: 0
      };
      localStorage.setItem('selfcare_captain_session', JSON.stringify(cap));
      return cap;
    } catch { return null; }
  },

  getSavedCaptain() {
    const raw = localStorage.getItem('selfcare_captain_session') || localStorage.getItem('selfcare_active_tech');
    const p = this.json(raw, null);
    const id = p?.id || p?.staffId || p?.captainId;
    if (!id) return null;
    const prof = this.json(localStorage.getItem(`selfcare_hc_profile_${id}`), {});
    return {
      id,
      name: prof.name || p.name || 'Selfcare Captain',
      age: prof.age || p.age || '',
      gender: prof.gender || p.gender || 'Male',
      mobile: prof.mobile || p.mobile || '',
      address: prof.address || p.address || p.zone || '',
      lat: Number(prof.lat || p.lat || 0) || null,
      lng: Number(prof.lng || p.lng || 0) || null,
      locationText: prof.locationText || p.locationText || '',
      upiId: prof.upiId || p.upiId || '',
      upiHolderName: prof.upiHolderName || p.upiHolderName || p.name || '',
      accountNo: prof.accountNo || p.accountNo || '',
      ifsc: prof.ifsc || p.ifsc || '',
      rating: Number(p.rating || 4.9),
      ratingCount: Number(p.ratingCount || 0)
    };
  },

  async init() {
    this.lockBackNav();
    this.registerSw();
    this.ensureMissedToast();

    const cap = this.getSavedCaptain() || await this.hydrateCaptain();
    if (!cap) { window.location.replace('login.html'); return; }

    try { sessionStorage.removeItem('scd_guard_loop'); } catch {}
    this.currentCaptain = cap;
    this.cleanupCustomerArtifacts();
    this.unlockShell();
    this.requestMandatoryLocation(false);
    this.checkUrlAction();
  },

  lockBackNav() {
    try {
      window.history.pushState({ hcLocked: true }, '', window.location.href);
      window.addEventListener('popstate', () => {
        const f = (window.location.pathname.split('/').pop() || '').toLowerCase();
        if (f === 'home-collection.html' || f === '') {
          this.cleanupCustomerArtifacts();
          this.updateCashBanner();
          window.history.pushState({ hcLocked: true }, '', window.location.href);
        }
      });
    } catch {}
  },

  ensureMissedToast() {
    if (document.getElementById('hc-missed-order-toast')) return;
    const div = document.createElement('div');
    div.id = 'hc-missed-order-toast';
    div.style.cssText = 'display:none;position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:99999;background:#DC2626;color:#fff;padding:14px 20px;border-radius:14px;font-weight:800;font-size:14px;width:92%;max-width:420px;';
    div.innerHTML = '<div><div>You missed that order!</div><div style="font-size:11.5px;font-weight:600;opacity:.9;">Another technician accepted this pickup first.</div></div>';
    document.body.appendChild(div);
  },

  logoutCaptain() {
    clearInterval(this.pollTimer);
    clearInterval(this.silentGpsTimer);
    this.stopAlertLoop();
    this.syncDutyBackend(false);
    this.updateBadge(0);
    if (typeof Auth !== 'undefined' && Auth.logout) return Auth.logout({ redirect: true });
    this.cleanupCustomerArtifacts();
    ['selfcare_captain_session', 'selfcare_active_tech', 'scd_session_token', 'scd_session_hint'].forEach((k) => localStorage.removeItem(k));
    window.location.replace('login.html?logout=true');
  },

  unlockShell() {
    const shell = document.getElementById('hc-app-shell');
    if (shell) shell.style.display = 'block';

    const params = new URLSearchParams(window.location.search);
    const hasAction = Boolean(params.get('hc_action'));
    const online = hasAction ? true : localStorage.getItem('selfcare_hc_online') !== 'false';
    const perm = 'Notification' in window && Notification.permission === 'granted';
    const notif = localStorage.getItem('selfcare_hc_notif_enabled') !== 'false' && perm;

    this.isOnline = online;
    this.notificationsEnabled = notif;

    this.loadAlertMemory();
    this.loadWallet();
    this.loadTrips();
    this.syncProfileAndRatings();

    const today = this.ymd();
    ['hc-stats-date-picker', 'hc-history-date-picker'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) { el.max = today; el.value = today; }
    });

    this.updateWalletBadge();
    this.renderStats();
    this.renderHistory();
    this.renderProfile();
    this.updateCashBanner();
    this.updateBoxCounts();
    this.selectDashboardBox(hasAction ? 'NEW' : (this.activeTrips.length ? 'ACTIVE' : 'NEW'));

    if (['history', 'profile'].includes(params.get('tab'))) this.switchTab(params.get('tab'));

    const dTgl = document.getElementById('hc-duty-toggle');
    const nTgl = document.getElementById('hc-notif-toggle');
    if (dTgl) dTgl.checked = online;
    if (nTgl) nTgl.checked = notif;

    this.updateNotifUi();
    this.toggleDuty(online, true);
    this.initFcm();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (ev) => {
        const m = ev.data || {};
        if (m.type === 'SW_UPDATED') { this.syncSwState(); this.initFcm(); }
        else if (m.type === 'FCM_PUSH_RECEIVED') {
          const bid = String(m.bookingId || '').trim();
          if (bid && this.acceptedIds.has(bid)) return;
          this.switchTab('orders'); this.selectDashboardBox('NEW');
          this.syncBookings(false).then(() => {
            const grp = this.groupedIncomingOrders.find((g) => g.bookingIds.includes(bid)) || this.groupedIncomingOrders[0];
            if (grp && !this.popupOrder) this.triggerAlert(grp);
          });
        } else if (m.type === 'CAPTAIN_POPUP_ACTION' && m.bookingId) {
          this.stopAlertLoop();
          if (m.action === 'accept') this.acceptBooking(m.bookingId, true);
          else if (m.action === 'decline') this.declineBooking(m.bookingId);
          else if (m.action === 'open') this.openFromNotification(m.bookingId);
        }
      });
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      this.cleanupCustomerArtifacts();
      this.requestMandatoryLocation(false);
      this.loadWallet(); this.loadTrips(); this.syncAdminCash();
      this.updateWalletBadge(); this.updateCashBanner(); this.renderStats();
      if (this.isOnline) { this.syncDutyBackend(true); this.initFcm(); this.syncBookings(false); }
    });
  },

  async checkUrlAction() {
    const p = new URLSearchParams(window.location.search);
    const act = p.get('hc_action'), bid = p.get('bookingId');
    if (!act || !bid) return;
    window.history.replaceState({}, document.title, window.location.pathname);
    if (act === 'accept') { await this.syncBookings(false); this.acceptBooking(bid, true); }
    else if (act === 'decline') this.declineBooking(bid);
    else if (act === 'open') this.openFromNotification(bid);
  },

  async openFromNotification(bid) {
    this.isOnline = true;
    localStorage.setItem('selfcare_hc_online', 'true');
    const dTgl = document.getElementById('hc-duty-toggle'); if (dTgl) dTgl.checked = true;
    this.switchTab('orders'); this.selectDashboardBox('NEW');
    await this.syncBookings(false);
    const grp = this.groupedIncomingOrders.find((g) => g.bookingIds.includes(bid)) || this.groupedIncomingOrders[0];
    if (grp) this.triggerAlert(grp);
  },

  // Silent GPS with cache fallback (no modal popup)
  requestMandatoryLocation(fromButton = false) {
    const modal = document.getElementById('hc-location-required-modal');
    if (modal) modal.style.display = 'none';
    if (!('geolocation' in navigator)) return Promise.resolve(false);

    const hasCached = Boolean(this.currentCaptain?.lat && this.currentCaptain?.lng);
    if (hasCached) this._locReady = true;

    const apply = (pos) => {
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lng = Number(pos.coords.longitude.toFixed(6));
      if (!lat || !lng) return false;
      this._locReady = true;
      this.currentCaptain.lat = lat; this.currentCaptain.lng = lng;
      this.currentCaptain.locationText = `${lat}, ${lng}`;
      localStorage.setItem(`selfcare_hc_profile_${this.currentCaptain.id}`, JSON.stringify(this.currentCaptain));
      localStorage.setItem('selfcare_captain_session', JSON.stringify(this.currentCaptain));
      const inp = document.getElementById('hc-inp-location');
      if (inp && document.activeElement !== inp) inp.value = `${lat}, ${lng}`;
      this.syncSwState(); this.syncDutyBackend(this.isOnline);
      if (this.selectedDashboardBox === 'NEW') this.renderIncomingList();
      if (this.selectedDashboardBox === 'ACTIVE') this.renderActiveTrips();
      if (fromButton && typeof Utils !== 'undefined') Utils.showToast(`Live Location updated (${lat}, ${lng})`, 'success');
      return true;
    };

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve(apply(pos)),
        () => navigator.geolocation.getCurrentPosition(
          (pos) => resolve(apply(pos)),
          () => {
            if (!hasCached) this._locReady = false;
            if (fromButton && typeof Utils !== 'undefined') Utils.showToast('GPS slow/unavailable; using last known state.', 'info');
            resolve(hasCached);
          },
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
        ),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
      );
    });
  },

  captureLiveLocationManual() { return this.requestMandatoryLocation(true); },

  startSilentGps() {
    clearInterval(this.silentGpsTimer);
    const tick = () => {
      if (!this.isOnline || !('geolocation' in navigator) || !this.currentCaptain) return;
      navigator.geolocation.getCurrentPosition((pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        if (!lat || !lng) return;
        this._locReady = true;
        this.currentCaptain.lat = lat; this.currentCaptain.lng = lng;
        this.currentCaptain.locationText = `${lat}, ${lng}`;
        localStorage.setItem(`selfcare_hc_profile_${this.currentCaptain.id}`, JSON.stringify(this.currentCaptain));
        this.syncSwState();
        if (navigator.onLine && typeof Api !== 'undefined') {
          Api.request('updateTechnicianLocation', { captainId: this.currentCaptain.id, lat, lng, location: `${lat}, ${lng}`, isOnline: true }).catch(() => {});
        }
      }, () => {}, { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 });
    };
    tick();
    this.silentGpsTimer = setInterval(tick, 10000);
  },

  parseCoords(b) {
    const lat = Number(b?.latitude || b?.lat || b?.customerLat || 0);
    const lng = Number(b?.longitude || b?.lng || b?.customerLng || 0);
    if (lat && lng) return { lat, lng };
    const raw = String(b?.location?.link || b?.location || b?.customerLocation || '').trim();
    const m = raw.match(/[?&](?:q|query|destination|ll)=(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/i) || raw.match(/@(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/) || raw.match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
    return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
  },

  distKm(b) {
    if (!this._locReady && (!this.currentCaptain?.lat || !this.currentCaptain?.lng)) return null;
    const c = this.parseCoords(b);
    const tLat = Number(this.currentCaptain?.lat || 0), tLng = Number(this.currentCaptain?.lng || 0);
    if (!c || !tLat || !tLng) return null;
    const toRad = (x) => (x * Math.PI) / 180;
    const dLat = toRad(c.lat - tLat), dLng = toRad(c.lng - tLng);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(tLat)) * Math.cos(toRad(c.lat)) * Math.sin(dLng / 2) ** 2;
    return Number((6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
  },

  mapsUrl(b) {
    const c = this.parseCoords(b);
    if (c) return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${c.lat},${c.lng}`)}`;
    const raw = String(b?.location?.link || b?.location || '').trim();
    return /^https?:\/\//i.test(raw) ? raw : '';
  },

  tubes(items = []) {
    const set = new Set();
    (Array.isArray(items) ? items : []).forEach((it) => {
      if (it?.tube) return set.add(String(it.tube).trim());
      const n = `${it?.name || ''} ${it?.code || ''} ${it?.category || ''}`.toUpperCase();
      if (/CBC|HEMOGRAM|HB\b|HBA1C|ESR|PLATELET/.test(n)) set.add('EDTA (Purple/Lavender)');
      if (/FBS|PPBS|RBS|GLUCOSE|SUGAR|GTT|OGTT/.test(n)) set.add('Fluoride (Grey)');
      if (/\bPT\b|\bINR\b|APTT|D-DIMER/.test(n)) set.add('Sodium Citrate (Blue)');
      if (/URINE/.test(n)) set.add(/CULTURE/.test(n) ? 'Sterile Urine Container' : 'Urine Container');
      if (/STOOL/.test(n)) set.add('Stool Container');
      if (/LIPID|LFT|KFT|THYROID|TSH|VIT|IRON|CRP|PACKAGE|PROFILE/.test(n)) set.add('SST / Plain (Yellow/Red)');
    });
    if (!set.size) set.add('SST / Plain (Yellow/Red)');
    return [...set];
  },

  isPpbsOnly(b) {
    if (!b) return false;
    if (b.isPpbsOnly || String(b.visitStageType || '').toUpperCase() === 'PPBS_ONLY') return true;
    const blob = (Array.isArray(b.items) ? b.items : []).map((i) => `${i.name || ''} ${i.code || ''}`.toUpperCase());
    return blob.length === 1 && blob.some((x) => /PPBS|POST\s*PRANDIAL/.test(x)) && !blob.some((x) => /\bFBS\b|FASTING/.test(x));
  },

  hasDual(t) {
    if (!t) return false;
    if (t.fastingCollected || t.requiresDualVisit) return true;
    const blob = (Array.isArray(t.items) ? t.items : []).map((i) => `${i.name || ''} ${i.code || ''}`.toUpperCase()).join(' ');
    return /FBS|FASTING/.test(blob) && /PPBS|POST\s*PRANDIAL/.test(blob);
  },

  patientCount(b) {
    if (Number(b?.patientCount) > 0) return Number(b.patientCount);
    const pts = new Set((Array.isArray(b?.items) ? b.items : []).map((i) => i.patientId || i.patientName).filter(Boolean));
    return Math.max(1, pts.size);
  },

  householdKey(b) {
    const d = this.normYmd(b?.collectionDate || b?.date) || this.ymd();
    const ph = String(b?.patientPhone || '').replace(/\D/g, '').slice(-10);
    const ad = String(b?.address || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 28);
    return `${d}|${ph || 'nophone'}|${ad || 'noaddr'}`;
  },

  isCash(b) {
    const m = String(b?.paymentMode || b?.paymentMethod || '').toUpperCase();
    const s = String(b?.paymentStatus || '').toUpperCase();
    if (s === 'PAID' && !/CASH|COD/.test(m)) return false;
    return /CASH|COD|DOORSTEP/.test(m);
  },

  formatSlot(b) {
    const d = this.normYmd(b?.collectionDate || b?.date) || this.ymd();
    const lbl = d === this.tomorrowYmd() ? `Tomorrow (Nalaikku) • ${d}` : `Today (Innaikku) • ${d}`;
    return `${lbl} • ${String(b?.timeSlot || b?.slot || 'Scheduled Slot').trim()}`;
  },

  updateBadge(n) {
    const c = Math.max(0, Number(n || 0));
    try { navigator[c ? 'setAppBadge' : 'clearAppBadge']?.(c || undefined)?.catch(() => {}); } catch {}
    navigator.serviceWorker?.ready.then((r) => r.active?.postMessage({ type: 'UPDATE_APP_BADGE', count: c })).catch(() => {});
  },

  loadAlertMemory() {
    const id = this.currentCaptain.id;
    this.declinedIds = new Set(this.json(localStorage.getItem(`selfcare_hc_declined_${id}`), []));
    this.seenAlertIds = new Set(this.json(localStorage.getItem(`selfcare_hc_seen_${id}`), []));
    this.acceptedIds = new Set(this.json(localStorage.getItem(`selfcare_hc_accepted_${id}`), []));
  },

  saveAlertMemory() {
    const id = this.currentCaptain.id;
    localStorage.setItem(`selfcare_hc_declined_${id}`, JSON.stringify([...this.declinedIds].slice(-500)));
    localStorage.setItem(`selfcare_hc_seen_${id}`, JSON.stringify([...this.seenAlertIds].slice(-500)));
    localStorage.setItem(`selfcare_hc_accepted_${id}`, JSON.stringify([...this.acceptedIds].slice(-500)));
  },

  loadWallet() {
    const p = this.json(localStorage.getItem(`selfcare_hc_wallet_${this.currentCaptain.id}`), null);
    if (p) this.wallet = { ...this.wallet, ...p };
  },

  saveWallet() {
    localStorage.setItem(`selfcare_hc_wallet_${this.currentCaptain.id}`, JSON.stringify(this.wallet));
    this.updateCashBanner(); this.updateWalletBadge(); this.renderStats();
  },

  loadTrips() {
    const id = this.currentCaptain.id;
    this.activeTrips = this.json(localStorage.getItem(`selfcare_hc_active_multi_${id}`), this.activeTrips);
    this.completedTrips = this.json(localStorage.getItem(`selfcare_hc_completed_${id}`), this.completedTrips);
    this.rejectedTrips = this.json(localStorage.getItem(`selfcare_hc_rejected_${id}`), this.rejectedTrips);
  },

  saveTrips() {
    const id = this.currentCaptain.id;
    localStorage.setItem(`selfcare_hc_active_multi_${id}`, JSON.stringify(this.activeTrips));
    localStorage.setItem(`selfcare_hc_completed_${id}`, JSON.stringify(this.completedTrips));
    localStorage.setItem(`selfcare_hc_rejected_${id}`, JSON.stringify(this.rejectedTrips));
    this.updateBoxCounts(); this.renderStats(); this.renderHistory();
  },

  updateWalletBadge() {
    const bal = Number(this.wallet.availableBalance || 0);
    const el = document.getElementById('hc-header-wallet');
    if (!el) return;
    el.textContent = bal < 0 ? `-₹${Math.abs(bal)}` : `₹${bal}`;
    el.style.color = bal < 0 ? '#DC2626' : '';
  },

  updateCashBanner() {
    const due = Math.max(0, Number(this.wallet.codCashHeld || 0));
    const banner = document.getElementById('hc-cash-lock-banner');
    if (!banner) return;
    banner.style.display = due > 0 ? 'flex' : 'none';
    if (due > 0) {
      this.setText('hc-cash-lock-title', `🔒 Pending Cash Settlement: ₹${due}`);
      this.setText('hc-cash-lock-sub', `Bookings & withdrawals stay locked until ₹${due} cash is settled in Wallet.`);
    }
  },

  updateBoxCounts() {
    this.setText('hc-box-active-count', this.activeTrips.length);
    this.setText('hc-box-new-count', this.groupedIncomingOrders.length);
  },

  selectDashboardBox(box) {
    this.selectedDashboardBox = box;
    document.getElementById('hc-box-btn-active')?.classList.toggle('selected', box === 'ACTIVE');
    document.getElementById('hc-box-btn-new')?.classList.toggle('selected', box === 'NEW');
    const act = document.getElementById('hc-active-trips-wrapper');
    const nw = document.getElementById('hc-new-bookings-wrapper');
    if (act) act.style.display = box === 'ACTIVE' ? 'block' : 'none';
    if (nw) nw.style.display = box === 'NEW' ? 'block' : 'none';
    box === 'ACTIVE' ? this.renderActiveTrips() : this.renderIncomingList();
  },

  syncDutyBackend(online) {
    if (!navigator.onLine || typeof Api === 'undefined' || !this.currentCaptain?.id) return;
    Api.request('updateTechnicianDutyStatus', { captainId: this.currentCaptain.id, isOnline: Boolean(online), lat: this.currentCaptain.lat || '', lng: this.currentCaptain.lng || '', broadcastAll: true }).catch(() => {});
  },

  toggleDuty(online, silent = false) {
    this.isOnline = Boolean(online);
    localStorage.setItem('selfcare_hc_online', String(this.isOnline));
    const lbl = document.getElementById('hc-duty-label'), pill = document.getElementById('hc-duty-pill-box');
    clearInterval(this.pollTimer);
    if (this.isOnline) {
      lbl?.classList.add('online'); pill?.classList.add('is-online');
      if (lbl) lbl.textContent = 'ONLINE';
      this.startSilentGps(); this.syncDutyBackend(true); this.initFcm(); this.syncBookings(!silent);
      this.pollTimer = setInterval(() => this.syncBookings(false), 4000);
    } else {
      lbl?.classList.remove('online'); pill?.classList.remove('is-online');
      if (lbl) lbl.textContent = 'OFF';
      clearInterval(this.silentGpsTimer); this.stopAlertLoop(); this.syncDutyBackend(false); this.updateBadge(0);
    }
    this.updateNotifUi(); this.syncSwState();
    this.selectedDashboardBox === 'ACTIVE' ? this.renderActiveTrips() : this.renderIncomingList();
  },

  async toggleNotifications(enable) {
    const tgl = document.getElementById('hc-notif-toggle');
    if (enable && 'Notification' in window) {
      const p = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      this.notificationsEnabled = p === 'granted';
      if (this.notificationsEnabled) this.playAlertTone();
    } else {
      this.notificationsEnabled = false;
    }
    localStorage.setItem('selfcare_hc_notif_enabled', String(this.notificationsEnabled));
    if (tgl) tgl.checked = this.notificationsEnabled;
    this.updateNotifUi(); this.syncSwState();
  },

  enableBothDutyAndAlerts() {
    const d = document.getElementById('hc-duty-toggle'), n = document.getElementById('hc-notif-toggle');
    if (d && !this.isOnline) { d.checked = true; this.toggleDuty(true); }
    if (n && !this.notificationsEnabled) { n.checked = true; this.toggleNotifications(true); }
  },

  updateNotifUi() {
    const lbl = document.getElementById('hc-notif-label'), pill = document.getElementById('hc-notif-pill-box'), banner = document.getElementById('hc-alert-status-banner');
    if (lbl) { lbl.textContent = this.notificationsEnabled ? '🔔 ON' : '🔕 OFF'; lbl.classList.toggle('online', this.notificationsEnabled); }
    pill?.classList.toggle('is-online', this.notificationsEnabled);
    if (banner) banner.style.display = (this.isOnline && this.notificationsEnabled) ? 'none' : 'flex';
  },

  syncSwState() {
    const token = typeof Auth !== 'undefined' && Auth.getSessionToken ? Auth.getSessionToken() : '';
    navigator.serviceWorker?.ready.then((r) => r.active?.postMessage({
      type: 'CAPTAIN_STATE_SYNC', isOnline: this.isOnline, notificationsEnabled: this.notificationsEnabled,
      captainId: this.currentCaptain?.id || '', sessionToken: token, lat: this.currentCaptain?.lat || null,
      lng: this.currentCaptain?.lng || null, broadcastAll: true,
      apiUrl: (typeof Config !== 'undefined' && Config.GAS_WEB_APP_URL) || '',
      declinedIds: [...this.declinedIds].slice(-300), acceptedIds: [...this.acceptedIds].slice(-300)
    })).catch(() => {});
  },

  registerSw() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('service-worker.js').then((r) => r.waiting?.postMessage({ type: 'SKIP_WAITING' })).catch(() => {});
  },

  async initFcm() {
    try {
      if (typeof firebase === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
      const cfg = Config?.FIREBASE_CONFIG || {
        apiKey: 'AIzaSyDGu9ZYCjHPVU4kZC2jADqoxcc4NLoNB3s',
        authDomain: 'selfcare-diagnostics-84a53.firebaseapp.com',
        projectId: 'selfcare-diagnostics-84a53',
        storageBucket: 'selfcare-diagnostics-84a53.firebasestorage.app',
        messagingSenderId: '660066717689',
        appId: '1:660066717689:web:d80396d5cd05300deeb728'
      };
      if (!firebase.apps.length) firebase.initializeApp(cfg);
      const messaging = firebase.messaging();
      const swReg = await navigator.serviceWorker.ready;
      if (!this._fcmBound) {
        this._fcmBound = true;
        messaging.onMessage((payload) => {
          const d = { ...(payload?.notification || {}), ...(payload?.data || {}) };
          const bid = String(d.bookingId || '').trim();
          if (bid && (this.declinedIds.has(bid) || this.acceptedIds.has(bid))) return;
          if (d.status === 'MISSED' || d.action === 'ORDER_TAKEN') return this.handleMissed(bid);
          this.switchTab('orders'); this.selectDashboardBox('NEW'); this.playAlertTone();
          this.syncBookings(false).then(() => {
            const grp = this.groupedIncomingOrders.find((g) => g.bookingIds.includes(bid)) || this.groupedIncomingOrders[0];
            if (grp && !this.popupOrder) this.triggerAlert(grp);
          });
        });
      }
      const vapid = Config?.FCM_VAPID_KEY || 'BGRfn6LPCW4-eDTuK7XSQMv121el0o62wu6Wl9FtY5wwtyOdGhY5Op80r8RlzrNUmiFEpmPdVUmrp2b8Rvi7OgA';
      const token = await messaging.getToken({ vapidKey: vapid, serviceWorkerRegistration: swReg });
      if (token && this.currentCaptain?.id && navigator.onLine && typeof Api !== 'undefined') {
        Api.request('saveTechnicianFcmToken', { captainId: this.currentCaptain.id, fcmToken: token, isOnline: this.isOnline, broadcastAll: true }).catch(() => {});
      }
    } catch {}
  },

  async syncBookings(showToast = false) {
    await this.syncAdminCash(); this.updateCashBanner();
    const today = this.ymd(), tmrw = this.tomorrowYmd();
    const raw = [...this.json(localStorage.getItem('selfcare_hc_redispatch_queue'), [])];

    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        Api.invalidateCache?.('getPendingHomeCollections');
        const res = await Api.request('getPendingHomeCollections', { todayDate: today, tomorrowDate: tmrw, customerOnly: true, broadcastAll: true, captainId: this.currentCaptain.id, lat: this.currentCaptain.lat, lng: this.currentCaptain.lng }, false);
        raw.push(...(res?.bookings || res?.data || (Array.isArray(res) ? res : [])));
      } catch {}
    }

    const done = new Set(this.completedTrips.map((t) => t.bookingId));
    const active = new Set(this.activeTrips.map((t) => t.bookingId));
    const map = new Map();

    raw.forEach((b) => {
      const bid = String(b?.bookingId || '').trim();
      if (!bid || done.has(bid) || active.has(bid) || this.acceptedIds.has(bid) || this.declinedIds.has(bid)) return;
      const st = String(b.bookingStatus || 'CONFIRMED').toUpperCase();
      if (['COMPLETED', 'CANCELLED', 'SAMPLE_COLLECTED'].includes(st) && !b.isPpbsOnly) return;
      if (String(b.assignedTechId || '').trim() && String(b.assignedTechId).trim() !== this.currentCaptain.id) return;
      const d = this.normYmd(b.collectionDate || b.date) || today;
      const ppbsOnly = this.isPpbsOnly(b), dual = !ppbsOnly && this.hasDual(b);
      map.set(bid, {
        ...b, bookingId: bid, collectionDate: d, scheduleDayType: d === tmrw ? 'TOMORROW' : 'TODAY',
        dateSlotLabel: this.formatSlot({ ...b, collectionDate: d }), distanceKm: this.distKm(b),
        patientCount: this.patientCount(b), tubeTypes: this.tubes(b.items), isCash: this.isCash(b),
        isPpbsOnly: ppbsOnly, requiresDualVisit: dual, skipOtp: ppbsOnly || Boolean(b.skipOtp)
      });
    });

    this.incomingOrders = [...map.values()].sort((a, b) => (a.distanceKm ?? 999999) - (b.distanceKm ?? 999999));

    const grpMap = new Map();
    this.incomingOrders.forEach((o) => {
      const k = o.isPpbsOnly ? `PPBS|${o.bookingId}` : this.householdKey(o);
      if (!grpMap.has(k)) grpMap.set(k, { groupId: `GRP_${k}`, bookingIds: [], orders: [], patientName: o.patientName || 'Customer', address: o.address || 'Saved Location', collectionDate: o.collectionDate, scheduleDayType: o.scheduleDayType, dateSlotLabel: o.dateSlotLabel });
      const g = grpMap.get(k); g.bookingIds.push(o.bookingId); g.orders.push(o);
    });

    this.groupedIncomingOrders = [...grpMap.values()].map((g) => {
      const pts = g.orders.reduce((s, o) => s + o.patientCount, 0);
      const anyDual = g.orders.some((o) => o.requiresDualVisit);
      const ppbsOnly = g.orders.length === 1 && g.orders[0].isPpbsOnly;
      const earn = ppbsOnly ? this.FEES.PPBS_ONLY : (anyDual ? this.FEES.FBS_PP_BASE : this.FEES.FASTING_BASE) + Math.max(0, pts - 1) * this.FEES.EXTRA_PATIENT;
      return {
        ...g, bookingId: g.bookingIds[0], patientCount: pts, techEarning: earn,
        finalAmount: g.orders.reduce((s, o) => s + Number(o.finalAmount || 0), 0),
        isCash: g.orders.some((o) => o.isCash), requiresDualVisit: anyDual, isPpbsOnly: ppbsOnly,
        items: g.orders.flatMap((o) => o.items || []), tubeTypes: [...new Set(g.orders.flatMap((o) => o.tubeTypes || []))],
        distanceKm: this.distKm(g.orders[0]),
        breakdownText: g.orders.map((o, i) => `${o.patientName || `Patient ${i + 1}`}: ₹${o.isPpbsOnly ? this.FEES.PPBS_ONLY : (i === 0 ? (o.requiresDualVisit ? this.FEES.FBS_PP_BASE : this.FEES.FASTING_BASE) : this.FEES.EXTRA_PATIENT)}`).join(' • ')
      };
    });

    this.updateBadge(this.groupedIncomingOrders.reduce((s, g) => s + g.patientCount, 0));
    this.setText('hc-cnt-all', this.groupedIncomingOrders.length);
    this.setText('hc-cnt-today', this.groupedIncomingOrders.filter((o) => o.scheduleDayType === 'TODAY').length);
    this.setText('hc-cnt-tomorrow', this.groupedIncomingOrders.filter((o) => o.scheduleDayType === 'TOMORROW').length);
    this.updateBoxCounts();
    if (this.selectedDashboardBox === 'NEW') this.renderIncomingList();

    const pending = this.groupedIncomingOrders.find((g) => !this.seenAlertIds.has(g.groupId));
    if (this.isOnline && !this.popupOrder && pending) {
      this.seenAlertIds.add(pending.groupId); this.saveAlertMemory(); this.triggerAlert(pending);
    }
    if (showToast) Utils.showToast(`Synced: ${this.groupedIncomingOrders.length} incoming pickup box(es)`, 'info');
  },

  handleMissed(bid) {
    this.stopAlertLoop();
    this.declinedIds.add(bid);
    this.incomingOrders = this.incomingOrders.filter((o) => o.bookingId !== bid);
    this.groupedIncomingOrders = this.groupedIncomingOrders.filter((g) => !g.bookingIds.includes(bid));
    this.saveAlertMemory(); this.updateBoxCounts();
    if (this.selectedDashboardBox === 'NEW') this.renderIncomingList();
    Utils.showToast('⚠️ You missed that order! Another technician accepted it.', 'error');
  },

  playAlertTone() {
    try {
      navigator.vibrate?.([800, 200, 800]);
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this._audioCtx = this._audioCtx || new Ctx();
      if (this._audioCtx.state === 'suspended') this._audioCtx.resume().catch(() => {});
      const o = this._audioCtx.createOscillator(), g = this._audioCtx.createGain();
      o.type = 'sawtooth'; o.frequency.setValueAtTime(1046.5, this._audioCtx.currentTime);
      g.gain.setValueAtTime(0.4, this._audioCtx.currentTime); g.gain.exponentialRampToValueAtTime(0.01, this._audioCtx.currentTime + 0.35);
      o.connect(g); g.connect(this._audioCtx.destination); o.start(); o.stop(this._audioCtx.currentTime + 0.38);
    } catch {}
  },

  triggerAlert(grp) {
    this.stopAlertLoop();
    this.popupOrder = grp;
    navigator.wakeLock?.request('screen').then((w) => { this._wakeLock = w; }).catch(() => {});
    this.setText('hc-rap-distance', grp.distanceKm != null ? `${grp.distanceKm} km away` : 'Location pending');
    this.setText('hc-rap-fee', `₹${grp.techEarning}`);
    this.setText('hc-rap-visit-type', grp.isPpbsOnly ? 'PPBS ONLY (NO OTP)' : (grp.requiresDualVisit ? 'FBS + PPBS (2-VISIT)' : 'FASTING ONLY'));
    this.setText('hc-rap-patients', `👥 ${grp.patientCount} Patient${grp.patientCount > 1 ? 's' : ''}`);
    this.setText('hc-rap-patient', `${grp.patientName} (${grp.breakdownText || grp.bookingId})`);
    this.setText('hc-rap-address', grp.address);
    this.setText('hc-rap-slot', grp.dateSlotLabel);
    this.setText('hc-rap-tests', `Tests: ${(grp.items || []).map((i) => i.name || i.TestName || 'Lab Test').join(', ')}`);
    this.setText('hc-rap-tubes', `Tubes: ${(grp.tubeTypes || []).join(', ')}`);
    const badge = document.getElementById('hc-rap-payment-badge');
    if (badge) { badge.className = `hc-rap-pay-pill ${grp.isCash ? 'hc-hl-payment-cash' : 'hc-hl-payment-online'}`; badge.textContent = grp.isCash ? `💵 CASH DUE: ₹${grp.finalAmount || 0}` : `✅ PAID ONLINE: ₹${grp.finalAmount || 0}`; }
    const pop = document.getElementById('hc-rapido-popup');
    if (pop) pop.style.display = 'flex';
    const ring = () => { if (!this.popupOrder) return this.stopAlertLoop(); this.playAlertTone(); };
    ring();
    this.alertLoopTimerId = setInterval(ring, 2000);
  },

  acceptIncomingPopup() { if (this.popupOrder) { const id = this.popupOrder.groupId || this.popupOrder.bookingId; this.stopAlertLoop(); this.acceptBooking(id, true); } },
  declineIncomingPopup() { if (this.popupOrder) { const ids = this.popupOrder.bookingIds || [this.popupOrder.bookingId]; this.stopAlertLoop(); ids.forEach((x) => this.declineBooking(x)); } },

  stopAlertLoop() {
    clearInterval(this.alertLoopTimerId); this.alertLoopTimerId = null;
    navigator.vibrate?.(0); this._wakeLock?.release?.().catch(() => {}); this._wakeLock = null;
    this.popupOrder = null;
    const el = document.getElementById('hc-rapido-popup'); if (el) el.style.display = 'none';
  },

  declineBooking(bid) {
    this.stopAlertLoop();
    const o = this.incomingOrders.find((x) => x.bookingId === bid);
    if (o && !this.rejectedTrips.some((r) => r.bookingId === bid)) {
      this.rejectedTrips.unshift({ bookingId: o.bookingId, patientName: o.patientName, address: o.address, collectionDate: o.collectionDate, techEarning: o.techEarning, visitLabel: 'Declined', rejectedAt: new Date().toISOString() });
    }
    this.declinedIds.add(bid); this.seenAlertIds.add(bid);
    this.incomingOrders = this.incomingOrders.filter((x) => x.bookingId !== bid);
    this.groupedIncomingOrders = this.groupedIncomingOrders.filter((g) => !g.bookingIds.includes(bid));
    this.saveAlertMemory(); this.saveTrips();
    if (this.selectedDashboardBox === 'NEW') this.renderIncomingList();
  },

  declineGroupedBooking(gid) { this.groupedIncomingOrders.find((g) => g.groupId === gid)?.bookingIds.forEach((b) => this.declineBooking(b)); },
  acceptGroupedBooking(gid, tab = true) { return this.acceptBooking(gid, tab); },

  async acceptBooking(idOrGroup, switchTab = false) {
    this.stopAlertLoop();
    const grp = this.groupedIncomingOrders.find((g) => g.groupId === idOrGroup || g.bookingIds.includes(idOrGroup));
    const orders = grp ? grp.orders : this.incomingOrders.filter((o) => o.bookingId === idOrGroup);
    if (!orders.length) return;

    const hk = this.householdKey(orders[0]);
    const hasPrimary = this.activeTrips.some((t) => this.householdKey(t) === hk);
    const added = [], claimed = [];

    for (let i = 0; i < orders.length; i++) {
      const o = orders[i];
      if (this.acceptedIds.has(o.bookingId)) continue;
      const clubbed = i > 0 || hasPrimary;
      const share = o.isPpbsOnly ? this.FEES.PPBS_ONLY : (clubbed ? this.FEES.EXTRA_PATIENT : (o.requiresDualVisit ? this.FEES.FBS_PP_BASE : this.FEES.FASTING_BASE));
      if (navigator.onLine && typeof Api !== 'undefined') {
        try {
          const res = await Api.request('assignHomeCollection', { bookingId: o.bookingId, captainId: this.currentCaptain.id, captainName: this.currentCaptain.name, techEarning: share });
          if (res?.alreadyAssigned && String(res.assignedTechId) !== this.currentCaptain.id) { this.handleMissed(o.bookingId); continue; }
        } catch {}
      }
      this.acceptedIds.add(o.bookingId); claimed.push(o.bookingId);
      added.push({ ...o, techEarning: share, clubbedSameHouse: clubbed && !o.isPpbsOnly, visitCycle: o.isPpbsOnly ? 'PP_ARRIVE' : (o.requiresDualVisit ? 'FASTING_ARRIVE' : 'SINGLE_ARRIVE'), cashReceivedConfirmed: !o.isCash, acceptedAt: new Date().toISOString() });
    }

    this.activeTrips = [...added, ...this.activeTrips];
    this.incomingOrders = this.incomingOrders.filter((o) => !claimed.includes(o.bookingId));
    if (grp) this.groupedIncomingOrders = this.groupedIncomingOrders.filter((g) => g.groupId !== grp.groupId);
    this.saveAlertMemory(); this.saveTrips();
    if (switchTab) { this.switchTab('orders'); this.selectDashboardBox('ACTIVE'); } else { this.renderIncomingList(); this.renderActiveTrips(); }
  },

  renderIncomingList() {
    const box = document.getElementById('hc-incoming-list');
    if (!box) return;
    if (!this.isOnline) { box.innerHTML = '<div class="hc-empty-state">You are <strong>OFFLINE</strong>.</div>'; return; }
    const list = this.groupedIncomingOrders.filter((g) => this.dayFilter === 'ALL' || g.scheduleDayType === this.dayFilter);
    if (!list.length) { box.innerHTML = '<div class="hc-empty-state">No new customer bookings right now.</div>'; return; }
    box.innerHTML = list.map((g) => `
      <div class="hc-order-card">
        <div class="hc-order-top"><span class="hc-hl-distance">${g.distanceKm != null ? `📍 ${g.distanceKm} km away` : '📍 Enable GPS'}</span><span class="hc-fee-tag">+ ₹${g.techEarning}</span></div>
        <strong class="hc-order-title">${Utils.escapeHtml(g.patientName)} • ${g.bookingIds.length} Booking${g.bookingIds.length > 1 ? 's' : ''}</strong>
        <div class="hc-hl-address-box">🏠 ${Utils.escapeHtml(g.address)}</div>
        <div class="hc-hl-tests-box">🧪 ${(g.items || []).map((i) => Utils.escapeHtml(i.name || i.TestName || 'Lab Test')).join(', ')}</div>
        <div style="display:grid;grid-template-columns:1fr 2fr;gap:8px;">
          <button type="button" class="hc-btn-secondary" onclick="HomeCollectionApp.declineGroupedBooking('${g.groupId}')">✕ Decline</button>
          <button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.acceptBooking('${g.groupId}',true)">✓ Accept (₹${g.techEarning})</button>
        </div>
      </div>`).join('');
  },

  renderActiveTrips() {
    const box = document.getElementById('hc-active-trip-box');
    if (!box) return;
    this.setText('hc-active-count-badge', this.activeTrips.length);
    if (!this.activeTrips.length) { box.innerHTML = '<div class="hc-empty-state">No active ongoing pickups.</div>'; return; }
    box.innerHTML = this.activeTrips.map((t) => {
      const c = t.visitCycle || 'SINGLE_ARRIVE';
      const nav = this.mapsUrl(t);
      const btn =
        c === 'SINGLE_ARRIVE' ? `<button class="hc-btn-3d-primary" onclick="HomeCollectionApp.setCycle('${t.bookingId}','SINGLE_OTP')">📍 Reached Doorstep</button>` :
        c === 'SINGLE_OTP' ? `<button class="hc-btn-3d-primary" onclick="HomeCollectionApp.openOtpModal('${t.bookingId}','SINGLE')">🔐 Verify OTP & Collect</button>` :
        c === 'FASTING_ARRIVE' ? `<button class="hc-btn-3d-primary" onclick="HomeCollectionApp.setCycle('${t.bookingId}','FASTING_OTP')">📍 Reached (Fasting)</button>` :
        c === 'FASTING_OTP' ? `<button class="hc-btn-3d-primary" onclick="HomeCollectionApp.openOtpModal('${t.bookingId}','FASTING')">🔐 Verify OTP (Fasting)</button>` :
        c === 'FASTING_PHOTO' ? `<button class="hc-btn-3d-primary" onclick="HomeCollectionApp.openSamplePhotoModal('${t.bookingId}','FASTING')">📸 Upload Fasting Photo</button>` :
        c === 'PP_ARRIVE' ? `<button class="hc-btn-3d-primary" onclick="HomeCollectionApp.setCycle('${t.bookingId}','PP_COLLECT')">📍 Reached (PP • No OTP)</button>` :
        c === 'PP_COLLECT' ? `<button class="hc-btn-3d-primary" onclick="HomeCollectionApp.collectPp('${t.bookingId}')">🧪 Collect PP Sample</button>` :
        `<button class="hc-btn-secondary" style="width:100%;margin-bottom:8px;" onclick="HomeCollectionApp.openSamplePhotoModal('${t.bookingId}','${c === 'PP_DROP' ? 'PP' : 'SINGLE'}')">📸 Upload Photo</button><button class="hc-btn-3d-primary" onclick="HomeCollectionApp.completeLabDrop('${t.bookingId}')">🏥 Drop at Dr. Remedies Lab (+₹${t.techEarning})</button>`;
      return `
        <div class="hc-active-card">
          <div class="hc-order-top"><span class="hc-hl-distance">${this.distKm(t) != null ? `📍 ${this.distKm(t)} km` : 'GPS'}</span><span class="hc-fee-tag">Fee: ₹${t.techEarning}</span></div>
          <strong class="hc-order-title">${Utils.escapeHtml(t.patientName)} (+91 ${Utils.escapeHtml(t.patientPhone || '')})</strong>
          <div class="hc-hl-address-box">🏠 ${Utils.escapeHtml(t.address || '')}</div>
          ${t.isCash && !t.cashReceivedConfirmed ? `<div class="hc-cash-collect-box"><strong>💵 Cash: ₹${t.finalAmount || 0}</strong><button class="hc-btn-cash-received" onclick="HomeCollectionApp.confirmCash('${t.bookingId}')">✓ Received Cash</button></div>` : ''}
          <div style="display:flex;gap:8px;margin-bottom:10px;">${nav ? `<a href="${nav}" target="_blank" rel="noopener" class="hc-btn-secondary" style="flex:1;">🗺️ Customer GPS</a>` : ''}<a href="${this.LAB_MAPS_URL}" target="_blank" rel="noopener" class="hc-btn-secondary" style="flex:1;">🏥 Lab GPS</a></div>
          ${btn}
        </div>`;
    }).join('');
  },

  setCycle(id, c) { const t = this.activeTrips.find((x) => x.bookingId === id); if (t) { t.visitCycle = c; this.saveTrips(); this.renderActiveTrips(); } },
  confirmCash(id) { const t = this.activeTrips.find((x) => x.bookingId === id); if (t) { t.cashReceivedConfirmed = true; this.saveTrips(); this.renderActiveTrips(); } },
  collectPp(id) { const t = this.activeTrips.find((x) => x.bookingId === id); if (t) { t.ppCollected = true; t.visitCycle = 'PP_DROP'; this.saveTrips(); this.renderActiveTrips(); this.openSamplePhotoModal(id, 'PP'); } },

  // HTML-aligned aliases + core methods
  openOtpModal(id, mode = 'SINGLE') { this.otpTargetBookingId = id; this._otpMode = mode; this.setVal('hc-otp-input', ''); document.getElementById('hc-otp-modal').style.display = 'flex'; },
  openOtp(id, mode) { return this.openOtpModal(id, mode); },

  verifyOtpAndCollect() {
    const t = this.activeTrips.find((x) => x.bookingId === this.otpTargetBookingId);
    const expected = String(t?.pickupOtp || t?.otp || '').trim();
    const entered = String(document.getElementById('hc-otp-input')?.value || '').trim();
    if (!t || !/^\d{4,6}$/.test(expected) || entered !== expected) return Utils.showToast('Invalid or missing OTP.', 'error');
    this.closeModal('hc-otp-modal');
    if (this._otpMode === 'FASTING' || this.hasDual(t)) { t.fastingCollected = true; t.visitCycle = 'FASTING_PHOTO'; this.openSamplePhotoModal(t.bookingId, 'FASTING'); }
    else { t.visitCycle = 'SINGLE_DROP'; this.openSamplePhotoModal(t.bookingId, 'SINGLE'); }
    this.saveTrips(); this.renderActiveTrips();
  },

  openSamplePhotoModal(id, stage = 'SAMPLE') { this._photoId = id; this._photoStage = stage; this._photos = []; document.getElementById('hc-sample-photo-preview').innerHTML = ''; document.getElementById('hc-sample-photo-modal').style.display = 'flex'; },
  openPhoto(id, stage) { return this.openSamplePhotoModal(id, stage); },

  async handleSamplePhotoSelection(ev) {
    const prev = document.getElementById('hc-sample-photo-preview');
    for (const f of [...(ev.target.files || [])]) {
      const dataUrl = await new Promise((res) => {
        const r = new FileReader();
        r.onload = () => {
          const img = new Image();
          img.onload = () => {
            const s = Math.min(1, 1280 / (img.width || 1280));
            const cv = document.createElement('canvas'); cv.width = img.width * s; cv.height = img.height * s;
            cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
            res(cv.toDataURL('image/jpeg', 0.72));
          };
          img.src = String(r.result || '');
        };
        r.readAsDataURL(f);
      });
      this._photos.push(dataUrl);
      prev.insertAdjacentHTML('beforeend', `<img src="${dataUrl}" class="hc-sample-thumb">`);
    }
  },

  async uploadSamplePhotosToDrive() {
    const t = this.activeTrips.find((x) => x.bookingId === this._photoId);
    if (!t || !this._photos.length) return Utils.showToast('Select at least 1 photo.', 'error');
    if (!navigator.onLine || typeof Api === 'undefined') return Utils.showToast('Internet required for Drive upload.', 'error');
    const folderId = Config?.SAMPLE_DRIVE_FOLDER_ID || this.DEFAULT_DRIVE_FOLDER;
    await Promise.all(this._photos.map((d, i) => Api.request('uploadSamplePhoto', { folderId, bookingId: t.bookingId, customerName: t.patientName || 'Customer', stage: this._photoStage, fileName: `${t.bookingId}_${this._photoStage}_${i + 1}.jpg`, mimeType: 'image/jpeg', base64Data: d.split(',')[1] || '' })));
    t.samplePhotoUploaded = true;
    t.visitCycle = this._photoStage === 'FASTING' ? 'PP_ARRIVE' : (this._photoStage === 'PP' ? 'PP_DROP' : 'SINGLE_DROP');
    this.saveTrips(); this.renderActiveTrips(); this.closeModal('hc-sample-photo-modal');
    Utils.showToast('Photo uploaded to Drive!', 'success');
  },

  completeLabDrop(id) {
    const t = this.activeTrips.find((x) => x.bookingId === id);
    if (!t) return;
    if (t.isCash && !t.cashReceivedConfirmed) return Utils.showToast('Tap "Received Cash" first!', 'error');
    const fee = Number(t.techEarning || this.FEES.SINGLE), cod = t.isCash ? Number(t.finalAmount || 0) : 0;
    this.wallet.availableBalance = Number(this.wallet.availableBalance || 0) + fee;
    this.wallet.totalEarned += fee;
    if (cod > 0) { this.wallet.codCashHeld += cod; this.wallet.codPendingSinceDate = this.wallet.codPendingSinceDate || this.ymd(); }
    this.wallet.ledger.unshift({ id: `TXN${Date.now()}`, type: 'CREDIT', title: `${t.bookingId} • ${t.patientName}`, sub: cod ? `Cash ₹${cod}` : 'Paid Online', amount: fee, date: new Date().toISOString() });
    this.completedTrips.unshift({ ...t, completedAt: new Date().toISOString() });
    this.activeTrips = this.activeTrips.filter((x) => x.bookingId !== id);
    this.saveWallet(); this.saveTrips(); this.renderActiveTrips();
    if (navigator.onLine && typeof Api !== 'undefined') Api.request('completeHomeCollection', { bookingId: t.bookingId, captainId: this.currentCaptain.id, captainName: this.currentCaptain.name, techEarning: fee, paymentMode: cod ? 'CASH' : 'ONLINE', codCollected: cod }).catch(() => {});
    Utils.showToast(`₹${fee} credited to Wallet!`, 'success');
  },
  completeDrop(id) { return this.completeLabDrop(id); },

  async syncAdminCash() {
    if (!this.currentCaptain || Number(this.wallet.codCashHeld || 0) <= 0 || !navigator.onLine || typeof Api === 'undefined') return;
    try {
      const res = await Api.request('getCaptainProfileAndRatings', { captainId: this.currentCaptain.id });
      const cap = res?.captain;
      if (cap && /settled/i.test(String(cap.cashSettlementStatus || '')) && cap.lastSettledAt && cap.lastSettledAt !== this.wallet.lastSettledAt) {
        this.wallet.codCashHeld = 0; this.wallet.cashSettlementStatus = 'CASH_SETTLED'; this.wallet.lastSettledAt = cap.lastSettledAt;
        this.saveWallet();
      }
    } catch {}
  },

  async syncCaptainProfileAndRatings() {
    if (this.currentCaptain && navigator.onLine && typeof Api !== 'undefined') {
      try { const r = await Api.request('getCaptainProfileAndRatings', { captainId: this.currentCaptain.id }); if (r?.ratings) this.ratingsData = r.ratings; } catch {}
    }
    this.renderProfile();
  },
  syncProfileAndRatings() { return this.syncCaptainProfileAndRatings(); },

  saveCaptainProfile() {
    const name = document.getElementById('hc-inp-name')?.value.trim();
    const mobile = (document.getElementById('hc-inp-mobile')?.value || '').replace(/\D/g, '').slice(-10);
    const upiId = document.getElementById('hc-inp-upi')?.value.trim();
    if (!name || mobile.length !== 10 || !upiId) return Utils.showToast('Enter Name, 10-digit Phone & UPI ID', 'error');
    this.currentCaptain = { ...this.currentCaptain, name, mobile, upiId, address: document.getElementById('hc-inp-address')?.value.trim() || '' };
    localStorage.setItem(`selfcare_hc_profile_${this.currentCaptain.id}`, JSON.stringify(this.currentCaptain));
    this.renderProfile();
    if (navigator.onLine && typeof Api !== 'undefined') Api.request('updateCaptainProfile', { captainId: this.currentCaptain.id, ...this.currentCaptain }).catch(() => {});
    Utils.showToast('Profile saved!', 'success');
  },

  renderProfile() {
    const c = this.currentCaptain; if (!c) return;
    const init = String(c.name || 'SC').split(' ').map((p) => p[0]).join('').toUpperCase().slice(0, 2);
    this.setText('hc-header-avatar', init); this.setText('hc-prof-avatar', init);
    this.setText('hc-prof-name', c.name); this.setText('hc-prof-id-badge', `ID: ${c.id}`);
    this.setVal('hc-inp-name', c.name); this.setVal('hc-inp-mobile', c.mobile); this.setVal('hc-inp-address', c.address); this.setVal('hc-inp-upi', c.upiId);
    const rev = document.getElementById('hc-reviews-list');
    if (rev) rev.innerHTML = (this.ratingsData.reviews || []).length ? this.ratingsData.reviews.map((r) => `<div class="hc-ledger-row"><strong>${Utils.escapeHtml(r.patientName)}</strong><span>★ ${r.stars}</span></div>`).join('') : '<div class="hc-empty-state">No feedback yet.</div>';
  },

  renderStats() {
    const ref = document.getElementById('hc-stats-date-picker')?.value || this.ymd();
    let dE = 0, dV = 0;
    this.completedTrips.forEach((t) => { if (this.ymd(new Date(t.completedAt || 0)) === ref) { dV++; dE += Number(t.techEarning || this.FEES.SINGLE); } });
    this.setText('hc-stat-day-visits', `${dV} Visits`); this.setText('hc-stat-day-earn', `₹${dE}`);
  },

  setDayFilter(f) { this.dayFilter = f; this.renderIncomingList(); },
  onStatsDateChange() { this.renderStats(); },
  onHistoryDateChange() { this.renderHistory(); },
  setHistoryPeriod(p) { this.historyPeriodFilter = p; this.renderHistory(); },
  setHistoryType(t) { this.historyTypeFilter = t; this.renderHistory(); },

  renderHistory() {
    const box = document.getElementById('hc-history-container'); if (!box) return;
    box.innerHTML = this.completedTrips.length ? this.completedTrips.slice(0, 30).map((t) => `<div class="hc-order-card"><strong>${Utils.escapeHtml(t.bookingId)} • ${Utils.escapeHtml(t.patientName)}</strong><span class="hc-fee-tag">+₹${t.techEarning}</span></div>`).join('') : '<div class="hc-empty-state">No completed trips yet.</div>';
  },

  switchTab(tab) {
    if (tab === 'wallet') return (window.location.href = 'wallet.html');
    if (tab === 'ild') return (window.location.href = 'ild.html');
    ['orders', 'history', 'profile'].forEach((t) => {
      const v = document.getElementById(`hc-view-${t}`), b = document.getElementById(`tab-btn-${t}`);
      if (v) v.style.display = t === tab ? 'block' : 'none';
      b?.classList.toggle('active', t === tab);
    });
    if (tab === 'history') this.renderHistory();
    else if (tab === 'profile') this.syncCaptainProfileAndRatings();
  }
};

document.addEventListener('DOMContentLoaded', () => HomeCollectionApp.init());
window.HomeCollectionApp = HomeCollectionApp;
