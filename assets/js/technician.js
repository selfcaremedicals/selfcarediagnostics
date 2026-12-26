/* file: assets/js/technician.js */
/**
 * Selfcare Diagnostics - Pure Lab Reception & Billing Engine v8.0.4
 * Features:
 * 1. Pure Lab Desk Billing ONLY (Isolated from Customer & Home Collection navigation).
 * 2. Multi-Patient Collapsible Dropdown Queue + Per-Patient Select Checkbox + Select-to-Print.
 * 3. Separate Bills & Separate PDFs generated per patient.
 * 4. Post-Bill Print Report Popup ("Print with Logo" / "Print without Logo") synced with Health Records.
 * 5. B2B + 20% Required Wallet Calculation & Full Deduction + Recharge.
 * 6. Strictly Local DOB & Date parsing + Live Age without DOB on Bill/PDF + Family History Picker.
 */

const TechnicianApp = {
  RECEIPT_DRIVE_FOLDER_ID: '1wBorw9PqZIPhCO0cTJ6n2ecx-sYtbOEA',
  LAB_BILLS_STORAGE_KEY: 'selfcare_lab_desk_bills_db',
  WALLET_STORAGE_PREFIX: 'selfcare_lab_wallet_',

  currentTech: null,
  catalogueList: [],
  isSyncingCatalogue: false,
  walletBalance: 0,

  // Multi-Patient Queue State (Saved patients waiting in collapsible dropdowns)
  queuedPatients: [],
  expandedQueuedIndex: null,

  // Active Patient Lab Cart & Membership State
  inPageCart: [],
  selectedCustomer: null,
  activeMembership: null,
  appliedCoupon: null,
  currentPaymentMode: 'CASH',
  activeCashTendered: 0,
  activeChangeReturned: 0,
  lastGeneratedBooking: null,
  lastGeneratedBatchIds: [],
  activePrintReportTarget: null,

  // Family Picker Single-Trigger State
  lookupMembersList: [],
  familyPopupShownForMobile: '',

  // 5-Minute Direct Razorpay Payment Link State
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

  clearCustomerSessionArtifacts() {
    try {
      const activeMobile = localStorage.getItem('selfcare_active_user') || '';
      if (activeMobile) {
        localStorage.removeItem(`selfcare_membership_${activeMobile}`);
      }
      [
        'selfcare_active_user',
        'selfcare_customer_profile',
        'selfcare_permanent_user',
        'selfcare_user_session',
        'selfcare_is_vip_member',
        'selfcare_auth_token'
      ].forEach(k => localStorage.removeItem(k));
      localStorage.setItem('selfcare_user_role', 'tech');
      localStorage.setItem('selfcare_tech_workspace', 'technician');
    } catch (e) {}
  },

  async init() {
    this.installStandaloneNavigationGuard();
    if (!this.checkSessionAndAuth()) return;
    this.clearCustomerSessionArtifacts();
    this.injectSelectToPrintButton();
    this.loadWalletBalance();
    this.injectFamilyPickerModal();
    this.initHistoryDateFilter();
    this.loadDoctorDirectory();
    this.loadPreviousBills();
    this.renderQueuedPatientsList();
    await this.loadCatalogueData();
    this.renderWalletAndCheckoutState();

    document.addEventListener('click', (e) => {
      const drop = document.getElementById('doctor-custom-dropdown');
      const input = document.getElementById('cust-doctor-input');
      if (drop && input && !drop.contains(e.target) && e.target !== input) {
        drop.style.display = 'none';
      }
    });
  },

  /* =========================================================
     0A. STANDALONE TECHNICIAN PAGE GUARD (NO CUSTOMER/HC REDIRECT)
     ========================================================= */
  installStandaloneNavigationGuard() {
    try {
      if (window.history && typeof window.history.pushState === 'function') {
        window.history.pushState({ techStandalone: true }, '', window.location.href);
        window.addEventListener('popstate', () => {
          const currentFile = (window.location.pathname.split('/').pop() || '').toLowerCase();
          if (currentFile === 'technician.html' || currentFile === '') {
            this.clearCustomerSessionArtifacts();
            window.history.pushState({ techStandalone: true }, '', window.location.href);
            this.renderWalletAndCheckoutState();
          }
        });
      }
    } catch (e) {}
  },

  injectSelectToPrintButton() {
    const actionsRow = document.querySelector('.cart-bottom-actions');
    if (!actionsRow || document.getElementById('btn-select-to-print')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-select-to-print';
    btn.className = 'btn-select-to-print';
    btn.textContent = 'Select to Print';
    btn.onclick = () => this.handleSelectToPrint();
    actionsRow.insertBefore(btn, actionsRow.firstChild);
  },

  getLocalYmd(dateObj = new Date()) {
    const dt = (dateObj instanceof Date && !isNaN(dateObj.getTime())) ? dateObj : new Date();
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  },

  /* =========================================================
     0B. HEALTH RECORDS SYNC FOR WITH-LOGO & WITHOUT-LOGO REPORTS
     ========================================================= */
  resolveHealthRecordReportUrls(billRecord) {
    let withLogoUrl =
      billRecord?.brandedReportUrl ||
      billRecord?.BrandedReportUrl ||
      billRecord?.reportWithLogoUrl ||
      billRecord?.withLogoUrl ||
      '';
    let withoutLogoUrl =
      billRecord?.unbrandedReportUrl ||
      billRecord?.UnbrandedReportUrl ||
      billRecord?.noBrandedReportUrl ||
      billRecord?.NoBrandedReportUrl ||
      billRecord?.reportWithoutLogoUrl ||
      billRecord?.withoutLogoUrl ||
      '';

    const sources = [];
    try {
      const hr = JSON.parse(localStorage.getItem('selfcare_health_records') || '[]');
      if (Array.isArray(hr)) sources.push(...hr);
    } catch (e) {}

    try {
      const rb = JSON.parse(localStorage.getItem('selfcare_recent_bookings') || '[]');
      if (Array.isArray(rb)) sources.push(...rb);
    } catch (e) {}

    try {
      const ab = JSON.parse(localStorage.getItem('selfcare_all_bookings') || '[]');
      if (Array.isArray(ab)) sources.push(...ab);
    } catch (e) {}

    const targetId = String(billRecord?.bookingId || '').trim().toUpperCase();
    const targetPhone = String(billRecord?.patientPhone || '').replace(/\D/g, '').slice(-10);
    const targetName = String(billRecord?.patientName || '').trim().toLowerCase();

    const matched = sources.find(rec => {
      if (!rec) return false;
      const rId = String(rec.bookingId || rec.BookingID || '').trim().toUpperCase();
      if (targetId && rId === targetId) return true;
      const rPhone = String(rec.patientPhone || rec.PatientPhone || rec.mobile || '').replace(/\D/g, '').slice(-10);
      const rName = String(rec.patientName || rec.PatientName || '').trim().toLowerCase();
      return Boolean(targetPhone && rPhone === targetPhone && targetName && rName.includes(targetName));
    });

    if (matched) {
      withLogoUrl =
        withLogoUrl ||
        matched.brandedReportUrl ||
        matched.BrandedReportUrl ||
        matched.reportWithLogoUrl ||
        matched.withLogoUrl ||
        matched.reportUrl ||
        matched.ReportPdfUrl ||
        '';
      withoutLogoUrl =
        withoutLogoUrl ||
        matched.unbrandedReportUrl ||
        matched.UnbrandedReportUrl ||
        matched.noBrandedReportUrl ||
        matched.NoBrandedReportUrl ||
        matched.reportWithoutLogoUrl ||
        matched.withoutLogoUrl ||
        '';

      const filesArr = matched.healthRecords || matched.reportFiles || matched.reportsList;
      if (Array.isArray(filesArr)) {
        filesArr.forEach(entry => {
          const t = String(entry?.reportType || entry?.brandType || entry?.type || entry?.label || '').toLowerCase();
          const u = String(entry?.url || entry?.reportUrl || entry?.pdfUrl || '');
          if (!u) return;
          if (t.includes('no') || t.includes('unbranded') || t.includes('without')) {
            withoutLogoUrl = withoutLogoUrl || u;
          } else if (t.includes('branded') || t.includes('logo') || t.includes('with')) {
            withLogoUrl = withLogoUrl || u;
          }
        });
      }
    }

    return {
      withLogoUrl: String(withLogoUrl || '').trim(),
      withoutLogoUrl: String(withoutLogoUrl || '').trim()
    };
  },

  async syncHealthRecordsForBill(billRecord) {
    if (!billRecord) return { withLogoUrl: '', withoutLogoUrl: '' };
    const urls = this.resolveHealthRecordReportUrls(billRecord);

    if ((!urls.withLogoUrl || !urls.withoutLogoUrl) && navigator.onLine && typeof Api !== 'undefined' && typeof Api.request === 'function') {
      const payload = {
        bookingId: billRecord.bookingId,
        patientPhone: billRecord.patientPhone,
        patientName: billRecord.patientName
      };

      try {
        let res = await Api.request('getHealthRecords', payload, false).catch(() => null);
        let data = res?.data || res;
        let list = Array.isArray(data) ? data : (Array.isArray(data?.records) ? data.records : []);

        if (list.length === 0) {
          res = await Api.request('getBookingReport', payload, false).catch(() => null);
          data = res?.data || res;
          list = Array.isArray(data) ? data : (Array.isArray(data?.records) ? data.records : []);
        }

        if (list.length > 0) {
          const rec = list[0];
          urls.withLogoUrl =
            urls.withLogoUrl ||
            rec.brandedReportUrl ||
            rec.BrandedReportUrl ||
            rec.withLogoUrl ||
            rec.reportUrl ||
            rec.ReportPdfUrl ||
            '';
          urls.withoutLogoUrl =
            urls.withoutLogoUrl ||
            rec.unbrandedReportUrl ||
            rec.UnbrandedReportUrl ||
            rec.noBrandedReportUrl ||
            rec.NoBrandedReportUrl ||
            rec.withoutLogoUrl ||
            '';

          const filesArr = rec.reportFiles || rec.healthRecords;
          if (Array.isArray(filesArr)) {
            filesArr.forEach(entry => {
              const t = String(entry?.type || entry?.label || '').toLowerCase();
              const u = String(entry?.url || '');
              if (!u) return;
              if (t.includes('unbranded') || t.includes('no')) {
                urls.withoutLogoUrl = urls.withoutLogoUrl || u;
              } else if (t.includes('branded') || t.includes('logo')) {
                urls.withLogoUrl = urls.withLogoUrl || u;
              }
            });
          }

          try {
            const existing = JSON.parse(localStorage.getItem('selfcare_health_records') || '[]');
            const map = new Map();
            existing.forEach(x => { if (x && (x.bookingId || x.BookingID)) map.set(x.bookingId || x.BookingID, x); });
            map.set(billRecord.bookingId, {
              ...(map.get(billRecord.bookingId) || {}),
              bookingId: billRecord.bookingId,
              patientName: billRecord.patientName,
              patientPhone: billRecord.patientPhone,
              brandedReportUrl: urls.withLogoUrl,
              unbrandedReportUrl: urls.withoutLogoUrl
            });
            localStorage.setItem('selfcare_health_records', JSON.stringify(Array.from(map.values())));
          } catch (e) {}
        }
      } catch (e) {}
    }

    return urls;
  },

  async openPrintReportPopup(billRecord = null) {
    const target = billRecord || this.lastGeneratedBooking;
    if (!target) {
      Utils.showToast('No billed patient selected for report printing.', 'info');
      return;
    }

    const urls = await this.syncHealthRecordsForBill(target);
    this.activePrintReportTarget = {
      ...target,
      withLogoUrl: urls.withLogoUrl,
      withoutLogoUrl: urls.withoutLogoUrl
    };

    const metaEl = document.getElementById('print-choice-meta');
    const logoStatusEl = document.getElementById('status-with-logo-url');
    const noLogoStatusEl = document.getElementById('status-without-logo-url');

    if (metaEl) metaEl.textContent = `${target.patientName} • ${target.bookingId}`;
    if (logoStatusEl) {
      logoStatusEl.textContent = urls.withLogoUrl ? 'Ready in Health Records ✓' : 'Waiting for upload in Health Records';
    }
    if (noLogoStatusEl) {
      noLogoStatusEl.textContent = urls.withoutLogoUrl ? 'Ready in Health Records ✓' : 'Waiting for upload in Health Records';
    }

    this.openModal('print-report-choice-modal');
  },

  handlePrintReportChoice(mode) {
    const target = this.activePrintReportTarget;
    if (!target) return;

    const isWithLogo = mode === 'with_logo';
    const chosenUrl = isWithLogo ? target.withLogoUrl : target.withoutLogoUrl;

    this.closeModal('print-report-choice-modal');

    try {
      sessionStorage.setItem('selfcare_selected_pdf', JSON.stringify({
        bookingId: target.bookingId,
        title: (target.items || []).map(i => i.name).join(' + ') || 'Lab Report',
        patientName: target.patientName,
        reportUrl: chosenUrl || '',
        reportType: isWithLogo ? 'with_logo' : 'without_logo',
        autoPrint: true
      }));
    } catch (e) {}

    if (chosenUrl) {
      const q = new URLSearchParams({
        bookingId: target.bookingId || '',
        url: chosenUrl,
        type: isWithLogo ? 'with_logo' : 'without_logo',
        print: '1'
      });
      window.open(`pdf.html?${q.toString()}`, '_blank');
      return;
    }

    Utils.showToast(
      isWithLogo
        ? 'With-logo report not in Health Records yet. Printing invoice copy.'
        : 'Without-logo report not in Health Records yet. Printing invoice copy.',
      'info'
    );
    this.renderReceiptModal(target);
    requestAnimationFrame(() => window.print());
  },

  /* =========================================================
     0C. MULTI-PATIENT QUEUE, DROPDOWN & SELECT-TO-PRINT
     ========================================================= */
  captureCurrentPatientDraft() {
    const mobile = String(document.getElementById('cust-mobile-input')?.value || '').trim();
    const salutation = document.getElementById('cust-salutation-select')?.value || 'Mr.';
    const name = String(document.getElementById('cust-name-input')?.value || '').trim();
    const dob = this.normalizeDobForDateInput(document.getElementById('cust-dob-input')?.value || '');
    const ageInputVal = String(document.getElementById('cust-age-input')?.value || '').trim();
    const age = dob ? String(this.calculateAgeFromDob(dob)) : ageInputVal;
    const gender = document.getElementById('cust-gender-select')?.value || 'Male';
    const email = String(document.getElementById('cust-email-input')?.value || '').trim();
    const doctor = String(document.getElementById('cust-doctor-input')?.value || '').trim();

    const totalMrp = this.inPageCart.reduce((sum, it) => sum + Number(it.mrp || it.price || 0), 0);
    const subtotal = this.inPageCart.reduce((sum, it) => sum + Number(it.price || 0), 0);
    const { membershipDiscount, couponDiscount } = this.calculateDiscountsForSubtotal(subtotal);
    const finalAmount = Math.max(0, subtotal - membershipDiscount - couponDiscount);
    const walletReq = this.calculateCartWalletRequirement(this.inPageCart);

    return {
      selectedForPrint: true,
      mobile,
      salutation,
      rawName: name,
      name: name ? `${salutation} ${name}` : '',
      age,
      dob,
      gender,
      email,
      doctor,
      itemsSnapshot: [...this.inPageCart],
      totalMrp,
      subtotal,
      membershipDiscount,
      couponDiscount,
      couponCode: this.appliedCoupon?.code || '',
      couponLabel: this.appliedCoupon?.label || '',
      isReferralDiscount: Boolean(this.appliedCoupon?.isReferral),
      finalAmount,
      b2bCost: walletReq.baseB2bTotal,
      walletDeductAmount: walletReq.requiredWalletTotal,
      extraMarginAmount: Math.max(0, walletReq.requiredWalletTotal - walletReq.baseB2bTotal),
      paymentMode: this.currentPaymentMode,
      cashTendered: this.activeCashTendered,
      changeReturned: this.activeChangeReturned,
      activeMembership: this.activeMembership ? { ...this.activeMembership } : null
    };
  },

  validatePatientDraft(draft, focusField = true) {
    if (draft.mobile.length !== 10) {
      Utils.showToast('Please enter a valid 10-digit mobile number', 'error');
      if (focusField) document.getElementById('cust-mobile-input')?.focus();
      return false;
    }
    if (!draft.rawName) {
      Utils.showToast('Please enter patient full name', 'error');
      if (focusField) document.getElementById('cust-name-input')?.focus();
      return false;
    }
    if (!draft.dob) {
      Utils.showToast('Date of Birth (DOB) is mandatory', 'error');
      if (focusField) document.getElementById('cust-dob-input')?.focus();
      return false;
    }
    if (!draft.age) {
      Utils.showToast('Please enter patient age', 'error');
      if (focusField) document.getElementById('cust-age-input')?.focus();
      return false;
    }
    if (!draft.doctor) {
      Utils.showToast('Referring Doctor / Hospital is mandatory', 'error');
      if (focusField) document.getElementById('cust-doctor-input')?.focus();
      return false;
    }
    if (!draft.itemsSnapshot || draft.itemsSnapshot.length === 0) {
      Utils.showToast('Please add at least one test/package for this patient', 'error');
      if (focusField) document.getElementById('catalogue-search-input')?.focus();
      return false;
    }
    return true;
  },

  resetFormForNewPatient(keepMobile = '') {
    this.familyPopupShownForMobile = '';
    this.activeMembership = null;
    this.appliedCoupon = null;
    this.activeCashTendered = 0;
    this.activeChangeReturned = 0;

    const mobileEl = document.getElementById('cust-mobile-input');
    const salEl = document.getElementById('cust-salutation-select');
    const nameEl = document.getElementById('cust-name-input');
    const dobEl = document.getElementById('cust-dob-input');
    const ageEl = document.getElementById('cust-age-input');
    const genderEl = document.getElementById('cust-gender-select');
    const emailEl = document.getElementById('cust-email-input');
    const docEl = document.getElementById('cust-doctor-input');
    const idTag = document.getElementById('disp-patient-id-tag');
    const coupInput = document.getElementById('lab-coupon-code-input');
    const coupMsg = document.getElementById('coupon-status-msg');
    const cashInput = document.getElementById('cash-tendered-input');

    if (mobileEl) mobileEl.value = keepMobile;
    if (salEl) salEl.value = 'Mr.';
    if (nameEl) nameEl.value = '';
    if (dobEl) dobEl.value = '';
    if (ageEl) ageEl.value = '';
    if (genderEl) genderEl.value = 'Male';
    if (emailEl) emailEl.value = '';
    if (docEl) docEl.value = '';
    if (idTag) {
      idTag.className = 'id-tag-pill';
      idTag.textContent = 'ID: Auto';
    }
    if (coupInput) coupInput.value = '';
    if (coupMsg) coupMsg.style.display = 'none';
    if (cashInput) cashInput.value = '';

    this.inPageCart = [];
    this.renderInPageCart();
    this.updatePatientSlotIndicators();
  },

  addCurrentPatientAndStartNew() {
    const draft = this.captureCurrentPatientDraft();
    if (!this.validatePatientDraft(draft, true)) return;

    this.saveDoctorToDirectory(draft.doctor);
    this.queuedPatients.push(draft);
    this.expandedQueuedIndex = null;

    const sameMobile = draft.mobile;
    this.resetFormForNewPatient(sameMobile);
    this.renderQueuedPatientsList();

    Utils.showToast(`Patient #${this.queuedPatients.length} collapsed into dropdown. Enter new patient details.`, 'success');
    if (sameMobile.length === 10) {
      this.handleCustomerMobileLookup(sameMobile);
    }
  },

  toggleQueuedPatientDropdown(idx) {
    this.expandedQueuedIndex = (this.expandedQueuedIndex === idx) ? null : idx;
    this.renderQueuedPatientsList();
  },

  toggleQueuedPatientSelection(idx, checked, event) {
    if (event) event.stopPropagation();
    if (this.queuedPatients[idx]) {
      this.queuedPatients[idx].selectedForPrint = Boolean(checked);
      this.renderWalletAndCheckoutState();
    }
  },

  loadQueuedPatientToForm(idx, event) {
    if (event) event.stopPropagation();
    const target = this.queuedPatients[idx];
    if (!target) return;

    const currentDraft = this.captureCurrentPatientDraft();
    const hasCurrentWork = Boolean(currentDraft.rawName || currentDraft.itemsSnapshot.length > 0);

    this.queuedPatients.splice(idx, 1);
    if (hasCurrentWork) {
      this.queuedPatients.push(currentDraft);
    }

    const normDob = this.normalizeDobForDateInput(target.dob || '');
    document.getElementById('cust-mobile-input').value = target.mobile || '';
    document.getElementById('cust-salutation-select').value = target.salutation || 'Mr.';
    document.getElementById('cust-name-input').value = target.rawName || '';
    document.getElementById('cust-dob-input').value = normDob;
    document.getElementById('cust-age-input').value = normDob ? this.calculateAgeFromDob(normDob) : (target.age || '');
    document.getElementById('cust-gender-select').value = target.gender || 'Male';
    document.getElementById('cust-email-input').value = target.email || '';
    document.getElementById('cust-doctor-input').value = target.doctor || '';

    this.activeMembership = target.activeMembership || null;
    this.appliedCoupon = target.couponCode ? {
      code: target.couponCode,
      label: target.couponLabel || `Coupon (${target.couponCode})`,
      isReferral: Boolean(target.isReferralDiscount)
    } : null;
    const coupInput = document.getElementById('lab-coupon-code-input');
    if (coupInput) coupInput.value = target.couponCode || '';

    this.inPageCart = [...(target.itemsSnapshot || [])];
    this.expandedQueuedIndex = null;
    this.renderQueuedPatientsList();
    this.renderInPageCart();
    this.updatePatientSlotIndicators();
    Utils.showToast(`Opened ${target.name} for verification`, 'info');
  },

  removeQueuedPatient(idx, event) {
    if (event) event.stopPropagation();
    this.queuedPatients.splice(idx, 1);
    if (this.expandedQueuedIndex === idx) this.expandedQueuedIndex = null;
    this.renderQueuedPatientsList();
    this.updatePatientSlotIndicators();
    this.renderWalletAndCheckoutState();
  },

  updatePatientSlotIndicators() {
    const slotNum = this.queuedPatients.length + 1;
    const badge = document.getElementById('active-patient-slot-badge');
    const cartTag = document.getElementById('cart-patient-tag');
    if (badge) badge.textContent = `#${slotNum}`;
    if (cartTag) cartTag.textContent = `#${slotNum}`;
  },

  renderQueuedPatientsList() {
    const listEl = document.getElementById('queued-patients-accordion-list');
    if (!listEl) return;

    if (!this.queuedPatients || this.queuedPatients.length === 0) {
      listEl.style.display = 'none';
      listEl.innerHTML = '';
      this.updatePatientSlotIndicators();
      return;
    }

    listEl.style.display = 'flex';
    listEl.innerHTML = this.queuedPatients.map((p, idx) => {
      const isOpen = this.expandedQueuedIndex === idx;
      const isSelected = p.selectedForPrint !== false;
      const testNames = (p.itemsSnapshot || []).map(i => i.name);
      const liveAge = p.dob ? this.calculateAgeFromDob(p.dob) : p.age;

      return `
        <div class="queued-patient-dropdown">
          <div class="queued-patient-header" onclick="TechnicianApp.toggleQueuedPatientDropdown(${idx})">
            <input type="checkbox" class="queued-patient-select-check"
                   ${isSelected ? 'checked' : ''}
                   title="Select patient to print bill"
                   onclick="event.stopPropagation()"
                   onchange="TechnicianApp.toggleQueuedPatientSelection(${idx}, this.checked, event)">
            <div class="queued-patient-title-wrap">
              <span class="queued-patient-title">
                ${isOpen ? '▾' : '▸'} #${idx + 1}: ${Utils.escapeHtml(p.name)} (${Utils.escapeHtml(liveAge)}Y / ${Utils.escapeHtml(p.gender)})
              </span>
              <span class="queued-patient-sub">
                +91 ${Utils.escapeHtml(p.mobile)} • ${testNames.length} Tests • ${Utils.formatCurrency(p.finalAmount)}
              </span>
            </div>
            <div class="queued-patient-actions">
              <button type="button" class="btn-qp-mini" onclick="TechnicianApp.loadQueuedPatientToForm(${idx}, event)">View/Edit</button>
              <button type="button" class="btn-qp-mini danger" onclick="TechnicianApp.removeQueuedPatient(${idx}, event)">✕</button>
            </div>
          </div>
          ${isOpen ? `
            <div class="queued-patient-body">
              <div><strong>Ref. Dr:</strong> ${Utils.escapeHtml(p.doctor || 'Self')}</div>
              <div><strong>Bill Amount:</strong> <strong>${Utils.formatCurrency(p.finalAmount)}</strong> (${Utils.escapeHtml(p.paymentMode)})</div>
              <ul class="queued-patient-tests">
                ${testNames.map(t => `<li>${Utils.escapeHtml(t)}</li>`).join('')}
              </ul>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
    this.updatePatientSlotIndicators();
  },

  collectSelectedPatientsForBilling(onlySelected = true) {
    const selectedFromQueue = this.queuedPatients.filter(p => !onlySelected || p.selectedForPrint !== false);
    const currentDraft = this.captureCurrentPatientDraft();
    const hasCurrentInput = Boolean(currentDraft.rawName || currentDraft.itemsSnapshot.length > 0);

    const list = [...selectedFromQueue];

    if (hasCurrentInput) {
      if (!this.validatePatientDraft(currentDraft, true)) return null;
      list.push(currentDraft);
    }

    if (list.length === 0) {
      Utils.showToast('Please select or enter at least one patient with tests', 'error');
      return null;
    }

    return list;
  },

  async handleSelectToPrint() {
    const selectedPatients = this.collectSelectedPatientsForBilling(true);
    if (!selectedPatients) return;

    const totalWalletNeeded = selectedPatients.reduce((sum, p) => {
      const req = this.calculateCartWalletRequirement(p.itemsSnapshot || []);
      return sum + Number(p.walletDeductAmount ?? req.requiredWalletTotal);
    }, 0);

    if (this.walletBalance < totalWalletNeeded) {
      Utils.showToast(`Insufficient Wallet Balance (${Utils.formatCurrency(totalWalletNeeded)} needed for ${selectedPatients.length} bills)`, 'error');
      this.openWalletModal(totalWalletNeeded - this.walletBalance);
      return;
    }

    if (this.currentPaymentMode === 'CASH') {
      const totalGrand = selectedPatients.reduce((sum, p) => sum + Number(p.finalAmount || 0), 0);
      const cashTendered = this.activeCashTendered;
      if (!cashTendered || cashTendered < totalGrand) {
        Utils.showToast(`Please enter cash received (at least ${Utils.formatCurrency(totalGrand)} for ${selectedPatients.length} bills)`, 'error');
        document.getElementById('cash-tendered-input')?.focus();
        return;
      }
    }

    const generatedRecords = [];
    for (const p of selectedPatients) {
      this.saveDoctorToDirectory(p.doctor);
      const rec = await this.finalizeAndStoreBooking({
        ...p,
        bookingId: `SCDLAB${Math.floor(100000 + Math.random() * 900000)}`,
        paymentMode: this.currentPaymentMode === 'UPI_QR' ? 'COUNTER_UPI_QR' : (this.currentPaymentMode === 'LINK' ? 'ONLINE_RAZORPAY' : 'CASH'),
        paymentStatus: 'PAID'
      }, { skipRedirect: true, skipReset: true });

      if (rec) generatedRecords.push(rec);
    }

    if (generatedRecords.length === 0) return;

    const billedNames = new Set(selectedPatients.map(sp => `${sp.mobile}_${sp.rawName.toLowerCase()}`));
    this.queuedPatients = this.queuedPatients.filter(qp => !billedNames.has(`${qp.mobile}_${String(qp.rawName || '').toLowerCase()}`));
    this.expandedQueuedIndex = null;
    this.renderQueuedPatientsList();
    this.resetFormForNewPatient('');

    this.lastGeneratedBatchIds = generatedRecords.map(r => r.bookingId);
    this.lastGeneratedBooking = generatedRecords[generatedRecords.length - 1];
    try {
      localStorage.setItem('selfcare_multi_print_batch', JSON.stringify(generatedRecords));
      localStorage.setItem('selfcare_last_generated_receipt', JSON.stringify(this.lastGeneratedBooking));
    } catch (e) {}

    Utils.showToast(`${generatedRecords.length} separate bills generated! Choose report copy to print.`, 'success');
    await this.openPrintReportPopup(this.lastGeneratedBooking);
  },

  /* =========================================================
     1. LAB WALLET (B2B + 20% FULL DEDUCTION & RECHARGE)
     ========================================================= */
  getWalletStorageKey() {
    const staffKey = String(this.currentTech?.staffId || this.currentTech?.id || 'DEFAULT').trim();
    return `${this.WALLET_STORAGE_PREFIX}${staffKey}`;
  },

  loadWalletBalance() {
    try {
      const raw = localStorage.getItem(this.getWalletStorageKey());
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        this.walletBalance = Math.max(0, Number(typeof parsed === 'object' ? parsed.balance : parsed) || 0);
        return;
      }
    } catch (e) {}
    this.walletBalance = 0;
  },

  saveWalletBalance(newBal, lastTxn = null) {
    this.walletBalance = Math.max(0, Number(newBal) || 0);
    try {
      localStorage.setItem(this.getWalletStorageKey(), JSON.stringify({
        balance: this.walletBalance,
        updatedAt: new Date().toISOString(),
        lastTxn
      }));
    } catch (e) {}
    this.renderWalletAndCheckoutState();
  },

  getItemUnitB2bCost(item) {
    if (!item) return 0;
    const directB2b = Number(item.b2bCost ?? item.B2BCost ?? item.b2b_cost ?? 0);
    if (directB2b > 0) return directB2b;

    const code = String(item.code || item.TestCode || item.PackageCode || item.id || item.TestID || item.PackageID || '').trim();
    const name = String(item.name || item.TestName || item.PackageName || '').trim().toLowerCase();

    const matched = this.catalogueList.find(cat => {
      const cCode = String(cat.TestCode || cat.PackageCode || cat.TestID || cat.PackageID || cat.code || '').trim();
      const cName = String(cat.TestName || cat.PackageName || cat.name || '').trim().toLowerCase();
      return (code && cCode === code) || (name && cName === name);
    });

    if (matched) {
      const mB2b = Number(matched.B2BCost ?? matched.b2bCost ?? 0);
      if (mB2b > 0) return mB2b;
    }

    const offerPrice = Number(item.price || item.OfferPrice || 0);
    return Math.round(offerPrice * 0.35);
  },

  calculateCartWalletRequirement(cartItems = this.inPageCart) {
    let baseB2bTotal = 0;
    let requiredWalletTotal = 0;

    (cartItems || []).forEach(item => {
      const unitB2b = this.getItemUnitB2bCost(item);
      const itemRequired = Math.round(unitB2b * 1.2);
      baseB2bTotal += unitB2b;
      requiredWalletTotal += itemRequired;
    });

    return {
      baseB2bTotal,
      requiredWalletTotal,
      isSufficient: this.walletBalance >= requiredWalletTotal,
      shortfall: Math.max(0, requiredWalletTotal - this.walletBalance)
    };
  },

  renderWalletAndCheckoutState() {
    const currentReq = this.calculateCartWalletRequirement(this.inPageCart);
    const queuedWalletTotal = (this.queuedPatients || [])
      .filter(p => p.selectedForPrint !== false)
      .reduce((sum, p) => sum + Number(p.walletDeductAmount || 0), 0);

    const requiredWalletTotal = currentReq.requiredWalletTotal + queuedWalletTotal;
    const isSufficient = this.walletBalance >= requiredWalletTotal;
    const shortfall = Math.max(0, requiredWalletTotal - this.walletBalance);

    const hdrBalEl = document.getElementById('header-wallet-balance');
    const bigBalEl = document.getElementById('disp-wallet-balance-big');
    const bigReqEl = document.getElementById('disp-wallet-required-big');
    const billReqEl = document.getElementById('lab-bill-wallet-required');
    const billAvailEl = document.getElementById('lab-bill-wallet-available');
    const alertBanner = document.getElementById('wallet-balance-alert-banner');
    const submitBtn = document.getElementById('btn-submit-lab-booking');

    if (hdrBalEl) hdrBalEl.textContent = Utils.formatCurrency(this.walletBalance);
    if (bigBalEl) bigBalEl.textContent = Utils.formatCurrency(this.walletBalance);
    if (bigReqEl) bigReqEl.textContent = Utils.formatCurrency(requiredWalletTotal);
    if (billReqEl) billReqEl.textContent = Utils.formatCurrency(requiredWalletTotal);
    if (billAvailEl) billAvailEl.textContent = Utils.formatCurrency(this.walletBalance);

    const hasItems = this.inPageCart.length > 0 || queuedWalletTotal > 0;
    if (alertBanner) {
      if (hasItems && !isSufficient) {
        alertBanner.style.display = 'block';
        alertBanner.innerHTML = `Low Wallet Balance: Required <strong>${Utils.formatCurrency(requiredWalletTotal)}</strong>, Available <strong>${Utils.formatCurrency(this.walletBalance)}</strong> (Add <strong>${Utils.formatCurrency(shortfall)}</strong> to generate bill).`;
      } else {
        alertBanner.style.display = 'none';
        alertBanner.innerHTML = '';
      }
    }

    if (submitBtn) {
      const blocked = hasItems && !isSufficient;
      submitBtn.classList.toggle('btn-blocked', blocked);
      submitBtn.setAttribute('aria-disabled', blocked ? 'true' : 'false');
    }
  },

  openWalletModal(prefillShortfall = 0) {
    const curEl = document.getElementById('modal-wallet-current-bal');
    const noteEl = document.getElementById('modal-wallet-shortfall-note');
    const amtInput = document.getElementById('wallet-recharge-amount-input');

    if (curEl) curEl.textContent = Utils.formatCurrency(this.walletBalance);

    if (noteEl) {
      if (prefillShortfall > 0) {
        noteEl.style.display = 'block';
        noteEl.innerHTML = `Required wallet amount is not available. Please recharge at least <strong>${Utils.formatCurrency(prefillShortfall)}</strong>.`;
      } else {
        noteEl.style.display = 'none';
        noteEl.innerHTML = '';
      }
    }

    if (amtInput) {
      amtInput.value = prefillShortfall > 0 ? String(prefillShortfall) : '1000';
    }

    this.openModal('wallet-recharge-modal');
  },

  setRechargePreset(amt) {
    const amtInput = document.getElementById('wallet-recharge-amount-input');
    if (amtInput) amtInput.value = String(amt);
  },

  async processWalletRecharge() {
    const amtInput = document.getElementById('wallet-recharge-amount-input');
    const amount = Math.round(Number(amtInput?.value || 0));

    if (!amount || amount <= 0) {
      Utils.showToast('Please enter a valid recharge amount', 'error');
      amtInput?.focus();
      return;
    }

    const creditWalletNow = async (txnRef = '') => {
      const updatedBal = this.walletBalance + amount;
      this.saveWalletBalance(updatedBal, {
        type: 'RECHARGE',
        amount,
        ref: txnRef,
        date: new Date().toISOString()
      });

      if (navigator.onLine && typeof Api !== 'undefined' && typeof Api.request === 'function') {
        Api.request('rechargeLabWallet', {
          staffId: this.currentTech?.staffId || 'SCDTECH001',
          staffName: this.currentTech?.name || 'Mohamed Adamkani',
          branchId: this.currentTech?.branchId || 'VETTUVANKENI_BRANCH',
          branchName: this.currentTech?.branchName || 'Vettuvankeni Branch',
          amount,
          newBalance: updatedBal,
          paymentRef: txnRef
        }).catch(() => {});
      }

      this.closeModal('wallet-recharge-modal');
      Utils.showToast(`${Utils.formatCurrency(amount)} added to Wallet!`, 'success');
    };

    const btn = document.getElementById('btn-confirm-wallet-recharge');
    if (navigator.onLine && typeof Api !== 'undefined' && typeof Api.createRazorpayOrder === 'function' && typeof Razorpay !== 'undefined') {
      try {
        if (btn) btn.disabled = true;

        const orderRes = await Api.createRazorpayOrder({
          bookingId: `WLT_${Date.now()}`,
          finalAmount: amount,
          patientName: this.currentTech?.name || 'Lab Staff',
          patientPhone: String(this.currentTech?.branchPhone || '7010174890').replace(/\D/g, '').slice(-10)
        });

        if (orderRes && orderRes.orderId) {
          const rzp = new Razorpay({
            key: orderRes.keyId || (typeof Config !== 'undefined' && Config.RAZORPAY_KEY_ID) || 'rzp_live_Tq9S3sQhh5B3hW',
            amount: orderRes.amount,
            currency: orderRes.currency || 'INR',
            name: 'Selfcare Diagnostics',
            description: 'Lab Desk Wallet Recharge',
            order_id: orderRes.orderId,
            handler: async (response) => {
              await creditWalletNow(response.razorpay_payment_id || orderRes.orderId);
            },
            theme: { color: '#111827' },
            modal: {
              ondismiss: () => {
                if (btn) btn.disabled = false;
              }
            }
          });
          rzp.open();
          if (btn) btn.disabled = false;
          return;
        }
      } catch (e) {
        Utils.showToast('Unable to start online recharge. Please try again.', 'error');
        if (btn) btn.disabled = false;
        return;
      }
      if (btn) btn.disabled = false;
    }

    Utils.showToast('Payment gateway unavailable right now. Please try again.', 'error');
  },

  /* =========================================================
     2. SESSION-PROTECTED STAFF AUTHENTICATION
     ========================================================= */
  checkSessionAndAuth() {
    let rawTech =
      localStorage.getItem('selfcare_active_tech') ||
      localStorage.getItem('selfcare_active_technician') ||
      localStorage.getItem('selfcare_captain_session');

    if (!rawTech) {
      window.location.replace('login.html');
      return false;
    }

    let parsed = null;
    try { parsed = JSON.parse(rawTech); } catch (e) { parsed = null; }

    const staffIdCandidate = parsed?.staffId || parsed?.id || parsed?.captainId || parsed?.UserID || '';
    if (!staffIdCandidate) {
      window.location.replace('login.html');
      return false;
    }

    try {
      const listA = JSON.parse(localStorage.getItem('selfcare_technicians') || '[]');
      const listB = JSON.parse(localStorage.getItem('selfcare_admin_captains') || '[]');
      const unifiedRoster = [...listA, ...listB];
      if (unifiedRoster.length > 0) {
        const matchedAdminRecord = unifiedRoster.find(
          s => String(s.id || s.captainId || '').toLowerCase() === String(staffIdCandidate).toLowerCase()
        );
        if (matchedAdminRecord) {
          parsed = {
            ...parsed,
            id: matchedAdminRecord.id || matchedAdminRecord.captainId,
            staffId: matchedAdminRecord.id || matchedAdminRecord.captainId,
            name: matchedAdminRecord.name || parsed?.name,
            technicianName: matchedAdminRecord.name || parsed?.technicianName,
            zone: matchedAdminRecord.zone || parsed?.zone,
            branchPhone: matchedAdminRecord.phone || matchedAdminRecord.mobile || parsed?.branchPhone
          };
        }
      }
    } catch (e) {}

    let prof = {};
    try {
      prof = JSON.parse(localStorage.getItem('selfcare_customer_profile') || '{}');
    } catch (e) {}

    const activeUser = localStorage.getItem('selfcare_active_user') || '';

    let resolvedName =
      parsed?.technicianName ||
      parsed?.name ||
      parsed?.FullName ||
      parsed?.Name ||
      prof?.technicianName ||
      prof?.name ||
      prof?.FullName ||
      prof?.Name ||
      '';

    if (!resolvedName || /^\d{10,12}$/.test(String(resolvedName).replace(/\D/g, ''))) {
      if (activeUser && !/^\d{10,12}$/.test(String(activeUser).replace(/\D/g, ''))) {
        resolvedName = activeUser;
      } else {
        resolvedName = 'Mohamed Adamkani';
      }
    }

    let resolvedBranch =
      parsed?.branchName ||
      parsed?.branch ||
      parsed?.zone ||
      prof?.branchName ||
      prof?.branch ||
      'Vettuvankeni Branch';

    if (!resolvedBranch.toLowerCase().includes('branch')) {
      resolvedBranch = `${resolvedBranch} Branch`;
    }

    const branchAddress =
      parsed?.branchAddress ||
      prof?.branchAddress ||
      'Masjid Street, 4th Main Road, Mahatma Gandhi Nagar, Vettuvankeni, ECR, Chennai - 600115';

    const branchPhone =
      parsed?.branchPhone ||
      prof?.branchPhone ||
      '+91 7010174890';

    const branchGstin =
      parsed?.branchGstin ||
      prof?.branchGstin ||
      'Verified';

    this.currentTech = {
      id: staffIdCandidate,
      staffId: staffIdCandidate,
      name: resolvedName,
      technicianName: resolvedName,
      branchId: parsed?.branchId || resolvedBranch.toUpperCase().replace(/\s+/g, '_'),
      branch: resolvedBranch,
      branchName: resolvedBranch,
      zone: parsed?.zone || resolvedBranch,
      branchAddress,
      branchPhone,
      branchGstin
    };

    localStorage.setItem('selfcare_active_tech', JSON.stringify(this.currentTech));

    const nameEl = document.getElementById('tech-display-name');
    const branchEl = document.getElementById('tech-display-branch');
    if (nameEl) nameEl.textContent = this.currentTech.name;
    if (branchEl) branchEl.textContent = this.currentTech.branchName;

    return true;
  },

  logout() {
    if (confirm('Are you sure you want to log out from Lab Desk?')) {
      const activeMobile = localStorage.getItem('selfcare_active_user') || '';
      if (activeMobile) {
        localStorage.removeItem(`selfcare_membership_${activeMobile}`);
      }
      [
        'selfcare_active_tech',
        'selfcare_active_technician',
        'selfcare_captain_session',
        'selfcare_tech_workspace',
        'selfcare_active_user',
        'selfcare_user_role',
        'selfcare_auth_token',
        'selfcare_customer_profile',
        'selfcare_permanent_user',
        'selfcare_user_session',
        'selfcare_is_vip_member'
      ].forEach(k => localStorage.removeItem(k));
      window.location.replace('login.html?logout=true');
    }
  },

  /* =========================================================
     3. SALUTATION -> GENDER AUTO-SELECTION RULE
     ========================================================= */
  handleSalutationChange(salutation) {
    const genderSelect = document.getElementById('cust-gender-select');
    if (!genderSelect) return;

    const sal = String(salutation || '').trim();
    if (sal === 'Mr.' || sal === 'Master') {
      genderSelect.value = 'Male';
    } else if (sal === 'Mrs.' || sal === 'Ms.') {
      genderSelect.value = 'Female';
    }
  },

  /* =========================================================
     4. STRICT LOCAL DOB NORMALIZER & AGE AUTO-CALCULATION
     ========================================================= */
  normalizeDobForDateInput(rawDob) {
    if (!rawDob) return '';
    if (rawDob instanceof Date && !isNaN(rawDob.getTime())) {
      return this.getLocalYmd(rawDob);
    }
    const s = String(rawDob).trim().replace(/^'/, '');
    if (!s || s.toLowerCase() === 'undefined' || s.toLowerCase() === 'null') return '';

    const ymdMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (ymdMatch) {
      return `${ymdMatch[1]}-${String(Number(ymdMatch[2])).padStart(2, '0')}-${String(Number(ymdMatch[3])).padStart(2, '0')}`;
    }

    const dmy = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/);
    if (dmy) {
      return `${dmy[3]}-${String(Number(dmy[2])).padStart(2, '0')}-${String(Number(dmy[1])).padStart(2, '0')}`;
    }

    const parsed = new Date(s);
    if (!isNaN(parsed.getTime())) {
      return this.getLocalYmd(parsed);
    }

    return '';
  },

  calculateAgeFromDob(dobString) {
    const normalized = this.normalizeDobForDateInput(dobString);
    if (!normalized) return '';
    const [y, m, d] = normalized.split('-').map(Number);
    if (!y || !m || !d) return '';
    const dob = new Date(y, m - 1, d);
    if (isNaN(dob.getTime())) return '';
    const today = new Date();
    let age = today.getFullYear() - dob.getFullYear();
    const monthDiff = today.getMonth() - dob.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dob.getDate())) {
      age--;
    }
    return age >= 0 ? age : 0;
  },

  handleDobChange(dobVal) {
    const normalized = this.normalizeDobForDateInput(dobVal);
    const dobInput = document.getElementById('cust-dob-input');
    if (dobInput && normalized && dobInput.value !== normalized) {
      dobInput.value = normalized;
    }
    const age = this.calculateAgeFromDob(normalized || dobVal);
    const ageInput = document.getElementById('cust-age-input');
    if (ageInput && age !== '') {
      ageInput.value = age;
    }
  },

  /* =========================================================
     5. SEARCH ENGINE
     ========================================================= */
  escapeRegExp(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  },

  searchCatalogueWithStrictPriority(query) {
    if (!query) return this.catalogueList;
    const cleanQuery = query.toLowerCase().trim();
    const scoredItems = [];

    for (const item of this.catalogueList) {
      const isPkg = item.itemType === 'package';
      const name = String(item.TestName || item.PackageName || item.name || '').toLowerCase().trim();
      const code = String(item.TestCode || item.PackageCode || item.TestID || item.PackageID || item.code || '').toLowerCase().trim();
      const params = String(item.Parameters || item.parameters || item.IncludedTests || '').toLowerCase().trim();
      const symptoms = String(item.Symptoms || item.Description || item.WhyDone || '').toLowerCase().trim();
      const keywords = String(item.SearchKeywords || '').toLowerCase().trim();

      let score = 0;

      if (!isPkg) {
        if (name === cleanQuery) score += 10000;
        else if (code === cleanQuery) score += 9000;
        else if (name.startsWith(cleanQuery)) score += 7000;
        else if (new RegExp('\\b' + this.escapeRegExp(cleanQuery) + '\\b', 'i').test(name)) score += 5000;
        else if (name.includes(cleanQuery)) score += 3500;
        else if (code.includes(cleanQuery)) score += 2500;
      }

      if (!isPkg) {
        if (symptoms.includes(cleanQuery)) score += 1500;
        if (params.includes(cleanQuery)) score += 1200;
        if (keywords.includes(cleanQuery)) score += 1000;
      }

      if (isPkg) {
        if (name === cleanQuery) score += 2000;
        else if (name.startsWith(cleanQuery)) score += 1400;
        else if (name.includes(cleanQuery)) score += 800;
        else if (params.includes(cleanQuery)) score += 400;
      }

      if (score > 0) {
        scoredItems.push({ item, score });
      }
    }

    scoredItems.sort((a, b) => b.score - a.score);
    return scoredItems.map(s => s.item);
  },

  handleSearchInput(query) {
    const q = String(query || '').trim();
    const dropdown = document.getElementById('search-results-dropdown');
    const clearBtn = document.getElementById('clear-search-btn');

    if (!q) {
      if (dropdown) dropdown.style.display = 'none';
      if (clearBtn) clearBtn.style.display = 'none';
      return;
    }

    if (clearBtn) clearBtn.style.display = 'block';
    const matches = this.searchCatalogueWithStrictPriority(q).slice(0, 12);

    if (matches.length === 0) {
      if (dropdown) {
        dropdown.innerHTML = `
          <div style="padding: 14px; text-align: center; color: #6B7280; font-size: 12px;">
            No diagnostic items matching "<strong>${Utils.escapeHtml(q)}</strong>"<br>
            <button type="button" onclick="TechnicianApp.forceSyncCatalogue()" style="margin-top:8px; padding:5px 10px; border-radius:6px; background:#FFFFFF; color:#111827; border:2px solid #111827; font-weight:700; font-size:11px; cursor:pointer;">
              Refresh from Google Sheet
            </button>
          </div>
        `;
        dropdown.style.display = 'block';
      }
      return;
    }

    if (dropdown) {
      dropdown.innerHTML = matches.map(item => {
        const isPkg = item.itemType === 'package';
        const name = item.PackageName || item.TestName || item.name || 'Diagnostic Item';
        const code = item.PackageCode || item.TestCode || item.PackageID || item.TestID || item.code || '';
        const price = Number(item.OfferPrice || item.price || 0);
        const mrp = Number(item.MRP || item.mrp || price);

        return `
          <div class="dropdown-item-row" onclick="TechnicianApp.addItemToInPageCart('${Utils.escapeHtml(code)}')">
            <div class="dd-left-meta">
              <strong>${Utils.escapeHtml(name)}</strong>
              <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-top:2px;">
                <span class="cat-type-pill">${isPkg ? 'PACKAGE' : 'TEST'}</span>
                <span style="font-size:9.5px; color:#6B7280;">Code: ${Utils.escapeHtml(code)} | MRP: ${Utils.formatCurrency(mrp)}</span>
              </div>
            </div>
            <div class="dd-right-price">
              <span class="dd-price">${Utils.formatCurrency(price)}</span>
              <button type="button" class="btn-add-dd">+ Add</button>
            </div>
          </div>
        `;
      }).join('');
      dropdown.style.display = 'block';
    }
  },

  clearSearch() {
    const input = document.getElementById('catalogue-search-input');
    if (input) input.value = '';
    const dropdown = document.getElementById('search-results-dropdown');
    if (dropdown) dropdown.style.display = 'none';
    const clearBtn = document.getElementById('clear-search-btn');
    if (clearBtn) clearBtn.style.display = 'none';
  },

  /* =========================================================
     6. BACKEND & CACHE SYNC
     ========================================================= */
  async loadCatalogueData() {
    try {
      let cachedTests = [];
      let cachedPkgs = [];

      if (typeof OfflineDB !== 'undefined' && typeof OfflineDB.getAll === 'function') {
        try {
          cachedTests = (await OfflineDB.getAll('tests')) || [];
          cachedPkgs = (await OfflineDB.getAll('packages')) || [];
        } catch (e) {}
      }

      if (cachedTests.length === 0) cachedTests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || localStorage.getItem('cache_tests') || '[]');
      if (cachedPkgs.length === 0) cachedPkgs = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || localStorage.getItem('cache_packages') || '[]');

      if (cachedTests.length > 0 || cachedPkgs.length > 0) {
        this.catalogueList = [
          ...cachedTests.map(t => ({ ...t, itemType: 'test' })),
          ...cachedPkgs.map(p => ({ ...p, itemType: 'package' }))
        ];
        this.updateCounterBadge(this.catalogueList.length);
      }

      if (navigator.onLine) {
        await this.fetchLiveCatalogueFromServer();
      }
    } catch (err) {
      console.error(err);
    }
  },

  async fetchLiveCatalogueFromServer() {
    if (this.isSyncingCatalogue) return;
    this.isSyncingCatalogue = true;

    try {
      let freshTests = [];
      let freshPkgs = [];

      if (typeof Api !== 'undefined') {
        try {
          const resT = await (Api.request ? Api.request('getAdminTests', {}, false).catch(() => null) : null) ||
                       await (Api.getTests ? Api.getTests() : Api.request('getTests'));
          freshTests = resT?.tests || resT?.data?.tests || (Array.isArray(resT?.data) ? resT.data : (Array.isArray(resT) ? resT : []));

          const resP = await (Api.request ? Api.request('getAdminPackages', {}, false).catch(() => null) : null) ||
                       await (Api.getPackages ? Api.getPackages() : Api.request('getPackages'));
          freshPkgs = resP?.packages || resP?.data?.packages || (Array.isArray(resP?.data) ? resP.data : (Array.isArray(resP) ? resP : []));
        } catch (apiErr) {}
      }

      if (freshTests.length > 0 || freshPkgs.length > 0) {
        this.catalogueList = [
          ...freshTests.map(t => ({ ...t, itemType: 'test' })),
          ...freshPkgs.map(p => ({ ...p, itemType: 'package' }))
        ];

        if (typeof OfflineDB !== 'undefined') {
          if (freshTests.length > 0 && typeof OfflineDB.putAll === 'function') await OfflineDB.putAll('tests', freshTests, true);
          if (freshPkgs.length > 0 && typeof OfflineDB.putAll === 'function') await OfflineDB.putAll('packages', freshPkgs, true);
        }

        if (freshTests.length > 0) {
          localStorage.setItem('selfcare_tests_admin_db', JSON.stringify(freshTests));
          localStorage.setItem('cache_tests', JSON.stringify(freshTests));
        }
        if (freshPkgs.length > 0) {
          localStorage.setItem('selfcare_packages_admin_db', JSON.stringify(freshPkgs));
          localStorage.setItem('cache_packages', JSON.stringify(freshPkgs));
        }

        this.updateCounterBadge(this.catalogueList.length);
        this.renderWalletAndCheckoutState();
      }
    } catch (err) {
      console.warn(err);
    } finally {
      this.isSyncingCatalogue = false;
      this.updateCounterBadge(this.catalogueList.length);
    }
  },

  updateCounterBadge(count) {
    const counterBadge = document.getElementById('cat-items-counter');
    if (counterBadge) {
      counterBadge.innerHTML = count > 0
        ? `${count} Live Items (Tap to sync)`
        : `Unified Catalogue`;
    }
  },

  async forceSyncCatalogue() {
    Utils.showToast('Fetching latest prices from Google Sheet...', 'info');
    await this.fetchLiveCatalogueFromServer();
    Utils.showToast(`Updated! ${this.catalogueList.length} items ready.`, 'success');
  },

  /* =========================================================
     7. CART, CONFLICT VALIDATOR, COUPON/REFERRAL & VIP DISCOUNT
     ========================================================= */
  checkCartConflict(newItem) {
    const alertBox = document.getElementById('cart-conflict-alert-box');

    if (this.inPageCart.some(i => i.code === newItem.code || i.id === newItem.id)) {
      Utils.showToast(`"${newItem.name}" is already in bill!`, 'info');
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
    const item = this.catalogueList.find(i => (
      String(i.TestCode).trim() === String(itemCode).trim() ||
      String(i.PackageCode).trim() === String(itemCode).trim() ||
      String(i.TestID).trim() === String(itemCode).trim() ||
      String(i.PackageID).trim() === String(itemCode).trim() ||
      String(i.code).trim() === String(itemCode).trim()
    ));
    if (!item) return;

    const id = item.PackageID || item.TestID || item.PackageCode || item.TestCode || item.id;
    const name = item.PackageName || item.TestName || item.name;
    const isPkg = item.itemType === 'package';
    const b2bCost = Number(item.B2BCost ?? item.b2bCost ?? Math.round(Number(item.OfferPrice || item.price || 0) * 0.35));

    const cartItem = {
      id: id,
      code: item.PackageCode || item.TestCode || id,
      name: name,
      price: Number(item.OfferPrice || item.price || 0),
      mrp: Number(item.MRP || item.mrp || item.OfferPrice || 0),
      b2bCost: b2bCost,
      type: isPkg ? 'package' : 'test',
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
    const input = document.getElementById('lab-coupon-code-input');
    const statusMsg = document.getElementById('coupon-status-msg');
    const code = String(input?.value || '').trim().toUpperCase();

    if (!code) {
      this.appliedCoupon = null;
      if (statusMsg) statusMsg.style.display = 'none';
      this.renderInPageCart();
      Utils.showToast('Please enter a referral or coupon code', 'info');
      return;
    }

    let discountPercent = 10;
    const isReferral = code.startsWith('REF') || code.startsWith('SCD') || code.includes('REFER');
    let labelText = isReferral ? `Referral Code (${code})` : `Coupon (${code})`;

    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        const res = await Api.request('validateCoupon', { code });
        const cData = res?.data || res;
        if (cData && cData.valid) {
          discountPercent = Number(cData.percent || cData.discountPercent || 10);
          labelText = (cData.isReferral || isReferral) ? `Referral Code (${code})` : `Coupon (${code})`;
        }
      } catch (e) {}
    }

    this.appliedCoupon = {
      code,
      percent: discountPercent,
      isReferral,
      label: labelText
    };

    if (statusMsg) {
      statusMsg.style.display = 'block';
      statusMsg.textContent = `✓ ${labelText} applied (${discountPercent}% Off)`;
    }

    this.renderInPageCart();
    Utils.showToast(`${labelText} applied!`, 'success');
  },

  calculateDiscountsForSubtotal(subtotal) {
    let membershipDiscount = 0;
    if (this.activeMembership && this.activeMembership.isMember) {
      membershipDiscount = Math.round(subtotal * 0.10);
    }

    let couponDiscount = 0;
    if (this.appliedCoupon) {
      const pct = Number(this.appliedCoupon.percent || this.appliedCoupon.discountPercent || 10);
      couponDiscount = Math.min(2499, Math.round((subtotal * pct) / 100));
    }

    return { membershipDiscount, couponDiscount };
  },

  renderInPageCart() {
    const container = document.getElementById('inpage-cart-items-list');
    const countBadge = document.getElementById('inpage-cart-count');
    const mrpEl = document.getElementById('lab-bill-mrp');
    const discountLineEl = document.getElementById('lab-bill-discount-line');
    const memRow = document.getElementById('membership-discount-row');
    const memLineEl = document.getElementById('lab-bill-membership-line');
    const couponRow = document.getElementById('coupon-discount-row');
    const couponLabelEl = document.getElementById('lab-bill-coupon-label');
    const couponLineEl = document.getElementById('lab-bill-coupon-line');
    const grandTotalEl = document.getElementById('lab-bill-grand-total');

    if (!container) return;
    if (countBadge) countBadge.textContent = `${this.inPageCart.length} Items`;

    if (this.inPageCart.length === 0) {
      container.innerHTML = `
        <div class="empty-inpage-cart">
          <p style="margin:0;">No tests or packages added yet. Search above to add diagnostic items.</p>
        </div>
      `;
      if (mrpEl) mrpEl.textContent = '₹0';
      if (discountLineEl) discountLineEl.textContent = '- ₹0';
      if (memRow) memRow.style.display = 'none';
      if (couponRow) couponRow.style.display = 'none';
      if (grandTotalEl) grandTotalEl.textContent = '₹0';
      this.renderWalletAndCheckoutState();
      return;
    }

    let totalMrp = 0;
    let totalSubtotal = 0;

    container.innerHTML = this.inPageCart.map((item, idx) => {
      totalMrp += item.mrp;
      totalSubtotal += item.price;

      return `
        <div class="inpage-cart-item">
          <div class="cart-item-info">
            <strong>${Utils.escapeHtml(item.name)}</strong>
            <span class="cat-type-pill">${item.type === 'package' ? 'PACKAGE' : 'TEST'}</span>
            <span style="font-size:10px; color:#6B7280; margin-left:4px;">MRP: ${Utils.formatCurrency(item.mrp)}</span>
          </div>
          <div class="cart-item-right">
            <strong style="color: #111827; font-size: 13px;">${Utils.formatCurrency(item.price)}</strong>
            <button type="button" class="btn-del-item" onclick="TechnicianApp.removeItemFromInPageCart(${idx})">✕</button>
          </div>
        </div>
      `;
    }).join('');

    const regularDiscount = Math.max(0, totalMrp - totalSubtotal);
    const { membershipDiscount, couponDiscount } = this.calculateDiscountsForSubtotal(totalSubtotal);
    const finalPayable = Math.max(0, totalSubtotal - membershipDiscount - couponDiscount);

    if (mrpEl) mrpEl.textContent = Utils.formatCurrency(totalMrp);
    if (discountLineEl) discountLineEl.textContent = `- ${Utils.formatCurrency(regularDiscount)}`;

    if (membershipDiscount > 0) {
      if (memRow) memRow.style.display = 'flex';
      if (memLineEl) memLineEl.textContent = `- ${Utils.formatCurrency(membershipDiscount)}`;
    } else {
      if (memRow) memRow.style.display = 'none';
    }

    if (this.appliedCoupon && couponDiscount > 0) {
      if (couponRow) couponRow.style.display = 'flex';
      if (couponLabelEl) couponLabelEl.textContent = `${this.appliedCoupon.label || 'Referral / Coupon Discount'}:`;
      if (couponLineEl) couponLineEl.textContent = `- ${Utils.formatCurrency(couponDiscount)}`;
    } else {
      if (couponRow) couponRow.style.display = 'none';
    }

    if (grandTotalEl) grandTotalEl.textContent = Utils.formatCurrency(finalPayable);
    this.calculateCashChange(this.activeCashTendered);
    this.renderWalletAndCheckoutState();
  },

  /* =========================================================
     8. SINGLE-TRIGGER CUSTOMER + FAMILY MEMBERS & HISTORY POPUP
     ========================================================= */
  injectFamilyPickerModal() {
    if (document.getElementById('family-member-picker-modal')) return;
    const modalHtml = `
      <div id="family-member-picker-modal" class="sia-modal-overlay no-print-section" style="display: none; z-index: 4500;">
        <div class="sia-modal-content minimal-modal glass-modal-3d" style="max-width: 440px; padding: 20px;">
          <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #E5E7EB; padding-bottom: 10px; margin-bottom: 12px;">
            <div>
              <h3 style="color: #111827; margin: 0; font-size: 15.5px;">Select Patient & History</h3>
              <span id="fam-picker-subtitle" style="font-size: 11px; color: #6B7280;">Primary User & Family Members</span>
            </div>
            <button type="button" class="act-btn-close" onclick="TechnicianApp.closeModal('family-member-picker-modal')">✕</button>
          </div>

          <div id="fam-picker-list" style="display: flex; flex-direction: column; gap: 8px; max-height: 320px; overflow-y: auto;"></div>

          <div style="margin-top: 12px; padding-top: 10px; border-top: 1px solid #E5E7EB; text-align: right;">
            <button type="button" class="btn-clear-cart" style="padding: 7px 14px; font-size: 11.5px;" onclick="TechnicianApp.startManualNewPatientOnSameMobile()">
              + Enter New Patient Manually
            </button>
          </div>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHtml);

    const mobileShell = document.querySelector('.mobile-autofill-wrap');
    if (mobileShell && !document.getElementById('btn-tech-switch-member')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'btn-tech-switch-member';
      btn.className = 'switch-member-btn';
      btn.style.display = 'none';
      btn.textContent = 'History / Switch';
      btn.onclick = () => {
        const m = String(document.getElementById('cust-mobile-input')?.value || '').replace(/\D/g, '').slice(0, 10);
        if (m.length === 10 && this.lookupMembersList.length > 0) {
          this.openFamilyMemberSelectModal(m, true);
        }
      };
      mobileShell.appendChild(btn);
    }
  },

  startManualNewPatientOnSameMobile() {
    const mobile = String(document.getElementById('cust-mobile-input')?.value || '').replace(/\D/g, '').slice(0, 10);
    this.closeModal('family-member-picker-modal');
    this.resetFormForNewPatient(mobile);
    document.getElementById('cust-name-input')?.focus();
  },

  extractSalutationAndName(fullName, explicitSalutation = '') {
    let raw = String(fullName || '').trim();
    let sal = explicitSalutation || '';
    const salMatch = raw.match(/^(Mr\.|Mrs\.|Ms\.|Master|Dr\.|Baby)\s+/i);
    if (salMatch) {
      if (!sal) {
        const prefix = salMatch[1].toLowerCase();
        if (prefix.startsWith('mrs')) sal = 'Mrs.';
        else if (prefix.startsWith('ms')) sal = 'Ms.';
        else if (prefix.startsWith('master')) sal = 'Master';
        else if (prefix.startsWith('dr')) sal = 'Dr.';
        else if (prefix.startsWith('baby')) sal = 'Baby';
        else sal = 'Mr.';
      }
      raw = raw.replace(salMatch[0], '').trim();
    }
    return { salutation: sal || 'Mr.', cleanName: raw };
  },

  applySelectedPersonToForm(person, mobile) {
    const nameInput = document.getElementById('cust-name-input');
    const ageInput = document.getElementById('cust-age-input');
    const dobInput = document.getElementById('cust-dob-input');
    const genderSelect = document.getElementById('cust-gender-select');
    const salutationSelect = document.getElementById('cust-salutation-select');
    const emailInput = document.getElementById('cust-email-input');
    const idTag = document.getElementById('disp-patient-id-tag');

    const { salutation, cleanName } = this.extractSalutationAndName(
      person.name || person.FullName || person.Name || '',
      person.salutation || person.Salutation || ''
    );

    if (salutationSelect) {
      let resolvedSal = salutation;
      if (!person.salutation && person.gender) {
        const g = String(person.gender).toLowerCase();
        if (g === 'female' && resolvedSal === 'Mr.') resolvedSal = 'Ms.';
      }
      salutationSelect.value = resolvedSal;
    }

    if (nameInput) nameInput.value = cleanName;
    if (emailInput) emailInput.value = person.email || person.Email || '';
    if (genderSelect && (person.gender || person.Gender)) {
      const gRaw = String(person.gender || person.Gender).trim();
      const gNorm = gRaw.charAt(0).toUpperCase() + gRaw.slice(1).toLowerCase();
      if (['Male', 'Female', 'Other'].includes(gNorm)) {
        genderSelect.value = gNorm;
      }
    }

    const rawDob = person.dob || person.DOB || person.dateOfBirth || '';
    const normDob = this.normalizeDobForDateInput(rawDob);
    if (dobInput) {
      dobInput.value = normDob;
    }

    if (normDob) {
      const calcAge = this.calculateAgeFromDob(normDob);
      if (ageInput && calcAge !== '') ageInput.value = calcAge;
    } else if ((person.age || person.Age) && ageInput) {
      ageInput.value = person.age || person.Age;
    }

    const memStatus = String(person.membership || person.Membership || '').trim().toUpperCase();
    const isVip = (memStatus.includes('MEMBER') || memStatus.includes('VIP')) && !memStatus.includes('REGULAR');

    const badgeId = person.id || person.UserID || person.memberId || `SCD_CUST_${mobile.slice(-6)}`;
    if (isVip) {
      this.activeMembership = { isMember: true, type: 'VIP', discountPercent: 10 };
      if (idTag) {
        idTag.className = 'id-tag-pill vip-member-badge';
        idTag.innerHTML = `VIP MEMBER (${badgeId})`;
      }
    } else {
      this.activeMembership = null;
      if (idTag) {
        idTag.className = 'id-tag-pill';
        idTag.textContent = `${person.relationLabel || 'ID'}: ${badgeId}`;
      }
    }

    const switchBtn = document.getElementById('btn-tech-switch-member');
    if (switchBtn) switchBtn.style.display = this.lookupMembersList.length > 0 ? 'inline-block' : 'none';

    this.renderInPageCart();
  },

  selectFamilyMemberByIndex(idx) {
    const person = this.lookupMembersList[idx];
    const mobile = String(document.getElementById('cust-mobile-input')?.value || '').replace(/\D/g, '').slice(0, 10);
    if (!person) return;

    this.applySelectedPersonToForm(person, mobile);
    this.closeModal('family-member-picker-modal');
    Utils.showToast(`Selected: ${person.name} (${person.relationLabel || 'Patient'})`, 'success');
  },

  collectMemberBillingHistory(mobile) {
    const historyByName = new Map();
    const sources = [];

    try {
      const labBills = JSON.parse(localStorage.getItem(this.LAB_BILLS_STORAGE_KEY) || '[]');
      if (Array.isArray(labBills)) sources.push(...labBills);
    } catch (e) {}

    try {
      const hcBills = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
      if (Array.isArray(hcBills)) sources.push(...hcBills);
    } catch (e) {}

    sources.forEach((b) => {
      if (!b) return;
      const p = String(b.patientPhone || b.PatientPhone || '').replace(/\D/g, '').slice(-10);
      if (p !== mobile) return;

      const { cleanName } = this.extractSalutationAndName(b.patientName || '', b.salutation || '');
      const key = cleanName.toLowerCase();
      if (!key) return;

      const dtRaw = b.createdAt || b.collectionDate || b.date || '';
      const dtMs = dtRaw ? new Date(dtRaw).getTime() : 0;
      const testNames = Array.isArray(b.items)
        ? b.items.map(i => i.name || i.TestName || i.PackageName).filter(Boolean)
        : [];

      const existing = historyByName.get(key) || {
        billCount: 0,
        lastBillDate: '',
        lastMs: 0,
        lastBookingId: '',
        lastTests: []
      };

      existing.billCount += 1;
      if (dtMs >= existing.lastMs) {
        existing.lastMs = dtMs;
        existing.lastBillDate = dtMs ? new Date(dtMs).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '';
        existing.lastBookingId = b.bookingId || '';
        existing.lastTests = testNames.slice(0, 3);
      }
      historyByName.set(key, existing);
    });

    return historyByName;
  },

  renderFamilyPickerList(mobile) {
    this.injectFamilyPickerModal();
    const listEl = document.getElementById('fam-picker-list');
    const subEl = document.getElementById('fam-picker-subtitle');
    if (!listEl) return;

    const historyMap = this.collectMemberBillingHistory(mobile);
    if (subEl) {
      subEl.textContent = `Mobile: +91 ${mobile} • ${this.lookupMembersList.length} Profiles & History`;
    }

    listEl.innerHTML = this.lookupMembersList.map((m, idx) => {
      const dobDisp = this.normalizeDobForDateInput(m.dob || m.DOB || '');
      const liveAge = dobDisp ? this.calculateAgeFromDob(dobDisp) : (m.age || '');
      const roleTag = idx === 0 ? 'PRIMARY USER' : String(m.relation || m.relationLabel || 'FAMILY MEMBER').toUpperCase();
      const hist = historyMap.get(String(m.name || '').trim().toLowerCase());

      const histLine = hist && hist.billCount > 0
        ? `Bills: ${hist.billCount}${hist.lastBillDate ? ` • Last: ${hist.lastBillDate}` : ''}${hist.lastTests.length ? ` • ${hist.lastTests.join(', ')}` : ''}`
        : 'No previous bills yet';

      return `
        <div onclick="TechnicianApp.selectFamilyMemberByIndex(${idx})"
             style="padding: 11px 13px; border: 1.5px solid ${idx === 0 ? '#111827' : '#CBD5E1'}; border-radius: 8px; background: #FFFFFF; cursor: pointer; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
          <div style="min-width:0;">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap:wrap; margin-bottom: 3px;">
              <strong style="font-size: 13px; color: #111827;">${Utils.escapeHtml(m.name || 'Member')}</strong>
              <span style="font-size: 9px; font-weight: 800; padding: 2px 6px; border-radius: 4px; background: #F3F4F6; border: 1px solid #D1D5DB; color: #111827;">${Utils.escapeHtml(roleTag)}</span>
            </div>
            <div style="font-size: 11px; color: #4B5563;">
              ${Utils.escapeHtml(m.gender || 'Male')}${liveAge !== '' ? ` • ${liveAge} Yrs` : ''}
            </div>
            <div style="font-size: 10.5px; color: #047857; font-weight: 600; margin-top: 2px;">
              ${Utils.escapeHtml(histLine)}
            </div>
          </div>
          <span style="font-size: 11.5px; font-weight: 800; color: #111827; border: 1.5px solid #111827; padding: 4px 10px; border-radius: 6px; flex-shrink:0;">Select ➔</span>
        </div>
      `;
    }).join('');
  },

  openFamilyMemberSelectModal(mobile, forceOpen = false) {
    this.renderFamilyPickerList(mobile);
    const modal = document.getElementById('family-member-picker-modal');
    if (!modal) return;

    if (!forceOpen && this.familyPopupShownForMobile === mobile) {
      return;
    }

    this.familyPopupShownForMobile = mobile;
    modal.style.display = 'flex';
  },

  collectLocalCustomerAndFamily(mobile) {
    const members = [];
    const seenKeys = new Set();

    const pushUnique = (obj, defaultRel = 'Primary User') => {
      if (!obj || !(obj.name || obj.FullName || obj.Name || obj.patientName)) return;
      const rawName = obj.name || obj.FullName || obj.Name || obj.patientName;
      const { cleanName, salutation } = this.extractSalutationAndName(rawName, obj.salutation || obj.Salutation || '');
      const key = cleanName.toLowerCase();
      if (!cleanName || seenKeys.has(key)) return;
      seenKeys.add(key);

      members.push({
        id: obj.id || obj.UserID || obj.memberId || `SCD_${mobile.slice(-4)}_${members.length + 1}`,
        name: cleanName,
        salutation,
        dob: this.normalizeDobForDateInput(obj.dob || obj.DOB || obj.dateOfBirth || ''),
        age: obj.age || obj.Age || obj.patientAge || '',
        gender: obj.gender || obj.Gender || obj.patientGender || 'Male',
        email: obj.email || obj.Email || obj.patientEmail || '',
        membership: obj.membership || obj.Membership || 'Regular',
        relationLabel: obj.relation || obj.relationship || defaultRel
      });
    };

    try {
      const rawProf = localStorage.getItem(`selfcare_profile_${mobile}`);
      if (rawProf) {
        const p = JSON.parse(rawProf);
        pushUnique(p, 'Primary User');
        if (Array.isArray(p.familyMembers)) {
          p.familyMembers.forEach(fm => pushUnique(fm, fm.relation || 'Family Member'));
        }
      }
    } catch (e) {}

    try {
      const famRaw = localStorage.getItem(`selfcare_family_${mobile}`);
      if (famRaw) {
        const famArr = JSON.parse(famRaw);
        if (Array.isArray(famArr)) {
          famArr.forEach(fm => pushUnique(fm, fm.relation || 'Family Member'));
        }
      }
    } catch (e) {}

    try {
      const labBills = JSON.parse(localStorage.getItem(this.LAB_BILLS_STORAGE_KEY) || '[]');
      labBills.forEach(b => {
        const bPhone = String(b.patientPhone || '').replace(/\D/g, '').slice(-10);
        if (bPhone === mobile) {
          pushUnique({
            name: b.patientName,
            salutation: b.salutation,
            dob: b.dob,
            age: b.patientAge,
            gender: b.patientGender,
            email: b.patientEmail
          }, members.length === 0 ? 'Primary User' : 'Previous Patient');
        }
      });
    } catch (e) {}

    return members;
  },

  async handleCustomerMobileLookup(val) {
    const mobile = String(val).replace(/\D/g, '').slice(0, 10);
    if (mobile.length < 10) {
      this.familyPopupShownForMobile = '';
      const switchBtn = document.getElementById('btn-tech-switch-member');
      if (switchBtn) switchBtn.style.display = 'none';
      return;
    }

    const localMembers = this.collectLocalCustomerAndFamily(mobile);
    if (localMembers.length > 0) {
      this.lookupMembersList = localMembers;
      if (localMembers.length > 1) {
        this.openFamilyMemberSelectModal(mobile, false);
      } else {
        this.applySelectedPersonToForm(localMembers[0], mobile);
      }
    } else {
      this.activeMembership = null;
      const idTag = document.getElementById('disp-patient-id-tag');
      if (idTag) {
        idTag.className = 'id-tag-pill';
        idTag.textContent = `ID: SCD_CUST_${mobile.slice(-6)}`;
      }
      this.renderInPageCart();
    }

    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        const [profRes, famRes, histRes] = await Promise.all([
          Api.request('getProfile', { userId: mobile, mobile }).catch(() => null),
          Api.request('getFamilyMembers', { userId: mobile, mobile }).catch(() => null),
          Api.request('getBookingsByPatient', { patientPhone: mobile, mobile }).catch(() => null)
        ]);

        const cloudBookings = histRes?.bookings || histRes?.data?.bookings || (Array.isArray(histRes?.data) ? histRes.data : []);
        if (Array.isArray(cloudBookings) && cloudBookings.length > 0) {
          try {
            const existingHc = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
            const map = new Map();
            existingHc.forEach(x => { if (x && x.bookingId) map.set(x.bookingId, x); });
            cloudBookings.forEach(x => { if (x && (x.bookingId || x.BookingID)) map.set(x.bookingId || x.BookingID, x); });
            localStorage.setItem('selfcare_bookings_db', JSON.stringify(Array.from(map.values())));
          } catch (e) {}
        }

        const u = profRes?.data || profRes?.profile || profRes?.user;
        const cloudMembers = [];
        const seen = new Set();

        const addCloudPerson = (obj, relLabel) => {
          if (!obj) return;
          const rawName = obj.Name || obj.name || obj.FullName || obj.memberName || '';
          const { cleanName, salutation } = this.extractSalutationAndName(rawName, obj.Salutation || obj.salutation || '');
          if (!cleanName || seen.has(cleanName.toLowerCase())) return;
          seen.add(cleanName.toLowerCase());

          cloudMembers.push({
            id: obj.UserID || obj.MemberID || obj.id || `CUST_${mobile}`,
            name: cleanName,
            salutation,
            dob: this.normalizeDobForDateInput(obj.DOB || obj.dob || obj.DateOfBirth || ''),
            age: obj.Age || obj.age || '',
            gender: obj.Gender || obj.gender || 'Male',
            email: obj.Email || obj.email || '',
            membership: obj.Membership || obj.membership || 'Regular',
            relationLabel: obj.Relation || obj.relation || relLabel
          });
        };

        if (u && (u.Name || u.name)) {
          addCloudPerson(u, 'Primary User');
        }

        const famList = famRes?.members || famRes?.family || famRes?.data || (Array.isArray(famRes) ? famRes : []);
        if (Array.isArray(famList)) {
          famList.forEach(fm => addCloudPerson(fm, fm.Relation || fm.relation || 'Family Member'));
        }

        localMembers.forEach(lm => {
          if (!seen.has(lm.name.toLowerCase())) {
            seen.add(lm.name.toLowerCase());
            cloudMembers.push(lm);
          }
        });

        if (cloudMembers.length > 0) {
          this.lookupMembersList = cloudMembers;

          localStorage.setItem(`selfcare_profile_${mobile}`, JSON.stringify({
            ...cloudMembers[0],
            mobile,
            familyMembers: cloudMembers.slice(1)
          }));
          localStorage.setItem(`selfcare_family_${mobile}`, JSON.stringify(cloudMembers.slice(1)));

          const switchBtn = document.getElementById('btn-tech-switch-member');
          if (switchBtn) switchBtn.style.display = 'inline-block';

          if (cloudMembers.length > 1) {
            if (this.familyPopupShownForMobile !== mobile) {
              this.openFamilyMemberSelectModal(mobile, false);
            } else {
              this.renderFamilyPickerList(mobile);
            }
          } else {
            const currentNameVal = String(document.getElementById('cust-name-input')?.value || '').trim();
            if (!currentNameVal) {
              this.applySelectedPersonToForm(cloudMembers[0], mobile);
            }
          }
        }
      } catch (err) {}
    }
  },

  /* =========================================================
     9. REFERRING DOCTOR DIRECTORY & PRESETS
     ========================================================= */
  loadDoctorDirectory() {
    try {
      const stored = JSON.parse(localStorage.getItem('selfcare_doctor_directory') || '[]');
      if (Array.isArray(stored) && stored.length > 0) {
        this.doctorList = Array.from(new Set([...this.doctorList, ...stored]));
      }
    } catch (e) {}
  },

  showDoctorDropdown() {
    this.filterDoctorDropdown(document.getElementById('cust-doctor-input')?.value || '');
  },

  filterDoctorDropdown(query) {
    const drop = document.getElementById('doctor-custom-dropdown');
    if (!drop) return;
    const q = String(query || '').toLowerCase().trim();
    const list = this.doctorList.filter(d => d.toLowerCase().includes(q));

    if (list.length === 0) {
      drop.style.display = 'none';
      return;
    }

    drop.innerHTML = list.map(doc => `
      <div class="doctor-opt-row" onclick="TechnicianApp.selectDoctor('${Utils.escapeHtml(doc)}')">
        ${Utils.escapeHtml(doc)}
      </div>
    `).join('');
    drop.style.display = 'block';
  },

  selectDoctor(docName) {
    const input = document.getElementById('cust-doctor-input');
    if (input) input.value = docName;
    const drop = document.getElementById('doctor-custom-dropdown');
    if (drop) drop.style.display = 'none';

    document.getElementById('btn-doc-self')?.classList.toggle('active-preset', docName === 'Self');
    document.getElementById('btn-doc-walkin')?.classList.toggle('active-preset', docName === 'Walk-In');
  },

  setDoctorPreset(preset) {
    this.selectDoctor(preset);
  },

  saveDoctorToDirectory(docName) {
    if (!docName || docName === 'Self' || docName === 'Walk-In' || docName.includes('Self / Walk-In')) return;
    if (!this.doctorList.includes(docName)) {
      this.doctorList.push(docName);
      localStorage.setItem('selfcare_doctor_directory', JSON.stringify(this.doctorList));
    }
    if (navigator.onLine && typeof Api !== 'undefined') {
      Api.request('saveDoctor', {
        doctorName: docName,
        branchId: this.currentTech?.branchId || 'VETTUVANKENI_BRANCH',
        branchName: this.currentTech?.branchName || 'Vettuvankeni Branch',
        addedBy: this.currentTech?.name || 'Mohamed Adamkani'
      }).catch(() => {});
    }
  },

  /* =========================================================
     10. PAYMENT MODE & CASH RECONCILIATION
     ========================================================= */
  handlePaymentModeChange(mode) {
    this.currentPaymentMode = mode;
    document.getElementById('pay-mode-lbl-cash')?.classList.toggle('active', mode === 'CASH');
    document.getElementById('pay-mode-lbl-link')?.classList.toggle('active', mode === 'LINK');
    document.getElementById('pay-mode-lbl-upi')?.classList.toggle('active', mode === 'UPI_QR');

    const cashPanel = document.getElementById('cash-calculator-panel');
    const linkPanel = document.getElementById('link-payment-panel');
    const upiPanel = document.getElementById('upi-counter-panel');
    const submitBtn = document.getElementById('btn-submit-lab-booking');

    if (cashPanel) cashPanel.style.display = mode === 'CASH' ? 'block' : 'none';
    if (linkPanel) linkPanel.style.display = mode === 'LINK' ? 'block' : 'none';
    if (upiPanel) upiPanel.style.display = mode === 'UPI_QR' ? 'block' : 'none';

    if (submitBtn) {
      if (mode === 'LINK') {
        submitBtn.textContent = 'Send WhatsApp to Pay Bill';
      } else if (mode === 'UPI_QR') {
        submitBtn.textContent = 'Verify Counter QR & Generate Bill';
      } else {
        submitBtn.textContent = 'Generate Lab Bill';
      }
    }
  },

  calculateCashChange(val) {
    this.activeCashTendered = Number(val) || 0;
    const grandTotalEl = document.getElementById('lab-bill-grand-total');
    const grandTotal = parseInt(String(grandTotalEl?.textContent || '0').replace(/\D/g, '')) || 0;
    this.activeChangeReturned = Math.max(0, this.activeCashTendered - grandTotal);

    const changeEl = document.getElementById('disp-change-return-amount');
    if (changeEl) {
      changeEl.textContent = Utils.formatCurrency(this.activeChangeReturned);
    }
  },

  /* =========================================================
     11. CHECKOUT ENGINE (MULTI-PATIENT SEPARATE BILLS)
     ========================================================= */
  handleCheckoutClick() {
    const patientsToBill = this.collectSelectedPatientsForBilling(false);
    if (!patientsToBill) return;

    const totalWalletNeeded = patientsToBill.reduce((sum, p) => {
      const req = this.calculateCartWalletRequirement(p.itemsSnapshot || []);
      return sum + Number(p.walletDeductAmount ?? req.requiredWalletTotal);
    }, 0);

    if (this.walletBalance < totalWalletNeeded) {
      Utils.showToast(`Insufficient Wallet Balance (Required ${Utils.formatCurrency(totalWalletNeeded)})`, 'error');
      this.openWalletModal(totalWalletNeeded - this.walletBalance);
      return;
    }

    const totalGrand = patientsToBill.reduce((sum, p) => sum + Number(p.finalAmount || 0), 0);
    const primaryPatient = patientsToBill[patientsToBill.length - 1];

    this.pendingBatchList = patientsToBill.map((p) => ({
      ...p,
      bookingId: `SCDLAB${Math.floor(100000 + Math.random() * 900000)}`,
      referringDoctor: p.doctor,
      doctorName: p.doctor,
      billedByTechId: this.currentTech?.staffId || 'SCDTECH001',
      billedByTechName: this.currentTech?.name || 'Mohamed Adamkani',
      technicianName: this.currentTech?.name || 'Mohamed Adamkani',
      branchId: this.currentTech?.branchId || 'VETTUVANKENI_BRANCH',
      branchName: this.currentTech?.branchName || 'Vettuvankeni Branch',
      branch: this.currentTech?.branchName || 'Vettuvankeni Branch',
      branchAddress: this.currentTech?.branchAddress,
      branchPhone: this.currentTech?.branchPhone,
      branchGstin: this.currentTech?.branchGstin
    }));

    this.pendingBookingData = {
      ...this.pendingBatchList[this.pendingBatchList.length - 1],
      finalAmount: totalGrand,
      rawName: primaryPatient.rawName,
      name: patientsToBill.length > 1 ? `${patientsToBill.length} Patients (${primaryPatient.name})` : primaryPatient.name
    };

    if (this.currentPaymentMode === 'CASH') {
      const cashTendered = this.activeCashTendered;
      if (!cashTendered || cashTendered < totalGrand) {
        Utils.showToast(`Please enter cash tendered. Customer must give at least ${Utils.formatCurrency(totalGrand)}`, 'error');
        document.getElementById('cash-tendered-input')?.focus();
        return;
      }

      document.getElementById('conf-cash-tendered').textContent = Utils.formatCurrency(cashTendered);
      document.getElementById('conf-grand-total').textContent = Utils.formatCurrency(totalGrand);
      document.getElementById('conf-cash-received').textContent = Utils.formatCurrency(cashTendered);
      document.getElementById('conf-change-return').textContent = Utils.formatCurrency(Math.max(0, cashTendered - totalGrand));
      this.openModal('cash-confirm-modal');
      return;
    }

    if (this.currentPaymentMode === 'UPI_QR') {
      document.getElementById('conf-upi-grand-total').textContent = Utils.formatCurrency(totalGrand);
      this.openModal('upi-confirm-modal');
      return;
    }

    this.isFinalizingOnlineBill = false;
    this.initiateCustomerPaymentLink(this.pendingBookingData, true);
  },

  async processPendingBatchBills(paymentMode, paymentStatus, extraFields = {}) {
    const batch = Array.isArray(this.pendingBatchList) && this.pendingBatchList.length > 0
      ? this.pendingBatchList
      : [this.pendingBookingData];

    const created = [];
    for (let i = 0; i < batch.length; i++) {
      const p = batch[i];
      this.saveDoctorToDirectory(p.doctor);
      const isLast = i === batch.length - 1;
      const rec = await this.finalizeAndStoreBooking({
        ...p,
        ...extraFields,
        cashTendered: i === 0 ? (extraFields.cashTendered ?? this.activeCashTendered) : 0,
        changeReturned: isLast ? (extraFields.changeReturned ?? this.activeChangeReturned) : 0,
        paymentMode,
        paymentStatus
      }, { skipRedirect: true, skipReset: !isLast });
      if (rec) created.push(rec);
    }

    this.queuedPatients = [];
    this.expandedQueuedIndex = null;
    this.pendingBatchList = null;
    this.renderQueuedPatientsList();
    this.updatePatientSlotIndicators();

    if (created.length > 0) {
      this.lastGeneratedBatchIds = created.map(c => c.bookingId);
      this.lastGeneratedBooking = created[created.length - 1];
      await this.openPrintReportPopup(this.lastGeneratedBooking);
    }
    return created;
  },

  confirmCashAndGenerateBill() {
    this.closeModal('cash-confirm-modal');
    this.processPendingBatchBills('CASH', 'PAID', {
      cashTendered: this.activeCashTendered,
      changeReturned: this.activeChangeReturned
    });
  },

  confirmUpiAndGenerateBill() {
    this.closeModal('upi-confirm-modal');
    this.processPendingBatchBills('COUNTER_UPI_QR', 'PAID', {
      cashTendered: 0,
      changeReturned: 0
    });
  },

  /* =========================================================
     12. DIRECT RAZORPAY PAYMENT LINK (GPAY / PHONEPE / CARD / EMI)
     ========================================================= */
  buildPaymentLinkWhatsAppMessage(data, payUrl) {
    const branchName = data.branchName || this.currentTech?.branchName || 'Vettuvankeni Branch';
    const branchAddress = data.branchAddress || this.currentTech?.branchAddress || 'Masjid Street, 4th Main Road, Mahatma Gandhi Nagar, Vettuvankeni, ECR, Chennai - 600115';
    const branchPhone = data.branchPhone || this.currentTech?.branchPhone || '+91 7010174890';
    const testNames = (data.itemsSnapshot || this.inPageCart || []).map(i => i.name).join(', ') || 'Diagnostic Lab Tests';
    const liveAge = data.dob ? this.calculateAgeFromDob(data.dob) : data.age;

    return (
      `*SELFCARE DIAGNOSTICS - LAB BILL PAYMENT*\n` +
      `_(${branchName})_\n` +
      `----------------------------------------\n` +
      `*Booking ID:* ${data.bookingId}\n` +
      `*Patient:* ${data.name} (${liveAge} Yrs / ${data.gender})\n` +
      `*Tests:* ${testNames}\n` +
      `*Amount to Pay:* *Rs. ${data.finalAmount}*\n` +
      `----------------------------------------\n` +
      `*Tap Link to Pay Directly via Razorpay (GPay / PhonePe / Paytm / Card / EMI):*\n` +
      `${payUrl}\n\n` +
      `_Note: Valid for 5 minutes. Your official invoice PDF will be sent on WhatsApp right after payment._\n` +
      `_${branchAddress}_\n` +
      `_Helpline: ${branchPhone}_`
    );
  },

  async initiateCustomerPaymentLink(data, openWhatsAppImmediately = true) {
    const phone = String(data.mobile || '').replace(/\D/g, '').slice(-10);

    if (this.activePaymentLinkId && this.activePaymentShortUrl && this.linkExpiryTimestamp && Date.now() < this.linkExpiryTimestamp) {
      if (openWhatsAppImmediately) {
        const msg = this.buildPaymentLinkWhatsAppMessage(data, this.activePaymentShortUrl);
        window.open(`https://wa.me/91${phone}?text=${encodeURIComponent(msg)}`, '_blank');
      }
      return;
    }

    Utils.showToast('Generating Direct Razorpay Link (GPay / PhonePe / Card / EMI)...', 'info');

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
        billedByTechName: data.billedByTechName,
        branchId: data.branchId,
        branchName: data.branchName
      });

      const linkData = res?.data || res;
      const directRazorpayUrl = linkData?.shortUrl || linkData?.short_url || linkData?.paymentLinkUrl || '';
      const paymentLinkId = linkData?.paymentLinkId || linkData?.id || '';

      if (!directRazorpayUrl || !paymentLinkId) {
        throw new Error(linkData?.message || 'Unable to generate Razorpay payment link. Check backend Razorpay keys.');
      }

      this.activePaymentLinkId = paymentLinkId;
      this.activePaymentShortUrl = directRazorpayUrl;
      this.linkExpiryTimestamp = Date.now() + (5 * 60 * 1000);

      const pollingBox = document.getElementById('link-polling-state');
      document.getElementById('link-waiting-state').style.display = 'none';
      document.getElementById('link-expired-state').style.display = 'none';
      pollingBox.style.display = 'block';

      let manualSendWrap = document.getElementById('manual-wa-link-send-wrap');
      if (!manualSendWrap) {
        manualSendWrap = document.createElement('div');
        manualSendWrap.id = 'manual-wa-link-send-wrap';
        manualSendWrap.style.margin = '10px 0';
        pollingBox.insertBefore(manualSendWrap, pollingBox.firstChild);
      }

      manualSendWrap.innerHTML = `
        <div style="background:#FFFFFF; border:1px solid #D1D5DB; border-radius:8px; padding:8px 10px; margin-bottom:8px; font-size:11.5px; text-align:left;">
          <div><strong>Customer:</strong> ${Utils.escapeHtml(data.name)} (+91 ${Utils.escapeHtml(phone)})</div>
          <div><strong>Amount Payable:</strong> Rs. ${data.finalAmount} (GPay • PhonePe • Card • EMI)</div>
          <div style="font-size:10.5px; color:#047857; margin-top:2px; word-break:break-all;"><strong>Direct Razorpay Link:</strong> ${Utils.escapeHtml(directRazorpayUrl)}</div>
        </div>
        <button type="button" class="primary-action-btn" style="width:100%; margin-bottom:8px;" onclick="TechnicianApp.sendPaymentLinkManuallyOnWhatsApp()">
          📲 Resend Razorpay Link on WhatsApp (+91 ${Utils.escapeHtml(phone)})
        </button>
      `;

      if (openWhatsAppImmediately) {
        const msg = this.buildPaymentLinkWhatsAppMessage(data, directRazorpayUrl);
        window.open(`https://wa.me/91${phone}?text=${encodeURIComponent(msg)}`, '_blank');
      }

      this.startLinkCountdownAndPolling();
    } catch (err) {
      Utils.showToast(`Error: ${err.message}`, 'error');
    }
  },

  sendPaymentLinkManuallyOnWhatsApp() {
    if (!this.pendingBookingData || !this.activePaymentShortUrl) {
      Utils.showToast('Please click "Send WhatsApp to Pay Bill" first', 'error');
      return;
    }
    const data = this.pendingBookingData;
    const phone = String(data.mobile || '').replace(/\D/g, '').slice(-10);
    const msg = this.buildPaymentLinkWhatsAppMessage(data, this.activePaymentShortUrl);
    window.open(`https://wa.me/91${phone}?text=${encodeURIComponent(msg)}`, '_blank');
  },

  async completeOnlinePaidBillAndSendInvoice(paymentId = '') {
    if (this.isFinalizingOnlineBill || !this.pendingBookingData) return;
    this.isFinalizingOnlineBill = true;

    try {
      this.clearLinkTimers();
      Utils.showToast('Payment Received! Closing bill & preparing invoice...', 'success');

      await this.processPendingBatchBills('ONLINE_RAZORPAY', 'PAID', {
        cashTendered: 0,
        changeReturned: 0,
        razorpayPaymentId: paymentId
      });

      document.getElementById('link-waiting-state').style.display = 'block';
      document.getElementById('link-polling-state').style.display = 'none';
      document.getElementById('link-expired-state').style.display = 'none';
      this.activePaymentLinkId = null;
      this.activePaymentShortUrl = '';
      this.linkExpiryTimestamp = null;
      this.pendingBookingData = null;
    } finally {
      this.isFinalizingOnlineBill = false;
    }
  },

  startLinkCountdownAndPolling() {
    this.clearLinkTimers();
    const timerDisplay = document.getElementById('link-timer-display');

    this.linkCountdownTimer = setInterval(() => {
      const remainingMs = Math.max(0, this.linkExpiryTimestamp - Date.now());
      const remainingSeconds = Math.floor(remainingMs / 1000);

      const minutes = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
      const seconds = String(remainingSeconds % 60).padStart(2, '0');

      if (timerDisplay) {
        timerDisplay.textContent = `${minutes}:${seconds}`;
      }

      if (remainingSeconds <= 0) {
        this.handlePaymentLinkExpired();
      }
    }, 1000);

    this.linkPollingInterval = setInterval(async () => {
      if (!this.activePaymentLinkId || this.isFinalizingOnlineBill) return;

      try {
        const res = await Api.request('checkPaymentLinkStatus', {
          paymentLinkId: this.activePaymentLinkId,
          bookingId: this.pendingBookingData?.bookingId || ''
        });
        const statusData = res?.data || res;

        if (statusData && statusData.isPaid) {
          await this.completeOnlinePaidBillAndSendInvoice(statusData.paymentId || '');
        } else if (statusData && statusData.isExpired) {
          this.handlePaymentLinkExpired();
        }
      } catch (e) {}
    }, 3500);
  },

  handlePaymentLinkExpired() {
    this.clearLinkTimers();
    this.activePaymentLinkId = null;
    this.activePaymentShortUrl = '';
    this.linkExpiryTimestamp = null;

    document.getElementById('link-polling-state').style.display = 'none';
    document.getElementById('link-expired-state').style.display = 'block';
    Utils.showToast('Payment link expired after 5 minutes. Generate a new link.', 'error');
  },

  regeneratePaymentLink() {
    if (this.pendingBookingData) {
      document.getElementById('link-expired-state').style.display = 'none';
      this.isFinalizingOnlineBill = false;
      this.initiateCustomerPaymentLink(this.pendingBookingData, true);
    }
  },

  clearLinkTimers() {
    if (this.linkCountdownTimer) {
      clearInterval(this.linkCountdownTimer);
      this.linkCountdownTimer = null;
    }
    if (this.linkPollingInterval) {
      clearInterval(this.linkPollingInterval);
      this.linkPollingInterval = null;
    }
  },

  async manualCheckLinkPayment() {
    if (!this.activePaymentLinkId || this.isFinalizingOnlineBill) return;
    Utils.showToast('Checking live status with Razorpay...', 'info');

    try {
      const res = await Api.request('checkPaymentLinkStatus', {
        paymentLinkId: this.activePaymentLinkId,
        bookingId: this.pendingBookingData?.bookingId || ''
      });
      const statusData = res?.data || res;

      if (statusData && statusData.isPaid) {
        await this.completeOnlinePaidBillAndSendInvoice(statusData.paymentId || '');
      } else {
        Utils.showToast('Payment not yet completed by customer', 'info');
      }
    } catch (e) {
      Utils.showToast('Unable to verify status right now. Retrying...', 'info');
    }
  },

  /* =========================================================
     13. CUSTOMER/FAMILY SYNC, FINALIZE BILL & ROUTE TO pdf.html
     ========================================================= */
  syncCustomerAndFamilyLocalCache(data) {
    const mobile = String(data.mobile || '').replace(/\D/g, '').slice(-10);
    if (mobile.length !== 10) return { targetSheet: 'customers', memberId: '' };

    const normDob = this.normalizeDobForDateInput(data.dob || '');
    const liveAge = normDob ? this.calculateAgeFromDob(normDob) : (data.age || '');

    let existingProfile = null;
    try {
      existingProfile = JSON.parse(localStorage.getItem(`selfcare_profile_${mobile}`) || 'null');
    } catch (e) {}

    let familyList = [];
    try {
      const famRaw = JSON.parse(localStorage.getItem(`selfcare_family_${mobile}`) || '[]');
      if (Array.isArray(famRaw)) familyList = famRaw;
    } catch (e) {}

    const primaryNameNorm = String(existingProfile?.name || existingProfile?.FullName || '').trim().toLowerCase();
    const currentNameNorm = String(data.rawName || '').trim().toLowerCase();

    if (!existingProfile || !primaryNameNorm) {
      const primaryRecord = {
        id: `SCD_CUST_${mobile.slice(-6)}`,
        name: data.rawName,
        salutation: data.salutation,
        mobile,
        dob: normDob,
        age: liveAge,
        gender: data.gender,
        email: data.email || '',
        membership: existingProfile?.membership || 'Regular',
        familyMembers: familyList
      };
      localStorage.setItem(`selfcare_profile_${mobile}`, JSON.stringify(primaryRecord));
      return { targetSheet: 'customers', memberId: primaryRecord.id };
    }

    if (primaryNameNorm === currentNameNorm) {
      const updatedPrimary = {
        ...existingProfile,
        name: data.rawName,
        salutation: data.salutation,
        mobile,
        dob: normDob || existingProfile.dob || '',
        age: liveAge,
        gender: data.gender,
        email: data.email || existingProfile.email || '',
        familyMembers: familyList
      };
      localStorage.setItem(`selfcare_profile_${mobile}`, JSON.stringify(updatedPrimary));
      return { targetSheet: 'customers', memberId: updatedPrimary.id || `SCD_CUST_${mobile.slice(-6)}` };
    }

    const famIdx = familyList.findIndex(fm => String(fm?.name || '').trim().toLowerCase() === currentNameNorm);
    const memberId = famIdx >= 0
      ? (familyList[famIdx].memberId || familyList[famIdx].id || `FAM_${mobile.slice(-4)}_${famIdx + 1}`)
      : `FAM_${mobile.slice(-4)}_${familyList.length + 1}`;

    const famRecord = {
      id: memberId,
      memberId,
      parentMobile: mobile,
      name: data.rawName,
      salutation: data.salutation,
      relation: famIdx >= 0 ? (familyList[famIdx].relation || 'Family Member') : 'Family Member',
      dob: normDob || (famIdx >= 0 ? familyList[famIdx].dob || '' : ''),
      age: liveAge,
      gender: data.gender,
      email: data.email || (famIdx >= 0 ? familyList[famIdx].email || '' : '')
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
      mobile: data.mobile,
      userId: data.mobile,
      memberId: syncMeta.memberId,
      targetSheet: syncMeta.targetSheet,
      salutation: data.salutation,
      name: data.rawName,
      fullName: data.name,
      dob: normDob,
      age: liveAge,
      gender: data.gender,
      email: data.email || '',
      relation: syncMeta.targetSheet === 'familyMembers' ? 'Family Member' : 'Primary User'
    };

    if (syncMeta.targetSheet === 'customers') {
      await Api.request('upsertCustomerProfile', payload).catch(() =>
        Api.request('saveProfile', payload).catch(() => null)
      );
    } else {
      await Api.request('addFamilyMember', payload).catch(() =>
        Api.request('upsertFamilyMember', payload).catch(() => null)
      );
    }
  },

  openPdfPage(bookingId = null) {
    const targetId = bookingId || this.lastGeneratedBooking?.bookingId;
    if (!targetId) return;
    window.location.href = `pdf.html?bookingId=${encodeURIComponent(targetId)}`;
  },

  async finalizeAndStoreBooking(data, opts = {}) {
    const { skipRedirect = false, skipReset = false } = opts;
    const itemsList = Array.isArray(data.itemsSnapshot) && data.itemsSnapshot.length > 0 ? data.itemsSnapshot : [...this.inPageCart];
    const reqCalc = this.calculateCartWalletRequirement(itemsList);
    const walletDeductAmount = Number(data.walletDeductAmount ?? reqCalc.requiredWalletTotal);

    if (this.walletBalance < walletDeductAmount) {
      Utils.showToast(`Insufficient Wallet Balance (${Utils.formatCurrency(walletDeductAmount)} required)`, 'error');
      this.openWalletModal(walletDeductAmount - this.walletBalance);
      return null;
    }

    const techName = data.billedByTechName || this.currentTech?.name || 'Mohamed Adamkani';
    const branchName = data.branchName || this.currentTech?.branchName || 'Vettuvankeni Branch';
    const branchId = data.branchId || this.currentTech?.branchId || 'VETTUVANKENI_BRANCH';
    const branchAddress = data.branchAddress || this.currentTech?.branchAddress || 'Masjid Street, 4th Main Road, Mahatma Gandhi Nagar, Vettuvankeni, ECR, Chennai - 600115';
    const branchPhone = data.branchPhone || this.currentTech?.branchPhone || '+91 7010174890';
    const branchGstin = data.branchGstin || this.currentTech?.branchGstin || 'Verified';
    const docName = data.doctor || data.referringDoctor || 'Self';
    const todayLocalYmd = this.getLocalYmd(new Date());
    const normDob = this.normalizeDobForDateInput(data.dob || '');
    const liveAge = normDob ? this.calculateAgeFromDob(normDob) : data.age;

    const syncMeta = this.syncCustomerAndFamilyLocalCache({ ...data, dob: normDob, age: liveAge });

    const bookingRecord = {
      bookingId: data.bookingId,
      salutation: data.salutation || 'Mr.',
      patientName: data.name,
      patientPhone: data.mobile,
      patientEmail: data.email || '',
      patientAge: liveAge,
      dob: normDob,
      patientGender: data.gender,
      customerTargetSheet: syncMeta.targetSheet,
      memberId: syncMeta.memberId,
      referringDoctor: docName,
      doctorName: docName,
      doctor: docName,
      bookingSource: 'LAB_DESK',
      source: 'LAB_DESK',
      channel: 'LAB_VISIT',
      isLabDesk: true,
      collectionType: 'lab',
      address: `Lab Visit (${branchName})`,
      items: itemsList,
      totalAmount: data.totalMrp,
      subtotal: data.subtotal || (data.finalAmount + (data.membershipDiscount || 0) + (data.couponDiscount || 0)),
      membershipDiscount: data.membershipDiscount || 0,
      vipDiscount: data.membershipDiscount || 0,
      couponDiscount: data.couponDiscount || 0,
      referralDiscount: data.couponDiscount || 0,
      couponCode: data.couponCode || '',
      couponLabel: data.couponLabel || '',
      finalAmount: data.finalAmount,
      b2bCost: reqCalc.baseB2bTotal,
      walletDeducted: walletDeductAmount,
      marginAmount: Math.max(0, walletDeductAmount - reqCalc.baseB2bTotal),
      cashTendered: data.cashTendered || 0,
      changeReturned: data.changeReturned || 0,
      paymentMode: data.paymentMode,
      paymentStatus: data.paymentStatus,
      razorpayPaymentId: data.razorpayPaymentId || '',
      bookingStatus: 'SAMPLE_COLLECTED',
      billedByTechId: data.billedByTechId || this.currentTech?.staffId || 'SCDTECH001',
      billedByTechName: techName,
      technicianName: techName,
      branchId: branchId,
      branchName: branchName,
      branch: branchName,
      branchAddress: branchAddress,
      branchPhone: branchPhone,
      branchGstin: branchGstin,
      techStatus: `Billed at Lab Desk by ${techName} (${branchName})`,
      collectionDate: todayLocalYmd,
      createdAt: new Date().toISOString()
    };

    const remainingWallet = Math.max(0, this.walletBalance - walletDeductAmount);
    this.saveWalletBalance(remainingWallet, {
      type: 'BILL_DEDUCTION',
      bookingId: bookingRecord.bookingId,
      walletDeducted: walletDeductAmount,
      b2bCost: reqCalc.baseB2bTotal,
      marginAmount: bookingRecord.marginAmount,
      date: new Date().toISOString()
    });

    try {
      const db = JSON.parse(localStorage.getItem(this.LAB_BILLS_STORAGE_KEY) || '[]');
      db.unshift(bookingRecord);
      localStorage.setItem(this.LAB_BILLS_STORAGE_KEY, JSON.stringify(db));
      localStorage.setItem('selfcare_last_generated_receipt', JSON.stringify(bookingRecord));
    } catch (e) {}

    if (navigator.onLine && typeof Api !== 'undefined') {
      this.syncCustomerAndFamilyBackend({ ...data, dob: normDob, age: liveAge }, syncMeta).catch(() => {});
      if (typeof Api.createBooking === 'function') {
        Api.createBooking(bookingRecord).catch(console.warn);
      } else {
        Api.request('createBooking', bookingRecord).catch(console.warn);
      }
      if (typeof Api.request === 'function') {
        Api.request('deductLabWallet', {
          bookingId: bookingRecord.bookingId,
          staffId: bookingRecord.billedByTechId,
          staffName: techName,
          walletDeducted: walletDeductAmount,
          b2bCost: reqCalc.baseB2bTotal,
          marginAmount: bookingRecord.marginAmount,
          remainingBalance: remainingWallet
        }).catch(() => {});
      }
    }

    this.lastGeneratedBooking = bookingRecord;
    if (!skipReset) {
      this.clearInPageCart();
    }
    this.loadPreviousBills();

    const driveUrl = await this.uploadReceiptPdfToDrive(bookingRecord);
    if (driveUrl) {
      bookingRecord.receiptDriveUrl = driveUrl;
      try {
        const updatedDb = JSON.parse(localStorage.getItem(this.LAB_BILLS_STORAGE_KEY) || '[]').map(item =>
          item.bookingId === bookingRecord.bookingId ? { ...item, receiptDriveUrl: driveUrl } : item
        );
        localStorage.setItem(this.LAB_BILLS_STORAGE_KEY, JSON.stringify(updatedDb));
        localStorage.setItem('selfcare_last_generated_receipt', JSON.stringify(bookingRecord));
      } catch (e) {}
    }

    if (!skipRedirect) {
      Utils.showToast('Lab bill generated! Opening PDF invoice...', 'success');
      this.openPdfPage(bookingRecord.bookingId);
    }

    return bookingRecord;
  },

  async uploadReceiptPdfToDrive(b) {
    if (!navigator.onLine || typeof Api === 'undefined') return '';
    try {
      const doc = await this.buildVectorInvoicePDF(b);
      const dataUri = doc.output('datauristring');
      const pdfBase64 = dataUri.split(',')[1] || '';
      const fileName = this.getInvoiceFileName(b);

      const res = await Api.request('uploadFileToDrive', {
        folderId: this.RECEIPT_DRIVE_FOLDER_ID,
        fileName: fileName,
        mimeType: 'application/pdf',
        base64: pdfBase64,
        bookingId: b.bookingId,
        patientName: b.patientName,
        patientPhone: b.patientPhone,
        fileCategory: 'RECEIPT'
      });
      return res?.fileUrl || res?.data?.fileUrl || '';
    } catch (e) {
      console.warn('Receipt Drive upload deferred:', e);
      return '';
    }
  },

  /* =========================================================
     14. COMPACT 1-PAGE A4 VECTOR PDF & PRINT (NO DOB ON BILL)
     ========================================================= */
  getInvoiceFileName(b) {
    const rawName = String(b?.patientName || 'Customer')
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '')
      .replace(/\s+/g, '_');
    const invoiceNo = String(b?.bookingId || 'INVOICE').trim();
    return `${rawName}_${invoiceNo}.pdf`;
  },

  formatDobDisplay(rawDob) {
    const norm = this.normalizeDobForDateInput(rawDob);
    if (!norm) return '';
    const [yyyy, mm, dd] = norm.split('-');
    return `${dd}-${mm}-${yyyy}`;
  },

  getLiveAgeForBill(b) {
    const age = this.calculateAgeFromDob(b?.dob);
    if (age !== '') return age;
    return b?.patientAge || '25';
  },

  renderReceiptModal(b) {
    const modal = document.getElementById('bill-receipt-modal');
    if (!modal) return;

    const branchName = b.branchName || this.currentTech?.branchName || 'Vettuvankeni Branch';
    const branchAddress = b.branchAddress || this.currentTech?.branchAddress || 'Masjid Street, 4th Main Road, Mahatma Gandhi Nagar, Vettuvankeni, ECR, Chennai - 600115';
    const branchPhone = b.branchPhone || this.currentTech?.branchPhone || '+91 7010174890';
    const branchGstin = b.branchGstin || this.currentTech?.branchGstin || 'Verified';

    document.getElementById('rec-bill-id').textContent = b.bookingId;
    const billDate = new Date(b.createdAt || Date.now());
    document.getElementById('rec-bill-datetime').textContent = billDate.toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric'
    }) + ', ' + billDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });

    const branchBadge = document.getElementById('rec-branch-badge');
    if (branchBadge) branchBadge.textContent = branchName;

    const addrEl = document.getElementById('rec-footer-address');
    if (addrEl) addrEl.textContent = branchAddress;

    const contactEl = document.getElementById('rec-footer-contact');
    if (contactEl) {
      contactEl.innerHTML = `Phone: <strong>${Utils.escapeHtml(branchPhone)}</strong> &nbsp;|&nbsp; Web: <strong>selfcarediagnostics.in</strong> &nbsp;|&nbsp; <strong>GSTIN: ${Utils.escapeHtml(branchGstin)}</strong>`;
    }

    const liveAge = this.getLiveAgeForBill(b);
    const ageSexStr = `${liveAge} Yrs / ${b.patientGender || 'Male'}`;

    document.getElementById('rec-patient-name').textContent = (b.patientName || 'PATIENT').toUpperCase();
    document.getElementById('rec-patient-age-gender').textContent = ageSexStr;
    document.getElementById('rec-patient-mobile').textContent = `+91 ${b.patientPhone}`;
    document.getElementById('rec-referring-doctor').textContent = b.referringDoctor || b.doctorName || 'Self';

    const sampleId = `SC${billDate.toISOString().slice(2, 10).replace(/-/g, '')}${String(b.bookingId).slice(-3)}`;
    document.getElementById('rec-sample-id').textContent = sampleId;

    const tbody = document.getElementById('rec-items-tbody');
    let rowsHtml = '';

    (b.items || []).forEach((item, idx) => {
      const name = item.name || item.TestName || item.PackageName || 'Diagnostic Item';

      rowsHtml += `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td><strong>${Utils.escapeHtml(name)}</strong></td>
          <td style="text-align: center; color: #374151; font-weight: 500;">${Utils.escapeHtml(item.TAT || '6–12 Hours')}</td>
          <td style="text-align:right; font-weight:700;">${Utils.formatCurrency(item.price || 0).replace('₹', '')}</td>
        </tr>
      `;
    });

    if (tbody) tbody.innerHTML = rowsHtml;

    const totalMrp = Number(b.totalAmount || b.finalAmount || 0);
    const subtotal = Number(b.subtotal || (b.finalAmount + (b.membershipDiscount || 0) + (b.couponDiscount || 0)));
    const counterDisc = Math.max(0, totalMrp - subtotal);
    const vipDisc = Number(b.membershipDiscount || b.vipDiscount || 0);
    const refDisc = Number(b.couponDiscount || b.referralDiscount || 0);

    document.getElementById('rec-total-mrp').textContent = Utils.formatCurrency(totalMrp);
    document.getElementById('rec-total-discount').textContent = `- ${Utils.formatCurrency(counterDisc)}`;

    const vipRow = document.getElementById('rec-vip-discount-row');
    if (vipRow) {
      if (vipDisc > 0) {
        vipRow.style.display = 'flex';
        document.getElementById('rec-vip-discount').textContent = `- ${Utils.formatCurrency(vipDisc)}`;
      } else {
        vipRow.style.display = 'none';
      }
    }

    const refRow = document.getElementById('rec-referral-discount-row');
    if (refRow) {
      if (refDisc > 0) {
        refRow.style.display = 'flex';
        const lbl = document.getElementById('rec-referral-label');
        if (lbl) lbl.textContent = b.couponCode ? `Referral / Coupon (${b.couponCode})` : 'Referral / Coupon Discount';
        document.getElementById('rec-referral-discount').textContent = `- ${Utils.formatCurrency(refDisc)}`;
      } else {
        refRow.style.display = 'none';
      }
    }

    document.getElementById('rec-grand-paid').textContent = Utils.formatCurrency(b.finalAmount);
    document.getElementById('rec-payment-mode-text').textContent = b.paymentMode;
    document.getElementById('rec-payment-status-badge').textContent = b.paymentStatus;

    modal.style.display = 'flex';
  },

  async loadImageAsDataUrl(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'Anonymous';
      img.onload = () => {
        try {
          const origW = img.naturalWidth || 360;
          const origH = img.naturalHeight || 108;
          const maxW = 360;
          const scale = origW > maxW ? (maxW / origW) : 1;

          const canvas = document.createElement('canvas');
          canvas.width = Math.round(origW * scale);
          canvas.height = Math.round(origH * scale);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve({
            dataUrl: canvas.toDataURL('image/png'),
            width: canvas.width,
            height: canvas.height
          });
        } catch (e) {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  },

  async buildVectorInvoicePDF(b) {
    const JsPDFClass = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
    if (!JsPDFClass) {
      throw new Error('jsPDF library not loaded');
    }

    const doc = new JsPDFClass({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true
    });

    const pageW = 210;
    const pageH = 297;
    const margin = 12;
    const contentW = pageW - margin * 2;
    let y = 12;

    const branchText = b.branchName || this.currentTech?.branchName || 'Vettuvankeni Branch';
    const branchAddress = b.branchAddress || this.currentTech?.branchAddress || 'Masjid Street, 4th Main Road, Mahatma Gandhi Nagar, Vettuvankeni, ECR, Chennai - 600115';
    const branchPhone = b.branchPhone || this.currentTech?.branchPhone || '+91 7010174890';
    const branchGstin = b.branchGstin || this.currentTech?.branchGstin || 'Verified';

    const formatRs = (amt) => `Rs. ${Number(amt || 0).toLocaleString('en-IN')}`;
    const billDate = new Date(b.createdAt || Date.now());
    const formattedDateTime = billDate.toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric'
    }) + ', ' + billDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    const sampleId = `SC${billDate.toISOString().slice(2, 10).replace(/-/g, '')}${String(b.bookingId).slice(-3)}`;

    const logoAsset = await this.loadImageAsDataUrl('assets/images/logo.png');
    if (logoAsset && logoAsset.dataUrl) {
      const logoH = 12;
      const logoW = Math.min(52, (logoAsset.width / logoAsset.height) * logoH);
      doc.addImage(logoAsset.dataUrl, 'PNG', margin, y, logoW, logoH, undefined, 'FAST');
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.setTextColor(17, 24, 39);
      doc.text('SELFCARE DIAGNOSTICS', margin, y + 6);
    }

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(17, 24, 39);
    doc.setLineWidth(0.45);
    doc.roundedRect(pageW - margin - 52, y + 2, 52, 7.5, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(17, 24, 39);
    doc.text(branchText, pageW - margin - 26, y + 7, { align: 'center' });

    y += 15;
    doc.setDrawColor(17, 24, 39);
    doc.setLineWidth(0.45);
    doc.line(margin, y, pageW - margin, y);

    y += 6.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(17, 24, 39);
    doc.text('LABORATORY INVOICE', margin, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(75, 85, 99);
    doc.text('Diagnostic Laboratory Services', pageW - margin, y, { align: 'right' });

    y += 4;
    const boxGap = 4;
    const boxW = (contentW - boxGap) / 2;
    const boxH = 36;

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(17, 24, 39);
    doc.setLineWidth(0.4);
    doc.roundedRect(margin, y, boxW, boxH, 1.5, 1.5, 'FD');
    doc.line(margin, y + 6.5, margin + boxW, y + 6.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(17, 24, 39);
    doc.text('Patient Details', margin + 3.5, y + 4.6);

    const liveAge = this.getLiveAgeForBill(b);
    const ageSexStr = `${liveAge} Yrs / ${b.patientGender || 'Male'}`;

    const pRows = [
      ['Name', (b.patientName || 'PATIENT').toUpperCase()],
      ['Age / Sex', ageSexStr],
      ['Mobile No.', `+91 ${b.patientPhone}`],
      ['Ref. Doctor', b.referringDoctor || b.doctorName || 'Self']
    ];

    let py = y + 11.2;
    pRows.forEach(([lbl, val]) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(75, 85, 99);
      doc.text(lbl, margin + 3.5, py);
      doc.text(':', margin + 24.5, py);

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(17, 24, 39);
      const wrappedVal = doc.splitTextToSize(String(val), boxW - 29.5);
      doc.text(wrappedVal[0], margin + 27, py);
      py += 6;
    });

    const rightBoxX = margin + boxW + boxGap;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(17, 24, 39);
    doc.setLineWidth(0.4);
    doc.roundedRect(rightBoxX, y, boxW, boxH, 1.5, 1.5, 'FD');
    doc.line(rightBoxX, y + 6.5, rightBoxX + boxW, y + 6.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(17, 24, 39);
    doc.text('Visit Details', rightBoxX + 3.5, y + 4.6);

    const vRows = [
      ['Invoice No.', String(b.bookingId)],
      ['Date & Time', formattedDateTime],
      ['Visit Type', 'Lab Visit'],
      ['Sample ID', sampleId],
      ['Report TAT', 'Within 6-12 Hours']
    ];

    let vy = y + 10.8;
    vRows.forEach(([lbl, val]) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(75, 85, 99);
      doc.text(lbl, rightBoxX + 3.5, vy);
      doc.text(':', rightBoxX + 23, vy);

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(17, 24, 39);
      const wrappedVal = doc.splitTextToSize(String(val), boxW - 28);
      doc.text(wrappedVal[0], rightBoxX + 25.5, vy);
      vy += 5.1;
    });

    y += boxH + 4.5;
    const colX = {
      idx: margin + 5,
      desc: margin + 13,
      tat: margin + 134,
      amt: pageW - margin - 4
    };
    const descMaxW = 108;

    const drawTableHeader = (posY) => {
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(17, 24, 39);
      doc.setLineWidth(0.5);
      doc.rect(margin, posY, contentW, 7.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.4);
      doc.setTextColor(17, 24, 39);
      doc.text('#', colX.idx, posY + 5, { align: 'center' });
      doc.text('Test / Package Description', colX.desc, posY + 5);
      doc.text('Report Time', colX.tat, posY + 5, { align: 'center' });
      doc.text('Amount (Rs.)', colX.amt, posY + 5, { align: 'right' });
    };

    drawTableHeader(y);
    y += 7.5;

    const items = b.items || [];
    const footerReserveHeight = 76;

    items.forEach((item, idx) => {
      const name = String(item.name || item.TestName || item.PackageName || 'Diagnostic Item');
      const tat = String(item.TAT || '6-12 Hours');
      const priceStr = Number(item.price || 0).toLocaleString('en-IN');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.3);
      const descLines = doc.splitTextToSize(name, descMaxW);
      const rowH = Math.max(7, descLines.length * 4 + 3);

      const isLastItem = idx === items.length - 1;
      const limitY = isLastItem ? (pageH - footerReserveHeight) : (pageH - 18);

      if (y + rowH > limitY) {
        doc.addPage();
        y = 14;
        drawTableHeader(y);
        y += 7.5;
      }

      doc.setDrawColor(209, 213, 219);
      doc.setLineWidth(0.28);
      doc.rect(margin, y, contentW, rowH, 'D');

      const textY = y + 4.7;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.3);
      doc.setTextColor(75, 85, 99);
      doc.text(String(idx + 1), colX.idx, textY, { align: 'center' });

      doc.setTextColor(17, 24, 39);
      doc.text(descLines, colX.desc, textY);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(55, 65, 81);
      doc.text(tat, colX.tat, textY, { align: 'center' });

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(17, 24, 39);
      doc.text(priceStr, colX.amt, textY, { align: 'right' });

      y += rowH;
    });

    y += 4.5;
    if (y + 66 > pageH - 10) {
      doc.addPage();
      y = 16;
    }

    const leftNoteW = 94;
    const rightTotX = margin + leftNoteW + 6;
    const rightTotW = contentW - leftNoteW - 6;

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(209, 213, 219);
    doc.setLineWidth(0.32);
    doc.roundedRect(margin, y, leftNoteW, 26, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(17, 24, 39);
    doc.text('Note:', margin + 3.5, y + 5.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(55, 65, 81);
    const note1 = doc.splitTextToSize('• Certified NABL accredited clinical pathology analyzers used.', leftNoteW - 7);
    const note2 = doc.splitTextToSize('• Digital verified reports delivered to registered WhatsApp & App within 6-12 hours.', leftNoteW - 7);
    doc.text(note1, margin + 3.5, y + 10);
    doc.text(note2, margin + 3.5, y + 17);

    const totalMrp = Number(b.totalAmount || b.finalAmount || 0);
    const subtotal = Number(b.subtotal || (b.finalAmount + (b.membershipDiscount || 0) + (b.couponDiscount || 0)));
    const counterDisc = Math.max(0, totalMrp - subtotal);
    const vipDisc = Number(b.membershipDiscount || b.vipDiscount || 0);
    const refDisc = Number(b.couponDiscount || b.referralDiscount || 0);

    let ty = y + 4;
    const drawTotRow = (label, valueStr, isBoldLabel = false) => {
      doc.setFont('helvetica', isBoldLabel ? 'bold' : 'normal');
      doc.setFontSize(8.4);
      doc.setTextColor(17, 24, 39);
      doc.text(label, rightTotX, ty);
      doc.text(':', rightTotX + 49, ty);
      doc.setFont('helvetica', 'bold');
      doc.text(valueStr, pageW - margin, ty, { align: 'right' });
      ty += 5;
    };

    drawTotRow('Subtotal (MRP)', formatRs(totalMrp));
    drawTotRow('Counter Discount', `- ${formatRs(counterDisc)}`);

    if (vipDisc > 0) {
      drawTotRow('VIP Membership (10%)', `- ${formatRs(vipDisc)}`, true);
    }

    if (refDisc > 0) {
      const refLabel = b.couponCode ? `Referral / Coupon (${b.couponCode})` : 'Referral / Coupon Discount';
      drawTotRow(refLabel, `- ${formatRs(refDisc)}`, true);
    }

    drawTotRow('Lab Service Charge', 'FREE', true);

    ty += 0.8;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(17, 24, 39);
    doc.setLineWidth(0.65);
    doc.roundedRect(rightTotX, ty - 4, rightTotW, 9, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(17, 24, 39);
    doc.text('TOTAL AMOUNT PAID', rightTotX + 3.5, ty + 1.8);
    doc.setFontSize(10.8);
    doc.text(formatRs(b.finalAmount), pageW - margin - 3.5, ty + 2, { align: 'right' });

    y = Math.max(y + 29, ty + 8.5);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(17, 24, 39);
    doc.setLineWidth(0.42);
    doc.roundedRect(margin, y, contentW, 8, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.setTextColor(17, 24, 39);
    doc.text('Payment Information', margin + 3.5, y + 5.3);

    doc.setFont('helvetica', 'normal');
    doc.text(`Payment Mode : ${b.paymentMode || 'CASH'}`, margin + 70, y + 5.3);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(17, 24, 39);
    doc.setLineWidth(0.45);
    doc.roundedRect(pageW - margin - 21, y + 1.5, 17, 5, 1, 1, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(17, 24, 39);
    doc.text(b.paymentStatus || 'PAID', pageW - margin - 12.5, y + 5, { align: 'center' });

    const addrY = Math.max(y + 11, pageH - 32);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(209, 213, 219);
    doc.setLineWidth(0.32);
    doc.roundedRect(margin, addrY, contentW, 14.5, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(17, 24, 39);
    doc.text('SELFCARE DIAGNOSTICS', pageW / 2, addrY + 4.3, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(55, 65, 81);
    doc.text(branchAddress, pageW / 2, addrY + 8.8, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(17, 24, 39);
    doc.text(`Phone: ${branchPhone}   |   Web: selfcarediagnostics.in   |   GSTIN: ${branchGstin}`, pageW / 2, addrY + 13, { align: 'center' });

    const thanksY = addrY + 16.5;
    doc.setDrawColor(209, 213, 219);
    doc.line(margin, thanksY + 3, pageW / 2 - 46, thanksY + 3);
    doc.line(pageW / 2 + 46, thanksY + 3, pageW - margin, thanksY + 3);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(17, 24, 39);
    doc.setLineWidth(0.4);
    doc.roundedRect(pageW / 2 - 44, thanksY, 88, 6.2, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(17, 24, 39);
    doc.text('Thank you for choosing Selfcare Diagnostics!', pageW / 2, thanksY + 4.2, { align: 'center' });

    return doc;
  },

  async downloadInvoicePDF() {
    if (!this.lastGeneratedBooking) return;
    const b = this.lastGeneratedBooking;
    const fileName = this.getInvoiceFileName(b);
    try {
      const doc = await this.buildVectorInvoicePDF(b);
      doc.save(fileName);
      Utils.showToast(`Saved: ${fileName}`, 'success');
    } catch (err) {
      console.warn('Vector PDF error:', err);
      Utils.showToast('Unable to generate PDF', 'error');
    }
  },

  printInvoicePDF() {
    const modal = document.getElementById('bill-receipt-modal');
    if (modal && modal.style.display !== 'flex') {
      if (this.lastGeneratedBooking) {
        this.renderReceiptModal(this.lastGeneratedBooking);
      }
    }
    requestAnimationFrame(() => {
      window.print();
    });
  },

  buildWhatsAppInvoiceCaption(b) {
    const trackUrl = `https://selfcarediagnostics.in/pdf.html?bookingId=${b.bookingId}`;
    const branchName = b.branchName || this.currentTech?.branchName || 'Vettuvankeni Branch';
    const branchAddress = b.branchAddress || this.currentTech?.branchAddress || 'Masjid Street, 4th Main Road, Mahatma Gandhi Nagar, Vettuvankeni, ECR, Chennai - 600115';
    const branchPhone = b.branchPhone || this.currentTech?.branchPhone || '+91 7010174890';
    const itemsList = (b.items || []).map(i => `• ${i.name} (Rs. ${i.price})`).join('\n');
    const liveAge = this.getLiveAgeForBill(b);

    return (
      `*SELFCARE DIAGNOSTICS - OFFICIAL LAB INVOICE*\n` +
      `_(${branchName})_\n` +
      `----------------------------------------\n` +
      `*Booking / Invoice ID:* ${b.bookingId}\n` +
      `*Patient Name:* ${b.patientName}\n` +
      `*Age / Sex:* ${liveAge} Yrs / ${b.patientGender || '-'}\n` +
      `*Mobile:* +91 ${b.patientPhone}\n` +
      `*Ref. Doctor:* ${b.referringDoctor || 'Self'}\n` +
      `----------------------------------------\n` +
      `*Booked Tests:*\n${itemsList}\n` +
      `----------------------------------------\n` +
      `*Total Amount:* Rs. ${b.finalAmount} (${b.paymentMode} • ${b.paymentStatus || 'PAID'})\n\n` +
      `*Download Invoice & Track Live Reports:*\n` +
      `${trackUrl}\n\n` +
      `_${branchAddress}_\n` +
      `_${branchPhone}_\n\n` +
      `_Thank you for choosing Selfcare Diagnostics!_`
    );
  },

  async shareInvoicePDFOnWhatsApp() {
    if (!this.lastGeneratedBooking) return;
    const b = this.lastGeneratedBooking;
    const phone = String(b.patientPhone || '').replace(/\D/g, '').slice(-10);
    const caption = this.buildWhatsAppInvoiceCaption(b);
    const fileName = this.getInvoiceFileName(b);

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(caption);
      }
    } catch (e) {}

    try {
      const doc = await this.buildVectorInvoicePDF(b);
      const pdfBlob = doc.output('blob');
      const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });

      if (navigator.share) {
        if (!navigator.canShare || navigator.canShare({ files: [pdfFile] })) {
          await navigator.share({
            files: [pdfFile],
            title: fileName,
            text: caption
          });
          return;
        }
      }

      doc.save(fileName);
      Utils.showToast(`Downloaded ${fileName} • Opening WhatsApp for +91 ${phone}`, 'info');
      window.open(`https://wa.me/91${phone}?text=${encodeURIComponent(caption)}`, '_blank');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      window.open(`https://wa.me/91${phone}?text=${encodeURIComponent(caption)}`, '_blank');
    }
  },

  /* =========================================================
     15. DATE-TO-DATE FILTER, TOTAL BILLED & LAB BILLS HISTORY
     ========================================================= */
  initHistoryDateFilter() {
    const today = this.getLocalYmd(new Date());
    const fromInput = document.getElementById('history-from-date');
    const toInput = document.getElementById('history-to-date');
    if (fromInput) fromInput.value = today;
    if (toInput) toInput.value = today;
  },

  setQuickDateFilter(type) {
    document.querySelectorAll('.quick-filter-btn').forEach(b => b.classList.remove('active'));
    document.getElementById(`qf-${type}`)?.classList.add('active');

    const today = new Date();
    const toDate = this.getLocalYmd(today);
    let fromDate = toDate;

    if (type === '7days') {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      fromDate = this.getLocalYmd(d);
    } else if (type === 'month') {
      const d = new Date(today.getFullYear(), today.getMonth(), 1);
      fromDate = this.getLocalYmd(d);
    } else if (type === 'all') {
      fromDate = '2024-01-01';
    }

    document.getElementById('history-from-date').value = fromDate;
    document.getElementById('history-to-date').value = toDate;
    this.applyDateRangeFilter();
  },

  applyDateRangeFilter() {
    const fromDate = document.getElementById('history-from-date')?.value;
    const toDate = document.getElementById('history-to-date')?.value;
    this.loadPreviousBills(fromDate, toDate);
  },

  loadPreviousBills(fromDate = null, toDate = null) {
    const container = document.getElementById('previous-bills-container');
    if (!container) return;

    let allLabBills = [];
    try {
      allLabBills = JSON.parse(localStorage.getItem(this.LAB_BILLS_STORAGE_KEY) || '[]');
    } catch (e) {}

    const from = fromDate || document.getElementById('history-from-date')?.value || '';
    const to = toDate || document.getElementById('history-to-date')?.value || from;

    const filtered = (Array.isArray(allLabBills) ? allLabBills : []).filter(b => {
      if (!b || b.collectionType === 'home') return false;
      const bDate = String(b.collectionDate || b.date || b.createdAt || '').split('T')[0];
      if (!from && !to) return true;
      if (from && !to) return bDate >= from;
      if (!from && to) return bDate <= to;
      return bDate >= from && bDate <= to;
    });

    const totalBilledPrice = filtered.reduce((sum, b) => sum + Number(b.finalAmount || b.totalAmount || 0), 0);
    const totalBilledEl = document.getElementById('disp-total-billed-amount');
    const totalCountEl = document.getElementById('disp-total-billed-count');
    if (totalBilledEl) totalBilledEl.textContent = Utils.formatCurrency(totalBilledPrice);
    if (totalCountEl) totalCountEl.textContent = String(filtered.length);

    if (filtered.length === 0) {
      container.innerHTML = `<div style="text-align:center; padding:18px; color:#6B7280; font-size:12px;">No lab bills found between ${from} and ${to}.</div>`;
      return;
    }

    container.innerHTML = filtered.map(b => `
      <div class="past-bill-card">
        <div class="past-bill-head">
          <strong>${b.bookingId}</strong>
          <span class="past-bill-amt">${Utils.formatCurrency(b.finalAmount)}</span>
        </div>
        <div class="past-bill-meta">
          <span>${Utils.escapeHtml(b.patientName)} (+91 ${b.patientPhone})</span> •
          <span>${Utils.escapeHtml(b.referringDoctor || 'Self')}</span>
          <span style="float:right; font-size:10px; color:#6B7280;">${new Date(b.createdAt || b.date).toLocaleDateString('en-GB')}</span>
        </div>
        <div class="past-bill-actions-grid">
          <button type="button" class="btn-view-receipt-mini btn-mini-dark" onclick="TechnicianApp.openPastBillReceipt('${b.bookingId}')">
            View PDF
          </button>
          <button type="button" class="btn-view-receipt-mini btn-mini-print" onclick="TechnicianApp.openPastBillPrintReport('${b.bookingId}')">
            Print Report
          </button>
          <button type="button" class="btn-view-receipt-mini" onclick="TechnicianApp.sharePastBillWhatsApp('${b.bookingId}')">
            Share PDF
          </button>
        </div>
      </div>
    `).join('');
  },

  openPastBillReceipt(bookingId) {
    const all = JSON.parse(localStorage.getItem(this.LAB_BILLS_STORAGE_KEY) || '[]');
    const b = all.find(item => item.bookingId === bookingId);
    if (b) {
      this.lastGeneratedBooking = b;
      try {
        localStorage.setItem('selfcare_last_generated_receipt', JSON.stringify(b));
      } catch (e) {}
      this.openPdfPage(bookingId);
    }
  },

  async openPastBillPrintReport(bookingId) {
    const all = JSON.parse(localStorage.getItem(this.LAB_BILLS_STORAGE_KEY) || '[]');
    const b = all.find(item => item.bookingId === bookingId);
    if (b) {
      this.lastGeneratedBooking = b;
      await this.openPrintReportPopup(b);
    }
  },

  async sharePastBillWhatsApp(bookingId) {
    const all = JSON.parse(localStorage.getItem(this.LAB_BILLS_STORAGE_KEY) || '[]');
    const b = all.find(item => item.bookingId === bookingId);
    if (b) {
      this.lastGeneratedBooking = b;
      await this.shareInvoicePDFOnWhatsApp();
    }
  },

  openModal(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'flex';
  },

  closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
};

document.addEventListener('DOMContentLoaded', () => {
  TechnicianApp.init();
});

if (typeof window !== 'undefined') {
  window.TechnicianApp = TechnicianApp;
}
