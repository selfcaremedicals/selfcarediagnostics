/* file: assets/js/newbookings.js */
const NewBookingsApp = {
  RECEIPT_DRIVE_FOLDER_ID: '1wBorw9PqZIPhCO0cTJ6n2ecx-sYtbOEA',
  HOME_COLLECTION_THRESHOLD: 400,
  REFERRAL_MAX_CAP: 2499,

  currentCaptain: null,
  catalogueList: [],
  inPageCart: [],
  queuedPatients: [],
  expandedQueuedIndex: null,

  activeMembership: null,
  appliedCoupon: null,
  currentPaymentMode: 'CASH',
  activeCashTendered: 0,
  activeChangeReturned: 0,
  lastGeneratedBooking: null,

  customerClassification: 'NEW',
  isExistingMobile: false,
  verifiedNotInBackend: false,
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
  pendingBatchList: null,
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

  safeEscape(str) {
    if (typeof Utils !== 'undefined' && typeof Utils.escapeHtml === 'function') {
      return Utils.escapeHtml(str);
    }
    return String(str || '').replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
    }[m]));
  },

  safeToast(msg, type = 'info') {
    if (typeof Utils !== 'undefined' && typeof Utils.showToast === 'function') {
      Utils.showToast(msg, type);
    } else {
      console.log(`[NewBookings:${type}]`, msg);
    }
  },

  async init() {
    this.currentCaptain = this.getCaptainSession();
    if (!this.currentCaptain) {
      window.location.replace('login.html?portal=staff');
      return;
    }

    const capNameEl = document.getElementById('nb-captain-name');
    if (capNameEl) capNameEl.textContent = this.currentCaptain.name;

    this.refreshWalletBadge();
    this.injectFamilyPickerModal();
    this.loadDoctorDirectory();
    await this.loadCatalogueData();
    this.renderQueuedPatientsList();
    this.renderInPageCart();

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
      const pill = document.getElementById('nb-captain-earning-pill');
      if (pill) pill.textContent = `Wallet: ₹${Number(w.availableBalance || 0)}`;
    } catch (e) {}
  },

  getLocalYmd(d = new Date()) {
    const dt = (d instanceof Date && !isNaN(d.getTime())) ? d : new Date();
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  },

  focusCatalogueSearch() {
    const input = document.getElementById('catalogue-search-input');
    if (input) {
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      input.focus();
    }
  },

  inferTubeTypesForItems(items = []) {
    const tubes = new Set();
    const list = Array.isArray(items) ? items : [];
    list.forEach(item => {
      const name = `${item?.name || item?.TestName || ''} ${item?.code || item?.TestCode || ''}`.toUpperCase();
      if (/CBC|HEMOGRAM|HAEMOGRAM|HBA1C|ESR|BLOOD GROUP|PLATELET/.test(name)) tubes.add('EDTA (Purple/Lavender)');
      if (/FBS|PPBS|RBS|GLUCOSE|SUGAR|FASTING|POST PRANDIAL/.test(name)) tubes.add('Fluoride (Grey)');
      if (/\bPT\b|\bINR\b|\bAPTT\b|COAG|D-DIMER/.test(name)) tubes.add('Sodium Citrate (Blue)');
      if (/URINE|CUE|MICROALBUMIN/.test(name)) tubes.add('Urine Container');
      if (/STOOL/.test(name)) tubes.add('Stool Container');
      if (/LIPID|LFT|KFT|RFT|THYROID|TSH|T3|T4|CREATININE|UREA|VITAMIN|IRON|FERRITIN|CRP|PACKAGE|PROFILE/.test(name)) {
        tubes.add('SST / Plain (Yellow/Red)');
      }
    });
    if (tubes.size === 0) tubes.add('SST / Plain (Yellow/Red)');
    return Array.from(tubes);
  },

  updatePatientSlotIndicators() {
    const slot = this.queuedPatients.length + 1;
    const activeEl = document.getElementById('nb-active-patient-slot');
    const tagEl = document.getElementById('nb-cart-patient-tag');
    if (activeEl) activeEl.textContent = `Patient #${slot}`;
    if (tagEl) tagEl.textContent = `(Patient #${slot})`;
  },

  capturePatientDraft(calc = null) {
    const mobile = String(document.getElementById('cust-mobile-input')?.value || '').replace(/\D/g, '').slice(0, 10);
    const salutation = document.getElementById('cust-salutation-select')?.value || 'Mr.';
    const rawName = String(document.getElementById('cust-name-input')?.value || '').trim();
    const dob = this.normalizeDobForDateInput(document.getElementById('cust-dob-input')?.value || '');
    const ageInputVal = String(document.getElementById('cust-age-input')?.value || '').trim();
    const age = dob ? String(this.calculateAgeFromDob(dob)) : ageInputVal;
    const gender = document.getElementById('cust-gender-select')?.value || 'Male';
    const email = String(document.getElementById('cust-email-input')?.value || '').trim();
    const address = String(document.getElementById('cust-address-input')?.value || '').trim();
    const gpsLocation = String(document.getElementById('cust-gps-input')?.value || '').trim();
    const doctor = String(document.getElementById('cust-doctor-input')?.value || '').trim();
    const c = calc || this.evaluateBillAndCaptainCredit();

    return {
      selectedForPrint: true,
      bookingId: `SCDHC${Math.floor(100000 + Math.random() * 900000)}`,
      salutation,
      name: rawName ? `${salutation} ${rawName}` : '',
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
      memberId: this.selectedMemberRecord?.id || '',
      itemsSnapshot: [...this.inPageCart],
      totalMrp: c.totalMrp,
      subtotal: c.subtotal,
      regularDiscount: c.regularDiscount,
      membershipDiscount: c.membershipDiscount,
      couponDiscount: c.couponDiscount,
      couponCode: this.appliedCoupon?.code || '',
      doorstepCharge: c.doorstepCharge,
      finalAmount: c.finalPayable,
      isMultiVisit: c.isMultiVisit,
      isSameDayHouseholdAddon: c.isSameDayHouseholdAddon,
      linkedBookingId: c.linkedBookingId,
      techEarning: c.captainEarning,
      earningReason: c.earningReason,
      visitLabel: c.isSameDayHouseholdAddon
        ? 'Same-Day Add-On (₹50)'
        : `${c.isMultiVisit ? 'Multi-Visit' : 'Single Visit'} (₹${c.captainEarning})`
    };
  },

  validatePatientDraft(draft, focusField = true) {
    if (this.inPageCart.length === 0 && draft.itemsSnapshot.length === 0) {
      this.safeToast('Please add at least one test to bill', 'error');
      return false;
    }
    if (draft.mobile.length !== 10) {
      this.safeToast('Enter valid 10-digit mobile number', 'error');
      if (focusField) document.getElementById('cust-mobile-input')?.focus();
      return false;
    }
    if (!draft.rawName) {
      this.safeToast('Enter patient full name', 'error');
      if (focusField) document.getElementById('cust-name-input')?.focus();
      return false;
    }
    if (!draft.age) {
      this.safeToast('Age is mandatory', 'error');
      if (focusField) document.getElementById('cust-age-input')?.focus();
      return false;
    }
    if (!draft.address) {
      this.safeToast('Home Collection Address is mandatory', 'error');
      if (focusField) document.getElementById('cust-address-input')?.focus();
      return false;
    }
    if (!draft.gpsLocation) {
      this.safeToast('Tap "Get Location" to capture customer GPS!', 'error');
      return false;
    }
    if (!draft.doctor) {
      this.safeToast('Referring Doctor / Hospital is mandatory', 'error');
      if (focusField) document.getElementById('cust-doctor-input')?.focus();
      return false;
    }
    return true;
  },

  addCurrentPatientAndStartNew() {
    const draft = this.capturePatientDraft();
    if (!this.validatePatientDraft(draft, true)) return;

    this.queuedPatients.push(draft);
    this.expandedQueuedIndex = null;

    const keepMobile = draft.mobile;
    const keepAddress = draft.address;
    const keepGps = draft.gpsLocation;
    const keepDoctor = draft.doctor;

    this.inPageCart = [];
    this.appliedCoupon = null;
    this.activeCashTendered = 0;
    this.activeChangeReturned = 0;
    this.selectedMemberRecord = null;
    document.getElementById('cust-name-input').value = '';
    document.getElementById('cust-dob-input').value = '';
    document.getElementById('cust-age-input').value = '';
    document.getElementById('cust-email-input').value = '';
    document.getElementById('cust-mobile-input').value = keepMobile;
    document.getElementById('cust-address-input').value = keepAddress;
    document.getElementById('cust-gps-input').value = keepGps;
    document.getElementById('cust-doctor-input').value = keepDoctor;
    document.getElementById('cash-tendered-input').value = '';

    this.renderQueuedPatientsList();
    this.renderInPageCart();
    this.safeToast(`Patient #${this.queuedPatients.length} saved in queue. Enter next family member.`, 'success');
  },

  toggleQueuedPatientDropdown(idx) {
    this.expandedQueuedIndex = (this.expandedQueuedIndex === idx) ? null : idx;
    this.renderQueuedPatientsList();
  },

  toggleQueuedPatientSelection(idx, checked) {
    if (this.queuedPatients[idx]) {
      this.queuedPatients[idx].selectedForPrint = Boolean(checked);
      this.renderInPageCart();
    }
  },

  loadQueuedPatientToForm(idx, ev) {
    if (ev) ev.stopPropagation();
    const target = this.queuedPatients[idx];
    if (!target) return;

    const currentDraft = this.capturePatientDraft();
    const hasWork = Boolean(currentDraft.rawName || currentDraft.itemsSnapshot.length > 0);
    this.queuedPatients.splice(idx, 1);
    if (hasWork) this.queuedPatients.push(currentDraft);

    const normDob = this.normalizeDobForDateInput(target.dob || '');
    document.getElementById('cust-mobile-input').value = target.mobile || '';
    document.getElementById('cust-salutation-select').value = target.salutation || 'Mr.';
    document.getElementById('cust-name-input').value = target.rawName || '';
    document.getElementById('cust-dob-input').value = normDob;
    document.getElementById('cust-age-input').value = normDob ? this.calculateAgeFromDob(normDob) : (target.age || '');
    document.getElementById('cust-gender-select').value = target.gender || 'Male';
    document.getElementById('cust-email-input').value = target.email || '';
    document.getElementById('cust-address-input').value = target.address || '';
    document.getElementById('cust-gps-input').value = target.gpsLocation || '';
    document.getElementById('cust-doctor-input').value = target.doctor || '';
    this.inPageCart = [...(target.itemsSnapshot || [])];
    this.expandedQueuedIndex = null;

    this.renderQueuedPatientsList();
    this.renderInPageCart();
  },

  removeQueuedPatient(idx, ev) {
    if (ev) ev.stopPropagation();
    this.queuedPatients.splice(idx, 1);
    if (this.expandedQueuedIndex === idx) this.expandedQueuedIndex = null;
    this.renderQueuedPatientsList();
    this.renderInPageCart();
  },

  renderQueuedPatientsList() {
    const el = document.getElementById('nb-queued-patients-list');
    this.updatePatientSlotIndicators();
    if (!el) return;

    if (!this.queuedPatients.length) {
      el.style.display = 'none';
      el.innerHTML = '';
      return;
    }

    el.style.display = 'flex';
    el.innerHTML = this.queuedPatients.map((p, idx) => {
      const open = this.expandedQueuedIndex === idx;
      const checked = p.selectedForPrint !== false;
      const tests = (p.itemsSnapshot || []).map(i => i.name);
      const dispAge = p.dob ? this.calculateAgeFromDob(p.dob) : p.age;
      return `
        <div class="queued-patient-dropdown" data-qp-idx="${idx}">
          <div class="queued-patient-header">
            <input type="checkbox" class="queued-patient-select-check" ${checked ? 'checked' : ''}>
            <div class="queued-patient-title-wrap">
              <span class="queued-patient-title">${open ? '▾' : '▸'} Patient #${idx + 1}: ${this.safeEscape(p.name)} (${this.safeEscape(dispAge)}Y / ${this.safeEscape(p.gender)})</span>
              <span class="queued-patient-sub">+91 ${this.safeEscape(p.mobile)} • ${tests.length} Tests • ₹${p.finalAmount}</span>
            </div>
            <div class="queued-patient-actions">
              <button type="button" class="btn-qp-mini" data-qp-edit="1">Edit</button>
              <button type="button" class="btn-qp-mini danger" data-qp-del="1">✕</button>
            </div>
          </div>
          ${open ? `
            <div class="queued-patient-body">
              <div><strong>Ref. Dr:</strong> ${this.safeEscape(p.doctor)} • <strong>Credit:</strong> +₹${p.techEarning}</div>
              <ul class="queued-patient-tests">${tests.map(t => `<li>${this.safeEscape(t)}</li>`).join('')}</ul>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    el.querySelectorAll('.queued-patient-dropdown').forEach(row => {
      const idx = Number(row.getAttribute('data-qp-idx'));
      row.querySelector('.queued-patient-header')?.addEventListener('click', () => this.toggleQueuedPatientDropdown(idx));
      row.querySelector('.queued-patient-select-check')?.addEventListener('click', (ev) => ev.stopPropagation());
      row.querySelector('.queued-patient-select-check')?.addEventListener('change', (ev) => this.toggleQueuedPatientSelection(idx, ev.target.checked));
      row.querySelector('[data-qp-edit]')?.addEventListener('click', (ev) => this.loadQueuedPatientToForm(idx, ev));
      row.querySelector('[data-qp-del]')?.addEventListener('click', (ev) => this.removeQueuedPatient(idx, ev));
    });
  },

  collectBatchPatients(onlySelected = false) {
    const list = onlySelected
      ? this.queuedPatients.filter(p => p.selectedForPrint !== false)
      : [...this.queuedPatients];

    const draft = this.capturePatientDraft();
    const hasCurrentInput = Boolean(draft.rawName || draft.itemsSnapshot.length > 0);
    if (hasCurrentInput) {
      if (!this.validatePatientDraft(draft, true)) return null;
      list.push(draft);
    }

    if (!list.length) {
      this.safeToast('Please select or enter at least one patient with tests', 'error');
      return null;
    }
    return list;
  },

  async handleSelectToPrint() {
    const batch = this.collectBatchPatients(true);
    if (!batch) return;

    const totalGrand = batch.reduce((s, p) => s + Number(p.finalAmount || 0), 0);
    if (this.currentPaymentMode === 'CASH' && (!this.activeCashTendered || this.activeCashTendered < totalGrand)) {
      this.safeToast(`Enter Cash Received (minimum ₹${totalGrand} for ${batch.length} bill(s))`, 'error');
      document.getElementById('cash-tendered-input')?.focus();
      return;
    }

    const created = [];
    for (let i = 0; i < batch.length; i++) {
      const p = batch[i];
      const rec = await this.finalizeAndStoreBooking({
        ...p,
        cashTendered: i === 0 ? this.activeCashTendered : 0,
        changeReturned: i === batch.length - 1 ? this.activeChangeReturned : 0,
        paymentMode: this.currentPaymentMode === 'LINK' ? 'ONLINE_RAZORPAY' : 'CASH',
        paymentStatus: 'PAID',
        isCash: this.currentPaymentMode !== 'LINK'
      }, { skipRedirect: true });
      if (rec) created.push(rec);
    }

    if (created.length) {
      this.queuedPatients = [];
      this.expandedQueuedIndex = null;
      this.clearInPageCart();
      this.renderQueuedPatientsList();
      localStorage.setItem('selfcare_multi_print_batch', JSON.stringify(created));
      window.location.href = `pdf.html?bookingId=${encodeURIComponent(created[created.length - 1].bookingId)}`;
    }
  },

  handleSalutationChange(sal) {
    const g = document.getElementById('cust-gender-select');
    if (!g) return;
    if (sal === 'Mr.' || sal === 'Master') g.value = 'Male';
    else if (sal === 'Mrs.' || sal === 'Ms.') g.value = 'Female';
  },

  normalizeDobForDateInput(rawDob) {
    if (!rawDob) return '';
    if (rawDob instanceof Date && !isNaN(rawDob.getTime())) return this.getLocalYmd(rawDob);
    const s = String(rawDob).trim().replace(/^'/, '');
    if (!s || s.toLowerCase() === 'undefined' || s.toLowerCase() === 'null') return '';
    const ymdMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (ymdMatch) return `${ymdMatch[1]}-${String(Number(ymdMatch[2])).padStart(2, '0')}-${String(Number(ymdMatch[3])).padStart(2, '0')}`;
    const dmy = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/);
    if (dmy) return `${dmy[3]}-${String(Number(dmy[2])).padStart(2, '0')}-${String(Number(dmy[1])).padStart(2, '0')}`;
    const p = new Date(s);
    return !isNaN(p.getTime()) ? this.getLocalYmd(p) : '';
  },

  calculateAgeFromDob(dobString) {
    const norm = this.normalizeDobForDateInput(dobString);
    if (!norm) return '';
    const [y, m, d] = norm.split('-').map(Number);
    if (!y || !m || !d) return '';
    const dob = new Date(y, m - 1, d);
    if (isNaN(dob.getTime())) return '';
    const today = new Date();
    let age = today.getFullYear() - dob.getFullYear();
    const monthDiff = today.getMonth() - dob.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dob.getDate())) age--;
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
      this.safeToast('GPS Location not supported on this device', 'error');
      return;
    }
    this.safeToast('Capturing customer GPS location...', 'info');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        this.capturedGpsCoords = { lat, lng };
        const gpsInput = document.getElementById('cust-gps-input');
        if (gpsInput) gpsInput.value = `${lat}, ${lng}`;
        this.safeToast(`Location captured (${lat}, ${lng})`, 'success');
      },
      () => this.safeToast('Please enable GPS location permission in browser settings.', 'error'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  },

  async loadCatalogueData() {
    try {
      const cachedTests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || localStorage.getItem('cache_tests') || '[]');
      const cachedPkgs = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || localStorage.getItem('cache_packages') || '[]');
      if (cachedTests.length > 0 || cachedPkgs.length > 0) {
        this.catalogueList = [
          ...cachedTests.map(t => ({ ...t, itemType: 'test' })),
          ...cachedPkgs.map(p => ({ ...p, itemType: 'package' }))
        ];
        const counter = document.getElementById('cat-items-counter');
        if (counter) counter.textContent = `${this.catalogueList.length} Live Items`;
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
          const counter = document.getElementById('cat-items-counter');
          if (counter) counter.textContent = `${this.catalogueList.length} Live Items`;
        }
      }
    } catch (e) {}
  },

  async forceSyncCatalogue() {
    this.safeToast('Syncing latest prices...', 'info');
    await this.loadCatalogueData();
    this.safeToast(`Updated! ${this.catalogueList.length} items ready.`, 'success');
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
        <div class="dropdown-item-row" data-item-code="${this.safeEscape(code)}">
          <div class="dd-left-meta">
            <strong>${this.safeEscape(name)}</strong>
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
    dropdown.querySelectorAll('.dropdown-item-row').forEach(row => {
      row.addEventListener('click', () => this.addItemToInPageCart(row.getAttribute('data-item-code')));
    });
    dropdown.style.display = 'block';
  },

  clearSearch() {
    const input = document.getElementById('catalogue-search-input');
    if (input) input.value = '';
    const dropdown = document.getElementById('search-results-dropdown');
    if (dropdown) dropdown.style.display = 'none';
    const clearBtn = document.getElementById('clear-search-btn');
    if (clearBtn) clearBtn.style.display = 'none';
  },

  checkCartConflict(newItem) {
    const alertBox = document.getElementById('cart-conflict-alert-box');
    if (this.inPageCart.some(i => i.code === newItem.code || i.id === newItem.id)) {
      this.safeToast(`"${newItem.name}" already in bill`, 'info');
      return true;
    }
    if (typeof ConflictValidator !== 'undefined' && typeof ConflictValidator.checkConflict === 'function') {
      const conflict = ConflictValidator.checkConflict(newItem, this.inPageCart);
      if (conflict && conflict.hasConflict) {
        if (alertBox) { alertBox.innerHTML = this.safeEscape(conflict.reason); alertBox.style.display = 'block'; }
        this.safeToast(conflict.reason, 'error');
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
      id, code, name,
      price: Number(item.OfferPrice || item.price || 0),
      mrp: Number(item.MRP || item.mrp || item.OfferPrice || 0),
      type: item.itemType === 'package' ? 'package' : 'test',
      TAT: item.TAT || '6–12 Hours'
    };
    if (this.checkCartConflict(cartItem)) return;
    this.inPageCart.push(cartItem);
    this.clearSearch();
    this.renderInPageCart();
    this.safeToast(`Added "${name}" to bill`, 'success');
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
    const coupInput = document.getElementById('lab-coupon-code-input');
    if (coupInput) coupInput.value = '';
    const statusMsg = document.getElementById('coupon-status-msg');
    if (statusMsg) statusMsg.style.display = 'none';
    const cashInput = document.getElementById('cash-tendered-input');
    if (cashInput) cashInput.value = '';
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
      const isSameAddress = (cleanAddr.length >= 12 && bAddr.length >= 12 && (bAddr === cleanAddr || bAddr.includes(cleanAddr) || cleanAddr.includes(bAddr)));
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
    const couponDiscount = this.appliedCoupon ? Math.min(this.REFERRAL_MAX_CAP, Math.round((subtotal * Number(this.appliedCoupon.percent || 10)) / 100)) : 0;
    const netTestSubtotal = Math.max(0, subtotal - membershipDiscount - couponDiscount);

    const blob = this.inPageCart.map(i => `${i.name || ''} ${i.code || ''}`).join(' ').toUpperCase();
    const isMultiVisit = /FBS|FASTING/.test(blob) && /PPBS|POST\s*PRANDIAL/.test(blob);

    const mobile = String(document.getElementById('cust-mobile-input')?.value || '').replace(/\D/g, '').slice(0, 10);
    const address = String(document.getElementById('cust-address-input')?.value || '').trim();
    const todayYmd = this.getLocalYmd(new Date());

    const todayHouseholdOrders = this.getTodayBookingsForHousehold(mobile, address, todayYmd);
    const isSameDayHouseholdAddon = todayHouseholdOrders.length > 0 || this.queuedPatients.length > 0;

    let doorstepCharge = 0;
    if (this.inPageCart.length > 0 && !isSameDayHouseholdAddon && !isVipMember && netTestSubtotal < this.HOME_COLLECTION_THRESHOLD) {
      doorstepCharge = isMultiVisit ? 300 : 200;
    }

    const finalPayable = netTestSubtotal + doorstepCharge;
    const isBrandNewSelfcareCustomer = !this.isExistingMobile && this.verifiedNotInBackend;

    let captainEarning = 0;
    let earningReason = '';

    if (isSameDayHouseholdAddon) {
      captainEarning = 50;
      const prevPatient = todayHouseholdOrders[0]?.patientName || this.queuedPatients[0]?.name || 'Same House';
      earningReason = `Same-Day House Add-On (₹50) • Linked to ${prevPatient}`;
    } else if (isBrandNewSelfcareCustomer && netTestSubtotal >= 1000) {
      captainEarning = isMultiVisit ? 400 : 300;
      earningReason = `Self Booking New Backend Customer ≥ ₹1000 (${isMultiVisit ? 'Multi ₹400' : 'Single ₹300'})`;
    } else {
      captainEarning = isMultiVisit ? 300 : 200;
      earningReason = `New Customer / New Day (${isMultiVisit ? 'Multi-Visit ₹300' : 'Single Visit ₹200'})`;
    }

    return {
      totalMrp, subtotal, regularDiscount, isVipMember, membershipDiscount,
      couponDiscount, netTestSubtotal, isMultiVisit, isSameDayHouseholdAddon,
      linkedBookingId: todayHouseholdOrders[0]?.bookingId || this.queuedPatients[0]?.bookingId || '',
      doorstepCharge, finalPayable, captainEarning, earningReason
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
          <div class="inpage-cart-item" data-cart-idx="${idx}">
            <div class="cart-item-info">
              <strong>${this.safeEscape(item.name)}</strong>
              <span class="cat-type-pill">${item.type === 'package' ? 'PACKAGE' : 'TEST'}</span>
              <span style="font-size:10px; color:#6B7280; margin-left:4px;">MRP: ₹${item.mrp}</span>
            </div>
            <div class="cart-item-right">
              <strong style="color:#111827; font-size:13px;">₹${item.price}</strong>
              <button type="button" class="btn-del-item">✕</button>
            </div>
          </div>
        `).join('');
        container.querySelectorAll('.inpage-cart-item').forEach(row => {
          const idx = Number(row.getAttribute('data-cart-idx'));
          row.querySelector('.btn-del-item')?.addEventListener('click', () => this.removeItemFromInPageCart(idx));
        });
      }
    }

    const calc = this.evaluateBillAndCaptainCredit();
    document.getElementById('lab-bill-mrp').textContent = `₹${calc.totalMrp}`;
    document.getElementById('lab-bill-discount-line').textContent = `- ₹${calc.regularDiscount}`;

    const memRow = document.getElementById('membership-discount-row');
    if (calc.membershipDiscount > 0) {
      memRow.style.display = 'flex';
      document.getElementById('lab-bill-membership-line').textContent = `- ₹${calc.membershipDiscount}`;
    } else memRow.style.display = 'none';

    const coupRow = document.getElementById('coupon-discount-row');
    if (this.appliedCoupon && calc.couponDiscount > 0) {
      coupRow.style.display = 'flex';
      document.getElementById('lab-bill-coupon-label').textContent = `${this.appliedCoupon.label}:`;
      document.getElementById('lab-bill-coupon-line').textContent = `- ₹${calc.couponDiscount}`;
    } else coupRow.style.display = 'none';

    const chargeLabelEl = document.getElementById('hc-doorstep-charge-label');
    const chargeValEl = document.getElementById('hc-doorstep-charge-val');

    if (calc.isSameDayHouseholdAddon) {
      chargeLabelEl.textContent = 'Home Collection (Same-Day Add-On):';
      chargeValEl.textContent = 'FREE (₹0)';
    } else if (calc.isVipMember) {
      chargeLabelEl.textContent = 'Home Collection (VIP Member):';
      chargeValEl.textContent = 'FREE (₹0)';
    } else if (calc.netTestSubtotal >= this.HOME_COLLECTION_THRESHOLD) {
      chargeLabelEl.textContent = 'Home Collection (₹400+ Free):';
      chargeValEl.textContent = 'FREE (₹0)';
    } else {
      chargeLabelEl.textContent = `Home Collection (${calc.isMultiVisit ? 'Multi' : 'Single'} < ₹400):`;
      chargeValEl.textContent = calc.doorstepCharge > 0 ? `+ ₹${calc.doorstepCharge}` : 'FREE (₹0)';
    }

    const nudgeEl = document.getElementById('nb-free-collection-nudge');
    if (nudgeEl) {
      const showNudge = !calc.isSameDayHouseholdAddon && !calc.isVipMember && calc.doorstepCharge > 0 && calc.netTestSubtotal > 0 && calc.netTestSubtotal < this.HOME_COLLECTION_THRESHOLD;
      if (showNudge) {
        const remaining = Math.ceil(this.HOME_COLLECTION_THRESHOLD - calc.netTestSubtotal);
        nudgeEl.style.display = 'flex';
        nudgeEl.innerHTML = `
          <span>💡 Add <strong>₹${remaining}</strong> more to get <strong>FREE home collection</strong></span>
          <button type="button" class="nudge-add-btn" onclick="NewBookingsApp.focusCatalogueSearch()">+ Add</button>
        `;
      } else {
        nudgeEl.style.display = 'none';
        nudgeEl.innerHTML = '';
      }
    }

    const queuedTotal = this.queuedPatients.reduce((s, p) => s + Number(p.finalAmount || 0), 0);
    const queuedCredit = this.queuedPatients.reduce((s, p) => s + Number(p.techEarning || 0), 0);
    const displayPayable = calc.finalPayable + queuedTotal;
    const displayCredit = calc.captainEarning + queuedCredit;

    document.getElementById('lab-bill-grand-total').textContent = `₹${displayPayable}`;
    document.getElementById('nb-tech-earn-reason').textContent = this.queuedPatients.length > 0
      ? `${calc.earningReason} + ${this.queuedPatients.length} queued`
      : calc.earningReason;
    document.getElementById('nb-tech-earn-amount').textContent = `+ ₹${displayCredit}`;

    this.calculateCashChange(this.activeCashTendered);
  },

  injectFamilyPickerModal() {
    if (document.getElementById('family-member-picker-modal')) return;
    document.body.insertAdjacentHTML('beforeend', `
      <div id="family-member-picker-modal" class="sia-modal-overlay no-print-section" style="display:none; z-index:4500;">
        <div class="sia-modal-content glass-modal-3d" style="max-width:440px; padding:20px;">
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
    return String(genderHint || '').trim().toLowerCase() === 'female' ? 'Mrs.' : 'Mr.';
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
    const { salutation, cleanName } = this.extractSalutationAndName(person.name || '', person.salutation || '', person.gender || '');
    document.getElementById('cust-salutation-select').value = salutation;
    document.getElementById('cust-name-input').value = cleanName;
    document.getElementById('cust-email-input').value = person.email || '';
    if (person.address) document.getElementById('cust-address-input').value = person.address;
    if (person.gpsLocation) document.getElementById('cust-gps-input').value = person.gpsLocation;
    const gSel = document.getElementById('cust-gender-select');
    if (gSel && person.gender) {
      const gNorm = String(person.gender).charAt(0).toUpperCase() + String(person.gender).slice(1).toLowerCase();
      if (['Male', 'Female', 'Other'].includes(gNorm)) gSel.value = gNorm;
    }
    const normDob = this.normalizeDobForDateInput(person.dob || '');
    document.getElementById('cust-dob-input').value = normDob;
    document.getElementById('cust-age-input').value = normDob ? this.calculateAgeFromDob(normDob) : (person.age || '');
    const memStatus = String(person.membership || '').toUpperCase();
    const isVip = (memStatus.includes('MEMBER') || memStatus.includes('VIP')) && !memStatus.includes('REGULAR');
    this.activeMembership = isVip ? { isMember: true, discountPercent: 10 } : null;
    document.getElementById('disp-patient-id-tag').textContent = isVip ? 'VIP EXISTING CUSTOMER' : 'EXISTING CUSTOMER';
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
    this.safeToast(`Selected: ${person.name}`, 'success');
  },

  openFamilyMemberSelectModal(forceOpen = false) {
    const mobile = String(document.getElementById('cust-mobile-input')?.value || '').replace(/\D/g, '').slice(0, 10);
    const listEl = document.getElementById('fam-picker-list');
    document.getElementById('fam-picker-subtitle').textContent = `+91 ${mobile} • ${this.lookupMembersList.length} Profiles`;
    listEl.innerHTML = this.lookupMembersList.map((m, idx) => {
      const roleTag = idx === 0 ? 'PRIMARY USER' : String(m.relationLabel || 'FAMILY MEMBER').toUpperCase();
      const normDob = this.normalizeDobForDateInput(m.dob || '');
      const liveAge = normDob ? this.calculateAgeFromDob(normDob) : (m.age || '');
      return `
        <div data-fam-idx="${idx}" style="padding:11px 13px; border:1.5px solid #CBD5E1; border-radius:8px; background:#FFFFFF; cursor:pointer; display:flex; justify-content:space-between; align-items:center;">
          <div>
            <strong>${this.safeEscape(m.salutation || '')} ${this.safeEscape(m.name)}</strong><br>
            <span style="font-size:10.5px; color:#4B5563;">${this.safeEscape(roleTag)} • ${this.safeEscape(m.gender || 'Male')}${liveAge !== '' ? ` • ${this.safeEscape(liveAge)} Yrs` : ''}</span>
          </div>
          <span style="font-size:11px; font-weight:800;">Select ➔</span>
        </div>
      `;
    }).join('');
    listEl.querySelectorAll('[data-fam-idx]').forEach(row => {
      row.addEventListener('click', () => this.selectFamilyMemberByIndex(Number(row.getAttribute('data-fam-idx'))));
    });
    if (!forceOpen && this.familyPopupShownForMobile === mobile) return;
    this.familyPopupShownForMobile = mobile;
    document.getElementById('family-member-picker-modal').style.display = 'flex';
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
        name: cleanName, salutation,
        dob: this.normalizeDobForDateInput(obj.dob || obj.DOB || obj.dateOfBirth || ''),
        age: obj.age || obj.Age || obj.patientAge || '',
        gender: gVal, email: obj.email || obj.Email || obj.patientEmail || '',
        address: obj.address || obj.Address || '', gpsLocation: obj.gpsLocation || obj.location || '',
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
    } catch (e) {}
    return members;
  },

  async handleCustomerMobileLookup(val) {
    const mobile = String(val || '').replace(/\D/g, '').slice(0, 10);
    if (mobile.length < 10) {
      this.isExistingMobile = false;
      this.verifiedNotInBackend = false;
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

    this.fetchTodayBookingsForHousehold(mobile);

    const localMembers = this.collectLocalCustomerAndFamily(mobile);
    if (localMembers.length > 0) {
      this.isExistingMobile = true;
      this.verifiedNotInBackend = false;
      this.lookupMembersList = localMembers;
      this.applySelectedPersonToForm(localMembers[0], mobile, true);
      if (localMembers.length > 1) this.openFamilyMemberSelectModal(false);
    } else {
      this.isExistingMobile = false;
      this.verifiedNotInBackend = false;
      this.customerClassification = 'NEW';
      this.activeMembership = null;
      document.getElementById('disp-patient-id-tag').textContent = 'NEW CUSTOMER';
      const hintEl = document.getElementById('nb-customer-status-hint');
      hintEl.style.display = 'block';
      hintEl.textContent = '🆕 Checking Selfcare backend for self-booking slab...';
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
            id: memberId, name: cleanName, salutation,
            dob: this.normalizeDobForDateInput(obj.DOB || obj.dob || obj.DateOfBirth || ''),
            age: obj.Age || obj.age || '', gender: gVal, email: obj.Email || obj.email || '',
            address: obj.Address || obj.address || u?.Address || u?.address || '',
            gpsLocation: obj.GPSLocation || obj.gpsLocation || obj.Location || obj.location || u?.GPSLocation || u?.Location || '',
            membership: rawMem, relationLabel: obj.Relation || obj.relation || relLabel
          });
        };

        if (u && (u.Name || u.name)) addCloud(u, 'Primary User', true);
        const famList = famRes?.members || famRes?.family || famRes?.data || (Array.isArray(famRes) ? famRes : []);
        if (Array.isArray(famList)) famList.forEach(fm => addCloud(fm, fm.Relation || fm.relation || 'Family Member', false));
        localMembers.forEach(lm => { if (!seen.has(lm.name.toLowerCase())) { seen.add(lm.name.toLowerCase()); cloudMembers.push(lm); } });

        if (cloudMembers.length > 0) {
          this.isExistingMobile = true;
          this.verifiedNotInBackend = false;
          this.lookupMembersList = cloudMembers;
          localStorage.setItem(`selfcare_profile_${mobile}`, JSON.stringify({ ...cloudMembers[0], mobile, familyMembers: cloudMembers.slice(1) }));
          localStorage.setItem(`selfcare_family_${mobile}`, JSON.stringify(cloudMembers.slice(1)));
          this.applySelectedPersonToForm(cloudMembers[0], mobile, true);
          if (cloudMembers.length > 1 && this.familyPopupShownForMobile !== mobile) {
            this.openFamilyMemberSelectModal(false);
          }
        } else {
          this.isExistingMobile = false;
          this.verifiedNotInBackend = true;
          const hintEl = document.getElementById('nb-customer-status-hint');
          if (hintEl) {
            hintEl.style.display = 'block';
            hintEl.textContent = '🆕 New Backend Customer (≥ ₹1000 self-booking = ₹300 Single / ₹400 Multi)';
          }
          this.renderInPageCart();
        }
      } catch (e) {}
    }
  },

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
    if (!list.length) { drop.style.display = 'none'; return; }
    drop.innerHTML = list.map(doc => `<div class="doctor-opt-row" data-doc="${this.safeEscape(doc)}">${this.safeEscape(doc)}</div>`).join('');
    drop.querySelectorAll('.doctor-opt-row').forEach(row => {
      row.addEventListener('click', () => this.selectDoctor(row.getAttribute('data-doc')));
    });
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
    const totalPayable = parseInt(String(document.getElementById('lab-bill-grand-total')?.textContent || '0').replace(/\D/g, ''), 10) || 0;
    this.activeChangeReturned = Math.max(0, this.activeCashTendered - totalPayable);
    document.getElementById('disp-change-return-amount').textContent = `₹${this.activeChangeReturned}`;
  },

  handleCheckoutClick() {
    const batch = this.collectBatchPatients(false);
    if (!batch) return;
    this.pendingBatchList = batch;
    const primary = batch[batch.length - 1];
    this.pendingBookingData = primary;

    const totalPayable = batch.reduce((s, p) => s + Number(p.finalAmount || 0), 0);
    const totalCredit = batch.reduce((s, p) => s + Number(p.techEarning || 0), 0);

    if (!this.activeCashTendered || this.activeCashTendered < totalPayable) {
      this.safeToast(`Enter Cash Received (minimum ₹${totalPayable})`, 'error');
      document.getElementById('cash-tendered-input')?.focus();
      return;
    }

    document.getElementById('conf-cash-tendered').textContent = `₹${this.activeCashTendered}`;
    document.getElementById('conf-grand-total').textContent = `₹${totalPayable}`;
    document.getElementById('conf-cash-received').textContent = `₹${this.activeCashTendered}`;
    document.getElementById('conf-change-return').textContent = `₹${Math.max(0, this.activeCashTendered - totalPayable)}`;
    document.getElementById('conf-tech-wallet-add').textContent = `+ ₹${totalCredit}`;
    document.getElementById('cash-confirm-modal').style.display = 'flex';
  },

  async confirmCashAndGenerateBill() {
    this.closeModal('cash-confirm-modal');
    const batch = this.pendingBatchList || (this.pendingBookingData ? [this.pendingBookingData] : []);
    if (!batch.length) return;
    const totalPayable = batch.reduce((s, p) => s + Number(p.finalAmount || 0), 0);
    const changeReturned = Math.max(0, this.activeCashTendered - totalPayable);

    const created = [];
    for (let i = 0; i < batch.length; i++) {
      const rec = await this.finalizeAndStoreBooking({
        ...batch[i],
        cashTendered: i === 0 ? this.activeCashTendered : 0,
        changeReturned: i === batch.length - 1 ? changeReturned : 0,
        paymentMode: this.currentPaymentMode === 'LINK' ? 'ONLINE_RAZORPAY' : 'CASH',
        paymentStatus: 'PAID',
        isCash: this.currentPaymentMode !== 'LINK'
      }, { skipRedirect: true });
      if (rec) created.push(rec);
    }

    this.queuedPatients = [];
    this.expandedQueuedIndex = null;
    this.pendingBatchList = null;
    this.clearInPageCart();
    this.renderQueuedPatientsList();
    if (created.length) {
      localStorage.setItem('selfcare_multi_print_batch', JSON.stringify(created));
      window.location.href = `pdf.html?bookingId=${encodeURIComponent(created[created.length - 1].bookingId)}`;
    }
  },

  async startWhatsAppPaymentLinkFlow() {
    const batch = this.collectBatchPatients(false);
    if (!batch) return;
    this.pendingBatchList = batch;
    const data = batch[batch.length - 1];
    const totalPayable = batch.reduce((s, p) => s + Number(p.finalAmount || 0), 0);
    this.pendingBookingData = { ...data, finalAmount: totalPayable };
    this.isFinalizingOnlineBill = false;

    this.safeToast('Generating 5-Minute Razorpay Link (GPay / Card / UPI)...', 'info');
    try {
      const res = await Api.request('createPaymentLink', {
        amount: totalPayable, bookingId: data.bookingId, mobile: data.mobile,
        patientName: data.name, email: data.email, upi_link: false,
        methods: { upi: true, card: true, emi: true, netbanking: true, wallet: true },
        doctor: data.doctor, billedByTechId: this.currentCaptain.id, billedByTechName: this.currentCaptain.name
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

      const msg = `*SELFCARE DIAGNOSTICS - HOME COLLECTION PAYMENT*\n*Booking ID:* ${data.bookingId}\n*Total Payable:* *Rs. ${totalPayable}*\n${directUrl}`;
      window.open(`https://wa.me/91${data.mobile}?text=${encodeURIComponent(msg)}`, '_blank');
      this.startLinkCountdownAndPolling();
    } catch (err) {
      this.safeToast(`Error: ${err.message}`, 'error');
    }
  },

  startLinkCountdownAndPolling() {
    this.clearLinkTimers();
    const timerDisplay = document.getElementById('link-timer-display');
    this.linkCountdownTimer = setInterval(() => {
      const remSec = Math.max(0, Math.floor((this.linkExpiryTimestamp - Date.now()) / 1000));
      if (timerDisplay) timerDisplay.textContent = `${String(Math.floor(remSec / 60)).padStart(2, '0')}:${String(remSec % 60).padStart(2, '0')}`;
      if (remSec <= 0) this.handlePaymentLinkExpired();
    }, 1000);

    this.linkPollingInterval = setInterval(async () => {
      if (!this.activePaymentLinkId || this.isFinalizingOnlineBill) return;
      try {
        const res = await Api.request('checkPaymentLinkStatus', { paymentLinkId: this.activePaymentLinkId, bookingId: this.pendingBookingData?.bookingId || '' });
        const st = res?.data || res;
        if (st && st.isPaid) await this.completeOnlinePaidBill(st.paymentId || '');
        else if (st && st.isExpired) this.handlePaymentLinkExpired();
      } catch (e) {}
    }, 3500);
  },

  async manualCheckLinkPayment() {
    if (!this.activePaymentLinkId || this.isFinalizingOnlineBill) return;
    try {
      const res = await Api.request('checkPaymentLinkStatus', { paymentLinkId: this.activePaymentLinkId, bookingId: this.pendingBookingData?.bookingId || '' });
      const st = res?.data || res;
      if (st && st.isPaid) await this.completeOnlinePaidBill(st.paymentId || '');
      else this.safeToast('Payment not yet completed by customer', 'info');
    } catch (e) {}
  },

  handlePaymentLinkExpired() {
    this.clearLinkTimers();
    this.activePaymentLinkId = null;
    this.activePaymentShortUrl = '';
    this.linkExpiryTimestamp = null;
    document.getElementById('link-polling-state').style.display = 'none';
    document.getElementById('link-expired-state').style.display = 'block';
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
    if (this.isFinalizingOnlineBill || !this.pendingBatchList?.length) return;
    this.isFinalizingOnlineBill = true;
    try {
      this.clearLinkTimers();
      const created = [];
      for (const p of this.pendingBatchList) {
        const rec = await this.finalizeAndStoreBooking({ ...p, cashTendered: 0, changeReturned: 0, paymentMode: 'ONLINE_RAZORPAY', paymentStatus: 'PAID', isCash: false, razorpayPaymentId: paymentId }, { skipRedirect: true });
        if (rec) created.push(rec);
      }
      this.queuedPatients = [];
      this.pendingBatchList = null;
      this.clearInPageCart();
      this.renderQueuedPatientsList();
      if (created.length) {
        localStorage.setItem('selfcare_multi_print_batch', JSON.stringify(created));
        window.location.href = `pdf.html?bookingId=${encodeURIComponent(created[created.length - 1].bookingId)}`;
      }
    } finally {
      this.isFinalizingOnlineBill = false;
    }
  },

  syncCustomerAndFamilyLocalCache(data) {
    const mobile = String(data.mobile || '').replace(/\D/g, '').slice(-10);
    if (mobile.length !== 10) return { targetSheet: 'customers', memberId: '' };

    const normDob = this.normalizeDobForDateInput(data.dob || '');
    const liveAge = normDob ? this.calculateAgeFromDob(normDob) : (data.age || '');

    let existingProfile = null;
    try { existingProfile = JSON.parse(localStorage.getItem(`selfcare_profile_${mobile}`) || 'null'); } catch (e) {}

    let familyList = [];
    try {
      const famRaw = JSON.parse(localStorage.getItem(`selfcare_family_${mobile}`) || '[]');
      if (Array.isArray(famRaw)) familyList = famRaw;
    } catch (e) {}

    const primaryNameNorm = String(existingProfile?.name || existingProfile?.FullName || '').trim().toLowerCase();
    const currentNameNorm = String(data.rawName || '').trim().toLowerCase();

    if (!existingProfile || !primaryNameNorm) {
      const primaryRecord = {
        id: `SCD_CUST_${mobile.slice(-6)}`, name: data.rawName, salutation: data.salutation,
        mobile, dob: normDob, age: liveAge, gender: data.gender, email: data.email || '',
        address: data.address || '', gpsLocation: data.gpsLocation || '',
        membership: existingProfile?.membership || 'Regular', familyMembers: familyList
      };
      localStorage.setItem(`selfcare_profile_${mobile}`, JSON.stringify(primaryRecord));
      return { targetSheet: 'customers', memberId: primaryRecord.id };
    }

    if (primaryNameNorm === currentNameNorm) {
      const updatedPrimary = {
        ...existingProfile, name: data.rawName, salutation: data.salutation, mobile,
        dob: normDob || existingProfile.dob || '', age: liveAge, gender: data.gender,
        email: data.email || existingProfile.email || '', address: data.address || existingProfile.address || '',
        gpsLocation: data.gpsLocation || existingProfile.gpsLocation || '', familyMembers: familyList
      };
      localStorage.setItem(`selfcare_profile_${mobile}`, JSON.stringify(updatedPrimary));
      return { targetSheet: 'customers', memberId: updatedPrimary.id || `SCD_CUST_${mobile.slice(-6)}` };
    }

    const famIdx = familyList.findIndex(fm => String(fm?.name || '').trim().toLowerCase() === currentNameNorm);
    const memberId = famIdx >= 0 ? (familyList[famIdx].memberId || familyList[famIdx].id || `FAM_${mobile.slice(-4)}_${famIdx + 1}`) : `FAM_${mobile.slice(-4)}_${familyList.length + 1}`;
    const famRecord = {
      id: memberId, memberId, parentMobile: mobile, name: data.rawName, salutation: data.salutation,
      relation: famIdx >= 0 ? (familyList[famIdx].relation || 'Family Member') : 'Family Member',
      dob: normDob || (famIdx >= 0 ? familyList[famIdx].dob || '' : ''),
      age: liveAge, gender: data.gender, email: data.email || (famIdx >= 0 ? familyList[famIdx].email || '' : '')
    };

    if (famIdx >= 0) familyList[famIdx] = { ...familyList[famIdx], ...famRecord };
    else familyList.push(famRecord);

    localStorage.setItem(`selfcare_family_${mobile}`, JSON.stringify(familyList));
    localStorage.setItem(`selfcare_profile_${mobile}`, JSON.stringify({ ...existingProfile, familyMembers: familyList }));
    return { targetSheet: 'familyMembers', memberId };
  },

  async syncCustomerAndFamilyBackend(data, syncMeta) {
    if (!navigator.onLine || typeof Api === 'undefined' || typeof Api.request !== 'function') return;
    const normDob = this.normalizeDobForDateInput(data.dob || '');
    const liveAge = normDob ? this.calculateAgeFromDob(normDob) : (data.age || '');

    const payload = {
      mobile: data.mobile, userId: data.mobile, memberId: syncMeta.memberId, targetSheet: syncMeta.targetSheet,
      salutation: data.salutation, name: data.rawName, fullName: data.name, dob: normDob, age: liveAge,
      gender: data.gender, email: data.email || '', address: data.address || '', gpsLocation: data.gpsLocation || '',
      relation: syncMeta.targetSheet === 'familyMembers' ? 'Family Member' : 'Primary User'
    };

    if (syncMeta.targetSheet === 'customers') {
      await Api.request('upsertCustomerProfile', payload).catch(() => Api.request('saveProfile', payload));
    } else {
      await Api.request('addFamilyMember', payload).catch(() => Api.request('upsertFamilyMember', payload));
    }
  },

  async buildVectorInvoicePDF(b) {
    const JsPDFClass = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
    if (!JsPDFClass) return null;
    const doc = new JsPDFClass({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    let y = 16;
    const normDob = this.normalizeDobForDateInput(b.dob || '');
    const liveAge = normDob ? this.calculateAgeFromDob(normDob) : (b.patientAge || '-');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(15);
    doc.text('SELFCARE DIAGNOSTICS - HOME COLLECTION INVOICE', 14, y);
    y += 8; doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
    doc.text(`Invoice No: ${b.bookingId}   |   Patient: ${b.patientName} (${liveAge} Yrs / ${b.patientGender || 'Male'})   |   Mobile: +91 ${b.patientPhone}`, 14, y);
    y += 6; doc.text(`Address: ${b.address}`, 14, y);
    y += 8;
    (b.items || []).forEach((it, idx) => { doc.text(`${idx + 1}. ${it.name} - Rs. ${it.price}`, 14, y); y += 6; });
    y += 4; doc.setFont('helvetica', 'bold');
    doc.text(`Home Collection Charge: ${Number(b.doorstepCharge) > 0 ? `Rs. ${b.doorstepCharge}` : 'FREE'}`, 14, y);
    y += 6; doc.text(`TOTAL PAID (${b.paymentMode}): Rs. ${b.finalAmount}`, 14, y);
    return doc;
  },

  async uploadReceiptPdfToDrive(b) {
    if (!navigator.onLine || typeof Api === 'undefined') return '';
    try {
      const doc = await this.buildVectorInvoicePDF(b);
      if (!doc) return '';
      const base64 = doc.output('datauristring').split(',')[1] || '';
      const fileName = `${String(b.patientName || 'Customer').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_')}_${b.bookingId}.pdf`;
      const res = await Api.request('uploadFileToDrive', { folderId: this.RECEIPT_DRIVE_FOLDER_ID, fileName, mimeType: 'application/pdf', base64, bookingId: b.bookingId, patientName: b.patientName, patientPhone: b.patientPhone, fileCategory: 'RECEIPT' });
      return res?.fileUrl || res?.data?.fileUrl || '';
    } catch (e) { return ''; }
  },

  async finalizeAndStoreBooking(data, opts = {}) {
    const todayYmd = this.getLocalYmd(new Date());
    const nowIso = new Date().toISOString();
    const fee = Number(data.techEarning ?? 200);
    const codAmt = data.isCash ? Number(data.finalAmount || 0) : 0;
    const tubeTypes = this.inferTubeTypesForItems(data.itemsSnapshot || []);
    const normDob = this.normalizeDobForDateInput(data.dob || '');
    const liveAge = normDob ? this.calculateAgeFromDob(normDob) : data.age;

    const syncMeta = this.syncCustomerAndFamilyLocalCache({ ...data, dob: normDob, age: liveAge });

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
      w.ledger.unshift({ id: `TXN${Date.now()}`, type: 'CREDIT', title: `${data.visitLabel} • ${data.bookingId}`, sub: `${data.name} • ${data.isCash ? `Cash ₹${codAmt}` : 'Paid Online'}`, amount: fee, date: nowIso });
      localStorage.setItem(wKey, JSON.stringify(w));
      this.refreshWalletBadge();
    } catch (e) {}

    const bookingRecord = {
      bookingId: data.bookingId, salutation: data.salutation, patientName: data.name, patientPhone: data.mobile,
      patientEmail: data.email || '', patientAge: liveAge, dob: normDob, patientGender: data.gender,
      customerTargetSheet: syncMeta.targetSheet, memberId: syncMeta.memberId,
      referringDoctor: data.doctor, customerCategory: data.customerCategory, bookingSource: 'CAPTAIN_HOME_BOOKING',
      source: 'CAPTAIN_HOME_BOOKING', isCaptainDirectBooking: true, collectionType: 'home', address: data.address,
      gpsLocation: data.gpsLocation, fromLab: 'SELFCARE DIAGNOSTICS', deliveryLabName: 'Dr. Remedies Lab',
      deliveryLabMapsUrl: 'https://maps.app.goo.gl/h4yrC5sJkFUDT57v7?g_st=ac', tubeTypes,
      items: data.itemsSnapshot, totalAmount: data.totalMrp, subtotal: data.subtotal,
      membershipDiscount: data.membershipDiscount || 0, couponDiscount: data.couponDiscount || 0, couponCode: data.couponCode || '',
      doorstepCharge: data.doorstepCharge || 0, finalAmount: data.finalAmount, cashTendered: data.cashTendered || 0,
      changeReturned: data.changeReturned || 0, paymentMode: data.paymentMode, paymentStatus: 'PAID', isCash: Boolean(data.isCash),
      razorpayPaymentId: data.razorpayPaymentId || '', bookingStatus: 'COMPLETED', assignedTechId: this.currentCaptain.id,
      assignedTechName: this.currentCaptain.name, captainId: this.currentCaptain.id, captainName: this.currentCaptain.name,
      techEarning: fee, earningReason: data.earningReason || '', visitLabel: data.visitLabel,
      isSameDayHouseholdAddon: Boolean(data.isSameDayHouseholdAddon), linkedBookingId: data.linkedBookingId || '',
      collectionDate: todayYmd, timeSlot: 'Direct Home Collection', createdAt: nowIso, completedAt: nowIso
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
      this.lastGeneratedBooking = bookingRecord;
    } catch (e) {}

    if (navigator.onLine && typeof Api !== 'undefined') {
      const syncResults = await Promise.allSettled([
        this.syncCustomerAndFamilyBackend({ ...data, dob: normDob, age: liveAge }, syncMeta),
        (typeof Api.createBooking === 'function' ? Api.createBooking(bookingRecord) : Api.request('createBooking', bookingRecord)),
        Api.request('completeHomeCollection', {
          bookingId: bookingRecord.bookingId, captainId: this.currentCaptain.id, captainName: this.currentCaptain.name,
          techId: this.currentCaptain.id, techName: this.currentCaptain.name, techEarning: fee,
          isSameDayHouseholdAddon: Boolean(data.isSameDayHouseholdAddon), linkedBookingId: data.linkedBookingId || '',
          paymentMode: bookingRecord.paymentMode, codCollected: codAmt, cashReceivedConfirmed: true
        })
      ]);
      if (syncResults.some(r => r.status === 'rejected')) {
        this.safeToast('Saved locally; one or more backend sync calls failed.', 'info');
      }
    }

    const driveUrl = await this.uploadReceiptPdfToDrive(bookingRecord);
    if (driveUrl) {
      bookingRecord.receiptDriveUrl = driveUrl;
      localStorage.setItem('selfcare_last_generated_receipt', JSON.stringify(bookingRecord));
    }

    if (!opts.skipRedirect) {
      window.location.href = `pdf.html?bookingId=${encodeURIComponent(bookingRecord.bookingId)}`;
    }
    return bookingRecord;
  },

  async downloadInvoicePDF() {
    const b = this.lastGeneratedBooking || JSON.parse(localStorage.getItem('selfcare_last_generated_receipt') || 'null');
    if (!b) {
      this.safeToast('No invoice available to download.', 'error');
      return;
    }
    const doc = await this.buildVectorInvoicePDF(b);
    if (doc) doc.save(`${b.bookingId}.pdf`);
    else window.print();
  },

  shareInvoicePDFOnWhatsApp() {
    const b = this.lastGeneratedBooking || JSON.parse(localStorage.getItem('selfcare_last_generated_receipt') || 'null');
    if (!b) return;
    const phone = String(b.patientPhone || '').replace(/\D/g, '').slice(-10);
    const lines = [
      `*SELFCARE DIAGNOSTICS - INVOICE*`,
      `Invoice: ${b.bookingId}`,
      `Patient: ${b.patientName}`,
      `Total Paid: Rs. ${b.finalAmount} (${b.paymentMode})`
    ];
    if (b.receiptDriveUrl) lines.push(`Receipt PDF: ${b.receiptDriveUrl}`);
    window.open(`https://wa.me/${phone ? `91${phone}` : ''}?text=${encodeURIComponent(lines.join('\n'))}`, '_blank');
  },

  closeReceiptAndGoHome() {
    this.closeModal('bill-receipt-modal');
    window.location.href = 'home-collection.html';
  },

  closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
};

document.addEventListener('DOMContentLoaded', () => NewBookingsApp.init());
