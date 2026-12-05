/* file: assets/js/home-collection.js */
/**
 * Selfcare Diagnostics - Home Collection Captain Portal v6.0.0
 * Features:
 * - Broadcasts new bookings from anywhere to ALL online technicians (zero radius drop)
 * - Auto-opens New Bookings tab + forces Rapido popup & loud siren on notification tap (even if seen earlier)
 * - Ensures Duty defaults to ONLINE when opened from notification so New Bookings never shows 0
 * - Shows Today (Innaikku) / Tomorrow (Nalaikku) + Date & Time Slot everywhere
 * - Continuous loud dual-tone siren + vibration loop until Accept, Decline, or another technician accepts
 */

const HomeCollectionApp = {
  SINGLE_VISIT_FEE: 150,
  MULTI_VISIT_FEE: 250,
  SAME_DAY_ADDON_FEE: 50,
  GEOFENCE_ARRIVAL_METERS: 100,
  ADMIN_WHATSAPP_NUMBER: '917010174890',

  DEFAULT_DELIVERY_LAB: {
    name: 'Vettuvankeni Main Hub (ECR)',
    address: 'Vettuvankeni, ECR, Chennai',
    lat: 12.9428,
    lng: 80.2562
  },

  activeDeliveryLab: null,
  isOnline: true,
  notificationsEnabled: false,
  pollTimer: null,
  silentGpsTimer: null,
  dayFilter: 'ALL',
  selectedDashboardBox: 'ACTIVE',
  _fcmOnMessageBound: false,
  _audioCtx: null,
  _wakeLock: null,
  _pendingCancelBookingId: null,

  historyPeriodFilter: 'DAY',
  historyTypeFilter: 'ALL',

  currentCaptain: null,
  incomingOrders: [],
  missedOrders: [],
  activeTrips: [],
  completedTrips: [],
  rejectedTrips: [],

  otpTargetBookingId: null,
  popupOrder: null,
  alertLoopTimerId: null,
  seenAlertIds: new Set(),
  declinedIds: new Set(),

  ratingsData: {
    average: 4.9,
    totalCount: 0,
    breakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
    reviews: []
  },

  wallet: {
    availableBalance: 0,
    totalEarned: 0,
    totalPaidOut: 0,
    codCashHeld: 0,
    codPendingSinceDate: '',
    cashSettlementStatus: '',
    lastSettlementRef: '',
    lastSettledAt: '',
    bank: { holderName: '', upiId: '', accountNo: '', ifsc: '' },
    ledger: []
  },

  init() {
    this.lockHardwareBackNavigation();
    this.registerServiceWorkerNotifications();
    this.ensureMissedOrderToastExists();

    const session = this.getSavedCaptainSession();
    if (!session) {
      window.location.replace('index.html');
      return;
    }

    this.currentCaptain = session;
    this.loadAdminDeliveryLabFromStorage();
    this.unlockAppShell();
    this.checkUrlPopupAction();
  },

  ensureMissedOrderToastExists() {
    if (document.getElementById('hc-missed-order-toast')) return;
    const div = document.createElement('div');
    div.id = 'hc-missed-order-toast';
    div.style.cssText = 'display:none; position:fixed; top:16px; left:50%; transform:translateX(-50%); z-index:99999; background:#DC2626; color:#FFFFFF; padding:14px 20px; border-radius:14px; font-weight:800; font-size:14px; box-shadow:0 12px 30px rgba(220,38,38,0.45); align-items:center; gap:10px; width:92%; max-width:420px;';
    div.innerHTML = `
      <span style="font-size:20px;">⚠️</span>
      <div>
        <div>You missed that order!</div>
        <div style="font-size:11.5px; font-weight:600; opacity:0.9;">Another technician accepted this pickup first.</div>
      </div>
    `;
    document.body.appendChild(div);
  },

  lockHardwareBackNavigation() {
    try {
      window.history.pushState({ hcLocked: true }, '', window.location.href);
      window.addEventListener('popstate', () => {
        window.history.pushState({ hcLocked: true }, '', window.location.href);
      });
    } catch (e) {}
  },

  loadAdminDeliveryLabFromStorage() {
    try {
      const keys = ['selfcare_admin_delivery_lab', 'selfcare_delivery_lab_config', 'selfcare_default_delivery_lab', 'selfcare_app_settings'];
      for (const k of keys) {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const labObj = parsed?.deliveryLab || parsed;
        if (labObj && (labObj.name || labObj.labName || labObj.lat || labObj.address)) {
          this.applyAdminDeliveryLab(labObj, false);
          return;
        }
      }
    } catch (e) {}
    if (!this.activeDeliveryLab) this.activeDeliveryLab = { ...this.DEFAULT_DELIVERY_LAB };
  },

  applyAdminDeliveryLab(rawLab, persist = true) {
    if (!rawLab) return;
    const name = String(rawLab.deliveryLabName || rawLab.labName || rawLab.name || '').trim();
    const address = String(rawLab.deliveryLabAddress || rawLab.labAddress || rawLab.address || '').trim();
    let lat = Number(rawLab.deliveryLabLat || rawLab.labLat || rawLab.lat || 0);
    let lng = Number(rawLab.deliveryLabLng || rawLab.labLng || rawLab.lng || 0);

    if ((!lat || !lng) && (address || rawLab.gps || rawLab.location)) {
      const coords = this.parseCoordsFromString(rawLab.gps || rawLab.location || address);
      if (coords) { lat = coords.lat; lng = coords.lng; }
    }
    if (!name && !address && (!lat || !lng)) return;

    const updatedLab = {
      name: name || this.activeDeliveryLab?.name || this.DEFAULT_DELIVERY_LAB.name,
      address: address || (lat && lng ? `${lat}, ${lng}` : (this.activeDeliveryLab?.address || this.DEFAULT_DELIVERY_LAB.address)),
      lat: lat || this.activeDeliveryLab?.lat || this.DEFAULT_DELIVERY_LAB.lat,
      lng: lng || this.activeDeliveryLab?.lng || this.DEFAULT_DELIVERY_LAB.lng
    };

    this.activeDeliveryLab = updatedLab;
    if (persist) {
      try { localStorage.setItem('selfcare_admin_delivery_lab', JSON.stringify(updatedLab)); } catch (e) {}
    }

    const hubLbl = document.getElementById('hc-active-hub-lbl');
    if (hubLbl) hubLbl.textContent = updatedLab.name;
  },

  async syncAdminDeliveryLabConfig() {
    this.loadAdminDeliveryLabFromStorage();
    if (!navigator.onLine || typeof Api === 'undefined') return;
    for (const actionName of ['getDeliveryLabSettings', 'getAdminSettings', 'getAppSettings']) {
      try {
        const res = await Api.request(actionName, { captainId: this.currentCaptain?.id || '' });
        const cfg = res?.deliveryLab || res?.settings?.deliveryLab || res?.data?.deliveryLab || res?.data || res;
        if (cfg && (cfg.deliveryLabName || cfg.labName || cfg.name || cfg.deliveryLabLat || cfg.lat)) {
          this.applyAdminDeliveryLab(cfg, true);
          break;
        }
      } catch (e) {}
    }
  },

  getSavedCaptainSession() {
    try {
      const raw =
        localStorage.getItem('selfcare_captain_session') ||
        localStorage.getItem('selfcare_active_tech') ||
        localStorage.getItem('selfcare_active_technician');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const staffId = parsed?.id || parsed?.staffId || parsed?.captainId;
      if (!staffId) return null;

      const savedProfile = JSON.parse(localStorage.getItem(`selfcare_hc_profile_${staffId}`) || '{}');
      return {
        id: staffId,
        name: savedProfile.name || parsed.name || parsed.technicianName || parsed.captainName || 'Selfcare Captain',
        age: savedProfile.age || parsed.age || '',
        gender: savedProfile.gender || parsed.gender || 'Male',
        mobile: savedProfile.mobile || parsed.mobile || (parsed.branchPhone ? String(parsed.branchPhone).replace(/\D/g, '').slice(-10) : ''),
        address: savedProfile.address || parsed.address || parsed.zone || '',
        lat: Number(savedProfile.lat || parsed.lat || 0) || null,
        lng: Number(savedProfile.lng || parsed.lng || 0) || null,
        locationText: savedProfile.locationText || parsed.locationText || '',
        upiId: savedProfile.upiId || parsed.upiId || '',
        upiHolderName: savedProfile.upiHolderName || parsed.upiHolderName || parsed.name || '',
        accountNo: savedProfile.accountNo || parsed.accountNo || '',
        ifsc: savedProfile.ifsc || parsed.ifsc || '',
        rating: Number(parsed.rating || 4.9),
        ratingCount: Number(parsed.ratingCount || 0)
      };
    } catch (e) {
      return null;
    }
  },

  loadAlertMemory() {
    try {
      const declined = JSON.parse(localStorage.getItem(`selfcare_hc_declined_${this.currentCaptain.id}`) || '[]');
      const seen = JSON.parse(localStorage.getItem(`selfcare_hc_seen_${this.currentCaptain.id}`) || '[]');
      this.declinedIds = new Set(Array.isArray(declined) ? declined : []);
      this.seenAlertIds = new Set(Array.isArray(seen) ? seen : []);
    } catch (e) {}
  },

  saveAlertMemory() {
    try {
      localStorage.setItem(`selfcare_hc_declined_${this.currentCaptain.id}`, JSON.stringify(Array.from(this.declinedIds).slice(-500)));
      localStorage.setItem(`selfcare_hc_seen_${this.currentCaptain.id}`, JSON.stringify(Array.from(this.seenAlertIds).slice(-500)));
    } catch (e) {}
  },

  logoutCaptain() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.silentGpsTimer) clearInterval(this.silentGpsTimer);
    this.stopContinuousAlertLoop();
    this.syncDutyStatusToBackend(false);

    localStorage.removeItem('selfcare_captain_session');
    localStorage.removeItem('selfcare_active_tech');
    localStorage.removeItem('selfcare_active_technician');
    localStorage.removeItem('selfcare_active_user');
    localStorage.removeItem('selfcare_user_role');
    localStorage.removeItem('selfcare_tech_workspace');
    localStorage.removeItem('selfcare_auth_token');
    window.location.replace('index.html?logout=true');
  },

  unlockAppShell() {
    const appShell = document.getElementById('hc-app-shell');
    if (appShell) appShell.style.display = 'block';

    const isAndroid = /android/i.test(navigator.userAgent || '');
    const batBar = document.getElementById('hc-battery-quick-bar');
    if (batBar && isAndroid) {
      batBar.style.display = 'flex';
    }

    const params = new URLSearchParams(window.location.search);
    const hasNotifAction = Boolean(params.get('hc_action'));

    // Default to ONLINE unless explicitly turned OFF by user (and force ONLINE if opened via notification)
    const dutyStored = localStorage.getItem('selfcare_hc_online');
    const savedOnline = hasNotifAction ? true : (dutyStored === 'false' ? false : true);
    this.isOnline = savedOnline;

    const notifStored = localStorage.getItem('selfcare_hc_notif_enabled');
    const permGranted = ('Notification' in window) && Notification.permission === 'granted';
    const savedNotif = notifStored === null ? permGranted : (notifStored !== 'false' && permGranted);
    this.notificationsEnabled = savedNotif;

    this.loadAlertMemory();
    this.loadWalletData();
    this.loadTripsData();
    this.syncAdminDeliveryLabConfig();
    this.syncCaptainProfileAndRatings();

    const todayYmd = this.getLocalYmd(new Date());
    const datePicker = document.getElementById('hc-stats-date-picker');
    if (datePicker) { datePicker.max = todayYmd; datePicker.value = todayYmd; }

    const histDatePicker = document.getElementById('hc-history-date-picker');
    if (histDatePicker) { histDatePicker.max = todayYmd; histDatePicker.value = todayYmd; }

    const hubLbl = document.getElementById('hc-active-hub-lbl');
    if (hubLbl && this.activeDeliveryLab) hubLbl.textContent = this.activeDeliveryLab.name;

    this.updateHeaderWalletBadge();
    this.renderPerformanceStats();
    this.renderHistory();
    this.renderProfileView();
    this.updateCashSettlementLockBanner();
    this.updateDashboardBoxCounts();
    this.selectDashboardBox(hasNotifAction ? 'NEW' : (this.activeTrips.length > 0 ? 'ACTIVE' : 'NEW'));

    const urlTab = params.get('tab');
    if (urlTab === 'history' || urlTab === 'profile') {
      this.switchTab(urlTab);
    }

    const dutyToggle = document.getElementById('hc-duty-toggle');
    if (dutyToggle) dutyToggle.checked = savedOnline;

    const notifToggle = document.getElementById('hc-notif-toggle');
    if (notifToggle) notifToggle.checked = savedNotif;

    this.updateNotifUiState();
    this.toggleDuty(savedOnline, true);

    this.initFcmPushNotifications();
    this.checkFirstTimeCaptainPermissions();

    const unlockAudioOnce = () => {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx && !this._audioCtx) this._audioCtx = new AudioCtx();
        if (this._audioCtx && this._audioCtx.state === 'suspended') {
          this._audioCtx.resume().catch(() => {});
        }
      } catch (e) {}
    };
    document.addEventListener('touchstart', unlockAudioOnce, { once: true });
    document.addEventListener('click', unlockAudioOnce, { once: true });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (event) => {
        const msg = event.data || {};
        if (msg.type === 'SW_UPDATED') {
          this.syncStateToServiceWorker();
          this.initFcmPushNotifications();
          return;
        }
        if (msg.type === 'FCM_PUSH_RECEIVED') {
          const bid = String(msg.bookingId || '').trim();
          this.switchTab('orders');
          this.selectDashboardBox('NEW');
          this.syncBookings(false).then(() => {
            if (bid) {
              const target = this.incomingOrders.find(o => String(o.bookingId) === bid) || this.incomingOrders[0];
              if (target && !this.popupOrder) this.triggerRapidoIncomingAlert(target);
            }
          });
          return;
        }
        if (msg.type === 'CAPTAIN_POPUP_ACTION' && msg.bookingId) {
          if (msg.action === 'accept') {
            this.stopContinuousAlertLoop();
            this.acceptBooking(msg.bookingId, true);
          } else if (msg.action === 'decline') {
            this.stopContinuousAlertLoop();
            this.markOrderDeclinedPermanently(msg.bookingId);
          } else if (msg.action === 'open') {
            this.openBookingFromNotification(msg.bookingId);
          }
        }
      });
    }

    window.addEventListener('storage', (ev) => {
      if (['selfcare_admin_delivery_lab', 'selfcare_delivery_lab_config', 'selfcare_default_delivery_lab', 'selfcare_app_settings'].includes(ev.key)) {
        this.loadAdminDeliveryLabFromStorage();
      }
      if (ev.key === `selfcare_hc_wallet_${this.currentCaptain.id}` || ev.key === 'selfcare_tech_cash_settlement_status') {
        this.loadWalletData();
        this.syncAdminCashSettlementStatus();
        this.updateHeaderWalletBadge();
        this.updateCashSettlementLockBanner();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        try {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (AudioCtx && !this._audioCtx) this._audioCtx = new AudioCtx();
          if (this._audioCtx && this._audioCtx.state === 'suspended') {
            this._audioCtx.resume().catch(() => {});
          }
        } catch (e) {}

        this.loadWalletData();
        this.loadTripsData();
        this.syncAdminCashSettlementStatus();
        this.updateHeaderWalletBadge();
        this.updateCashSettlementLockBanner();
        this.renderPerformanceStats();
        if (this.isOnline) {
          this.syncDutyStatusToBackend(true);
          this.initFcmPushNotifications();
          this.syncBookings(false);
        }
      }
    });
  },

  formatDayAndDateLabel(rawDate) {
    const todayYmd = this.getLocalYmd(new Date());
    const tomorrowYmd = this.getTomorrowYmd();
    const ymd = this.normalizeBookingDateYmd(rawDate) || todayYmd;

    let dObj = new Date();
    const parts = ymd.split('-').map(Number);
    if (parts.length === 3) dObj = new Date(parts[0], parts[1] - 1, parts[2]);

    const niceDate = dObj.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });

    if (ymd === tomorrowYmd) return `Tomorrow (Nalaikku) • ${niceDate}`;
    return `Today (Innaikku) • ${niceDate}`;
  },

  formatBookingDateSlotLabel(b) {
    const dayDate = this.formatDayAndDateLabel(b.collectionDate || b.date || b.appointmentDate);
    const slot = String(b.timeSlot || b.slot || 'Scheduled Slot').trim();
    return `${dayDate} • ${slot}`;
  },

  refreshCaptainGpsNow() {
    return new Promise((resolve) => {
      if (!('geolocation' in navigator)) {
        resolve({ lat: this.currentCaptain?.lat || null, lng: this.currentCaptain?.lng || null });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          if (lat && lng) {
            this.currentCaptain.lat = lat;
            this.currentCaptain.lng = lng;
            this.currentCaptain.locationText = `${lat}, ${lng}`;
            localStorage.setItem(`selfcare_hc_profile_${this.currentCaptain.id}`, JSON.stringify(this.currentCaptain));
            localStorage.setItem('selfcare_captain_session', JSON.stringify(this.currentCaptain));
            this.syncStateToServiceWorker();
          }
          resolve({ lat, lng });
        },
        () => resolve({ lat: this.currentCaptain?.lat || null, lng: this.currentCaptain?.lng || null }),
        { enableHighAccuracy: true, timeout: 4000, maximumAge: 2000 }
      );
    });
  },

  computeOrderDistanceKm(b) {
    const custCoords = this.extractCustomerCoordinates(b);
    const techLat = Number(this.currentCaptain?.lat || 0);
    const techLng = Number(this.currentCaptain?.lng || 0);
    if (custCoords && techLat && techLng) {
      return Number(this.calculateDistanceKm(techLat, techLng, custCoords.lat, custCoords.lng).toFixed(2));
    }
    return null;
  },

  checkFirstTimeCaptainPermissions() {
    try {
      const setupDone = localStorage.getItem(`selfcare_hc_perm_setup_${this.currentCaptain.id}`);
      const notifGranted = ('Notification' in window) && Notification.permission === 'granted';
      const hasGps = Boolean(this.currentCaptain?.lat && this.currentCaptain?.lng);

      if (setupDone === 'true' && notifGranted && hasGps) return;
      this.showFirstTimePermissionModal(notifGranted, hasGps);
    } catch (e) {}
  },

  showFirstTimePermissionModal(notifGranted, hasGps) {
    let modal = document.getElementById('hc-first-perm-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'hc-first-perm-modal';
      modal.style.cssText = 'position:fixed; inset:0; z-index:99998; background:rgba(15,23,42,0.88); display:flex; align-items:center; justify-content:center; padding:16px; backdrop-filter:blur(6px);';
      modal.innerHTML = `
        <div style="background:#FFFFFF; border-radius:20px; padding:22px; width:100%; max-width:400px; box-shadow:0 20px 50px rgba(0,0,0,0.4);">
          <div style="font-size:28px; text-align:center; margin-bottom:6px;">🛵🔔</div>
          <h3 style="margin:0 0 6px; text-align:center; color:#0F172A; font-size:18px; font-weight:800;">Enable Loud Rapido Order Alerts</h3>
          <p style="margin:0 0 16px; text-align:center; color:#475569; font-size:12.5px; line-height:1.45;">
            App close / screen off-la irunthaalum loud siren &amp; popup vara keela irukkara permissions-a allow pannunga:
          </p>

          <div style="display:flex; flex-direction:column; gap:10px; margin-bottom:16px;">
            <div style="display:flex; justify-content:space-between; align-items:center; background:#F8FAFC; padding:10px 12px; border-radius:12px; border:1px solid #E2E8F0;">
              <div style="font-size:12.5px; font-weight:700; color:#1E293B;">1. Pop-up Loud Sound &amp; Alerts</div>
              <span id="hc-perm-notif-st" style="font-size:11px; font-weight:800; color:#DC2626;">PENDING</span>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; background:#F8FAFC; padding:10px 12px; border-radius:12px; border:1px solid #E2E8F0;">
              <div style="font-size:12.5px; font-weight:700; color:#1E293B;">2. Live GPS (Distance Match)</div>
              <span id="hc-perm-gps-st" style="font-size:11px; font-weight:800; color:#DC2626;">PENDING</span>
            </div>
            <div style="background:#FFFBEB; padding:10px 12px; border-radius:12px; border:1px solid #FDE68A; font-size:11.5px; color:#92400E; line-height:1.4;">
              <strong>3. App Close &amp; Lock Screen Wakeup:</strong><br>
              Phone Settings-la <b>Battery → Unrestricted</b> &amp; <b>Notifications → Pop on screen + Lock screen</b> ON pannunga.
              <button type="button" onclick="HomeCollectionApp.openAndroidBatterySettings()" style="margin-top:8px; width:100%; background:#F59E0B; color:#FFFFFF; border:none; padding:9px 10px; border-radius:8px; font-weight:800; font-size:12px; cursor:pointer;">
                ⚙️ Open Phone Battery Settings
              </button>
            </div>
          </div>

          <button type="button" onclick="HomeCollectionApp.grantAllCaptainPermissions()" style="width:100%; background:linear-gradient(135deg,#059669,#047857); color:#FFFFFF; border:none; padding:14px; border-radius:12px; font-weight:800; font-size:14px; cursor:pointer; box-shadow:0 8px 20px rgba(5,150,105,0.35);">
            ✓ Allow All &amp; Test Loud Sound
          </button>
        </div>
      `;
      document.body.appendChild(modal);
    }

    const nEl = document.getElementById('hc-perm-notif-st');
    const gEl = document.getElementById('hc-perm-gps-st');
    if (nEl && notifGranted) { nEl.textContent = '✓ ALLOWED'; nEl.style.color = '#059669'; }
    if (gEl && hasGps) { gEl.textContent = '✓ ALLOWED'; gEl.style.color = '#059669'; }
    modal.style.display = 'flex';
  },

  async grantAllCaptainPermissions() {
    const notifToggle = document.getElementById('hc-notif-toggle');
    if (notifToggle) notifToggle.checked = true;
    await this.toggleNotifications(true);
    this.playRapidoAlertTone();

    const notifOk = ('Notification' in window) && Notification.permission === 'granted';
    const nEl = document.getElementById('hc-perm-notif-st');
    if (nEl && notifOk) { nEl.textContent = '✓ ALLOWED'; nEl.style.color = '#059669'; }

    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          this.currentCaptain.lat = lat;
          this.currentCaptain.lng = lng;
          this.currentCaptain.locationText = `${lat}, ${lng}`;
          localStorage.setItem(`selfcare_hc_profile_${this.currentCaptain.id}`, JSON.stringify(this.currentCaptain));
          localStorage.setItem('selfcare_captain_session', JSON.stringify(this.currentCaptain));

          const gEl = document.getElementById('hc-perm-gps-st');
          if (gEl) { gEl.textContent = '✓ ALLOWED'; gEl.style.color = '#059669'; }

          localStorage.setItem(`selfcare_hc_perm_setup_${this.currentCaptain.id}`, 'true');
          this.syncStateToServiceWorker();
          this.syncDutyStatusToBackend(this.isOnline);
          this.syncBookings(false);

          setTimeout(() => {
            const modal = document.getElementById('hc-first-perm-modal');
            if (modal) modal.style.display = 'none';
          }, 700);
        },
        () => {
          localStorage.setItem(`selfcare_hc_perm_setup_${this.currentCaptain.id}`, 'true');
          const modal = document.getElementById('hc-first-perm-modal');
          if (modal) modal.style.display = 'none';
          Utils.showToast('Allow Location access in browser settings for exact distance.', 'info');
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    } else {
      localStorage.setItem(`selfcare_hc_perm_setup_${this.currentCaptain.id}`, 'true');
      const modal = document.getElementById('hc-first-perm-modal');
      if (modal) modal.style.display = 'none';
    }
  },

  openAndroidBatterySettings() {
    try {
      const isAndroid = /android/i.test(navigator.userAgent || '');
      if (!isAndroid) {
        Utils.showToast('iPad / iOS-la Battery settings thevai illai — Add to Home Screen panni Notifications Allow pannunga.', 'info');
        return;
      }

      window.location.href = 'intent:#Intent;action=android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS;end';

      setTimeout(() => {
        if (document.visibilityState === 'visible') {
          window.location.href = 'intent:#Intent;action=android.settings.APPLICATION_DETAILS_SETTINGS;data=package:com.android.chrome;end';
        }
      }, 900);
    } catch (e) {
      Utils.showToast('Phone Settings → Apps → Selfcare Captain / Chrome → Battery → Unrestricted select pannunga.', 'info');
    }
  },

  updateHeaderWalletBadge() {
    const el = document.getElementById('hc-header-wallet');
    if (!el) return;
    const bal = Number(this.wallet.availableBalance || 0);
    el.textContent = bal < 0 ? `-₹${Math.abs(bal)}` : `₹${bal}`;
    el.style.color = bal < 0 ? '#DC2626' : '';
  },

  isCashSettlementBlocked() {
    const due = Math.max(0, Number(this.wallet.codCashHeld || 0));
    if (due > 0) return true;
    try {
      const lockObj = JSON.parse(localStorage.getItem(`selfcare_captain_booking_lock_${this.currentCaptain?.id}`) || '{}');
      if (lockObj && lockObj.locked === true && Number(lockObj.pendingCash || 0) > 0) return true;
    } catch (e) {}
    return false;
  },

  updateCashSettlementLockBanner() {
    const banner = document.getElementById('hc-cash-lock-banner');
    const titleEl = document.getElementById('hc-cash-lock-title');
    const subEl = document.getElementById('hc-cash-lock-sub');
    if (!banner) return;

    const due = Math.max(0, Number(this.wallet.codCashHeld || 0));
    if (due <= 0) {
      banner.style.display = 'none';
      return;
    }

    banner.style.display = 'flex';
    if (titleEl) titleEl.textContent = `🔒 Pending Cash Settlement: ₹${due}`;
    if (subEl) subEl.textContent = `New bookings are still active; settle ₹${due} in Wallet when convenient.`;
  },

  updateDashboardBoxCounts() {
    const actCountEl = document.getElementById('hc-box-active-count');
    const newCountEl = document.getElementById('hc-box-new-count');
    if (actCountEl) actCountEl.textContent = (this.activeTrips || []).length;
    if (newCountEl) newCountEl.textContent = (this.incomingOrders || []).length;
  },

  selectDashboardBox(boxType) {
    this.selectedDashboardBox = boxType;
    const actBtn = document.getElementById('hc-box-btn-active');
    const newBtn = document.getElementById('hc-box-btn-new');
    const actWrap = document.getElementById('hc-active-trips-wrapper');
    const newWrap = document.getElementById('hc-new-bookings-wrapper');

    if (actBtn) actBtn.classList.toggle('selected', boxType === 'ACTIVE');
    if (newBtn) newBtn.classList.toggle('selected', boxType === 'NEW');

    if (boxType === 'ACTIVE') {
      if (actWrap) actWrap.style.display = 'block';
      if (newWrap) newWrap.style.display = 'none';
      this.renderActiveTrips();
    } else {
      if (actWrap) actWrap.style.display = 'none';
      if (newWrap) newWrap.style.display = 'block';
      this.renderIncomingList();
    }
  },

  onStatsDateChange(pickedVal) {
    const todayYmd = this.getLocalYmd(new Date());
    const datePicker = document.getElementById('hc-stats-date-picker');
    if (datePicker) datePicker.max = todayYmd;
    if (pickedVal && pickedVal > todayYmd && datePicker) datePicker.value = todayYmd;
    this.renderPerformanceStats();
  },

  startSilentLocationTracking() {
    if (this.silentGpsTimer) clearInterval(this.silentGpsTimer);
    const updateSilently = () => {
      if (!this.isOnline || !('geolocation' in navigator) || !this.currentCaptain) return;
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          if (!lat || !lng) return;
          const locStr = `${lat}, ${lng}`;
          this.currentCaptain.lat = lat;
          this.currentCaptain.lng = lng;
          this.currentCaptain.locationText = locStr;

          localStorage.setItem(`selfcare_hc_profile_${this.currentCaptain.id}`, JSON.stringify(this.currentCaptain));
          localStorage.setItem('selfcare_captain_session', JSON.stringify(this.currentCaptain));

          const locInput = document.getElementById('hc-inp-location');
          if (locInput && document.activeElement !== locInput) locInput.value = locStr;

          if (this.activeTrips.length > 0 && this.selectedDashboardBox === 'ACTIVE') this.renderActiveTrips();
          this.syncStateToServiceWorker();
          if (navigator.onLine && typeof Api !== 'undefined') {
            Api.request('updateTechnicianLocation', {
              captainId: this.currentCaptain.id,
              techId: this.currentCaptain.id,
              lat,
              lng,
              location: locStr,
              isOnline: true,
              updatedAt: new Date().toISOString()
            }).catch(() => {});
          }
        },
        () => {},
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 3000 }
      );
    };
    updateSilently();
    this.silentGpsTimer = setInterval(updateSilently, 5000);
  },

  stopSilentLocationTracking() {
    if (this.silentGpsTimer) { clearInterval(this.silentGpsTimer); this.silentGpsTimer = null; }
  },

  captureLiveLocationManual() {
    if (!('geolocation' in navigator)) {
      Utils.showToast('GPS Location is not supported on this device', 'error');
      return;
    }
    Utils.showToast('Fetching live GPS coordinates...', 'info');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const locStr = `${lat}, ${lng}`;
        this.currentCaptain.lat = lat;
        this.currentCaptain.lng = lng;
        this.currentCaptain.locationText = locStr;

        const locInp = document.getElementById('hc-inp-location');
        if (locInp) locInp.value = locStr;

        localStorage.setItem(`selfcare_hc_profile_${this.currentCaptain.id}`, JSON.stringify(this.currentCaptain));
        localStorage.setItem('selfcare_captain_session', JSON.stringify(this.currentCaptain));

        this.syncStateToServiceWorker();
        this.syncDutyStatusToBackend(this.isOnline);
        if (this.isOnline) this.syncBookings(false);
        if (this.activeTrips.length > 0) this.renderActiveTrips();
        Utils.showToast(`Live Location updated (${locStr})`, 'success');
      },
      () => Utils.showToast('Please allow GPS Location permission in browser settings.', 'error'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  },

  parseCoordsFromString(rawStr) {
    const rawLoc = String(rawStr || '').trim();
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
        if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && lat !== 0 && lng !== 0) return { lat, lng };
      }
    }
    return null;
  },

  extractCustomerCoordinates(b) {
    const directLat = Number(b.latitude || b.lat || b.customerLat || b.destCoords?.lat || 0);
    const directLng = Number(b.longitude || b.lng || b.customerLng || b.destCoords?.lng || 0);
    if (directLat && directLng && !b.destCoords?.isFallback) return { lat: directLat, lng: directLng };
    const rawLoc = String(b.location?.link || b.location || b.customerLocation || b.gpsLocation || '').trim();
    return this.parseCoordsFromString(rawLoc);
  },

  extractDeliveryLabDetails(b) {
    const labLat = Number(b.labLat || b.deliveryLabLat || b.dropLabLat || 0);
    const labLng = Number(b.labLng || b.deliveryLabLng || b.dropLabLng || 0);
    const labName = String(b.deliveryLabName || b.labName || b.targetLabName || '').trim();
    const labAddr = String(b.deliveryLabAddress || b.labAddress || b.labLocation || '').trim();
    if (labLat && labLng) {
      return { name: labName || this.activeDeliveryLab?.name || 'Assigned Delivery Lab', address: labAddr || `${labLat}, ${labLng}`, lat: labLat, lng: labLng, hasCustomBookingLab: true };
    }
    const currentAdminLab = this.activeDeliveryLab || this.DEFAULT_DELIVERY_LAB;
    return { ...currentAdminLab, hasCustomBookingLab: false };
  },

  calculateDistanceKm(lat1, lon1, lat2, lon2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(4));
  },

  getDistanceMetersFromCaptain(targetLat, targetLng) {
    const techLat = Number(this.currentCaptain?.lat || 0);
    const techLng = Number(this.currentCaptain?.lng || 0);
    if (!techLat || !techLng || !targetLat || !targetLng) return null;
    return Math.round(this.calculateDistanceKm(techLat, techLng, targetLat, targetLng) * 1000);
  },

  buildAccurateMapsUrl(b) {
    const coords = this.extractCustomerCoordinates(b);
    if (coords) return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${coords.lat},${coords.lng}`)}`;
    const rawLoc = String(b.location?.link || b.location || b.customerLocation || b.gpsLocation || '').trim();
    return (rawLoc.startsWith('http://') || rawLoc.startsWith('https://')) ? rawLoc : '';
  },

  buildLabMapsUrl(labInfo) {
    if (labInfo && labInfo.lat && labInfo.lng) return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${labInfo.lat},${labInfo.lng}`)}`;
    return '';
  },

  async toggleNotifications(enable) {
    const toggle = document.getElementById('hc-notif-toggle');
    if (enable) {
      if (!('Notification' in window)) {
        if (toggle) toggle.checked = false;
        this.notificationsEnabled = false;
        this.updateNotifUiState();
        return;
      }
      let permission = Notification.permission;
      if (permission === 'default') permission = await Notification.requestPermission();
      if (permission === 'granted') {
        this.notificationsEnabled = true;
        localStorage.setItem('selfcare_hc_notif_enabled', 'true');
        if (toggle) toggle.checked = true;
        this.playRapidoAlertTone();
        this.syncStateToServiceWorker();
        this.initFcmPushNotifications();
      } else {
        this.notificationsEnabled = false;
        localStorage.setItem('selfcare_hc_notif_enabled', 'false');
        if (toggle) toggle.checked = false;
      }
    } else {
      this.notificationsEnabled = false;
      localStorage.setItem('selfcare_hc_notif_enabled', 'false');
      if (toggle) toggle.checked = false;
      this.syncStateToServiceWorker();
    }
    this.updateNotifUiState();
  },

  async initFcmPushNotifications() {
    try {
      if (typeof firebase === 'undefined' || !('Notification' in window)) return;
      if (Notification.permission === 'granted') {
        this.notificationsEnabled = true;
        localStorage.setItem('selfcare_hc_notif_enabled', 'true');
        const notifToggle = document.getElementById('hc-notif-toggle');
        if (notifToggle) notifToggle.checked = true;
        this.updateNotifUiState();
      }

      const firebaseConfig = {
        apiKey: "AIzaSyDGu9ZYCjHPVU4kZC2jADqoxcc4NLoNB3s",
        authDomain: "selfcare-diagnostics-84a53.firebaseapp.com",
        projectId: "selfcare-diagnostics-84a53",
        storageBucket: "selfcare-diagnostics-84a53.firebasestorage.app",
        messagingSenderId: "660066717689",
        appId: "1:660066717689:web:d80396d5cd05300deeb728"
      };
      if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
      const messaging = firebase.messaging();
      const swReg = await navigator.serviceWorker.ready;

      if (!this._fcmOnMessageBound) {
        this._fcmOnMessageBound = true;
        messaging.onMessage((payload) => {
          const data = payload?.data || {};
          const notif = payload?.notification || {};
          const merged = { ...notif, ...data };
          const bookingId = String(merged.bookingId || '').trim();
          if (bookingId && this.declinedIds.has(bookingId)) return;

          if (data.status === 'MISSED' || data.action === 'ORDER_TAKEN') {
            if (bookingId) this.handleOrderMissedByOtherTech(bookingId);
            return;
          }

          this.switchTab('orders');
          this.selectDashboardBox('NEW');
          this.playRapidoAlertTone();

          if (Notification.permission === 'granted' && swReg?.showNotification) {
            const title = merged.title || '🛵 NEW PICKUP • Selfcare Captain';
            const body = merged.body || `${merged.patientName || 'Customer'} • ${merged.timeSlot || 'Scheduled Slot'}`;
            swReg.showNotification(title, {
              body,
              icon: './assets/images/logo.png',
              badge: './assets/images/logo.png',
              tag: `hc-pickup-${bookingId || Date.now()}`,
              renotify: true,
              requireInteraction: true,
              silent: false,
              vibrate: [800, 200, 800, 200, 900],
              data: { bookingId, url: `./home-collection.html?hc_action=open&bookingId=${encodeURIComponent(bookingId)}` }
            }).catch(() => {});
          }

          this.syncBookings(false).then(() => {
            const target = (bookingId && this.incomingOrders.find(o => String(o.bookingId) === bookingId)) || this.incomingOrders[0];
            if (target && !this.popupOrder) {
              this.triggerRapidoIncomingAlert(target);
            }
          });
        });
      }

      if (Notification.permission === 'granted') {
        const fcmToken = await messaging.getToken({
          vapidKey: 'BGRfn6LPCW4-eDTuK7XSQMv121el0o62wu6Wl9FtY5wwtyOdGhY5Op80r8RlzrNUmiFEpmPdVUmrp2b8Rvi7OgA',
          serviceWorkerRegistration: swReg
        });
        if (fcmToken && this.currentCaptain?.id && navigator.onLine && typeof Api !== 'undefined') {
          localStorage.setItem(`selfcare_hc_fcm_token_${this.currentCaptain.id}`, fcmToken);
          Api.request('saveTechnicianFcmToken', {
            captainId: this.currentCaptain.id,
            techId: this.currentCaptain.id,
            fcmToken,
            lat: this.currentCaptain.lat || '',
            lng: this.currentCaptain.lng || '',
            isOnline: this.isOnline,
            broadcastAll: true
          }).catch(() => {});
        }
      }
    } catch (e) {}
  },

  enableBothDutyAndAlerts() {
    const dutyToggle = document.getElementById('hc-duty-toggle');
    const notifToggle = document.getElementById('hc-notif-toggle');
    if (dutyToggle && !this.isOnline) { dutyToggle.checked = true; this.toggleDuty(true); }
    if (notifToggle && !this.notificationsEnabled) { notifToggle.checked = true; this.toggleNotifications(true); }
  },

  updateNotifUiState() {
    const lbl = document.getElementById('hc-notif-label');
    const pill = document.getElementById('hc-notif-pill-box');
    const banner = document.getElementById('hc-alert-status-banner');
    if (this.notificationsEnabled) {
      if (lbl) { lbl.textContent = '🔔 ON'; lbl.classList.add('online'); }
      if (pill) pill.classList.add('is-online');
    } else {
      if (lbl) { lbl.textContent = '🔕 OFF'; lbl.classList.remove('online'); }
      if (pill) pill.classList.remove('is-online');
    }
    if (banner) {
      banner.style.display = (this.isOnline && this.notificationsEnabled) ? 'none' : 'flex';
    }
  },

  async syncStateToServiceWorker() {
    try {
      const reg = await navigator.serviceWorker?.ready;
      if (reg && reg.active) {
        reg.active.postMessage({
          type: 'CAPTAIN_STATE_SYNC',
          isOnline: this.isOnline,
          notificationsEnabled: this.notificationsEnabled,
          captainId: this.currentCaptain?.id || '',
          lat: this.currentCaptain?.lat || null,
          lng: this.currentCaptain?.lng || null,
          broadcastAll: true,
          apiUrl: (typeof Config !== 'undefined' && Config.GAS_WEB_APP_URL) ? Config.GAS_WEB_APP_URL : '',
          declinedIds: Array.from(this.declinedIds).slice(-300)
        });
      }
    } catch (e) {}
  },

  saveCaptainProfile() {
    const name = String(document.getElementById('hc-inp-name')?.value || '').trim();
    const age = String(document.getElementById('hc-inp-age')?.value || '').trim();
    const mobile = String(document.getElementById('hc-inp-mobile')?.value || '').replace(/\D/g, '').slice(-10);
    const gender = String(document.getElementById('hc-inp-gender')?.value || 'Male').trim();
    const address = String(document.getElementById('hc-inp-address')?.value || '').trim();
    const locationText = String(document.getElementById('hc-inp-location')?.value || '').trim();
    const upiId = String(document.getElementById('hc-inp-upi')?.value || '').trim();
    const upiHolderName = String(document.getElementById('hc-inp-upi-name')?.value || '').trim();
    const accountNo = String(document.getElementById('hc-inp-acc')?.value || '').trim();
    const ifsc = String(document.getElementById('hc-inp-ifsc')?.value || '').trim().toUpperCase();

    if (!name || mobile.length !== 10 || !upiId) {
      Utils.showToast('Please enter Name, 10-digit Phone Number, and UPI ID', 'error');
      return;
    }

    const coordMatch = locationText.match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
    const lat = coordMatch ? Number(coordMatch[1]) : this.currentCaptain.lat;
    const lng = coordMatch ? Number(coordMatch[2]) : this.currentCaptain.lng;

    this.currentCaptain = {
      ...this.currentCaptain,
      name,
      age,
      mobile,
      gender,
      address,
      lat,
      lng,
      locationText: lat && lng ? `${lat}, ${lng}` : locationText,
      upiId,
      upiHolderName: upiHolderName || name,
      accountNo,
      ifsc
    };

    localStorage.setItem(`selfcare_hc_profile_${this.currentCaptain.id}`, JSON.stringify(this.currentCaptain));
    localStorage.setItem('selfcare_captain_session', JSON.stringify(this.currentCaptain));

    this.wallet.bank = { holderName: upiHolderName || name, upiId, accountNo, ifsc };
    this.saveWalletData();
    this.renderProfileView();
    this.syncStateToServiceWorker();

    if (navigator.onLine && typeof Api !== 'undefined') {
      Api.request('updateCaptainProfile', { captainId: this.currentCaptain.id, ...this.currentCaptain }).catch(() => {});
    }
    Utils.showToast('Profile, Location & UPI details saved!', 'success');
  },

  async syncAdminCashSettlementStatus() {
    if (!this.currentCaptain) return;
    const due = Math.max(0, Number(this.wallet.codCashHeld || 0));
    if (due <= 0) return;

    try {
      const settleMap = JSON.parse(localStorage.getItem('selfcare_tech_cash_settlement_status') || '{}');
      const localEntry = settleMap[this.currentCaptain.id];
      if (localEntry && Number(localEntry.cashInHand) === 0 && localEntry.settledAt) {
        const refId = `ADMIN_${localEntry.settledAt}`;
        const isNewer = !this.wallet.lastSettledAt || new Date(localEntry.settledAt) > new Date(this.wallet.lastSettledAt);
        if (isNewer && refId !== this.wallet.lastSettlementRef) {
          this.wallet.codCashHeld = 0;
          this.wallet.codPendingSinceDate = '';
          this.wallet.cashSettlementStatus = 'SETTLED';
          this.wallet.lastSettlementRef = refId;
          this.wallet.lastSettledAt = localEntry.settledAt;
          this.wallet.ledger.unshift({
            id: refId,
            type: 'SETTLED',
            title: 'SETTLED • Cash Settled by Admin',
            sub: `Ref: ${refId} • Bookings & Wallet Unlocked`,
            amount: due,
            date: localEntry.settledAt
          });
          this.saveWalletData();
          this.updateDashboardBoxCounts();
          return;
        }
      }

      if (navigator.onLine && typeof Api !== 'undefined') {
        const res = await Api.request('getCaptainProfileAndRatings', { captainId: this.currentCaptain.id });
        const cap = res?.captain;
        if (cap) {
          const sheetSettledTotal = Number(cap.cashSettledTotal || 0);
          const sheetSettledAt = String(cap.lastSettledAt || '').trim();
          const sheetStatus = String(cap.cashSettlementStatus || '').trim().toLowerCase();
          const lifetimeCash = (this.completedTrips || []).reduce((s, t) => s + (t?.isCash ? Number(t.finalAmount || t.totalAmount || 0) : 0), 0);

          const isSettledInSheet =
            (sheetStatus === 'cash settled' || sheetStatus === 'cash_settled' || sheetStatus === 'settled') &&
            sheetSettledAt !== '' &&
            (!this.wallet.lastSettledAt || new Date(sheetSettledAt) > new Date(this.wallet.lastSettledAt)) &&
            (lifetimeCash === 0 || sheetSettledTotal >= lifetimeCash);

          if (isSettledInSheet) {
            const refId = `ADMIN_${sheetSettledAt}`;
            this.wallet.codCashHeld = 0;
            this.wallet.codPendingSinceDate = '';
            this.wallet.cashSettlementStatus = 'SETTLED';
            this.wallet.lastSettlementRef = refId;
            this.wallet.lastSettledAt = sheetSettledAt;
            this.wallet.ledger.unshift({
              id: refId,
              type: 'SETTLED',
              title: 'SETTLED • Cash Settled by Admin',
              sub: `Ref: ${refId} • Bookings & Wallet Unlocked`,
              amount: due,
              date: sheetSettledAt
            });
            this.saveWalletData();
            this.updateDashboardBoxCounts();
            this.syncStateToServiceWorker();
          }
        }
      }
    } catch (e) {}
  },

  async syncCaptainProfileAndRatings() {
    if (!this.currentCaptain) return;
    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        const res = await Api.request('getCaptainProfileAndRatings', { captainId: this.currentCaptain.id });
        if (res && res.success && res.ratings) {
          this.ratingsData = {
            average: Number(res.ratings.average || this.currentCaptain.rating || 4.9),
            totalCount: Number(res.ratings.totalCount || 0),
            breakdown: res.ratings.breakdown || { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
            reviews: Array.isArray(res.ratings.reviews) ? res.ratings.reviews : []
          };
        }
        await this.syncAdminCashSettlementStatus();
      } catch (e) {}
    }
    this.renderProfileView();
  },

  renderProfileView() {
    if (!this.currentCaptain) return;
    const c = this.currentCaptain;
    const initials = String(c.name || 'SC').split(' ').map(p => p[0]).join('').toUpperCase().slice(0, 2);
    const headerAvatar = document.getElementById('hc-header-avatar');
    const profAvatar = document.getElementById('hc-prof-avatar');
    if (headerAvatar) headerAvatar.textContent = initials;
    if (profAvatar) profAvatar.textContent = initials;

    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };

    setTxt('hc-prof-name', c.name || 'Captain');
    setTxt('hc-prof-id-badge', `ID: ${c.id}`);
    setTxt('hc-prof-id-line', `ID: ${c.id} • ${c.address || 'Chennai Zone'}`);

    setVal('hc-inp-name', c.name);
    setVal('hc-inp-age', c.age);
    setVal('hc-inp-mobile', c.mobile);
    setVal('hc-inp-gender', c.gender || 'Male');
    setVal('hc-inp-address', c.address);
    setVal('hc-inp-location', c.locationText || (c.lat && c.lng ? `${c.lat}, ${c.lng}` : ''));
    setVal('hc-inp-upi', c.upiId);
    setVal('hc-inp-upi-name', c.upiHolderName || c.name);
    setVal('hc-inp-acc', c.accountNo);
    setVal('hc-inp-ifsc', c.ifsc);

    const avg = Number(this.ratingsData.average || c.rating || 4.9).toFixed(1);
    const total = Number(this.ratingsData.totalCount || c.ratingCount || 0);
    setTxt('hc-prof-rating-avg', avg);
    setTxt('hc-prof-rating-count', `(${total} Customer Ratings)`);
    setTxt('hc-rating-badge-right', `★ ${avg} / 5.0`);

    const barsEl = document.getElementById('hc-rating-bars');
    if (barsEl) {
      const bd = this.ratingsData.breakdown || {};
      const maxVal = Math.max(1, total);
      barsEl.innerHTML = [5, 4, 3, 2, 1].map(star => {
        const cnt = Number(bd[star] || 0);
        const pct = total > 0 ? Math.round((cnt / maxVal) * 100) : (star === 5 ? 90 : (star === 4 ? 10 : 0));
        return `<div class="hc-rating-bar-row"><span style="width:32px;">${star} ★</span><div class="hc-rating-track"><div class="hc-rating-fill" style="width:${pct}%"></div></div><span style="width:28px; text-align:right; color:#64748B;">${cnt}</span></div>`;
      }).join('');
    }
  },

  getLocalYmd(dateObj = new Date()) {
    return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
  },

  getTomorrowYmd() {
    const tmrw = new Date();
    tmrw.setDate(tmrw.getDate() + 1);
    return this.getLocalYmd(tmrw);
  },

  normalizeBookingDateYmd(rawDate) {
    if (!rawDate) return '';
    const s = String(rawDate).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    const parsed = new Date(s);
    return !isNaN(parsed.getTime()) ? this.getLocalYmd(parsed) : '';
  },

  setDayFilter(filterType) {
    this.dayFilter = filterType;
    ['ALL', 'TODAY', 'TOMORROW'].forEach(f => document.getElementById(`hc-flt-${f}`)?.classList.toggle('active', f === filterType));
    this.renderIncomingList();
  },

  loadWalletData() {
    try {
      const raw = localStorage.getItem(`selfcare_hc_wallet_${this.currentCaptain.id}`);
      if (raw) this.wallet = { ...this.wallet, ...JSON.parse(raw) };
    } catch (e) {}
  },

  saveWalletData() {
    localStorage.setItem(`selfcare_hc_wallet_${this.currentCaptain.id}`, JSON.stringify(this.wallet));
    this.updateCashSettlementLockBanner();
    this.updateHeaderWalletBadge();
    this.renderPerformanceStats();
  },

  loadTripsData() {
    try {
      const actMulti = localStorage.getItem(`selfcare_hc_active_multi_${this.currentCaptain.id}`);
      if (actMulti) this.activeTrips = JSON.parse(actMulti);
      const hist = localStorage.getItem(`selfcare_hc_completed_${this.currentCaptain.id}`);
      if (hist) this.completedTrips = JSON.parse(hist);
      const rej = localStorage.getItem(`selfcare_hc_rejected_${this.currentCaptain.id}`);
      if (rej) this.rejectedTrips = JSON.parse(rej);
    } catch (e) {}
  },

  saveTripsData() {
    localStorage.setItem(`selfcare_hc_active_multi_${this.currentCaptain.id}`, JSON.stringify(this.activeTrips));
    localStorage.setItem(`selfcare_hc_completed_${this.currentCaptain.id}`, JSON.stringify(this.completedTrips));
    localStorage.setItem(`selfcare_hc_rejected_${this.currentCaptain.id}`, JSON.stringify(this.rejectedTrips));
    this.updateDashboardBoxCounts();
    this.renderPerformanceStats();
    this.renderHistory();
  },

  syncDutyStatusToBackend(isOnlineFlag) {
    if (!navigator.onLine || typeof Api === 'undefined' || !this.currentCaptain?.id) return;
    Api.request('updateTechnicianDutyStatus', {
      captainId: this.currentCaptain.id,
      techId: this.currentCaptain.id,
      isOnline: Boolean(isOnlineFlag),
      lat: this.currentCaptain.lat || '',
      lng: this.currentCaptain.lng || '',
      broadcastAll: true,
      updatedAt: new Date().toISOString()
    }).catch(() => {});
  },

  toggleDuty(online, silent = false) {
    this.isOnline = Boolean(online);
    localStorage.setItem('selfcare_hc_online', String(this.isOnline));
    const lbl = document.getElementById('hc-duty-label');
    const pill = document.getElementById('hc-duty-pill-box');

    if (this.isOnline) {
      if (lbl) { lbl.textContent = 'ONLINE'; lbl.classList.add('online'); }
      if (pill) pill.classList.add('is-online');
      this.renderIncomingList();
      this.startSilentLocationTracking();
      this.syncDutyStatusToBackend(true);
      this.initFcmPushNotifications();
      this.syncBookings(!silent);
      if (this.pollTimer) clearInterval(this.pollTimer);
      this.pollTimer = setInterval(() => this.syncBookings(false), 4000);
    } else {
      if (lbl) { lbl.textContent = 'OFF'; lbl.classList.remove('online'); }
      if (pill) pill.classList.remove('is-online');
      this.stopSilentLocationTracking();
      this.stopContinuousAlertLoop();
      this.syncDutyStatusToBackend(false);
      if (this.pollTimer) clearInterval(this.pollTimer);
      this.renderIncomingList();
    }

    this.updateNotifUiState();
    this.syncStateToServiceWorker();
    if (this.selectedDashboardBox === 'ACTIVE') this.renderActiveTrips();
  },

  hasEarlierSameDayHouseholdBooking(b, allKnownBookings = []) {
    const targetDate = this.normalizeBookingDateYmd(b.collectionDate || b.date || b.appointmentDate) || this.getLocalYmd(new Date());
    const targetPhone = String(b.patientPhone || b.PatientPhone || '').replace(/\D/g, '').slice(-10);
    const targetAddr = String(b.address || b.CollectionAddress || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const targetId = String(b.bookingId || b.BookingID || '').trim();
    const targetCreated = new Date(b.createdAt || b.CreatedAt || Date.now()).getTime();

    const pool = [
      ...(this.completedTrips || []),
      ...(this.activeTrips || []),
      ...(allKnownBookings || [])
    ];

    for (const other of pool) {
      if (!other) continue;
      const otherId = String(other.bookingId || other.BookingID || '').trim();
      if (targetId && otherId && targetId === otherId) continue;

      const st = String(other.bookingStatus || other.BookingStatus || '').toUpperCase();
      if (st === 'CANCELLED') continue;

      const otherDate = this.normalizeBookingDateYmd(other.collectionDate || other.CollectionDate || other.completedAt || other.createdAt || other.CreatedAt);
      if (otherDate !== targetDate) continue;

      const otherPhone = String(other.patientPhone || other.PatientPhone || '').replace(/\D/g, '').slice(-10);
      const otherAddr = String(other.address || other.CollectionAddress || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

      const sameMobile = (targetPhone.length === 10 && otherPhone === targetPhone);
      const sameAddress = (
        targetAddr.length >= 12 &&
        otherAddr.length >= 12 &&
        (otherAddr === targetAddr || otherAddr.includes(targetAddr) || targetAddr.includes(otherAddr))
      );

      if (!sameMobile && !sameAddress) continue;

      const isAlreadyDoneOrActive = (
        this.completedTrips.some(c => c.bookingId === otherId) ||
        this.activeTrips.some(a => a.bookingId === otherId) ||
        st === 'COMPLETED' ||
        st === 'SAMPLE_COLLECTED' ||
        st === 'TECHNICIAN_ASSIGNED'
      );
      if (isAlreadyDoneOrActive) return true;

      const otherCreated = new Date(other.createdAt || other.CreatedAt || 0).getTime();
      if (otherCreated > 0 && targetCreated > 0 && otherCreated < targetCreated) {
        return true;
      }
    }

    return false;
  },

  evaluateVisitFee(b, allKnownBookings = []) {
    if (this.hasEarlierSameDayHouseholdBooking(b, allKnownBookings)) {
      return {
        isMulti: false,
        isSameDayAddon: true,
        fee: this.SAME_DAY_ADDON_FEE,
        label: 'Same-Day House Add-On (₹50)'
      };
    }

    const items = Array.isArray(b.items) ? b.items : [];
    const blob = items.map(i => `${i.name || ''} ${i.code || ''}`).join(' ').toUpperCase();
    const patients = new Set(items.map(i => i.patientId || i.patientName).filter(Boolean));
    const isMulti = Boolean(b.isMultiVisit || Number(b.doorstepCharge) === 150 || (/FBS|FASTING/.test(blob) && /PPBS|POST\s*PRANDIAL/.test(blob)) || patients.size > 1);
    return {
      isMulti,
      isSameDayAddon: false,
      fee: isMulti ? this.MULTI_VISIT_FEE : this.SINGLE_VISIT_FEE,
      label: isMulti ? 'Multi-Visit (₹250)' : 'Single Visit (₹150)'
    };
  },

  isStrictCustomerHomeBooking(b) {
    if (!b || !b.bookingId) return false;
    const status = String(b.bookingStatus || 'CONFIRMED').toUpperCase();
    if (status === 'COMPLETED' || status === 'CANCELLED' || status === 'SAMPLE_COLLECTED') return false;
    const source = String(b.bookingSource || b.source || b.createdBy || b.channel || '').toUpperCase();
    if (source.includes('LAB') || source.includes('DESK') || source.includes('TECH') || source.includes('WALK') || source.includes('CAPTAIN_HOME_BOOKING') || b.isLabDesk === true || b.isWalkIn === true || b.isCaptainDirectBooking === true) return false;
    const colType = String(b.collectionType || '').toLowerCase();
    if (colType === 'lab' || colType === 'walkin') return false;
    return true;
  },

  isCashPayment(b) {
    const mode = String(b.paymentMode || b.paymentMethod || '').toUpperCase();
    const payStatus = String(b.paymentStatus || '').toUpperCase();
    if (payStatus === 'PAID' && !mode.includes('CASH') && !mode.includes('COD')) return false;
    return mode.includes('CASH') || mode.includes('COD') || mode.includes('DOORSTEP');
  },

  async syncBookings(showToast = false) {
    this.loadAdminDeliveryLabFromStorage();
    await this.syncAdminCashSettlementStatus();
    this.updateCashSettlementLockBanner();

    let rawBookings = [];
    const todayYmd = this.getLocalYmd(new Date());
    const tomorrowYmd = this.getTomorrowYmd();

    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        Api.invalidateCache?.('getPendingHomeCollections');
        const res = await Api.request('getPendingHomeCollections', {
          todayDate: todayYmd,
          tomorrowDate: tomorrowYmd,
          customerOnly: true,
          broadcastAll: true,
          captainId: this.currentCaptain.id,
          lat: this.currentCaptain.lat,
          lng: this.currentCaptain.lng
        }, false);
        const list = res?.bookings || res?.data || (Array.isArray(res) ? res : []);
        if (Array.isArray(list)) rawBookings.push(...list);
      } catch (e) {}
    }

    try {
      ['selfcare_recent_bookings', 'selfcare_bookings_db', 'selfcare_user_bookings', 'selfcare_customer_bookings'].forEach(k => {
        const arr = JSON.parse(localStorage.getItem(k) || '[]');
        if (Array.isArray(arr)) rawBookings.push(...arr);
      });
    } catch (e) {}

    if (this.popupOrder && this.popupOrder.bookingId) {
      const targetId = String(this.popupOrder.bookingId).trim();
      const matchedRaw = rawBookings.find(b => String(b.bookingId || '').trim() === targetId);
      const assignedOther = matchedRaw && String(matchedRaw.assignedTechId || matchedRaw.captainId || '').trim();
      const status = matchedRaw ? String(matchedRaw.bookingStatus || '').toUpperCase() : '';

      if (
        (assignedOther && assignedOther !== String(this.currentCaptain.id)) ||
        status === 'COMPLETED' ||
        status === 'CANCELLED' ||
        status === 'TECHNICIAN_ASSIGNED'
      ) {
        this.handleOrderMissedByOtherTech(targetId);
      }
    }

    const doneIds = new Set(this.completedTrips.map(t => t.bookingId));
    const activeIds = new Set(this.activeTrips.map(t => t.bookingId));

    const map = new Map();
    rawBookings.forEach(b => {
      if (!this.isStrictCustomerHomeBooking(b) || doneIds.has(b.bookingId) || activeIds.has(b.bookingId) || this.declinedIds.has(b.bookingId)) return;
      const assignedId = String(b.assignedTechId || b.captainId || '').trim();
      if (assignedId && assignedId !== String(this.currentCaptain.id)) return;

      const bookingDateYmd = this.normalizeBookingDateYmd(b.collectionDate || b.date || b.appointmentDate) || todayYmd;
      const scheduleDayType = (bookingDateYmd === tomorrowYmd) ? 'TOMORROW' : 'TODAY';

      const custCoords = this.extractCustomerCoordinates(b);
      const computedDist = this.computeOrderDistanceKm(b);
      const deliveryLab = this.extractDeliveryLabDetails(b);
      const feeInfo = this.evaluateVisitFee(b, rawBookings);

      map.set(b.bookingId, {
        ...b,
        custCoords,
        deliveryLab,
        distanceKm: computedDist,
        collectionDate: bookingDateYmd,
        scheduleDayType,
        dateSlotLabel: this.formatBookingDateSlotLabel({ ...b, collectionDate: bookingDateYmd }),
        techEarning: feeInfo.fee,
        isMultiVisit: feeInfo.isMulti,
        isSameDayAddon: feeInfo.isSameDayAddon,
        visitLabel: feeInfo.label,
        isCash: this.isCashPayment(b)
      });
    });

    this.incomingOrders = Array.from(map.values()).sort((a, b) => {
      const dA = a.distanceKm !== null ? a.distanceKm : 999999;
      const dB = b.distanceKm !== null ? b.distanceKm : 999999;
      if (dA !== dB) return dA - dB;
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });

    const todayCnt = this.incomingOrders.filter(o => o.scheduleDayType === 'TODAY').length;
    const tmrwCnt = this.incomingOrders.filter(o => o.scheduleDayType === 'TOMORROW').length;

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('hc-cnt-all', this.incomingOrders.length);
    set('hc-cnt-today', todayCnt);
    set('hc-cnt-tomorrow', tmrwCnt);

    this.updateDashboardBoxCounts();
    if (this.selectedDashboardBox === 'NEW') this.renderIncomingList();

    if (this.isOnline && !this.popupOrder && this.incomingOrders.length > 0) {
      const pendingOrder = this.incomingOrders.find(o => !this.declinedIds.has(o.bookingId));
      if (pendingOrder) {
        this.seenAlertIds.add(pendingOrder.bookingId);
        this.saveAlertMemory();
        this.triggerRapidoIncomingAlert(pendingOrder);
      }
    }

    if (showToast) Utils.showToast(`Synced: ${this.incomingOrders.length} incoming bookings`, 'info');
  },

  handleOrderMissedByOtherTech(bookingId) {
    this.stopContinuousAlertLoop();
    this.declinedIds.add(bookingId);
    this.incomingOrders = this.incomingOrders.filter(o => o.bookingId !== bookingId);
    this.saveAlertMemory();
    this.updateDashboardBoxCounts();
    if (this.selectedDashboardBox === 'NEW') this.renderIncomingList();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(reg => {
        reg.getNotifications({ tag: `hc-pickup-${bookingId}` }).then(notifs => {
          notifs.forEach(n => n.close());
        });
      }).catch(() => {});
    }

    Utils.showToast('⚠️ You missed that order! Another technician accepted it.', 'error');
    const missedBanner = document.getElementById('hc-missed-order-toast');
    if (missedBanner) {
      missedBanner.style.display = 'flex';
      setTimeout(() => { missedBanner.style.display = 'none'; }, 5000);
    }
  },

  registerServiceWorkerNotifications() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('service-worker.js').then((reg) => {
        if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (nw) {
            nw.addEventListener('statechange', () => {
              if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                nw.postMessage({ type: 'SKIP_WAITING' });
              }
            });
          }
        });
      }).catch(() => {});
    }
  },

  async openBookingFromNotification(bookingId) {
    this.isOnline = true;
    localStorage.setItem('selfcare_hc_online', 'true');
    const dutyToggle = document.getElementById('hc-duty-toggle');
    if (dutyToggle) dutyToggle.checked = true;

    this.switchTab('orders');
    this.selectDashboardBox('NEW');
    await this.refreshCaptainGpsNow();
    await this.syncBookings(false);

    let target = this.incomingOrders.find(o => String(o.bookingId).toUpperCase() === String(bookingId || '').toUpperCase());
    if (!target && bookingId && navigator.onLine && typeof Api !== 'undefined') {
      try {
        const res = await Api.getBookingDetails(bookingId);
        const raw = res?.booking || res?.data || res;
        if (raw && raw.bookingId && this.isStrictCustomerHomeBooking(raw)) {
          const feeInfo = this.evaluateVisitFee(raw, []);
          target = {
            ...raw,
            custCoords: this.extractCustomerCoordinates(raw),
            deliveryLab: this.extractDeliveryLabDetails(raw),
            distanceKm: this.computeOrderDistanceKm(raw),
            dateSlotLabel: this.formatBookingDateSlotLabel(raw),
            techEarning: feeInfo.fee,
            isMultiVisit: feeInfo.isMulti,
            isSameDayAddon: feeInfo.isSameDayAddon,
            visitLabel: feeInfo.label,
            isCash: this.isCashPayment(raw)
          };
          if (!this.incomingOrders.some(o => o.bookingId === target.bookingId)) {
            this.incomingOrders.unshift(target);
            this.updateDashboardBoxCounts();
          }
        }
      } catch (e) {}
    }

    if (!target && this.incomingOrders.length > 0) {
      target = this.incomingOrders[0];
    }

    if (target) {
      target.distanceKm = this.computeOrderDistanceKm(target);
      target.dateSlotLabel = this.formatBookingDateSlotLabel(target);
      this.renderIncomingList();
      this.triggerRapidoIncomingAlert(target);
    }
  },

  async checkUrlPopupAction() {
    const params = new URLSearchParams(window.location.search);
    const act = params.get('hc_action');
    const bid = params.get('bookingId');
    if (act && bid) {
      window.history.replaceState({}, document.title, window.location.pathname);
      if (act === 'accept') {
        await this.refreshCaptainGpsNow();
        await this.syncBookings(false);
        this.acceptBooking(bid, true);
      } else if (act === 'decline') {
        this.markOrderDeclinedPermanently(bid);
      } else if (act === 'open') {
        await this.openBookingFromNotification(bid);
      }
    }
  },

  async requestScreenWakeLock() {
    try {
      if ('wakeLock' in navigator && !this._wakeLock) {
        this._wakeLock = await navigator.wakeLock.request('screen');
      }
    } catch (e) {}
  },

  releaseScreenWakeLock() {
    try {
      if (this._wakeLock) {
        this._wakeLock.release().catch(() => {});
        this._wakeLock = null;
      }
    } catch (e) {}
  },

  playRapidoAlertTone() {
    try {
      if (navigator.vibrate) {
        navigator.vibrate([800, 200, 800, 200, 900]);
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this._audioCtx) this._audioCtx = new AudioCtx();
      if (this._audioCtx.state === 'suspended') {
        this._audioCtx.resume().catch(() => {});
      }

      const ctx = this._audioCtx;
      const notes = [1046.50, 1318.51, 1567.98, 2093.00, 1567.98, 2093.00];
      notes.forEach((freq, idx) => {
        const startT = ctx.currentTime + idx * 0.14;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();

        osc1.type = 'sawtooth';
        osc2.type = 'square';
        osc1.frequency.setValueAtTime(freq, startT);
        osc2.frequency.setValueAtTime(freq * 1.005, startT);

        gain.gain.setValueAtTime(0.9, startT);
        gain.gain.exponentialRampToValueAtTime(0.01, startT + 0.35);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctx.destination);

        osc1.start(startT);
        osc2.start(startT);
        osc1.stop(startT + 0.38);
        osc2.stop(startT + 0.38);
      });
    } catch (e) {}
  },

  triggerRapidoIncomingAlert(order) {
    if (!order || this.declinedIds.has(order.bookingId)) return;

    this.stopContinuousAlertLoop();
    const matchedDist = this.computeOrderDistanceKm(order);
    const enrichedOrder = {
      ...order,
      distanceKm: matchedDist !== null ? matchedDist : order.distanceKm,
      dateSlotLabel: this.formatBookingDateSlotLabel(order)
    };
    this.popupOrder = enrichedOrder;
    this.requestScreenWakeLock();

    const items = Array.isArray(enrichedOrder.items) ? enrichedOrder.items : [];
    const testSummary = items.map(i => i.name || i.TestName || 'Lab Test').join(', ') || 'Diagnostic Package';
    const labInfo = this.extractDeliveryLabDetails(enrichedOrder);

    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTxt('hc-rap-distance', enrichedOrder.distanceKm !== null ? `${enrichedOrder.distanceKm} km away` : 'Location Ready');
    setTxt('hc-rap-fee', `₹${enrichedOrder.techEarning}`);
    setTxt('hc-rap-visit-type', `${enrichedOrder.visitLabel} • Drop: ${labInfo.name}`);
    setTxt('hc-rap-patient', `${enrichedOrder.patientName || 'Customer'} (${enrichedOrder.bookingId})`);
    setTxt('hc-rap-address', enrichedOrder.address || 'Saved GPS Location');
    setTxt('hc-rap-slot', enrichedOrder.dateSlotLabel);
    setTxt('hc-rap-tests', `Tests: ${testSummary}`);
    setTxt('hc-rapido-ring-badge', 'RINGING');

    const payBadge = document.getElementById('hc-rap-payment-badge');
    if (payBadge) {
      payBadge.className = enrichedOrder.isCash ? 'hc-rap-pay-pill hc-pay-pill-cash' : 'hc-rap-pay-pill hc-pay-pill-online';
      payBadge.textContent = enrichedOrder.isCash ? `💵 CASH ON COLLECTION: ₹${enrichedOrder.finalAmount || 0}` : `✅ PAID ONLINE (₹${enrichedOrder.finalAmount || 0})`;
    }

    const popupEl = document.getElementById('hc-rapido-popup');
    if (popupEl) popupEl.style.display = 'flex';

    const ringAndNotify = () => {
      if (!this.popupOrder || this.declinedIds.has(enrichedOrder.bookingId)) {
        this.stopContinuousAlertLoop();
        return;
      }
      this.playRapidoAlertTone();

      if ('serviceWorker' in navigator && Notification.permission === 'granted') {
        navigator.serviceWorker.ready.then(swReg => {
          const dLbl = this.popupOrder.distanceKm !== null ? `${this.popupOrder.distanceKm} km` : 'New Booking';
          swReg.showNotification(`🛵 NEW PICKUP (${dLbl}) • ₹${enrichedOrder.techEarning}`, {
            body: `${enrichedOrder.patientName || 'Customer'} • ${enrichedOrder.dateSlotLabel}\nTap Accept or Decline!`,
            icon: './assets/images/logo.png',
            badge: './assets/images/logo.png',
            tag: `hc-pickup-${enrichedOrder.bookingId}`,
            renotify: true,
            requireInteraction: true,
            silent: false,
            vibrate: [800, 200, 800, 200, 900],
            data: { bookingId: enrichedOrder.bookingId, url: `./home-collection.html?hc_action=open&bookingId=${encodeURIComponent(enrichedOrder.bookingId)}` },
            actions: [
              { action: 'accept', title: '✓ Accept Pickup' },
              { action: 'decline', title: '✕ Decline' }
            ]
          }).catch(() => {});
        }).catch(() => {});
      }
    };

    ringAndNotify();
    this.alertLoopTimerId = setInterval(ringAndNotify, 2000);
  },

  acceptIncomingPopup() {
    if (!this.popupOrder) return;
    const bid = this.popupOrder.bookingId;
    this.stopContinuousAlertLoop();
    this.acceptBooking(bid, true);
  },

  declineIncomingPopup() {
    if (this.popupOrder) {
      const bid = this.popupOrder.bookingId;
      this.stopContinuousAlertLoop();
      this.markOrderDeclinedPermanently(bid);
    } else this.stopContinuousAlertLoop();
  },

  markOrderDeclinedPermanently(bookingId) {
    this.stopContinuousAlertLoop();
    const orderObj = this.incomingOrders.find(o => o.bookingId === bookingId) || this.popupOrder;
    if (orderObj && !this.rejectedTrips.some(r => r.bookingId === bookingId)) {
      this.rejectedTrips.unshift({
        bookingId: orderObj.bookingId,
        patientName: orderObj.patientName || 'Customer',
        address: orderObj.address || 'Saved Location',
        timeSlot: orderObj.timeSlot || '',
        collectionDate: orderObj.collectionDate || this.getLocalYmd(new Date()),
        techEarning: Number(orderObj.techEarning || this.SINGLE_VISIT_FEE),
        visitLabel: orderObj.visitLabel || 'Home Visit',
        rejectedAt: new Date().toISOString()
      });
    }
    this.declinedIds.add(bookingId);
    this.seenAlertIds.add(bookingId);
    this.incomingOrders = this.incomingOrders.filter(o => o.bookingId !== bookingId);
    this.saveAlertMemory();
    this.saveTripsData();
    this.updateDashboardBoxCounts();
    this.renderIncomingList();
  },

  stopContinuousAlertLoop() {
    if (this.alertLoopTimerId) {
      clearInterval(this.alertLoopTimerId);
      this.alertLoopTimerId = null;
    }
    if (navigator.vibrate) navigator.vibrate(0);
    this.releaseScreenWakeLock();

    const closingId = this.popupOrder?.bookingId;
    this.popupOrder = null;

    const el = document.getElementById('hc-rapido-popup');
    if (el) el.style.display = 'none';

    if (closingId && 'serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(reg => {
        reg.getNotifications({ tag: `hc-pickup-${closingId}` }).then(notifs => {
          notifs.forEach(n => n.close());
        });
      }).catch(() => {});
    }
  },

  parseCollectionDateTime(trip) {
    const ymd = this.normalizeBookingDateYmd(trip.collectionDate || trip.date || trip.appointmentDate) || this.getLocalYmd(new Date());
    const parts = ymd.split('-').map(Number);
    const dt = new Date(parts[0], parts[1] - 1, parts[2], 8, 0, 0, 0);

    const slotStr = String(trip.timeSlot || '').trim();
    const startPart = slotStr.split(/[-–to]/i)[0].trim();
    const match = startPart.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?/i);
    if (match) {
      let hrs = parseInt(match[1], 10);
      const mins = parseInt(match[2] || '0', 10);
      const ampm = match[3] ? match[3].toUpperCase() : '';
      if (ampm === 'PM' && hrs < 12) hrs += 12;
      if (ampm === 'AM' && hrs === 12) hrs = 0;
      dt.setHours(hrs, mins, 0, 0);
    }
    return dt;
  },

  calculateCancellationPenalty(trip) {
    const slotDt = this.parseCollectionDateTime(trip);
    const now = new Date();
    const diffHours = (slotDt.getTime() - now.getTime()) / (1000 * 60 * 60);

    let penalty = 0;
    let slabLabel = 'More than 10 hours before slot (Free Cancellation)';

    if (diffHours <= 1) {
      penalty = 150;
      slabLabel = 'Within 1 hour of collection time';
    } else if (diffHours <= 2) {
      penalty = 125;
      slabLabel = 'Within 2 hours of collection time';
    } else if (diffHours <= 5) {
      penalty = 100;
      slabLabel = 'Within 5 hours of collection time';
    } else if (diffHours <= 10) {
      penalty = 50;
      slabLabel = 'Within 10 hours of collection time';
    }

    const formattedSlot = `${this.normalizeBookingDateYmd(trip.collectionDate)} • ${trip.timeSlot || 'Scheduled'}`;
    const hrsText = diffHours > 0 ? `${diffHours.toFixed(1)} hrs remaining` : 'Slot time started/passed';
    return { penalty, diffHours, slabLabel, formattedSlot, hrsText };
  },

  openCancelTripWarningModal(bookingId) {
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) return;
    this._pendingCancelBookingId = bookingId;

    const info = this.calculateCancellationPenalty(trip);
    const currentBal = Number(this.wallet.availableBalance || 0);
    const projectedBal = currentBal - info.penalty;
    const projectedText = projectedBal < 0 ? `-₹${Math.abs(projectedBal)}` : `₹${projectedBal}`;
    const currentText = currentBal < 0 ? `-₹${Math.abs(currentBal)}` : `₹${currentBal}`;

    let modal = document.getElementById('hc-cancel-trip-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'hc-cancel-trip-modal';
      modal.className = 'hc-modal-overlay';
      modal.style.zIndex = '99995';
      document.body.appendChild(modal);
    }

    modal.innerHTML = `
      <div class="hc-modal-card" style="max-width:410px; border:2px solid #DC2626;">
        <div style="font-size:30px; text-align:center; margin-bottom:4px;">⚠️</div>
        <h3 style="text-align:center; color:#DC2626; margin-bottom:4px;">Cancel Accepted Order?</h3>
        <p style="text-align:center; font-size:12px; color:#475569; margin-bottom:12px;">
          Booking <strong>${Utils.escapeHtml(trip.bookingId)}</strong> • ${Utils.escapeHtml(trip.patientName)}
        </p>

        <div style="background:#FEF2F2; border:1.5px solid #FCA5A5; border-radius:14px; padding:12px; margin-bottom:12px; font-size:12px; color:#7F1D1D;">
          <div style="margin-bottom:4px;">⏰ <strong>Collection Slot:</strong> ${Utils.escapeHtml(info.formattedSlot)}</div>
          <div style="margin-bottom:8px;">⏳ <strong>Time Left:</strong> ${Utils.escapeHtml(info.hrsText)} (${Utils.escapeHtml(info.slabLabel)})</div>
          <div style="padding-top:8px; border-top:1px dashed #F87171; display:flex; justify-content:space-between; align-items:center;">
            <span style="font-weight:800;">Cancellation Penalty:</span>
            <strong style="font-size:18px; color:#DC2626;">- ₹${info.penalty}</strong>
          </div>
          <div style="margin-top:6px; font-size:11px; display:flex; justify-content:space-between;">
            <span>Current Wallet: <b>${currentText}</b></span>
            <span>After Cancel: <b style="color:${projectedBal < 0 ? '#DC2626' : '#0F172A'};">${projectedText}</b></span>
          </div>
        </div>

        <div style="background:#F8FAFC; border:1px solid #E2E8F0; border-radius:10px; padding:9px 10px; font-size:10.5px; color:#475569; line-height:1.45; margin-bottom:14px;">
          <strong>Cancellation Deduction Rules:</strong><br>
          • 10 hrs before slot: <b>₹50</b> &nbsp;|&nbsp; 5 hrs before: <b>₹100</b><br>
          • 2 hrs before slot: <b>₹125</b> &nbsp;|&nbsp; 1 hr before: <b>₹150</b>
        </div>

        <div class="hc-modal-actions">
          <button type="button" class="hc-btn-secondary" style="flex:1;" onclick="HomeCollectionApp.closeModal('hc-cancel-trip-modal')">Keep Order</button>
          <button type="button" style="flex:1.4; background:#DC2626; color:#FFFFFF; border:none; padding:11px 14px; border-radius:12px; font-size:12.5px; font-weight:900; cursor:pointer;" onclick="HomeCollectionApp.confirmCancelAcceptedTrip()">
            Yes, Cancel ${info.penalty > 0 ? `(-₹${info.penalty})` : ''}
          </button>
        </div>
      </div>
    `;
    modal.style.display = 'flex';
  },

  async confirmCancelAcceptedTrip() {
    const bookingId = this._pendingCancelBookingId;
    if (!bookingId) return;
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) {
      this.closeModal('hc-cancel-trip-modal');
      return;
    }

    const info = this.calculateCancellationPenalty(trip);
    const penalty = Number(info.penalty || 0);

    this.wallet.availableBalance = Number(this.wallet.availableBalance || 0) - penalty;
    if (penalty > 0) {
      this.wallet.ledger.unshift({
        id: `PEN_${Date.now()}`,
        type: 'DEBIT',
        title: `Cancellation Penalty (-₹${penalty}) • ${trip.bookingId}`,
        sub: `${info.slabLabel} • ${trip.patientName}`,
        amount: penalty,
        date: new Date().toISOString()
      });
    }

    this.rejectedTrips.unshift({
      bookingId: trip.bookingId,
      patientName: trip.patientName || 'Customer',
      address: trip.address || 'Saved Location',
      timeSlot: trip.timeSlot || '',
      collectionDate: trip.collectionDate || this.getLocalYmd(new Date()),
      techEarning: Number(trip.techEarning || this.SINGLE_VISIT_FEE),
      visitLabel: `Cancelled (-₹${penalty} Penalty)`,
      rejectedAt: new Date().toISOString()
    });

    this.declinedIds.add(bookingId);
    this.activeTrips = this.activeTrips.filter(t => t.bookingId !== bookingId);

    this.saveWalletData();
    this.saveAlertMemory();
    this.saveTripsData();
    this.closeModal('hc-cancel-trip-modal');
    this.renderActiveTrips();

    if (navigator.onLine && typeof Api !== 'undefined') {
      Api.request('cancelAssignedHomeCollection', {
        bookingId: trip.bookingId,
        captainId: this.currentCaptain.id,
        captainName: this.currentCaptain.name,
        penaltyAmount: penalty,
        reason: info.slabLabel
      }).catch(() => {});
    }

    Utils.showToast(
      penalty > 0
        ? `Order cancelled. ₹${penalty} deducted from Wallet.`
        : 'Order cancelled (No penalty).',
      penalty > 0 ? 'error' : 'info'
    );
  },

  renderIncomingList() {
    const container = document.getElementById('hc-incoming-list');
    if (!container) return;

    if (!this.isOnline) {
      container.innerHTML = `<div class="hc-empty-state">You are currently <strong>OFFLINE</strong>. Switch Duty ON to receive requests.</div>`;
      return;
    }
    const filtered = this.incomingOrders.filter(o => this.dayFilter === 'ALL' || o.scheduleDayType === this.dayFilter);
    if (filtered.length === 0) {
      container.innerHTML = `<div class="hc-empty-state">No new customer bookings right now. Tap Sync Live to refresh.</div>`;
      return;
    }

    container.innerHTML = filtered.map(o => {
      const items = Array.isArray(o.items) ? o.items : [];
      const testSummary = items.map(i => i.name || i.TestName || 'Diagnostic Test').join(', ') || 'Lab Checkup';
      const labInfo = this.extractDeliveryLabDetails(o);
      const distKm = this.computeOrderDistanceKm(o);
      const distBadge = distKm !== null ? `📍 ${distKm} km away` : '📍 Location Ready';
      const daySlotTxt = this.formatBookingDateSlotLabel(o);

      return `
        <div class="hc-order-card">
          <div class="hc-order-top">
            <span class="hc-badge-today">${distBadge}</span>
            <span class="hc-fee-tag">+ ₹${o.techEarning} Payout</span>
          </div>
          <strong class="hc-order-title">${Utils.escapeHtml(o.patientName || 'Customer')} • ${Utils.escapeHtml(o.bookingId)}</strong>
          <p class="hc-order-addr">🏠 <strong>Customer:</strong> ${Utils.escapeHtml(o.address || 'Saved Customer Location')}</p>
          <p class="hc-order-addr">🏥 <strong>Delivery Lab:</strong> ${Utils.escapeHtml(labInfo.name)}</p>
          <div class="hc-tags-wrap">
            ${o.isCash ? `<span class="hc-pay-pill-cash">💵 CASH: ₹${o.finalAmount || 0}</span>` : `<span class="hc-pay-pill-online">✅ PAID ONLINE (₹${o.finalAmount || 0})</span>`}
            <span class="hc-meta-pill">${o.visitLabel}</span>
            <span class="hc-meta-pill">🗓️ ${Utils.escapeHtml(daySlotTxt)}</span>
          </div>
          <p class="hc-tests-line"><strong>Tests:</strong> ${Utils.escapeHtml(testSummary)}</p>
          <div style="display:grid; grid-template-columns: 1fr 2fr; gap:8px;">
            <button type="button" class="hc-btn-secondary" onclick="HomeCollectionApp.markOrderDeclinedPermanently('${o.bookingId}')">✕ Decline</button>
            <button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.acceptBooking('${o.bookingId}', true)">✓ Accept (₹${o.techEarning})</button>
          </div>
        </div>
      `;
    }).join('');
  },

  async acceptBooking(bookingId, switchToOrdersTab = false) {
    this.stopContinuousAlertLoop();
    if (this.declinedIds.has(bookingId)) return;
    if (this.activeTrips.some(t => t.bookingId === bookingId)) {
      if (switchToOrdersTab) { this.switchTab('orders'); this.selectDashboardBox('ACTIVE'); }
      return;
    }

    let order = this.incomingOrders.find(o => o.bookingId === bookingId);
    if (!order) {
      await this.syncBookings(false);
      order = this.incomingOrders.find(o => o.bookingId === bookingId);
    }
    if (!order) return;

    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        const claimRes = await Api.request('assignHomeCollection', {
          bookingId: order.bookingId,
          captainId: this.currentCaptain.id,
          captainName: this.currentCaptain.name,
          techId: this.currentCaptain.id,
          techName: this.currentCaptain.name,
          techEarning: order.techEarning
        });
        if (claimRes && claimRes.alreadyAssigned && String(claimRes.assignedTechId) !== String(this.currentCaptain.id)) {
          this.handleOrderMissedByOtherTech(bookingId);
          return;
        }
      } catch (e) {}
    }

    this.activeTrips.unshift({
      ...order,
      stage: 1,
      cashReceivedConfirmed: !order.isCash,
      acceptedAt: new Date().toISOString()
    });
    this.incomingOrders = this.incomingOrders.filter(o => o.bookingId !== bookingId);
    this.saveTripsData();

    if (switchToOrdersTab) {
      this.switchTab('orders');
      this.selectDashboardBox('ACTIVE');
    } else {
      this.renderIncomingList();
      this.renderActiveTrips();
    }
  },

  confirmCashReceived(bookingId) {
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip || !trip.isCash) return;
    trip.cashReceivedConfirmed = true;
    this.saveTripsData();
    this.renderActiveTrips();
    if (navigator.onLine && typeof Api !== 'undefined') {
      Api.request('recordCashCollection', {
        bookingId: trip.bookingId,
        captainId: this.currentCaptain.id,
        captainName: this.currentCaptain.name,
        amountCollected: Number(trip.finalAmount || 0)
      }).catch(() => {});
    }
    Utils.showToast(`₹${trip.finalAmount || 0} Cash Received confirmed!`, 'success');
  },

  renderActiveTrips() {
    const box = document.getElementById('hc-active-trip-box');
    const countBadge = document.getElementById('hc-active-count-badge');
    if (!box) return;
    if (countBadge) countBadge.textContent = (this.activeTrips || []).length;

    if (!this.activeTrips || this.activeTrips.length === 0) {
      box.innerHTML = `<div class="hc-empty-state">No active ongoing pickups right now.</div>`;
      return;
    }

    box.innerHTML = this.activeTrips.map(t => {
      const custCoords = t.custCoords || this.extractCustomerCoordinates(t);
      const labInfo = this.activeDeliveryLab || t.deliveryLab || this.DEFAULT_DELIVERY_LAB;
      const custNavUrl = this.buildAccurateMapsUrl(t);
      const labNavUrl = this.buildLabMapsUrl(labInfo);
      const custDistMeters = custCoords ? this.getDistanceMetersFromCaptain(custCoords.lat, custCoords.lng) : null;
      const labDistMeters = (labInfo?.lat && labInfo?.lng) ? this.getDistanceMetersFromCaptain(labInfo.lat, labInfo.lng) : null;
      const daySlotTxt = this.formatBookingDateSlotLabel(t);

      let stepBtn = '';
      if (t.stage === 1) {
        const ok = custDistMeters !== null && custDistMeters <= this.GEOFENCE_ARRIVAL_METERS;
        stepBtn = ok
          ? `<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.markArrived('${t.bookingId}')">📍 Reached Customer Doorstep</button>`
          : `<button type="button" class="hc-btn-3d-primary" disabled>🔒 Reached Doorstep (${custDistMeters ?? 'No GPS'}m away)</button>`;
      } else if (t.stage === 2) {
        stepBtn = `<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.openOtpModal('${t.bookingId}')">🔐 Enter Booking OTP & Collect Sample</button>`;
      } else if (t.stage === 3) {
        const ok = labDistMeters !== null && labDistMeters <= this.GEOFENCE_ARRIVAL_METERS;
        stepBtn = ok
          ? `<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.completeLabDrop('${t.bookingId}')">🏥 Drop Sample at Lab & Credit ₹${t.techEarning}</button>`
          : `<button type="button" class="hc-btn-3d-primary" disabled>🔒 Drop Sample at Lab (${labDistMeters ?? 'No GPS'}m away)</button>`;
      }

      const cancelBtn = (t.stage === 1 || t.stage === 2)
        ? `<button type="button" class="hc-btn-cancel-trip" onclick="HomeCollectionApp.openCancelTripWarningModal('${t.bookingId}')">✕ Cancel Order</button>`
        : '';

      return `
        <div class="hc-active-card">
          <div class="hc-order-top">
            <span class="hc-rate-badge">ACTIVE • ${Utils.escapeHtml(t.bookingId)}</span>
            <span class="hc-fee-tag">Fee: ₹${t.techEarning}</span>
          </div>
          <strong class="hc-order-title">${Utils.escapeHtml(t.patientName)} (+91 ${Utils.escapeHtml(t.patientPhone || '')})</strong>
          <div style="font-size:11px; color:#0F172A; font-weight:700; margin-bottom:6px;">
            🗓️ ${Utils.escapeHtml(daySlotTxt)}
          </div>
          <div class="hc-dual-loc-box">
            <div class="hc-loc-row-item">
              <div style="font-size:12px;"><strong>🏠 Pickup:</strong> ${Utils.escapeHtml(t.address || '')}</div>
              ${custNavUrl ? `<a href="${custNavUrl}" target="_blank" class="hc-btn-secondary" style="padding:6px 9px; font-size:11px;">🗺️ GPS</a>` : ''}
            </div>
            <div class="hc-loc-row-item">
              <div style="font-size:12px;"><strong style="color:#047857;">🏥 Drop:</strong> ${Utils.escapeHtml(labInfo.name)}</div>
              ${labNavUrl ? `<a href="${labNavUrl}" target="_blank" class="hc-btn-secondary" style="padding:6px 9px; font-size:11px;">🏥 GPS</a>` : ''}
            </div>
          </div>
          ${t.isCash && !t.cashReceivedConfirmed ? `
            <div class="hc-cash-collect-box">
              <strong>💵 Cash Due: ₹${t.finalAmount || 0}</strong>
              <button type="button" class="hc-btn-cash-received" onclick="HomeCollectionApp.confirmCashReceived('${t.bookingId}')">✓ Received Cash</button>
            </div>` : ''}
          <div style="display:flex; gap:8px; margin-bottom:10px;">
            <a href="tel:+91${Utils.escapeHtml(t.patientPhone || '')}" class="hc-btn-secondary" style="flex:1;">📞 Call Customer</a>
            <a href="ild.html" class="hc-btn-secondary" style="flex:1;">📞 Call Delivery Lab</a>
          </div>
          ${stepBtn}
          ${cancelBtn}
        </div>
      `;
    }).join('');
  },

  markArrived(bookingId) {
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) return;
    trip.stage = 2;
    this.saveTripsData();
    this.renderActiveTrips();
  },

  getExpectedBookingOtp(trip) {
    const rawOtp = trip.pickupOtp || trip.otp || trip.verificationOtp || trip.bookingOtp;
    if (rawOtp !== undefined && rawOtp !== null && String(rawOtp).trim() !== '') return String(rawOtp).trim();
    return String(trip.bookingId || '').replace(/\D/g, '').slice(-4);
  },

  openOtpModal(bookingId) {
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) return;
    this.otpTargetBookingId = bookingId;
    document.getElementById('hc-otp-input').value = '';
    document.getElementById('hc-otp-modal').style.display = 'flex';
  },

  verifyOtpAndCollect() {
    const trip = this.activeTrips.find(t => t.bookingId === this.otpTargetBookingId);
    if (!trip) return;
    const enteredOtp = String(document.getElementById('hc-otp-input')?.value || '').trim();
    if (!enteredOtp || enteredOtp !== this.getExpectedBookingOtp(trip)) {
      Utils.showToast('Invalid OTP entered.', 'error');
      return;
    }
    trip.stage = 3;
    this.saveTripsData();
    this.closeModal('hc-otp-modal');
    this.renderActiveTrips();
  },

  completeLabDrop(bookingId) {
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) return;
    if (trip.isCash && !trip.cashReceivedConfirmed) {
      Utils.showToast('Tap "Received Cash" first!', 'error');
      return;
    }

    const fee = Number(trip.techEarning || this.SINGLE_VISIT_FEE);
    const codAmt = trip.isCash ? Number(trip.finalAmount || 0) : 0;
    const todayYmd = this.getLocalYmd(new Date());

    this.wallet.availableBalance = Number(this.wallet.availableBalance || 0) + fee;
    this.wallet.totalEarned += fee;
    if (codAmt > 0) {
      this.wallet.codCashHeld += codAmt;
      if (!this.wallet.codPendingSinceDate) this.wallet.codPendingSinceDate = todayYmd;
    }

    this.wallet.ledger.unshift({
      id: `TXN${Date.now()}`,
      type: 'CREDIT',
      title: `${trip.visitLabel} • ${trip.bookingId}`,
      sub: `${trip.patientName} (${trip.isCash ? `Cash ₹${codAmt}` : 'Paid Online'})`,
      amount: fee,
      date: new Date().toISOString()
    });

    trip.stage = 4;
    trip.completedAt = new Date().toISOString();
    this.completedTrips.unshift(trip);
    this.activeTrips = this.activeTrips.filter(t => t.bookingId !== bookingId);

    this.saveWalletData();
    this.saveTripsData();
    this.renderActiveTrips();

    if (navigator.onLine && typeof Api !== 'undefined') {
      Api.request('completeHomeCollection', {
        bookingId: trip.bookingId,
        captainId: this.currentCaptain.id,
        captainName: this.currentCaptain.name,
        techId: this.currentCaptain.id,
        techName: this.currentCaptain.name,
        techEarning: fee,
        paymentMode: trip.isCash ? 'CASH' : 'ONLINE',
        codCollected: codAmt
      }).catch(() => {});
    }
    Utils.showToast(`Lab Drop Verified! ₹${fee} credited to Wallet.`, 'success');
  },

  getDateBoundsForReference(refYmd) {
    const parts = String(refYmd).split('-').map(Number);
    const refDate = parts.length === 3 ? new Date(parts[0], parts[1] - 1, parts[2]) : new Date();
    const targetYmd = this.getLocalYmd(refDate);
    const weekStart = new Date(refDate);
    const dow = weekStart.getDay();
    weekStart.setDate(refDate.getDate() + (dow === 0 ? -6 : 1 - dow));
    weekStart.setHours(0, 0, 0, 0);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    weekEnd.setHours(23, 59, 59, 999);
    const monthStart = new Date(refDate.getFullYear(), refDate.getMonth(), 1, 0, 0, 0, 0);
    const monthEnd = new Date(refDate.getFullYear(), refDate.getMonth() + 1, 0, 23, 59, 59, 999);
    return { targetYmd, weekStart, weekEnd, monthStart, monthEnd };
  },

  renderPerformanceStats() {
    const todayYmd = this.getLocalYmd(new Date());
    const pickerEl = document.getElementById('hc-stats-date-picker');
    const selectedDayYmd = (pickerEl && pickerEl.value && pickerEl.value <= todayYmd) ? pickerEl.value : todayYmd;
    const { targetYmd, weekStart, weekEnd, monthStart, monthEnd } = this.getDateBoundsForReference(selectedDayYmd);

    let dV = 0, dE = 0, wV = 0, wE = 0, mV = 0, mE = 0;
    (this.completedTrips || []).forEach(t => {
      const dObj = new Date(t.completedAt || t.collectionDate || 0);
      if (isNaN(dObj.getTime())) return;
      const earn = Number(t.techEarning || this.SINGLE_VISIT_FEE);
      if (this.getLocalYmd(dObj) === targetYmd) { dV++; dE += earn; }
      if (dObj >= weekStart && dObj <= weekEnd) { wV++; wE += earn; }
      if (dObj >= monthStart && dObj <= monthEnd) { mV++; mE += earn; }
    });

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('hc-stat-day-lbl', targetYmd === todayYmd ? 'Day-Wise (Today)' : `Day (${targetYmd})`);
    set('hc-stat-day-visits', `${dV} ${dV === 1 ? 'Visit' : 'Visits'}`);
    set('hc-stat-day-earn', `₹${dE.toLocaleString('en-IN')}`);
    set('hc-stat-week-visits', `${wV} ${wV === 1 ? 'Visit' : 'Visits'}`);
    set('hc-stat-week-earn', `₹${wE.toLocaleString('en-IN')}`);
    set('hc-stat-month-visits', `${mV} ${mV === 1 ? 'Visit' : 'Visits'}`);
    set('hc-stat-month-earn', `₹${mE.toLocaleString('en-IN')}`);
  },

  onHistoryDateChange(pickedVal) {
    const todayYmd = this.getLocalYmd(new Date());
    const picker = document.getElementById('hc-history-date-picker');
    if (pickedVal && pickedVal > todayYmd && picker) picker.value = todayYmd;
    this.renderHistory();
  },

  setHistoryPeriod(period) {
    this.historyPeriodFilter = period;
    ['DAY', 'WEEK', 'MONTH', 'ALL'].forEach(p => document.getElementById(`hc-hist-flt-${p}`)?.classList.toggle('active', p === period));
    this.renderHistory();
  },

  setHistoryType(type) {
    this.historyTypeFilter = type;
    ['ALL', 'COMPLETED', 'REJECTED'].forEach(t => document.getElementById(`hc-hist-type-${t}`)?.classList.toggle('active', t === type));
    this.renderHistory();
  },

  matchesHistoryPeriod(rawDateStr, bounds) {
    if (this.historyPeriodFilter === 'ALL') return true;
    const dObj = new Date(rawDateStr || 0);
    if (isNaN(dObj.getTime())) return false;
    if (this.historyPeriodFilter === 'DAY') return this.getLocalYmd(dObj) === bounds.targetYmd;
    if (this.historyPeriodFilter === 'WEEK') return dObj >= bounds.weekStart && dObj <= bounds.weekEnd;
    if (this.historyPeriodFilter === 'MONTH') return dObj >= bounds.monthStart && dObj <= bounds.monthEnd;
    return true;
  },

  renderHistory() {
    const box = document.getElementById('hc-history-container');
    if (!box) return;
    const todayYmd = this.getLocalYmd(new Date());
    const picker = document.getElementById('hc-history-date-picker');
    const refYmd = (picker && picker.value && picker.value <= todayYmd) ? picker.value : todayYmd;
    const bounds = this.getDateBoundsForReference(refYmd);

    const periodCompleted = (this.completedTrips || []).filter(t => this.matchesHistoryPeriod(t.completedAt || t.collectionDate, bounds));
    const periodRejected = (this.rejectedTrips || []).filter(r => this.matchesHistoryPeriod(r.rejectedAt || r.collectionDate, bounds));
    const totalEarned = periodCompleted.reduce((s, t) => s + Number(t.techEarning || this.SINGLE_VISIT_FEE), 0);

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('hc-hist-stat-done', `${periodCompleted.length} Visits`);
    set('hc-hist-stat-earn', `₹${totalEarned.toLocaleString('en-IN')}`);
    set('hc-hist-stat-rej', `${periodRejected.length} Orders`);
    set('hc-hist-cnt-all', periodCompleted.length + periodRejected.length);
    set('hc-hist-cnt-done', periodCompleted.length);
    set('hc-hist-cnt-rej', periodRejected.length);

    let combined = [];
    if (this.historyTypeFilter !== 'REJECTED') {
      combined.push(...periodCompleted.map(c => ({ ...c, _st: 'COMPLETED', _ts: new Date(c.completedAt || c.collectionDate || 0).getTime() })));
    }
    if (this.historyTypeFilter !== 'COMPLETED') {
      combined.push(...periodRejected.map(r => ({ ...r, _st: 'REJECTED', _ts: new Date(r.rejectedAt || r.collectionDate || 0).getTime() })));
    }
    combined.sort((a, b) => (b._ts || 0) - (a._ts || 0));

    if (combined.length === 0) {
      box.innerHTML = `<div class="hc-empty-state">No records found for selected period.</div>`;
      return;
    }

    box.innerHTML = combined.map(item => {
      if (item._st === 'REJECTED') {
        return `
          <div class="hc-order-card hc-rejected-card">
            <div class="hc-order-top">
              <strong>${Utils.escapeHtml(item.bookingId)} • ${Utils.escapeHtml(item.patientName || 'Customer')}</strong>
              <span class="hc-badge-rejected">✕ ${Utils.escapeHtml(item.visitLabel || 'REJECTED')}</span>
            </div>
            <div style="font-size:11.5px; color:#7F1D1D;">🏠 ${Utils.escapeHtml(item.address || '')}</div>
          </div>
        `;
      }
      return `
        <div class="hc-order-card">
          <div class="hc-order-top">
            <strong>${Utils.escapeHtml(item.bookingId)} • ${Utils.escapeHtml(item.patientName)}</strong>
            <span class="hc-fee-tag">+ ₹${item.techEarning}</span>
          </div>
          <div style="font-size:11.5px; color:#334155; margin-bottom:6px;">🏠 ${Utils.escapeHtml(item.address)} • ${Utils.escapeHtml(item.visitLabel || '')}</div>
          <div style="display:flex; justify-content:space-between; align-items:center;">
            ${item.isCash ? `<span class="hc-pay-pill-cash">💵 Cash: ₹${item.finalAmount || 0}</span>` : `<span class="hc-pay-pill-online">✅ Paid Online: ₹${item.finalAmount || 0}</span>`}
            <span style="font-size:10.5px; color:#64748B; font-weight:700;">✓ ${new Date(item.completedAt || Date.now()).toLocaleDateString('en-GB')}</span>
          </div>
        </div>
      `;
    }).join('');
  },

  switchTab(tab) {
    if (tab === 'wallet') { window.location.href = 'wallet.html'; return; }
    if (tab === 'ild') { window.location.href = 'ild.html'; return; }
    ['orders', 'history', 'profile'].forEach(t => {
      const view = document.getElementById(`hc-view-${t}`);
      const btn = document.getElementById(`tab-btn-${t}`);
      if (view) view.style.display = t === tab ? 'block' : 'none';
      if (btn) btn.classList.toggle('active', t === tab);
    });
    if (tab === 'history') this.renderHistory();
    else if (tab === 'profile') this.syncCaptainProfileAndRatings();
  },

  closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
};

document.addEventListener('DOMContentLoaded', () => HomeCollectionApp.init());
window.HomeCollectionApp = HomeCollectionApp;
