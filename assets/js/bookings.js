/* file: assets/js/bookings.js */
/**
 * Selfcare Diagnostics - Direct Family & Patient Booking Tracker Engine v9.5.0
 * - Instant <1s paint via token-scoped scd_profile_snapshot_v1 + scd_bookings_snapshot_v1
 * - Non-blocking background sync via getReportsBootstrap (with getBookingsByPatient fallback)
 * - Preserves 5-stage tracker, pickup OTP, add-on window, notifications & staff redirect guard
 */

const BookingsPage = {
  PROFILE_SNAPSHOT_KEY: 'scd_profile_snapshot_v1',
  BOOKINGS_SNAPSHOT_KEY: 'scd_bookings_snapshot_v1',
  SNAPSHOT_TTL_MS: 10 * 60 * 1000,

  patientsList: [],
  allBookings: [],
  selectedPatientId: null,
  selectedPatientIndex: 0,
  currentActiveBooking: null,
  livePollTimer: null,
  backendFamilySynced: false,
  backendFamilyRoster: [],
  _syncing: false,

  ADD_TESTS_WINDOW_HOURS: 3,

  isActiveMembershipStatus(status) {
    if (!status) return false;
    const s = String(status).trim().toLowerCase();
    if (s === 'success' || s === 'error' || s === 'regular' || s === 'none') return false;
    return ['membership', 'vip', 'active', 'carepass', 'gold', 'platinum', 'subscribed', 'yes', 'true'].includes(s);
  },

  isStaffSessionActive() {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('customer') === '1') return false;

      if (typeof Auth !== 'undefined' && typeof Auth.isStaffSession === 'function') {
        return Auth.isStaffSession();
      }

      const hasStaffObj = Boolean(
        localStorage.getItem('selfcare_active_tech') ||
        localStorage.getItem('selfcare_active_technician') ||
        localStorage.getItem('selfcare_captain_session')
      );
      const role = String(localStorage.getItem('selfcare_user_role') || '').toLowerCase();
      return hasStaffObj || ['admin', 'tech', 'technician', 'captain', 'lab', 'hclab'].includes(role);
    } catch (e) {
      return false;
    }
  },

  getStaffRedirectTarget() {
    try {
      if (typeof Auth !== 'undefined') {
        const hint = typeof Auth.getSessionHint === 'function' ? Auth.getSessionHint() : null;
        const role = typeof Auth.getRole === 'function' ? Auth.getRole() : (hint?.role || '');
        if (typeof Auth.getHomePageForRole === 'function') {
          return Auth.getHomePageForRole(role, 'STAFF');
        }
      }
      if (localStorage.getItem('selfcare_captain_session')) return 'home-collection.html';
      return 'technician.html';
    } catch (e) {
      return 'technician.html';
    }
  },

  getSessionTokenPrefix() {
    try {
      const token = (typeof Auth !== 'undefined' && typeof Auth.getSessionToken === 'function')
        ? String(Auth.getSessionToken() || '').trim()
        : String(localStorage.getItem('scd_session_token') || '').trim();
      return token ? token.slice(0, 16) : '';
    } catch (e) {
      return '';
    }
  },

  loadProfileSnapshot() {
    try {
      if (this.isStaffSessionActive()) return null;
      const prefix = this.getSessionTokenPrefix();
      if (!prefix) return null;
      const raw = localStorage.getItem(this.PROFILE_SNAPSHOT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.token !== prefix) return null;
      if (Date.now() - Number(parsed.ts || 0) > this.SNAPSHOT_TTL_MS) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  },

  saveBookingsSnapshot(bookingsList, familyList, profileObj) {
    try {
      if (this.isStaffSessionActive()) return;
      const prefix = this.getSessionTokenPrefix();
      if (!prefix) return;
      localStorage.setItem(this.BOOKINGS_SNAPSHOT_KEY, JSON.stringify({
        token: prefix,
        ts: Date.now(),
        bookings: Array.isArray(bookingsList) ? bookingsList : []
      }));
      const prevProf = this.loadProfileSnapshot() || {};
      localStorage.setItem(this.PROFILE_SNAPSHOT_KEY, JSON.stringify({
        token: prefix,
        ts: Date.now(),
        currentUser: profileObj || prevProf.currentUser || null,
        familyMembers: Array.isArray(familyList) ? familyList : (prevProf.familyMembers || []),
        membershipInfo: prevProf.membershipInfo || null
      }));
    } catch (e) {}
  },

  loadBookingsSnapshot() {
    try {
      if (this.isStaffSessionActive()) return null;
      const prefix = this.getSessionTokenPrefix();
      if (!prefix) return null;
      const raw = localStorage.getItem(this.BOOKINGS_SNAPSHOT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.token !== prefix) return null;
      if (Date.now() - Number(parsed.ts || 0) > this.SNAPSHOT_TTL_MS) return null;
      return Array.isArray(parsed.bookings) ? parsed.bookings : null;
    } catch (e) {
      return null;
    }
  },

  unwrapResponse(res) {
    if (!res || typeof res !== 'object') return res;
    if (res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
      return { ...res, ...res.data };
    }
    return res;
  },

  async init() {
    try {
      if (this.isStaffSessionActive()) {
        window.location.replace(this.getStaffRedirectTarget());
        return;
      }

      this.registerPushNotificationWorker();
      this.requestNotificationPermission();
      this.updateBellBadge();

      const snapBookings = this.loadBookingsSnapshot();
      this.loadPatientsAndBookings(snapBookings);
      this.renderPatientChips();
      this.selectPatientByIndex(0);

      if (navigator.onLine) {
        this.syncLiveCloudBookings(false).catch(() => {});
      }

      if (this.livePollTimer) clearInterval(this.livePollTimer);
      this.livePollTimer = setInterval(() => {
        if (navigator.onLine) this.syncLiveCloudBookings(true).catch(() => {});
      }, 15000);
    } catch (err) {
      console.error('[Bookings] Init error:', err);
    }
  },

  safeEscape(str) {
    if (typeof Utils !== 'undefined' && Utils.escapeHtml) {
      return Utils.escapeHtml(str);
    }
    return String(str || '').replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
    }[m]));
  },

  normalizeName(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/^(mr|mrs|ms|miss|dr|smt|shri|master|baby)\.?\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  },

  normalizeId(id) {
    return String(id || '').trim().toLowerCase();
  },

  safeFormatCurrency(amt) {
    if (typeof Utils !== 'undefined' && Utils.formatCurrency) {
      return Utils.formatCurrency(amt);
    }
    return '₹' + Math.round(Number(amt) || 0).toLocaleString('en-IN');
  },

  safeShowToast(msg, type = 'info') {
    if (typeof Utils !== 'undefined' && Utils.showToast) {
      Utils.showToast(msg, type);
    } else {
      console.log(`[Bookings:${type}]`, msg);
    }
  },

  parseItemsArray(rawItems) {
    if (Array.isArray(rawItems)) return rawItems;
    if (typeof rawItems === 'string' && rawItems.trim()) {
      try {
        const parsed = JSON.parse(rawItems);
        return Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        return [];
      }
    }
    return [];
  },

  isNonBrandedMarker(val) {
    const s = String(val || '').toLowerCase().trim();
    if (!s) return false;
    return (
      s.includes('no branded') ||
      s.includes('non-branded') ||
      s.includes('non branded') ||
      s.includes('nonbranded') ||
      s.includes('unbranded') ||
      s.includes('nobrand') ||
      s.includes('no_brand')
    );
  },

  hasBrandedReportUploaded(booking) {
    if (!booking) return false;

    const explicit =
      booking.brandedReportUrl ||
      booking.branded_report_url ||
      booking.brandedPdfUrl ||
      booking.brandedUrl ||
      '';

    if (explicit && String(explicit).trim() !== '' && !this.isNonBrandedMarker(explicit)) {
      return true;
    }

    const nested = booking.healthRecords || booking.reportsList || booking.reportFiles;
    if (Array.isArray(nested)) {
      const foundBranded = nested.some(it => {
        if (!it) return false;
        const typeStr = String(it.reportType || it.brandType || it.type || it.label || it.name || '');
        const urlStr = String(it.url || it.reportUrl || it.pdfUrl || '');
        if (!urlStr || this.isNonBrandedMarker(typeStr) || this.isNonBrandedMarker(urlStr)) return false;
        return typeStr.toLowerCase().includes('branded') || urlStr.toLowerCase().includes('branded');
      });
      if (foundBranded) return true;
    }

    const typeFlag = String(
      booking.reportType ||
      booking.brandType ||
      booking.pdfType ||
      booking.reportCategory ||
      booking.reportLabel ||
      booking.fileName ||
      ''
    );

    if (this.isNonBrandedMarker(typeFlag)) return false;

    const fallbackUrl = String(booking.reportUrl || booking.reportPdfUrl || booking.pdfUrl || '').trim();
    return Boolean(fallbackUrl && !this.isNonBrandedMarker(fallbackUrl));
  },

  getActiveAcceptedTechnician(booking) {
    if (!booking) return null;

    if (Array.isArray(booking.acceptedHistory) && booking.acceptedHistory.length > 0) {
      const validAccepted = booking.acceptedHistory.filter(h => {
        if (!h) return false;
        const st = String(h.status || h.action || 'ACCEPTED').toUpperCase();
        return st.includes('ACCEPT') && !st.includes('CANCEL') && !st.includes('DECLINE') && !st.includes('REJECT');
      });
      if (validAccepted.length > 0) {
        validAccepted.sort((a, b) => new Date(b.timestamp || b.acceptedAt || 0) - new Date(a.timestamp || a.acceptedAt || 0));
        const last = validAccepted[0];
        const name = last.name || last.technicianName || last.phlebotomistName || '';
        const phone = last.phone || last.mobile || last.technicianPhone || last.phlebotomistPhone || '';
        if (name) return { name: String(name).trim(), phone: String(phone).trim() };
      }
    }

    const techStatus = String(
      booking.techStatus ||
      booking.technicianStatus ||
      booking.assignmentStatus ||
      booking.bookingStatus ||
      ''
    ).toUpperCase();

    const isCanceled = techStatus.includes('TECH_CANCEL') || techStatus.includes('REASSIGNING') || techStatus === 'UNASSIGNED';

    const name =
      booking.lastAcceptedTechnicianName ||
      booking.acceptedTechnicianName ||
      booking.phlebotomistName ||
      booking.technicianName ||
      booking.assignedTechName ||
      '';

    const phone =
      booking.lastAcceptedTechnicianPhone ||
      booking.acceptedTechnicianPhone ||
      booking.phlebotomistPhone ||
      booking.technicianPhone ||
      booking.assignedTechPhone ||
      booking.phlebotomistMobile ||
      '';

    if (name && !isCanceled) {
      return { name: String(name).trim(), phone: String(phone).trim() };
    }
    return null;
  },

  bookingHasPPTest(booking) {
    if (!booking) return false;
    const items = this.parseItemsArray(booking.items);
    return items.some(it => {
      const n = String(it.name || it.TestName || it.PackageName || it.code || '').toUpperCase();
      return n.includes('PPBS') || /\bPP\b/.test(n) || n.includes('POST PRANDIAL') || n.includes('POST-PRANDIAL');
    });
  },

  isSampleCollectionCompleted(booking) {
    if (!booking) return false;
    const bStatus = String(booking.bookingStatus || '').toUpperCase();
    const tStatus = String(booking.techStatus || '').toUpperCase();

    const statusIndicatesCollected = (
      bStatus.includes('SAMPLE_COLLECTED') ||
      bStatus.includes('COLLECTED') ||
      bStatus.includes('IN_TRANSIT') ||
      bStatus.includes('COLD_CHAIN') ||
      bStatus.includes('COMPLETED') ||
      bStatus.includes('REPORT_READY') ||
      tStatus.includes('COLLECTED') ||
      tStatus.includes('COMPLETED')
    );

    if (statusIndicatesCollected) return true;

    const hasMainPhoto = Boolean(
      booking.samplePhotoUrl ||
      booking.samplePhoto ||
      booking.fastingPhotoUrl ||
      booking.collectedPhotoUrl ||
      booking.photoUploaded === true
    );

    const isLab = booking.collectionType === 'lab' || String(booking.address || '').toLowerCase().includes('direct lab');
    if (isLab) return hasMainPhoto;

    const requiresPP = this.bookingHasPPTest(booking);
    if (requiresPP) {
      const ppDone = Boolean(
        booking.ppSampleCollected === true ||
        booking.ppPhotoUrl ||
        booking.ppPhoto ||
        booking.ppStatus === 'COLLECTED' ||
        bStatus.includes('PP_COLLECTED')
      );
      return hasMainPhoto && ppDone;
    }

    return hasMainPhoto;
  },

  generateRandomOtp() {
    return String(Math.floor(1000 + Math.random() * 9000));
  },

  isDirectCaptainBooking(booking) {
    if (!booking) return false;
    const bId = String(booking.bookingId || '').toUpperCase();
    const src = String(booking.bookingSource || '').toUpperCase();
    return Boolean(booking.isCaptainDirectBooking || src === 'CAPTAIN_HOME_BOOKING' || bId.startsWith('SCDHC'));
  },

  getBaseBookingId(bookingId) {
    return String(bookingId || '').split('__')[0].trim();
  },

  ensureBookingPickupOtp(booking) {
    if (!booking || !booking.bookingId) return '';

    const isLab = booking.collectionType === 'lab' || String(booking.address || '').toLowerCase().includes('direct lab');
    if (isLab || this.isDirectCaptainBooking(booking)) {
      booking.pickupOtp = '';
      booking.otp = '';
      return '';
    }

    const otpKeyId = this.getBaseBookingId(booking.bookingId);
    const existingOtp = String(
      booking.pickupOtp || booking.otp || booking.verificationOtp || booking.bookingOtp || ''
    ).trim();

    let otpMap = {};
    try {
      otpMap = JSON.parse(localStorage.getItem('selfcare_booking_otps') || '{}');
    } catch (e) {}

    if (existingOtp && /^\d{4,6}$/.test(existingOtp)) {
      if (otpMap[otpKeyId] !== existingOtp) {
        otpMap[otpKeyId] = existingOtp;
        localStorage.setItem('selfcare_booking_otps', JSON.stringify(otpMap));
      }
      booking.pickupOtp = existingOtp;
      booking.otp = existingOtp;
      return existingOtp;
    }

    if (otpMap[otpKeyId] && /^\d{4,6}$/.test(otpMap[otpKeyId])) {
      booking.pickupOtp = otpMap[otpKeyId];
      booking.otp = otpMap[otpKeyId];
      return otpMap[otpKeyId];
    }

    const newOtp = this.generateRandomOtp();
    booking.pickupOtp = newOtp;
    booking.otp = newOtp;
    otpMap[otpKeyId] = newOtp;
    localStorage.setItem('selfcare_booking_otps', JSON.stringify(otpMap));

    this.syncOtpToBackend(booking, newOtp);
    return newOtp;
  },

  async syncOtpToBackend(booking, otp) {
    const baseId = this.getBaseBookingId(booking?.bookingId);
    if (!baseId || !otp) return;
    if (navigator.onLine && typeof Api !== 'undefined' && typeof Api.request === 'function') {
      try {
        await Api.request('saveBookingPickupOtp', {
          bookingId: baseId,
          pickupOtp: otp,
          otp: otp,
          patientName: booking.patientName || '',
          patientPhone: booking.patientPhone || booking.customerPhone || booking.mobile || ''
        }, false);
      } catch (e) {
        try {
          await Api.request('updateBookingOtp', {
            bookingId: baseId,
            pickupOtp: otp
          }, false);
        } catch (err) {}
      }
    }
  },

  registerPushNotificationWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('service-worker.js').catch(() => {});
    }
  },

  requestNotificationPermission() {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
  },

  saveBellNotification(title, body, bookingId) {
    try {
      const list = JSON.parse(localStorage.getItem('selfcare_customer_notifications') || '[]');
      list.unshift({
        id: `N_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        body,
        bookingId: this.getBaseBookingId(bookingId),
        time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        read: false
      });
      localStorage.setItem('selfcare_customer_notifications', JSON.stringify(list.slice(0, 30)));
      this.updateBellBadge();
    } catch (e) {}
  },

  updateBellBadge() {
    try {
      const list = JSON.parse(localStorage.getItem('selfcare_customer_notifications') || '[]');
      const unread = list.filter(n => !n.read).length;
      const badge = document.getElementById('bell-notif-badge');
      if (badge) {
        if (unread > 0) {
          badge.style.display = 'inline-block';
          badge.textContent = unread > 9 ? '9+' : String(unread);
        } else {
          badge.style.display = 'none';
        }
      }
    } catch (e) {}
  },

  toggleNotificationsPanel(forceState = null) {
    const modal = document.getElementById('notif-bell-modal');
    const body = document.getElementById('notif-list-body');
    if (!modal || !body) return;

    const isOpen = modal.style.display === 'flex';
    const shouldOpen = forceState !== null ? Boolean(forceState) : !isOpen;
    modal.style.display = shouldOpen ? 'flex' : 'none';

    if (shouldOpen) {
      let list = [];
      try { list = JSON.parse(localStorage.getItem('selfcare_customer_notifications') || '[]'); } catch (e) {}
      if (list.length === 0) {
        body.innerHTML = `<p style="font-size:12px; color:#536E66; text-align:center; padding:18px 0;">No notifications yet.</p>`;
      } else {
        body.innerHTML = list.map(n => `
          <div class="notif-item-row">
            <strong>${this.safeEscape(n.title)}</strong>
            <p>${this.safeEscape(n.body)}</p>
            <span>${this.safeEscape(n.time || '')}</span>
          </div>
        `).join('');
        list.forEach(n => { n.read = true; });
        localStorage.setItem('selfcare_customer_notifications', JSON.stringify(list));
        this.updateBellBadge();
      }
    }
  },

  getStageNotificationMeta(booking, stage) {
    const bId = this.getBaseBookingId(booking.bookingId || '');
    const pName = booking.patientName || 'Patient';
    const isLab = booking.collectionType === 'lab' || String(booking.address || '').toLowerCase().includes('direct lab');
    const otpTxt = booking.pickupOtp ? ` • Pickup OTP: ${booking.pickupOtp}` : '';
    const tech = this.getActiveAcceptedTechnician(booking);

    if (isLab) {
      switch (stage) {
        case 1: return { title: `✅ Lab Appointment Confirmed (${bId})`, body: `${pName}'s lab visit is confirmed for ${this.formatFriendlyDate(booking.collectionDate, false)} (${this.resolveCartTimeSlot(booking)}).` };
        case 2: return { title: `🏥 Ready for Lab Check-In (${bId})`, body: `Please visit the diagnostic counter for ${pName}'s sample collection.` };
        case 3: return { title: `🩸 Sample Collected at Lab (${bId})`, body: `${pName}'s barcoded sample has been drawn and sent to the analyzer.` };
        case 4: return { title: `🔬 Clinical Testing In Progress (${bId})`, body: `${pName}'s sample is undergoing NABL quality testing.` };
        case 5: return { title: `📄 Branded Report Ready! (${bId})`, body: `${pName}'s official branded PDF report is ready to view & download in Reports tab.` };
      }
    } else {
      switch (stage) {
        case 1: return { title: `✅ Booking Confirmed (${bId})`, body: `Home collection confirmed for ${pName} (${this.resolveCartTimeSlot(booking)}).${otpTxt}` };
        case 2: return { title: `🛵 Phlebotomist Assigned (${bId})`, body: `${tech ? tech.name : 'Our certified phlebotomist'} accepted your pickup for ${pName}.${otpTxt}` };
        case 3: return { title: `🩸 Doorstep Sample Collected (${bId})`, body: `${pName}'s sample collection is completed.` };
        case 4: return { title: `❄️ Cold-Chain Transit to Lab (${bId})`, body: `${pName}'s sample is transported under 2°C–8°C to our NABL lab.` };
        case 5: return { title: `📄 Branded Report Ready! (${bId})`, body: `${pName}'s official branded PDF report is ready! Tap to view or download.` };
      }
    }
    return null;
  },

  async checkAndDispatchStageNotifications(bookingsList) {
    if (!Array.isArray(bookingsList) || bookingsList.length === 0) return;

    let notifiedStages = {};
    try {
      notifiedStages = JSON.parse(localStorage.getItem('selfcare_notified_booking_stages') || '{}');
    } catch (e) {}

    let changed = false;

    for (const b of bookingsList) {
      if (!b || !b.bookingId) continue;
      const key = this.getBaseBookingId(b.bookingId);
      const currentStage = this.getBookingStage(b);
      const lastNotifiedStage = Number(notifiedStages[key] || 0);

      if (currentStage > lastNotifiedStage) {
        notifiedStages[key] = currentStage;
        changed = true;
        const meta = this.getStageNotificationMeta(b, currentStage);
        if (meta) {
          this.saveBellNotification(meta.title, meta.body, key);
          await this.firePhoneStageNotification(b, meta, currentStage);
        }
      }
    }

    if (changed) {
      localStorage.setItem('selfcare_notified_booking_stages', JSON.stringify(notifiedStages));
    }
  },

  async firePhoneStageNotification(booking, meta, stage) {
    if (!meta || !('Notification' in window)) return;
    if (Notification.permission === 'default') {
      try { await Notification.requestPermission(); } catch (e) {}
    }
    if (Notification.permission !== 'granted') return;

    const baseId = this.getBaseBookingId(booking.bookingId);
    const tag = `selfcare-stage-${baseId}-s${stage}`;
    const targetUrl = stage === 5 ? 'reports.html' : `bookings.html?id=${encodeURIComponent(baseId)}`;

    try {
      const reg = await navigator.serviceWorker?.ready;
      if (reg && reg.showNotification) {
        await reg.showNotification(meta.title, {
          body: meta.body,
          icon: 'assets/images/logo.png',
          badge: 'assets/images/logo.png',
          tag,
          renotify: false,
          vibrate: [200, 100, 200],
          data: { bookingId: baseId, stage, url: targetUrl }
        });
      } else {
        const n = new Notification(meta.title, {
          body: meta.body,
          icon: 'assets/images/logo.png',
          tag
        });
        n.onclick = () => {
          window.focus();
          window.location.href = targetUrl;
        };
      }
    } catch (e) {}
  },

  isMembershipActive(patient = null) {
    if (this.isStaffSessionActive()) return false;

    try {
      if (patient) {
        if (typeof App !== 'undefined' && App.isVipActive) {
          return App.isVipActive(patient);
        }
        if (patient.isVip) return true;
        if (this.isActiveMembershipStatus(patient.membership)) {
          return !patient.expiryDate || new Date(patient.expiryDate) > new Date();
        }
        return false;
      }

      if (typeof App !== 'undefined' && App.isVipActive) {
        return App.isVipActive();
      }

      const activeMobile = localStorage.getItem('selfcare_active_user') || '';
      if (!activeMobile) return false;

      const rawMem = localStorage.getItem(`selfcare_membership_${activeMobile}`) || localStorage.getItem('selfcare_membership');
      if (rawMem) {
        const mem = JSON.parse(rawMem);
        const status = mem && (mem.status || mem.membership || mem.Membership);
        if (mem && (mem.isPrimaryVip === true || mem.isMember === true || this.isActiveMembershipStatus(status))) {
          const expStr = mem.expiryDate || mem.vipExpiry || mem.primaryExpiry || '';
          return !expStr || new Date(expStr) > new Date();
        }
      }

      const user = (typeof Auth !== 'undefined' && Auth.getUser) ? Auth.getUser() : null;
      if (user && (this.isActiveMembershipStatus(user.membership) || user.isMember)) return true;

      return localStorage.getItem('selfcare_is_vip_member') === 'true';
    } catch (e) {}
    return false;
  },

  parseDateClean(dateStr) {
    if (!dateStr) return new Date(0);
    if (dateStr instanceof Date) return dateStr;
    const s = String(dateStr).trim();
    if (s.includes('T')) {
      const d = new Date(s);
      if (!isNaN(d.getTime())) return d;
    }
    const cleanYmd = s.split('T')[0].split(' ')[0];
    const parts = cleanYmd.split('-');
    if (parts.length === 3) {
      return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    }
    const d2 = new Date(s);
    return isNaN(d2.getTime()) ? new Date(0) : d2;
  },

  parseSlotStartMinutes(timeSlotStr) {
    if (!timeSlotStr) return 0;
    const startPart = String(timeSlotStr).split(/[-–to]/i)[0].trim();
    const match = startPart.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    if (!match) return 0;

    let hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10);
    const ampm = match[3] ? match[3].toUpperCase() : '';

    if (ampm === 'PM' && hours < 12) hours += 12;
    if (ampm === 'AM' && hours === 12) hours = 0;

    return hours * 60 + minutes;
  },

  getBookingSortTimestamp(b) {
    const createdRaw = b.createdAt || b.bookedAt || b.timestamp || b.bookingTimestamp;
    if (createdRaw) {
      const cDate = new Date(createdRaw);
      if (!isNaN(cDate.getTime()) && cDate.getTime() > 0) {
        return cDate.getTime();
      }
    }

    const colDate = this.parseDateClean(b.collectionDate || b.bookingDate || b.date);
    const slotMins = this.parseSlotStartMinutes(b.timeSlot || b.slot || b.selectedSlot);
    return colDate.getTime() + (slotMins * 60 * 1000);
  },

  resolveCartTimeSlot(booking) {
    const slot = String(
      booking.timeSlot ||
      booking.slot ||
      booking.selectedSlot ||
      booking.appointmentSlot ||
      booking.collectionSlot ||
      ''
    ).trim();
    return slot || 'Scheduled Slot';
  },

  formatFriendlyDate(rawDate, includeYear = true) {
    if (!rawDate) return 'Today';
    try {
      const d = this.parseDateClean(rawDate);
      const now = new Date();

      const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const yest = new Date(now);
      yest.setDate(now.getDate() - 1);
      const yestStr = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;
      const tmrw = new Date(now);
      tmrw.setDate(now.getDate() + 1);
      const tmrwStr = `${tmrw.getFullYear()}-${String(tmrw.getMonth() + 1).padStart(2, '0')}-${String(tmrw.getDate()).padStart(2, '0')}`;
      const targetStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthName = months[d.getMonth()];
      const day = d.getDate();
      const year = d.getFullYear();

      if (targetStr === todayStr) return includeYear ? `Today, ${day} ${monthName} ${year}` : `Today, ${day} ${monthName}`;
      if (targetStr === yestStr) return includeYear ? `Yesterday, ${day} ${monthName} ${year}` : `Yesterday, ${day} ${monthName}`;
      if (targetStr === tmrwStr) return includeYear ? `Tomorrow, ${day} ${monthName} ${year}` : `Tomorrow, ${day} ${monthName}`;
      return includeYear ? `${day} ${monthName} ${year}` : `${day} ${monthName}`;
    } catch (e) {
      return String(rawDate).split('T')[0];
    }
  },

  isWithinAddTestsTimeWindow(booking) {
    if (!booking) return false;
    const stage = this.getBookingStage(booking);
    if (stage >= 5) return false;

    const collectionDate = booking.collectionDate;
    const timeSlot = this.resolveCartTimeSlot(booking);
    if (!collectionDate) return false;

    try {
      const slotDateObj = this.parseDateClean(collectionDate);
      let slotHour = 12;
      let slotMinute = 0;

      if (timeSlot && typeof timeSlot === 'string') {
        const parts = timeSlot.split(/[-–to]/i);
        const targetTimePart = (parts.length > 1 ? parts[1] : parts[0]).trim();
        const match = targetTimePart.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
        if (match) {
          let h = parseInt(match[1], 10);
          const m = parseInt(match[2], 10);
          const ampm = match[3] ? match[3].toUpperCase() : '';
          if (ampm === 'PM' && h < 12) h += 12;
          if (ampm === 'AM' && h === 12) h = 0;
          slotHour = h;
          slotMinute = m;
        }
      }

      slotDateObj.setHours(slotHour, slotMinute, 0, 0);
      const cutoffTimeMs = slotDateObj.getTime() + (this.ADD_TESTS_WINDOW_HOURS * 60 * 60 * 1000);
      return Date.now() <= cutoffTimeMs;
    } catch (e) {
      return false;
    }
  },

  normalizeAndExpandBookings(rawBookings, selfName, cleanMobile) {
    if (!Array.isArray(rawBookings)) return [];
    const isMock = (id) => ['SCDBOOK000214', 'SCDBOOK000198', 'SCDBOOK000185'].includes(String(id || '').toUpperCase());
    const normSelf = this.normalizeName(selfName);

    const bookingMap = new Map();
    rawBookings.forEach(b => {
      if (!b || !b.bookingId || isMock(b.bookingId)) return;
      if (cleanMobile) {
        const bPhone = String(b.patientPhone || b.customerPhone || b.mobile || b.phone || b.userPhone || '').replace(/\D/g, '').slice(-10);
        if (bPhone && bPhone !== cleanMobile) return;
      }

      const fullId = String(b.bookingId).split('__')[0].trim();
      const normalized = {
        ...b,
        bookingId: fullId,
        patientId: String(b.patientId || '').trim(),
        timeSlot: this.resolveCartTimeSlot(b),
        pickupOtp: b.pickupOtp || b.otp || ''
      };
      this.ensureBookingPickupOtp(normalized);

      const existing = bookingMap.get(fullId) || {};
      bookingMap.set(fullId, { ...existing, ...normalized });
    });

    const allIdsUpper = new Set(Array.from(bookingMap.keys()).map(k => String(k).toUpperCase()));
    const subParentBIds = new Set();
    allIdsUpper.forEach(bId => {
      if (/-\d+$/.test(bId)) subParentBIds.add(bId.replace(/-\d+$/, ''));
    });

    let baseList = Array.from(bookingMap.values());

    if (subParentBIds.size > 0) {
      baseList = baseList.filter(b => {
        const bIdUpper = String(b.bookingId || '').toUpperCase();
        if (!subParentBIds.has(bIdUpper)) return true;

        const childRows = baseList.filter(c => String(c.bookingId || '').toUpperCase().startsWith(bIdUpper + '-'));
        const childNames = new Set(childRows.map(c => this.normalizeName(c.patientName)).filter(Boolean));
        const items = this.parseItemsArray(b.items);
        const itemNames = new Set(items.map(it => this.normalizeName(it.patientName)).filter(Boolean));

        const hasUncoveredMember = Array.from(itemNames).some(n => n && n !== normSelf && !childNames.has(n));
        return hasUncoveredMember;
      });
    }

    const expanded = [];
    const seenKeys = new Set();

    baseList.forEach(b => {
      const bIdUpper = String(b.bookingId || '').toUpperCase();
      const hasSplitChildren = baseList.some(c =>
        c.bookingId !== b.bookingId && String(c.bookingId || '').toUpperCase().startsWith(bIdUpper + '-')
      );

      const items = this.parseItemsArray(b.items);
      const memberGroups = new Map();

      items.forEach(it => {
        const rawName = String(it.patientName || '').trim();
        const norm = this.normalizeName(rawName);
        const idLower = this.normalizeId(it.patientId);
        const isItemSelf = !norm || idLower === 'self' || idLower === 'patient_self' || norm === normSelf;
        const groupKey = isItemSelf ? '__self__' : (norm || idLower);

        if (!memberGroups.has(groupKey)) {
          memberGroups.set(groupKey, {
            patientId: isItemSelf ? 'self' : (it.patientId || `fam_${norm.replace(/\s+/g, '_')}`),
            patientName: isItemSelf ? (b.patientName || selfName) : rawName,
            relation: isItemSelf ? (b.relation || 'Self') : (it.relation || 'Family'),
            items: []
          });
        }
        memberGroups.get(groupKey).items.push(it);
      });

      const primaryKey = `${b.bookingId}__primary`;
      if (!seenKeys.has(primaryKey)) {
        seenKeys.add(primaryKey);
        expanded.push(b);
      }

      if (!hasSplitChildren && memberGroups.size > 1) {
        memberGroups.forEach((grp, gKey) => {
          if (gKey === '__self__') return;
          if (this.normalizeName(grp.patientName) === this.normalizeName(b.patientName)) return;

          const virtualId = `${b.bookingId}__${encodeURIComponent(gKey)}`;
          if (seenKeys.has(virtualId)) return;
          seenKeys.add(virtualId);

          const memberGross = grp.items.reduce((sum, it) =>
            sum + Number(it.originalPrice || it.price || it.OfferPrice || 0), 0
          );

          expanded.push({
            ...b,
            bookingId: virtualId,
            _parentBookingId: b.bookingId,
            _isVirtualMemberSplit: true,
            patientId: grp.patientId,
            patientName: grp.patientName,
            relation: grp.relation,
            items: grp.items,
            finalAmount: memberGross > 0 ? memberGross : b.finalAmount,
            vipDiscount: 0,
            referralDiscount: 0,
            doorstepCharge: 0
          });
        });
      }
    });

    expanded.sort((a, b) => {
      const diff = this.getBookingSortTimestamp(b) - this.getBookingSortTimestamp(a);
      if (diff !== 0) return diff;
      return String(b.bookingId || '').localeCompare(String(a.bookingId || ''));
    });

    return expanded;
  },

  loadPatientsAndBookings(overrideBookings = null) {
    const snap = this.loadProfileSnapshot();
    let selfName = 'Customer (Self)';
    let currentMobile = '';
    let selfMembership = 'Regular';
    let selfExpiry = null;

    const storedUser = (typeof Auth !== 'undefined' && Auth.getUser && Auth.getUser()) || snap?.currentUser || null;
    if (storedUser) {
      const sal = String(storedUser.salutation || storedUser.Salutation || '').trim();
      const rawN = String(storedUser.name || storedUser.Name || '').trim();
      if (rawN) selfName = (sal && !rawN.toLowerCase().startsWith(sal.toLowerCase())) ? `${sal} ${rawN}` : rawN;
      currentMobile = storedUser.mobile || storedUser.phone || '';
      selfMembership = storedUser.membership || 'Regular';
      selfExpiry = storedUser.vipExpiry || storedUser.membershipExpiry || null;
    }

    if (!currentMobile && !this.isStaffSessionActive()) {
      currentMobile = localStorage.getItem('selfcare_active_user') || '';
    }

    const cleanMobile = currentMobile ? String(currentMobile).replace(/\D/g, '').slice(-10) : '';

    if ((!selfName || selfName === 'Customer (Self)' || !selfMembership || selfMembership === 'Regular') && !this.isStaffSessionActive()) {
      const profileKeys = [
        cleanMobile ? `selfcare_profile_${cleanMobile}` : null,
        'selfcare_customer_profile',
        'selfcare_permanent_user'
      ].filter(Boolean);
      for (const k of profileKeys) {
        try {
          const raw = localStorage.getItem(k);
          if (!raw) continue;
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            const sal = String(parsed.salutation || parsed.Salutation || '').trim();
            const rawN = String(parsed.name || parsed.FullName || parsed.Name || '').trim();
            if (rawN) selfName = (sal && !rawN.toLowerCase().startsWith(sal.toLowerCase())) ? `${sal} ${rawN}` : rawN;
            if (parsed.membership || parsed.Membership) selfMembership = parsed.membership || parsed.Membership;
            if (parsed.vipExpiry || parsed.membershipExpiry) selfExpiry = parsed.vipExpiry || parsed.membershipExpiry;
            if (selfName && selfName !== 'Customer (Self)') break;
          }
        } catch (e) {}
      }
    }

    let familyMembers = [];
    if (this.backendFamilySynced) {
      familyMembers = Array.isArray(this.backendFamilyRoster) ? this.backendFamilyRoster : [];
    } else if (!this.isStaffSessionActive()) {
      try {
        const famStored = (cleanMobile && localStorage.getItem(`selfcare_family_${cleanMobile}`))
          || localStorage.getItem('selfcare_family_members');
        if (famStored) {
          const parsedFam = JSON.parse(famStored);
          if (Array.isArray(parsedFam)) familyMembers = parsedFam;
        } else if (Array.isArray(snap?.familyMembers)) {
          familyMembers = snap.familyMembers;
        }
      } catch (e) {}
    }

    let rawBookings = [];
    if (Array.isArray(overrideBookings)) {
      rawBookings = overrideBookings;
    } else if (!this.isStaffSessionActive()) {
      const mergedMap = new Map();
      const storageKeys = [
        cleanMobile ? `selfcare_bookings_${cleanMobile}` : null,
        'selfcare_recent_bookings'
      ].filter(Boolean);

      storageKeys.forEach(key => {
        try {
          const raw = localStorage.getItem(key);
          if (!raw) return;
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            parsed.forEach(b => {
              if (!b || !b.bookingId) return;
              const fullId = String(b.bookingId).split('__')[0].trim();
              const existing = mergedMap.get(fullId) || {};
              mergedMap.set(fullId, { ...existing, ...b, bookingId: fullId });
            });
          }
        } catch (e) {}
      });
      rawBookings = Array.from(mergedMap.values());
    }

    const savedBookings = this.normalizeAndExpandBookings(rawBookings, selfName, cleanMobile);

    const isPrimaryVip = this.isMembershipActive();
    const patientMap = new Map();
    const normalizedSelfName = this.normalizeName(selfName);

    patientMap.set('self', {
      id: 'self',
      name: selfName,
      relation: 'Self',
      membership: isPrimaryVip ? 'Membership' : selfMembership,
      expiryDate: selfExpiry,
      isVip: isPrimaryVip,
      isSelf: true
    });

    const isSelfIdentifier = (id, name, relation) => {
      const sId = this.normalizeId(id);
      const sName = this.normalizeName(name);
      const sRel = String(relation || '').trim().toLowerCase();
      if (sId === 'self' || sId === 'patient_self') return true;
      if (cleanMobile && (sId === cleanMobile || sId === `scd_${cleanMobile}`)) return true;
      if (sRel === 'self') return true;
      if (sName && (sName === normalizedSelfName || sName === 'customer (self)')) return true;
      return false;
    };

    familyMembers.forEach((fm, idx) => {
      if (!fm) return;
      if (isSelfIdentifier(fm.id || fm.MemberID, fm.name || fm.Name, fm.relation || fm.Relation)) return;
      const key = this.normalizeName(fm.name || fm.Name) || this.normalizeId(fm.id || fm.MemberID) || `fam_${idx}`;
      const isFamVip = !this.isStaffSessionActive()
        && this.isActiveMembershipStatus(fm.membership || fm.Membership)
        && (!fm.expiryDate || new Date(fm.expiryDate) > new Date());
      const sal = String(fm.salutation || fm.Salutation || '').trim();
      const rawN = String(fm.name || fm.Name || `Member ${idx + 1}`).trim();
      const dispName = (sal && !rawN.toLowerCase().startsWith(sal.toLowerCase())) ? `${sal} ${rawN}` : rawN;
      if (!patientMap.has(key)) {
        patientMap.set(key, {
          id: String(fm.id || fm.MemberID || key).trim(),
          name: dispName,
          relation: fm.relation || fm.Relation || 'Family',
          membership: fm.membership || fm.Membership || 'Regular',
          expiryDate: fm.expiryDate || null,
          isVip: Boolean(isFamVip),
          isSelf: false
        });
      }
    });

    savedBookings.forEach(b => {
      const pName = b.patientName || selfName;
      const pId = String(b.patientId || pName).trim();
      const pRel = b.relation || 'Member';
      if (isSelfIdentifier(pId, pName, pRel)) return;
      const key = this.normalizeName(pName);
      if (key && !patientMap.has(key)) {
        patientMap.set(key, {
          id: pId,
          name: pName,
          relation: pRel,
          membership: 'Regular',
          isVip: false,
          isSelf: false
        });
      }
    });

    this.patientsList = Array.from(patientMap.values());
    this.allBookings = savedBookings;

    this.checkAndDispatchStageNotifications(this.allBookings);
  },

  async syncLiveCloudBookings(isBackgroundPoll = false) {
    if (this._syncing || this.isStaffSessionActive() || !navigator.onLine || typeof Api === 'undefined') return;
    this._syncing = true;

    try {
      if (typeof Auth !== 'undefined' && typeof Auth.checkSession === 'function') {
        await Auth.checkSession().catch(() => null);
      }

      const user = (typeof Auth !== 'undefined' && Auth.getUser) ? Auth.getUser() : null;
      const mobile = user ? (user.mobile || user.phone) : (localStorage.getItem('selfcare_active_user') || null);
      const cleanMobile = mobile ? String(mobile).replace(/\D/g, '').slice(-10) : '';
      const userId = String(user?.userId || (cleanMobile ? `SCD_${cleanMobile}` : '')).trim();
      if (!cleanMobile && !userId) return;

      let famList = null;
      let rawList = null;
      let profObj = user || null;

      if (typeof Api.getReportsBootstrap === 'function') {
        const bootRaw = await Api.getReportsBootstrap({
          userId,
          primaryUserId: userId,
          mobile: cleanMobile,
          primaryMobile: cleanMobile,
          patientPhone: cleanMobile
        }, !isBackgroundPoll).catch(() => null);
        const boot = this.unwrapResponse(bootRaw);
        if (boot && typeof boot === 'object') {
          if (boot.profile && typeof boot.profile === 'object') profObj = boot.profile;
          if (Array.isArray(boot.familyMembers)) famList = boot.familyMembers;
          if (Array.isArray(boot.bookings)) rawList = boot.bookings;
        }
      }

      if (Array.isArray(famList)) {
        this.backendFamilySynced = true;
        this.backendFamilyRoster = famList;
        if (cleanMobile) {
          localStorage.setItem(`selfcare_family_${cleanMobile}`, JSON.stringify(famList));
          localStorage.setItem('selfcare_family_members', JSON.stringify(famList));
        }
      }

      if (!Array.isArray(rawList) && cleanMobile) {
        let liveBookings = null;
        if (typeof Api.getBookingsByPatient === 'function') {
          liveBookings = await Api.getBookingsByPatient(cleanMobile).catch(() => null);
        } else if (typeof Api.request === 'function') {
          liveBookings = await Api.request('getBookingsByPatient', { patientPhone: cleanMobile }, !isBackgroundPoll).catch(() => null);
        }
        const payload = this.unwrapResponse(liveBookings);
        rawList = Array.isArray(payload)
          ? payload
          : (payload?.bookings || payload?.data?.bookings || payload?.data || null);
      }

      if (Array.isArray(rawList)) {
        const seenBase = new Map();
        rawList.forEach(b => {
          if (!b || !b.bookingId) return;
          const fullId = String(b.bookingId).split('__')[0].trim();
          seenBase.set(fullId, { ...(seenBase.get(fullId) || {}), ...b, bookingId: fullId });
        });
        const dedupedBase = Array.from(seenBase.values());

        if (cleanMobile) {
          localStorage.setItem(`selfcare_bookings_${cleanMobile}`, JSON.stringify(dedupedBase));
          localStorage.setItem('selfcare_recent_bookings', JSON.stringify(dedupedBase));
        }
        this.saveBookingsSnapshot(dedupedBase, famList, profObj);

        this.loadPatientsAndBookings(dedupedBase);
        this.renderPatientChips();

        if (isBackgroundPoll && this.currentActiveBooking) {
          const updatedCurrent = this.allBookings.find(b => b.bookingId === this.currentActiveBooking.bookingId);
          if (updatedCurrent) this.renderBookingDetails(updatedCurrent);
        } else {
          await this.autoSelectInitialPatientOrUrlTarget();
        }
      }
    } catch (err) {
      console.warn('[Bookings] Live cloud sync notice:', err);
    } finally {
      this._syncing = false;
    }
  },

  renderPatientChips() {
    const container = document.getElementById('patient-chips-list');
    if (!container) return;

    if (!this.patientsList || this.patientsList.length === 0) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = this.patientsList.map((p, idx) => {
      const showCrown = this.isMembershipActive(p);
      const cleanDisplay = p.name.replace(/^(mr|mrs|ms|miss|dr|smt|shri)\.?\s+/i, '').trim();
      const initial = (cleanDisplay || 'U').charAt(0).toUpperCase();

      return `
        <div class="patient-chip ${idx === this.selectedPatientIndex ? 'active' : ''}" 
             id="chip-${idx}" 
             onclick="BookingsPage.selectPatientByIndex(${idx})">
          <div class="chip-avatar" style="position: relative;">
            ${initial}
            ${showCrown ? '<span class="crown-avatar-badge" style="position:absolute; top:-7px; right:-7px; font-size:13px; filter:drop-shadow(0 1px 2px rgba(245,158,11,0.6));" title="Active Care VIP">👑</span>' : ''}
          </div>
          <div class="chip-info">
            <span class="chip-name">
              ${this.safeEscape(p.name)}
              ${showCrown ? '<span class="vip-crown-badge" style="margin-left:4px; font-size:13px;" title="Care VIP">👑</span>' : ''}
            </span>
            <span class="chip-relation">
              ${showCrown ? '⭐ VIP Member' : this.safeEscape(p.relation)}
            </span>
          </div>
        </div>
      `;
    }).join('');
  },

  async autoSelectInitialPatientOrUrlTarget() {
    const urlParams = new URLSearchParams(window.location.search);
    const targetBookingId = urlParams.get('id') || urlParams.get('bookingId');
    const targetPatient = urlParams.get('patient');

    if (targetBookingId) {
      const cleanBId = this.getBaseBookingId(targetBookingId).toUpperCase();
      let match = this.allBookings.find(b => this.getBaseBookingId(b.bookingId).toUpperCase() === cleanBId);

      if (!match && navigator.onLine && typeof Api !== 'undefined' && typeof Api.getBookingDetails === 'function') {
        try {
          const fetched = await Api.getBookingDetails(cleanBId);
          if (fetched && fetched.bookingId) {
            this.ensureBookingPickupOtp(fetched);
            match = fetched;
            this.loadPatientsAndBookings([fetched, ...this.allBookings]);
            this.renderPatientChips();
          }
        } catch (e) {}
      }

      if (match) {
        const matchNormName = this.normalizeName(match.patientName);
        const matchPid = this.normalizeId(match.patientId);
        const pIdx = this.patientsList.findIndex(p =>
          (matchPid && this.normalizeId(p.id) === matchPid) ||
          this.normalizeName(p.name) === matchNormName
        );
        this.selectPatientByIndex(pIdx >= 0 ? pIdx : 0, match.bookingId);
        return;
      }
    }

    if (targetPatient) {
      const normTarget = this.normalizeName(targetPatient);
      const pIdx = this.patientsList.findIndex(p => this.normalizeName(p.name).includes(normTarget));
      if (pIdx >= 0) {
        this.selectPatientByIndex(pIdx);
        return;
      }
    }

    if (this.allBookings.length > 0) {
      const latestBooking = this.allBookings[0];
      const latestNormName = this.normalizeName(latestBooking.patientName);
      const latestPid = this.normalizeId(latestBooking.patientId);
      const latestPIdx = this.patientsList.findIndex(p =>
        (latestPid && this.normalizeId(p.id) === latestPid) ||
        (latestNormName && this.normalizeName(p.name) === latestNormName)
      );
      if (latestPIdx >= 0) {
        this.selectPatientByIndex(latestPIdx, latestBooking.bookingId);
        return;
      }
    }

    this.selectPatientByIndex(0);
  },

  getBookingsForPatient(patient) {
    if (!patient) return [];
    const pId = this.normalizeId(patient.id);
    const pName = this.normalizeName(patient.name);
    const isSelf = pId === 'self' || patient.isSelf || pId === 'patient_self' || pName.includes('self');

    const filtered = this.allBookings.filter(b => {
      const bPatientId = this.normalizeId(b.patientId);
      const bPatientName = this.normalizeName(b.patientName);
      const bId = String(this.getBaseBookingId(b.bookingId) || '').trim().toLowerCase();
      const isSubBooking = /-\d+$/.test(bId);

      if (!isSelf && bPatientId && pId && bPatientId === pId) return true;

      if (isSelf) {
        if (bPatientId.startsWith('fam_')) return false;
        if (isSubBooking && !bId.endsWith('-1')) return false;
        if (bPatientId === 'self' || bPatientId === 'patient_self' || (bPatientName && bPatientName === pName) || (isSubBooking && bId.endsWith('-1'))) {
          return true;
        }
      } else {
        if (bPatientId === 'self' || bPatientId === 'patient_self') return false;
        if (bPatientName && pName && (bPatientName === pName || bPatientName.includes(pName) || pName.includes(bPatientName))) {
          return true;
        }
      }

      const items = this.parseItemsArray(b.items);
      if (items.length > 0) {
        return items.some(it => {
          const itId = this.normalizeId(it.patientId);
          const itName = this.normalizeName(it.patientName);
          if (isSelf) {
            if (itId.startsWith('fam_')) return false;
            return itId === 'self' || itId === 'patient_self' || (itName && itName === pName);
          }
          if (itId === 'self' || itId === 'patient_self') return false;
          return (itId && pId && itId === pId) || (itName && pName && (itName === pName || itName.includes(pName) || pName.includes(itName)));
        });
      }

      return false;
    });

    return filtered.sort((a, b) => {
      const diff = this.getBookingSortTimestamp(b) - this.getBookingSortTimestamp(a);
      if (diff !== 0) return diff;
      return String(b.bookingId || '').localeCompare(String(a.bookingId || ''));
    });
  },

  getPatientItemsForBooking(booking) {
    if (!booking) return [];
    const items = this.parseItemsArray(booking.items);
    if (items.length === 0) return [];

    const activePatient = this.patientsList[this.selectedPatientIndex] || this.patientsList[0];
    const pId = this.normalizeId(activePatient?.id);
    const pName = this.normalizeName(activePatient?.name || '');
    const isSelf = pId === 'self' || activePatient?.isSelf || pName.includes('self');

    const hasTaggedItems = items.some(it => it.patientId || it.patientName);
    if (hasTaggedItems) {
      const matched = items.filter(it => {
        const itId = this.normalizeId(it.patientId);
        const itName = this.normalizeName(it.patientName);
        if (itId && itId === pId) return true;
        if (itName && pName && (itName === pName || pName.includes(itName) || itName.includes(pName))) return true;
        if (isSelf && (itId === 'self' || itId === 'patient_self' || itId === '')) return true;
        return false;
      });
      if (matched.length > 0) return matched;
    }

    return items;
  },

  selectPatientByIndex(idx, preferredBookingId = null) {
    const patient = this.patientsList[idx];
    if (!patient) return;

    this.selectedPatientIndex = idx;
    this.selectedPatientId = patient.id;

    document.querySelectorAll('.patient-chip').forEach((chip, i) => {
      chip.classList.toggle('active', i === idx);
    });

    const patientBookings = this.getBookingsForPatient(patient);
    const activeView = document.getElementById('active-track-view');
    const emptyView = document.getElementById('patient-empty-state');
    const subnav = document.getElementById('patient-bookings-subnav');

    if (patientBookings.length === 0) {
      if (activeView) activeView.style.display = 'none';
      if (subnav) subnav.style.display = 'none';
      if (emptyView) {
        emptyView.style.display = 'flex';
        const titleEl = document.getElementById('empty-patient-title');
        const descEl = document.getElementById('empty-patient-desc');
        if (titleEl) titleEl.textContent = `No Bookings for ${patient.name}`;
        if (descEl) descEl.textContent = `There are no scheduled tests for ${patient.name} (${patient.relation}) currently.`;
      }
      return;
    }

    if (emptyView) emptyView.style.display = 'none';
    if (activeView) activeView.style.display = 'block';

    const selectedBId = preferredBookingId || patientBookings[0].bookingId;

    if (patientBookings.length > 1) {
      if (subnav) {
        subnav.style.display = 'flex';
        subnav.innerHTML = patientBookings.map((b, bIdx) => {
          const friendlyDate = this.formatFriendlyDate(b.collectionDate, false);
          const slotLabel = this.resolveCartTimeSlot(b);
          const isSelected = b.bookingId === selectedBId;
          const latestTag = bIdx === 0 ? '🆕 ' : '';
          const displayId = b._displayBookingId || this.getBaseBookingId(b.bookingId);
          return `
            <button type="button" class="booking-subtab ${isSelected ? 'active' : ''}" 
                    data-booking-id="${this.safeEscape(b.bookingId)}"
                    onclick="BookingsPage.selectSpecificBooking('${this.safeEscape(b.bookingId)}')">
              ${latestTag}${this.safeEscape(displayId)} • ${friendlyDate} (${this.safeEscape(slotLabel)})
            </button>
          `;
        }).join('');
      }
    } else if (subnav) {
      subnav.style.display = 'none';
    }

    const activeBooking = patientBookings.find(b => b.bookingId === selectedBId) || patientBookings[0];
    this.renderBookingDetails(activeBooking);
  },

  selectSpecificBooking(bookingId) {
    const booking = this.allBookings.find(b => b.bookingId === bookingId);
    if (!booking) return;

    document.querySelectorAll('.booking-subtab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.bookingId === bookingId);
    });

    this.renderBookingDetails(booking);
  },

  getBookingStage(booking) {
    if (!booking) return 1;
    const bStatus = String(booking.bookingStatus || '').toUpperCase();
    const rStatus = String(booking.reportStatus || '').toUpperCase();
    const tStatus = String(booking.techStatus || '').toUpperCase();

    if (this.hasBrandedReportUploaded(booking) || bStatus.includes('REPORT_READY') || rStatus === 'VERIFIED' || rStatus.includes('READY')) {
      return 5;
    }
    if (this.isSampleCollectionCompleted(booking)) return 4;
    if (
      this.getActiveAcceptedTechnician(booking) ||
      bStatus.includes('ASSIGNED') ||
      bStatus.includes('ACCEPTED') ||
      bStatus.includes('ON_THE_WAY') ||
      bStatus.includes('ARRIVED') ||
      tStatus.includes('ASSIGNED') ||
      tStatus.includes('ACCEPTED')
    ) {
      return 2;
    }
    return 1;
  },

  renderBookingDetails(booking) {
    this.currentActiveBooking = booking;
    const pickupOtp = this.ensureBookingPickupOtp(booking);
    const displayBookingId = booking._displayBookingId || this.getBaseBookingId(booking.bookingId);

    const idEl = document.getElementById('disp-booking-id');
    const modeEl = document.getElementById('disp-collection-mode');
    const patientEl = document.getElementById('disp-patient-name');
    const slotEl = document.getElementById('disp-time-slot');
    const paymentEl = document.getElementById('disp-payment-status');
    const amtEl = document.getElementById('disp-amount-val');
    const otpBoxEl = document.getElementById('disp-pickup-otp-box');
    const otpValEl = document.getElementById('disp-pickup-otp-val');

    const isLab = booking.collectionType === 'lab' || String(booking.address || '').includes('Direct Lab');
    const isCaptainDirect = this.isDirectCaptainBooking(booking);
    const activePatient = this.patientsList[this.selectedPatientIndex] || this.patientsList[0];
    const isVip = this.isMembershipActive(activePatient);

    if (idEl) idEl.textContent = displayBookingId;
    if (modeEl) {
      modeEl.textContent = isLab ? '🔬 Lab Walk-in' : '🏠 Home Pickup';
      modeEl.className = `meta-mode-badge ${isLab ? 'lab-mode' : 'home-mode'}`;
    }

    if (otpBoxEl && otpValEl) {
      if (!isLab && !isCaptainDirect && pickupOtp) {
        otpBoxEl.style.display = 'flex';
        otpValEl.textContent = pickupOtp;
      } else {
        otpBoxEl.style.display = 'none';
      }
    }

    const tech = this.getActiveAcceptedTechnician(booking);
    const phlebCard = document.getElementById('disp-phlebotomist-card');
    if (phlebCard) {
      if (!isLab && tech && tech.name) {
        phlebCard.style.display = 'flex';
        const nameEl = document.getElementById('disp-phleb-name');
        const phoneEl = document.getElementById('disp-phleb-phone');
        const callBtn = document.getElementById('disp-phleb-call-btn');
        if (nameEl) nameEl.textContent = tech.name;
        if (phoneEl) phoneEl.textContent = tech.phone || 'Contact available soon';
        if (callBtn) {
          const cleanPhone = tech.phone.replace(/[^\d+]/g, '');
          if (cleanPhone) {
            callBtn.href = `tel:${cleanPhone}`;
            callBtn.style.display = 'inline-flex';
          } else {
            callBtn.style.display = 'none';
          }
        }
      } else {
        phlebCard.style.display = 'none';
      }
    }

    if (patientEl && activePatient) {
      patientEl.innerHTML = `${this.safeEscape(activePatient.name)} ${isVip ? '<span title="VIP Member" style="color:#F59E0B; margin-left:3px;">👑</span>' : ''} (${this.safeEscape(activePatient.relation || 'Self')})`;
    }

    if (slotEl) {
      const friendlyDate = this.formatFriendlyDate(booking.collectionDate, true);
      const exactCartSlot = this.resolveCartTimeSlot(booking);
      slotEl.textContent = `${friendlyDate} • ${exactCartSlot}`;
    }

    if (paymentEl) {
      const payStatus = String(booking.paymentStatus || '').toUpperCase();
      const payMode = String(booking.paymentMode || '').toUpperCase();

      if (payStatus.includes('SUCCESS') || payMode.includes('RAZORPAY') || payMode.includes('ONLINE')) {
        paymentEl.textContent = '✅ Paid Online (Razorpay)';
        paymentEl.style.color = '#059669';
      } else if (payStatus === 'PAID_AT_LAB' || payMode === 'CASH_LAB_COUNTER') {
        paymentEl.textContent = '✅ Paid at Lab Counter';
        paymentEl.style.color = '#059669';
      } else if (payMode.includes('UPI')) {
        paymentEl.textContent = '⚡ UPI QR on Collection';
        paymentEl.style.color = '#D97706';
      } else {
        paymentEl.textContent = '💵 Cash on Visit';
        paymentEl.style.color = '#D97706';
      }
    }

    const patientItems = this.getPatientItemsForBooking(booking);
    const patientGrossSum = patientItems.reduce((acc, it) => acc + Number(it.originalPrice || it.price || it.OfferPrice || 0), 0);
    const rawFinal = (booking.finalAmount !== undefined && booking.finalAmount !== null) ? booking.finalAmount :
                     ((booking.FinalAmount !== undefined && booking.FinalAmount !== null) ? booking.FinalAmount :
                     ((booking.amount !== undefined && booking.amount !== null) ? booking.amount : null));

    const vipDiscount = Number(booking.vipDiscount || booking.VIPDiscount || 0);
    const referralDiscount = Number(booking.referralDiscount || booking.CouponDiscount || booking.couponDiscount || 0);
    const doorstepCharge = Number(booking.doorstepCharge || booking.DoorstepCharge || 0);

    const calculatedPayable = Math.max(0, patientGrossSum - vipDiscount - referralDiscount + doorstepCharge);
    const currentBookingAmount = Number(rawFinal !== null ? rawFinal : calculatedPayable);

    const bId = String(displayBookingId || '');
    const isSub = /-\d+$/.test(bId);
    let orderGrandTotal = currentBookingAmount;
    let hasSiblings = false;

    if (isSub) {
      const basePrefix = bId.replace(/-\d+$/, '');
      const siblings = this.allBookings.filter(b =>
        !b._isVirtualMemberSplit && this.getBaseBookingId(b.bookingId).startsWith(basePrefix + '-')
      );
      if (siblings.length > 1) {
        hasSiblings = true;
        orderGrandTotal = siblings.reduce((sum, b) => {
          const sFinal = b.finalAmount !== undefined ? b.finalAmount : (b.FinalAmount !== undefined ? b.FinalAmount : b.amount);
          return sum + Number(sFinal || 0);
        }, 0);
      }
    }

    if (amtEl) {
      const amtBlock = amtEl.parentElement;
      const amtLabel = amtBlock ? amtBlock.querySelector('span') : null;

      if (hasSiblings) {
        if (amtLabel) amtLabel.textContent = '💰 Patient Share:';
        amtEl.innerHTML = `
          <span style="color:#078866; font-size:14.5px; font-weight:900;">${this.safeFormatCurrency(currentBookingAmount)}</span>
          <span style="display:block; font-size:9.5px; font-weight:600; color:#536E66; margin-top:2px;">(Order Total: ${this.safeFormatCurrency(orderGrandTotal)})</span>
        `;
      } else {
        if (amtLabel) amtLabel.textContent = '💰 Total Paid:';
        amtEl.innerHTML = `<span style="color:#078866; font-size:14.5px; font-weight:900;">${this.safeFormatCurrency(currentBookingAmount)}</span>`;
      }
    }

    const stage = this.getBookingStage(booking);
    const reportCta = document.getElementById('disp-report-ready-cta');
    if (reportCta) reportCta.style.display = stage === 5 ? 'block' : 'none';

    this.renderAddTestsCenterBanner(booking);
    this.renderTimelineStepper(booking, stage, tech);
    this.renderBookedTests(booking, currentBookingAmount, orderGrandTotal, hasSiblings);
  },

  renderAddTestsCenterBanner(booking) {
    const bannerBox = document.getElementById('disp-add-tests-box');
    if (!bannerBox) return;

    if (this.isWithinAddTestsTimeWindow(booking)) {
      bannerBox.style.display = 'block';
      bannerBox.innerHTML = `
        <div class="add-tests-center-banner glass-card animate-fade">
          <div class="add-tests-banner-left">
            <strong><span>➕</span> Want to add more tests to this visit?</strong>
            <span>100% Free Doorstep Collection Fee (Clubbed Visit)</span>
          </div>
          <button type="button" class="add-tests-banner-btn" onclick="BookingsPage.goToAddTests('${this.safeEscape(booking.bookingId)}')">
            <span>➕</span> Add Tests
          </button>
        </div>
      `;
    } else {
      bannerBox.style.display = 'none';
      bannerBox.innerHTML = '';
    }
  },

  renderTimelineStepper(booking, stage = null, tech = null) {
    const container = document.getElementById('tracking-stepper-list');
    if (!container) return;

    const isLab = booking.collectionType === 'lab' || String(booking.address || '').includes('Direct Lab');
    const resolvedStage = stage !== null ? stage : this.getBookingStage(booking);
    const resolvedTech = tech !== null ? tech : this.getActiveAcceptedTechnician(booking);
    const exactSlot = this.resolveCartTimeSlot(booking);
    const requiresPP = this.bookingHasPPTest(booking);
    const photoDone = this.isSampleCollectionCompleted(booking);

    const techLabel = resolvedTech
      ? `${resolvedTech.name}${resolvedTech.phone ? ` (${resolvedTech.phone})` : ''}`
      : 'Waiting for technician to accept pickup';

    const homeSteps = [
      { num: 1, title: 'Order Confirmed', desc: `Doorstep pickup confirmed for ${exactSlot}.`, time: 'Booking Confirmed' },
      { num: 2, title: 'Phlebotomist Assigned', desc: techLabel, time: resolvedTech ? (resolvedStage > 2 ? 'Completed' : 'Accepted') : 'Assigning...' },
      { num: 3, title: 'Doorstep Sample Collection', desc: requiresPP ? `Completed after fasting + PP sample collection. OTP: ${booking.pickupOtp || '****'}` : `Completed after sample collection. OTP: ${booking.pickupOtp || '****'}`, time: photoDone ? 'Collected' : 'Pending Photo' },
      { num: 4, title: 'Cold-Chain Transport to Lab', desc: 'Auto-completed after doorstep sample collection.', time: photoDone ? (resolvedStage >= 5 ? 'Completed' : 'In Transit / Lab') : 'Waiting' },
      { num: 5, title: 'Certified Branded Report Ready', desc: 'Shown once branded PDF is uploaded in Reports tab.', time: resolvedStage === 5 ? 'Report Ready' : 'Processing' }
    ];

    const labSteps = [
      { num: 1, title: 'Appointment Confirmed', desc: `Lab appointment slot (${exactSlot}) confirmed in lab queue.`, time: 'Confirmed' },
      { num: 2, title: 'Arrive at Diagnostic Center', desc: 'Please visit lab counter at your scheduled time slot.', time: resolvedStage === 2 ? 'Next Action' : (resolvedStage > 2 ? 'Done' : 'Pending') },
      { num: 3, title: 'Sample Collection at Lab', desc: 'Certified phlebotomist will draw blood / urine sample.', time: photoDone ? 'Collected' : 'Pending' },
      { num: 4, title: 'Clinical Barcoded Testing', desc: 'Sample undergoing certified NABL quality analyzer tests.', time: photoDone ? (resolvedStage >= 5 ? 'Completed' : 'In Testing') : 'Pending' },
      { num: 5, title: 'Certified Branded Report Ready', desc: 'Official branded PDF available in Reports tab.', time: resolvedStage === 5 ? 'Ready' : 'Within 6-12 Hrs' }
    ];

    const steps = isLab ? labSteps : homeSteps;

    container.innerHTML = steps.map(s => {
      let statusClass = 'pending';
      let icon = '○';
      if (s.num < resolvedStage || (s.num === 4 && photoDone && resolvedStage >= 4)) {
        statusClass = 'completed';
        icon = '✓';
      } else if (s.num === resolvedStage) {
        statusClass = 'active';
        icon = '●';
      }

      return `
        <div class="step-item ${statusClass}">
          <div class="step-node">${icon}</div>
          <div class="step-content">
            <strong>${this.safeEscape(s.title)}</strong>
            <p>${this.safeEscape(s.desc)}</p>
            <span class="step-time-badge">${this.safeEscape(s.time)}</span>
          </div>
        </div>
      `;
    }).join('');
  },

  renderBookedTests(booking, currentBookingAmount, orderGrandTotal, hasSiblings) {
    const container = document.getElementById('disp-tests-list');
    if (!container) return;

    const items = this.getPatientItemsForBooking(booking);
    const activePatient = this.patientsList[this.selectedPatientIndex] || this.patientsList[0];
    const isLab = booking.collectionType === 'lab' || String(booking.address || '').includes('Direct Lab');

    const doorstepCharge = Number(booking.doorstepCharge || booking.DoorstepCharge || 0);
    const vipDiscount = Number(booking.vipDiscount || booking.VIPDiscount || 0);
    const referralDiscount = Number(booking.referralDiscount || booking.CouponDiscount || booking.couponDiscount || 0);

    let html = items.map(item => `
      <div class="test-summary-row" style="display:flex; justify-content:space-between; align-items:center; padding:10px 0; border-bottom:1px solid #f1f5f9;">
        <div style="display:flex; flex-direction:column; gap:2px;">
          <span style="font-size:12.5px; font-weight:700; color:#10231E;">🧪 ${this.safeEscape(item.name || item.TestName || 'Diagnostic Checkup')}</span>
          <span style="font-size:10px; color:#078866; font-weight:800; background:rgba(7,136,102,0.08); padding:2px 6px; border-radius:4px; width:fit-content;">
            👤 For: ${this.safeEscape(activePatient?.name || booking.patientName || 'Self')}
          </span>
        </div>
        <strong style="color:#1E293B; font-size:13px;">${this.safeFormatCurrency(item.originalPrice || item.price || item.OfferPrice || 0)}</strong>
      </div>
    `).join('');

    if (vipDiscount > 0) {
      html += `<div class="test-summary-row" style="display:flex; justify-content:space-between; align-items:center; padding:8px 10px; background:#FEF3C7; border-radius:8px; margin-top:6px;"><span style="font-size:11.5px; font-weight:800; color:#92400E;">👑 VIP 10% Member Discount:</span><strong style="color:#92400E; font-size:12.5px;">- ${this.safeFormatCurrency(vipDiscount)}</strong></div>`;
    }
    if (referralDiscount > 0) {
      html += `<div class="test-summary-row" style="display:flex; justify-content:space-between; align-items:center; padding:8px 10px; background:#ECFDF5; border-radius:8px; margin-top:6px;"><span style="font-size:11.5px; font-weight:800; color:#047857;">🎁 Referral Discount:</span><strong style="color:#047857; font-size:12.5px;">- ${this.safeFormatCurrency(referralDiscount)}</strong></div>`;
    }
    if (!isLab && doorstepCharge > 0) {
      html += `<div class="test-summary-row" style="display:flex; justify-content:space-between; align-items:center; padding:8px 10px; background:#fff7ed; border-radius:8px; margin-top:6px;"><span style="font-size:11.5px; font-weight:700; color:#9a3412;">🏠 Home Sample Collection Fee:</span><strong style="color:#c2410c; font-size:12.5px;">${this.safeFormatCurrency(doorstepCharge)}</strong></div>`;
    }

    html += `
      <div class="test-summary-row" style="display:flex; justify-content:space-between; align-items:center; padding:12px 6px 4px 6px; border-top:1.5px solid #078866; margin-top:8px;">
        <div>
          <strong style="font-size:13px; color:#10231E; display:block;">Total Paid:</strong>
          <span style="font-size:9.5px; color:#536E66;">(Certified NABL Reports & Taxes Included)</span>
        </div>
        <strong style="color:#078866; font-size:16px; font-weight:900;">${this.safeFormatCurrency(currentBookingAmount)}</strong>
      </div>
    `;

    if (hasSiblings) {
      html += `<div class="test-summary-row" style="display:flex; justify-content:space-between; align-items:center; padding:4px 6px; font-size:11px; color:#6B7280;"><span>🧾 Family Order Combined Total:</span><strong style="color:#1F2937; font-size:12px; font-weight:800;">${this.safeFormatCurrency(orderGrandTotal)}</strong></div>`;
    }

    container.innerHTML = html;
  },

  goToAddTests(bookingId) {
    const booking = bookingId ? this.allBookings.find(b => b.bookingId === bookingId) : this.currentActiveBooking;
    if (!booking) {
      this.safeShowToast('Could not load booking details', 'error');
      return;
    }

    if (!this.isWithinAddTestsTimeWindow(booking)) {
      this.safeShowToast('⚠️ Add-on tests window has expired (Allowed only within 3 hours of appointment slot).', 'error');
      return;
    }

    const baseBookingId = booking._parentBookingId || this.getBaseBookingId(booking.bookingId);
    const activePatient = this.patientsList[this.selectedPatientIndex] || this.patientsList[0];
    const rawItems = this.getPatientItemsForBooking(booking);
    const pId = activePatient ? activePatient.id : (booking.patientId || 'self');

    const existingItems = rawItems.map((item, idx) => {
      let isPkg = false;
      if (typeof ConflictValidator !== 'undefined' && typeof ConflictValidator.isPackage === 'function') {
        isPkg = ConflictValidator.isPackage(item);
      } else {
        const c = String(item.code || item.id || item.PackageCode || item.PackageID || '').toUpperCase();
        const n = String(item.name || item.TestName || item.PackageName || '').toUpperCase();
        isPkg = Boolean(item.type === 'package' || item.PackageID || item.PackageCode || c.startsWith('PKG') || c.startsWith('PACK') || c.startsWith('SCDP') || n.includes('PACKAGE') || n.includes('HEALTH') || n.includes('WELLNESS') || n.includes('CHECK'));
      }

      const fullPkgData = (isPkg && typeof ConflictValidator !== 'undefined' && typeof ConflictValidator.findFullPackageFromSheet === 'function')
        ? ConflictValidator.findFullPackageFromSheet(item)
        : null;

      return {
        ...item,
        ...(fullPkgData || {}),
        id: item.id || item.TestID || item.PackageID || `PAID_${idx}`,
        TestID: item.TestID || item.id || null,
        PackageID: item.PackageID || (isPkg ? (item.id || item.code || item.PackageCode) : null),
        TestCode: item.TestCode || item.code || null,
        PackageCode: item.PackageCode || (isPkg ? (item.code || item.id || item.PackageID) : null),
        name: item.name || item.TestName || item.PackageName || (isPkg ? 'Health Package' : 'Diagnostic Test'),
        TestName: item.TestName || item.name || item.PackageName,
        PackageName: item.PackageName || (isPkg ? (item.name || item.TestName) : null),
        code: item.code || item.TestCode || item.PackageCode || (isPkg ? 'PKG' : 'TEST'),
        originalPrice: Number(item.price || item.OfferPrice || item.originalPrice || 0),
        price: 0,
        type: isPkg ? 'package' : 'test',
        isPackage: isPkg,
        patientId: pId,
        isExistingLocked: true,
        isExistingBookingItem: true,
        removable: false
      };
    });

    const addonLockData = {
      ...booking,
      bookingId: baseBookingId,
      targetSlide: 1,
      addonMode: 'TESTS_ONLY',
      isLockedExistingBooking: true,
      lockedPatientId: pId,
      lockedPatientName: activePatient ? activePatient.name : (booking.patientName || 'Self'),
      lockedRelation: activePatient ? activePatient.relation : (booking.relation || 'Self'),
      lockedCollectionType: booking.collectionType || 'home',
      lockedCollectionDate: booking.collectionDate || '',
      lockedTimeSlot: this.resolveCartTimeSlot(booking),
      lockedAddress: booking.address || '',
      lockedExistingItems: existingItems,
      items: existingItems,
      permissions: {
        canAddTests: true,
        canRemoveExistingTests: false,
        canChangePatient: false,
        canChangeSlot: false,
        canChangeAddress: false,
        canChangeCollectionType: false
      }
    };

    sessionStorage.setItem('selfcare_addon_booking', JSON.stringify(addonLockData));
    sessionStorage.setItem('selfcare_target_patient_id', String(pId));
    localStorage.setItem('selfcare_active_addon_booking_id', baseBookingId);
    localStorage.setItem('selfcare_active_addon_booking_data', JSON.stringify(addonLockData));

    window.location.href = `cart.html?addonBookingId=${encodeURIComponent(baseBookingId)}&slide=1&mode=addon_only`;
  },

  openWhatsAppSupport() {
    const phone = (typeof Config !== 'undefined' && Config.SUPPORT_PHONE) ? Config.SUPPORT_PHONE : '917010174890';
    const booking = this.currentActiveBooking || {};
    const bId = booking._displayBookingId || this.getBaseBookingId(booking.bookingId) || 'My Booking';
    const activePatient = this.patientsList[this.selectedPatientIndex] || this.patientsList[0];
    const patient = activePatient ? activePatient.name : (booking.patientName || 'Self');
    const slot = this.resolveCartTimeSlot(booking);

    const msg = `Hello Selfcare Diagnostics, I need an update regarding sample collection for Booking ID: *${bId}* (Patient: ${patient}, Slot: ${slot}). Please assist.`;
    window.location.href = `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
  }
};

document.addEventListener('DOMContentLoaded', () => {
  BookingsPage.init();
});

if (typeof window !== 'undefined') {
  window.BookingsPage = BookingsPage;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = BookingsPage;
}
