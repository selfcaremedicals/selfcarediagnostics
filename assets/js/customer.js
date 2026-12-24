/* file: assets/js/customer.js */
/**
 * Selfcare Diagnostics - Customer Dashboard JS v9.5.1
 * Features:
 * 1. Customer Bell (🔔) Notification Center: Reflects all live Diagnostics process stages
 *    (Booking Confirmed, Phlebotomist Assigned + OTP, Sample Collected, Cold-Chain Transit, Branded Report Ready)
 *    with unread badge count, live cloud sync, and tap-to-open booking tracker.
 * 2. Smart Auth Deep-Linking: Redirects non-logged-in users to login.html first, then auto-restores package modal.
 * 3. Add-on Booking Lock Guard & Multi-Patient Isolated Cart.
 * 4. Mobile Web Share API & Interactive Auto-Slide Carousel.
 */

const CustomerDashboard = {
  allPackages: [],
  sliderIntervalId: null,
  bellNotifications: [],
  bellPollTimer: null,

  async init() {
    try {
      if (typeof Auth !== 'undefined' && !Auth.isLoggedIn()) {
        const urlParams = new URLSearchParams(window.location.search);
        const hasDeepLink = urlParams.has('package') || urlParams.has('pkg') || urlParams.has('packageId');

        if (hasDeepLink) {
          localStorage.setItem('scd_pending_share_url', window.location.href);
          window.location.replace('login.html?redirect=' + encodeURIComponent(window.location.href));
          return;
        }
      }

      this.setupEventListeners();
      this.setupAutoSlideCarousel();
      this.updateCartBadgeUI();
      this.initBellNotificationCenter();
      await this.loadLocalCatalogue();
      this.handleDeepLinks();
    } catch (error) {
      console.error('CustomerDashboard init error:', error);
    }
  },

  /* ==========================================================================
     CUSTOMER BELL (🔔) NOTIFICATION CENTER & LIVE DIAGNOSTICS SYNC
     ========================================================================== */
  initBellNotificationCenter() {
    this.bindBellButtons();
    this.refreshBellNotificationsFromBookings();
    this.syncBellNotificationsLive();

    if (this.bellPollTimer) clearInterval(this.bellPollTimer);
    this.bellPollTimer = setInterval(() => {
      this.syncBellNotificationsLive();
    }, 20000);
  },

  bindBellButtons() {
    const selectors = [
      '#bell-btn',
      '#customer-bell-btn',
      '#notification-bell-btn',
      '.bell-btn',
      '.notification-bell',
      '[data-bell-trigger]'
    ];
    let bellEl = document.querySelector(selectors.join(','));

    if (!bellEl) {
      const headerBtns = document.querySelectorAll('header button, header a, .app-header button, .app-header a');
      headerBtns.forEach(el => {
        if (el.textContent && el.textContent.includes('🔔')) {
          bellEl = el;
        }
      });
    }

    if (bellEl && !bellEl.dataset.bellBound) {
      bellEl.dataset.bellBound = 'true';
      bellEl.style.position = 'relative';
      bellEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openBellNotificationDrawer();
      });
    }
  },

  getActiveCustomerMobile() {
    const user = (typeof Auth !== 'undefined' && Auth.getUser) ? Auth.getUser() : null;
    const raw = (user && (user.mobile || user.phone)) || localStorage.getItem('selfcare_active_user') || '';
    return String(raw).replace(/\D/g, '').slice(-10);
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

  hasBrandedReport(b) {
    if (!b) return false;
    const explicit =
      b.brandedReportUrl ||
      b.branded_report_url ||
      b.brandedPdfUrl ||
      b.brandedUrl ||
      '';
    if (explicit && String(explicit).trim() !== '' && !this.isNonBrandedMarker(explicit)) {
      return true;
    }

    const nested = b.healthRecords || b.reportsList || b.reportFiles;
    if (Array.isArray(nested)) {
      const found = nested.some(it => {
        if (!it) return false;
        const t = String(it.reportType || it.brandType || it.type || it.label || it.name || '');
        const u = String(it.url || it.reportUrl || it.pdfUrl || '');
        if (!u || this.isNonBrandedMarker(t) || this.isNonBrandedMarker(u)) return false;
        return t.toLowerCase().includes('branded') || u.toLowerCase().includes('branded');
      });
      if (found) return true;
    }

    const typeFlag = String(b.reportType || b.brandType || b.pdfType || b.reportCategory || b.reportLabel || b.fileName || '');
    if (this.isNonBrandedMarker(typeFlag)) return false;

    const fallback = String(b.reportUrl || b.reportPdfUrl || b.pdfUrl || '').trim();
    return Boolean(fallback && !this.isNonBrandedMarker(fallback));
  },

  getBookingStageNumber(b) {
    if (this.hasBrandedReport(b)) return 5;
    const s = String(b.bookingStatus || '').toUpperCase();
    if (s.includes('SAMPLE_COLLECTED') || s.includes('DRAWN') || s.includes('TRANSIT') || s.includes('IN_LAB')) return 4;
    if (s.includes('ASSIGNED') || s.includes('IN_PROGRESS')) return 2;
    if (b.currentStage) return Math.min(4, Number(b.currentStage));
    return 1;
  },

  buildDiagnosticsEventsForBooking(b) {
    if (!b || !b.bookingId) return [];
    const stage = this.getBookingStageNumber(b);
    const isLab = b.collectionType === 'lab' || String(b.address || '').toLowerCase().includes('direct lab');
    const pName = b.patientName || 'Patient';
    const slot = b.timeSlot || 'Scheduled Slot';
    const otp = b.pickupOtp || b.otp || '';
    const baseTime = b.updatedAt || b.createdAt || b.collectionDate || new Date().toISOString();

    const catalog = isLab
      ? [
          { stg: 1, icon: '✅', title: 'Lab Appointment Confirmed', desc: `${pName} (${b.bookingId}) • Slot: ${slot}` },
          { stg: 2, icon: '🏥', title: 'Lab Check-In Ready', desc: `Visit diagnostic counter for ${pName} (${b.bookingId})` },
          { stg: 3, icon: '🩸', title: 'Sample Collected at Lab', desc: `${pName}'s sample drawn and barcoded (${b.bookingId})` },
          { stg: 4, icon: '🔬', title: 'Clinical Analyzer Testing', desc: `NABL quality testing in progress for ${pName}` },
          { stg: 5, icon: '📄', title: 'Certified Branded Report Ready', desc: `Download ${pName}'s official branded report now!` }
        ]
      : [
          { stg: 1, icon: '✅', title: 'Booking Confirmed', desc: `${pName} (${b.bookingId}) • ${slot}${otp ? ` • OTP: ${otp}` : ''}` },
          { stg: 2, icon: '🛵', title: 'Phlebotomist Assigned', desc: `Technician assigned for ${pName}'s home pickup${otp ? ` • Share OTP: ${otp}` : ''}` },
          { stg: 3, icon: '🩸', title: 'Doorstep Sample Collected', desc: `${pName}'s sample collected safely (${b.bookingId})` },
          { stg: 4, icon: '❄️', title: 'Cold-Chain Transit to Lab', desc: `${pName}'s sample transported at 2°C–8°C to lab` },
          { stg: 5, icon: '📄', title: 'Certified Branded Report Ready', desc: `${pName}'s branded report is ready! Tap to view.` }
        ];

    return catalog
      .filter(item => item.stg <= stage)
      .reverse()
      .map(item => ({
        id: `${b.bookingId}_S${item.stg}`,
        bookingId: b.bookingId,
        stage: item.stg,
        icon: item.icon,
        title: item.title,
        desc: item.desc,
        time: baseTime,
        url: item.stg === 5
          ? `reports.html?bookingId=${encodeURIComponent(b.bookingId)}`
          : `bookings.html?id=${encodeURIComponent(b.bookingId)}`
      }));
  },

  refreshBellNotificationsFromBookings() {
    const cleanMobile = this.getActiveCustomerMobile();
    const map = new Map();
    const keys = [
      cleanMobile ? `selfcare_bookings_${cleanMobile}` : null,
      'selfcare_bookings_db',
      'selfcare_recent_bookings',
      'selfcare_all_bookings',
      'selfcare_customer_bookings'
    ].filter(Boolean);

    keys.forEach(k => {
      try {
        const arr = JSON.parse(localStorage.getItem(k) || '[]');
        if (Array.isArray(arr)) {
          arr.forEach(b => {
            if (!b || !b.bookingId) return;
            if (cleanMobile) {
              const bPhone = String(b.patientPhone || b.customerPhone || b.mobile || b.phone || '').replace(/\D/g, '').slice(-10);
              if (bPhone && bPhone !== cleanMobile) return;
            }
            map.set(b.bookingId, { ...(map.get(b.bookingId) || {}), ...b });
          });
        }
      } catch (e) {}
    });

    const bookings = Array.from(map.values()).sort((a, b) => {
      const tA = new Date(a.updatedAt || a.createdAt || a.collectionDate || 0).getTime();
      const tB = new Date(b.updatedAt || b.createdAt || b.collectionDate || 0).getTime();
      return tB - tA;
    });

    const events = [];
    bookings.forEach(b => {
      events.push(...this.buildDiagnosticsEventsForBooking(b));
    });

    this.bellNotifications = events;
    this.updateBellBadgeUI();
  },

  async syncBellNotificationsLive() {
    const cleanMobile = this.getActiveCustomerMobile();
    if (!cleanMobile || !navigator.onLine || typeof Api === 'undefined') return;

    try {
      const res = await Api.getBookingsByPatient(cleanMobile);
      const list = Array.isArray(res) ? res : (res?.bookings || res?.data || []);
      if (Array.isArray(list) && list.length > 0) {
        localStorage.setItem(`selfcare_bookings_${cleanMobile}`, JSON.stringify(list));
        localStorage.setItem('selfcare_recent_bookings', JSON.stringify(list));
        this.refreshBellNotificationsFromBookings();
      }
    } catch (e) {}
  },

  getReadBellIds() {
    try {
      return new Set(JSON.parse(localStorage.getItem('selfcare_read_bell_ids') || '[]'));
    } catch (e) {
      return new Set();
    }
  },

  updateBellBadgeUI() {
    const readSet = this.getReadBellIds();
    const unreadCount = this.bellNotifications.filter(n => !readSet.has(n.id)).length;

    const selectors = [
      '#bell-btn',
      '#customer-bell-btn',
      '#notification-bell-btn',
      '.bell-btn',
      '.notification-bell',
      '[data-bell-trigger]'
    ];
    let bellEl = document.querySelector(selectors.join(','));
    if (!bellEl) {
      document.querySelectorAll('header button, header a, .app-header button, .app-header a').forEach(el => {
        if (el.textContent && el.textContent.includes('🔔')) bellEl = el;
      });
    }
    if (!bellEl) return;

    bellEl.style.position = 'relative';
    let badge = bellEl.querySelector('.scd-bell-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'scd-bell-badge';
      badge.style.cssText = 'position:absolute; top:-4px; right:-4px; min-width:17px; height:17px; padding:0 4px; border-radius:10px; background:#E4005A; color:#FFFFFF; font-size:10px; font-weight:900; display:flex; align-items:center; justify-content:center; border:1.5px solid #FFFFFF; box-shadow:0 2px 6px rgba(228,0,90,0.4);';
      bellEl.appendChild(badge);
    }

    if (unreadCount > 0) {
      badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
      badge.style.display = 'flex';
    } else {
      badge.style.display = 'none';
    }
  },

  markAllBellNotificationsRead() {
    const allIds = this.bellNotifications.map(n => n.id);
    localStorage.setItem('selfcare_read_bell_ids', JSON.stringify(allIds));
    this.updateBellBadgeUI();
  },

  openBellNotificationDrawer() {
    this.refreshBellNotificationsFromBookings();
    const readSet = this.getReadBellIds();

    let modal = document.getElementById('scd-bell-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'scd-bell-modal';
      modal.style.cssText = 'position:fixed; inset:0; z-index:9999; background:rgba(15,23,42,0.55); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); display:flex; justify-content:center; align-items:flex-start; padding:68px 14px 20px;';
      modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.style.display = 'none';
      });
      document.body.appendChild(modal);
    }

    const listHtml = this.bellNotifications.length === 0
      ? `<div style="text-align:center; padding:28px 14px; color:#64748B; font-size:12.5px;">No live diagnostic notifications yet. Book a test or checkup to see real-time updates here!</div>`
      : this.bellNotifications.map(n => {
          const isUnread = !readSet.has(n.id);
          return `
            <div onclick="window.location.href='${n.url}'" style="cursor:pointer; padding:12px 13px; border-radius:12px; background:${isUnread ? '#ECFDF5' : '#F8FAFC'}; border:1px solid ${isUnread ? '#A7F3D0' : '#E2E8F0'}; display:flex; gap:10px; align-items:flex-start; transition:transform 0.15s ease;">
              <span style="font-size:18px; line-height:1.2;">${n.icon}</span>
              <div style="flex:1;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                  <strong style="font-size:12.5px; color:#0F172A;">${Utils.escapeHtml(n.title)}</strong>
                  ${isUnread ? '<span style="width:8px; height:8px; border-radius:50%; background:#059669; flex-shrink:0;"></span>' : ''}
                </div>
                <p style="font-size:11.5px; color:#334155; margin-top:3px; line-height:1.4;">${Utils.escapeHtml(n.desc)}</p>
              </div>
            </div>
          `;
        }).join('');

    modal.innerHTML = `
      <div style="width:100%; max-width:440px; max-height:76vh; background:rgba(255,255,255,0.97); border:1.5px solid #FFFFFF; border-radius:20px; box-shadow:0 24px 48px rgba(15,23,42,0.28); display:flex; flex-direction:column; overflow:hidden;">
        <div style="padding:14px 16px; border-bottom:1px solid #E2E8F0; display:flex; justify-content:space-between; align-items:center;">
          <div>
            <strong style="font-size:14.5px; color:#045D49; display:block;">🔔 Live Diagnostics Notifications</strong>
            <span style="font-size:10.5px; color:#64748B;">Real-time updates from booking to branded report</span>
          </div>
          <button type="button" onclick="document.getElementById('scd-bell-modal').style.display='none'" style="width:30px; height:30px; border-radius:50%; border:1px solid #CBD5E1; background:#F8FAFC; font-weight:900; cursor:pointer;">✕</button>
        </div>
        <div style="padding:12px 14px; overflow-y:auto; display:flex; flex-direction:column; gap:8px;">
          ${listHtml}
        </div>
      </div>
    `;

    modal.style.display = 'flex';
    this.markAllBellNotificationsRead();
  },

  isPatientMatch(patientIdA, patientIdB) {
    const a = String(patientIdA || 'SELF').trim().toLowerCase();
    const b = String(patientIdB || 'SELF').trim().toLowerCase();
    if (a === b) return true;
    if ((a === 'self' || a === 'patient_self') && (b === 'self' || b === 'patient_self')) return true;
    return false;
  },

  getTargetPatientId() {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const paramId = urlParams.get('patientId');
      if (paramId && paramId.trim()) {
        const cleanId = decodeURIComponent(paramId.trim());
        sessionStorage.setItem('selfcare_target_patient_id', cleanId);
        return cleanId;
      }

      const storedId = sessionStorage.getItem('selfcare_target_patient_id');
      if (storedId && storedId.trim()) {
        return storedId.trim();
      }

      const addonRaw = sessionStorage.getItem('selfcare_addon_booking') || localStorage.getItem('selfcare_active_addon_booking_data');
      if (addonRaw) {
        const addon = JSON.parse(addonRaw);
        if (addon && (addon.lockedPatientId || addon.patientId)) {
          return String(addon.lockedPatientId || addon.patientId).trim();
        }
      }
    } catch (e) {}
    return 'SELF';
  },

  isItemLockedInBooking(packageId, packageCode, packageName) {
    try {
      const addonRaw = sessionStorage.getItem('selfcare_addon_booking') || localStorage.getItem('selfcare_active_addon_booking_data');
      if (!addonRaw) return false;
      const addon = JSON.parse(addonRaw);
      if (!addon || !Array.isArray(addon.lockedExistingItems) || addon.lockedExistingItems.length === 0) return false;

      const targetPatientId = this.getTargetPatientId();
      const lockedPatientId = addon.lockedPatientId || addon.patientId || 'SELF';
      if (!this.isPatientMatch(targetPatientId, lockedPatientId)) return false;

      const sId = String(packageId || '').trim().toLowerCase();
      const sCode = String(packageCode || '').trim().toLowerCase();
      const sName = String(packageName || '').trim().toLowerCase();

      return addon.lockedExistingItems.some(item => {
        const iId = String(item.PackageID || item.TestID || item.id || item.code || '').trim().toLowerCase();
        const iCode = String(item.PackageCode || item.TestCode || item.code || '').trim().toLowerCase();
        const iName = String(item.PackageName || item.TestName || item.name || '').trim().toLowerCase();
        return (sId && iId === sId) || (sCode && iCode === sCode) || (sName && iName === sName);
      });
    } catch (e) {
      return false;
    }
  },

  showLockedNotice(pkgName, event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const name = pkgName || 'This package';
    if (typeof Utils !== 'undefined' && Utils.showToast) {
      Utils.showToast(`🔒 "${name}" is already paid & booked in this appointment!`, 'info');
    } else {
      alert(`"${name}" is already paid & booked in this appointment!`);
    }
  },

  getScdPackPriority(pkg, index = 0) {
    if (!pkg) return 999;
    const str = `${pkg.PackageCode || ''} ${pkg.PackageID || ''} ${pkg.PackageName || ''}`
      .toLowerCase()
      .replace(/[\s\-_]/g, '');

    if (str.includes('scdpack001') || str.includes('scd001') || str.includes('scdp001') || str.includes('scdpack1')) return 1;
    if (str.includes('scdpack002') || str.includes('scd002') || str.includes('scdp002') || str.includes('scdpack2')) return 2;
    if (str.includes('scdpack003') || str.includes('scd003') || str.includes('scdp003') || str.includes('scdpack3') || pkg.IsRecommended) return 3;

    if (index === 0) return 1;
    if (index === 1) return 2;
    if (index === 2) return 3;

    return 999;
  },

  sortPackagesWithScdPriority(packages) {
    if (!packages || !Array.isArray(packages)) return [];
    return [...packages].sort((a, b) => {
      const pA = this.getScdPackPriority(a, 999);
      const pB = this.getScdPackPriority(b, 999);
      if (pA !== pB) return pA - pB;
      return 0;
    });
  },

  async loadLocalCatalogue() {
    const container = document.getElementById('popular-packages-container');
    try {
      if (typeof OfflineDB !== 'undefined') {
        const localPkgs = await OfflineDB.getAll('packages');
        if (localPkgs && localPkgs.length > 0) {
          this.allPackages = localPkgs;
          this.renderPopularPackages();
        } else if (container) {
          container.innerHTML = '<p class="empty-msg" style="grid-column: 1 / -1; text-align: center; color: var(--text-muted); padding: 20px;">Fetching popular packages from server...</p>';
        }
      }
    } catch (e) {}

    if (navigator.onLine && typeof OfflineSync !== 'undefined') {
      setTimeout(async () => {
        try {
          if (typeof OfflineSync.syncPackages === 'function') {
            const freshPkgs = await OfflineSync.syncPackages();
            if (freshPkgs && freshPkgs.length > 0) {
              this.allPackages = freshPkgs;
              this.renderPopularPackages();
            }
          }
          this.handleDeepLinks();
        } catch (err) {}
      }, 600);
    }
  },

  getCart() {
    let cart = [];
    if (typeof localStorage !== 'undefined') {
      try {
        const activeUser = localStorage.getItem('selfcare_active_user');
        let raw = null;

        if (activeUser) {
          raw = localStorage.getItem(`selfcare_cart_${activeUser}`);
        }

        if (raw === null) {
          raw = localStorage.getItem('selfcare_cart') ?? localStorage.getItem('cart');
        }

        if (raw !== null) {
          const parsed = JSON.parse(raw);
          cart = Array.isArray(parsed) ? parsed : [];
        }
      } catch (err) {}
    }

    try {
      const addonRaw = sessionStorage.getItem('selfcare_addon_booking') || localStorage.getItem('selfcare_active_addon_booking_data');
      if (addonRaw) {
        const addonData = JSON.parse(addonRaw);
        if (addonData && Array.isArray(addonData.lockedExistingItems)) {
          const lockedTargetPatientId = addonData.lockedPatientId || addonData.patientId || 'SELF';

          addonData.lockedExistingItems.forEach(lockedItem => {
            const isPkg = (
              lockedItem.type === 'package' ||
              lockedItem.PackageID ||
              lockedItem.PackageCode ||
              String(lockedItem.code || lockedItem.id || '').toUpperCase().startsWith('PKG') ||
              String(lockedItem.TestCode || '').toUpperCase().startsWith('PKG') ||
              String(lockedItem.name || lockedItem.TestName || '').toUpperCase().includes('PACKAGE')
            );

            const lockedItemNormalized = {
              ...lockedItem,
              id: lockedItem.PackageID || lockedItem.TestID || lockedItem.id || lockedItem.code,
              PackageID: lockedItem.PackageID || (isPkg ? (lockedItem.id || lockedItem.code) : null),
              TestID: lockedItem.TestID || (!isPkg ? (lockedItem.id || lockedItem.code) : null),
              PackageCode: lockedItem.PackageCode || (isPkg ? (lockedItem.code || lockedItem.id) : null),
              TestCode: lockedItem.TestCode || (!isPkg ? (lockedItem.code || lockedItem.id) : null),
              code: lockedItem.PackageCode || lockedItem.TestCode || lockedItem.code || lockedItem.id,
              name: lockedItem.PackageName || lockedItem.TestName || lockedItem.name,
              PackageName: lockedItem.PackageName || lockedItem.name,
              TestName: lockedItem.TestName || (!isPkg ? lockedItem.name : null),
              type: isPkg ? 'package' : 'test',
              isPackage: isPkg,
              patientId: lockedTargetPatientId,
              isExistingLocked: true
            };

            const lCode = String(lockedItemNormalized.code || '').trim().toLowerCase();
            const lId = String(lockedItemNormalized.id || '').trim().toLowerCase();
            const lName = String(lockedItemNormalized.name || '').trim().toLowerCase();

            const alreadyPresent = cart.some(c => {
              const cCode = String(c.PackageCode || c.TestCode || c.code || c.id || '').trim().toLowerCase();
              const cId = String(c.PackageID || c.TestID || c.id || '').trim().toLowerCase();
              const cName = String(c.PackageName || c.TestName || c.name || '').trim().toLowerCase();
              return (lCode && cCode === lCode) || (lId && cId === lId) || (lName && cName === lName);
            });

            if (!alreadyPresent) {
              cart.push(lockedItemNormalized);
            }
          });
        }
      }
    } catch (e) {}

    return cart;
  },

  saveCartStorage(cart) {
    const newlyAddedOnly = Array.isArray(cart) ? cart.filter(i => !i.isExistingLocked) : [];

    if (typeof localStorage !== 'undefined') {
      const cartStr = JSON.stringify(newlyAddedOnly);
      localStorage.setItem('cart', cartStr);
      localStorage.setItem('selfcare_cart', cartStr);

      const activeUser = localStorage.getItem('selfcare_active_user');
      if (activeUser) {
        localStorage.setItem(`selfcare_cart_${activeUser}`, cartStr);
      }
    }

    if (typeof App !== 'undefined') {
      App.cart = newlyAddedOnly;
      if (typeof App.saveCart === 'function') App.saveCart(newlyAddedOnly);
      if (typeof App.updateCartBadge === 'function') App.updateCartBadge();
    }

    if (typeof OfflineDB !== 'undefined' && typeof OfflineDB.saveCart === 'function') {
      OfflineDB.saveCart(newlyAddedOnly);
    }
  },

  updateCartBadgeUI() {
    const cart = this.getCart().filter(i => !i.isExistingLocked);
    const count = cart.length;
    const badges = document.querySelectorAll('.cart-badge');
    badges.forEach(badge => {
      if (count > 0) {
        badge.textContent = count;
        badge.style.display = 'inline-block';
      } else {
        badge.textContent = '0';
        badge.style.display = 'none';
      }
    });
  },

  isItemInCart(itemId, itemCode, itemName) {
    const cart = this.getCart();
    const targetPatientId = this.getTargetPatientId();
    const sId = String(itemId || '').trim().toLowerCase();
    const sCode = String(itemCode || '').trim().toLowerCase();
    const sName = String(itemName || '').trim().toLowerCase();

    return cart.some(item => {
      const itemPatientId = item.patientId || 'SELF';
      if (!this.isPatientMatch(itemPatientId, targetPatientId)) {
        return false;
      }

      const iId = String(item.TestID || item.PackageID || item.id || item.TestCode || item.PackageCode || item.code || '').trim().toLowerCase();
      const iCode = String(item.TestCode || item.PackageCode || item.code || '').trim().toLowerCase();
      const iName = String(item.TestName || item.PackageName || item.name || '').trim().toLowerCase();
      return (sId && iId === sId) || (sCode && iCode === sCode) || (sName && iName === sName);
    });
  },

  animateFlyToCart(btnElement, isRemove = false) {
    const cartIcon = document.querySelector('.bottom-nav a[href="cart.html"]') || document.querySelector('.cart-btn');
    if (!btnElement || !cartIcon) return;

    const startRect = isRemove ? cartIcon.getBoundingClientRect() : btnElement.getBoundingClientRect();
    const targetRect = isRemove ? btnElement.getBoundingClientRect() : cartIcon.getBoundingClientRect();

    const flyDot = document.createElement('div');
    flyDot.className = 'fly-cart-dot';
    flyDot.innerHTML = '🛒';
    document.body.appendChild(flyDot);

    const startX = startRect.left + (startRect.width / 2) - 14;
    const startY = startRect.top + (startRect.height / 2) - 14;
    const targetX = targetRect.left + (targetRect.width / 2) - 14;
    const targetY = targetRect.top + (targetRect.height / 2) - 14;

    flyDot.style.left = `${startX}px`;
    flyDot.style.top = `${startY}px`;

    requestAnimationFrame(() => {
      flyDot.style.transform = `translate(${targetX - startX}px, ${targetY - startY}px) scale(${isRemove ? 1.2 : 0.4})`;
      flyDot.style.opacity = isRemove ? '0.2' : '0.4';
    });

    setTimeout(() => {
      if (flyDot.parentNode) flyDot.parentNode.removeChild(flyDot);
      const cartBadges = document.querySelectorAll('.cart-badge');
      cartBadges.forEach(b => {
        b.classList.remove('badge-bump');
        void b.offsetWidth;
        b.classList.add('badge-bump');
      });
    }, 550);
  },

  toggleCart(itemOrId, event) {
    if (event) {
      event.stopPropagation();
    }

    let item = itemOrId;
    if (typeof itemOrId === 'string') {
      const cleanId = itemOrId.trim();
      item = this.allPackages.find(p => String(p.PackageID) === cleanId || String(p.PackageCode) === cleanId);
    }

    if (!item) return;

    const targetPatientId = this.getTargetPatientId();
    const itemId = String(item.PackageID || item.PackageCode || item.id || '');
    const itemCode = String(item.PackageCode || item.code || '');
    const itemName = String(item.PackageName || item.name || '');

    if (this.isItemLockedInBooking(itemId, itemCode, itemName)) {
      this.showLockedNotice(itemName, event);
      return;
    }

    const addonRaw = sessionStorage.getItem('selfcare_addon_booking') || localStorage.getItem('selfcare_active_addon_booking_data');
    if (addonRaw) {
      try {
        const addon = JSON.parse(addonRaw);
        if (addon && addon.addonMode === 'TESTS_ONLY') {
          if (typeof Utils !== 'undefined') {
            Utils.showToast('⚠️ Only individual tests can be added to an existing booking. For another package, please book a new appointment.', 'error');
          } else {
            alert('Only individual tests can be added to an existing booking.');
          }
          return;
        }
      } catch (e) {}
    }

    let cart = this.getCart();
    const isAdded = this.isItemInCart(itemId, itemCode, itemName);

    const itemWithMeta = {
      ...item,
      id: itemId,
      PackageID: itemId,
      code: itemCode,
      PackageCode: itemCode,
      name: itemName,
      PackageName: itemName,
      type: 'package',
      isPackage: true,
      patientId: targetPatientId,
      addedAt: new Date().toISOString()
    };

    if (!isAdded) {
      if (typeof ConflictValidator !== 'undefined') {
        try {
          const patientOnlyCart = cart.filter(i => this.isPatientMatch(i.patientId, targetPatientId));
          const conflict = ConflictValidator.checkConflict(itemWithMeta, patientOnlyCart);
          if (conflict && conflict.hasConflict) {
            if (typeof Utils !== 'undefined') {
              Utils.showToast(conflict.reason, 'error');
            } else {
              alert(conflict.reason);
            }
            return;
          }
        } catch (cvErr) {}
      }
    }

    const btnTarget = (event && event.currentTarget) ? event.currentTarget : null;
    if (btnTarget) {
      this.animateFlyToCart(btnTarget, isAdded);
    }

    if (isAdded) {
      cart = cart.filter(i => {
        if (i.isExistingLocked) return true;
        const itemPatientId = i.patientId || 'SELF';
        if (!this.isPatientMatch(itemPatientId, targetPatientId)) {
          return true;
        }

        const iId = String(i.PackageID || i.TestID || i.id || i.PackageCode || i.TestCode || i.code || '');
        const iCode = String(i.PackageCode || i.TestCode || i.code || '');
        const iName = String(i.PackageName || i.TestName || i.name || '');
        return iId !== itemId && iCode !== itemCode && iName !== itemName;
      });

      if (typeof Utils !== 'undefined') {
        Utils.showToast(`Removed "${itemName}" from cart`, 'info');
      }
    } else {
      cart.push(itemWithMeta);
      if (typeof Utils !== 'undefined') {
        Utils.showToast(`Added "${itemName}" to cart`, 'success');
      }
    }

    this.saveCartStorage(cart);
    this.updateCartBadgeUI();
    this.renderPopularPackages();
  },

  extractParametersList(rawParams) {
    if (!rawParams) return [];
    let items = [];
    if (Array.isArray(rawParams)) {
      items = rawParams.flatMap(p => {
        const str = typeof p === 'object' && p !== null ? (p.Name || p.ParameterName || p.TestName || JSON.stringify(p)) : String(p);
        return str.split(/[;,|\n•]|<br\s*[\/]?>/i).map(i => i.trim()).filter(Boolean);
      });
    } else if (typeof rawParams === 'string') {
      items = rawParams.split(/[;,|\n•]|<br\s*[\/]?>/i).map(i => i.trim()).filter(Boolean);
    } else {
      items = [String(rawParams).trim()];
    }
    return items.filter(item => item && item.length > 1);
  },

  getPackageParameterCount(pkg) {
    const backendCount = Number(pkg.ParametersCount);
    if (!isNaN(backendCount) && backendCount > 0) {
      return backendCount > 1 ? `${backendCount} Parameters` : '1 Parameter';
    }

    const items = this.extractParametersList(pkg.Parameters || pkg.Description);
    const count = items.length;
    return count > 1 ? `${count} Parameters` : (count === 1 ? '1 Parameter' : 'Complete Panel');
  },

  formatParameters(pkg) {
    const items = this.extractParametersList(pkg.Parameters || pkg.Description);
    if (items.length === 0) {
      return '<div class="param-item"><span class="param-num">1</span> <span>Complete Clinical Diagnostic Evaluation</span></div>';
    }
    return items.map((item, index) => `<div class="param-item"><span class="param-num">${index + 1}</span> <span>${Utils.escapeHtml(item)}</span></div>`).join('');
  },

  getFastingDetails(pkg) {
    const prep = String(pkg.Preparation || pkg.Description || '').toLowerCase();
    const isFasting = Boolean(pkg.FastingRequired) || (prep.includes('fasting') && !prep.includes('no fasting') && !prep.includes('non fasting'));

    if (isFasting) {
      const match = prep.match(/(\d+\s*[-–to]\s*\d+|\d+)\s*(hrs|hours|hour)/i);
      const duration = match ? match[0] : '10 - 12 Hours';
      return {
        isFasting: true,
        badgeText: '⚠️ Fasting Required',
        cardText: 'Fasting',
        durationText: `${duration} overnight fasting is required (Water is permitted).`
      };
    } else {
      return {
        isFasting: false,
        badgeText: '✅ Non-Fasting',
        cardText: 'Non-Fasting',
        durationText: 'No fasting required. Sample can be collected at any time.'
      };
    }
  },

  getBaseAppUrl() {
    if (typeof window !== 'undefined' && window.location) {
      const host = window.location.hostname;
      const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '' || window.location.protocol === 'file:';

      if (isLocal) {
        return 'https://selfcarediagnostics.in';
      }

      const pathname = window.location.pathname;
      const basePath = pathname.substring(0, pathname.lastIndexOf('/'));
      const fullOrigin = `${window.location.origin}${basePath}`;
      return fullOrigin.replace(/\/+$/, '');
    }
    return 'https://selfcarediagnostics.in';
  },

  async copyToClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      if (typeof Utils !== 'undefined' && Utils.showToast) {
        Utils.showToast('Share link copied to clipboard!', 'success');
      }
    } catch (err) {
      if (typeof Utils !== 'undefined' && Utils.showToast) {
        Utils.showToast('Unable to copy share link', 'error');
      }
    }
  },

  async executeShare(shareTitle, shareBody, shareUrl) {
    const fullShareText = `${shareBody}\n\n${shareUrl}`;

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: shareTitle,
          text: fullShareText
        });
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
        try {
          await navigator.share({
            title: shareTitle,
            text: shareBody,
            url: shareUrl
          });
          return;
        } catch (err2) {
          if (err2.name === 'AbortError') return;
        }
      }
    }

    await this.copyToClipboard(fullShareText);
  },

  sharePackage(pkgOrId, event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') {
        event.stopImmediatePropagation();
      }
    }

    let pkg = pkgOrId;
    if (typeof pkgOrId === 'string') {
      const cleanId = pkgOrId.trim();
      pkg = this.allPackages.find(p => String(p.PackageID) === cleanId || String(p.PackageCode) === cleanId);
      if (!pkg) {
        try {
          const cached = JSON.parse(localStorage.getItem('cache_packages') || '[]');
          pkg = cached.find(p => String(p.PackageID) === cleanId || String(p.PackageCode) === cleanId);
        } catch (e) {}
      }
    }

    if (!pkg && typeof pkgOrId === 'object' && pkgOrId !== null) {
      pkg = pkgOrId;
    }

    if (!pkg) return;

    const rawId = pkg.PackageID || pkg.PackageCode || pkg.id || 'PKG';
    const pkgId = String(rawId).trim();
    const pkgName = pkg.PackageName || pkg.name || 'Health Package';
    const pkgCode = pkg.PackageCode || 'PKG';
    const price = Number(pkg.OfferPrice || pkg.price || pkg.MRP || 0);
    const mrp = Number(pkg.MRP || 0);
    const priceFormatted = (typeof Utils !== 'undefined' && Utils.formatCurrency)
      ? Utils.formatCurrency(price)
      : (`₹${price}`);
    const mrpFormatted = (mrp > price && typeof Utils !== 'undefined' && Utils.formatCurrency)
      ? Utils.formatCurrency(mrp)
      : (mrp > price ? `₹${mrp}` : '');

    const paramBadgeText = this.getPackageParameterCount(pkg);
    const fastingInfo = this.getFastingDetails(pkg);
    const paramItems = this.extractParametersList(pkg.Parameters || pkg.Description);

    let priceLine = `💵 *Offer Price: ${priceFormatted}*`;
    if (mrpFormatted) {
      priceLine += ` ~(${mrpFormatted})~`;
    }

    const boxCard = [
      '┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓',
      '  🌿 *SELFCARE DIAGNOSTICS*',
      '  ───────────────────────────',
      `  📦 *${pkgName.toUpperCase()}*`,
      `  🏷️ ${pkgCode} • ${fastingInfo.isFasting ? '⚠️ Fasting' : '✅ Non-Fasting'}`,
      `  🧪 *${paramBadgeText} Included*`,
      `  ${priceLine}`,
      '┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛'
    ].join('\n');

    let detailsSection = '';
    if (paramItems && paramItems.length > 0) {
      const displayLimit = 25;
      const listItems = paramItems.slice(0, displayLimit).map((item, idx) => `  ${idx + 1}. ${item}`);
      const remaining = paramItems.length - displayLimit;
      const moreText = remaining > 0 ? `\n  ➕ ... matrum innum ${remaining} parameters` : '';

      detailsSection = `\n📋 *Included Parameters & Tests:*\n${listItems.join('\n')}${moreText}\n`;
    }

    let fastingSection = '';
    if (fastingInfo.isFasting && fastingInfo.durationText) {
      fastingSection = `\n⚠️ *Preparation:* ${fastingInfo.durationText}\n`;
    }

    const baseUrl = this.getBaseAppUrl();
    const shareUrl = `${baseUrl}/index.html?package=${encodeURIComponent(pkgId)}`;
    const shareTitle = `💚 SELFCARE DIAGNOSTICS - ${pkgName}`;
    const shareBody = `${boxCard}\n${detailsSection}${fastingSection}\n📍 *Home Sample Collection Available*\n⚡ *Fast Reports*\n🏠 *24/7 Home Collection*\n\n🔗 *View Package & Book:*`;

    this.executeShare(shareTitle, shareBody, shareUrl);
  },

  handleDeepLinks() {
    try {
      if (typeof window === 'undefined' || !window.location) return;
      const urlParams = new URLSearchParams(window.location.search);
      const pkgParam = urlParams.get('package') || urlParams.get('pkg') || urlParams.get('packageId');

      if (pkgParam) {
        const cleanParam = decodeURIComponent(pkgParam).trim().toLowerCase();
        setTimeout(() => {
          const matchedPkg = this.allPackages.find(p => {
            const pid = String(p.PackageID || '').trim().toLowerCase();
            const pcode = String(p.PackageCode || '').trim().toLowerCase();
            return pid === cleanParam || pcode === cleanParam;
          });

          if (matchedPkg) {
            this.showPackageDetails(matchedPkg.PackageID || matchedPkg.PackageCode);
          }
        }, 350);
      }
    } catch (e) {}
  },

  renderPopularPackages() {
    const container = document.getElementById('popular-packages-container');
    if (!container) return;

    if (!this.allPackages || this.allPackages.length === 0) {
      container.innerHTML = '<p class="empty-msg" style="grid-column: 1 / -1; text-align: center; color: var(--text-muted); padding: 20px;">Fetching popular packages from server...</p>';
      return;
    }

    const sortedPackages = this.sortPackagesWithScdPriority(this.allPackages);

    container.innerHTML = sortedPackages.slice(0, 4).map((pkg, idx) => {
      const pkgCode = pkg.PackageCode || 'PKG';
      const pkgId = pkg.PackageID || pkgCode;
      const isLocked = this.isItemLockedInBooking(pkgId, pkgCode, pkg.PackageName);
      const alreadyAdded = this.isItemInCart(pkgId, pkgCode, pkg.PackageName);
      const fastingInfo = this.getFastingDetails(pkg);
      const paramCount = this.getPackageParameterCount(pkg);

      const priority = this.getScdPackPriority(pkg, idx);
      let neonCardClass = '';
      let neonBadgeHtml = '';

      if (priority === 1) {
        neonCardClass = 'neon-glowing-card neon-card-1';
        neonBadgeHtml = '<div class="neon-recommended-badge neon-badge-1">⚡ ESSENTIAL</div>';
      } else if (priority === 2) {
        neonCardClass = 'neon-glowing-card neon-card-2';
        neonBadgeHtml = '<div class="neon-recommended-badge neon-badge-2">🔥 POPULAR</div>';
      } else if (priority === 3) {
        neonCardClass = 'neon-glowing-card neon-card-3';
        neonBadgeHtml = '<div class="neon-recommended-badge neon-badge-3">✨ RECOMMENDED</div>';
      }

      let actionButton = '';
      if (isLocked) {
        actionButton = `<button type="button" class="book-btn locked-btn" style="background:#f1f5f9; color:#64748b; border:1px solid #cbd5e1; cursor:not-allowed;" onclick="CustomerDashboard.showLockedNotice('${Utils.escapeHtml(pkg.PackageName)}', event)">🔒 Already Booked</button>`;
      } else if (alreadyAdded) {
        actionButton = `<button type="button" class="book-btn added-btn" onclick="CustomerDashboard.toggleCart('${Utils.escapeHtml(pkgId)}', event)">Remove</button>`;
      } else {
        actionButton = `<button type="button" class="book-btn add-cart-btn" onclick="CustomerDashboard.toggleCart('${Utils.escapeHtml(pkgId)}', event)">🛒 Add To Cart</button>`;
      }

      return `
        <div class="test-card glass-card animate-fade ${neonCardClass}" style="position: relative;">
          ${neonBadgeHtml}
          <div class="test-card-top">
            <div class="test-card-header-row">
              <div class="test-card-badge-group" style="display: flex; align-items: center; gap: 6px;">
                <span class="test-code-tag">${Utils.escapeHtml(pkgCode)}</span>
                <span class="card-fasting-tag ${fastingInfo.isFasting ? 'fasting' : 'non-fasting'}">
                  ${fastingInfo.cardText}
                </span>
              </div>
              <button type="button" class="card-share-btn" aria-label="Share Package" title="Share Package" onclick="CustomerDashboard.sharePackage('${Utils.escapeHtml(pkgId)}', event)">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <circle cx="18" cy="5" r="3"></circle>
                  <circle cx="6" cy="12" r="3"></circle>
                  <circle cx="18" cy="19" r="3"></circle>
                  <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
                  <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
                </svg>
              </button>
            </div>
            <h4>${Utils.escapeHtml(pkg.PackageName)}</h4>
            <div class="card-param-badge">
              🧪 <strong>${paramCount}</strong> Included
            </div>
          </div>

          <div class="know-more-row" onclick="CustomerDashboard.showPackageDetails('${Utils.escapeHtml(pkgId)}')">
            <span class="info-icon">ⓘ</span>
            <span class="know-more-text">Know more</span>
            <span class="arrow-icon">➡</span>
          </div>

          <div class="test-pricing-row">
            <span class="mrp">${Utils.formatCurrency(pkg.MRP)}</span>
            <span class="offer-price">${Utils.formatCurrency(pkg.OfferPrice)}</span>
          </div>

          <div class="test-card-action-container">
            ${actionButton}
          </div>
        </div>
      `;
    }).join('');
  },

  showPackageDetails(pkgId) {
    let pkg = this.allPackages.find(p => String(p.PackageID).trim().toLowerCase() === String(pkgId).trim().toLowerCase() || String(p.PackageCode).trim().toLowerCase() === String(pkgId).trim().toLowerCase());
    if (!pkg) return;

    const actualId = pkg.PackageID || pkg.PackageCode;
    const formattedParams = this.formatParameters(pkg);
    const paramCount = this.getPackageParameterCount(pkg);
    const fastingInfo = this.getFastingDetails(pkg);
    const isLocked = this.isItemLockedInBooking(actualId, pkg.PackageCode, pkg.PackageName);
    const alreadyAdded = this.isItemInCart(actualId, pkg.PackageCode, pkg.PackageName);

    let actionBtn = '';
    if (isLocked) {
      actionBtn = `<button type="button" class="modal-action-btn locked-btn" style="background:#e2e8f0; color:#475569; border:1px solid #cbd5e1; cursor:not-allowed;" onclick="CustomerDashboard.showLockedNotice('${Utils.escapeHtml(pkg.PackageName)}', event)">🔒 Already Included in Booked Appointment</button>`;
    } else if (alreadyAdded) {
      actionBtn = `<button class="modal-action-btn remove-btn" onclick="CustomerDashboard.toggleCart('${Utils.escapeHtml(actualId)}', event); CustomerDashboard.showPackageDetails('${Utils.escapeHtml(actualId)}');">🗑️ Remove from Cart</button>`;
    } else {
      actionBtn = `<button class="modal-action-btn add-btn" onclick="CustomerDashboard.toggleCart('${Utils.escapeHtml(actualId)}', event); CustomerDashboard.showPackageDetails('${Utils.escapeHtml(actualId)}');">🛒 Add to Cart</button>`;
    }

    let modal = document.getElementById('package-detail-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'package-detail-modal';
      modal.className = 'sia-modal-overlay';
      document.body.appendChild(modal);
    }

    modal.innerHTML = `
      <div class="sia-modal-content glass-modal-3d animate-3d-pop">
        <div class="sia-modal-header">
          <div class="modal-title-wrap">
            <span class="test-avatar-icon">📦</span>
            <h3>${Utils.escapeHtml(pkg.PackageName)}</h3>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            <button type="button" class="card-share-btn modal-share-btn" aria-label="Share Package" title="Share Package" onclick="CustomerDashboard.sharePackage('${Utils.escapeHtml(actualId)}', event)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="18" cy="5" r="3"></circle>
                <circle cx="6" cy="12" r="3"></circle>
                <circle cx="18" cy="19" r="3"></circle>
                <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
                <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
              </svg>
            </button>
            <button class="sia-close-btn" onclick="document.getElementById('package-detail-modal').style.display='none'">✕</button>
          </div>
        </div>

        <div class="sia-modal-body">
          <div class="detail-glass-card">
            <div class="info-chips-row">
              <span class="info-chip">🏷️ <strong>Code:</strong> ${Utils.escapeHtml(pkg.PackageCode || 'PKG')}</span>
              <span class="info-chip">🔬 <strong>Category:</strong> ${Utils.escapeHtml(pkg.Category || 'Preventive Panel')}</span>
              <span class="info-chip">🩸 <strong>Sample:</strong> ${Utils.escapeHtml(pkg.SampleType || 'Blood & Urine')}</span>
              <span class="info-chip">⏱️ <strong>TAT:</strong> ${Utils.escapeHtml(pkg.TAT || '24 Hours')}</span>
            </div>
          </div>

          <div class="detail-glass-card">
            <h4 class="section-label">Preparation & Fasting</h4>
            <div class="fasting-container ${fastingInfo.isFasting ? 'fasting-req' : 'fasting-no'}">
              <span class="fasting-badge-pill">${fastingInfo.badgeText}</span>
              <p class="fasting-desc">${fastingInfo.durationText}</p>
            </div>
          </div>

          <div class="detail-glass-card">
            <h4 class="section-label">Package Description</h4>
            <p class="description-text">
              ${Utils.escapeHtml(pkg.Description || 'Comprehensive preventive health checkup panel executed under certified clinical protocols.')}
            </p>
          </div>

          <div class="detail-glass-card">
            <div class="params-header-row">
              <h4 class="section-label" style="margin-bottom:0;">Included Tests & Parameters</h4>
              <span class="params-count-pill">${paramCount}</span>
            </div>
            <div class="parameters-scroll-box">
              ${formattedParams}
            </div>
          </div>

          <div class="modal-pricing-card">
            <div class="pricing-left">
              <span class="mrp-strikethrough">MRP ${Utils.formatCurrency(pkg.MRP)}</span>
              <span class="offer-highlight">${Utils.formatCurrency(pkg.OfferPrice)}</span>
            </div>
            <span class="discount-badge">Save ${(pkg.MRP && pkg.OfferPrice) ? Math.round(((pkg.MRP - pkg.OfferPrice) / pkg.MRP) * 100) : 0}%</span>
          </div>

          <div class="modal-footer-action">
            ${actionBtn}
          </div>
        </div>
      </div>
    `;

    modal.style.display = 'flex';
  },

  setupAutoSlideCarousel() {
    const track = document.getElementById('singleSliderTrack');
    if (!track) return;

    if (this.sliderIntervalId) {
      clearInterval(this.sliderIntervalId);
      this.sliderIntervalId = null;
    }

    let currentSlide = 0;
    const totalSlides = track.children.length;
    if (totalSlides <= 1) return;

    const sliderBox = track.closest('.single-slider-box') || track.parentElement;
    const dotsContainer = document.getElementById('singleSliderDots');

    if (dotsContainer) {
      dotsContainer.innerHTML = Array.from({ length: totalSlides }, (_, i) =>
        `<span class="slider-dot${i === 0 ? ' active' : ''}"></span>`
      ).join('');
    }

    const updateDots = (idx) => {
      if (!dotsContainer) return;
      dotsContainer.querySelectorAll('.slider-dot').forEach((d, i) => {
        d.classList.toggle('active', i === idx);
      });
    };

    track.style.transition = 'transform 0.4s cubic-bezier(0.22, 1, 0.36, 1)';
    track.style.touchAction = 'pan-y';

    const goToSlideIndex = (index) => {
      currentSlide = (index + totalSlides) % totalSlides;
      track.style.transition = 'transform 0.4s cubic-bezier(0.22, 1, 0.36, 1)';
      track.style.transform = `translateX(-${currentSlide * 100}%)`;
      updateDots(currentSlide);
    };

    const startSliding = () => {
      if (this.sliderIntervalId) clearInterval(this.sliderIntervalId);
      this.sliderIntervalId = setInterval(() => {
        goToSlideIndex(currentSlide + 1);
      }, 5000);
    };

    startSliding();

    if (sliderBox && !sliderBox.dataset.swipeBound) {
      sliderBox.dataset.swipeBound = 'true';

      let startX = 0;
      let startY = 0;
      let currentDeltaX = 0;
      let isDragging = false;
      let isHorizontalSwipe = null;

      sliderBox.addEventListener('touchstart', (e) => {
        if (!e.touches || e.touches.length === 0) return;
        clearInterval(this.sliderIntervalId);
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        currentDeltaX = 0;
        isDragging = true;
        isHorizontalSwipe = null;
        track.style.transition = 'none';
      }, { passive: true });

      sliderBox.addEventListener('touchmove', (e) => {
        if (!isDragging || !e.touches || e.touches.length === 0) return;
        const moveX = e.touches[0].clientX;
        const moveY = e.touches[0].clientY;
        const diffX = moveX - startX;
        const diffY = moveY - startY;

        if (isHorizontalSwipe === null) {
          if (Math.abs(diffX) > 6 || Math.abs(diffY) > 6) {
            isHorizontalSwipe = Math.abs(diffX) > Math.abs(diffY);
          }
        }

        if (isHorizontalSwipe) {
          currentDeltaX = diffX;
          const boxWidth = sliderBox.offsetWidth || 320;
          const dragPercent = (currentDeltaX / boxWidth) * 100;
          track.style.transform = `translateX(calc(-${currentSlide * 100}% + ${dragPercent}%))`;
        }
      }, { passive: true });

      const finishTouchSwipe = () => {
        if (!isDragging) return;
        isDragging = false;
        const boxWidth = sliderBox.offsetWidth || 320;
        const threshold = Math.min(45, boxWidth * 0.15);

        if (isHorizontalSwipe && Math.abs(currentDeltaX) > threshold) {
          if (currentDeltaX < 0) {
            goToSlideIndex(currentSlide + 1);
          } else {
            goToSlideIndex(currentSlide - 1);
          }
        } else {
          goToSlideIndex(currentSlide);
        }

        currentDeltaX = 0;
        isHorizontalSwipe = null;
        startSliding();
      };

      sliderBox.addEventListener('touchend', finishTouchSwipe, { passive: true });
      sliderBox.addEventListener('touchcancel', finishTouchSwipe, { passive: true });

      sliderBox.addEventListener('mouseenter', () => clearInterval(this.sliderIntervalId));
      sliderBox.addEventListener('mouseleave', () => startSliding());
    }
  },

  setupEventListeners() {
    window.addEventListener('pageshow', () => {
      this.updateCartBadgeUI();
      this.refreshBellNotificationsFromBookings();
      if (this.allPackages.length === 0) {
        this.loadLocalCatalogue();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.updateCartBadgeUI();
        this.refreshBellNotificationsFromBookings();
        this.syncBellNotificationsLive();
      }
    });
  }
};

document.addEventListener('DOMContentLoaded', () => {
  CustomerDashboard.init();
});

if (typeof window !== 'undefined') {
  window.CustomerDashboard = CustomerDashboard;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = CustomerDashboard;
}
