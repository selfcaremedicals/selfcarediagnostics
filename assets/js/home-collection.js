/* file: assets/js/home-collection.js */
/**
 * Selfcare Diagnostics - Home Collection Captain Portal v6.7.5
 * Full Build (Zero lines omitted):
 * - Staff-session isolation & customer VIP/profile artifact cleanup on entry/popstate/logout
 * - Backend Auth.checkSession() bridge for persistent staff sessions
 * - Clean login.html redirect & scd_guard_loop clear on valid session / logout (prevents redirect loops)
 * - From Lab: SELFCARE DIAGNOSTICS | Delivery Lab: Dr. Remedies Lab (Maps Link)
 * - 100m Geofence lock removed
 * - Mandatory live GPS check on every open / foreground resume
 * - Bold & highlighted Distance, Payment, Address, Single/Multiple Visit, Patient Count, Tests & Detailed Tube Types
 * - Same-house multiple booking grouping into ONE box before accept (with total patients & combined earning)
 * - Splits into individual active trips after accept with Primary (₹200/₹300) + Extra Patient (₹50) allocation
 * - 2-Cycle FBS + PPBS flow + App icon badge + Fast compressed Drive photo upload + Redispatch logic
 */

const HomeCollectionApp = {
  FASTING_BASE_FEE: 200,
  FBS_PP_BASE_FEE: 300,
  EXTRA_PATIENT_FEE: 50,
  SINGLE_VISIT_FEE: 200,
  MULTI_VISIT_FEE: 300,
  SAME_DAY_ADDON_FEE: 50,
  PPBS_ONLY_FEE: 200,
  FASTING_PARTIAL_CREDIT: 100,
  ADMIN_WHATSAPP_NUMBER: '917010174890',

  FROM_LAB_NAME: 'SELFCARE DIAGNOSTICS',
  DELIVERY_LAB_MAPS_URL: 'https://maps.app.goo.gl/h4yrC5sJkFUDT57v7?g_st=ac',
  SAMPLE_DRIVE_FOLDER_ID: '12kDQYfcK6-4lac3YhYZUGELV8GLngHau',

  DEFAULT_DELIVERY_LAB: {
    name: 'Dr. Remedies Lab',
    address: 'Dr. Remedies Lab',
    mapsUrl: 'https://maps.app.goo.gl/h4yrC5sJkFUDT57v7?g_st=ac',
    lat: 0,
    lng: 0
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
  _photoTargetBookingId: null,
  _photoStageTag: 'SAMPLE',
  _otpMode: 'SINGLE',
  _selectedSamplePhotos: [],
  _locationReady: false,

  historyPeriodFilter: 'DAY',
  historyTypeFilter: 'ALL',

  currentCaptain: null,
  incomingOrders: [],
  groupedIncomingOrders: [],
  missedOrders: [],
  activeTrips: [],
  completedTrips: [],
  rejectedTrips: [],

  otpTargetBookingId: null,
  popupOrder: null,
  alertLoopTimerId: null,
  seenAlertIds: new Set(),
  declinedIds: new Set(),
  acceptedIds: new Set(),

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

  safeJsonParse(raw, fallback) {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  },

  getAdminWhatsAppNumber() {
    const raw = (typeof Config !== 'undefined' && (Config.SUPPORT_WHATSAPP || Config.WHATSAPP_NUMBER || Config.ADMIN_WHATSAPP)) || this.ADMIN_WHATSAPP_NUMBER;
    return String(raw).replace(/\D/g, '') || this.ADMIN_WHATSAPP_NUMBER;
  },

  getSampleDriveFolderId() {
    const cfgFolder = (typeof Config !== 'undefined' && Config.SAMPLE_DRIVE_FOLDER_ID) || this.SAMPLE_DRIVE_FOLDER_ID;
    return String(cfgFolder || '').trim() || this.SAMPLE_DRIVE_FOLDER_ID;
  },

  clearCustomerSessionArtifacts() {
    try {
      const activeMobile = localStorage.getItem('selfcare_active_user') || '';
      if (activeMobile) {
        localStorage.removeItem(`selfcare_membership_${activeMobile}`);
        localStorage.removeItem(`selfcare_profile_${activeMobile}`);
        localStorage.removeItem(`selfcare_family_${activeMobile}`);
      }
      [
        'selfcare_active_user',
        'selfcare_customer_profile',
        'selfcare_permanent_user',
        'selfcare_user_session',
        'selfcare_is_vip_member',
        'selfcare_auth_token',
        'selfcare_family_members',
        'selfcare_membership'
      ].forEach(k => localStorage.removeItem(k));
      localStorage.setItem('selfcare_user_role', 'captain');
      localStorage.setItem('selfcare_tech_workspace', 'home-collection.html');
    } catch (e) {}
  },

  async hydrateCaptainFromAuth() {
    if (typeof Auth === 'undefined' || typeof Auth.checkSession !== 'function') return null;
    try {
      const timeoutPromise = new Promise(resolve => setTimeout(() => resolve(null), 4000));
      const sess = await Promise.race([Auth.checkSession().catch(() => null), timeoutPromise]);
      if (!sess || !sess.authenticated || String(sess.accountType || '').toUpperCase() !== 'STAFF') {
        return null;
      }
      const role = String(sess.role || 'homecollection').toLowerCase();
      if (role === 'technician' || role === 'lab') {
        window.location.replace('technician.html');
        return null;
      }
      const capObj = {
        id: sess.activeId || sess.user?.staffId || sess.user?.userId || 'SCDTECH001',
        name: sess.user?.name || 'Selfcare Captain',
        address: sess.user?.zone || 'Chennai Zone',
        rating: 4.9,
        ratingCount: 0
      };
      localStorage.setItem('selfcare_captain_session', JSON.stringify(capObj));
      localStorage.setItem('selfcare_user_role', 'captain');
      return capObj;
    } catch (e) {
      return null;
    }
  },

  async init() {
    this.lockHardwareBackNavigation();
    this.registerServiceWorkerNotifications();
    this.ensureMissedOrderToastExists();

    let session = this.getSavedCaptainSession();
    if (!session) {
      session = await this.hydrateCaptainFromAuth();
    } else {
      this.hydrateCaptainFromAuth().catch(() => {});
    }

    if (!session) {
      window.location.replace('login.html');
      return;
    }

    try { sessionStorage.removeItem('scd_guard_loop'); } catch (e) {}
    this.currentCaptain = session;
    this.clearCustomerSessionArtifacts();
    this.activeDeliveryLab = { ...this.DEFAULT_DELIVERY_LAB };
    this.unlockAppShell();
    this.requestMandatoryLocation(false);
    this.checkUrlPopupAction();
  },

  updateAppBadge(count) {
    const safeCount = Math.max(0, Number(count || 0));
    try {
      if (navigator.setAppBadge) {
        if (safeCount > 0) navigator.setAppBadge(safeCount).catch(() => {});
        else if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
      }
    } catch (e) {}

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(reg => {
        if (reg.active) {
          reg.active.postMessage({ type: 'UPDATE_APP_BADGE', count: safeCount });
        }
      }).catch(() => {});
    }
  },

  showTopNotification(title, body, bookingId = '', badgeCount = 1) {
    this.updateAppBadge(badgeCount);
    if (!this.notificationsEnabled || !('Notification' in window) || Notification.permission !== 'granted') return;

    const opts = {
      body,
      icon: './assets/images/logo.png',
      badge: './assets/images/logo.png',
      tag: bookingId ? `hc-pickup-${bookingId}` : 'hc-pickup-alert',
      renotify: true,
      requireInteraction: true,
      vibrate: [600, 200, 600],
      data: { bookingId, badgeCount, url: bookingId ? `./home-collection.html?hc_action=open&bookingId=${encodeURIComponent(bookingId)}` : './home-collection.html' },
      actions: [
        { action: 'accept', title: '✓ Accept Pickup' },
        { action: 'decline', title: '✕ Decline' }
      ]
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(reg => reg.showNotification(title, opts)).catch(() => {
        try { new Notification(title, opts); } catch (e) {}
      });
    } else {
      try { new Notification(title, opts); } catch (e) {}
    }
  },

  requestMandatoryLocation(fromButton = false) {
    const modal = document.getElementById('hc-location-required-modal');
    if (!('geolocation' in navigator)) {
      if (modal) modal.style.display = 'flex';
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          this._locationReady = true;
          this.currentCaptain.lat = lat;
          this.currentCaptain.lng = lng;
          this.currentCaptain.locationText = `${lat}, ${lng}`;
          localStorage.setItem(`selfcare_hc_profile_${this.currentCaptain.id}`, JSON.stringify(this.currentCaptain));
          localStorage.setItem('selfcare_captain_session', JSON.stringify(this.currentCaptain));

          const locInp = document.getElementById('hc-inp-location');
          if (locInp && document.activeElement !== locInp) locInp.value = `${lat}, ${lng}`;

          if (modal) modal.style.display = 'none';
          this.syncStateToServiceWorker();
          this.syncDutyStatusToBackend(this.isOnline);
          if (this.selectedDashboardBox === 'NEW') this.renderIncomingList();
          if (this.selectedDashboardBox === 'ACTIVE') this.renderActiveTrips();
          if (fromButton) Utils.showToast(`Live Location ON (${lat}, ${lng})`, 'success');
          resolve(true);
        },
        () => {
          this._locationReady = false;
          if (modal) modal.style.display = 'flex';
          if (fromButton) Utils.showToast('Please turn ON device GPS & allow Location permission.', 'error');
          resolve(false);
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
      );
    });
  },

  isPpbsOnlyOrder(b) {
    if (!b) return false;
    if (b.isPpbsOnly === true || String(b.visitStageType || '').toUpperCase() === 'PPBS_ONLY') return true;
    const items = Array.isArray(b.items) ? b.items : [];
    if (items.length === 0) return false;
    const names = items.map(i => `${i.name || i.TestName || ''} ${i.code || i.TestCode || ''}`.toUpperCase());
    const hasPpbs = names.some(n => /PPBS|POST\s*PRANDIAL/.test(n));
    const hasFbs = names.some(n => /\bFBS\b|FASTING/.test(n));
    return hasPpbs && !hasFbs && items.length === 1;
  },

  hasFastingAndPpbs(trip) {
    if (!trip) return false;
    if (trip.fastingCollected === true || trip.requiresDualVisit === true) return true;
    const items = Array.isArray(trip.items) ? trip.items : [];
    const blob = items.map(i => `${i.name || i.TestName || ''} ${i.code || i.TestCode || ''}`).join(' ').toUpperCase();
    return /FBS|FASTING/.test(blob) && /PPBS|POST\s*PRANDIAL/.test(blob);
  },

  getPpbsOnlyItems(items = []) {
    const list = Array.isArray(items) ? items : [];
    const matched = list.filter(i => /PPBS|POST\s*PRANDIAL/.test(`${i.name || i.TestName || ''} ${i.code || i.TestCode || ''}`.toUpperCase()));
    return matched.length > 0 ? matched : [{ id: 'PPBS', code: 'PPBS', name: 'Post Prandial Blood Sugar (PPBS)', type: 'test' }];
  },

  getTubeTypesFromItems(items = []) {
    const tubes = new Set();
    const list = Array.isArray(items) ? items : [];

    list.forEach(item => {
      const explicitTube = String(item.tube || item.tubeType || item.vacutainer || '').trim();
      if (explicitTube) {
        tubes.add(explicitTube);
        return;
      }

      const name = `${item.name || item.TestName || ''} ${item.code || ''} ${item.category || ''}`.toUpperCase();

      if (/CBC|CBP|COMPLETE BLOOD|HEMOGRAM|HAEMOGRAM|HB\b|HEMOGLOBIN|HAEMOGLOBIN|PCV|RBC|WBC|PLATELET|ESR|HBA1C|GLYCOSYLATED|BLOOD GROUP|RH TYPING|RETICULOCYTE|MP\b|MALARIA|PERIPHERAL SMEAR|B12.*EDTA|TACROLIMUS|CYCLOSPORINE|HOMOCYSTEINE/.test(name)) {
        tubes.add('EDTA (Purple/Lavender)');
      }
      if (/FBS|FASTING BLOOD SUGAR|PPBS|POST PRANDIAL|RBS|RANDOM BLOOD SUGAR|GLUCOSE|SUGAR|GTT|OGTT|GCT|LACTATE/.test(name)) {
        tubes.add('Fluoride (Grey)');
      }
      if (/\bPT\b|PROTHROMBIN|\bINR\b|\bAPTT\b|COAGULATION|D-DIMER|DDIMER|FIBRINOGEN|FDP\b|CLOTTING/.test(name)) {
        tubes.add('Sodium Citrate (Blue)');
      }
      if (/AMMONIA|BLOOD GAS|ABG|KARYOTYPE|LITHIUM HEPARIN|SODIUM HEPARIN/.test(name)) {
        tubes.add('Heparin (Green)');
      }
      if (/URINE CULTURE|URINE C\/S|URINE C&S/.test(name)) {
        tubes.add('Sterile Urine Culture Container');
      } else if (/24\s*HR.*URINE|24\s*HOUR.*URINE/.test(name)) {
        tubes.add('24-Hr Urine Container');
      } else if (/URINE|CUE|MICROALBUMIN|PREGNANCY TEST|UPT|BENCE JONES/.test(name)) {
        tubes.add('Urine Container');
      }
      if (/STOOL|OCCULT BLOOD|FAECAL|FECAL/.test(name)) {
        tubes.add('Stool Container');
      }
      if (/SPUTUM|AFB|CBNAAT/.test(name)) {
        tubes.add('Sterile Sputum Container');
      }
      if (/SWAB|THROAT|NASAL|PUS CULTURE/.test(name)) {
        tubes.add('Sterile Swab / Culture Tube');
      }
      if (/LIPID|CHOLESTEROL|TRIGLYCERIDE|HDL|LDL|LFT|LIVER|SGOT|AST|SGPT|ALT|BILIRUBIN|ALP|ALBUMIN|TOTAL PROTEIN|KFT|RFT|RENAL|KIDNEY|CREATININE|UREA|BUN|URIC ACID|ELECTROLYTE|SODIUM|POTASSIUM|CHLORIDE|CALCIUM|PHOSPHORUS|MAGNESIUM|THYROID|TSH|FT3|FT4|T3|T4|VITAMIN|VIT D|VIT B12|IRON|FERRITIN|TIBC|CRP|HS-CRP|RF\b|RHEUMATOID|ASO|ANA|PSA|CA-125|CA 125|AFP|CEA|BETA HCG|BHCG|AMH|FSH|LH|PROLACTIN|TESTOSTERONE|ESTRADIOL|PROGESTERONE|CORTISOL|INSULIN|C-PEPTIDE|AMYLASE|LIPASE|LDH|CPK|CK-MB|TROPONIN|NT-PROBNP|HIV|HBSAG|HCV|VDRL|WIDAL|DENGUE|TYPHIDOT|SEROLOGY|IMMUNOLOGY|ALLERGY|IGE|MASTER|HEALTH CHECK|PACKAGE|PROFILE|WELLNESS|FEVER PANEL|ARTHRITIS|ANTENATAL|ANC/.test(name)) {
        tubes.add('SST / Plain (Yellow/Red)');
      }
      if (/BLOOD CULTURE|BLOOD C\/S|BLOOD C&S/.test(name)) {
        tubes.add('Blood Culture Bottle');
      }
    });

    if (tubes.size === 0) {
      tubes.add('SST / Plain (Yellow/Red)');
    }

    return Array.from(tubes);
  },

  getPatientCount(b) {
    if (Number(b.patientCount) > 0) return Number(b.patientCount);
    const items = Array.isArray(b.items) ? b.items : [];
    const patients = new Set(items.map(i => i.patientId || i.patientName || '').filter(Boolean));
    return Math.max(1, patients.size);
  },

  getHouseholdKey(b) {
    const ymd = this.normalizeBookingDateYmd(b.collectionDate || b.date || b.appointmentDate) || this.getLocalYmd(new Date());
    const phone = String(b.patientPhone || b.PatientPhone || '').replace(/\D/g, '').slice(-10);
    const addr = String(b.address || b.CollectionAddress || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 28);
    return `${ymd}|${phone || 'nophone'}|${addr || 'noaddr'}`;
  },

  computeGroupEarning(orders) {
    if (!Array.isArray(orders) || orders.length === 0) return 0;
    if (orders.length === 1 && this.isPpbsOnlyOrder(orders[0])) return this.PPBS_ONLY_FEE;
    const anyDual = orders.some(o => this.hasFastingAndPpbs(o));
    const totalPatients = orders.reduce((sum, o) => sum + this.getPatientCount(o), 0);
    const extraPatients = Math.max(0, totalPatients - 1);
    const base = anyDual ? this.FBS_PP_BASE_FEE : this.FASTING_BASE_FEE;
    return base + (extraPatients * this.EXTRA_PATIENT_FEE);
  },

  getSameHouseGroupInfo(b, pool = []) {
    const targetDate = this.normalizeBookingDateYmd(b.collectionDate || b.date || b.appointmentDate) || this.getLocalYmd(new Date());
    const targetPhone = String(b.patientPhone || b.PatientPhone || '').replace(/\D/g, '').slice(-10);
    const targetAddr = String(b.address || b.CollectionAddress || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

    let bookingCount = 0;
    let totalCustomers = 0;
    const seenIds = new Set();

    pool.forEach(other => {
      if (!other || !other.bookingId || seenIds.has(other.bookingId)) return;
      const st = String(other.bookingStatus || '').toUpperCase();
      if (st === 'CANCELLED') return;

      const otherDate = this.normalizeBookingDateYmd(other.collectionDate || other.date || other.appointmentDate) || this.getLocalYmd(new Date());
      if (otherDate !== targetDate) return;

      const otherPhone = String(other.patientPhone || other.PatientPhone || '').replace(/\D/g, '').slice(-10);
      const otherAddr = String(other.address || other.CollectionAddress || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

      const sameMobile = (targetPhone.length === 10 && otherPhone === targetPhone);
      const sameAddr = (
        targetAddr.length >= 12 &&
        otherAddr.length >= 12 &&
        (otherAddr === targetAddr || otherAddr.includes(targetAddr) || targetAddr.includes(otherAddr))
      );

      if (sameMobile || sameAddr) {
        seenIds.add(other.bookingId);
        bookingCount++;
        totalCustomers += this.getPatientCount(other);
      }
    });

    if (bookingCount === 0) {
      bookingCount = 1;
      totalCustomers = this.getPatientCount(b);
    }

    return {
      bookingCount,
      totalCustomers,
      isMultipleHouseBookings: bookingCount > 1
    };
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
        const currentFile = (window.location.pathname.split('/').pop() || '').toLowerCase();
        if (currentFile === 'home-collection.html' || currentFile === '') {
          this.clearCustomerSessionArtifacts();
          this.updateCashSettlementLockBanner();
          window.history.pushState({ hcLocked: true }, '', window.location.href);
        }
      });
    } catch (e) {}
  },

  getSavedCaptainSession() {
    const raw =
      localStorage.getItem('selfcare_captain_session') ||
      localStorage.getItem('selfcare_active_tech') ||
      localStorage.getItem('selfcare_active_technician');
    const parsed = this.safeJsonParse(raw, null);
    const staffId = parsed?.id || parsed?.staffId || parsed?.captainId;
    if (!staffId) return null;

    const savedProfile = this.safeJsonParse(localStorage.getItem(`selfcare_hc_profile_${staffId}`), {});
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
  },

  loadAlertMemory() {
    const declined = this.safeJsonParse(localStorage.getItem(`selfcare_hc_declined_${this.currentCaptain.id}`), []);
    const seen = this.safeJsonParse(localStorage.getItem(`selfcare_hc_seen_${this.currentCaptain.id}`), []);
    const accepted = this.safeJsonParse(localStorage.getItem(`selfcare_hc_accepted_${this.currentCaptain.id}`), []);
    this.declinedIds = new Set(Array.isArray(declined) ? declined : []);
    this.seenAlertIds = new Set(Array.isArray(seen) ? seen : []);
    this.acceptedIds = new Set(Array.isArray(accepted) ? accepted : []);
  },

  saveAlertMemory() {
    try {
      localStorage.setItem(`selfcare_hc_declined_${this.currentCaptain.id}`, JSON.stringify(Array.from(this.declinedIds).slice(-500)));
      localStorage.setItem(`selfcare_hc_seen_${this.currentCaptain.id}`, JSON.stringify(Array.from(this.seenAlertIds).slice(-500)));
      localStorage.setItem(`selfcare_hc_accepted_${this.currentCaptain.id}`, JSON.stringify(Array.from(this.acceptedIds).slice(-500)));
    } catch (e) {}
  },

  logoutCaptain() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.silentGpsTimer) clearInterval(this.silentGpsTimer);
    this.stopContinuousAlertLoop();
    this.syncDutyStatusToBackend(false);
    this.updateAppBadge(0);

    if (typeof Auth !== 'undefined' && typeof Auth.logout === 'function') {
      Auth.logout({ redirect: true });
      return;
    }

    this.clearCustomerSessionArtifacts();
    [
      'selfcare_captain_session',
      'selfcare_staff_session',
      'selfcare_active_tech',
      'selfcare_active_technician',
      'selfcare_active_hclab',
      'selfcare_user_role',
      'selfcare_tech_workspace',
      'scd_session_token',
      'scd_session_hint'
    ].forEach(k => localStorage.removeItem(k));
    try { sessionStorage.removeItem('scd_guard_loop'); } catch (e) {}
    window.location.replace('login.html?logout=true');
  },

  unlockAppShell() {
    const appShell = document.getElementById('hc-app-shell');
    if (appShell) appShell.style.display = 'block';

    const params = new URLSearchParams(window.location.search);
    const hasNotifAction = Boolean(params.get('hc_action'));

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
    this.syncCaptainProfileAndRatings();

    const todayYmd = this.getLocalYmd(new Date());
    const datePicker = document.getElementById('hc-stats-date-picker');
    if (datePicker) { datePicker.max = todayYmd; datePicker.value = todayYmd; }

    const histDatePicker = document.getElementById('hc-history-date-picker');
    if (histDatePicker) { histDatePicker.max = todayYmd; histDatePicker.value = todayYmd; }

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
          if (bid && this.acceptedIds.has(bid)) return;
          this.switchTab('orders');
          this.selectDashboardBox('NEW');
          this.syncBookings(false).then(() => {
            if (bid) {
              const target = this.groupedIncomingOrders.find(g => g.bookingIds.includes(bid)) || this.groupedIncomingOrders[0];
              if (target && !this.popupOrder) this.triggerRapidoIncomingAlert(target);
            }
          });
          return;
        }
        if (msg.type === 'CAPTAIN_POPUP_ACTION' && msg.bookingId) {
          if (msg.action === 'accept') {
            this.stopContinuousAlertLoop();
            const grp = this.groupedIncomingOrders.find(g => g.bookingIds.includes(msg.bookingId));
            if (grp) this.acceptGroupedBooking(grp.groupId, true);
            else this.acceptBooking(msg.bookingId, true);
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
      if (ev.key === `selfcare_hc_wallet_${this.currentCaptain.id}` || ev.key === 'selfcare_tech_cash_settlement_status') {
        this.loadWalletData();
        this.syncAdminCashSettlementStatus();
        this.updateHeaderWalletBadge();
        this.updateCashSettlementLockBanner();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.clearCustomerSessionArtifacts();
        this.requestMandatoryLocation(false);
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
    return this.requestMandatoryLocation(false);
  },

  computeOrderDistanceKm(b) {
    if (!this._locationReady && (!this.currentCaptain?.lat || !this.currentCaptain?.lng)) return null;
    const custCoords = this.extractCustomerCoordinates(b);
    const techLat = Number(this.currentCaptain?.lat || 0);
    const techLng = Number(this.currentCaptain?.lng || 0);
    if (custCoords && techLat && techLng) {
      return Number(this.calculateDistanceKm(techLat, techLng, custCoords.lat, custCoords.lng).toFixed(2));
    }
    return null;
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
    const lockObj = this.safeJsonParse(localStorage.getItem(`selfcare_captain_booking_lock_${this.currentCaptain?.id}`), {});
    return Boolean(lockObj && lockObj.locked === true && Number(lockObj.pendingCash || 0) > 0);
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
    if (subEl) subEl.textContent = `Bookings & withdrawals stay locked until ₹${due} cash is settled in Wallet.`;
  },

  updateDashboardBoxCounts() {
    const actCountEl = document.getElementById('hc-box-active-count');
    const newCountEl = document.getElementById('hc-box-new-count');
    if (actCountEl) actCountEl.textContent = (this.activeTrips || []).length;
    if (newCountEl) newCountEl.textContent = (this.groupedIncomingOrders || []).length;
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
          this._locationReady = true;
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
    this.requestMandatoryLocation(true);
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

  extractDeliveryLabDetails() {
    return {
      name: 'Dr. Remedies Lab',
      address: 'Dr. Remedies Lab',
      mapsUrl: this.DELIVERY_LAB_MAPS_URL
    };
  },

  calculateDistanceKm(lat1, lon1, lat2, lon2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(4));
  },

  buildAccurateMapsUrl(b) {
    const coords = this.extractCustomerCoordinates(b);
    if (coords) return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${coords.lat},${coords.lng}`)}`;
    const rawLoc = String(b.location?.link || b.location || b.customerLocation || b.gpsLocation || '').trim();
    return (rawLoc.startsWith('http://') || rawLoc.startsWith('https://')) ? rawLoc : '';
  },

  buildLabMapsUrl() {
    return this.DELIVERY_LAB_MAPS_URL;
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

      const firebaseConfig = (typeof Config !== 'undefined' && Config.FIREBASE_CONFIG) || {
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
          if (bookingId && (this.declinedIds.has(bookingId) || this.acceptedIds.has(bookingId))) return;

          if (data.status === 'MISSED' || data.action === 'ORDER_TAKEN') {
            if (bookingId) this.handleOrderMissedByOtherTech(bookingId);
            return;
          }

          this.switchTab('orders');
          this.selectDashboardBox('NEW');
          this.playRapidoAlertTone();

          this.syncBookings(false).then(() => {
            const target = (bookingId && this.groupedIncomingOrders.find(g => g.bookingIds.includes(bookingId))) || this.groupedIncomingOrders[0];
            if (target && !this.popupOrder) {
              this.triggerRapidoIncomingAlert(target);
            }
          });
        });
      }

      if (Notification.permission === 'granted') {
        const vapidKey = (typeof Config !== 'undefined' && Config.FCM_VAPID_KEY) || 'BGRfn6LPCW4-eDTuK7XSQMv121el0o62wu6Wl9FtY5wwtyOdGhY5Op80r8RlzrNUmiFEpmPdVUmrp2b8Rvi7OgA';
        const fcmToken = await messaging.getToken({
          vapidKey,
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
          declinedIds: Array.from(this.declinedIds).slice(-300),
          acceptedIds: Array.from(this.acceptedIds).slice(-300)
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
      const settleMap = this.safeJsonParse(localStorage.getItem('selfcare_tech_cash_settlement_status'), {});
      const localEntry = settleMap[this.currentCaptain.id];
      if (localEntry && Number(localEntry.cashInHand) === 0 && localEntry.settledAt) {
        const refId = `ADMIN_${localEntry.settledAt}`;
        const isNewer = !this.wallet.lastSettledAt || new Date(localEntry.settledAt) > new Date(this.wallet.lastSettledAt);
        if (isNewer && refId !== this.wallet.lastSettlementRef) {
          this.wallet.codCashHeld = 0;
          this.wallet.codPendingSinceDate = '';
          this.wallet.cashSettlementStatus = 'CASH_SETTLED';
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
            this.wallet.cashSettlementStatus = 'CASH_SETTLED';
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

    const reviewsEl = document.getElementById('hc-reviews-list');
    if (reviewsEl) {
      const reviews = Array.isArray(this.ratingsData.reviews) ? this.ratingsData.reviews : [];
      reviewsEl.innerHTML = reviews.length === 0
        ? `<div class="hc-empty-state">No customer feedback comments yet.</div>`
        : reviews.map(r => `
          <div class="hc-ledger-row">
            <div>
              <strong style="font-size:12px;">${Utils.escapeHtml(r.patientName || 'Verified Patient')}</strong>
              <span style="display:block; font-size:11px; color:#475569;">${Utils.escapeHtml(r.comment || 'Great service')}</span>
            </div>
            <strong style="color:#D97706;">★ ${Number(r.stars || 5).toFixed(1)}</strong>
          </div>
        `).join('');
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
    const parsed = this.safeJsonParse(localStorage.getItem(`selfcare_hc_wallet_${this.currentCaptain.id}`), null);
    if (parsed) this.wallet = { ...this.wallet, ...parsed };
  },

  saveWalletData() {
    localStorage.setItem(`selfcare_hc_wallet_${this.currentCaptain.id}`, JSON.stringify(this.wallet));
    this.updateCashSettlementLockBanner();
    this.updateHeaderWalletBadge();
    this.renderPerformanceStats();
  },

  loadTripsData() {
    const actMulti = this.safeJsonParse(localStorage.getItem(`selfcare_hc_active_multi_${this.currentCaptain.id}`), null);
    if (Array.isArray(actMulti)) this.activeTrips = actMulti;
    const hist = this.safeJsonParse(localStorage.getItem(`selfcare_hc_completed_${this.currentCaptain.id}`), null);
    if (Array.isArray(hist)) this.completedTrips = hist;
    const rej = this.safeJsonParse(localStorage.getItem(`selfcare_hc_rejected_${this.currentCaptain.id}`), null);
    if (Array.isArray(rej)) this.rejectedTrips = rej;
  },

  saveTripsData() {
    localStorage.setItem(`selfcare_hc_active_multi_${this.currentCaptain.id}`, JSON.stringify(this.activeTrips));
    localStorage.setItem(`selfcare_hc_completed_${this.currentCaptain.id}`, JSON.stringify(this.completedTrips));
    localStorage.setItem(`selfcare_hc_rejected_${this.currentCaptain.id}`, JSON.stringify(this.rejectedTrips));
    this.updateDashboardBoxCounts();
    this.renderPerformanceStats();
    this.renderHistory();
  },

  saveRedispatchQueueLocally(redispatchOrder) {
    const key = 'selfcare_hc_redispatch_queue';
    const existing = this.safeJsonParse(localStorage.getItem(key), []);
    const filtered = (Array.isArray(existing) ? existing : []).filter(o => o && o.bookingId !== redispatchOrder.bookingId);
    filtered.unshift(redispatchOrder);
    localStorage.setItem(key, JSON.stringify(filtered.slice(0, 100)));
  },

  removeRedispatchQueueLocally(bookingId) {
    const key = 'selfcare_hc_redispatch_queue';
    const existing = this.safeJsonParse(localStorage.getItem(key), []);
    const filtered = (Array.isArray(existing) ? existing : []).filter(o => o && o.bookingId !== bookingId);
    localStorage.setItem(key, JSON.stringify(filtered));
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
      this.updateAppBadge(0);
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
    if (this.isPpbsOnlyOrder(b)) {
      return {
        isMulti: false,
        isPpbsOnly: true,
        isSameDayAddon: false,
        fee: this.PPBS_ONLY_FEE,
        label: 'PPBS Follow-Up Only (₹200)'
      };
    }

    if (this.hasEarlierSameDayHouseholdBooking(b, allKnownBookings)) {
      return {
        isMulti: false,
        isPpbsOnly: false,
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
      isPpbsOnly: false,
      isSameDayAddon: false,
      fee: isMulti ? this.MULTI_VISIT_FEE : this.SINGLE_VISIT_FEE,
      label: isMulti ? 'Multiple Visit (₹300)' : 'Single Visit (₹200)'
    };
  },

  isStrictCustomerHomeBooking(b) {
    if (!b || !b.bookingId) return false;
    const status = String(b.bookingStatus || 'CONFIRMED').toUpperCase();
    if (b.isPpbsOnly === true || status === 'PPBS_PENDING_REDISPATCH') return true;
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
    await this.syncAdminCashSettlementStatus();
    this.updateCashSettlementLockBanner();

    let rawBookings = [];
    const todayYmd = this.getLocalYmd(new Date());
    const tomorrowYmd = this.getTomorrowYmd();

    const redispatchArr = this.safeJsonParse(localStorage.getItem('selfcare_hc_redispatch_queue'), []);
    if (Array.isArray(redispatchArr)) rawBookings.push(...redispatchArr);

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

    ['selfcare_recent_bookings', 'selfcare_bookings_db', 'selfcare_user_bookings', 'selfcare_customer_bookings'].forEach(k => {
      const arr = this.safeJsonParse(localStorage.getItem(k), []);
      if (Array.isArray(arr)) rawBookings.push(...arr);
    });

    if (this.popupOrder && this.popupOrder.bookingIds) {
      for (const targetId of this.popupOrder.bookingIds) {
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
          break;
        }
      }
    }

    const doneIds = new Set(this.completedTrips.map(t => String(t.bookingId).trim()));
    const activeIds = new Set(this.activeTrips.map(t => String(t.bookingId).trim()));
    const pool = [...this.activeTrips, ...rawBookings];

    const map = new Map();
    rawBookings.forEach(b => {
      const bid = String(b?.bookingId || '').trim();
      if (!bid || !this.isStrictCustomerHomeBooking(b)) return;
      if (doneIds.has(bid) || activeIds.has(bid) || this.acceptedIds.has(bid) || this.declinedIds.has(bid)) return;

      const excludedTechs = Array.isArray(b.excludedTechIds) ? b.excludedTechIds : [];
      if (excludedTechs.includes(String(this.currentCaptain.id))) return;

      const assignedId = String(b.assignedTechId || b.captainId || '').trim();
      if (assignedId && assignedId !== String(this.currentCaptain.id)) return;

      const bookingDateYmd = this.normalizeBookingDateYmd(b.collectionDate || b.date || b.appointmentDate) || todayYmd;
      const scheduleDayType = (bookingDateYmd === tomorrowYmd) ? 'TOMORROW' : 'TODAY';

      const custCoords = this.extractCustomerCoordinates(b);
      const computedDist = this.computeOrderDistanceKm(b);
      const feeInfo = this.evaluateVisitFee(b, pool);
      const houseInfo = this.getSameHouseGroupInfo(b, pool);
      const ppbsOnly = this.isPpbsOnlyOrder(b);
      const dualVisit = !ppbsOnly && this.hasFastingAndPpbs(b);

      map.set(bid, {
        ...b,
        bookingId: bid,
        custCoords,
        deliveryLab: this.DEFAULT_DELIVERY_LAB,
        distanceKm: computedDist,
        collectionDate: bookingDateYmd,
        scheduleDayType,
        dateSlotLabel: this.formatBookingDateSlotLabel({ ...b, collectionDate: bookingDateYmd }),
        techEarning: feeInfo.fee,
        isMultiVisit: feeInfo.isMulti || dualVisit,
        requiresDualVisit: dualVisit,
        isPpbsOnly: ppbsOnly,
        skipOtp: ppbsOnly || Boolean(b.skipOtp),
        isSameDayAddon: feeInfo.isSameDayAddon,
        visitLabel: feeInfo.label,
        patientCount: this.getPatientCount(b),
        sameHouseBookingCount: houseInfo.bookingCount,
        sameHouseTotalCustomers: houseInfo.totalCustomers,
        isMultipleHouseBookings: houseInfo.isMultipleHouseBookings,
        tubeTypes: this.getTubeTypesFromItems(b.items),
        isCash: this.isCashPayment(b)
      });
    });

    this.incomingOrders = Array.from(map.values()).sort((a, b) => {
      const dA = a.distanceKm !== null ? a.distanceKm : 999999;
      const dB = b.distanceKm !== null ? b.distanceKm : 999999;
      if (dA !== dB) return dA - dB;
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });

    const groupMap = new Map();
    this.incomingOrders.forEach(o => {
      const key = o.isPpbsOnly ? `PPBS|${o.bookingId}` : this.getHouseholdKey(o);
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          groupId: `GRP_${key}`,
          bookingIds: [],
          orders: [],
          patientName: o.patientName || 'Customer',
          patientPhone: o.patientPhone || '',
          address: o.address || 'Saved Customer Location',
          collectionDate: o.collectionDate,
          scheduleDayType: o.scheduleDayType,
          dateSlotLabel: o.dateSlotLabel
        });
      }
      const g = groupMap.get(key);
      g.bookingIds.push(o.bookingId);
      g.orders.push(o);
    });

    this.groupedIncomingOrders = Array.from(groupMap.values()).map(g => {
      const totalPatients = g.orders.reduce((s, o) => s + (o.patientCount || 1), 0);
      const totalEarning = this.computeGroupEarning(g.orders);
      const totalAmount = g.orders.reduce((s, o) => s + Number(o.finalAmount || 0), 0);
      const anyCash = g.orders.some(o => o.isCash);
      const anyDual = g.orders.some(o => o.requiresDualVisit);
      const isPpbsOnly = g.orders.length === 1 && g.orders[0].isPpbsOnly;
      const allItems = g.orders.flatMap(o => Array.isArray(o.items) ? o.items : []);
      const tubes = Array.from(new Set(g.orders.flatMap(o => o.tubeTypes || [])));
      const distKm = this.computeOrderDistanceKm(g.orders[0]);

      return {
        ...g,
        bookingId: g.bookingIds[0],
        patientCount: totalPatients,
        techEarning: totalEarning,
        finalAmount: totalAmount,
        isCash: anyCash,
        requiresDualVisit: anyDual,
        isMultiVisit: anyDual,
        isPpbsOnly,
        items: allItems,
        tubeTypes: tubes,
        distanceKm: distKm,
        breakdownText: g.orders.map((o, idx) => {
          const share = o.isPpbsOnly
            ? this.PPBS_ONLY_FEE
            : (idx === 0 ? (o.requiresDualVisit ? this.FBS_PP_BASE_FEE : this.FASTING_BASE_FEE) : this.EXTRA_PATIENT_FEE);
          return `${o.patientName || `Patient ${idx + 1}`}: ₹${share}`;
        }).join(' • ')
      };
    });

    const totalCustomersBadge = this.groupedIncomingOrders.reduce((s, g) => s + (g.patientCount || 1), 0);
    this.updateAppBadge(totalCustomersBadge);

    const todayCnt = this.groupedIncomingOrders.filter(o => o.scheduleDayType === 'TODAY').length;
    const tmrwCnt = this.groupedIncomingOrders.filter(o => o.scheduleDayType === 'TOMORROW').length;

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('hc-cnt-all', this.groupedIncomingOrders.length);
    set('hc-cnt-today', todayCnt);
    set('hc-cnt-tomorrow', tmrwCnt);

    this.updateDashboardBoxCounts();
    if (this.selectedDashboardBox === 'NEW') this.renderIncomingList();

    if (this.isOnline && !this.popupOrder && this.groupedIncomingOrders.length > 0) {
      const pendingGroup = this.groupedIncomingOrders.find(g => !this.seenAlertIds.has(g.groupId));
      if (pendingGroup) {
        this.seenAlertIds.add(pendingGroup.groupId);
        this.saveAlertMemory();
        this.triggerRapidoIncomingAlert(pendingGroup);
        this.showTopNotification(
          `🛵 ${pendingGroup.patientCount} Patient${pendingGroup.patientCount > 1 ? 's' : ''} • Earn ₹${pendingGroup.techEarning}`,
          `${pendingGroup.patientName} — ${pendingGroup.address}`,
          pendingGroup.bookingId,
          totalCustomersBadge
        );
      }
    }

    if (showToast) Utils.showToast(`Synced: ${this.groupedIncomingOrders.length} incoming pickup box(es)`, 'info');
  },

  handleOrderMissedByOtherTech(bookingId) {
    this.stopContinuousAlertLoop();
    this.declinedIds.add(bookingId);
    this.incomingOrders = this.incomingOrders.filter(o => o.bookingId !== bookingId);
    this.groupedIncomingOrders = this.groupedIncomingOrders.filter(g => !g.bookingIds.includes(bookingId));
    this.saveAlertMemory();
    this.updateDashboardBoxCounts();
    this.updateAppBadge(this.groupedIncomingOrders.reduce((s, g) => s + (g.patientCount || 1), 0));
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
    await this.requestMandatoryLocation(false);
    await this.syncBookings(false);

    let target = this.groupedIncomingOrders.find(g => g.bookingIds.some(id => String(id).toUpperCase() === String(bookingId || '').toUpperCase()));
    if (!target && this.groupedIncomingOrders.length > 0) target = this.groupedIncomingOrders[0];

    if (target) {
      target.distanceKm = this.computeOrderDistanceKm(target.orders[0]);
      target.dateSlotLabel = this.formatBookingDateSlotLabel(target.orders[0]);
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
        await this.requestMandatoryLocation(false);
        await this.syncBookings(false);
        const grp = this.groupedIncomingOrders.find(g => g.bookingIds.includes(bid));
        if (grp) this.acceptGroupedBooking(grp.groupId, true);
        else this.acceptBooking(bid, true);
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
      if (navigator.vibrate) navigator.vibrate([800, 200, 800, 200, 900]);
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this._audioCtx) this._audioCtx = new AudioCtx();
      if (this._audioCtx.state === 'suspended') this._audioCtx.resume().catch(() => {});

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

  triggerRapidoIncomingAlert(group) {
    if (!group) return;
    if (group.bookingIds && group.bookingIds.every(id => this.declinedIds.has(id) || this.acceptedIds.has(id))) return;

    this.stopContinuousAlertLoop();
    const baseOrder = (group.orders && group.orders[0]) ? group.orders[0] : group;
    const matchedDist = this.computeOrderDistanceKm(baseOrder);
    const items = Array.isArray(group.items) ? group.items : [];
    const testSummary = items.map(i => i.name || i.TestName || 'Lab Test').join(', ') || 'Diagnostic Package';
    const tubesTxt = (group.tubeTypes || this.getTubeTypesFromItems(items)).join(', ');
    const ppbsOnly = Boolean(group.isPpbsOnly);

    const enrichedOrder = {
      ...group,
      distanceKm: matchedDist !== null ? matchedDist : group.distanceKm,
      dateSlotLabel: this.formatBookingDateSlotLabel(baseOrder)
    };
    this.popupOrder = enrichedOrder;
    this.requestScreenWakeLock();

    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTxt('hc-rap-distance', enrichedOrder.distanceKm !== null ? `${enrichedOrder.distanceKm} km away` : 'Turn ON GPS');
    setTxt('hc-rap-fee', `₹${enrichedOrder.techEarning}`);
    setTxt('hc-rap-visit-type', ppbsOnly ? 'PPBS ONLY (NO OTP)' : (enrichedOrder.requiresDualVisit ? 'FBS + PPBS (2-VISIT)' : 'FASTING ONLY'));
    setTxt('hc-rap-patients', `👥 ${enrichedOrder.patientCount || 1} Patient${(enrichedOrder.patientCount || 1) > 1 ? 's' : ''}`);
    setTxt('hc-rap-patient', `${enrichedOrder.patientName || 'Customer'} (${enrichedOrder.breakdownText || enrichedOrder.bookingId})`);
    setTxt('hc-rap-address', enrichedOrder.address || 'Saved GPS Location');
    setTxt('hc-rap-slot', enrichedOrder.dateSlotLabel);
    setTxt('hc-rap-tests', `🧪 Tests: ${testSummary}`);
    setTxt('hc-rap-tubes', `🧬 Tubes: ${tubesTxt}`);
    setTxt('hc-rapido-ring-badge', 'RINGING');

    const payBadge = document.getElementById('hc-rap-payment-badge');
    if (payBadge) {
      payBadge.className = enrichedOrder.isCash ? 'hc-rap-pay-pill hc-hl-payment-cash' : 'hc-rap-pay-pill hc-hl-payment-online';
      payBadge.textContent = enrichedOrder.isCash ? `💵 CASH DUE: ₹${enrichedOrder.finalAmount || 0}` : `✅ PAID ONLINE: ₹${enrichedOrder.finalAmount || 0}`;
    }

    const popupEl = document.getElementById('hc-rapido-popup');
    if (popupEl) popupEl.style.display = 'flex';

    const ringAndNotify = () => {
      if (!this.popupOrder) {
        this.stopContinuousAlertLoop();
        return;
      }
      this.playRapidoAlertTone();
    };

    ringAndNotify();
    this.alertLoopTimerId = setInterval(ringAndNotify, 2000);
  },

  acceptIncomingPopup() {
    if (!this.popupOrder) return;
    const gid = this.popupOrder.groupId;
    const bid = this.popupOrder.bookingId;
    this.stopContinuousAlertLoop();
    if (gid && this.groupedIncomingOrders.some(g => g.groupId === gid)) {
      this.acceptGroupedBooking(gid, true);
    } else if (bid) {
      this.acceptBooking(bid, true);
    }
  },

  declineIncomingPopup() {
    if (this.popupOrder) {
      const grp = this.popupOrder;
      this.stopContinuousAlertLoop();
      if (Array.isArray(grp.bookingIds)) {
        grp.bookingIds.forEach(id => this.markOrderDeclinedPermanently(id));
      } else if (grp.bookingId) {
        this.markOrderDeclinedPermanently(grp.bookingId);
      }
    } else this.stopContinuousAlertLoop();
  },

  markOrderDeclinedPermanently(bookingId) {
    this.stopContinuousAlertLoop();
    const orderObj = this.incomingOrders.find(o => o.bookingId === bookingId);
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
    this.groupedIncomingOrders = this.groupedIncomingOrders.filter(g => !g.bookingIds.includes(bookingId));
    this.saveAlertMemory();
    this.saveTripsData();
    this.updateDashboardBoxCounts();
    this.updateAppBadge(this.groupedIncomingOrders.reduce((s, g) => s + (g.patientCount || 1), 0));
    this.renderIncomingList();
  },

  stopContinuousAlertLoop() {
    if (this.alertLoopTimerId) {
      clearInterval(this.alertLoopTimerId);
      this.alertLoopTimerId = null;
    }
    if (navigator.vibrate) navigator.vibrate(0);
    this.releaseScreenWakeLock();
    this.popupOrder = null;
    const el = document.getElementById('hc-rapido-popup');
    if (el) el.style.display = 'none';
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

    if (diffHours <= 1) { penalty = 150; slabLabel = 'Within 1 hour of collection time'; }
    else if (diffHours <= 2) { penalty = 125; slabLabel = 'Within 2 hours of collection time'; }
    else if (diffHours <= 5) { penalty = 100; slabLabel = 'Within 5 hours of collection time'; }
    else if (diffHours <= 10) { penalty = 50; slabLabel = 'Within 10 hours of collection time'; }

    const formattedSlot = `${this.normalizeBookingDateYmd(trip.collectionDate)} • ${trip.timeSlot || 'Scheduled'}`;
    const hrsText = diffHours > 0 ? `${diffHours.toFixed(1)} hrs remaining` : 'Slot time started/passed';
    return { penalty, diffHours, slabLabel, formattedSlot, hrsText };
  },

  openCancelTripWarningModal(bookingId) {
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) return;
    this._pendingCancelBookingId = bookingId;

    const cycle = trip.visitCycle || '';
    const isPostFastingPpbsCancel =
      !this.isPpbsOnlyOrder(trip) &&
      (trip.fastingCollected === true || ['FASTING_PHOTO', 'PP_ARRIVE', 'PP_COLLECT'].includes(cycle)) &&
      this.hasFastingAndPpbs(trip);

    if (isPostFastingPpbsCancel) {
      const currentBal = Number(this.wallet.availableBalance || 0);
      const projectedBal = currentBal + this.FASTING_PARTIAL_CREDIT;

      let modal = document.getElementById('hc-cancel-trip-modal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'hc-cancel-trip-modal';
        modal.className = 'hc-modal-overlay';
        modal.style.zIndex = '99995';
        document.body.appendChild(modal);
      }

      modal.innerHTML = `
        <div class="hc-modal-card" style="max-width:410px; border:2px solid #D97706;">
          <div style="font-size:30px; text-align:center; margin-bottom:4px;">🔁</div>
          <h3 style="text-align:center; color:#B45309; margin-bottom:4px;">Change Technician for PP?</h3>
          <p style="text-align:center; font-size:12px; color:#475569; margin-bottom:12px;">
            Booking <strong>${Utils.escapeHtml(trip.bookingId)}</strong> • ${Utils.escapeHtml(trip.patientName)}
          </p>
          <div style="background:#FFFBEB; border:1.5px solid #F59E0B; border-radius:14px; padding:12px; margin-bottom:12px; font-size:12px; color:#78350F;">
            <div style="margin-bottom:6px;">💰 <strong>Total Booking Ref:</strong> ₹${this.FBS_PP_BASE_FEE}</div>
            <div style="margin-bottom:6px;">✅ <strong>Fasting Collected — Your Credit:</strong> <b>+₹${this.FASTING_PARTIAL_CREDIT}</b></div>
            <div style="margin-bottom:6px;">📡 <strong>PP-Only Re-Dispatch Pay:</strong> <b>₹${this.PPBS_ONLY_FEE}</b> (No OTP needed)</div>
            <div style="padding-top:6px; border-top:1px dashed #F59E0B; display:flex; justify-content:space-between;">
              <span>Current Wallet: <b>₹${currentBal}</b></span>
              <span>After Credit: <b style="color:#047857;">₹${projectedBal}</b></span>
            </div>
          </div>
          <div class="hc-modal-actions">
            <button type="button" class="hc-btn-secondary" style="flex:1;" onclick="HomeCollectionApp.closeModal('hc-cancel-trip-modal')">Keep Trip</button>
            <button type="button" style="flex:1.5; background:#D97706; color:#FFFFFF; border:none; padding:11px 14px; border-radius:12px; font-size:12.5px; font-weight:900; cursor:pointer;" onclick="HomeCollectionApp.confirmCancelPpbsAfterFasting()">
              Confirm (+₹${this.FASTING_PARTIAL_CREDIT} & Re-Dispatch PP ₹${this.PPBS_ONLY_FEE})
            </button>
          </div>
        </div>
      `;
      modal.style.display = 'flex';
      return;
    }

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

  async confirmCancelPpbsAfterFasting() {
    const bookingId = this._pendingCancelBookingId;
    if (!bookingId) return;
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) { this.closeModal('hc-cancel-trip-modal'); return; }

    this.wallet.availableBalance = Number(this.wallet.availableBalance || 0) + this.FASTING_PARTIAL_CREDIT;
    this.wallet.totalEarned = Number(this.wallet.totalEarned || 0) + this.FASTING_PARTIAL_CREDIT;
    this.wallet.ledger.unshift({
      id: `FAST_${Date.now()}`,
      type: 'CREDIT',
      title: `Fasting Sample Credit (+₹${this.FASTING_PARTIAL_CREDIT} of ₹${this.FBS_PP_BASE_FEE}) • ${trip.bookingId}`,
      sub: `${trip.patientName} • ₹${this.PPBS_ONLY_FEE} PP Re-dispatched to other techs`,
      amount: this.FASTING_PARTIAL_CREDIT,
      date: new Date().toISOString()
    });

    this.completedTrips.unshift({
      ...trip,
      stage: 4,
      visitCycle: 'COMPLETED_PARTIAL',
      referenceTotalEarning: this.FBS_PP_BASE_FEE,
      techEarning: this.FASTING_PARTIAL_CREDIT,
      visitLabel: `Fasting Collected (₹${this.FASTING_PARTIAL_CREDIT} Credited • PP Re-Dispatched ₹${this.PPBS_ONLY_FEE})`,
      completedAt: new Date().toISOString()
    });

    const ppbsBookingId = `${trip.bookingId}_PPBS`;
    const ppbsOrder = {
      ...trip,
      bookingId: ppbsBookingId,
      parentBookingId: trip.bookingId,
      items: this.getPpbsOnlyItems(trip.items),
      isMultiVisit: false,
      requiresDualVisit: false,
      isPpbsOnly: true,
      skipOtp: true,
      visitCycle: 'PP_ARRIVE',
      visitStageType: 'PPBS_ONLY',
      techEarning: this.PPBS_ONLY_FEE,
      visitLabel: 'PPBS Follow-Up Only (₹200)',
      bookingStatus: 'PPBS_PENDING_REDISPATCH',
      assignedTechId: '',
      assignedTechName: '',
      captainId: '',
      captainName: '',
      excludedTechIds: [String(this.currentCaptain.id)],
      createdAt: new Date().toISOString()
    };

    this.saveRedispatchQueueLocally(ppbsOrder);
    this.activeTrips = this.activeTrips.filter(t => t.bookingId !== bookingId);

    this.saveWalletData();
    this.saveTripsData();
    this.closeModal('hc-cancel-trip-modal');
    this.renderActiveTrips();

    if (navigator.onLine && typeof Api !== 'undefined') {
      Api.request('redispatchPpbsOnlyCollection', {
        parentBookingId: trip.bookingId,
        ppbsBookingId: ppbsBookingId,
        previousCaptainId: this.currentCaptain.id,
        previousCaptainName: this.currentCaptain.name,
        referenceTotal: this.FBS_PP_BASE_FEE,
        partialCredit: this.FASTING_PARTIAL_CREDIT,
        nextTechEarning: this.PPBS_ONLY_FEE,
        skipOtp: true
      }).catch(() => {});
    }

    Utils.showToast(`+₹${this.FASTING_PARTIAL_CREDIT} credited (Ref ₹${this.FBS_PP_BASE_FEE}). PP-only (₹${this.PPBS_ONLY_FEE}, No OTP) sent to other technicians.`, 'success');
  },

  async confirmCancelAcceptedTrip() {
    const bookingId = this._pendingCancelBookingId;
    if (!bookingId) return;
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) { this.closeModal('hc-cancel-trip-modal'); return; }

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
      visitLabel: `Cancelled (-₹${penalty} Penalty) • Re-Dispatched`,
      rejectedAt: new Date().toISOString()
    });

    const redispatchOrder = {
      ...trip,
      stage: 1,
      visitCycle: trip.isPpbsOnly ? 'PP_ARRIVE' : (this.hasFastingAndPpbs(trip) ? 'FASTING_ARRIVE' : 'SINGLE_ARRIVE'),
      bookingStatus: 'CONFIRMED',
      assignedTechId: '',
      assignedTechName: '',
      captainId: '',
      captainName: '',
      excludedTechIds: Array.from(new Set([...(trip.excludedTechIds || []), String(this.currentCaptain.id)])),
      createdAt: new Date().toISOString()
    };
    this.saveRedispatchQueueLocally(redispatchOrder);

    this.acceptedIds.delete(bookingId);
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
        reason: info.slabLabel,
        redispatchToOthers: true
      }).catch(() => {});
    }
    Utils.showToast(
      penalty > 0
        ? `Order cancelled (₹${penalty} deducted) & re-sent to other technicians.`
        : 'Order cancelled & re-sent to other technicians.',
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
    const filtered = this.groupedIncomingOrders.filter(g => this.dayFilter === 'ALL' || g.scheduleDayType === this.dayFilter);
    if (filtered.length === 0) {
      container.innerHTML = `<div class="hc-empty-state">No new customer bookings right now. Tap Sync Live to refresh.</div>`;
      return;
    }

    container.innerHTML = filtered.map(g => {
      const items = Array.isArray(g.items) ? g.items : [];
      const testSummary = items.map(i => i.name || i.TestName || 'Diagnostic Test').join(', ') || 'Lab Checkup';
      const tubesTxt = (g.tubeTypes || this.getTubeTypesFromItems(items)).join(', ');
      const distKm = g.orders && g.orders[0] ? this.computeOrderDistanceKm(g.orders[0]) : g.distanceKm;
      const distBadge = distKm !== null ? `📍 ${distKm} km away` : '📍 Enable GPS for distance';
      const ppbsOnly = Boolean(g.isPpbsOnly);
      const visitClass = ppbsOnly ? 'hc-hl-visit-single' : (g.requiresDualVisit ? 'hc-hl-visit-multi' : 'hc-hl-visit-single');
      const visitBadgeText = ppbsOnly ? '🧪 PPBS ONLY (NO OTP)' : (g.requiresDualVisit ? '🔁 FBS + PPBS (2-VISIT)' : '1️⃣ FASTING ONLY');
      const sameHouseHtml = (g.patientCount > 1 || g.bookingIds.length > 1)
        ? `<div class="hc-same-house-banner">🏠 Same House • ${g.patientCount} Patients • Total ₹${g.techEarning} (${Utils.escapeHtml(g.breakdownText)})</div>`
        : '';

      return `
        <div class="hc-order-card">
          <div class="hc-order-top">
            <span class="hc-hl-distance">${distBadge}</span>
            <span class="hc-fee-tag">+ ₹${g.techEarning} Total Earn</span>
          </div>
          ${sameHouseHtml}
          <div class="hc-hl-lab-strip">
            <span class="hc-hl-from-lab">FROM: ${this.FROM_LAB_NAME}</span>
            <span class="hc-hl-to-lab">TO: Dr. Remedies Lab</span>
          </div>
          <strong class="hc-order-title">${Utils.escapeHtml(g.patientName || 'Customer')} • ${g.bookingIds.length} Booking${g.bookingIds.length > 1 ? 's' : ''}</strong>
          <div class="hc-hl-address-box">🏠 ${Utils.escapeHtml(g.address || 'Saved Customer Location')}</div>
          <div class="hc-tags-wrap">
            ${g.isCash ? `<span class="hc-hl-payment-cash">💵 CASH DUE: ₹${g.finalAmount || 0}</span>` : `<span class="hc-hl-payment-online">✅ PAID ONLINE (₹${g.finalAmount || 0})</span>`}
            <span class="${visitClass}">${visitBadgeText}</span>
            <span class="hc-hl-patients">👥 ${g.patientCount || 1} Patient${(g.patientCount || 1) > 1 ? 's' : ''}</span>
            <span class="hc-meta-pill">🗓️ ${Utils.escapeHtml(g.dateSlotLabel)}</span>
          </div>
          <div class="hc-hl-tests-box">🧪 Tests: ${Utils.escapeHtml(testSummary)}</div>
          <div class="hc-hl-tubes-box">🧬 Tubes: ${Utils.escapeHtml(tubesTxt)}</div>
          <div style="display:grid; grid-template-columns: 1fr 2fr; gap:8px;">
            <button type="button" class="hc-btn-secondary" onclick="HomeCollectionApp.declineGroupedBooking('${g.groupId}')">✕ Decline</button>
            <button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.acceptGroupedBooking('${g.groupId}', true)">✓ Accept Group (₹${g.techEarning})</button>
          </div>
        </div>
      `;
    }).join('');
  },

  declineGroupedBooking(groupId) {
    const g = this.groupedIncomingOrders.find(x => x.groupId === groupId);
    if (!g) return;
    g.bookingIds.forEach(bid => this.markOrderDeclinedPermanently(bid));
  },

  async acceptGroupedBooking(groupId, switchToOrdersTab = true) {
    this.stopContinuousAlertLoop();
    const group = this.groupedIncomingOrders.find(g => g.groupId === groupId);
    if (!group) return;

    const householdKey = this.getHouseholdKey(group.orders[0] || group);
    const alreadyHasHouseholdPrimary = this.activeTrips.some(t => this.getHouseholdKey(t) === householdKey);

    const newTrips = [];
    const claimedIds = [];
    for (let idx = 0; idx < group.orders.length; idx++) {
      const o = group.orders[idx];
      if (this.acceptedIds.has(o.bookingId) || this.activeTrips.some(t => t.bookingId === o.bookingId)) continue;

      const isClubbedSecond = idx > 0 || alreadyHasHouseholdPrimary;
      const share = o.isPpbsOnly
        ? this.PPBS_ONLY_FEE
        : (isClubbedSecond
            ? this.EXTRA_PATIENT_FEE
            : (o.requiresDualVisit ? this.FBS_PP_BASE_FEE : this.FASTING_BASE_FEE));

      this.removeRedispatchQueueLocally(o.bookingId);

      if (navigator.onLine && typeof Api !== 'undefined') {
        try {
          const claimRes = await Api.request('assignHomeCollection', {
            bookingId: o.bookingId,
            captainId: this.currentCaptain.id,
            captainName: this.currentCaptain.name,
            techId: this.currentCaptain.id,
            techName: this.currentCaptain.name,
            techEarning: share
          });
          if (claimRes && claimRes.alreadyAssigned && String(claimRes.assignedTechId) !== String(this.currentCaptain.id)) {
            this.handleOrderMissedByOtherTech(o.bookingId);
            continue;
          }
        } catch (e) {}
      }

      this.acceptedIds.add(o.bookingId);
      claimedIds.push(o.bookingId);

      const ppbsOnly = this.isPpbsOnlyOrder(o);
      const dualVisit = !ppbsOnly && this.hasFastingAndPpbs(o);
      newTrips.push({
        ...o,
        techEarning: share,
        referenceTotalEarning: group.techEarning,
        clubbedSameHouse: isClubbedSecond && !ppbsOnly,
        stage: 1,
        visitCycle: ppbsOnly ? 'PP_ARRIVE' : (dualVisit ? 'FASTING_ARRIVE' : 'SINGLE_ARRIVE'),
        isPpbsOnly: ppbsOnly,
        requiresDualVisit: dualVisit,
        skipOtp: ppbsOnly || Boolean(o.skipOtp),
        fastingCollected: false,
        ppCollected: false,
        fastingPhotoUploaded: false,
        ppPhotoUploaded: false,
        samplePhotoUploaded: false,
        cashReceivedConfirmed: !o.isCash,
        acceptedAt: new Date().toISOString()
      });
    }

    if (newTrips.length > 0) {
      this.activeTrips = [...newTrips, ...this.activeTrips];
    }
    this.incomingOrders = this.incomingOrders.filter(o => !claimedIds.includes(o.bookingId));
    this.groupedIncomingOrders = this.groupedIncomingOrders.filter(g => g.groupId !== groupId);
    this.saveAlertMemory();
    this.saveTripsData();
    this.updateAppBadge(this.groupedIncomingOrders.reduce((s, g) => s + (g.patientCount || 1), 0));

    if (switchToOrdersTab) {
      this.switchTab('orders');
      this.selectDashboardBox('ACTIVE');
    } else {
      this.renderIncomingList();
      this.renderActiveTrips();
    }
  },

  async acceptBooking(bookingId, switchToOrdersTab = false) {
    this.stopContinuousAlertLoop();
    if (this.declinedIds.has(bookingId) || this.acceptedIds.has(bookingId)) return;
    if (this.activeTrips.some(t => t.bookingId === bookingId)) {
      if (switchToOrdersTab) { this.switchTab('orders'); this.selectDashboardBox('ACTIVE'); }
      return;
    }

    const grp = this.groupedIncomingOrders.find(g => g.bookingIds.includes(bookingId));
    if (grp) {
      return this.acceptGroupedBooking(grp.groupId, switchToOrdersTab);
    }

    let order = this.incomingOrders.find(o => o.bookingId === bookingId);
    if (!order) {
      await this.syncBookings(false);
      order = this.incomingOrders.find(o => o.bookingId === bookingId);
    }
    if (!order) return;

    const householdKey = this.getHouseholdKey(order);
    const isClubbedSecond = !this.isPpbsOnlyOrder(order) && this.activeTrips.some(t => this.getHouseholdKey(t) === householdKey);
    const effectiveShare = this.isPpbsOnlyOrder(order)
      ? this.PPBS_ONLY_FEE
      : (isClubbedSecond ? this.EXTRA_PATIENT_FEE : Number(order.techEarning || this.SINGLE_VISIT_FEE));

    this.removeRedispatchQueueLocally(bookingId);

    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        const claimRes = await Api.request('assignHomeCollection', {
          bookingId: order.bookingId,
          captainId: this.currentCaptain.id,
          captainName: this.currentCaptain.name,
          techId: this.currentCaptain.id,
          techName: this.currentCaptain.name,
          techEarning: effectiveShare
        });
        if (claimRes && claimRes.alreadyAssigned && String(claimRes.assignedTechId) !== String(this.currentCaptain.id)) {
          this.handleOrderMissedByOtherTech(bookingId);
          return;
        }
      } catch (e) {}
    }

    this.acceptedIds.add(bookingId);

    const ppbsOnly = this.isPpbsOnlyOrder(order);
    const dualVisit = !ppbsOnly && this.hasFastingAndPpbs(order);
    this.activeTrips.unshift({
      ...order,
      techEarning: effectiveShare,
      clubbedSameHouse: isClubbedSecond,
      stage: 1,
      visitCycle: ppbsOnly ? 'PP_ARRIVE' : (dualVisit ? 'FASTING_ARRIVE' : 'SINGLE_ARRIVE'),
      isPpbsOnly: ppbsOnly,
      requiresDualVisit: dualVisit,
      skipOtp: ppbsOnly || Boolean(order.skipOtp),
      fastingCollected: false,
      ppCollected: false,
      fastingPhotoUploaded: false,
      ppPhotoUploaded: false,
      samplePhotoUploaded: false,
      cashReceivedConfirmed: !order.isCash,
      acceptedAt: new Date().toISOString()
    });
    this.incomingOrders = this.incomingOrders.filter(o => o.bookingId !== bookingId);
    this.groupedIncomingOrders = this.groupedIncomingOrders.filter(g => !g.bookingIds.includes(bookingId));
    this.saveAlertMemory();
    this.saveTripsData();
    this.updateAppBadge(this.groupedIncomingOrders.reduce((s, g) => s + (g.patientCount || 1), 0));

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

  setTripCycle(bookingId, nextCycle) {
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) return;
    trip.visitCycle = nextCycle;
    this.saveTripsData();
    this.renderActiveTrips();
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

    const pool = [...this.activeTrips, ...this.incomingOrders];
    box.innerHTML = this.activeTrips.map(t => {
      const items = Array.isArray(t.items) ? t.items : [];
      const testSummary = items.map(i => i.name || i.TestName || 'Diagnostic Test').join(', ') || 'Lab Checkup';
      const tubesTxt = (t.tubeTypes || this.getTubeTypesFromItems(items)).join(', ');
      const custNavUrl = this.buildAccurateMapsUrl(t);
      const distKm = this.computeOrderDistanceKm(t);
      const distBadge = distKm !== null ? `📍 ${distKm} km away` : '📍 Enable GPS';
      const houseInfo = this.getSameHouseGroupInfo(t, pool);
      const sameHouseHtml = houseInfo.isMultipleHouseBookings
        ? `<div class="hc-same-house-banner">🏠 Same House Multiple Bookings • Total Customers: ${houseInfo.totalCustomers} (${houseInfo.bookingCount} Bookings)</div>`
        : '';
      const ppbsOnly = this.isPpbsOnlyOrder(t);
      const dualVisit = !ppbsOnly && this.hasFastingAndPpbs(t);
      const cycle = t.visitCycle || (ppbsOnly ? 'PP_ARRIVE' : (dualVisit ? 'FASTING_ARRIVE' : 'SINGLE_ARRIVE'));
      const visitClass = ppbsOnly ? 'hc-hl-visit-single' : (dualVisit ? 'hc-hl-visit-multi' : 'hc-hl-visit-single');
      const visitBadgeText = ppbsOnly ? '🧪 PPBS ONLY (NO OTP)' : (dualVisit ? '🔁 FBS + PPBS (2-VISIT)' : '1️⃣ FASTING ONLY');
      const feeTagText = t.clubbedSameHouse
        ? `Clubbed +₹${t.techEarning} (Ref ₹${t.referenceTotalEarning || (this.FASTING_BASE_FEE + this.EXTRA_PATIENT_FEE)})`
        : `Fee: ₹${t.techEarning}${t.referenceTotalEarning && t.referenceTotalEarning !== t.techEarning ? ` (Ref ₹${t.referenceTotalEarning})` : ''}`;

      let stepBtn = '';
      if (cycle === 'SINGLE_ARRIVE') {
        stepBtn = `<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.setTripCycle('${t.bookingId}','SINGLE_OTP')">📍 Reached Customer Doorstep</button>`;
      } else if (cycle === 'SINGLE_OTP') {
        stepBtn = `<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.openOtpModal('${t.bookingId}','SINGLE')">🔐 Enter OTP & Collect Sample</button>`;
      } else if (cycle === 'SINGLE_DROP') {
        const photoBtn = `<button type="button" class="hc-btn-secondary" style="width:100%; margin-bottom:8px; border-color:#078866; color:#045D49;" onclick="HomeCollectionApp.openSamplePhotoModal('${t.bookingId}','SINGLE')">${t.samplePhotoUploaded ? '✅ Sample Photo Uploaded (Add More)' : '📸 Upload Sample Photo (Fast Drive)'}</button>`;
        stepBtn = `${photoBtn}<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.completeLabDrop('${t.bookingId}')">🏥 Drop at Dr. Remedies Lab & Credit ₹${t.techEarning}</button>`;
      } else if (cycle === 'FASTING_ARRIVE') {
        stepBtn = `<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.setTripCycle('${t.bookingId}','FASTING_OTP')">📍 Reached Customer Doorstep (Fasting)</button>`;
      } else if (cycle === 'FASTING_OTP') {
        stepBtn = `<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.openOtpModal('${t.bookingId}','FASTING')">🔐 Enter OTP & Collect Fasting Sample</button>`;
      } else if (cycle === 'FASTING_PHOTO') {
        stepBtn = `<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.openSamplePhotoModal('${t.bookingId}','FASTING')">📸 Upload Fasting Sample Photo (Fast Drive)</button>`;
      } else if (cycle === 'PP_ARRIVE') {
        stepBtn = `<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.setTripCycle('${t.bookingId}','PP_COLLECT')">📍 Reached Customer Doorstep (PP • No OTP)</button>`;
      } else if (cycle === 'PP_COLLECT') {
        stepBtn = `<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.collectSampleDirectNoOtp('${t.bookingId}')">🧪 Collect PP Sample (No OTP)</button>`;
      } else if (cycle === 'PP_DROP') {
        const photoBtn = `<button type="button" class="hc-btn-secondary" style="width:100%; margin-bottom:8px; border-color:#078866; color:#045D49;" onclick="HomeCollectionApp.openSamplePhotoModal('${t.bookingId}','PP')">${t.ppPhotoUploaded ? '✅ PP Photo Uploaded (Add More)' : '📸 Upload PP Sample Photo (Fast Drive)'}</button>`;
        stepBtn = `${photoBtn}<button type="button" class="hc-btn-3d-primary" onclick="HomeCollectionApp.completeLabDrop('${t.bookingId}')">🏥 Drop at Dr. Remedies Lab & Credit ₹${t.techEarning}</button>`;
      }

      const showPreCancel = ['SINGLE_ARRIVE', 'SINGLE_OTP', 'FASTING_ARRIVE', 'FASTING_OTP'].includes(cycle);
      const showChangeTechPp = !ppbsOnly && dualVisit && ['FASTING_PHOTO', 'PP_ARRIVE', 'PP_COLLECT'].includes(cycle);
      const cancelBtn = showPreCancel
        ? `<button type="button" class="hc-btn-cancel-trip" onclick="HomeCollectionApp.openCancelTripWarningModal('${t.bookingId}')">✕ Cancel Order (Re-Dispatch)</button>`
        : (showChangeTechPp
          ? `<button type="button" class="hc-btn-cancel-trip" onclick="HomeCollectionApp.openCancelTripWarningModal('${t.bookingId}')">🔁 Change Technician for PP (₹${this.FASTING_PARTIAL_CREDIT} Credit / ₹${this.PPBS_ONLY_FEE} PP)</button>`
          : '');

      return `
        <div class="hc-active-card">
          <div class="hc-order-top">
            <span class="hc-hl-distance">${distBadge}</span>
            <span class="hc-fee-tag">${feeTagText}</span>
          </div>
          ${sameHouseHtml}
          <div class="hc-hl-lab-strip">
            <span class="hc-hl-from-lab">FROM: ${this.FROM_LAB_NAME}</span>
            <span class="hc-hl-to-lab">TO: Dr. Remedies Lab</span>
          </div>
          <strong class="hc-order-title">${Utils.escapeHtml(t.patientName)} (+91 ${Utils.escapeHtml(t.patientPhone || '')})</strong>
          <div class="hc-hl-address-box">🏠 ${Utils.escapeHtml(t.address || '')}</div>
          <div class="hc-tags-wrap">
            ${t.isCash ? `<span class="hc-hl-payment-cash">💵 CASH DUE: ₹${t.finalAmount || 0}</span>` : `<span class="hc-hl-payment-online">✅ PAID ONLINE (₹${t.finalAmount || 0})</span>`}
            <span class="${visitClass}">${visitBadgeText}</span>
            <span class="hc-hl-patients">👥 ${t.patientCount || 1} Patient${(t.patientCount || 1) > 1 ? 's' : ''}</span>
            <span class="hc-meta-pill">🗓️ ${Utils.escapeHtml(this.formatBookingDateSlotLabel(t))}</span>
          </div>
          <div class="hc-hl-tests-box">🧪 Tests: ${Utils.escapeHtml(testSummary)}</div>
          <div class="hc-hl-tubes-box">🧬 Tubes: ${Utils.escapeHtml(tubesTxt)}</div>
          ${t.isCash && !t.cashReceivedConfirmed ? `
            <div class="hc-cash-collect-box">
              <strong>💵 Cash Due: ₹${t.finalAmount || 0}</strong>
              <button type="button" class="hc-btn-cash-received" onclick="HomeCollectionApp.confirmCashReceived('${t.bookingId}')">✓ Received Cash</button>
            </div>` : ''}
          <div style="display:flex; gap:8px; margin-bottom:10px;">
            ${custNavUrl ? `<a href="${custNavUrl}" target="_blank" rel="noopener noreferrer" class="hc-btn-secondary" style="flex:1;">🗺️ Customer GPS</a>` : ''}
            <a href="${this.DELIVERY_LAB_MAPS_URL}" target="_blank" rel="noopener noreferrer" class="hc-btn-secondary" style="flex:1;">🏥 Dr. Remedies GPS</a>
          </div>
          <div style="display:flex; gap:8px; margin-bottom:10px;">
            <a href="tel:+91${Utils.escapeHtml(t.patientPhone || '')}" class="hc-btn-secondary" style="flex:1;">📞 Call Customer</a>
            <a href="ild.html" class="hc-btn-secondary" style="flex:1;">📞 Call Lab</a>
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
    if (trip.isPpbsOnly) trip.visitCycle = 'PP_COLLECT';
    else if (this.hasFastingAndPpbs(trip) && !trip.fastingCollected) trip.visitCycle = 'FASTING_OTP';
    else if (this.hasFastingAndPpbs(trip) && trip.fastingCollected) trip.visitCycle = 'PP_COLLECT';
    else trip.visitCycle = 'SINGLE_OTP';
    this.saveTripsData();
    this.renderActiveTrips();
  },

  collectSampleDirectNoOtp(bookingId) {
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) return;
    trip.ppCollected = true;
    trip.visitCycle = 'PP_DROP';
    this.saveTripsData();
    this.renderActiveTrips();
    this.openSamplePhotoModal(trip.bookingId, 'PP');
  },

  getExpectedBookingOtp(trip) {
    const rawOtp = trip.pickupOtp || trip.otp || trip.verificationOtp || trip.bookingOtp;
    if (rawOtp === undefined || rawOtp === null) return '';
    const cleaned = String(rawOtp).trim();
    return /^\d{4,6}$/.test(cleaned) ? cleaned : '';
  },

  openOtpModal(bookingId, mode = 'SINGLE') {
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) return;
    this.otpTargetBookingId = bookingId;
    this._otpMode = mode;
    document.getElementById('hc-otp-input').value = '';
    document.getElementById('hc-otp-modal').style.display = 'flex';
  },

  verifyOtpAndCollect() {
    const trip = this.activeTrips.find(t => t.bookingId === this.otpTargetBookingId);
    if (!trip) return;
    const enteredOtp = String(document.getElementById('hc-otp-input')?.value || '').trim();
    const expectedOtp = this.getExpectedBookingOtp(trip);
    if (!expectedOtp) {
      Utils.showToast('Pickup OTP not available yet. Sync or contact lab desk.', 'error');
      return;
    }
    if (!enteredOtp || enteredOtp !== expectedOtp) {
      Utils.showToast('Invalid OTP entered.', 'error');
      return;
    }
    this.closeModal('hc-otp-modal');
    if (this._otpMode === 'FASTING' || this.hasFastingAndPpbs(trip)) {
      trip.fastingCollected = true;
      trip.visitCycle = 'FASTING_PHOTO';
      this.saveTripsData();
      this.renderActiveTrips();
      this.openSamplePhotoModal(trip.bookingId, 'FASTING');
    } else {
      trip.visitCycle = 'SINGLE_DROP';
      this.saveTripsData();
      this.renderActiveTrips();
      this.openSamplePhotoModal(trip.bookingId, 'SINGLE');
    }
  },

  openSamplePhotoModal(bookingId, stageTag = 'SAMPLE') {
    const trip = this.activeTrips.find(t => t.bookingId === bookingId);
    if (!trip) return;
    this._photoTargetBookingId = bookingId;
    this._photoStageTag = stageTag;
    this._selectedSamplePhotos = [];
    document.getElementById('hc-sample-photo-desc').textContent = `Customer: ${trip.patientName || 'Customer'} (${stageTag}) — Auto-compressed for fast Drive upload.`;
    document.getElementById('hc-sample-photo-preview').innerHTML = '';
    document.getElementById('hc-sample-photo-input').value = '';
    document.getElementById('hc-sample-photo-modal').style.display = 'flex';
  },

  compressImageFile(file, maxWidth = 1280, quality = 0.72) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxWidth / (img.width || maxWidth));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round((img.width || maxWidth) * scale));
          canvas.height = Math.max(1, Math.round((img.height || maxWidth) * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve({ name: file.name, mimeType: 'image/jpeg', dataUrl });
        };
        img.onerror = () => resolve({ name: file.name, mimeType: file.type || 'image/jpeg', dataUrl: String(ev.target.result || '') });
        img.src = String(ev.target.result || '');
      };
      reader.readAsDataURL(file);
    });
  },

  async handleSamplePhotoSelection(event) {
    const files = Array.from(event.target.files || []);
    const preview = document.getElementById('hc-sample-photo-preview');
    for (const file of files) {
      const compressed = await this.compressImageFile(file, 1280, 0.72);
      this._selectedSamplePhotos.push(compressed);
      const img = document.createElement('img');
      img.src = compressed.dataUrl;
      img.className = 'hc-sample-thumb';
      preview.appendChild(img);
    }
  },

  async uploadSamplePhotosToDrive() {
    const trip = this.activeTrips.find(t => t.bookingId === this._photoTargetBookingId);
    if (!trip) return;
    if (this._selectedSamplePhotos.length === 0) {
      Utils.showToast('First capture or select at least 1 sample photo.', 'error');
      return;
    }
    if (!navigator.onLine || typeof Api === 'undefined') {
      Utils.showToast('Internet required to upload sample photos to Drive.', 'error');
      return;
    }
    const btn = document.getElementById('hc-btn-upload-sample-photos');
    btn.disabled = true;
    btn.textContent = 'Uploading (Fast)...';
    const safeCustomer = String(trip.patientName || 'Customer').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const folderId = this.getSampleDriveFolderId();

    try {
      const uploadTasks = this._selectedSamplePhotos.map((p, i) => {
        const base64Data = (p.dataUrl.split(',')[1] || '');
        const fileName = `${safeCustomer}_${trip.bookingId}_${this._photoStageTag}_${i + 1}_${Date.now()}.jpg`;
        return Api.request('uploadSamplePhoto', {
          folderId,
          bookingId: trip.bookingId,
          customerName: trip.patientName || 'Customer',
          stage: this._photoStageTag,
          fileName,
          mimeType: 'image/jpeg',
          base64Data
        });
      });

      await Promise.all(uploadTasks);

      if (this._photoStageTag === 'FASTING') {
        trip.fastingPhotoUploaded = true;
        trip.samplePhotoUploaded = true;
        trip.visitCycle = 'PP_ARRIVE';
      } else if (this._photoStageTag === 'PP') {
        trip.ppPhotoUploaded = true;
        trip.samplePhotoUploaded = true;
        trip.visitCycle = 'PP_DROP';
      } else {
        trip.samplePhotoUploaded = true;
        trip.visitCycle = 'SINGLE_DROP';
      }

      this.saveTripsData();
      this.renderActiveTrips();
      this.closeModal('hc-sample-photo-modal');
      Utils.showToast(`${this._photoStageTag} sample photo uploaded fast!`, 'success');
    } catch (e) {
      Utils.showToast('Photo upload failed. Check internet & backend.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '☁️ Upload to Drive';
    }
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
      title: `${trip.visitLabel || 'Home Collection'} • ${trip.bookingId}`,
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
    Utils.showToast(`Dr. Remedies Lab Drop Verified! ₹${fee} credited to Wallet.`, 'success');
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
