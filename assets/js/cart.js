/* file: assets/js/cart.js */
/**
 * Selfcare Diagnostics - Direct Booking Cart Engine v17.5.0
 * Features:
 * 1. Instant <1s Paint via scd_profile_snapshot_v1 + non-blocking background getAccountBootstrap() sync
 * 2. Persistent Patient Selection: Restores selected patients across tests.html/packages.html round-trips.
 * 3. Instruction-Only When Unassigned: Shows "Select Patient" prompt only when no patient is selected/assigned.
 * 4. Order-Level Home Collection Rules:
 *    - VIP only / Lab / Add-on => ₹0
 *    - VIP + Non-VIP => ₹0 if combined >= ₹400 OR non-VIP >= ₹400; else ₹300 (if Non-VIP has FBS+PPBS) / ₹200
 *    - Non-VIP only => ₹0 if combined >= ₹400; else ₹300 (FBS+PPBS) / ₹200 (single order charge)
 * 5. Referral Minimum ₹500: Enforced only when applying/redeeming referral coupon code.
 * 6. MRP & Diagnostics Savings: Display-only in Order Summary; Test Package Price drives totals.
 * 7. Free Home Collection Nudge: Based on Test Package Price (packagePriceTotal < ₹400).
 * 8. Slide 3 <-> Slide 4 Swapped & Favorite Technician (shown for both, access enabled ONLY for VIP).
 */

const CartPage = {
  PROFILE_SNAPSHOT_KEY: 'scd_profile_snapshot_v1',
  PROFILE_SNAPSHOT_TTL_MS: 10 * 60 * 1000,

  currentSlide: 1,
  totalSlides: 4,
  cart: [],
  familyMembers: [],
  favoriteTechnicians: [],

  selectedPatientIds: [],
  selectedPatientId: '',
  selectedPatientName: '',
  selectedPatientPhone: '',
  selectedPatientEmail: '',
  selectedPatientRelation: '',
  selectedPatientAge: '',
  selectedPatientGender: '',

  editingPatientId: 'SELF',

  selectedSlotDay: 'Today',
  selectedTimeSlot: '',

  selectedPaymentMode: 'online',
  collectionType: 'home',
  doorstepCharge: 0,
  selectedFavoriteTechnician: '',

  currentPickupAddress: 'Chennai, Tamil Nadu',
  currentPickupLocation: 'Not set',

  isAddonMode: false,
  addonBookingId: null,
  addonBooking: null,
  existingBookingItems: [],

  appliedReferral: null,
  isProcessingCheckout: false,

  HOME_COLLECTION_THRESHOLD: 400,
  REFERRAL_MIN_BOOKING: 500,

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
      const prefix = this.getSessionTokenPrefix();
      if (!prefix) return null;
      const raw = localStorage.getItem(this.PROFILE_SNAPSHOT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.token !== prefix) return null;
      if (Date.now() - Number(parsed.ts || 0) > this.PROFILE_SNAPSHOT_TTL_MS) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  },

  syncProfileSnapshot(currentUser, nonSelfMembers) {
    try {
      const prefix = this.getSessionTokenPrefix();
      if (!prefix) return;
      const existing = this.loadProfileSnapshot() || {};
      localStorage.setItem(this.PROFILE_SNAPSHOT_KEY, JSON.stringify({
        token: prefix,
        ts: Date.now(),
        currentUser: currentUser || existing.currentUser || null,
        familyMembers: Array.isArray(nonSelfMembers) ? nonSelfMembers : (existing.familyMembers || []),
        membershipInfo: existing.membershipInfo || null
      }));
      localStorage.removeItem('scd_reports_snapshot_v1');
    } catch (e) {}
  },

  unwrapResponse(res) {
    if (!res || typeof res !== 'object') return res;
    if (res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
      return { ...res, ...res.data };
    }
    return res;
  },

  getLocalYmd(dateObj = new Date()) {
    const dt = (dateObj instanceof Date && !isNaN(dateObj.getTime())) ? dateObj : new Date();
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  },

  formatMoney(amount) {
    const val = Number(amount) || 0;
    if (typeof Utils !== 'undefined' && typeof Utils.formatCurrency === 'function') {
      return Utils.formatCurrency(val);
    }
    return '₹' + Math.round(val).toLocaleString('en-IN');
  },

  safeEscape(str) {
    if (typeof Utils !== 'undefined' && typeof Utils.escapeHtml === 'function') {
      return Utils.escapeHtml(str);
    }
    return String(str || '').replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
    }[m]));
  },

  safeUrl(url, fallback = '') {
    const raw = String(url || '').trim();
    if (/^https?:\/\//i.test(raw)) return this.safeEscape(raw);
    return fallback;
  },

  getPrimaryUserMobile() {
    try {
      const snap = this.loadProfileSnapshot();
      const user = (typeof Auth !== 'undefined' && Auth.getUser && Auth.getUser()) || snap?.currentUser || {};
      return String(user.mobile || user.phone || localStorage.getItem('selfcare_active_user') || '7010174890')
        .replace(/\D/g, '')
        .slice(-10);
    } catch (e) {
      return '7010174890';
    }
  },

  isMemberVIP(patientId, memberObj = null) {
    if (typeof Utils !== 'undefined' && typeof Utils.isPatientVIP === 'function') {
      if (Utils.isPatientVIP(memberObj || patientId)) return true;
    }
    if (memberObj && String(memberObj.membership || '').toLowerCase() === 'membership') {
      if (!memberObj.expiryDate) return true;
      return new Date(memberObj.expiryDate) > new Date();
    }
    const pid = String(patientId || '').toUpperCase();
    const found = (this.familyMembers || []).find(m => m && String(m.id).toUpperCase() === pid);
    if (found && String(found.membership || '').toLowerCase() === 'membership') {
      if (!found.expiryDate) return true;
      return new Date(found.expiryDate) > new Date();
    }
    return false;
  },

  hasAnyVipSelected() {
    const ids = (this.selectedPatientIds || []).map(id => String(id).toUpperCase());
    if (ids.some(id => this.isMemberVIP(id))) return true;
    return (this.cart || []).some(item => {
      if (!item || item.isExistingBookingItem || item.isExistingLocked) return false;
      return this.isMemberVIP(item.patientId || '');
    });
  },

  calculateAge(dobOrAge) {
    if (!dobOrAge) return '';
    if (dobOrAge instanceof Date && !isNaN(dobOrAge.getTime())) {
      dobOrAge = this.getLocalYmd(dobOrAge);
    }
    const cleanStr = String(dobOrAge).trim().replace(/^'/, '');
    if (!cleanStr) return '';

    const num = Number(cleanStr);
    if (!isNaN(num) && num > 0 && num < 125 && !cleanStr.includes('-') && !cleanStr.includes('/')) {
      return String(Math.floor(num));
    }

    let birthDate = null;
    const ymdMatch = cleanStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (ymdMatch) {
      birthDate = new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]));
    } else if (/^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(cleanStr)) {
      const parts = cleanStr.split(/[/-]/);
      birthDate = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
    } else {
      const d2 = new Date(cleanStr);
      if (!isNaN(d2.getTime())) birthDate = d2;
    }

    if (!birthDate || isNaN(birthDate.getTime())) return '';

    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return (age >= 0 && age < 125) ? String(age) : '';
  },

  getNewTestsSubtotal() {
    return this.cart.reduce((sum, item) => {
      if (!item || item.isExistingBookingItem || item.isExistingLocked) return sum;
      return sum + Number(item.price || item.OfferPrice || 0);
    }, 0);
  },

  getItemTestSignature(item) {
    if (!item) return '';
    const name = String(item.name || item.TestName || item.PackageName || '').trim().toUpperCase();
    const code = String(item.code || item.TestCode || item.PackageCode || item.id || '').trim().toUpperCase();
    return `${code} ${name}`;
  },

  isFBSTest(item) {
    const sig = this.getItemTestSignature(item);
    return (
      sig === 'FBS' || sig.includes(' FBS ') || sig.startsWith('FBS ') || sig.endsWith(' FBS') ||
      sig.includes('(FBS)') || sig.includes('FASTING BLOOD SUGAR') || sig.includes('FASTING BLOOD GLUCOSE') || sig.includes('FASTING GLUCOSE')
    );
  },

  isPPBSTest(item) {
    const sig = this.getItemTestSignature(item);
    return (
      sig === 'PPBS' || sig.includes(' PPBS ') || sig.startsWith('PPBS ') || sig.endsWith(' PPBS') ||
      sig.includes('(PPBS)') || sig.includes('POST PRANDIAL') || sig.includes('POST-PRANDIAL') ||
      sig.includes('POSTPRANDIAL') || sig.includes('T0009') || sig.includes('SCDT0009')
    );
  },

  isRBSTest(item) {
    const sig = this.getItemTestSignature(item);
    return (
      sig === 'RBS' || sig.includes(' RBS ') || sig.startsWith('RBS ') || sig.endsWith(' RBS') ||
      sig.includes('(RBS)') || sig.includes('RANDOM BLOOD SUGAR') || sig.includes('RANDOM BLOOD GLUCOSE') || sig.includes('RANDOM GLUCOSE')
    );
  },

  isMultiVisitSugarCombo(items = []) {
    const hasFBS = items.some(i => this.isFBSTest(i));
    const hasPPBS = items.some(i => this.isPPBSTest(i));
    return hasFBS && hasPPBS;
  },

  evaluateHomeCollectionRule(subtotalAfterReferral = 0) {
    if (this.isAddonMode || this.collectionType === 'lab' || !this.cart.length) {
      return {
        charge: 0,
        rule: 'FREE_NO_COLLECTION',
        label: 'Doorstep Sample Collection:',
        badge: 'Collection Charge: FREE (₹0)'
      };
    }

    const newItems = this.cart.filter(i => i && !i.isExistingBookingItem && !i.isExistingLocked);
    if (!newItems.length) {
      return {
        charge: 0,
        rule: 'FREE_NO_ITEMS',
        label: 'Doorstep Sample Collection:',
        badge: 'Collection Charge: FREE (₹0)'
      };
    }

    const vipItems = newItems.filter(i => this.isMemberVIP(i.patientId || ''));
    const nonVipItems = newItems.filter(i => !this.isMemberVIP(i.patientId || ''));

    if (vipItems.length > 0 && nonVipItems.length === 0) {
      return {
        charge: 0,
        rule: 'FREE_VIP_ONLY',
        label: 'Doorstep Sample Collection:',
        badge: 'Collection Charge: FREE (👑 VIP)'
      };
    }

    const combinedTotal = Number(subtotalAfterReferral) || 0;
    const nonVipSubtotal = nonVipItems.reduce((sum, it) => sum + Number(it.price || it.OfferPrice || 0), 0);

    if (vipItems.length > 0 && nonVipItems.length > 0) {
      if (combinedTotal >= this.HOME_COLLECTION_THRESHOLD || nonVipSubtotal >= this.HOME_COLLECTION_THRESHOLD) {
        return {
          charge: 0,
          rule: 'FREE_MIXED_ABOVE_400',
          label: 'Doorstep Sample Collection:',
          badge: 'Collection Charge: FREE (₹400+)'
        };
      }
    } else if (combinedTotal >= this.HOME_COLLECTION_THRESHOLD) {
      return {
        charge: 0,
        rule: 'FREE_COMBINED_ABOVE_400',
        label: 'Doorstep Sample Collection:',
        badge: 'Collection Charge: FREE (₹400+)'
      };
    }

    const charge = this.isMultiVisitSugarCombo(nonVipItems) ? 300 : 200;
    return {
      charge,
      rule: charge === 300 ? 'SINGLE_ORDER_MULTI_300' : 'SINGLE_ORDER_200',
      label: charge === 300 ? 'Doorstep Collection (₹300 - Multiple Visit):' : 'Doorstep Collection (₹200 - Single Visit):',
      badge: `Doorstep Charge: ₹${charge} (${charge === 300 ? 'Multiple Visit' : 'Single Visit'})`
    };
  },

  loadFavoriteTechnicians() {
    try {
      const stored = localStorage.getItem('selfcare_favorite_technicians');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.favoriteTechnicians = parsed;
        }
      }
    } catch (e) {}

    if (!this.favoriteTechnicians.length) {
      this.favoriteTechnicians = [
        { id: 'TECH_01', name: 'Suresh K (Senior Phlebotomist)', zone: 'ECR / Vettuvankeni' },
        { id: 'TECH_02', name: 'Karthik R (Home Collection Lead)', zone: 'OMR / Neelankarai' },
        { id: 'TECH_03', name: 'Priya M (Female Phlebotomist)', zone: 'ECR & OMR' }
      ];
    }

    const savedFav = sessionStorage.getItem('selfcare_favorite_technician') || localStorage.getItem('selfcare_favorite_technician') || '';
    this.selectedFavoriteTechnician = savedFav;
  },

  async init() {
    try {
      this.detectAddonBookingMode();
      this.loadPatientAndAddressData();
      this.loadFavoriteTechnicians();
      this.loadCartData();
      this.loadAppliedReferral();
      this.restorePersistedWizardState();

      this.populateTimeSlotsDropdown();
      this.renderFavoriteTechnicianUI();
      this.renderCartUI();
      this.updateCartBadgeUI();

      this.goToSlide(1, true);

      if (navigator.onLine) {
        this.syncAccountBootstrapBackground().catch(() => {});
      }
    } catch (err) {
      console.error('CartPage init error:', err);
      const activeSec = document.getElementById('active-cart-section');
      const emptySec = document.getElementById('empty-cart-section');
      if (this.cart && this.cart.length > 0) {
        if (activeSec) activeSec.style.display = 'block';
        if (emptySec) emptySec.style.display = 'none';
      } else {
        if (emptySec) emptySec.style.display = 'flex';
        if (activeSec) activeSec.style.display = 'none';
      }
    }
  },

  async syncAccountBootstrapBackground() {
    if (typeof Api === 'undefined' || typeof Api.getAccountBootstrap !== 'function') return;

    if (typeof Auth !== 'undefined' && typeof Auth.checkSession === 'function') {
      await Auth.checkSession().catch(() => null);
    }

    const authUser = (typeof Auth !== 'undefined' && Auth.getUser && Auth.getUser()) || {};
    const activeMobile = String(authUser.mobile || this.getPrimaryUserMobile() || '').replace(/\D/g, '').slice(-10);
    const activeUserId = String(authUser.userId || (activeMobile ? `SCD_${activeMobile}` : '')).trim();
    if (!activeMobile && !activeUserId) return;

    const rawBoot = await Api.getAccountBootstrap({
      userId: activeUserId,
      primaryUserId: activeUserId,
      mobile: activeMobile,
      primaryMobile: activeMobile
    }, true).catch(() => null);

    const boot = this.unwrapResponse(rawBoot);
    if (!boot || typeof boot !== 'object' || (!boot.profile && !boot.familyMembers && !boot.membership)) return;

    const prof = (boot.profile && typeof boot.profile === 'object') ? boot.profile : (boot.user || authUser || {});
    const mem = (boot.membership && typeof boot.membership === 'object') ? boot.membership : {};
    const famRaw = Array.isArray(boot.familyMembers) ? boot.familyMembers : [];

    const resolvedMobile = String(prof.mobile || prof.Mobile || activeMobile || '').replace(/\D/g, '').slice(-10);
    const isSelfVip = mem.isPrimaryVip === true || mem.isMember === true || String(mem.membership || prof.membership || '').toLowerCase() === 'membership';
    const selfMembership = isSelfVip ? 'Membership' : 'Regular';
    const selfExpiry = mem.expiryDate || mem.primaryExpiry || prof.membershipExpiry || null;
    const salutation = String(prof.salutation || prof.Salutation || '').trim();
    const rawName = String(prof.name || prof.Name || authUser.name || 'Customer (Self)').trim();
    const formattedSelfName = (salutation && !rawName.toLowerCase().startsWith(salutation.toLowerCase()))
      ? `${salutation} ${rawName}`
      : rawName;

    const selfPatient = {
      id: 'SELF',
      name: formattedSelfName,
      relation: 'Self',
      mobile: resolvedMobile,
      email: String(prof.email || prof.Email || '').trim().toLowerCase(),
      age: this.calculateAge(prof.dob || prof.DOB || prof.age || prof.Age || ''),
      gender: prof.gender || prof.Gender || 'Male',
      address: prof.address || prof.Address || this.currentPickupAddress || 'Chennai, Tamil Nadu',
      location: prof.location || prof.Location || this.currentPickupLocation || 'Not set',
      membership: selfMembership,
      expiryDate: selfExpiry
    };

    const coveredIds = Array.isArray(mem.paidFamilyMemberIds || mem.coveredMembers)
      ? (mem.paidFamilyMemberIds || mem.coveredMembers).map(x => String(typeof x === 'object' ? (x.id || x.memberId || x.MemberID) : x).toUpperCase())
      : [];

    const normalizedFam = famRaw.filter(Boolean).map((m, idx) => {
      const mId = String(m.id || m.MemberID || m.memberId || `FAM_${idx}`).trim();
      const mSal = String(m.salutation || m.Salutation || '').trim();
      const mName = String(m.name || m.Name || 'Member').trim();
      const displayMName = (mSal && !mName.toLowerCase().startsWith(mSal.toLowerCase())) ? `${mSal} ${mName}` : mName;
      const mIsVip = coveredIds.includes(mId.toUpperCase()) || String(m.membership || m.Membership || '').toLowerCase() === 'membership';

      return {
        id: mId,
        name: displayMName,
        relation: m.relation || m.Relation || 'Family',
        mobile: String(m.mobile || m.Mobile || '').replace(/\D/g, '').slice(-10),
        email: String(m.email || m.Email || '').trim().toLowerCase(),
        age: this.calculateAge(m.dob || m.DOB || m.age || m.Age || ''),
        gender: m.gender || m.Gender || '',
        address: m.address || m.Address || '',
        location: m.location || m.Location || '',
        membership: mIsVip ? 'Membership' : 'Regular',
        expiryDate: m.expiryDate || m.MembershipExpiry || null
      };
    });

    this.familyMembers = [selfPatient, ...normalizedFam];
    if (!this.isAddonMode) {
      this.currentPickupAddress = selfPatient.address;
      this.currentPickupLocation = selfPatient.location;
      this.syncPrimaryPatientDetails();
    }

    if (typeof Auth !== 'undefined' && typeof Auth.setMemoryUser === 'function') {
      Auth.setMemoryUser({
        ...authUser,
        userId: prof.userId || prof.UserID || activeUserId,
        salutation,
        name: rawName,
        mobile: resolvedMobile,
        email: selfPatient.email,
        gender: selfPatient.gender,
        address: selfPatient.address,
        location: selfPatient.location,
        membership: selfMembership,
        membershipExpiry: selfExpiry
      });
    }

    if (resolvedMobile) {
      try {
        localStorage.setItem('selfcare_active_user', resolvedMobile);
        localStorage.setItem(`selfcare_family_${resolvedMobile}`, JSON.stringify(normalizedFam));
        localStorage.setItem('selfcare_family_members', JSON.stringify(normalizedFam));
      } catch (e) {}
    }

    this.syncProfileSnapshot({
      userId: prof.userId || prof.UserID || activeUserId,
      salutation,
      name: rawName,
      mobile: resolvedMobile,
      email: selfPatient.email,
      dob: prof.dob || prof.DOB || '',
      age: selfPatient.age,
      gender: selfPatient.gender,
      address: selfPatient.address,
      location: selfPatient.location,
      membership: selfMembership,
      membershipExpiry: selfExpiry
    }, normalizedFam);

    if (this.cart && this.cart.length > 0) {
      this.renderPatientChips();
      this.renderSelectedPatientCard();
      this.renderItemsList();
      this.renderFavoriteTechnicianUI();
      this.calculateBillSummary();
    }
  },

  safeShowToast(message, type = 'info') {
    if (typeof Utils !== 'undefined' && Utils.showToast) {
      Utils.showToast(message, type);
    } else {
      console.log(`[Cart:${type}]`, message);
    }
  },

  loadAppliedReferral() {
    try {
      const raw = localStorage.getItem('selfcare_applied_referral_coupon');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && (parsed.percent > 0 || parsed.code)) {
          this.appliedReferral = parsed;
        }
      }
    } catch (e) {
      this.appliedReferral = null;
    }
  },

  async applyReferralCode() {
    const input = document.getElementById('cart-referral-input');
    const code = (input ? input.value : '').trim().toUpperCase();

    if (!code) {
      this.safeShowToast('Referral code enter pannunga!', 'error');
      return;
    }

    const myMobile = this.getPrimaryUserMobile();
    const myOwnCode = `SCD${myMobile.slice(-6)}`;

    if (code === myOwnCode) {
      this.safeShowToast('Ungaludaiya sontha referral code-ah neengale use panna mudiyathu!', 'error');
      return;
    }

    const subtotal = this.getNewTestsSubtotal();
    if (subtotal < this.REFERRAL_MIN_BOOKING) {
      this.safeShowToast(`Referral code kedaikka minimum ₹${this.REFERRAL_MIN_BOOKING} booking thevai!`, 'error');
      return;
    }

    const applyBtn = document.querySelector('.referral-apply-btn');
    if (applyBtn) {
      applyBtn.disabled = true;
      applyBtn.textContent = 'Verifying...';
    }

    try {
      if (!navigator.onLine) {
        throw new Error('Internet connection thevai referral code verify seiya.');
      }

      let res = null;
      if (typeof Api !== 'undefined' && typeof Api.request === 'function') {
        res = await Api.request('validateReferralCode', {
          code: code,
          mobile: myMobile,
          amount: subtotal
        });
      } else {
        throw new Error('API gateway connection unavailable');
      }

      if (!res || res.status !== 'success' || !res.valid) {
        throw new Error((res && res.message) ? res.message : 'Invalid Referral Code! Indha code database-il illai.');
      }

      this.appliedReferral = {
        code: code,
        referrerMobile: res.referrerMobile || '',
        referrerName: res.referrerName || 'Referrer',
        percent: res.discountPercent || 10,
        maxDiscountCap: res.maxCap || 2499,
        appliedAt: new Date().toISOString()
      };

      localStorage.setItem('selfcare_applied_referral_coupon', JSON.stringify(this.appliedReferral));
      this.safeShowToast('Verified! 10% Referral Discount Applied ✓', 'success');

      this.calculateBillSummary();
      this.renderReferralUI();
    } catch (err) {
      let errMsg = err.message || 'Referral verification failed';
      if (errMsg.includes('Failed to fetch') || errMsg.includes('timed out')) {
        errMsg = 'Server connecting... Please tap Apply again in 5 seconds.';
      }
      this.safeShowToast(errMsg, 'error');
      if (input) input.focus();
    } finally {
      if (applyBtn) {
        applyBtn.disabled = false;
        applyBtn.textContent = 'Apply';
      }
    }
  },

  removeReferralCode() {
    this.appliedReferral = null;
    localStorage.removeItem('selfcare_applied_referral_coupon');
    this.safeShowToast('Referral discount removed', 'info');
    this.calculateBillSummary();
    this.renderReferralUI();
  },

  renderReferralUI() {
    const inputRow = document.getElementById('referral-input-row');
    const activeBadge = document.getElementById('referral-active-badge');
    const titleEl = document.getElementById('applied-ref-title');
    const subEl = document.getElementById('applied-ref-sub');
    const tagEl = document.getElementById('referral-status-tag');
    if (tagEl) tagEl.textContent = `Min ₹${this.REFERRAL_MIN_BOOKING} on Code`;

    if (this.appliedReferral && this.appliedReferral.percent > 0) {
      if (inputRow) inputRow.style.display = 'none';
      if (activeBadge) activeBadge.style.display = 'flex';
      if (titleEl) titleEl.textContent = `🎉 ${this.appliedReferral.percent}% Referral Discount (${this.appliedReferral.code})`;
      if (subEl) subEl.textContent = `Max cap ₹${this.appliedReferral.maxDiscountCap || 2499} • Min ₹${this.REFERRAL_MIN_BOOKING} spend`;
    } else {
      if (inputRow) inputRow.style.display = 'flex';
      if (activeBadge) activeBadge.style.display = 'none';
      const input = document.getElementById('cart-referral-input');
      if (input) input.value = '';
    }
  },

  restorePersistedWizardState() {
    if (this.isAddonMode) return;

    try {
      const savedCollection = sessionStorage.getItem('selfcare_cart_collection_type');
      this.selectCollectionType(savedCollection || 'home', false);

      const restored = new Set();
      try {
        const savedPatients = sessionStorage.getItem('selfcare_cart_patient_ids');
        if (savedPatients) {
          const parsed = JSON.parse(savedPatients);
          if (Array.isArray(parsed)) {
            parsed.forEach(id => {
              if (id) restored.add(String(id).toUpperCase());
            });
          }
        }
      } catch (e) {}

      this.cart.forEach(item => {
        if (item && item.patientId) {
          restored.add(String(item.patientId).toUpperCase());
        }
      });

      this.selectedPatientIds = [...restored];
      this.syncPrimaryPatientDetails();

      const savedSlotDay = sessionStorage.getItem('selfcare_cart_slot_day');
      if (savedSlotDay) {
        this.selectSlotDay(savedSlotDay, false);
      }

      const savedTimeSlot = sessionStorage.getItem('selfcare_cart_time_slot');
      if (savedTimeSlot) {
        this.selectedTimeSlot = savedTimeSlot;
        const selectEl = document.getElementById('cart-slot-select');
        if (selectEl) selectEl.value = savedTimeSlot;
      }

      const savedPayment = sessionStorage.getItem('selfcare_cart_payment_mode');
      if (savedPayment) {
        this.selectPaymentMode(savedPayment, false);
      }
    } catch (e) {
      console.warn('Could not restore wizard state:', e);
    }
  },

  clearPersistedWizardState() {
    try {
      ['selfcare_cart_slide', 'selfcare_cart_collection_type', 'selfcare_cart_payment_mode',
       'selfcare_cart_patient_ids', 'selfcare_cart_patient_id', 'selfcare_cart_slot_day',
       'selfcare_cart_time_slot', 'selfcare_target_patient_id', 'selfcare_favorite_technician']
        .forEach(k => sessionStorage.removeItem(k));
    } catch (e) {}
  },

  navigateToAddItems(patientId, type) {
    const targetId = patientId || this.selectedPatientId || 'SELF';
    sessionStorage.setItem('selfcare_target_patient_id', targetId);
    sessionStorage.setItem('selfcare_cart_slide', '1');
    sessionStorage.setItem('selfcare_cart_patient_ids', JSON.stringify(this.selectedPatientIds));

    const targetUrl = (type === 'packages') ? 'packages.html' : 'tests.html';
    window.location.href = `${targetUrl}?patientId=${encodeURIComponent(targetId)}`;
  },

  goToSlide(slideIndex, force = false) {
    if (slideIndex < 1 || slideIndex > this.totalSlides) return;

    if (!force) {
      if (slideIndex > 1 && (!this.cart || this.cart.length === 0)) {
        this.safeShowToast('Your cart is empty', 'error');
        return;
      }
      if (slideIndex > 1 && !this.isAddonMode && (!this.selectedPatientIds || this.selectedPatientIds.length === 0)) {
        this.safeShowToast('Please select a patient (Self or Family member) first', 'error');
        return;
      }
      if (slideIndex > 2 && !this.isAddonMode) {
        if (!this.selectedPatientPhone || this.selectedPatientPhone.length !== 10) {
          this.selectedPatientPhone = this.getPrimaryUserMobile() || '7010174890';
        }
        if (!this.selectedTimeSlot) {
          this.safeShowToast('Please select a 30-minute collection time slot', 'error');
          return;
        }
      }
      if (slideIndex > 3 && !this.collectionType) {
        this.safeShowToast('Please select Home Pickup or Lab Walk-in', 'error');
        return;
      }
    }

    this.currentSlide = slideIndex;

    if (!this.isAddonMode && this.cart.length > 0) {
      sessionStorage.setItem('selfcare_cart_slide', String(slideIndex));
    }

    for (let i = 1; i <= this.totalSlides; i++) {
      const slideEl = document.getElementById(`cart-slide-${i}`);
      if (slideEl) slideEl.classList.toggle('active', i === slideIndex);
    }

    if (slideIndex === 2) {
      this.renderSelectedPatientCard();
    }
    if (slideIndex === 3) {
      this.renderFavoriteTechnicianUI();
    }

    this.updateBottomControlBarUI();

    if (this.isAddonMode) {
      this.applyAddonLocksToUI();
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  applyAddonLocksToUI() {
    if (!this.isAddonMode) return;

    document.querySelectorAll('.patient-chip').forEach(el => {
      el.style.pointerEvents = 'none';
      el.style.opacity = '0.9';
    });

    const homeCard = document.getElementById('card-mode-home');
    const labCard = document.getElementById('card-mode-lab');
    if (homeCard) { homeCard.style.pointerEvents = 'none'; homeCard.style.opacity = '0.85'; }
    if (labCard) { labCard.style.pointerEvents = 'none'; labCard.style.opacity = '0.85'; }

    const todayBtn = document.getElementById('slot-day-today');
    const tomorrowBtn = document.getElementById('slot-day-tomorrow');
    const slotSelect = document.getElementById('cart-slot-select');
    if (todayBtn) todayBtn.style.pointerEvents = 'none';
    if (tomorrowBtn) tomorrowBtn.style.pointerEvents = 'none';
    if (slotSelect) slotSelect.disabled = true;

    const editAddrBtn = document.getElementById('edit-address-btn');
    if (editAddrBtn) editAddrBtn.style.display = 'none';
  },

  updateBottomControlBarUI() {
    const backBtn = document.getElementById('bar-back-btn');
    const nextBtn = document.getElementById('floating-action-btn');

    if (!backBtn || !nextBtn) return;

    if (this.currentSlide === 1) {
      backBtn.style.visibility = this.isAddonMode ? 'visible' : 'hidden';
      if (this.isAddonMode) {
        backBtn.textContent = '✕ Exit';
        backBtn.classList.add('exit-bar-btn');
      } else {
        backBtn.classList.remove('exit-bar-btn');
      }
    } else {
      backBtn.style.visibility = 'visible';
      backBtn.textContent = '← Back';
      backBtn.classList.remove('exit-bar-btn');
    }

    const newTestsCount = this.cart.filter(i => i && !i.isExistingBookingItem && !i.isExistingLocked).length;
    const hasPatient = this.isAddonMode || (this.selectedPatientIds && this.selectedPatientIds.length > 0);

    if (this.currentSlide === 1) {
      nextBtn.textContent = !hasPatient
        ? 'Select Patient First'
        : (this.isAddonMode ? 'Confirm & Review Tests ➔' : 'Schedule & Address ➔');
      nextBtn.disabled = this.isAddonMode ? (newTestsCount === 0) : (this.cart.length === 0 || !hasPatient);
    } else if (this.currentSlide === 2) {
      nextBtn.textContent = 'Select Collection ➔';
      nextBtn.disabled = false;
    } else if (this.currentSlide === 3) {
      nextBtn.textContent = this.isAddonMode ? 'Review & Confirm ➔' : 'Payment Method ➔';
      nextBtn.disabled = !this.collectionType;
    } else if (this.currentSlide === 4) {
      nextBtn.textContent = this.isAddonMode
        ? 'Confirm & Add to Visit ➔'
        : (this.selectedPaymentMode === 'online' ? 'Pay Online & Confirm ➔' : 'Confirm Booking ➔');
      nextBtn.disabled = !this.selectedPaymentMode;
    }
  },

  handleBarBack() {
    if (this.isAddonMode) {
      if (this.currentSlide === 1) {
        this.exitAddonMode();
        return;
      }
      if (this.currentSlide === 3) {
        this.goToSlide(1);
        return;
      }
    }

    if (this.currentSlide > 1) {
      this.goToSlide(this.currentSlide - 1);
    }
  },

  handleFloatingActionButton() {
    if (this.currentSlide === 1) {
      const newTestsCount = this.cart.filter(i => i && !i.isExistingBookingItem && !i.isExistingLocked).length;
      if (this.isAddonMode) {
        if (newTestsCount === 0) {
          this.safeShowToast('Please add at least one new test to this booking visit', 'info');
          window.location.href = 'tests.html';
          return;
        }
        this.goToSlide(3);
        return;
      }
      if (!this.cart || this.cart.length === 0) {
        this.safeShowToast('Your cart is empty', 'error');
        return;
      }
      if (!this.selectedPatientIds || this.selectedPatientIds.length === 0) {
        this.safeShowToast('Select a patient (Self or Family member) to continue', 'error');
        return;
      }
      this.goToSlide(2);
    } else if (this.currentSlide === 2) {
      if (!this.selectedPatientPhone || this.selectedPatientPhone.length !== 10) {
        this.selectedPatientPhone = this.getPrimaryUserMobile() || '7010174890';
      }
      if (!this.selectedTimeSlot) {
        this.safeShowToast('Please select a 30-minute collection time slot', 'error');
        return;
      }
      this.goToSlide(3);
    } else if (this.currentSlide === 3) {
      if (!this.collectionType) {
        this.safeShowToast('Please select Home Pickup or Lab Walk-in', 'error');
        return;
      }
      this.goToSlide(4);
    } else if (this.currentSlide === 4) {
      if (!this.selectedPaymentMode) {
        this.safeShowToast('Please select a payment method', 'error');
        return;
      }
      this.handleProceedToCheckout();
    }
  },

  selectCollectionType(type, persist = true) {
    if (this.isAddonMode) {
      this.safeShowToast('Collection mode is locked to existing booking appointment', 'info');
      return;
    }

    this.collectionType = type;
    if (persist) {
      sessionStorage.setItem('selfcare_cart_collection_type', type);
    }

    if (type !== 'home') {
      this.selectedFavoriteTechnician = '';
      sessionStorage.removeItem('selfcare_favorite_technician');
    }

    const homeCard = document.getElementById('card-mode-home');
    const labCard = document.getElementById('card-mode-lab');
    const cashLabel = document.getElementById('cash-payment-label-text');
    const cashSub = document.getElementById('cash-payment-sub-text');

    if (homeCard) homeCard.classList.toggle('active', type === 'home');
    if (labCard) labCard.classList.toggle('active', type === 'lab');

    if (type === 'home') {
      if (cashLabel) cashLabel.textContent = 'Cash on Collection';
      if (cashSub) cashSub.textContent = 'Pay phlebotomist directly at doorstep during sample pickup';
    } else {
      if (cashLabel) cashLabel.textContent = 'Pay Cash at Lab Counter';
      if (cashSub) cashSub.textContent = 'Pay directly at diagnostic center cash counter during sample visit';
    }

    this.renderFavoriteTechnicianUI();
    this.calculateBillSummary();
    this.renderSelectedPatientCard();
    this.updateBottomControlBarUI();
  },

  renderFavoriteTechnicianUI() {
    const box = document.getElementById('vip-favorite-tech-box');
    const select = document.getElementById('favorite-technician-select');
    const noteEl = document.getElementById('favorite-tech-locked-note');
    if (!box) return;

    if (this.collectionType !== 'home') {
      box.style.display = 'none';
      if (noteEl) noteEl.style.display = 'none';
      return;
    }

    box.style.display = 'block';
    const isVip = this.hasAnyVipSelected();

    if (!isVip) {
      this.selectedFavoriteTechnician = '';
      sessionStorage.removeItem('selfcare_favorite_technician');
    }

    if (select) {
      select.disabled = !isVip;
      select.innerHTML = [
        '<option value="">Auto-assign best available technician</option>',
        ...this.favoriteTechnicians.map(t =>
          `<option value="${this.safeEscape(t.id)}" ${this.selectedFavoriteTechnician === t.id ? 'selected' : ''}>⭐ ${this.safeEscape(t.name)} (${this.safeEscape(t.zone || 'Chennai')})</option>`
        )
      ].join('');
    }

    if (noteEl) {
      noteEl.style.display = 'block';
      noteEl.textContent = isVip
        ? '👑 VIP Membership active: You can choose your favorite technician.'
        : '🔒 Locked for Non-VIP: Upgrade to VIP Membership to choose your favorite technician.';
    }
  },

  handleFavoriteTechnicianChange(val) {
    if (!this.hasAnyVipSelected() || this.collectionType !== 'home') {
      this.selectedFavoriteTechnician = '';
      this.safeShowToast('Favorite Technician is available only for VIP Membership', 'info');
      return;
    }
    this.selectedFavoriteTechnician = String(val || '');
    sessionStorage.setItem('selfcare_favorite_technician', this.selectedFavoriteTechnician);
    localStorage.setItem('selfcare_favorite_technician', this.selectedFavoriteTechnician);
  },

  calculateDoorstepCharge(subtotal = null) {
    if (this.isAddonMode || this.collectionType === 'lab' || !this.cart.length) return 0;
    const effectiveSubtotal = subtotal !== null ? Number(subtotal) : this.getNewTestsSubtotal();
    return this.evaluateHomeCollectionRule(effectiveSubtotal).charge;
  },

  updateHomeCollectionBadge(subtotalNewTests, ruleInfo = null) {
    const badge = document.getElementById('home-collection-badge-tag');
    if (!badge) return;

    if (this.isAddonMode) {
      badge.textContent = 'Doorstep Collection: FREE (Clubbed Visit)';
      badge.classList.add('free-tag');
      return;
    }

    const info = ruleInfo || this.evaluateHomeCollectionRule(subtotalNewTests);
    badge.textContent = info.badge;
    badge.classList.toggle('free-tag', info.charge === 0);
  },

  calculateBillSummary() {
    let packagePriceTotal = 0;
    let totalGrossMrp = 0;
    let totalVipDiscount = 0;

    this.cart.forEach(item => {
      if (!item || item.isExistingBookingItem || item.isExistingLocked) return;

      const pId = item.patientId || '';
      const isItemVip = pId ? this.isMemberVIP(pId) : false;

      const itemPrice = Number(item.price || item.OfferPrice || 0);
      const mrp = Number(item.mrp || item.MRP || itemPrice);

      packagePriceTotal += itemPrice;
      totalGrossMrp += mrp;

      if (isItemVip) {
        totalVipDiscount += Math.round(itemPrice * 0.10);
      }
    });

    const subtotalAfterVip = Math.max(0, packagePriceTotal - totalVipDiscount);

    let referralDiscount = 0;
    if (this.appliedReferral && subtotalAfterVip >= this.REFERRAL_MIN_BOOKING) {
      const percent = Number(this.appliedReferral.percent) || 0;
      const maxCap = Number(this.appliedReferral.maxDiscountCap) || 2499;
      referralDiscount = Math.min(Math.round((subtotalAfterVip * percent) / 100), maxCap);
    }

    const subtotalAfterReferral = Math.max(0, subtotalAfterVip - referralDiscount);
    const ruleInfo = this.evaluateHomeCollectionRule(subtotalAfterReferral);
    this.doorstepCharge = ruleInfo.charge;

    this.updateHomeCollectionBadge(subtotalAfterReferral, ruleInfo);

    const finalPayable = Math.max(0, subtotalAfterReferral + this.doorstepCharge);

    const stickyPayableEl = document.getElementById('sticky-payable-amount');
    if (stickyPayableEl) stickyPayableEl.textContent = this.formatMoney(finalPayable);

    const totalMrpEl = document.getElementById('bill-total-mrp');
    const subtotalPriceEl = document.getElementById('bill-subtotal-price');
    const labSavingsEl = document.getElementById('bill-lab-savings');
    const chargeLabel = document.getElementById('bill-collection-charge-label');
    const chargeVal = document.getElementById('bill-collection-charge-val');
    const finalPayableEl = document.getElementById('bill-final-payable');

    if (totalMrpEl) totalMrpEl.textContent = this.formatMoney(totalGrossMrp);
    if (subtotalPriceEl) subtotalPriceEl.textContent = this.formatMoney(packagePriceTotal);
    if (labSavingsEl) labSavingsEl.textContent = `- ${this.formatMoney(Math.max(0, totalGrossMrp - packagePriceTotal))}`;

    let vipRow = document.getElementById('bill-vip-discount-row');
    if (!vipRow && totalVipDiscount > 0) {
      vipRow = document.createElement('div');
      vipRow.id = 'bill-vip-discount-row';
      vipRow.className = 'summary-row highlight-savings';
      vipRow.style.cssText = 'background:#FEF3C7; padding:5px 8px; border-radius:7px; margin-bottom:4px;';
      const subtotalRow = document.getElementById('bill-subtotal-price')?.parentElement;
      if (subtotalRow && subtotalRow.parentNode) {
        subtotalRow.parentNode.insertBefore(vipRow, subtotalRow.nextSibling);
      }
    }

    if (vipRow) {
      if (totalVipDiscount > 0) {
        vipRow.style.display = 'flex';
        vipRow.innerHTML = `<span class="s-label" style="color:#92400E;">👑 VIP 10% Member Discount:</span><span class="s-value" style="color:#92400E;">- ${this.formatMoney(totalVipDiscount)}</span>`;
      } else {
        vipRow.style.display = 'none';
      }
    }

    const refRow = document.getElementById('bill-referral-discount-row');
    const refVal = document.getElementById('bill-referral-val');
    const refLabel = document.getElementById('bill-referral-label');
    if (refRow && refVal) {
      if (referralDiscount > 0) {
        refRow.style.display = 'flex';
        refVal.textContent = `- ${this.formatMoney(referralDiscount)}`;
        if (refLabel && this.appliedReferral) {
          refLabel.textContent = `🎁 Referral (${this.appliedReferral.percent}% OFF):`;
        }
      } else {
        refRow.style.display = 'none';
      }
    }

    if (chargeVal) {
      if (this.doorstepCharge === 0) {
        chargeVal.textContent = this.isAddonMode ? 'FREE (₹0 - Clubbed)' : 'FREE (₹0)';
        chargeVal.classList.add('green-val');
        if (chargeLabel) chargeLabel.textContent = this.collectionType === 'lab' ? 'Direct Lab Visit Fee:' : 'Doorstep Sample Collection:';
      } else {
        chargeVal.classList.remove('green-val');
        chargeVal.textContent = this.formatMoney(this.doorstepCharge);
        if (chargeLabel) chargeLabel.textContent = ruleInfo.label;
      }
    }

    const nudgeEl = document.getElementById('free-collection-nudge-banner');
    if (nudgeEl) {
      const threshold = this.HOME_COLLECTION_THRESHOLD || 400;
      const shouldShowNudge =
        !this.isAddonMode &&
        this.collectionType === 'home' &&
        this.doorstepCharge > 0 &&
        packagePriceTotal > 0 &&
        packagePriceTotal < threshold;

      if (shouldShowNudge) {
        const remaining = Math.ceil(threshold - packagePriceTotal);
        nudgeEl.style.display = 'flex';
        nudgeEl.innerHTML = `
          <span>💡 Add <strong>${this.formatMoney(remaining)}</strong> more to get <strong>FREE home collection</strong></span>
          <button type="button" class="nudge-add-btn" onclick="CartPage.navigateToAddItems(CartPage.selectedPatientId || 'SELF', 'tests')">+ Add</button>
        `;
      } else {
        nudgeEl.style.display = 'none';
        nudgeEl.innerHTML = '';
      }
    }

    if (finalPayableEl) finalPayableEl.textContent = this.formatMoney(finalPayable);
    this.updateBottomControlBarUI();
  },

  syncPrimaryPatientDetails() {
    if (!this.selectedPatientIds || this.selectedPatientIds.length === 0) {
      this.selectedPatientId = '';
      this.selectedPatientName = '';
      this.selectedPatientRelation = '';
      this.selectedPatientAge = '';
      this.selectedPatientGender = '';
      this.selectedPatientPhone = this.getPrimaryUserMobile() || '';
      return;
    }

    const firstId = String(this.selectedPatientIds[0]).toUpperCase();
    const target = this.familyMembers.find(p => p && String(p.id).toUpperCase() === firstId) || this.familyMembers[0] || {};

    this.selectedPatientId = target.id || 'SELF';
    this.selectedPatientName = target.name || 'Self';
    this.selectedPatientPhone = target.mobile || this.getPrimaryUserMobile() || '';
    this.selectedPatientEmail = target.email || '';
    this.selectedPatientRelation = target.relation || 'Self';
    this.selectedPatientAge = target.age || '';
    this.selectedPatientGender = target.gender || '';

    if (target.id !== 'SELF' && target.address && target.address.trim()) {
      this.currentPickupAddress = target.address;
      if (target.location) this.currentPickupLocation = target.location;
    }
  },

  togglePatient(id) {
    if (this.isAddonMode) {
      this.safeShowToast('Patient is fixed to the existing booking', 'info');
      return;
    }

    const normId = String(id).toUpperCase();
    const normalizedSelected = this.selectedPatientIds.map(x => String(x).toUpperCase());
    const index = normalizedSelected.indexOf(normId);

    if (index > -1) {
      const targetMember = (this.familyMembers || []).find(
        m => m && String(m.id).toUpperCase() === normId
      );
      const memberName = targetMember ? targetMember.name : 'this member';

      const assignedItems = this.cart.filter(
        item => item && String(item.patientId || '').toUpperCase() === normId
      );

      if (assignedItems.length > 0) {
        const confirmed = confirm(
          `Remove ${memberName} and their ${assignedItems.length} assigned test(s) from the cart?`
        );
        if (!confirmed) return;
      }

      this.selectedPatientIds.splice(index, 1);

      if (assignedItems.length > 0) {
        this.cart = this.cart.filter(
          item => item && String(item.patientId || '').toUpperCase() !== normId
        );
        this.saveCartState();
        this.updateCartBadgeUI();
        this.safeShowToast(`${memberName} & ${assignedItems.length} test(s) removed`, 'info');
      }
    } else {
      this.selectedPatientIds.push(normId);

      this.cart.forEach(item => {
        if (item && !item.isExistingBookingItem && !item.isExistingLocked && !String(item.patientId || '').trim()) {
          item.patientId = normId;
        }
      });
      this.saveCartState();
    }

    sessionStorage.setItem('selfcare_cart_patient_ids', JSON.stringify(this.selectedPatientIds));
    this.syncPrimaryPatientDetails();

    if (!this.cart || this.cart.length === 0) {
      this.renderCartUI();
      this.updateBottomControlBarUI();
      return;
    }

    this.renderPatientChips();
    this.renderSelectedPatientCard();
    this.renderItemsList();
    this.renderFavoriteTechnicianUI();
    this.calculateBillSummary();
  },

  renderSelectedPatientCard() {
    const container = document.getElementById('selected-patient-details-card');
    if (!container) return;

    const selectedIds = (this.selectedPatientIds || []).map(id => String(id).toUpperCase());
    if (!this.isAddonMode && selectedIds.length === 0) {
      container.innerHTML = `<div class="patient-select-instruction-box">⚠️ Select a patient in Step 1 to view address & contact details.</div>`;
      return;
    }

    const allMembers = Array.isArray(this.familyMembers) ? this.familyMembers : [];
    const activeMembers = allMembers.filter(m => m && selectedIds.includes(String(m.id).toUpperCase()));

    container.className = 'selected-patients-container';
    container.style.cssText = 'display:flex; flex-direction:column; gap:12px; margin-bottom:12px; background:transparent; border:none; padding:0; box-shadow:none;';

    const primaryMobile = this.getPrimaryUserMobile();
    const primaryAddr = this.currentPickupAddress || 'Chennai, Tamil Nadu';
    const primaryLoc = this.currentPickupLocation || 'Not set';

    container.innerHTML = activeMembers.map(m => {
      const isMemberVip = this.isMemberVIP(m.id, m);
      const formattedName = (typeof Utils !== 'undefined' && typeof Utils.formatVIPName === 'function')
        ? Utils.formatVIPName(m.name, m.id)
        : this.safeEscape(m.name);

      const memberPhone = m.mobile || primaryMobile;
      const memberAddress = m.address || primaryAddr;
      const memberLocation = m.location || primaryLoc;
      const safeMapHref = this.safeUrl(memberLocation, '');

      return `
        <div class="glass-panel-3d group-box patient-info-card-3d" style="margin-bottom:0; padding:12px 14px; ${isMemberVip ? 'border-color:#FCD34D; background:#FFFDF7;' : ''}">
          <div class="patient-info-header" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; padding-bottom:6px; border-bottom:1px solid rgba(0,0,0,0.06);">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <h4 style="font-size:13.5px; font-weight:800; color:#0F172A; margin:0;">👤 ${formattedName}</h4>
              <span class="relation-pill" style="font-size:9.5px; font-weight:800; background:#CCFBF1; color:#0F766E; padding:1.5px 6px; border-radius:5px; text-transform:uppercase;">
                ${this.safeEscape(m.relation || 'Member')}
              </span>
              ${isMemberVip ? '<span style="background:#FEF3C7; color:#92400E; font-size:9.5px; font-weight:800; padding:1px 6px; border-radius:4px; border:1px solid #FCD34D;">👑 VIP</span>' : ''}
            </div>
            <button type="button" class="mini-glass-btn" onclick="CartPage.openEditAddressModal('${this.safeEscape(m.id)}')" style="background:rgba(7,136,102,0.1); color:#078866; border:1px solid rgba(7,136,102,0.25); font-size:10px; font-weight:800; padding:4px 8px; border-radius:6px; cursor:pointer;">
              ✏️ Edit
            </button>
          </div>
          <div class="patient-info-body">
            <div class="info-row" style="display:flex; gap:10px; margin-bottom:6px;">
              <span class="info-icon">📱</span>
              <div class="info-text">
                <label style="font-size:9.5px; font-weight:700; color:#64748B; display:block;">Mobile (WhatsApp Reports & Calls):</label>
                <strong style="font-size:11.5px; color:#1E293B;">${memberPhone ? '+91 ' + this.safeEscape(memberPhone) : 'Not set'}</strong>
              </div>
            </div>
            ${this.collectionType === 'home' ? `
            <div class="info-row" style="display:flex; gap:10px; margin-bottom:6px;">
              <span class="info-icon">🏠</span>
              <div class="info-text">
                <label style="font-size:9.5px; font-weight:700; color:#64748B; display:block;">Doorstep Pickup Address:</label>
                <strong style="font-size:11.5px; color:#1E293B;">${this.safeEscape(memberAddress)}</strong>
              </div>
            </div>
            <div class="info-row" style="display:flex; gap:10px;">
              <span class="info-icon">📍</span>
              <div class="info-text">
                <label style="font-size:9.5px; font-weight:700; color:#64748B; display:block;">Google Maps Location Link:</label>
                <span class="location-link-text" style="font-size:10px; color:#0284C7; word-break:break-all;">
                  ${safeMapHref
                    ? `<a href="${safeMapHref}" target="_blank" rel="noopener noreferrer" style="color:#0284C7; font-weight:700; text-decoration:underline;">📍 Open Map Location</a>`
                    : 'Not set'}
                </span>
              </div>
            </div>
            ` : `
            <div class="info-row" style="display:flex; gap:10px;">
              <span class="info-icon">🔬</span>
              <div class="info-text">
                <label style="font-size:9.5px; font-weight:700; color:#64748B; display:block;">Collection Method:</label>
                <strong style="font-size:11.5px; color:#045D49;">Direct Lab Walk-in (Selfcare Diagnostics, Chennai)</strong>
              </div>
            </div>
            `}
          </div>
        </div>
      `;
    }).join('');
  },

  renderPatientChips() {
    const container = document.getElementById('patient-selection-list');
    const badge = document.getElementById('patient-count-badge');
    if (!container) return;

    if (badge) {
      badge.textContent = this.selectedPatientIds.length > 0
        ? `${this.selectedPatientIds.length} Selected`
        : 'Select Patient';
    }

    if (this.isAddonMode) {
      const activePatientId = this.selectedPatientId || 'SELF';
      const formattedSelf = (typeof Utils !== 'undefined' && typeof Utils.formatVIPName === 'function')
        ? Utils.formatVIPName(this.selectedPatientName, activePatientId)
        : this.safeEscape(this.selectedPatientName);

      container.innerHTML = `
        <div class="patient-chip active" style="cursor: default;">
          <span class="chip-name">${formattedSelf}</span>
          <span class="chip-relation-tag">${this.safeEscape(this.selectedPatientRelation)} (Locked)</span>
        </div>
      `;
      return;
    }

    const members = Array.isArray(this.familyMembers) ? this.familyMembers : [];
    container.innerHTML = members.map(p => {
      if (!p) return '';
      const isSelected = this.selectedPatientIds.some(id => String(id).toUpperCase() === String(p.id).toUpperCase());
      const pName = (typeof Utils !== 'undefined' && typeof Utils.formatVIPName === 'function')
        ? Utils.formatVIPName(p.name, p.id)
        : this.safeEscape(p.name);

      return `
        <div class="patient-chip ${isSelected ? 'active' : ''}" onclick="CartPage.togglePatient('${this.safeEscape(p.id)}')">
          <span class="chip-name">${pName}</span>
          <span class="chip-relation-tag">${this.safeEscape(p.relation || 'Member')}</span>
        </div>
      `;
    }).join('');
  },

  selectPaymentMode(mode, persist = true) {
    this.selectedPaymentMode = mode;
    if (persist) {
      sessionStorage.setItem('selfcare_cart_payment_mode', mode);
    }

    const cardOnline = document.getElementById('pay-card-online');
    const cardCash = document.getElementById('pay-card-cash');
    if (cardOnline) cardOnline.classList.toggle('active', mode === 'online');
    if (cardCash) cardCash.classList.toggle('active', mode === 'cash');

    const radioOnline = document.querySelector('input[name="payment_mode"][value="online"]');
    const radioCash = document.querySelector('input[name="payment_mode"][value="cash"]');
    if (mode === 'online' && radioOnline) radioOnline.checked = true;
    if (mode === 'cash' && radioCash) radioCash.checked = true;

    this.calculateBillSummary();
    this.updateBottomControlBarUI();
  },

  renderItemsList() {
    const container = document.getElementById('cart-items-list');
    const countBadge = document.getElementById('cart-items-count-badge');
    if (!container) return;

    if (countBadge) countBadge.textContent = `${this.cart.length} Items`;

    if (!this.isAddonMode && (!this.selectedPatientIds || this.selectedPatientIds.length === 0)) {
      container.innerHTML = `
        <div class="patient-select-instruction-box">
          <strong>👆 Select Patient to View Tests</strong>
          <p>Tap Self or a family member above. Tests added to your cart will appear under the selected patient.</p>
        </div>
      `;
      return;
    }

    const selectedMembers = (Array.isArray(this.familyMembers) ? this.familyMembers : [])
      .filter(m => m && this.selectedPatientIds.some(id => String(id).toUpperCase() === String(m.id).toUpperCase()));

    let groupedHtml = '';

    selectedMembers.forEach(member => {
      if (!member) return;
      const memId = String(member.id).toUpperCase();
      const isMemberVip = this.isMemberVIP(member.id, member);

      const memberItems = this.cart
        .map((item, idx) => ({ ...item, originalIndex: idx }))
        .filter(item => item && String(item.patientId || '').toUpperCase() === memId);

      const itemsHtml = memberItems.length === 0
        ? `
          <div class="patient-empty-tests-box">
            <p>No tests assigned for ${this.safeEscape(member.name)} yet.</p>
            <span>Use button below to add diagnostic tests</span>
          </div>
        `
        : memberItems.map(item => {
            const isPaidItem = Boolean(item.isExistingBookingItem || item.isExistingLocked);
            const isPackage = item.type === 'package' || String(item.PackageID || item.PackageCode || '').startsWith('PKG');
            const name = item.name || item.TestName || item.PackageName || 'Diagnostic Item';
            const originalOfferPrice = isPaidItem ? 0 : Number(item.price || item.OfferPrice || 0);
            const mrp = isPaidItem ? Number(item.originalPrice || 0) : Number(item.mrp || item.MRP || originalOfferPrice);

            const itemVipDiscount = (!isPaidItem && isMemberVip) ? Math.round(originalOfferPrice * 0.10) : 0;
            const finalItemPrice = originalOfferPrice - itemVipDiscount;

            const lockedBadgeHtml = isPaidItem
              ? '<span class="paid-tag" style="background:#078866; color:#ffffff; padding:2px 6px; border-radius:4px; font-size:9px; font-weight:800; letter-spacing:0.3px;">🔒 ALREADY BOOKED</span>'
              : '';

            const mrpStrikeHtml = (!isPaidItem && isMemberVip && itemVipDiscount > 0)
              ? `<span class="item-mrp-strike" style="text-decoration:line-through; color:#9CA3AF; margin-right:6px; font-size:11px;">${this.formatMoney(originalOfferPrice)}</span>`
              : ((!isPaidItem && mrp > originalOfferPrice) ? `<span class="item-mrp-strike">${this.formatMoney(mrp)}</span>` : '');

            const vipTagHtml = (!isPaidItem && isMemberVip)
              ? `<span style="font-size:9.5px; background:#FEF3C7; color:#92400E; padding:2px 6px; border-radius:4px; font-weight:800; border:1px solid #FCD34D;">10% VIP OFF</span>`
              : '';

            const cardStyle = isPaidItem ? 'style="background: #f8fafc; border-left: 3.5px solid #078866;"' : '';
            const lockedClass = isPaidItem ? 'existing-locked-item' : '';
            const itemCodeText = this.safeEscape(item.code || item.TestCode || item.PackageCode || '');
            const displayPriceText = isPaidItem ? '₹0' : this.formatMoney(finalItemPrice);

            const actionBtnHtml = isPaidItem
              ? '<span class="item-paid-badge" style="color:#64748b; font-size:11px; font-weight:800; background:#f1f5f9; padding:4px 8px; border-radius:6px; border:1px solid #cbd5e1;">🔒 Cannot Remove</span>'
              : '<button type="button" class="item-delete-btn" onclick="CartPage.removeItem(' + item.originalIndex + ')" title="Remove item">🗑️</button>';

            return `
              <div class="cart-item-card glass-panel-3d-item ${lockedClass}" ${cardStyle}>
                <div class="item-main-details">
                  <div class="item-meta-row">
                    <span class="type-badge ${isPackage ? 'package-type' : 'test-type'}">${isPackage ? 'PACKAGE' : 'TEST'}</span>
                    <span class="item-code-tag">${itemCodeText}</span>
                    ${vipTagHtml}
                    ${lockedBadgeHtml}
                  </div>
                  <h4 class="item-title">${this.safeEscape(name)}</h4>
                  <div class="item-price-row">
                    ${mrpStrikeHtml}
                    <span class="item-offer-price" style="${isMemberVip ? 'color:#078866; font-weight:900;' : ''}">${displayPriceText}</span>
                  </div>
                </div>
                <div class="item-actions-row">${actionBtnHtml}</div>
              </div>
            `;
          }).join('');

      const addPkgButtonHtml = !this.isAddonMode
        ? `<button type="button" class="patient-action-btn add-pkg-sub-btn" onclick="CartPage.navigateToAddItems('${this.safeEscape(member.id)}', 'packages')">📦 + Add Packages</button>`
        : '';

      const memberTitleWithCrown = (typeof Utils !== 'undefined' && typeof Utils.formatVIPName === 'function')
        ? Utils.formatVIPName(member.name, member.id)
        : this.safeEscape(member.name);

      groupedHtml += `
        <div class="patient-tests-group-card glass-panel-3d animate-3d-card" style="${isMemberVip ? 'border:1.5px solid #FCD34D;' : ''}">
          <div class="patient-group-header">
            <div>
              <span class="patient-group-name">👤 ${memberTitleWithCrown} (${this.safeEscape(member.relation || 'Member')})</span>
              ${isMemberVip ? '<span style="display:block; font-size:10px; color:#D97706; font-weight:800; margin-top:2px;">⭐ 10% CarePass VIP Active</span>' : ''}
            </div>
            <span class="patient-tests-badge">${memberItems.length} Items</span>
          </div>
          ${itemsHtml}
          <div class="patient-card-actions-row">
            <button type="button" class="patient-action-btn add-test-sub-btn" onclick="CartPage.navigateToAddItems('${this.safeEscape(member.id)}', 'tests')">🧪 + Add Tests</button>
            ${addPkgButtonHtml}
          </div>
        </div>
      `;
    });

    container.innerHTML = groupedHtml;
  },

  detectAddonBookingMode() {
    try {
      const urlParams = (typeof window !== 'undefined') ? new URLSearchParams(window.location.search) : null;
      const urlAddonId = urlParams ? urlParams.get('addonBookingId') : null;
      const storedAddonId = (typeof localStorage !== 'undefined') ? localStorage.getItem('selfcare_active_addon_booking_id') : null;
      const targetAddonId = urlAddonId || storedAddonId;

      if (targetAddonId) {
        let bData = null;
        try {
          const raw = sessionStorage.getItem('selfcare_addon_booking') || localStorage.getItem('selfcare_active_addon_booking_data');
          if (raw) bData = JSON.parse(raw);
        } catch (e) {}

        if (!bData) {
          try {
            const recents = JSON.parse(localStorage.getItem('selfcare_recent_bookings') || '[]');
            if (Array.isArray(recents)) {
              bData = recents.find(b => b && String(b.bookingId || '').toUpperCase() === targetAddonId.toUpperCase());
            }
          } catch (e) {}
        }

        if (bData && bData.bookingId) {
          this.isAddonMode = true;
          this.addonBookingId = bData.bookingId;
          this.addonBooking = bData;
          this.collectionType = bData.collectionType || 'home';
          localStorage.setItem('selfcare_active_addon_booking_id', bData.bookingId);
          localStorage.setItem('selfcare_active_addon_booking_data', JSON.stringify(bData));
          return;
        }
      }
    } catch (e) {}

    this.isAddonMode = false;
    this.addonBookingId = null;
    this.addonBooking = null;
    this.existingBookingItems = [];
  },

  loadCartData() {
    try {
      let existingMarked = [];

      if (this.isAddonMode && this.addonBooking) {
        let rawBookingItems = this.addonBooking.lockedExistingItems || this.addonBooking.items;
        if (typeof rawBookingItems === 'string') {
          try { rawBookingItems = JSON.parse(rawBookingItems); } catch (e) { rawBookingItems = []; }
        }
        if (!Array.isArray(rawBookingItems)) rawBookingItems = [];

        const targetPid = this.selectedPatientId || this.addonBooking.lockedPatientId || this.addonBooking.patientId || 'SELF';

        existingMarked = rawBookingItems.filter(Boolean).map((item, idx) => {
          const isPkg = (
            item.type === 'package' ||
            item.PackageID ||
            item.PackageCode ||
            String(item.code || item.id || '').toUpperCase().startsWith('PKG') ||
            String(item.name || item.TestName || '').toUpperCase().includes('PACKAGE')
          );

          return {
            id: item.id || item.TestID || item.PackageID || `PAID_${idx}`,
            TestID: item.TestID || item.id || null,
            PackageID: item.PackageID || (isPkg ? (item.id || item.code) : null),
            TestCode: item.TestCode || item.code || null,
            PackageCode: item.PackageCode || (isPkg ? (item.code || item.id) : null),
            name: item.name || item.TestName || item.PackageName || (isPkg ? 'Health Package' : 'Diagnostic Test'),
            code: item.code || item.TestCode || item.PackageCode || (isPkg ? 'PKG' : 'TEST'),
            price: 0,
            originalPrice: Number(item.price || item.OfferPrice || item.originalPrice || 0),
            mrp: Number(item.mrp || item.MRP || item.price || 0),
            type: isPkg ? 'package' : 'test',
            patientId: targetPid,
            isExistingBookingItem: true,
            isExistingLocked: true,
            removable: false
          };
        });

        this.existingBookingItems = existingMarked;
      }

      let newItems = [];
      const activeUser = localStorage.getItem('selfcare_active_user');
      const candidateKeys = [
        activeUser ? `selfcare_cart_${activeUser}` : null,
        'selfcare_cart',
        'cart'
      ].filter(Boolean);

      for (const key of candidateKeys) {
        const raw = localStorage.getItem(key);
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length > 0) {
              newItems = parsed.filter(i => i && !i.isExistingBookingItem && !i.isExistingLocked);
              break;
            }
          } catch (e) {}
        }
      }

      this.cart = this.isAddonMode ? [...this.existingBookingItems, ...newItems] : newItems;
    } catch (e) {
      console.warn('Error in loadCartData:', e);
      this.cart = [];
    }
  },

  loadPatientAndAddressData() {
    try {
      const snap = this.loadProfileSnapshot();
      let user = (typeof Auth !== 'undefined' && Auth.getUser && Auth.getUser()) || snap?.currentUser || {};
      const primaryMobile = this.getPrimaryUserMobile();

      if (!user || Object.keys(user).length === 0 || !user.name) {
        const storedUser = localStorage.getItem(`selfcare_profile_${primaryMobile}`) ||
                           localStorage.getItem(`selfcare_user_${primaryMobile}`) ||
                           localStorage.getItem('selfcare_permanent_user') ||
                           localStorage.getItem('selfcare_customer_profile') ||
                           localStorage.getItem('selfcare_profile') ||
                           localStorage.getItem('selfcare_user') ||
                           localStorage.getItem('user');
        if (storedUser) {
          try { user = { ...JSON.parse(storedUser), ...user }; } catch (e) {}
        }
      }

      const salutation = String(user.salutation || user.Salutation || '').trim();
      const rawPrimaryName = String(user.name || user.fullName || user.userName || 'Customer (Self)').trim();
      const primaryName = (salutation && !rawPrimaryName.toLowerCase().startsWith(salutation.toLowerCase()))
        ? `${salutation} ${rawPrimaryName}`
        : rawPrimaryName;
      const primaryEmail = user.email || '';
      const selfAgeRaw = user.age || user.Age || user.dob || user.DOB || user.dateOfBirth || user.DateOfBirth || user.birthDate || '';
      const calculatedSelfAge = this.calculateAge(selfAgeRaw);

      const selfPatient = {
        id: 'SELF',
        name: primaryName,
        relation: 'Self',
        mobile: primaryMobile,
        email: primaryEmail,
        age: calculatedSelfAge,
        gender: user.gender || user.Gender || 'Male',
        address: user.address || user.Address || 'Chennai, Tamil Nadu',
        location: user.location || user.Location || 'Not set',
        membership: user.membership || user.Membership || 'Regular',
        expiryDate: user.membershipExpiry || user.vipExpiry || null
      };

      let famList = [];
      try {
        const rawFam = localStorage.getItem(`selfcare_family_${primaryMobile}`) ||
                       localStorage.getItem('selfcare_family_members') ||
                       localStorage.getItem('family_members');
        if (rawFam) {
          const parsed = JSON.parse(rawFam);
          if (Array.isArray(parsed)) famList = parsed.filter(Boolean);
        } else if (Array.isArray(snap?.familyMembers)) {
          famList = snap.familyMembers.filter(Boolean);
        }
      } catch (e) {}

      this.familyMembers = [
        selfPatient,
        ...famList.map(m => {
          const mAgeRaw = m.age || m.Age || m.dob || m.DOB || m.dateOfBirth || m.DateOfBirth || m.birthDate || '';
          const mSal = String(m.salutation || m.Salutation || '').trim();
          const mRawName = String(m.name || m.Name || 'Member').trim();
          const mDisplayName = (mSal && !mRawName.toLowerCase().startsWith(mSal.toLowerCase())) ? `${mSal} ${mRawName}` : mRawName;
          return {
            id: m.id || m.MemberID || `FAM_${Date.now()}_${Math.random()}`,
            name: mDisplayName,
            relation: m.relation || m.Relation || 'Family',
            mobile: m.mobile || m.Mobile || '',
            email: m.email || m.Email || '',
            age: this.calculateAge(mAgeRaw),
            gender: m.gender || m.Gender || '',
            address: m.address || m.Address || '',
            location: m.location || m.Location || '',
            membership: m.membership || m.Membership || 'Regular',
            expiryDate: m.expiryDate || m.MembershipExpiry || null
          };
        })
      ];

      if (this.isAddonMode && this.addonBooking) {
        const b = this.addonBooking;
        const lockedPid = String(b.lockedPatientId || b.patientId || 'SELF');
        this.selectedPatientId = lockedPid;
        this.selectedPatientIds = [lockedPid.toUpperCase()];
        this.selectedPatientName = b.lockedPatientName || b.patientName || selfPatient.name;
        this.selectedPatientPhone = b.patientPhone || b.mobile || primaryMobile || selfPatient.mobile || '7010174890';
        this.selectedPatientEmail = b.patientEmail || '';
        this.selectedPatientRelation = b.lockedRelation || b.relation || 'Member';
        this.selectedPatientAge = this.calculateAge(b.patientAge || b.age || calculatedSelfAge);
        this.selectedPatientGender = b.patientGender || b.gender || selfPatient.gender;
        this.currentPickupAddress = b.lockedAddress || b.address || selfPatient.address;
        this.currentPickupLocation = b.location?.link || b.location || 'Not set';
        this.collectionType = b.lockedCollectionType || b.collectionType || 'home';
        this.selectedTimeSlot = b.lockedTimeSlot || b.timeSlot || '';
      } else {
        this.syncPrimaryPatientDetails();
        this.currentPickupAddress = user.address || user.Address || 'Chennai, Tamil Nadu';
        this.currentPickupLocation = user.location || user.Location || 'Not set';
      }

      this.renderSelectedPatientCard();
    } catch (e) {
      console.warn('Error in loadPatientAndAddressData:', e);
    }
  },

  populateTimeSlotsDropdown() {
    const select = document.getElementById('cart-slot-select');
    if (!select) return;

    if (this.isAddonMode && this.addonBooking) {
      const slotText = this.addonBooking.lockedTimeSlot || this.addonBooking.timeSlot || 'Original Slot';
      const dateText = this.addonBooking.lockedCollectionDate || this.addonBooking.collectionDate || 'Scheduled';
      select.innerHTML = `<option value="${this.safeEscape(slotText)}" selected>✅ Locked with Booking (${this.safeEscape(dateText)} • ${this.safeEscape(slotText)})</option>`;
      select.disabled = true;
      this.selectedTimeSlot = slotText;
      return;
    }

    select.disabled = false;
    select.innerHTML = '';
    const now = new Date();
    const isToday = this.selectedSlotDay === 'Today';
    const bufferTime = new Date(now.getTime() + 60 * 60 * 1000);

    let firstSelectableSlot = '';

    for (let h = 6; h < 20; h++) {
      for (let m = 0; m < 60; m += 30) {
        const startHour = h;
        const startMin = m;
        let endHour = h;
        let endMin = m + 30;
        if (endMin >= 60) { endHour++; endMin = 0; }

        const formatTime = (hour, min) => {
          const ampm = hour >= 12 ? 'PM' : 'AM';
          const displayH = hour % 12 === 0 ? 12 : hour % 12;
          const displayM = min === 0 ? '00' : String(min).padStart(2, '0');
          return `${String(displayH).padStart(2, '0')}:${displayM} ${ampm}`;
        };

        const slotLabel = `${formatTime(startHour, startMin)} - ${formatTime(endHour, endMin)}`;

        let isPassed = false;
        if (isToday) {
          const slotStartTime = new Date();
          slotStartTime.setHours(startHour, startMin, 0, 0);
          if (slotStartTime < bufferTime) isPassed = true;
        }

        const opt = document.createElement('option');
        opt.value = slotLabel;

        if (isPassed) {
          opt.textContent = `⏳ ${slotLabel} (Passed)`;
          opt.disabled = true;
        } else {
          opt.textContent = `✅ ${slotLabel}`;
          if (!firstSelectableSlot) firstSelectableSlot = slotLabel;
        }

        select.appendChild(opt);
      }
    }

    if (firstSelectableSlot) {
      select.value = firstSelectableSlot;
      this.selectedTimeSlot = firstSelectableSlot;
    } else {
      this.selectedTimeSlot = '';
      const noOpt = document.createElement('option');
      noOpt.textContent = 'No slots available for Today. Please choose Tomorrow.';
      noOpt.disabled = true;
      noOpt.selected = true;
      select.appendChild(noOpt);
    }
  },

  selectSlotDay(day, persist = true) {
    if (this.isAddonMode) {
      this.safeShowToast('Schedule day is locked to existing booking appointment', 'info');
      return;
    }

    this.selectedSlotDay = day;
    if (persist) {
      sessionStorage.setItem('selfcare_cart_slot_day', day);
    }

    const todayBtn = document.getElementById('slot-day-today');
    const tomorrowBtn = document.getElementById('slot-day-tomorrow');
    if (todayBtn) todayBtn.classList.toggle('active', day === 'Today');
    if (tomorrowBtn) tomorrowBtn.classList.toggle('active', day === 'Tomorrow');
    this.populateTimeSlotsDropdown();
  },

  handleSlotSelect(val) {
    this.selectedTimeSlot = val;
    if (!this.isAddonMode) {
      sessionStorage.setItem('selfcare_cart_time_slot', val);
    }
  },

  renderCartUI() {
    const emptySec = document.getElementById('empty-cart-section');
    const activeSec = document.getElementById('active-cart-section');
    const clearBtn = document.getElementById('clear-cart-btn');

    if (!this.cart || this.cart.length === 0) {
      if (emptySec) emptySec.style.display = 'flex';
      if (activeSec) activeSec.style.display = 'none';
      if (clearBtn) clearBtn.style.display = 'none';
      this.clearPersistedWizardState();
      return;
    }

    if (emptySec) emptySec.style.display = 'none';
    if (activeSec) activeSec.style.display = 'block';
    if (clearBtn) clearBtn.style.display = 'block';

    this.renderAddonBannerHeader();
    this.renderPatientChips();
    this.renderItemsList();
    this.renderReferralUI();
    this.renderFavoriteTechnicianUI();
    this.calculateBillSummary();
  },

  renderAddonBannerHeader() {
    const banner = document.getElementById('addon-booking-banner');
    if (!banner) return;

    if (this.isAddonMode && this.addonBooking) {
      banner.style.display = 'flex';
      banner.style.cssText = 'display:flex; justify-content:space-between; align-items:center; background:#ECFDF5; border:1.5px solid #078866; border-radius:12px; padding:10px 14px; margin-bottom:12px;';
      banner.innerHTML = `
        <div>
          <span style="font-size:12px; font-weight:800; color:#045D49; display:block;">
            ➕ Adding Tests to Booking: <strong>${this.safeEscape(this.addonBooking.bookingId)}</strong>
          </span>
          <span style="font-size:10px; color:#078866; font-weight:700;">
            Patient: ${this.safeEscape(this.selectedPatientName)} • Visit Charge: ₹0 FREE
          </span>
        </div>
        <button type="button" onclick="CartPage.exitAddonMode()" style="background:#ffffff; border:1px solid #DC2626; color:#DC2626; font-size:10px; font-weight:800; padding:4px 8px; border-radius:6px; cursor:pointer;">
          Exit ✕
        </button>
      `;
    } else {
      banner.style.display = 'none';
    }
  },

  async handleProceedToCheckout() {
    if (this.isProcessingCheckout) return;

    if (!navigator.onLine) {
      this.safeShowToast('Internet connection required to proceed with booking.', 'error');
      return;
    }

    if (!this.isAddonMode && (!this.selectedPatientIds || this.selectedPatientIds.length === 0)) {
      this.safeShowToast('Select a patient (Self or Family member) to continue', 'error');
      return;
    }

    const newTestsCount = this.cart.filter(i => i && !i.isExistingBookingItem && !i.isExistingLocked).length;
    if (this.isAddonMode && newTestsCount === 0) {
      this.safeShowToast('Please add at least one new test to this booking visit', 'info');
      window.location.href = 'tests.html';
      return;
    }

    if (!this.selectedPatientPhone || this.selectedPatientPhone.length !== 10) {
      this.selectedPatientPhone = this.getPrimaryUserMobile() || '7010174890';
    }

    this.calculateBillSummary();
    this.isProcessingCheckout = true;

    const confirmBtn = document.getElementById('floating-action-btn');
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Processing...';
    }

    const newItems = this.cart.filter(i => i && !i.isExistingBookingItem && !i.isExistingLocked);
    let subtotalNewGross = 0;
    let totalVipDiscount = 0;

    newItems.forEach(item => {
      const pId = item.patientId || '';
      const isItemVip = pId ? this.isMemberVIP(pId) : false;
      const basePrice = Number(item.price || item.OfferPrice || 0);
      subtotalNewGross += basePrice;
      if (isItemVip) totalVipDiscount += Math.round(basePrice * 0.10);
    });

    const subtotalAfterVip = Math.max(0, subtotalNewGross - totalVipDiscount);

    let referralDiscount = 0;
    if (this.appliedReferral && subtotalAfterVip >= this.REFERRAL_MIN_BOOKING) {
      const percent = Number(this.appliedReferral.percent) || 0;
      const maxCap = Number(this.appliedReferral.maxDiscountCap) || 2499;
      referralDiscount = Math.min(Math.round((subtotalAfterVip * percent) / 100), maxCap);
    }

    const subtotalAfterReferral = Math.max(0, subtotalAfterVip - referralDiscount);
    const doorstepCharge = this.doorstepCharge;
    const finalPayable = Math.max(0, subtotalAfterReferral + doorstepCharge);

    const targetDate = new Date();
    if (this.selectedSlotDay === 'Tomorrow') {
      targetDate.setDate(targetDate.getDate() + 1);
    }
    const collectionDateStr = (this.isAddonMode && this.addonBooking)
      ? (this.addonBooking.lockedCollectionDate || this.addonBooking.collectionDate)
      : this.getLocalYmd(targetDate);

    const finalAddress = (this.collectionType === 'lab')
      ? 'Direct Lab Visit (Selfcare Diagnostics, Chennai)'
      : this.currentPickupAddress;
    const finalLocation = (this.collectionType === 'lab')
      ? 'Lab Center'
      : this.currentPickupLocation;

    const baseBookingId = this.isAddonMode
      ? this.addonBookingId
      : `SCDBOOK${Math.floor(100000 + Math.random() * 900000)}`;

    const combinedItems = this.isAddonMode
      ? [...this.existingBookingItems, ...newItems]
      : newItems;

    const existingTotal = this.existingBookingItems.reduce((sum, it) => sum + Number(it.originalPrice || it.price || 0), 0);
    const finalTotalWithExisting = existingTotal + subtotalAfterReferral + doorstepCharge;
    const primaryMobileNum = this.getPrimaryUserMobile();
    const favoriteTechId = (this.collectionType === 'home' && this.hasAnyVipSelected())
      ? (this.selectedFavoriteTechnician || '')
      : '';

    const bookingPayload = {
      bookingId: baseBookingId,
      baseBookingId: baseBookingId,
      patientId: this.isAddonMode ? this.selectedPatientId : (this.selectedPatientIds[0] || 'SELF'),
      patientName: this.selectedPatientName || 'Customer (Self)',
      patientAge: this.selectedPatientAge || '',
      patientGender: this.selectedPatientGender || '',
      patientPhone: this.selectedPatientPhone,
      patientEmail: this.selectedPatientEmail || '',
      relation: this.selectedPatientRelation || 'Self',
      primaryMobile: primaryMobileNum,
      favoriteTechnicianId: favoriteTechId,
      items: combinedItems.map(i => {
        const itemPatientId = i.patientId || this.selectedPatientId || 'SELF';
        const isItemVip = this.isMemberVIP(itemPatientId);
        const original = Number(i.originalPrice || i.price || i.OfferPrice || 0);
        const itemDiscount = (!i.isExistingBookingItem && isItemVip) ? Math.round(original * 0.10) : 0;
        const normPId = String(itemPatientId).toUpperCase();
        const targetMember = (this.familyMembers || []).find(m => m && String(m.id).toUpperCase() === normPId);

        return {
          id: i.id || i.TestID || i.PackageID || '',
          name: i.name || i.TestName || i.PackageName || '',
          code: i.code || i.TestCode || i.PackageCode || '',
          originalPrice: original,
          discount: itemDiscount,
          price: original - itemDiscount,
          patientId: itemPatientId,
          patientName: targetMember ? targetMember.name : this.selectedPatientName,
          patientPhone: (targetMember && targetMember.mobile) ? targetMember.mobile : primaryMobileNum,
          relation: targetMember ? targetMember.relation : this.selectedPatientRelation
        };
      }),
      collectionType: this.collectionType,
      address: finalAddress,
      location: { link: finalLocation },
      collectionDate: collectionDateStr,
      timeSlot: this.selectedTimeSlot,
      subtotal: existingTotal + subtotalNewGross,
      vipDiscount: totalVipDiscount,
      referralCode: this.appliedReferral ? this.appliedReferral.code : null,
      referralDiscount: referralDiscount,
      referrerMobile: this.appliedReferral ? this.appliedReferral.referrerMobile : '',
      referrerName: this.appliedReferral ? this.appliedReferral.referrerName : '',
      doorstepCharge: doorstepCharge,
      finalAmount: finalTotalWithExisting,
      paymentMode: (this.selectedPaymentMode === 'online') ? 'ONLINE_RAZORPAY' : 'CASH',
      paymentStatus: this.isAddonMode ? (this.addonBooking.paymentStatus || 'PENDING_COLLECTION') : 'PENDING_COLLECTION',
      bookingStatus: 'CONFIRMED',
      isAddon: this.isAddonMode,
      addonBookingId: this.addonBookingId,
      targetBookingId: this.addonBookingId
    };

    const claimRewardIfEarned = async () => {
      if (this.appliedReferral && String(this.appliedReferral.code || '').startsWith('REFER_')) {
        try {
          if (typeof Api !== 'undefined' && Api.request) {
            await Api.request('claimReferralReward', { mobile: primaryMobileNum });
          }
        } catch (e) {}
      }
    };

    if (this.selectedPaymentMode === 'cash') {
      try {
        let resBookingId = bookingPayload.bookingId;
        if (typeof Api !== 'undefined' && Api.createBooking) {
          const res = await Api.createBooking(bookingPayload);
          if (res && res.bookingId) resBookingId = res.bookingId;
        }
        await claimRewardIfEarned();

        const finalRecord = { ...bookingPayload, bookingId: resBookingId, currentStage: 1 };
        this.persistConfirmedBookingLocally(finalRecord);
        this.safeShowToast('Booking confirmed successfully!', 'success');
        this.finalizeConfirmedMultiBooking([finalRecord]);
      } catch (err) {
        this.safeShowToast(err.message || 'Failed to update booking. Please try again.', 'error');
      } finally {
        this.resetCheckoutButtonState();
      }
      return;
    }

    try {
      if (typeof Razorpay === 'undefined') {
        throw new Error('Razorpay payment gateway failed to load. Please check internet connection.');
      }

      if (confirmBtn) confirmBtn.textContent = 'Initializing Razorpay...';

      const rzpOrder = await Api.createRazorpayOrder({
        bookingId: baseBookingId,
        finalAmount: finalPayable,
        patientName: this.selectedPatientName,
        patientPhone: this.selectedPatientPhone
      });

      if (!rzpOrder || !rzpOrder.orderId) {
        throw new Error('Failed to create Razorpay payment order on server.');
      }

      const rzpOptions = {
        key: rzpOrder.keyId || (typeof Config !== 'undefined' && Config.RAZORPAY_KEY_ID) || 'rzp_live_Tq9S3sQhh5B3hW',
        amount: rzpOrder.amount,
        currency: rzpOrder.currency || 'INR',
        name: 'Selfcare Diagnostics',
        description: `Booking #${baseBookingId}`,
        image: 'assets/images/logo.png',
        order_id: rzpOrder.orderId,
        handler: async (response) => {
          try {
            this.safeShowToast('Verifying payment with bank...', 'info');
            const verifyRes = await Api.verifyRazorpayPayment({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              bookingId: baseBookingId
            });

            if (verifyRes && verifyRes.verified) {
              const confirmedData = {
                ...bookingPayload,
                paymentMode: 'ONLINE_RAZORPAY',
                paymentStatus: 'PAID',
                bookingStatus: 'CONFIRMED',
                paymentReference: response.razorpay_order_id,
                transactionId: response.razorpay_payment_id,
                currentStage: 1
              };

              if (typeof Api !== 'undefined' && Api.createBooking) {
                await Api.createBooking(confirmedData);
              }
              await claimRewardIfEarned();

              this.persistConfirmedBookingLocally(confirmedData);
              this.safeShowToast('Payment successful! Booking confirmed.', 'success');
              this.finalizeConfirmedMultiBooking([confirmedData]);
            } else {
              throw new Error('Payment signature verification failed.');
            }
          } catch (vErr) {
            this.safeShowToast(vErr.message || 'Payment verification failed.', 'error');
            this.resetCheckoutButtonState();
          }
        },
        prefill: {
          name: this.selectedPatientName,
          contact: this.selectedPatientPhone,
          email: this.selectedPatientEmail || ''
        },
        theme: { color: '#078866' },
        modal: {
          ondismiss: () => {
            this.safeShowToast('Payment cancelled by user.', 'info');
            this.resetCheckoutButtonState();
          }
        }
      };

      const rzp = new Razorpay(rzpOptions);
      rzp.open();
    } catch (err) {
      this.safeShowToast(err.message || 'Error opening Razorpay payment gateway.', 'error');
      this.resetCheckoutButtonState();
    }
  },

  finalizeConfirmedMultiBooking(patientBookingsData) {
    this.clearPersistedWizardState();
    localStorage.removeItem('selfcare_active_addon_booking_id');
    localStorage.removeItem('selfcare_active_addon_booking_data');
    localStorage.removeItem('selfcare_applied_referral_coupon');
    localStorage.removeItem('selfcare_favorite_technician');
    sessionStorage.removeItem('selfcare_addon_booking');

    this.cart = [];
    this.appliedReferral = null;
    this.selectedFavoriteTechnician = '';
    this.saveCartState();
    this.renderCartUI();
    this.updateCartBadgeUI();

    const targetBookingId = (patientBookingsData && patientBookingsData[0] && patientBookingsData[0].bookingId)
      ? patientBookingsData[0].bookingId
      : '';

    setTimeout(() => {
      window.location.href = targetBookingId
        ? `bookings.html?id=${encodeURIComponent(targetBookingId)}`
        : 'bookings.html';
    }, 700);
  },

  resetCheckoutButtonState() {
    this.isProcessingCheckout = false;
    this.updateBottomControlBarUI();
  },

  removeItem(index) {
    if (index >= 0 && index < this.cart.length) {
      const item = this.cart[index];
      if (item && (item.isExistingBookingItem || item.isExistingLocked)) {
        this.safeShowToast('Already booked tests cannot be removed from this visit', 'info');
        return;
      }

      const removed = this.cart.splice(index, 1);
      this.saveCartState();
      this.renderCartUI();
      this.updateCartBadgeUI();
      this.updateBottomControlBarUI();
      if (removed && removed[0]) {
        this.safeShowToast(`${removed[0].name || 'Item'} removed`, 'info');
      }
    }
  },

  exitAddonMode() {
    this.clearPersistedWizardState();
    this.isAddonMode = false;
    this.addonBookingId = null;
    this.addonBooking = null;
    this.existingBookingItems = [];
    localStorage.removeItem('selfcare_active_addon_booking_id');
    localStorage.removeItem('selfcare_active_addon_booking_data');
    sessionStorage.removeItem('selfcare_addon_booking');

    this.cart = this.cart.filter(i => i && !i.isExistingBookingItem && !i.isExistingLocked);
    this.saveCartState();

    if (typeof window !== 'undefined' && window.history && window.history.replaceState) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    window.location.reload();
  },

  clearAllCartItems() {
    if (this.isAddonMode) {
      if (confirm('Remove all newly added tests and exit Add-on Mode?')) {
        this.exitAddonMode();
      }
      return;
    }

    if (confirm('Clear all items from your cart?')) {
      this.clearPersistedWizardState();
      this.cart = [];
      this.saveCartState();
      this.renderCartUI();
      this.updateCartBadgeUI();
    }
  },

  saveCartState() {
    try {
      const newlyAddedOnly = this.cart.filter(i => i && !i.isExistingBookingItem && !i.isExistingLocked);
      const cartStr = JSON.stringify(newlyAddedOnly);
      localStorage.setItem('cart', cartStr);
      localStorage.setItem('selfcare_cart', cartStr);

      const activeUser = localStorage.getItem('selfcare_active_user');
      if (activeUser) {
        localStorage.setItem(`selfcare_cart_${activeUser}`, cartStr);
      }

      if (typeof App !== 'undefined') {
        App.cart = newlyAddedOnly;
        if (typeof App.updateCartBadge === 'function') App.updateCartBadge();
      }

      if (typeof OfflineDB !== 'undefined' && typeof OfflineDB.saveCart === 'function') {
        OfflineDB.saveCart(newlyAddedOnly).catch(() => {});
      }
    } catch (e) {
      console.warn('Error saving cart state:', e);
    }
  },

  persistConfirmedBookingLocally(bookingRecord) {
    try {
      const phone = String(bookingRecord.patientPhone || bookingRecord.primaryMobile || '').replace(/\D/g, '').slice(-10);
      const keys = ['selfcare_bookings_db', 'selfcare_recent_bookings', 'selfcare_all_bookings'];
      if (phone) keys.push(`selfcare_bookings_${phone}`);

      const targetBId = String(bookingRecord.bookingId).toUpperCase();
      keys.forEach(k => {
        let list = [];
        try { list = JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { list = []; }
        if (!Array.isArray(list)) list = [];

        const existingIdx = list.findIndex(b => b && String(b.bookingId).toUpperCase() === targetBId);
        if (existingIdx !== -1) {
          list[existingIdx] = { ...list[existingIdx], ...bookingRecord };
        } else {
          list.unshift(bookingRecord);
        }
        localStorage.setItem(k, JSON.stringify(list));
      });
    } catch (e) {}
  },

  openEditAddressModal(patientId = null) {
    const targetId = patientId || this.selectedPatientId || 'SELF';
    this.editingPatientId = targetId;

    const targetMember = this.familyMembers.find(m => m && String(m.id).toUpperCase() === String(targetId).toUpperCase())
      || this.familyMembers[0]
      || {};

    const modalTitle = document.querySelector('#edit-address-modal .modal-title-wrap h3');
    if (modalTitle) modalTitle.textContent = `Edit Details: ${targetMember.name || 'Patient'}`;

    const phoneInput = document.getElementById('cart-edit-phone-input');
    const addressInput = document.getElementById('cart-edit-address-input');
    const locationInput = document.getElementById('cart-edit-location-input');

    const phone = targetMember.mobile || this.selectedPatientPhone || this.getPrimaryUserMobile() || '';
    const address = targetMember.address || this.currentPickupAddress || '';
    const loc = (targetMember.location && targetMember.location !== 'Not set')
      ? targetMember.location
      : (this.currentPickupLocation !== 'Not set' ? this.currentPickupLocation : '');

    if (phoneInput) phoneInput.value = phone;
    if (addressInput) addressInput.value = address;
    if (locationInput) locationInput.value = loc;

    this.openModal('edit-address-modal');
  },

  saveUpdatedAddressLocation() {
    const phoneInput = document.getElementById('cart-edit-phone-input');
    const addressInput = document.getElementById('cart-edit-address-input');
    const locationInput = document.getElementById('cart-edit-location-input');

    const phone = phoneInput ? phoneInput.value.trim() : '';
    const addr = addressInput ? addressInput.value.trim() : '';
    const loc = locationInput ? locationInput.value.trim() : '';

    if (!phone || phone.length !== 10 || !/^\d{10}$/.test(phone)) {
      this.safeShowToast('Please enter a valid 10-digit mobile number', 'error');
      return;
    }

    if (!addr) {
      this.safeShowToast('Please enter pickup address', 'error');
      return;
    }

    const targetId = String(this.editingPatientId || 'SELF').toUpperCase();
    const target = this.familyMembers.find(p => p && String(p.id).toUpperCase() === targetId);

    if (target) {
      target.mobile = phone;
      target.address = addr;
      target.location = loc || 'Not set';
    }

    const primaryMobile = this.getPrimaryUserMobile();
    const nonSelf = this.familyMembers.filter(m => m && String(m.id).toUpperCase() !== 'SELF');

    if (targetId === 'SELF') {
      this.selectedPatientPhone = phone;
      this.currentPickupAddress = addr;
      this.currentPickupLocation = loc || 'Not set';

      const user = (typeof Auth !== 'undefined' && Auth.getUser && Auth.getUser()) || {};
      const updatedUser = {
        ...user,
        mobile: phone,
        address: this.currentPickupAddress,
        location: this.currentPickupLocation
      };
      try {
        localStorage.setItem(`selfcare_profile_${phone}`, JSON.stringify(updatedUser));
        localStorage.setItem('selfcare_customer_profile', JSON.stringify(updatedUser));
      } catch (e) {}
      if (typeof Auth !== 'undefined' && typeof Auth.setMemoryUser === 'function') {
        Auth.setMemoryUser(updatedUser);
      }
      this.syncProfileSnapshot(updatedUser, nonSelf);
    } else {
      this.syncProfileSnapshot(null, nonSelf);
    }

    if (nonSelf.length > 0) {
      try {
        localStorage.setItem(`selfcare_family_${primaryMobile}`, JSON.stringify(nonSelf));
        localStorage.setItem('selfcare_family_members', JSON.stringify(nonSelf));
      } catch (e) {}
    }

    this.renderSelectedPatientCard();
    this.closeModal('edit-address-modal');
    this.safeShowToast(`${target ? target.name : 'Patient'} details updated ✓`, 'success');
  },

  detectGpsLocation(targetId) {
    if (!navigator.geolocation) {
      this.safeShowToast('GPS not supported on this browser', 'error');
      return;
    }
    this.safeShowToast('Detecting current GPS location...', 'info');

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        const url = `https://maps.google.com/?q=${lat},${lng}`;
        const input = document.getElementById(targetId);
        if (input) input.value = url;
        this.safeShowToast('GPS Location fetched successfully!', 'success');
      },
      () => {
        this.safeShowToast('Could not fetch GPS. Please turn on location.', 'error');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  },

  openModal(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'flex';
  },

  closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  },

  updateCartBadgeUI() {
    const badges = document.querySelectorAll('.cart-badge');
    const count = this.cart.filter(i => i && !i.isExistingBookingItem && !i.isExistingLocked).length;
    badges.forEach(b => {
      if (count > 0) {
        b.textContent = count;
        b.style.display = 'inline-block';
      } else {
        b.textContent = '0';
        b.style.display = 'none';
      }
    });
  }
};

document.addEventListener('DOMContentLoaded', () => {
  CartPage.init();
});

if (typeof window !== 'undefined') {
  window.CartPage = CartPage;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = CartPage;
}
