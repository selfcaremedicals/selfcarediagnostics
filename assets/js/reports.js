/* file: assets/js/reports.js */
/**
 * Selfcare Diagnostics - Real Health Records Engine v8.3.0
 * - Instant 0ms Paint via token-scoped localStorage snapshot (Stale-While-Revalidate)
 * - Background live sync via single-call getReportsBootstrap (with backend CacheService)
 * - STRICT STAGE 5 & BRANDED REPORT ONLY filter
 */

const ReportsPage = {
  SNAPSHOT_KEY: 'scd_reports_snapshot_v1',
  SNAPSHOT_TTL_MS: 10 * 60 * 1000,

  patientsList: [],
  selectedPatientIndex: 0,
  sessionContext: { userId: '', mobile: '', email: '', user: null },
  _loading: false,

  isStaffSessionActive() {
    try {
      const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      if (params && params.get('customer') === '1') return false;
      if (typeof Auth !== 'undefined' && typeof Auth.isStaffSession === 'function') return Auth.isStaffSession();
      if (typeof App !== 'undefined' && typeof App.isStaffSessionActive === 'function') return App.isStaffSessionActive();
      return false;
    } catch (e) {
      return false;
    }
  },

  getTokenKey() {
    try {
      return (typeof Auth !== 'undefined' && typeof Auth.getSessionToken === 'function')
        ? String(Auth.getSessionToken() || '').trim()
        : String(localStorage.getItem('scd_session_token') || '').trim();
    } catch (e) {
      return '';
    }
  },

  saveSnapshot(patients) {
    try {
      const token = this.getTokenKey();
      if (!token || this.isStaffSessionActive() || !Array.isArray(patients) || patients.length === 0) return;
      localStorage.setItem(this.SNAPSHOT_KEY, JSON.stringify({
        token: token.slice(0, 16),
        ts: Date.now(),
        patients
      }));
    } catch (e) {}
  },

  loadSnapshot() {
    try {
      if (this.isStaffSessionActive()) return null;
      const token = this.getTokenKey();
      if (!token) return null;
      const raw = localStorage.getItem(this.SNAPSHOT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.token !== token.slice(0, 16)) {
        localStorage.removeItem(this.SNAPSHOT_KEY);
        return null;
      }
      if (Date.now() - Number(parsed.ts || 0) > this.SNAPSHOT_TTL_MS) return null;
      return Array.isArray(parsed.patients) ? parsed.patients : null;
    } catch (e) {
      return null;
    }
  },

  normalizeMobile(raw) {
    if (!raw) return '';
    const digits = String(raw).replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : '';
  },

  normalizeEmail(raw) {
    return String(raw || '').trim().toLowerCase();
  },

  unwrapResponse(res) {
    if (!res || typeof res !== 'object') return res;
    if (res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
      return { ...res, ...res.data };
    }
    return res;
  },

  extractArray(res, keys = []) {
    if (!res) return [];
    if (Array.isArray(res)) return res;
    if (typeof res === 'object') {
      const searchKeys = [...keys, 'bookings', 'records', 'rows', 'familyMembers', 'members', 'family', 'data'];
      for (const k of searchKeys) {
        if (Array.isArray(res[k])) return res[k];
      }
    }
    return [];
  },

  isActiveMembershipStatus(status) {
    if (!status) return false;
    const s = String(status).trim().toLowerCase();
    if (['success', 'error', 'regular', 'none', 'expired'].includes(s)) return false;
    return ['membership', 'vip', 'active', 'carepass', 'gold', 'platinum', 'subscribed', 'yes', 'true'].includes(s);
  },

  isExpiryValid(expiryRaw) {
    if (!expiryRaw) return true;
    const expMs = new Date(expiryRaw).getTime();
    if (isNaN(expMs)) return false;
    return expMs > Date.now();
  },

  getSupportWhatsAppNumber() {
    const raw = (typeof Config !== 'undefined' && (Config.SUPPORT_WHATSAPP || Config.WHATSAPP_NUMBER || Config.ADMIN_WHATSAPP)) || '917010174890';
    return String(raw).replace(/\D/g, '') || '917010174890';
  },

  safeEscape(str) {
    if (str === null || str === undefined) return '';
    if (typeof Utils !== 'undefined' && Utils.escapeHtml) return Utils.escapeHtml(str);
    return String(str).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
    }[m]));
  },

  inferDefaultSalutation(gender) {
    return String(gender || '').toLowerCase() === 'female' ? 'Ms.' : 'Mr.';
  },

  formatFullName(salutation, name, fallback = 'Account User') {
    const cleanName = String(name || '').trim();
    const cleanSal = String(salutation || '').trim();
    if (!cleanName) return fallback;
    if (!cleanSal || cleanName.toLowerCase().startsWith(cleanSal.toLowerCase())) return cleanName;
    return `${cleanSal} ${cleanName}`;
  },

  isVipPatient(patient) {
    if (!patient || this.isStaffSessionActive()) return false;
    if (!this.isExpiryValid(patient.expiryDate)) return false;
    if (patient.isVip === true) return true;
    return this.isActiveMembershipStatus(patient.membership);
  },

  isNonBrandedMarker(val) {
    const s = String(val || '').toLowerCase().trim();
    if (!s) return false;
    return (
      s.includes('no branded') || s.includes('non-branded') || s.includes('non branded') ||
      s.includes('nonbranded') || s.includes('unbranded') || s.includes('nobrand') || s.includes('no_brand')
    );
  },

  getBrandedReportUrl(record) {
    if (!record) return '';
    const explicitBranded = record.brandedReportUrl || record.branded_report_url || record.brandedPdfUrl || record.brandedUrl || '';
    if (explicitBranded && String(explicitBranded).trim() !== '' && !this.isNonBrandedMarker(explicitBranded)) {
      return String(explicitBranded).trim();
    }

    const nestedList = record.healthRecords || record.reportsList || record.reportFiles;
    if (Array.isArray(nestedList)) {
      const brandedEntry = nestedList.find(item => {
        if (!item) return false;
        const typeStr = String(item.reportType || item.brandType || item.type || item.label || item.name || '');
        const urlStr = String(item.url || item.reportUrl || item.pdfUrl || '');
        if (!urlStr || this.isNonBrandedMarker(typeStr) || this.isNonBrandedMarker(urlStr)) return false;
        return typeStr.toLowerCase().includes('branded') || urlStr.toLowerCase().includes('branded');
      });
      if (brandedEntry) return String(brandedEntry.url || brandedEntry.reportUrl || brandedEntry.pdfUrl || '').trim();
    }

    const typeFlag = String(record.reportType || record.brandType || record.pdfType || record.reportCategory || record.reportLabel || record.fileName || '');
    if (this.isNonBrandedMarker(typeFlag)) return '';

    const fallbackUrl = String(record.reportUrl || record.reportPdfUrl || record.pdfUrl || '').trim();
    if (!fallbackUrl || this.isNonBrandedMarker(fallbackUrl)) return '';
    return fallbackUrl;
  },

  isReportCertifiedReady(booking) {
    if (!booking) return false;
    const stage = Number(booking.currentStage || 0);
    const bStatus = String(booking.bookingStatus || '').toUpperCase();
    const rStatus = String(booking.reportStatus || '').toUpperCase();
    const brandedUrl = this.getBrandedReportUrl(booking);

    const isStageReady = (
      stage === 5 || bStatus === 'COMPLETED' || bStatus.includes('REPORT_READY') ||
      rStatus === 'REPORT READY' || rStatus.includes('READY') || Boolean(brandedUrl)
    );
    return isStageReady && Boolean(brandedUrl);
  },

  renderInstantPaint() {
    if (this.isStaffSessionActive()) return false;
    const snap = this.loadSnapshot();
    if (snap && snap.length > 0) {
      this.patientsList = snap;
      if (this.selectedPatientIndex >= snap.length) this.selectedPatientIndex = 0;
      this.renderPatientChips();
      this.evaluatePatientRecords();
      return true;
    }

    const memUser = (typeof Auth !== 'undefined' && typeof Auth.getUser === 'function') ? Auth.getUser() : null;
    if (memUser && typeof memUser === 'object') {
      const gender = memUser.gender || memUser.Gender || 'Not Specified';
      const salutation = memUser.salutation || memUser.Salutation || memUser.title || this.inferDefaultSalutation(gender);
      this.patientsList = [{
        id: 'self',
        userId: String(memUser.userId || memUser.UserID || '').trim(),
        mobile: this.normalizeMobile(memUser.mobile || memUser.Mobile || memUser.phone || ''),
        email: this.normalizeEmail(memUser.email || memUser.Email || ''),
        name: this.formatFullName(salutation, memUser.name || memUser.Name || '', 'Account User'),
        relation: 'Self',
        gender,
        membership: memUser.membership || 'Regular',
        expiryDate: memUser.membershipExpiry || null,
        isVip: this.isActiveMembershipStatus(memUser.membership),
        reports: []
      }];
      this.selectedPatientIndex = 0;
      this.renderPatientChips();
      this.evaluatePatientRecords();
      return true;
    }
    return false;
  },

  init() {
    this.renderInstantPaint();
    this.loadFromBackend().catch((err) => console.warn('[Reports] Background sync notice:', err));
  },

  async resolveBackendSession() {
    const ctx = { userId: '', mobile: '', email: '', user: null };
    if (this.isStaffSessionActive()) return ctx;

    const memSession = (typeof Auth !== 'undefined' && typeof Auth.getSession === 'function') ? Auth.getSession() : null;
    const memUser = (typeof Auth !== 'undefined' && typeof Auth.getUser === 'function') ? Auth.getUser() : null;
    if (memSession && memSession.authenticated && memUser) {
      ctx.user = memUser;
      ctx.userId = String(memUser.userId || memUser.UserID || memSession.activeId || '').trim();
      ctx.mobile = this.normalizeMobile(memUser.mobile || memUser.Mobile || memUser.phone || '');
      ctx.email = this.normalizeEmail(memUser.email || memUser.Email || '');
      return ctx;
    }
    return ctx;
  },

  async callApi(action, payload, fallbackMethod = null, allowCache = true) {
    if (typeof Api === 'undefined') return null;
    if (typeof Api.request === 'function') {
      const raw = await Api.request(action, payload, allowCache).catch(() => null);
      if (raw) return this.unwrapResponse(raw);
    }
    if (fallbackMethod && typeof Api[fallbackMethod] === 'function') {
      const raw = await Api[fallbackMethod](payload.mobile || payload.patientPhone || '').catch(() => null);
      if (raw) return this.unwrapResponse(raw);
    }
    return null;
  },

  buildPatientsFromPayload({ ctx, profObj, famList, memObj, bookingsList }) {
    const selfMobile = this.normalizeMobile(profObj.mobile || profObj.Mobile || ctx.mobile);
    const selfEmail = this.normalizeEmail(profObj.email || profObj.Email || ctx.email);
    const selfUserId = String(profObj.userId || profObj.UserID || ctx.userId || (selfMobile ? `SCD_${selfMobile}` : 'self')).trim();
    const selfGender = profObj.gender || profObj.Gender || 'Not Specified';
    const selfSalutation = profObj.salutation || profObj.Salutation || profObj.title || this.inferDefaultSalutation(selfGender);
    const rawSelfName = String(profObj.name || profObj.Name || profObj.fullName || '').trim();
    const selfDisplayName = this.formatFullName(selfSalutation, rawSelfName, 'Account User');

    const selfExpiry = memObj.expiryDate || memObj.ExpiryDate || memObj.primaryExpiry || profObj.membershipExpiry || null;
    const selfMembershipStatus = memObj.membership || memObj.membershipStatus || profObj.membership || 'Regular';
    const isSelfVip = !this.isStaffSessionActive() && (
      memObj.isPrimaryVip === true || memObj.isMember === true || this.isActiveMembershipStatus(selfMembershipStatus)
    ) && this.isExpiryValid(selfExpiry);

    if (typeof Auth !== 'undefined' && typeof Auth.setMemoryUser === 'function' && (rawSelfName || selfMobile)) {
      Auth.setMemoryUser({
        userId: selfUserId, salutation: selfSalutation, name: rawSelfName || selfDisplayName,
        mobile: selfMobile, email: selfEmail, gender: selfGender,
        membership: isSelfVip ? 'Membership' : 'Regular', membershipExpiry: selfExpiry
      });
    }

    const patients = [{
      id: 'self', userId: selfUserId, mobile: selfMobile, email: selfEmail,
      name: selfDisplayName, relation: 'Self', gender: selfGender,
      membership: isSelfVip ? 'Membership' : 'Regular', expiryDate: selfExpiry, isVip: isSelfVip, reports: []
    }];

    const coveredIds = Array.isArray(memObj.paidFamilyMemberIds || memObj.coveredMembers)
      ? (memObj.paidFamilyMemberIds || memObj.coveredMembers) : [];

    (famList || []).forEach((fm, idx) => {
      if (!fm || typeof fm !== 'object') return;
      const fmNameRaw = String(fm.name || fm.Name || fm.fullName || '').trim();
      if (!fmNameRaw) return;
      const fmGender = fm.gender || fm.Gender || 'Not Specified';
      const fmSalutation = fm.salutation || fm.Salutation || fm.title || this.inferDefaultSalutation(fmGender);
      const fmId = String(fm.id || fm.memberId || fm.MemberID || `fam_${idx}`).trim();
      const fmMobile = this.normalizeMobile(fm.mobile || fm.Mobile || fm.phone || '');
      const fmEmail = this.normalizeEmail(fm.email || fm.Email || '');
      const fmMem = fm.membership || fm.Membership || 'Regular';
      const fmExp = fm.expiryDate || fm.MembershipExpiry || null;
      const isCovered = coveredIds.some(c => {
        if (typeof c === 'string') return c === fmId || c.toLowerCase() === fmNameRaw.toLowerCase();
        if (c && typeof c === 'object') return (c.id || c.memberId || c.MemberID) === fmId;
        return false;
      });
      const isFamVip = !this.isStaffSessionActive() && (isCovered || this.isActiveMembershipStatus(fmMem)) && this.isExpiryValid(fmExp);

      patients.push({
        id: fmId, userId: String(fm.userId || fm.UserID || '').trim(),
        mobile: fmMobile, email: fmEmail,
        name: this.formatFullName(fmSalutation, fmNameRaw, 'Member'),
        relation: fm.relation || fm.Relation || fm.relationship || 'Family',
        gender: fmGender, membership: isFamVip ? 'Membership' : fmMem, expiryDate: fmExp, isVip: isFamVip, reports: []
      });
    });

    const uniqueBookings = new Map();
    (bookingsList || []).forEach(b => {
      if (!b || !b.bookingId) return;
      uniqueBookings.set(b.bookingId, { ...(uniqueBookings.get(b.bookingId) || {}), ...b });
    });

    uniqueBookings.forEach(booking => {
      if (!this.isReportCertifiedReady(booking)) return;
      const brandedUrl = this.getBrandedReportUrl(booking);
      if (!brandedUrl) return;

      const bPatientId = String(booking.patientId || booking.memberId || '').trim().toLowerCase();
      const bMobile = this.normalizeMobile(booking.patientMobile || booking.mobile || booking.phone || '');
      const bEmail = this.normalizeEmail(booking.patientEmail || booking.email || '');
      const bName = String(booking.patientName || '').trim().toLowerCase();

      const target = patients.find(p => {
        if (p.id === 'self' && (bPatientId === 'self' || bPatientId === 'patient_self' || (p.userId && bPatientId === p.userId.toLowerCase()))) return true;
        if (bPatientId && String(p.id).toLowerCase() === bPatientId) return true;
        if (bMobile && p.mobile && p.mobile === bMobile) return true;
        if (bEmail && p.email && p.email === bEmail) return true;
        if (bName && p.name.toLowerCase().includes(bName)) return true;
        return false;
      }) || patients[0];

      let itemsList = booking.items;
      if (typeof itemsList === 'string') {
        try { itemsList = JSON.parse(itemsList); } catch (e) { itemsList = []; }
      }
      const reportTitle = (Array.isArray(itemsList) && itemsList.length > 0)
        ? itemsList.map(i => i.name || i.TestName || i.PackageName).filter(Boolean).join(' + ')
        : (booking.testName || booking.packageName || 'Diagnostic Health Checkup');

      target.reports.push({
        id: `REP_${booking.bookingId}`,
        bookingId: booking.bookingId,
        patientName: target.name,
        title: reportTitle,
        date: booking.collectionDate || booking.date || 'Certified Checkup',
        timestamp: booking.timestamp || new Date(booking.collectionDate || Date.now()).getTime() || 0,
        reportUrl: brandedUrl,
        reportType: 'Branded Report',
        doctor: booking.doctor || 'Chief Pathologist (NABL)',
        parameters: Array.isArray(booking.parameters) ? booking.parameters : []
      });
    });

    patients.forEach(p => p.reports.sort((a, b) => b.timestamp - a.timestamp));
    return patients;
  },

  async loadFromBackend() {
    if (this._loading || this.isStaffSessionActive() || !navigator.onLine || typeof Api === 'undefined') return;
    this._loading = true;

    try {
      const ctx = await this.resolveBackendSession();
      this.sessionContext = ctx;

      const queryPayload = {
        userId: ctx.userId || (ctx.mobile ? `SCD_${ctx.mobile}` : ''),
        primaryUserId: ctx.userId || (ctx.mobile ? `SCD_${ctx.mobile}` : ''),
        mobile: ctx.mobile,
        primaryMobile: ctx.mobile,
        patientPhone: ctx.mobile,
        email: ctx.email
      };

      const bootRaw = await this.callApi('getReportsBootstrap', queryPayload, null, true);
      if (!bootRaw) return;

      const profObj = (bootRaw.profile && typeof bootRaw.profile === 'object') ? bootRaw.profile : (bootRaw.user || ctx.user || {});
      const famList = this.extractArray(bootRaw, ['familyMembers', 'members', 'family']);
      const memObj = (bootRaw.membership && typeof bootRaw.membership === 'object') ? bootRaw.membership : {};
      const bookingsList = this.extractArray(bootRaw, ['bookings', 'records']);

      this.patientsList = this.buildPatientsFromPayload({ ctx, profObj, famList, memObj, bookingsList });
      this.saveSnapshot(this.patientsList);

      if (this.selectedPatientIndex >= this.patientsList.length) this.selectedPatientIndex = 0;
      this.renderPatientChips();
      this.evaluatePatientRecords();
    } finally {
      this._loading = false;
    }
  },

  renderPatientChips() {
    const container = document.getElementById('patient-chips-list');
    if (!container) return;
    if (!this.patientsList.length) { container.innerHTML = ''; return; }

    container.innerHTML = this.patientsList.map((p, idx) => {
      const cleanInitialSource = String(p.name || 'P').replace(/^(Mr\.|Ms\.|Mrs\.|Master|Baby|Dr\.)\s*/i, '');
      const initial = (cleanInitialSource || p.name || 'P').charAt(0).toUpperCase();
      const hasVipCrown = this.isVipPatient(p);
      const reportCount = (p.reports || []).length;

      return `
        <div class="patient-chip ${idx === this.selectedPatientIndex ? 'active' : ''}" onclick="ReportsPage.selectPatient(${idx})">
          <div class="chip-avatar" style="position: relative;">
            ${initial}
            ${hasVipCrown ? '<span style="position:absolute; top:-7px; right:-7px; font-size:12px;">👑</span>' : ''}
          </div>
          <div class="chip-info">
            <span class="chip-name">
              ${this.safeEscape(p.name)}
              ${reportCount > 0 ? `<span style="margin-left:4px; font-size:9px; padding:1px 5px; border-radius:99px; background:${idx === this.selectedPatientIndex ? 'rgba(255,255,255,0.25)' : '#D1FAE5'}; color:${idx === this.selectedPatientIndex ? '#FFF' : '#065F46'};">${reportCount}</span>` : ''}
            </span>
            <span class="chip-relation">${hasVipCrown ? '⭐ VIP Member' : this.safeEscape(p.relation)}</span>
          </div>
        </div>
      `;
    }).join('');
  },

  selectPatient(index) {
    this.selectedPatientIndex = index;
    this.renderPatientChips();
    this.evaluatePatientRecords();
  },

  evaluatePatientRecords() {
    const patient = this.patientsList[this.selectedPatientIndex];
    const recordsView = document.getElementById('patient-records-view');
    const emptyState = document.getElementById('patient-empty-state');

    if (!patient || !patient.reports || patient.reports.length === 0) {
      if (recordsView) recordsView.style.display = 'none';
      if (emptyState) {
        emptyState.style.display = 'flex';
        const titleEl = document.getElementById('empty-state-title');
        const descEl = document.getElementById('empty-state-desc');
        if (titleEl) titleEl.textContent = `No Branded Reports Ready for ${patient ? patient.name : 'Patient'}`;
        if (descEl) {
          descEl.textContent = `Once your booking for ${patient ? patient.name : 'this member'} reaches "Report Ready" and the official branded PDF is uploaded, Download Report will appear here automatically.`;
        }
      }
      return;
    }

    if (emptyState) emptyState.style.display = 'none';
    if (recordsView) recordsView.style.display = 'block';

    const reports = patient.reports;
    const latestReport = reports[0];
    const previousReport = reports.length > 1 ? reports[1] : null;
    this.renderReportsHistory(patient);

    const comparisonSection = document.getElementById('comparison-section');
    const bannerBox = document.getElementById('trend-highlight-banner');
    const overallBadge = document.getElementById('overall-trend-badge');
    const paramsContainer = document.getElementById('comparison-parameters-container');
    const hasRealParams = latestReport.parameters && latestReport.parameters.length > 0;

    if (previousReport && comparisonSection && hasRealParams && previousReport.parameters && previousReport.parameters.length > 0) {
      comparisonSection.style.display = 'block';
      document.getElementById('patient-comparison-title').textContent = `${patient.name}'s Health Progress`;
      document.getElementById('comparison-date-range').textContent = `Comparing: ${previousReport.date} vs ${latestReport.date}`;
      this.renderComparisonUI(patient.name, this.compareTwoReports(previousReport, latestReport), bannerBox, overallBadge, paramsContainer);
    } else if (comparisonSection) {
      document.getElementById('patient-comparison-title').textContent = `${patient.name}'s Latest Checkup`;
      document.getElementById('comparison-date-range').textContent = `Certified on ${latestReport.date}`;
      if (overallBadge) overallBadge.textContent = 'Branded Verified';
      if (bannerBox) {
        bannerBox.className = 'trend-alert-banner stable';
        bannerBox.style.display = 'flex';
        bannerBox.innerHTML = `<div class="banner-icon">📄</div><div class="banner-content"><strong>Official Branded Report Ready for ${this.safeEscape(patient.name)}</strong><p>Tap "Download Report" above to open and download your certified PDF via PDF viewer.</p></div>`;
      }
      if (paramsContainer) {
        paramsContainer.innerHTML = hasRealParams
          ? latestReport.parameters.map(p => `<div class="comp-param-card"><div class="param-title-row"><strong>${this.safeEscape(p.name)}</strong><span class="ref-val">Ref: ${this.safeEscape(p.range || 'Standard')} ${this.safeEscape(p.unit || '')}</span></div><div class="values-compare-flex"><div class="val-col"><span>Observed Value</span><strong style="color: ${p.status === 'high' ? '#DC2626' : '#047857'};">${this.safeEscape(p.value)} ${this.safeEscape(p.unit || '')}</strong></div><span class="param-badge ${this.safeEscape(p.status || 'normal')}">${this.safeEscape((p.status || 'NORMAL').toUpperCase())}</span></div></div>`).join('')
          : `<div style="padding:12px; text-align:center; background:#F4FAF8; border:1px dashed #A7F3D0; border-radius:12px; font-size:11.5px; color:#4A665E;">Full clinical parameter breakdown is available inside your downloaded Branded PDF report.</div>`;
      }
    }

    this.renderLifestyleAdvisory(patient, latestReport);
  },

  compareTwoReports(prevReport, latestReport) {
    const prevParams = prevReport.parameters || [];
    const latestParams = latestReport.parameters || [];
    const comparisons = [];
    let hasImprovement = false;
    let hasElevation = false;

    latestParams.forEach(latestP => {
      const matchPrev = prevParams.find(p => p.name.trim().toLowerCase() === latestP.name.trim().toLowerCase());
      if (matchPrev) {
        const valPrev = parseFloat(matchPrev.value);
        const valLatest = parseFloat(latestP.value);
        if (!isNaN(valPrev) && !isNaN(valLatest)) {
          const delta = (valLatest - valPrev).toFixed(1);
          const isReduced = delta < 0;
          const isIncreased = delta > 0;
          const n = latestP.name.toLowerCase();
          const isFavorableReduction = isReduced && (n.includes('hba1c') || n.includes('glucose') || n.includes('sugar') || n.includes('cholesterol'));
          const isFavorableIncrease = isIncreased && n.includes('hemoglobin');
          if (isFavorableReduction || isFavorableIncrease) hasImprovement = true;
          else if (isIncreased && (n.includes('hba1c') || n.includes('sugar'))) hasElevation = true;
          comparisons.push({ name: latestP.name, unit: latestP.unit || '', range: latestP.range || '', prevVal: valPrev, latestVal: valLatest, delta: Math.abs(delta), isReduced, isFavorable: isFavorableReduction || isFavorableIncrease });
        }
      }
    });
    return { items: comparisons, hasImprovement, hasElevation };
  },

  renderComparisonUI(patientName, comparisonResults, bannerBox, overallBadge, paramsContainer) {
    const { items, hasImprovement, hasElevation } = comparisonResults;
    if (!paramsContainer) return;
    if (items.length === 0) {
      if (bannerBox) bannerBox.style.display = 'none';
      paramsContainer.innerHTML = `<p style="font-size:11px; color:#4A665E; padding:8px;">Different panels booked across visits. View individual branded PDFs for full details.</p>`;
      return;
    }
    if (bannerBox) bannerBox.style.display = 'flex';
    if (hasImprovement) {
      if (overallBadge) overallBadge.textContent = '🌟 Improved';
      const topImproved = items.find(i => i.isFavorable);
      const paramText = topImproved ? `${topImproved.name} reduced from ${topImproved.prevVal}${topImproved.unit} to ${topImproved.latestVal}${topImproved.unit}` : 'Key vitals improved';
      bannerBox.className = 'trend-alert-banner improved';
      bannerBox.innerHTML = `<div class="banner-icon">🎉</div><div class="banner-content"><strong>Well done, ${this.safeEscape(patientName)}! Your ${this.safeEscape(paramText)}!</strong><p>Positive control compared to your previous checkup.</p></div>`;
    } else if (hasElevation) {
      if (overallBadge) overallBadge.textContent = '⚠️ Attention';
      bannerBox.className = 'trend-alert-banner alert';
      bannerBox.innerHTML = `<div class="banner-icon">⚠️</div><div class="banner-content"><strong>Parameter values elevated since previous test.</strong><p>Consider consulting a specialist for medical guidance.</p></div>`;
    } else {
      if (overallBadge) overallBadge.textContent = '✓ Stable';
      bannerBox.className = 'trend-alert-banner stable';
      bannerBox.innerHTML = `<div class="banner-icon">👍</div><div class="banner-content"><strong>Parameters Stable & Maintained.</strong><p>Observed markers remain steady.</p></div>`;
    }
    paramsContainer.innerHTML = items.map(p => `
      <div class="comp-param-card">
        <div class="param-title-row"><strong>${this.safeEscape(p.name)}</strong><span class="ref-val">Ref: ${this.safeEscape(p.range)} ${this.safeEscape(p.unit)}</span></div>
        <div class="values-compare-flex">
          <div class="val-col"><span>Previous</span><strong>${p.prevVal} ${this.safeEscape(p.unit)}</strong></div>
          <div class="trend-arrow-box"><span class="trend-delta-pill ${p.isFavorable ? 'reduced-good' : 'increased-bad'}">${p.isReduced ? '↓ -' : '↑ +'}${p.delta} ${this.safeEscape(p.unit)}</span></div>
          <div class="val-col" style="text-align: right;"><span>Latest</span><strong style="color: ${p.isFavorable ? '#047857' : '#DC2626'};">${p.latestVal} ${this.safeEscape(p.unit)}</strong></div>
        </div>
      </div>
    `).join('');
  },

  renderLifestyleAdvisory(patient, report) {
    const eatList = document.getElementById('foods-to-eat-list');
    const avoidList = document.getElementById('foods-to-avoid-list');
    const exerciseText = document.getElementById('exercise-plan-text');
    const docText = document.getElementById('doc-referral-text');
    const docBadge = document.getElementById('doc-specialist-badge');
    if (!eatList || !avoidList) return;

    const params = report.parameters || [];
    const isDiabeticRisk = params.some(p => (p.name.toLowerCase().includes('hba1c') && parseFloat(p.value) >= 6.0) || (p.name.toLowerCase().includes('sugar') && parseFloat(p.value) > 100) || (p.name.toLowerCase().includes('glucose') && parseFloat(p.value) > 100));
    const isLipidRisk = params.some(p => (p.name.toLowerCase().includes('cholesterol') && parseFloat(p.value) >= 195) || (p.name.toLowerCase().includes('triglyceride') && parseFloat(p.value) > 150));
    const isThyroidIssue = params.some(p => p.name.toLowerCase().includes('tsh') && (parseFloat(p.value) > 4.5 || parseFloat(p.value) < 0.4));

    if (isDiabeticRisk) {
      eatList.innerHTML = `<li>• Whole millets: Thinai, Samai, Ragi</li><li>• Methi leaves & Bitter gourd</li><li>• Boiled sundal & sprouted moong</li><li>• Guava & green apples</li>`;
      avoidList.innerHTML = `<li>• White rice, maida & white bread</li><li>• Refined sugar & sweets</li><li>• Deep fried snacks</li><li>• High-GI fruits (mango, sapota)</li>`;
      if (exerciseText) exerciseText.textContent = '30–45 minutes of daily brisk walking combined with light Surya Namaskar.';
      if (docText) docText.textContent = 'Diabetologist / Consultant Physician';
      if (docBadge) docBadge.textContent = 'Diabetology';
    } else if (isLipidRisk) {
      eatList.innerHTML = `<li>• Oats, chia & flax seeds</li><li>• Unsalted almonds & walnuts</li><li>• Garlic & curry leaf infusions</li><li>• Cold-pressed oils (limited)</li>`;
      avoidList.innerHTML = `<li>• Trans fats & palm oil</li><li>• Deep fried & red meat</li><li>• Full-fat dairy creams</li><li>• Processed packaged chips</li>`;
      if (exerciseText) exerciseText.textContent = 'Moderate cardio 5 days a week for 30 minutes to improve HDL.';
      if (docText) docText.textContent = 'Cardiologist / General Medicine';
      if (docBadge) docBadge.textContent = 'Cardiology';
    } else if (isThyroidIssue) {
      eatList.innerHTML = `<li>• Pumpkin seeds, sunflower seeds, eggs</li><li>• Cooked carrots & cucumbers</li><li>• Regular meal timing</li>`;
      avoidList.innerHTML = `<li>• Raw cabbage & raw cauliflower</li><li>• Excess soy & refined sugar</li><li>• Late-night heavy meals</li>`;
      if (exerciseText) exerciseText.textContent = 'Daily 30 minutes of low-impact walking and thyroid-friendly yoga.';
      if (docText) docText.textContent = 'Endocrinologist / General Physician';
      if (docBadge) docBadge.textContent = 'Endocrinology';
    } else {
      eatList.innerHTML = `<li>• Seasonal salads, lentils & home-cooked veggies</li><li>• 2.5–3L clean water daily</li><li>• Whole grains & homemade curd</li>`;
      avoidList.innerHTML = `<li>• Carbonated soft drinks</li><li>• Ultra-processed instant snacks</li><li>• Excess salt & midnight meals</li>`;
      if (exerciseText) exerciseText.textContent = 'Aim for 8,000–10,000 daily steps with 7–8 hours of restful sleep.';
      if (docText) docText.textContent = 'General Medicine Physician';
      if (docBadge) docBadge.textContent = 'General Medicine';
    }
  },

  renderReportsHistory(patient) {
    const container = document.getElementById('reports-list-container');
    if (!container) return;
    container.innerHTML = (patient.reports || []).map(r => `
      <div class="report-card">
        <div class="report-card-top">
          <div>
            <h5>${this.safeEscape(r.title)}</h5>
            <span class="report-meta-line">👤 ${this.safeEscape(patient.name)} • 📅 ${this.safeEscape(r.date)} • ID: ${this.safeEscape(r.bookingId)}</span>
          </div>
          <span class="nabl-badge-3d">✓ Branded Report</span>
        </div>
        <div class="report-actions-row">
          <button type="button" class="btn-view" onclick="ReportsPage.openModal('${this.safeEscape(r.id)}')">👁️ View Summary</button>
          <button type="button" class="btn-pdf" onclick="ReportsPage.downloadPdf('${this.safeEscape(r.title)}', '${this.safeEscape(r.bookingId)}', '${this.safeEscape(r.reportUrl)}', '${this.safeEscape(patient.name)}')">📥 Download Report</button>
        </div>
      </div>
    `).join('');
  },

  openModal(reportId) {
    const patient = this.patientsList[this.selectedPatientIndex];
    const report = (patient && patient.reports || []).find(r => r.id === reportId);
    if (!report) return;

    document.getElementById('modal-report-title').textContent = report.title;
    document.getElementById('modal-report-meta').textContent = `Date: ${report.date} • ID: ${report.bookingId} • ${patient.name}`;

    const tbody = document.getElementById('modal-params-tbody');
    const params = report.parameters || [];
    if (tbody) {
      tbody.innerHTML = params.length === 0
        ? `<tr><td colspan="4" style="text-align:center; padding:18px; color:#4A665E; font-size:12px;">Verified by ${this.safeEscape(report.doctor)}. Tap Download Report below to view your official Branded PDF.</td></tr>`
        : params.map(p => `<tr><td><strong>${this.safeEscape(p.name)}</strong></td><td><strong>${this.safeEscape(p.value)}</strong> <small>${this.safeEscape(p.unit || '')}</small></td><td><small>${this.safeEscape(p.range || 'Standard')} ${this.safeEscape(p.unit || '')}</small></td><td><span class="param-badge ${this.safeEscape(p.status || 'normal')}">${this.safeEscape((p.status || 'NORMAL').toUpperCase())}</span></td></tr>`).join('');
    }

    const pdfBtn = document.getElementById('modal-download-pdf-btn');
    if (pdfBtn) pdfBtn.onclick = () => this.downloadPdf(report.title, report.bookingId, report.reportUrl, patient.name);

    const waBtn = document.getElementById('modal-whatsapp-share-btn');
    if (waBtn) {
      waBtn.onclick = () => {
        const waNumber = this.getSupportWhatsAppNumber();
        const text = `Hello Doctor, sharing my verified branded diagnostic report for *${report.title}* from Selfcare Diagnostics (Patient: ${patient.name}, Booking ID: ${report.bookingId}).`;
        window.location.href = `https://wa.me/${waNumber}?text=${encodeURIComponent(text)}`;
      };
    }

    const modal = document.getElementById('report-view-modal');
    if (modal) modal.style.display = 'flex';
  },

  downloadPdf(title, bookingId, reportUrl = '', patientName = '') {
    if (!reportUrl || this.isNonBrandedMarker(reportUrl)) {
      if (typeof Utils !== 'undefined' && Utils.showToast) Utils.showToast('Branded report PDF is still being finalized.', 'warning');
      return;
    }
    const params = new URLSearchParams({ bookingId: bookingId || '', url: reportUrl, title: title || 'Lab Report', patient: patientName || '', type: 'branded' });
    if (typeof Utils !== 'undefined' && Utils.showToast) Utils.showToast(`Opening Branded Report for ${bookingId}...`, 'success');
    window.location.href = `pdf.html?${params.toString()}`;
  },

  closeModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.style.display = 'none';
  }
};

document.addEventListener('DOMContentLoaded', () => ReportsPage.init());

if (typeof window !== 'undefined') window.ReportsPage = ReportsPage;
if (typeof module !== 'undefined' && module.exports) module.exports = ReportsPage;
