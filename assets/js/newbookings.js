/* file: assets/js/newbookings.js */
const NewBookingsApp = {
  RECEIPT_DRIVE_FOLDER_ID: '1wBorw9PqZIPhCO0cTJ6n2ecx-sYtbOEA',

  currentCaptain: null,
  catalogueList: [],
  inPageCart: [],
  activeMembership: null,
  appliedCoupon: null,
  currentPaymentMode: 'CASH',
  activeCashTendered: 0,
  activeChangeReturned: 0,
  lastGeneratedBooking: null,

  customerClassification: 'NEW', // NEW | EXISTING_PRIMARY | EXISTING_FAMILY
  isExistingMobile: false,
  lookupMembersList: [],
  selectedMemberRecord: null,
  familyPopupShownForMobile: '',
  capturedGpsCoords: null,
  todayCloudBookingsCache: [],

  activePaymentLinkId: null,
  activePaymentShortUrl: '',
  linkExpiryTimestamp: null,
  linkCountdownTimer: null,
  linkPollingInterval: null,
  pendingBookingData: null,
  isFinalizingOnlineBill: false,

  doctorList: [
    'Self',
    'Walk-In',
    'Dr. Rajesh MBBS (Vettuvankeni)',
    'Dr. K. Senthil MD (ECR Clinic)',
    'Dr. Anitha DGO (Neelankarai)',
    'Dr. Suresh MD (Thoraipakkam)',
    'Dr. Priya MBBS (Adyar Clinic)',
    'Dr. A. Mohamed Kathar MD (Chennai)',
    'Selfcare Clinical Pathology (In-House)'
  ],

  async init() {
    this.currentCaptain = this.getCaptainSession();
    if (!this.currentCaptain) {
      window.location.replace('index.html');
      return;
    }

    document.getElementById('nb-captain-name').textContent = this.currentCaptain.name;
    this.refreshWalletBadge();
    this.injectFamilyPickerModal();
    this.loadDoctorDirectory();
    await this.loadCatalogueData();

    document.addEventListener('click', (e) => {
      const drop = document.getElementById('doctor-custom-dropdown');
      const input = document.getElementById('cust-doctor-input');
      if (drop && input && !drop.contains(e.target) && e.target !== input) drop.style.display = 'none';
    });
  },

  getCaptainSession() {
    try {
      const raw = localStorage.getItem('selfcare_captain_session') || localStorage.getItem('selfcare_active_tech');
      if (!raw) return null;
      const p = JSON.parse(raw);
      const id = p?.id || p?.staffId || p?.captainId;
      if (!id) return null;
      return { id, name: p.name || p.technicianName || 'Selfcare Captain', mobile: p.mobile || '' };
    } catch (e) {
      return null;
    }
  },

  refreshWalletBadge() {
    try {
      const w = JSON.parse(localStorage.getItem(`selfcare_hc_wallet_${this.currentCaptain.id}`) || '{}');
      document.getElementById('nb-captain-earning-pill').textContent = `Wallet: ₹${Number(w.availableBalance || 0)}`;
    } catch (e) {}
  },

  getLocalYmd(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },

  /* =========================================================
     SALUTATION & DOB AUTOMATION
     ========================================================= */
  handleSalutationChange(sal) {
    const g = document.getElementById('cust-gender-select');
    if (!g) return;
    if (sal === 'Mr.' || sal === 'Master') g.value = 'Male';
    else if (sal === 'Mrs.' || sal === 'Ms.') g.value = 'Female';
  },

  normalizeDobForDateInput(rawDob) {
    if (!rawDob) return '';
    const s = String(rawDob).trim();
    if (!s || s === 'undefined' || s === 'null') return '';
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const dmy = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    const p = new Date(s);
    return !isNaN(p.getTime()) ? this.getLocalYmd(p) : '';
  },

  calculateAgeFromDob(dobString) {
    const norm = this.normalizeDobForDateInput(dobString);
    if (!norm) return '';
    const dob = new Date(norm);
    if (isNaN(dob.getTime())) return '';
    const today = new Date();
    let age = today.getFullYear() - dob.getFullYear();
    const m = today.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--;
    return age >= 0 ? age : 0;
  },

  handleDobChange(dobVal) {
    const norm = this.normalizeDobForDateInput(dobVal);
    const dobInput = document.getElementById('cust-dob-input');
    if (dobInput && norm && dobInput.value !== norm) dobInput.value = norm;
    const age = this.calculateAgeFromDob(norm || dobVal);
    const ageInput = document.getElementById('cust-age-input');
    if (ageInput && age !== '') ageInput.value = age;
  },

  captureCustomerGpsLocation() {
    if (!('geolocation' in navigator)) {
      Utils.showToast('GPS Location not supported on this device', 'error');
      return;
    }
    Utils.showToast('Capturing customer GPS location...', 'info');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        this.capturedGpsCoords = { lat, lng };
        document.getElementById('cust-gps-input').value = `${lat}, ${lng}`;
        Utils.showToast(`Location captured (${lat}, ${lng})`, 'success');
      },
      () => Utils.showToast('Please enable GPS location permission in browser settings.', 'error'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  },

  /* =========================================================
     CATALOGUE SEARCH
     ========================================================= */
  async loadCatalogueData() {
    try {
      let cachedTests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || localStorage.getItem('cache_tests') || '[]');
      let cachedPkgs = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || localStorage.getItem('cache_packages') || '[]');
      if (cachedTests.length > 0 || cachedPkgs.length > 0) {
        this.catalogueList = [
          ...cachedTests.map(t => ({ ...t, itemType: 'test' })),
          ...cachedPkgs.map(p => ({ ...p, itemType: 'package' }))
        ];
        document.getElementById('cat-items-counter').textContent = `${this.catalogueList.length} Live Items`;
      }
      if (navigator.onLine && typeof Api !== 'undefined') {
        const [resT, resP] = await Promise.all([
          (Api.getTests ? Api.getTests() : Api.request('getTests')).catch(() => null),
          (Api.getPackages ? Api.getPackages() : Api.request('getPackages')).catch(() => null)
        ]);
        const freshT = resT?.tests || resT?.data?.tests || (Array.isArray(resT?.data) ? resT.data : (Array.isArray(resT) ? resT : []));
        const freshP = resP?.packages || resP?.data?.packages || (Array.isArray(resP?.data) ? resP.data : (Array.isArray(resP) ? resP : []));
        if (freshT.length > 0 || freshP.length > 0) {
          this.catalogueList = [
            ...freshT.map(t => ({ ...t, itemType: 'test' })),
            ...freshP.map(p => ({ ...p, itemType: 'package' }))
          ];
          if (freshT.length > 0) localStorage.setItem('cache_tests', JSON.stringify(freshT));
          if (freshP.length > 0) localStorage.setItem('cache_packages', JSON.stringify(freshP));
          document.getElementById('cat-items-counter').textContent = `${this.catalogueList.length} Live Items`;
        }
      }
    } catch (e) {}
  },

  async forceSyncCatalogue() {
    Utils.showToast('Syncing latest prices...', 'info');
    await this.loadCatalogueData();
    Utils.showToast(`Updated! ${this.catalogueList.length} items ready.`, 'success');
  },

  handleSearchInput(query) {
    const q = String(query || '').trim().toLowerCase();
    const dropdown = document.getElementById('search-results-dropdown');
    const clearBtn = document.getElementById('clear-search-btn');
    if (!q) {
      if (dropdown) dropdown.style.display = 'none';
      if (clearBtn) clearBtn.style.display = 'none';
      return;
    }
    if (clearBtn) clearBtn.style.display = 'block';

    const matches = this.catalogueList.filter(item => {
      const name = String(item.TestName || item.PackageName || item.name || '').toLowerCase();
      const code = String(item.TestCode || item.PackageCode || item.TestID || item.PackageID || item.code || '').toLowerCase();
      const params = String(item.Parameters || item.IncludedTests || '').toLowerCase();
      return name.includes(q) || code.includes(q) || params.includes(q);
    }).slice(0, 12);

    if (!dropdown) return;
    if (matches.length === 0) {
      dropdown.innerHTML = `<div style="padding:12px; text-align:center; color:#6B7280; font-size:12px;">No matching tests found.</div>`;
      dropdown.style.display = 'block';
      return;
    }

    dropdown.innerHTML = matches.map(item => {
      const isPkg = item.itemType === 'package';
      const name = item.PackageName || item.TestName || item.name || 'Diagnostic Item';
      const code = item.PackageCode || item.TestCode || item.PackageID || item.TestID || item.code || '';
      const price = Number(item.OfferPrice || item.price || 0);
      const mrp = Number(item.MRP || item.mrp || price);
      return `
        <div class="dropdown-item-row" onclick="NewBookingsApp.addItemToInPageCart('${Utils.escapeHtml(code)}')">
          <div class="dd-left-meta">
            <strong>${Utils.escapeHtml(name)}</strong>
            <div style="display:flex; gap:6px; align-items:center; margin-top:2px;">
              <span class="cat-type-pill">${isPkg ? 'PACKAGE' : 'TEST'}</span>
              <span style="font-size:9.5px; color:#6B7280;">MRP: ₹${mrp}</span>
            </div>
          </div>
          <div class="dd-right-price">
            <span class="dd-price">₹${price}</span>
            <button type="button" class="btn-add-dd">+ Add</button>
          </div>
        </div>
      `;
    }).join('');
    dropdown.style.display = 'block';
  },

  clearSearch() {
    document.getElementById('catalogue-search-input').value = '';
    document.getElementById('search-results-dropdown').style.display = 'none';
    document.getElementById('clear-search-btn').style.display = 'none';
  },

  checkCartConflict(newItem) {
    const alertBox = document.getElementById('cart-conflict-alert-box');

    if (this.inPageCart.some(i => i.code === newItem.code || i.id === newItem.id)) {
      Utils.showToast(`"${newItem.name}" already in bill`, 'info');
      return true;
    }

    if (typeof ConflictValidator !== 'undefined' && typeof ConflictValidator.checkConflict === 'function') {
      const conflict = ConflictValidator.checkConflict(newItem, this.inPageCart);
      if (conflict && conflict.hasConflict) {
        if (alertBox) {
          alertBox.innerHTML = conflict.reason;
          alertBox.style.display = 'block';
        }
        Utils.showToast(conflict.reason, 'error');
        return true;
      }
    }

    if (alertBox) alertBox.style.display = 'none';
    return false;
  },

  addItemToInPageCart(itemCode) {
    const item = this.catalogueList.find(i =>
      String(i.TestCode || '').trim() === String(itemCode).trim() ||
      String(i.PackageCode || '').trim() === String(itemCode).trim() ||
      String(i.TestID || '').trim() === String(itemCode).trim() ||
      String(i.PackageID || '').trim() === String(itemCode).trim() ||
      String(i.code || '').trim() === String(itemCode).trim()
    );
    if (!item) return;
    const id = item.PackageID || item.TestID || item.PackageCode || item.TestCode || item.id;
    const code = item.PackageCode || item.TestCode || id;
    const name = item.PackageName || item.TestName || item.name;

    const cartItem = {
      id,
      code,
      name,
      price: Number(item.OfferPrice || item.price || 0),
      mrp: Number(item.MRP || item.mrp || item.OfferPrice || 0),
      type: item.itemType === 'package' ? 'package' : 'test',
      TAT: item.TAT || '6–12 Hours'
    };

    if (this.checkCartConflict(cartItem)) return;

    this.inPageCart.push(cartItem);
    this.clearSearch();
    this.renderInPageCart();
    Utils.showToast(`Added "${name}" to bill`, 'success');
  },

  removeItemFromInPageCart(idx) {
    this.inPageCart.splice(idx, 1);
    const alertBox = document.getElementById('cart-conflict-alert-box');
    if (alertBox) alertBox.style.display = 'none';
    this.renderInPageCart();
  },

  clearInPageCart() {
    this.inPageCart = [];
    this.appliedCoupon = null;
    const alertBox = document.getElementById('cart-conflict-alert-box');
    if (alertBox) alertBox.style.display = 'none';
    document.getElementById('lab-coupon-code-input').value = '';
    document.getElementById('coupon-status-msg').style.display = 'none';
    document.getElementById('cash-tendered-input').value = '';
    this.activeCashTendered = 0;
    this.activeChangeReturned = 0;
    this.renderInPageCart();
  },

  async applyCouponCode() {
    const code = String(document.getElementById('lab-coupon-code-input')?.value || '').trim().toUpperCase();
    const statusMsg = document.getElementById('coupon-status-msg');
    if (!code) {
      this.appliedCoupon = null;
      if (statusMsg) statusMsg.style.display = 'none';
      this.renderInPageCart();
      return;
    }
    let discountPercent = 10;
    let labelText = `Coupon (${code})`;
    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        const res = await Api.request('validateCoupon', { code });
        const d = res?.data || res;
        if (d && d.valid) {
          discountPercent = Number(d.percent || d.discountPercent || 10);
          labelText = d.isReferral ? `Referral (${code})` : `Coupon (${code})`;
        }
      } catch (e) {}
    }
    this.appliedCoupon = { code, percent: discountPercent, label: labelText };
    if (statusMsg) {
      statusMsg.style.display = 'block';
      statusMsg.textContent = `✓ ${labelText} applied (${discountPercent}% Off)`;
    }
    this.renderInPageCart();
  },

  /* =========================================================
     PRICING (VIP = FREE HOME COLLECTION) & CAPTAIN WALLET CREDIT
     - First visit on any day: ₹150 (Single) / ₹250 (Multi)
     - Same-day add-on (same house / same mobile / same person / family): ₹50
     - Next day / other day: Regular ₹150 / ₹250
     ========================================================= */
  async fetchTodayBookingsForHousehold(mobile) {
    if (!navigator.onLine || typeof Api === 'undefined' || mobile.length !== 10) return;
    try {
      const res = await Api.request('getBookingsByPatient', { patientPhone: mobile, mobile });
      const list = res?.bookings || res?.data?.bookings || (Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []));
      const todayYmd = this.getLocalYmd(new Date());
      this.todayCloudBookingsCache = list.filter(b => {
        const st = String(b.bookingStatus || b.BookingStatus || '').toUpperCase();
        if (st === 'CANCELLED') return false;
        const d = String(b.collectionDate || b.CollectionDate || b.completedAt || b.createdAt || b.CreatedAt || '').slice(0, 10);
        return d === todayYmd;
      });
      this.renderInPageCart();
    } catch (e) {}
  },

  getTodayBookingsForHousehold(mobile, address, todayYmd) {
    const matches = [];
    const seenIds = new Set();
    const cleanAddr = String(address || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

    const pushUniqueBooking = (b) => {
      if (!b) return;
      const st = String(b.bookingStatus || b.BookingStatus || '').toUpperCase();
      if (st === 'CANCELLED') return;

      const bId = String(b.bookingId || b.BookingID || '').trim();
      if (bId && seenIds.has(bId)) return;

      const p = String(b.patientPhone || b.PatientPhone || '').replace(/\D/g, '').slice(-10);
      const d = String(b.collectionDate || b.CollectionDate || b.completedAt || b.createdAt || b.CreatedAt || '').slice(0, 10);
      const bAddr = String(b.address || b.CollectionAddress || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

      if (d !== todayYmd) return;

      const isSameMobile = (mobile.length === 10 && p === mobile);
      const isSameAddress = (
        cleanAddr.length >= 12 &&
        bAddr.length >= 12 &&
        (bAddr === cleanAddr || bAddr.includes(cleanAddr) || cleanAddr.includes(bAddr))
      );

      if (isSameMobile || isSameAddress) {
        if (bId) seenIds.add(bId);
        matches.push(b);
      }
    };

    try {
      const db = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
      const comp = JSON.parse(localStorage.getItem(`selfcare_hc_completed_${this.currentCaptain.id}`) || '[]');
      [...db, ...comp, ...(this.todayCloudBookingsCache || [])].forEach(pushUniqueBooking);
    } catch (e) {}

    return matches;
  },

  evaluateBillAndCaptainCredit() {
    const totalMrp = this.inPageCart.reduce((s, it) => s + Number(it.mrp || 0), 0);
    const subtotal = this.inPageCart.reduce((s, it) => s + Number(it.price || 0), 0);
    const regularDiscount = Math.max(0, totalMrp - subtotal);
    const isVipMember = Boolean(this.activeMembership && this.activeMembership.isMember);
    const membershipDiscount = isVipMember ? Math.round(subtotal * 0.10) : 0;
    const couponDiscount = this.appliedCoupon ? Math.min(2499, Math.round((subtotal * Number(this.appliedCoupon.percent || 10)) / 100)) : 0;
    const netTestSubtotal = Math.max(0, subtotal - membershipDiscount - couponDiscount);

    const blob = this.inPageCart.map(i => `${i.name || ''} ${i.code || ''}`).join(' ').toUpperCase();
    const isMultiVisit = /FBS|FASTING/.test(blob) && /PPBS|POST\s*PRANDIAL/.test(blob);

    let doorstepCharge = 0;
    if (!isVipMember && this.inPageCart.length > 0 && netTestSubtotal <= 500) {
      doorstepCharge = isMultiVisit ? 150 : 100;
    }

    const finalPayable = netTestSubtotal + doorstepCharge;

    const mobile = String(document.getElementById('cust-mobile-input')?.value || '').replace(/\D/g, '').slice(0, 10);
    const address = String(document.getElementById('cust-address-input')?.value || '').trim();
    const todayYmd = this.getLocalYmd(new Date());

    // Check if ANY booking/bill already exists TODAY for this mobile OR same house address (Main user, Family member, or Same person)
    const todayHouseholdOrders = this.getTodayBookingsForHousehold(mobile, address, todayYmd);
    const isSameDayHouseholdAddon = todayHouseholdOrders.length > 0;

    let captainEarning = 0;
    let earningReason = '';

    if (isSameDayHouseholdAddon) {
      captainEarning = 50;
      const prevPatient = todayHouseholdOrders[0]?.patientName || todayHouseholdOrders[0]?.PatientName || 'Same House';
      earningReason = `Same-Day House/Member Add-On (₹50) • Linked to ${prevPatient}`;
    } else if (!this.isExistingMobile && netTestSubtotal > 1000) {
      captainEarning = isMultiVisit ? 400 : 300;
      earningReason = `New Customer > ₹1000 (${isMultiVisit ? 'Multi-Visit ₹400' : 'Single Visit ₹300'})`;
    } else {
      captainEarning = isMultiVisit ? 250 : 150;
      const prefix = this.isExistingMobile ? 'Existing Customer/Family' : 'New Customer ≤ ₹1000';
      earningReason = `${prefix} • ${isMultiVisit ? 'Multi-Visit ₹250' : 'Single Visit ₹150'}`;
    }

    return {
      totalMrp,
      subtotal,
      regularDiscount,
      isVipMember,
      membershipDiscount,
      couponDiscount,
      netTestSubtotal,
      isMultiVisit,
      doorstepCharge,
      finalPayable,
      captainEarning,
      earningReason
    };
  },

  renderInPageCart() {
    const container = document.getElementById('inpage-cart-items-list');
    const countBadge = document.getElementById('inpage-cart-count');
    if (countBadge) countBadge.textContent = `${this.inPageCart.length} Items`;

    if (container) {
      if (this.inPageCart.length === 0) {
        container.innerHTML = `<div class="empty-inpage-cart"><p style="margin:0;">No tests or packages added yet. Search above to add diagnostic items.</p></div>`;
      } else {
        container.innerHTML = this.inPageCart.map((item, idx) => `
          <div class="inpage-cart-item">
            <div class="cart-item-info">
              <strong>${Utils.escapeHtml(item.name)}</strong>
              <span class="cat-type-pill">${item.type === 'package' ? 'PACKAGE' : 'TEST'}</span>
              <span style="font-size:10px; color:#6B7280; margin-left:4px;">MRP: ₹${item.mrp}</span>
            </div>
            <div class="cart-item-right">
              <strong style="color:#111827; font-size:13px;">₹${item.price}</strong>
              <button type="button" class="btn-del-item" onclick="NewBookingsApp.removeItemFromInPageCart(${idx})">✕</button>
            </div>
          </div>
        `).join('');
      }
    }

    const calc = this.evaluateBillAndCaptainCredit();
    document.getElementById('lab-bill-mrp').textContent = `₹${calc.totalMrp}`;
    document.getElementById('lab-bill-discount-line').textContent = `- ₹${calc.regularDiscount}`;

    const memRow = document.getElementById('membership-discount-row');
    if (calc.membershipDiscount > 0) {
      memRow.style.display = 'flex';
      document.getElementById('lab-bill-membership-line').textContent = `- ₹${calc.membershipDiscount}`;
    } else {
      memRow.style.display = 'none';
    }

    const coupRow = document.getElementById('coupon-discount-row');
    if (this.appliedCoupon && calc.couponDiscount > 0) {
      coupRow.style.display = 'flex';
      document.getElementById('lab-bill-coupon-label').textContent = `${this.appliedCoupon.label}:`;
      document.getElementById('lab-bill-coupon-line').textContent = `- ₹${calc.couponDiscount}`;
    } else {
      coupRow.style.display = 'none';
    }

    document.getElementById('hc-doorstep-charge-label').textContent = calc.isVipMember
      ? 'Home Collection (VIP Member):'
      : (calc.netTestSubtotal > 500
          ? 'Home Collection (> ₹500):'
          : `Home Collection (${calc.isMultiVisit ? 'Multi' : 'Single'} ≤ ₹500):`);
    document.getElementById('hc-doorstep-charge-val').textContent = calc.doorstepCharge > 0
      ? `+ ₹${calc.doorstepCharge}`
      : (calc.isVipMember ? 'FREE (VIP)' : 'FREE');
    document.getElementById('lab-bill-grand-total').textContent = `₹${calc.finalPayable}`;

    document.getElementById('nb-tech-earn-reason').textContent = calc.earningReason;
    document.getElementById('nb-tech-earn-amount').textContent = `+ ₹${calc.captainEarning}`;

    this.calculateCashChange(this.activeCashTendered);
  },

  /* =========================================================
     EXACT BACKEND SALUTATION, DOB & VIP SYNC
     ========================================================= */
  injectFamilyPickerModal() {
    if (document.getElementById('family-member-picker-modal')) return;
    document.body.insertAdjacentHTML('beforeend', `
      <div id="family-member-picker-modal" class="sia-modal-overlay no-print-section" style="display:none; z-index:4500;">
        <div class="sia-modal-content minimal-modal" style="max-width:440px; padding:20px;">
          <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #E5E7EB; padding-bottom:10px; margin-bottom:12px;">
            <div>
              <h3 style="color:#111827; margin:0; font-size:15.5px;">Select Existing Customer / Family Member</h3>
              <span id="fam-picker-subtitle" style="font-size:11px; color:#6B7280;">Registered Profiles</span>
            </div>
            <button type="button" class="act-btn-close" onclick="NewBookingsApp.closeModal('family-member-picker-modal')">✕</button>
          </div>
          <div id="fam-picker-list" style="display:flex; flex-direction:column; gap:8px; max-height:320px; overflow-y:auto;"></div>
        </div>
      </div>
    `);
  },

  normalizeSalutationValue(rawSal, genderHint = '') {
    const s = String(rawSal || '').trim().toLowerCase().replace(/\./g, '');
    if (s === 'mrs') return 'Mrs.';
    if (s === 'ms' || s === 'miss') return 'Ms.';
    if (s === 'mr') return 'Mr.';
    if (s === 'master') return 'Master';
    if (s === 'dr') return 'Dr.';
    if (s === 'baby') return 'Baby';

    const g = String(genderHint || '').trim().toLowerCase();
    if (g === 'female') return 'Mrs.';
    return 'Mr.';
  },

  extractSalutationAndName(fullName, explicitSalutation = '', genderHint = '') {
    let raw = String(fullName || '').trim();
    let sal = explicitSalutation ? this.normalizeSalutationValue(explicitSalutation, genderHint) : '';
    const m = raw.match(/^(Mr\.?|Mrs\.?|Ms\.?|Miss|Master|Dr\.?|Baby)\s+/i);
    if (m) {
      if (!sal) sal = this.normalizeSalutationValue(m[1], genderHint);
      raw = raw.replace(m[0], '').trim();
    }
    if (!sal) sal = this.normalizeSalutationValue('', genderHint);
    return { salutation: sal, cleanName: raw };
  },

  applySelectedPersonToForm(person, mobile, isPrimary = true) {
    this.selectedMemberRecord = { ...person, isPrimary };
    this.customerClassification = isPrimary ? 'EXISTING_PRIMARY' : 'EXISTING_FAMILY';

    const { salutation, cleanName } = this.extractSalutationAndName(
      person.name || '',
      person.salutation || '',
      person.gender || ''
    );
    const salSelect = document.getElementById('cust-salutation-select');
    if (salSelect) salSelect.value = salutation;
    document.getElementById('cust-name-input').value = cleanName;
    document.getElementById('cust-email-input').value = person.email || '';
    if (person.address) document.getElementById('cust-address-input').value = person.address;
    if (person.gpsLocation) document.getElementById('cust-gps-input').value = person.gpsLocation;

    const gSel = document.getElementById('cust-gender-select');
    if (gSel && person.gender) {
      const g = String(person.gender).trim();
      const gNorm = g.charAt(0).toUpperCase() + g.slice(1).toLowerCase();
      if (['Male', 'Female', 'Other'].includes(gNorm)) gSel.value = gNorm;
    }

    const normDob = this.normalizeDobForDateInput(person.dob || '');
    document.getElementById('cust-dob-input').value = normDob;
    document.getElementById('cust-age-input').value = normDob ? this.calculateAgeFromDob(normDob) : (person.age || '');

    const memStatus = String(person.membership || '').toUpperCase();
    const isVip = (memStatus.includes('MEMBER') || memStatus.includes('VIP')) && !memStatus.includes('REGULAR');
    this.activeMembership = isVip ? { isMember: true, discountPercent: 10 } : null;

    const idTag = document.getElementById('disp-patient-id-tag');
    if (isVip) {
      idTag.textContent = isPrimary ? 'VIP EXISTING CUSTOMER' : `VIP FAMILY (${person.relationLabel || 'MEMBER'})`;
    } else {
      idTag.textContent = isPrimary ? 'EXISTING CUSTOMER' : `FAMILY (${person.relationLabel || 'MEMBER'})`;
    }

    const hintEl = document.getElementById('nb-customer-status-hint');
    if (hintEl) {
      hintEl.style.display = 'block';
      hintEl.textContent = `✓ Existing Customer Record Found (${this.lookupMembersList.length} profile(s) for +91 ${mobile})${isVip ? ' • VIP FREE Home Collection' : ''}`;
    }

    const switchBtn = document.getElementById('btn-switch-family-member');
    if (switchBtn) switchBtn.style.display = this.lookupMembersList.length > 1 ? 'inline-block' : 'none';

    this.renderInPageCart();
  },

  selectFamilyMemberByIndex(idx) {
    const person = this.lookupMembersList[idx];
    const mobile = String(document.getElementById('cust-mobile-input')?.value || '').replace(/\D/g, '').slice(0, 10);
    if (!person) return;
    this.applySelectedPersonToForm(person, mobile, idx === 0);
    this.closeModal('family-member-picker-modal');
    Utils.showToast(`Selected: ${person.name}`, 'success');
  },

  openFamilyMemberSelectModal(forceOpen = false) {
    const mobile = String(document.getElementById('cust-mobile-input')?.value || '').replace(/\D/g, '').slice(0, 10);
    const listEl = document.getElementById('fam-picker-list');
    document.getElementById('fam-picker-subtitle').textContent = `+91 ${mobile} • ${this.lookupMembersList.length} Profiles`;

    listEl.innerHTML = this.lookupMembersList.map((m, idx) => {
      const roleTag = idx === 0 ? 'PRIMARY USER' : String(m.relationLabel || 'FAMILY MEMBER').toUpperCase();
      const memUpper = String(m.membership || '').toUpperCase();
      const vipBadge = (memUpper.includes('MEMBER') || memUpper.includes('VIP')) && !memUpper.includes('REGULAR')
        ? `<span style="font-size:9px; font-weight:800; background:#ECFDF5; color:#059669; border:1px solid #059669; padding:1px 5px; border-radius:4px; margin-left:4px;">VIP</span>`
        : '';
      return `
        <div onclick="NewBookingsApp.selectFamilyMemberByIndex(${idx})"
             style="padding:11px 13px; border:1.5px solid ${idx === 0 ? '#111827' : '#CBD5E1'}; border-radius:8px; background:#FFFFFF; cursor:pointer; display:flex; justify-content:space-between; align-items:center;">
          <div>
            <strong style="font-size:13px; display:block;">${Utils.escapeHtml(m.salutation || '')} ${Utils.escapeHtml(m.name)} ${vipBadge}</strong>
            <span style="font-size:10.5px; color:#4B5563;">${Utils.escapeHtml(roleTag)} • ${Utils.escapeHtml(m.gender || 'Male')} ${m.age ? `• ${m.age} Yrs` : ''}${m.dob ? ` • DOB: ${m.dob}` : ''}</span>
          </div>
          <span style="font-size:11px; font-weight:800; border:1.5px solid #111827; padding:4px 10px; border-radius:6px;">Select ➔</span>
        </div>
      `;
    }).join('');

    const modal = document.getElementById('family-member-picker-modal');
    if (!forceOpen && this.familyPopupShownForMobile === mobile) return;
    this.familyPopupShownForMobile = mobile;
    modal.style.display = 'flex';
  },

  collectLocalCustomerAndFamily(mobile) {
    const members = [];
    const seen = new Set();
    const pushUnique = (obj, defaultRel = 'Primary User') => {
      if (!obj || !(obj.name || obj.FullName || obj.Name || obj.patientName)) return;
      const rawName = obj.name || obj.FullName || obj.Name || obj.patientName;
      const gVal = obj.gender || obj.Gender || obj.patientGender || 'Male';
      const { cleanName, salutation } = this.extractSalutationAndName(rawName, obj.salutation || obj.Salutation || '', gVal);
      if (!cleanName || seen.has(cleanName.toLowerCase())) return;
      seen.add(cleanName.toLowerCase());
      members.push({
        id: obj.id || obj.UserID || obj.memberId || `SCD_${mobile.slice(-4)}_${members.length + 1}`,
        name: cleanName,
        salutation,
        dob: this.normalizeDobForDateInput(obj.dob || obj.DOB || obj.dateOfBirth || ''),
        age: obj.age || obj.Age || obj.patientAge || '',
        gender: gVal,
        email: obj.email || obj.Email || obj.patientEmail || '',
        address: obj.address || obj.Address || '',
        gpsLocation: obj.gpsLocation || obj.location || '',
        membership: obj.membership || obj.Membership || 'Regular',
        relationLabel: obj.relation || obj.relationship || defaultRel
      });
    };

    try {
      const p = JSON.parse(localStorage.getItem(`selfcare_profile_${mobile}`) || 'null');
      if (p) {
        pushUnique(p, 'Primary User');
        if (Array.isArray(p.familyMembers)) p.familyMembers.forEach(fm => pushUnique({ ...fm, address: fm.address || p.address }, fm.relation || 'Family Member'));
      }
      const fam = JSON.parse(localStorage.getItem(`selfcare_family_${mobile}`) || '[]');
      if (Array.isArray(fam)) fam.forEach(fm => pushUnique(fm, fm.relation || 'Family Member'));
      const bookings = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
      bookings.forEach(b => {
        if (String(b.patientPhone || '').replace(/\D/g, '').slice(-10) === mobile) {
          pushUnique({
            name: b.patientName,
            salutation: b.salutation,
            dob: b.dob,
            age: b.patientAge,
            gender: b.patientGender,
            email: b.patientEmail,
            address: b.address,
            gpsLocation: b.gpsLocation || b.location
          }, members.length === 0 ? 'Primary User' : 'Family Member');
        }
      });
    } catch (e) {}
    return members;
  },

  async handleCustomerMobileLookup(val) {
    const mobile = String(val || '').replace(/\D/g, '').slice(0, 10);
    if (mobile.length < 10) {
      this.isExistingMobile = false;
      this.customerClassification = 'NEW';
      this.lookupMembersList = [];
      this.selectedMemberRecord = null;
      this.activeMembership = null;
      this.familyPopupShownForMobile = '';
      this.todayCloudBookingsCache = [];
      document.getElementById('disp-patient-id-tag').textContent = 'NEW CUSTOMER';
      document.getElementById('nb-customer-status-hint').style.display = 'none';
      document.getElementById('btn-switch-family-member').style.display = 'none';
      this.renderInPageCart();
      return;
    }

    // Check live cloud bookings for this mobile to detect same-day add-on (₹50)
    this.fetchTodayBookingsForHousehold(mobile);

    const localMembers = this.collectLocalCustomerAndFamily(mobile);
    if (localMembers.length > 0) {
      this.isExistingMobile = true;
      this.lookupMembersList = localMembers;
      this.applySelectedPersonToForm(localMembers[0], mobile, true);
      if (localMembers.length > 1) this.openFamilyMemberSelectModal(false);
    } else {
      this.isExistingMobile = false;
      this.customerClassification = 'NEW';
      this.activeMembership = null;
      document.getElementById('disp-patient-id-tag').textContent = 'NEW CUSTOMER';
      const hintEl = document.getElementById('nb-customer-status-hint');
      hintEl.style.display = 'block';
      hintEl.textContent = '🆕 New Customer Number (>₹1000 bill = ₹300 Single / ₹400 Multi Wallet Credit)';
      this.renderInPageCart();
    }

    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        const [profRes, famRes, memRes] = await Promise.all([
          Api.request('getProfile', { userId: mobile, mobile }).catch(() => null),
          Api.request('getFamilyMembers', { userId: mobile, mobile }).catch(() => null),
          Api.request('getMembershipStatus', { userId: mobile, mobile }).catch(() => null)
        ]);
        const u = profRes?.data || profRes?.profile || profRes?.user;
        const paidFamIds = Array.isArray(memRes?.paidFamilyMemberIds) ? memRes.paidFamilyMemberIds : [];
        const isPrimaryVipFromApi = Boolean(memRes?.isPrimaryVip || memRes?.isMember);

        const cloudMembers = [];
        const seen = new Set();

        const addCloud = (obj, relLabel, isPrimaryItem = false) => {
          if (!obj) return;
          const rawName = obj.Name || obj.name || obj.FullName || obj.memberName || '';
          const gVal = obj.Gender || obj.gender || 'Male';
          const { cleanName, salutation } = this.extractSalutationAndName(rawName, obj.Salutation || obj.salutation || '', gVal);
          if (!cleanName || seen.has(cleanName.toLowerCase())) return;
          seen.add(cleanName.toLowerCase());

          const memberId = obj.UserID || obj.MemberID || obj.id || `CUST_${mobile}`;
          const rawMem = obj.Membership || obj.membership || (isPrimaryItem && isPrimaryVipFromApi ? 'Membership' : (paidFamIds.includes(memberId) ? 'Membership' : 'Regular'));

          cloudMembers.push({
            id: memberId,
            name: cleanName,
            salutation,
            dob: this.normalizeDobForDateInput(obj.DOB || obj.dob || obj.DateOfBirth || ''),
            age: obj.Age || obj.age || '',
            gender: gVal,
            email: obj.Email || obj.email || '',
            address: obj.Address || obj.address || u?.Address || u?.address || '',
            gpsLocation: obj.GPSLocation || obj.gpsLocation || obj.Location || obj.location || u?.GPSLocation || u?.Location || '',
            membership: rawMem,
            relationLabel: obj.Relation || obj.relation || relLabel
          });
        };

        if (u && (u.Name || u.name)) addCloud(u, 'Primary User', true);
        const famList = famRes?.members || famRes?.family || famRes?.data || (Array.isArray(famRes) ? famRes : []);
        if (Array.isArray(famList)) famList.forEach(fm => addCloud(fm, fm.Relation || fm.relation || 'Family Member', false));
        localMembers.forEach(lm => { if (!seen.has(lm.name.toLowerCase())) { seen.add(lm.name.toLowerCase()); cloudMembers.push(lm); } });

        if (cloudMembers.length > 0) {
          this.isExistingMobile = true;
          this.lookupMembersList = cloudMembers;
          localStorage.setItem(`selfcare_profile_${mobile}`, JSON.stringify({ ...cloudMembers[0], mobile, familyMembers: cloudMembers.slice(1) }));
          this.applySelectedPersonToForm(cloudMembers[0], mobile, true);
          if (cloudMembers.length > 1 && this.familyPopupShownForMobile !== mobile) {
            this.openFamilyMemberSelectModal(false);
          }
        }
      } catch (e) {}
    }
  },

  /* =========================================================
     DOCTOR DIRECTORY & PAYMENT MODES
     ========================================================= */
  loadDoctorDirectory() {
    try {
      const stored = JSON.parse(localStorage.getItem('selfcare_doctor_directory') || '[]');
      if (Array.isArray(stored) && stored.length > 0) this.doctorList = Array.from(new Set([...this.doctorList, ...stored]));
    } catch (e) {}
  },

  showDoctorDropdown() { this.filterDoctorDropdown(document.getElementById('cust-doctor-input')?.value || ''); },

  filterDoctorDropdown(query) {
    const drop = document.getElementById('doctor-custom-dropdown');
    if (!drop) return;
    const q = String(query || '').toLowerCase().trim();
    const list = this.doctorList.filter(d => d.toLowerCase().includes(q));
    if (list.length === 0) { drop.style.display = 'none'; return; }
    drop.innerHTML = list.map(doc => `<div class="doctor-opt-row" onclick="NewBookingsApp.selectDoctor('${Utils.escapeHtml(doc)}')">${Utils.escapeHtml(doc)}</div>`).join('');
    drop.style.display = 'block';
  },

  selectDoctor(docName) {
    document.getElementById('cust-doctor-input').value = docName;
    document.getElementById('doctor-custom-dropdown').style.display = 'none';
    document.getElementById('btn-doc-self')?.classList.toggle('active-preset', docName === 'Self');
    document.getElementById('btn-doc-walkin')?.classList.toggle('active-preset', docName === 'Walk-In');
  },

  setDoctorPreset(preset) { this.selectDoctor(preset); },

  handlePaymentModeChange(mode) {
    this.currentPaymentMode = mode;
    document.getElementById('pay-mode-lbl-cash')?.classList.toggle('active', mode === 'CASH');
    document.getElementById('pay-mode-lbl-link')?.classList.toggle('active', mode === 'LINK');
    document.getElementById('cash-calculator-panel').style.display = mode === 'CASH' ? 'block' : 'none';
    document.getElementById('link-payment-panel').style.display = mode === 'LINK' ? 'block' : 'none';
    document.getElementById('btn-submit-lab-booking').style.display = mode === 'LINK' ? 'none' : 'block';
  },

  calculateCashChange(val) {
    this.activeCashTendered = Number(val) || 0;
    const calc = this.evaluateBillAndCaptainCredit();
    this.activeChangeReturned = Math.max(0, this.activeCashTendered - calc.finalPayable);
    document.getElementById('disp-change-return-amount').textContent = `₹${this.activeChangeReturned}`;
  },

  /* =========================================================
     VALIDATE FORM & BUILD PENDING BOOKING
     ========================================================= */
  validateAndPrepareBooking() {
    if (this.inPageCart.length === 0) {
      Utils.showToast('Please add at least one test to bill', 'error');
      return null;
    }
    const mobile = String(document.getElementById('cust-mobile-input')?.value || '').replace(/\D/g, '').slice(0, 10);
    const salutation = document.getElementById('cust-salutation-select').value;
    const rawName = String(document.getElementById('cust-name-input')?.value || '').trim();
    const dob = this.normalizeDobForDateInput(document.getElementById('cust-dob-input')?.value || '');
    const age = String(document.getElementById('cust-age-input')?.value || '').trim();
    const gender = document.getElementById('cust-gender-select').value;
    const email = String(document.getElementById('cust-email-input')?.value || '').trim();
    const address = String(document.getElementById('cust-address-input')?.value || '').trim();
    const gpsLocation = String(document.getElementById('cust-gps-input')?.value || '').trim();
    const doctor = String(document.getElementById('cust-doctor-input')?.value || '').trim();

    if (mobile.length !== 10) { Utils.showToast('Enter valid 10-digit mobile number', 'error'); return null; }
    if (!rawName) { Utils.showToast('Enter patient full name', 'error'); return null; }
    if (!age) { Utils.showToast('Age is mandatory', 'error'); return null; }
    if (!address) { Utils.showToast('Home Collection Address is mandatory', 'error'); return null; }
    if (!gpsLocation) { Utils.showToast('Tap "Get Location" to capture customer GPS!', 'error'); return null; }
    if (!doctor) { Utils.showToast('Referring Doctor / Hospital is mandatory', 'error'); return null; }

    const calc = this.evaluateBillAndCaptainCredit();
    return {
      bookingId: `SCDHC${Math.floor(100000 + Math.random() * 900000)}`,
      salutation,
      name: `${salutation} ${rawName}`,
      rawName,
      mobile,
      dob,
      age,
      gender,
      email,
      address,
      gpsLocation,
      doctor,
      customerCategory: this.customerClassification,
      itemsSnapshot: [...this.inPageCart],
      totalMrp: calc.totalMrp,
      subtotal: calc.subtotal,
      regularDiscount: calc.regularDiscount,
      membershipDiscount: calc.membershipDiscount,
      couponDiscount: calc.couponDiscount,
      couponCode: this.appliedCoupon?.code || '',
      doorstepCharge: calc.doorstepCharge,
      finalAmount: calc.finalPayable,
      isMultiVisit: calc.isMultiVisit,
      techEarning: calc.captainEarning,
      earningReason: calc.earningReason,
      visitLabel: calc.captainEarning === 50
        ? 'Same-Day Add-On (₹50)'
        : `${calc.isMultiVisit ? 'Multi-Visit' : 'Single Visit'} (₹${calc.captainEarning})`
    };
  },

  handleCheckoutClick() {
    const data = this.validateAndPrepareBooking();
    if (!data) return;
    this.pendingBookingData = data;

    if (!this.activeCashTendered || this.activeCashTendered < data.finalAmount) {
      Utils.showToast(`Enter Cash Received (minimum ₹${data.finalAmount})`, 'error');
      document.getElementById('cash-tendered-input')?.focus();
      return;
    }

    document.getElementById('conf-cash-tendered').textContent = `₹${this.activeCashTendered}`;
    document.getElementById('conf-grand-total').textContent = `₹${data.finalAmount}`;
    document.getElementById('conf-cash-received').textContent = `₹${this.activeCashTendered}`;
    document.getElementById('conf-change-return').textContent = `₹${this.activeChangeReturned}`;
    document.getElementById('conf-tech-wallet-add').textContent = `+ ₹${data.techEarning}`;
    document.getElementById('cash-confirm-modal').style.display = 'flex';
  },

  confirmCashAndGenerateBill() {
    this.closeModal('cash-confirm-modal');
    if (!this.pendingBookingData) return;
    this.finalizeAndStoreBooking({
      ...this.pendingBookingData,
      cashTendered: this.activeCashTendered,
      changeReturned: this.activeChangeReturned,
      paymentMode: 'CASH',
      paymentStatus: 'PAID',
      isCash: true
    });
  },

  /* =========================================================
     5-MINUTE WHATSAPP RAZORPAY LINK FLOW
     ========================================================= */
  async startWhatsAppPaymentLinkFlow() {
    const data = this.validateAndPrepareBooking();
    if (!data) return;
    this.pendingBookingData = data;
    this.isFinalizingOnlineBill = false;

    const phone = data.mobile;
    Utils.showToast('Generating 5-Minute Razorpay Link (GPay / Card / UPI)...', 'info');

    try {
      const res = await Api.request('createPaymentLink', {
        amount: data.finalAmount,
        bookingId: data.bookingId,
        mobile: phone,
        patientName: data.name,
        email: data.email,
        upi_link: false,
        methods: { upi: true, card: true, emi: true, netbanking: true, wallet: true },
        doctor: data.doctor,
        billedByTechId: this.currentCaptain.id,
        billedByTechName: this.currentCaptain.name
      });

      const linkData = res?.data || res;
      const directUrl = linkData?.shortUrl || linkData?.short_url || linkData?.paymentLinkUrl || '';
      const linkId = linkData?.paymentLinkId || linkData?.id || '';

      if (!directUrl || !linkId) throw new Error(linkData?.message || 'Unable to generate Razorpay payment link.');

      this.activePaymentLinkId = linkId;
      this.activePaymentShortUrl = directUrl;
      this.linkExpiryTimestamp = Date.now() + (5 * 60 * 1000);

      document.getElementById('link-waiting-state').style.display = 'none';
      document.getElementById('link-expired-state').style.display = 'none';
      document.getElementById('link-polling-state').style.display = 'block';

      const testNames = data.itemsSnapshot.map(i => i.name).join(', ');
      const msg =
        `*SELFCARE DIAGNOSTICS - HOME COLLECTION PAYMENT*\n` +
        `----------------------------------------\n` +
        `*Booking ID:* ${data.bookingId}\n` +
        `*Patient:* ${data.name} (${data.age} Yrs / ${data.gender})\n` +
        `*Tests:* ${testNames}\n` +
        `*Total Payable:* *Rs. ${data.finalAmount}*\n` +
        `----------------------------------------\n` +
        `*Tap Link to Pay via GPay / PhonePe / Card / UPI:*\n` +
        `${directUrl}\n\n` +
        `_Note: Link valid for 5 minutes only. Official invoice PDF will be sent right after payment._`;

      window.open(`https://wa.me/91${phone}?text=${encodeURIComponent(msg)}`, '_blank');
      this.startLinkCountdownAndPolling();
    } catch (err) {
      Utils.showToast(`Error: ${err.message}`, 'error');
    }
  },

  startLinkCountdownAndPolling() {
    this.clearLinkTimers();
    const timerDisplay = document.getElementById('link-timer-display');

    this.linkCountdownTimer = setInterval(() => {
      const remMs = Math.max(0, this.linkExpiryTimestamp - Date.now());
      const remSec = Math.floor(remMs / 1000);
      if (timerDisplay) {
        timerDisplay.textContent = `${String(Math.floor(remSec / 60)).padStart(2, '0')}:${String(remSec % 60).padStart(2, '0')}`;
      }
      if (remSec <= 0) this.handlePaymentLinkExpired();
    }, 1000);

    this.linkPollingInterval = setInterval(async () => {
      if (!this.activePaymentLinkId || this.isFinalizingOnlineBill) return;
      try {
        const res = await Api.request('checkPaymentLinkStatus', {
          paymentLinkId: this.activePaymentLinkId,
          bookingId: this.pendingBookingData?.bookingId || ''
        });
        const st = res?.data || res;
        if (st && st.isPaid) {
          await this.completeOnlinePaidBill(st.paymentId || '');
        } else if (st && st.isExpired) {
          this.handlePaymentLinkExpired();
        }
      } catch (e) {}
    }, 3500);
  },

  async manualCheckLinkPayment() {
    if (!this.activePaymentLinkId || this.isFinalizingOnlineBill) return;
    Utils.showToast('Checking live Razorpay status...', 'info');
    try {
      const res = await Api.request('checkPaymentLinkStatus', {
        paymentLinkId: this.activePaymentLinkId,
        bookingId: this.pendingBookingData?.bookingId || ''
      });
      const st = res?.data || res;
      if (st && st.isPaid) {
        await this.completeOnlinePaidBill(st.paymentId || '');
      } else {
        Utils.showToast('Payment not yet completed by customer', 'info');
      }
    } catch (e) {}
  },

  handlePaymentLinkExpired() {
    this.clearLinkTimers();
    this.activePaymentLinkId = null;
    this.activePaymentShortUrl = '';
    this.linkExpiryTimestamp = null;
    document.getElementById('link-polling-state').style.display = 'none';
    document.getElementById('link-expired-state').style.display = 'block';
    Utils.showToast('Payment link expired (5 minutes over).', 'error');
  },

  regeneratePaymentLink() {
    document.getElementById('link-expired-state').style.display = 'none';
    this.startWhatsAppPaymentLinkFlow();
  },

  clearLinkTimers() {
    if (this.linkCountdownTimer) { clearInterval(this.linkCountdownTimer); this.linkCountdownTimer = null; }
    if (this.linkPollingInterval) { clearInterval(this.linkPollingInterval); this.linkPollingInterval = null; }
  },

  async completeOnlinePaidBill(paymentId = '') {
    if (this.isFinalizingOnlineBill || !this.pendingBookingData) return;
    this.isFinalizingOnlineBill = true;
    try {
      this.clearLinkTimers();
      Utils.showToast('Payment Received! Generating bill & saving to Drive...', 'success');
      const dataCopy = { ...this.pendingBookingData };
      await this.finalizeAndStoreBooking({
        ...dataCopy,
        cashTendered: 0,
        changeReturned: 0,
        paymentMode: 'ONLINE_RAZORPAY',
        paymentStatus: 'PAID',
        isCash: false,
        razorpayPaymentId: paymentId
      });
    } finally {
      this.isFinalizingOnlineBill = false;
    }
  },

  /* =========================================================
     FINALIZE BOOKING, SAVE PDF TO DRIVE RECEIPTS & OPEN pdf.html
     ========================================================= */
  async buildVectorInvoicePDF(b) {
    const JsPDFClass = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
    if (!JsPDFClass) return null;
    const doc = new JsPDFClass({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    let y = 16;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text('SELFCARE DIAGNOSTICS - HOME COLLECTION INVOICE', 14, y);
    y += 8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.text(`Invoice No: ${b.bookingId}   |   Date: ${new Date(b.createdAt || Date.now()).toLocaleString('en-IN')}`, 14, y);
    y += 6;
    doc.text(`Patient: ${b.patientName} (${b.dob ? b.dob + ' • ' : ''}${b.patientAge} Yrs / ${b.patientGender})   |   Mobile: +91 ${b.patientPhone}`, 14, y);
    y += 6;
    doc.text(`Address: ${b.address}`, 14, y);
    y += 8;
    (b.items || []).forEach((it, idx) => {
      doc.text(`${idx + 1}. ${it.name} - Rs. ${it.price}`, 14, y);
      y += 6;
    });
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.text(`Home Collection Charge: ${Number(b.doorstepCharge) > 0 ? `Rs. ${b.doorstepCharge}` : 'FREE'}`, 14, y);
    y += 6;
    doc.text(`TOTAL PAID (${b.paymentMode}): Rs. ${b.finalAmount}`, 14, y);
    return doc;
  },

  async uploadReceiptPdfToDrive(b) {
    if (!navigator.onLine || typeof Api === 'undefined') return '';
    try {
      const doc = await this.buildVectorInvoicePDF(b);
      if (!doc) return '';
      const dataUri = doc.output('datauristring');
      const pdfBase64 = dataUri.split(',')[1] || '';
      const fileName = `${String(b.patientName || 'Customer').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_')}_${b.bookingId}.pdf`;

      const res = await Api.request('uploadFileToDrive', {
        folderId: this.RECEIPT_DRIVE_FOLDER_ID,
        fileName,
        mimeType: 'application/pdf',
        base64: pdfBase64,
        bookingId: b.bookingId,
        patientName: b.patientName,
        patientPhone: b.patientPhone,
        fileCategory: 'RECEIPT'
      });
      return res?.fileUrl || res?.data?.fileUrl || '';
    } catch (e) {
      return '';
    }
  },

  async finalizeAndStoreBooking(data) {
    const todayYmd = this.getLocalYmd(new Date());
    const nowIso = new Date().toISOString();
    const fee = Number(data.techEarning || 150);
    const codAmt = data.isCash ? Number(data.finalAmount || 0) : 0;

    if (!this.isExistingMobile) {
      try {
        localStorage.setItem(`selfcare_profile_${data.mobile}`, JSON.stringify({
          id: `SCD_CUST_${data.mobile.slice(-6)}`,
          name: data.rawName,
          salutation: data.salutation,
          mobile: data.mobile,
          dob: data.dob,
          age: data.age,
          gender: data.gender,
          email: data.email,
          address: data.address,
          gpsLocation: data.gpsLocation,
          membership: 'Regular',
          familyMembers: []
        }));
      } catch (e) {}
    }

    try {
      const wKey = `selfcare_hc_wallet_${this.currentCaptain.id}`;
      const w = JSON.parse(localStorage.getItem(wKey) || '{"availableBalance":0,"totalEarned":0,"totalPaidOut":0,"codCashHeld":0,"ledger":[]}');
      w.availableBalance = Number(w.availableBalance || 0) + fee;
      w.totalEarned = Number(w.totalEarned || 0) + fee;
      if (codAmt > 0) {
        w.codCashHeld = Number(w.codCashHeld || 0) + codAmt;
        if (!w.codPendingSinceDate) w.codPendingSinceDate = todayYmd;
        w.cashSettlementStatus = '';
      }
      w.ledger = Array.isArray(w.ledger) ? w.ledger : [];
      w.ledger.unshift({
        id: `TXN${Date.now()}`,
        type: 'CREDIT',
        title: `${data.visitLabel} • ${data.bookingId}`,
        sub: `${data.name} • ${data.isCash ? `Cash ₹${codAmt}` : 'Paid Online'}`,
        amount: fee,
        date: nowIso
      });
      localStorage.setItem(wKey, JSON.stringify(w));
      this.refreshWalletBadge();
    } catch (e) {}

    const bookingRecord = {
      bookingId: data.bookingId,
      salutation: data.salutation,
      patientName: data.name,
      patientPhone: data.mobile,
      patientEmail: data.email || '',
      patientAge: data.age,
      dob: data.dob,
      patientGender: data.gender,
      referringDoctor: data.doctor,
      customerCategory: data.customerCategory,
      bookingSource: 'CAPTAIN_HOME_BOOKING',
      source: 'CAPTAIN_HOME_BOOKING',
      isCaptainDirectBooking: true,
      collectionType: 'home',
      address: data.address,
      gpsLocation: data.gpsLocation,
      items: data.itemsSnapshot,
      totalAmount: data.totalMrp,
      subtotal: data.subtotal,
      membershipDiscount: data.membershipDiscount || 0,
      couponDiscount: data.couponDiscount || 0,
      couponCode: data.couponCode || '',
      doorstepCharge: data.doorstepCharge || 0,
      finalAmount: data.finalAmount,
      cashTendered: data.cashTendered || 0,
      changeReturned: data.changeReturned || 0,
      paymentMode: data.paymentMode,
      paymentStatus: 'PAID',
      isCash: Boolean(data.isCash),
      razorpayPaymentId: data.razorpayPaymentId || '',
      bookingStatus: 'COMPLETED',
      assignedTechId: this.currentCaptain.id,
      assignedTechName: this.currentCaptain.name,
      captainId: this.currentCaptain.id,
      captainName: this.currentCaptain.name,
      techEarning: fee,
      visitLabel: data.visitLabel,
      collectionDate: todayYmd,
      timeSlot: 'Direct Home Collection',
      createdAt: nowIso,
      completedAt: nowIso
    };

    try {
      const compKey = `selfcare_hc_completed_${this.currentCaptain.id}`;
      const comp = JSON.parse(localStorage.getItem(compKey) || '[]');
      comp.unshift(bookingRecord);
      localStorage.setItem(compKey, JSON.stringify(comp));

      const db = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
      db.unshift(bookingRecord);
      localStorage.setItem('selfcare_bookings_db', JSON.stringify(db));

      localStorage.setItem('selfcare_last_generated_receipt', JSON.stringify(bookingRecord));
    } catch (e) {}

    if (navigator.onLine && typeof Api !== 'undefined') {
      (typeof Api.createBooking === 'function' ? Api.createBooking(bookingRecord) : Api.request('createBooking', bookingRecord)).catch(() => {});
      Api.request('completeHomeCollection', {
        bookingId: bookingRecord.bookingId,
        captainId: this.currentCaptain.id,
        captainName: this.currentCaptain.name,
        techId: this.currentCaptain.id,
        techName: this.currentCaptain.name,
        techEarning: fee,
        paymentMode: bookingRecord.paymentMode,
        codCollected: codAmt,
        cashReceivedConfirmed: true
      }).catch(() => {});
    }

    Utils.showToast(`Bill Generated! Saving receipt to Drive & opening invoice...`, 'success');

    const driveUrl = await this.uploadReceiptPdfToDrive(bookingRecord);
    if (driveUrl) {
      bookingRecord.receiptDriveUrl = driveUrl;
      localStorage.setItem('selfcare_last_generated_receipt', JSON.stringify(bookingRecord));
    }

    window.location.href = `pdf.html?bookingId=${encodeURIComponent(bookingRecord.bookingId)}`;
  },

  closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
};

document.addEventListener('DOMContentLoaded', () => NewBookingsApp.init());
