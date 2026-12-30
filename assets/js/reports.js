/* file: assets/js/reports.js */
/**
 * Selfcare Diagnostics - Real Health Records Engine v7.0.2
 * Features:
 * 1. STRICT STAGE 5 FILTER: Reports show ONLY when status is Report Ready / Completed.
 * 2. STRICT BRANDED REPORT ONLY: Filters out "no branded" / "non-branded" / "unbranded" reports.
 *    Only Branded Report URL is shown and downloadable.
 * 3. Direct pdf.html Redirection: Clicking "Download Report" opens pdf.html with booking & report params.
 * 4. Booking Page Sync: Reads real bookings & health records for self + family members.
 */

const ReportsPage = {
  patientsList: [],
  selectedPatientIndex: 0,

  isActiveMembershipStatus(status) {
    if (!status) return false;
    const s = String(status).trim().toLowerCase();
    if (s === 'success' || s === 'error' || s === 'regular' || s === 'none') return false;
    return ['membership', 'vip', 'active', 'carepass', 'gold', 'platinum', 'subscribed', 'yes', 'true'].includes(s);
  },

  async init() {
    try {
      this.loadRealProfilesAndReports();
      this.renderPatientChips();
      this.evaluatePatientRecords();
      await this.syncLiveCloudReports();
    } catch (err) {
      console.error('[Reports] Init error:', err);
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

  isVipPatient(patient) {
    if (!patient) return false;
    if (typeof App !== 'undefined' && App.isVipActive) {
      return App.isVipActive(patient);
    }
    if (patient.isVip) return true;
    if (this.isActiveMembershipStatus(patient.membership)) {
      return !patient.expiryDate || new Date(patient.expiryDate) > new Date();
    }
    return false;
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

  getBrandedReportUrl(record) {
    if (!record) return '';

    const explicitBranded =
      record.brandedReportUrl ||
      record.branded_report_url ||
      record.brandedPdfUrl ||
      record.brandedUrl ||
      '';

    if (explicitBranded && String(explicitBranded).trim() !== '' && !this.isNonBrandedMarker(explicitBranded)) {
      return String(explicitBranded).trim();
    }

    const nestedList = record.healthRecords || record.reportsList || record.reportFiles;
    if (Array.isArray(nestedList)) {
      const brandedEntry = nestedList.find(item => {
        if (!item) return false;
        const typeStr = String(item.reportType || item.brandType || item.type || item.label || item.name || '');
        const urlStr = String(item.url || item.reportUrl || item.pdfUrl || '');
        if (!urlStr) return false;
        if (this.isNonBrandedMarker(typeStr) || this.isNonBrandedMarker(urlStr)) return false;
        return typeStr.toLowerCase().includes('branded') || urlStr.toLowerCase().includes('branded');
      });
      if (brandedEntry) {
        return String(brandedEntry.url || brandedEntry.reportUrl || brandedEntry.pdfUrl || '').trim();
      }
    }

    const typeFlag = String(
      record.reportType ||
      record.brandType ||
      record.pdfType ||
      record.reportCategory ||
      record.reportLabel ||
      record.fileName ||
      ''
    );

    if (this.isNonBrandedMarker(typeFlag)) {
      return '';
    }

    const fallbackUrl = String(record.reportUrl || record.reportPdfUrl || record.pdfUrl || '').trim();
    if (!fallbackUrl || this.isNonBrandedMarker(fallbackUrl)) {
      return '';
    }

    return fallbackUrl;
  },

  isReportCertifiedReady(booking) {
    if (!booking) return false;

    const stage = Number(booking.currentStage || 0);
    const bStatus = String(booking.bookingStatus || '').toUpperCase();
    const rStatus = String(booking.reportStatus || '').toUpperCase();
    const brandedUrl = this.getBrandedReportUrl(booking);

    const isStageReady = (
      stage === 5 ||
      bStatus === 'COMPLETED' ||
      bStatus.includes('REPORT_READY') ||
      rStatus === 'REPORT READY' ||
      rStatus.includes('READY') ||
      Boolean(brandedUrl)
    );

    return isStageReady && Boolean(brandedUrl);
  },

  loadRealProfilesAndReports() {
    let selfName = 'Customer (Self)';
    let selfGender = 'Not Specified';
    let currentMobile = '';
    let selfMembership = 'Regular';
    let selfExpiry = null;

    const storedUser = (typeof Auth !== 'undefined' && Auth.getUser && Auth.getUser()) || null;
    if (storedUser) {
      if (storedUser.name) selfName = storedUser.name;
      if (storedUser.gender) selfGender = storedUser.gender;
      currentMobile = storedUser.mobile || storedUser.phone || '';
      selfMembership = storedUser.membership || 'Regular';
      selfExpiry = storedUser.vipExpiry || storedUser.membershipExpiry || null;
    }

    if (!currentMobile) {
      currentMobile = localStorage.getItem('selfcare_active_user') || '';
    }
    const cleanMobile = String(currentMobile || '').replace(/\D/g, '').slice(-10);

    if (!storedUser || !storedUser.name) {
      const profileKeys = [
        cleanMobile ? `selfcare_profile_${cleanMobile}` : null,
        'selfcare_customer_profile',
        'selfcare_permanent_user'
      ].filter(Boolean);

      for (const k of profileKeys) {
        try {
          const p = localStorage.getItem(k);
          if (!p) continue;
          const parsed = JSON.parse(p);
          if (parsed && typeof parsed === 'object') {
            if (parsed.name || parsed.FullName) selfName = parsed.name || parsed.FullName;
            if (parsed.gender || parsed.Gender) selfGender = parsed.gender || parsed.Gender;
            if (parsed.membership || parsed.Membership) selfMembership = parsed.membership || parsed.Membership;
            if (parsed.vipExpiry || parsed.membershipExpiry) selfExpiry = parsed.vipExpiry || parsed.membershipExpiry;
            if (selfName && selfName !== 'Customer (Self)') break;
          }
        } catch (e) {}
      }
    }

    let isPrimaryVip = false;
    if (typeof App !== 'undefined' && App.isVipActive) {
      isPrimaryVip = App.isVipActive();
    } else {
      const isFlag = localStorage.getItem('selfcare_is_vip_member') === 'true';
      const rawMem = cleanMobile
        ? (localStorage.getItem(`selfcare_membership_${cleanMobile}`) || localStorage.getItem('selfcare_membership'))
        : localStorage.getItem('selfcare_membership');
      if (rawMem) {
        try {
          const m = JSON.parse(rawMem);
          const status = m && (m.status || m.membership || m.Membership);
          const expStr = m && (m.expiryDate || m.vipExpiry || m.primaryExpiry || '');
          isPrimaryVip = Boolean(m && (m.isPrimaryVip === true || m.isMember === true || this.isActiveMembershipStatus(status)) && (!expStr || new Date(expStr) > new Date()));
          if (expStr) selfExpiry = expStr;
        } catch (e) {}
      } else {
        isPrimaryVip = isFlag || this.isActiveMembershipStatus(selfMembership);
      }
    }

    const realPatients = [
      {
        id: 'self',
        name: selfName,
        relation: 'Self',
        gender: selfGender,
        membership: isPrimaryVip ? 'Membership' : 'Regular',
        expiryDate: selfExpiry,
        isVip: isPrimaryVip,
        reports: []
      }
    ];

    try {
      let famStored = cleanMobile ? localStorage.getItem(`selfcare_family_${cleanMobile}`) : null;
      if (!famStored) famStored = localStorage.getItem('selfcare_family_members');

      if (famStored) {
        const famList = JSON.parse(famStored);
        if (Array.isArray(famList)) {
          famList.forEach((fm, idx) => {
            if (fm && fm.name) {
              const fmMem = fm.membership || fm.Membership;
              const fmExp = fm.expiryDate || fm.MembershipExpiry || null;
              const isFamVip = this.isActiveMembershipStatus(fmMem) && (!fmExp || new Date(fmExp) > new Date());
              realPatients.push({
                id: fm.id || `fam_${idx}`,
                name: fm.name,
                relation: fm.relation || 'Family',
                gender: fm.gender || 'Not Specified',
                membership: fmMem || 'Regular',
                expiryDate: fmExp,
                isVip: Boolean(isFamVip),
                reports: []
              });
            }
          });
        }
      }
    } catch (e) {}

    let allStoredBookings = [];
    const storageKeys = [
      cleanMobile ? `selfcare_bookings_${cleanMobile}` : null,
      'selfcare_bookings_db',
      'selfcare_recent_bookings',
      'selfcare_all_bookings',
      'selfcare_health_records'
    ].filter(Boolean);

    storageKeys.forEach(key => {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          allStoredBookings = allStoredBookings.concat(parsed);
        }
      } catch (e) {}
    });

    const uniqueBookingsMap = new Map();
    allStoredBookings.forEach(item => {
      if (!item || !item.bookingId) return;
      const existing = uniqueBookingsMap.get(item.bookingId);
      if (!existing) {
        uniqueBookingsMap.set(item.bookingId, item);
      } else {
        const existingBranded = this.getBrandedReportUrl(existing);
        const currentBranded = this.getBrandedReportUrl(item);
        if (!existingBranded && currentBranded) {
          uniqueBookingsMap.set(item.bookingId, { ...existing, ...item });
        } else {
          uniqueBookingsMap.set(item.bookingId, { ...item, ...existing });
        }
      }
    });

    const uniqueBookings = Array.from(uniqueBookingsMap.values());

    uniqueBookings.forEach(booking => {
      if (!this.isReportCertifiedReady(booking)) return;

      const brandedUrl = this.getBrandedReportUrl(booking);
      if (!brandedUrl) return;

      const pName = (booking.patientName || selfName).trim().toLowerCase();
      const pId = String(booking.patientId || '').trim().toLowerCase();
      const isSelf = pId === 'self' || pId === 'patient_self' || pName.includes('self');

      let targetPatient = realPatients.find(p => {
        const targetId = String(p.id).toLowerCase();
        const targetName = p.name.trim().toLowerCase();
        return (pId && targetId === pId) || (targetName === pName) || (isSelf && targetId === 'self');
      });

      if (!targetPatient && pName !== 'customer (self)') {
        targetPatient = {
          id: pId || `patient_${pName.replace(/\s+/g, '_')}`,
          name: booking.patientName || 'Member',
          relation: booking.relation || 'Member',
          gender: booking.gender || 'Not Specified',
          membership: 'Regular',
          isVip: false,
          reports: []
        };
        realPatients.push(targetPatient);
      }

      if (targetPatient) {
        let itemsList = booking.items;
        if (typeof itemsList === 'string') {
          try { itemsList = JSON.parse(itemsList); } catch (e) { itemsList = []; }
        }

        const reportTitle = (Array.isArray(itemsList) && itemsList.length > 0)
          ? itemsList.map(i => i.name || i.TestName || i.PackageName).join(' + ')
          : (booking.testName || booking.packageName || 'Diagnostic Health Checkup');

        const parameters = Array.isArray(booking.parameters) ? booking.parameters : [];

        targetPatient.reports.push({
          id: `REP_${booking.bookingId}`,
          bookingId: booking.bookingId,
          patientName: targetPatient.name,
          title: reportTitle,
          date: booking.collectionDate || booking.date || 'Certified Checkup',
          timestamp: booking.timestamp || new Date(booking.collectionDate || Date.now()).getTime(),
          reportUrl: brandedUrl,
          reportType: 'Branded Report',
          doctor: booking.doctor || 'Chief Pathologist (NABL)',
          parameters: parameters
        });
      }
    });

    realPatients.forEach(p => {
      p.reports.sort((a, b) => b.timestamp - a.timestamp);
    });

    this.patientsList = realPatients;
  },

  async syncLiveCloudReports() {
    if (!navigator.onLine || typeof Api === 'undefined') return;
    const user = (typeof Auth !== 'undefined' && Auth.getUser) ? Auth.getUser() : null;
    const mobile = user ? (user.mobile || user.phone) : (localStorage.getItem('selfcare_active_user') || null);
    if (!mobile) return;

    try {
      let liveBookings = null;
      if (typeof Api.getBookingsByPatient === 'function') {
        liveBookings = await Api.getBookingsByPatient(mobile);
      } else if (typeof Api.request === 'function') {
        liveBookings = await Api.request('getBookingsByPatient', { patientPhone: mobile }, false);
      }

      if (Array.isArray(liveBookings) && liveBookings.length > 0) {
        let existing = [];
        try {
          const raw = localStorage.getItem('selfcare_recent_bookings');
          if (raw) existing = JSON.parse(raw);
        } catch (e) {}

        const map = new Map();
        existing.forEach(b => { if (b && b.bookingId) map.set(b.bookingId, b); });
        liveBookings.forEach(b => {
          if (!b || !b.bookingId) return;
          const prev = map.get(b.bookingId) || {};
          map.set(b.bookingId, { ...prev, ...b });
        });

        const merged = Array.from(map.values());
        localStorage.setItem('selfcare_recent_bookings', JSON.stringify(merged));
        localStorage.setItem(`selfcare_bookings_${String(mobile).replace(/\D/g, '').slice(-10)}`, JSON.stringify(merged));
        this.loadRealProfilesAndReports();
        this.renderPatientChips();
        this.evaluatePatientRecords();
      }
    } catch (err) {
      console.warn('[Reports] Cloud sync notice:', err);
    }
  },

  renderPatientChips() {
    const container = document.getElementById('patient-chips-list');
    if (!container) return;

    container.innerHTML = this.patientsList.map((p, idx) => {
      const initial = (p.name || 'P').charAt(0).toUpperCase();
      const hasVipCrown = this.isVipPatient(p);
      const reportCount = (p.reports || []).length;

      return `
        <div class="patient-chip ${idx === this.selectedPatientIndex ? 'active' : ''}" 
             onclick="ReportsPage.selectPatient(${idx})">
          <div class="chip-avatar" style="position: relative;">
            ${initial}
            ${hasVipCrown ? '<span style="position:absolute; top:-7px; right:-7px; font-size:12px;">👑</span>' : ''}
          </div>
          <div class="chip-info">
            <span class="chip-name">
              ${this.safeEscape(p.name)}
              ${reportCount > 0 ? `<span style="margin-left:4px; font-size:9px; padding:1px 5px; border-radius:99px; background:${idx === this.selectedPatientIndex ? 'rgba(255,255,255,0.25)' : '#D1FAE5'}; color:${idx === this.selectedPatientIndex ? '#FFF' : '#065F46'};">${reportCount}</span>` : ''}
            </span>
            <span class="chip-relation">
              ${hasVipCrown ? '⭐ VIP Member' : this.safeEscape(p.relation)}
            </span>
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
          descEl.textContent = `Once your booking for ${patient ? patient.name : 'this member'} reaches "Report Ready" and the official branded PDF is saved to health records, the Download Report button will appear here automatically.`;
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

      const comparisonResults = this.compareTwoReports(previousReport, latestReport);
      this.renderComparisonUI(patient.name, comparisonResults, bannerBox, overallBadge, paramsContainer);
    } else if (comparisonSection) {
      document.getElementById('patient-comparison-title').textContent = `${patient.name}'s Latest Checkup`;
      document.getElementById('comparison-date-range').textContent = `Certified on ${latestReport.date}`;
      if (overallBadge) overallBadge.textContent = 'Branded Verified';

      if (bannerBox) {
        bannerBox.className = 'trend-alert-banner stable';
        bannerBox.style.display = 'flex';
        bannerBox.innerHTML = `
          <div class="banner-icon">📄</div>
          <div class="banner-content">
            <strong>Official Branded Report Ready for ${this.safeEscape(patient.name)}</strong>
            <p>Tap "Download Report" above to open and download your certified PDF via PDF viewer.</p>
          </div>
        `;
      }

      if (paramsContainer) {
        if (hasRealParams) {
          paramsContainer.innerHTML = latestReport.parameters.map(p => `
            <div class="comp-param-card">
              <div class="param-title-row">
                <strong>${this.safeEscape(p.name)}</strong>
                <span class="ref-val">Ref: ${p.range || 'Standard'} ${p.unit || ''}</span>
              </div>
              <div class="values-compare-flex">
                <div class="val-col">
                  <span>Observed Value</span>
                  <strong style="color: ${p.status === 'high' ? '#DC2626' : '#047857'};">${p.value} ${p.unit || ''}</strong>
                </div>
                <span class="param-badge ${p.status || 'normal'}">${(p.status || 'NORMAL').toUpperCase()}</span>
              </div>
            </div>
          `).join('');
        } else {
          paramsContainer.innerHTML = `
            <div style="padding:12px; text-align:center; background:#F4FAF8; border:1px dashed #A7F3D0; border-radius:12px; font-size:11.5px; color:#4A665E;">
              Full clinical parameter breakdown is available inside your downloaded Branded PDF report.
            </div>
          `;
        }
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
          const isFavorableReduction = isReduced && (
            latestP.name.toLowerCase().includes('hba1c') ||
            latestP.name.toLowerCase().includes('glucose') ||
            latestP.name.toLowerCase().includes('sugar') ||
            latestP.name.toLowerCase().includes('cholesterol')
          );
          const isFavorableIncrease = isIncreased && latestP.name.toLowerCase().includes('hemoglobin');
          if (isFavorableReduction || isFavorableIncrease) hasImprovement = true;
          else if (isIncreased && (latestP.name.toLowerCase().includes('hba1c') || latestP.name.toLowerCase().includes('sugar'))) hasElevation = true;

          comparisons.push({
            name: latestP.name,
            unit: latestP.unit || '',
            range: latestP.range || '',
            prevVal: valPrev,
            latestVal: valLatest,
            delta: Math.abs(delta),
            isReduced,
            isFavorable: isFavorableReduction || isFavorableIncrease
          });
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
      bannerBox.innerHTML = `<div class="banner-icon">🎉</div><div class="banner-content"><strong>Well done, ${this.safeEscape(patientName)}! Your ${paramText}!</strong><p>Positive control compared to your previous checkup.</p></div>`;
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
        <div class="param-title-row">
          <strong>${this.safeEscape(p.name)}</strong>
          <span class="ref-val">Ref: ${p.range} ${p.unit}</span>
        </div>
        <div class="values-compare-flex">
          <div class="val-col"><span>Previous</span><strong>${p.prevVal} ${p.unit}</strong></div>
          <div class="trend-arrow-box">
            <span class="trend-delta-pill ${p.isFavorable ? 'reduced-good' : 'increased-bad'}">${p.isReduced ? '↓ -' : '↑ +'}${p.delta} ${p.unit}</span>
          </div>
          <div class="val-col" style="text-align: right;"><span>Latest</span><strong style="color: ${p.isFavorable ? '#047857' : '#DC2626'};">${p.latestVal} ${p.unit}</strong></div>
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
    const isDiabeticRisk = params.some(p =>
      (p.name.toLowerCase().includes('hba1c') && parseFloat(p.value) >= 6.0) ||
      (p.name.toLowerCase().includes('sugar') && parseFloat(p.value) > 100) ||
      (p.name.toLowerCase().includes('glucose') && parseFloat(p.value) > 100)
    );
    const isLipidRisk = params.some(p =>
      (p.name.toLowerCase().includes('cholesterol') && parseFloat(p.value) >= 195) ||
      (p.name.toLowerCase().includes('triglyceride') && parseFloat(p.value) > 150)
    );
    const isThyroidIssue = params.some(p =>
      p.name.toLowerCase().includes('tsh') && (parseFloat(p.value) > 4.5 || parseFloat(p.value) < 0.4)
    );

    if (isDiabeticRisk) {
      eatList.innerHTML = `<li>• Whole millets: Thinai, Samai, Ragi</li><li>• Methi leaves & Bitter gourd</li><li>• Boiled sundal & sprouted moong</li><li>• Guava & green apples</li>`;
      avoidList.innerHTML = `<li>• White rice, maida & white bread</li><li>• Refined sugar & sweets</li><li>• Deep fried snacks</li><li>• High-GI fruits (mango, sapota)</li>`;
      if (exerciseText) exerciseText.textContent = "30–45 minutes of daily brisk walking combined with light Surya Namaskar.";
      if (docText) docText.textContent = "Diabetologist / Consultant Physician";
      if (docBadge) docBadge.textContent = "Diabetology";
    } else if (isLipidRisk) {
      eatList.innerHTML = `<li>• Oats, chia & flax seeds</li><li>• Unsalted almonds & walnuts</li><li>• Garlic & curry leaf infusions</li><li>• Cold-pressed oils (limited)</li>`;
      avoidList.innerHTML = `<li>• Trans fats & palm oil</li><li>• Deep fried & red meat</li><li>• Full-fat dairy creams</li><li>• Processed packaged chips</li>`;
      if (exerciseText) exerciseText.textContent = "Moderate cardio 5 days a week for 30 minutes to improve HDL.";
      if (docText) docText.textContent = "Cardiologist / General Medicine";
      if (docBadge) docBadge.textContent = "Cardiology";
    } else if (isThyroidIssue) {
      eatList.innerHTML = `<li>• Pumpkin seeds, sunflower seeds, eggs</li><li>• Cooked carrots & cucumbers</li><li>• Regular meal timing</li>`;
      avoidList.innerHTML = `<li>• Raw cabbage & raw cauliflower</li><li>• Excess soy & refined sugar</li><li>• Late-night heavy meals</li>`;
      if (exerciseText) exerciseText.textContent = "Daily 30 minutes of low-impact walking and thyroid-friendly yoga.";
      if (docText) docText.textContent = "Endocrinologist / General Physician";
      if (docBadge) docBadge.textContent = "Endocrinology";
    } else {
      eatList.innerHTML = `<li>• Seasonal salads, lentils & home-cooked veggies</li><li>• 2.5–3L clean water daily</li><li>• Whole grains & homemade curd</li>`;
      avoidList.innerHTML = `<li>• Carbonated soft drinks</li><li>• Ultra-processed instant snacks</li><li>• Excess salt & midnight meals</li>`;
      if (exerciseText) exerciseText.textContent = "Aim for 8,000–10,000 daily steps with 7–8 hours of restful sleep.";
      if (docText) docText.textContent = "General Medicine Physician";
      if (docBadge) docBadge.textContent = "General Medicine";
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
          <button type="button" class="btn-view" onclick="ReportsPage.openModal('${this.safeEscape(r.id)}')">
            👁️ View Summary
          </button>
          <button type="button" class="btn-pdf" onclick="ReportsPage.downloadPdf('${this.safeEscape(r.title)}', '${this.safeEscape(r.bookingId)}', '${this.safeEscape(r.reportUrl)}', '${this.safeEscape(patient.name)}')">
            📥 Download Report
          </button>
        </div>
      </div>
    `).join('');
  },

  openModal(reportId) {
    const patient = this.patientsList[this.selectedPatientIndex];
    const report = (patient.reports || []).find(r => r.id === reportId);
    if (!report) return;

    document.getElementById('modal-report-title').textContent = report.title;
    document.getElementById('modal-report-meta').textContent = `Date: ${report.date} • ID: ${report.bookingId} • ${patient.name}`;

    const tbody = document.getElementById('modal-params-tbody');
    const params = report.parameters || [];
    if (tbody) {
      if (params.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; padding:18px; color:#4A665E; font-size:12px;">Verified by ${this.safeEscape(report.doctor)}. Tap Download Report below to view your official Branded PDF.</td></tr>`;
      } else {
        tbody.innerHTML = params.map(p => `
          <tr>
            <td><strong>${this.safeEscape(p.name)}</strong></td>
            <td><strong>${p.value}</strong> <small>${p.unit || ''}</small></td>
            <td><small>${p.range || 'Standard'} ${p.unit || ''}</small></td>
            <td><span class="param-badge ${p.status || 'normal'}">${(p.status || 'NORMAL').toUpperCase()}</span></td>
          </tr>
        `).join('');
      }
    }

    const pdfBtn = document.getElementById('modal-download-pdf-btn');
    if (pdfBtn) {
      pdfBtn.onclick = () => this.downloadPdf(report.title, report.bookingId, report.reportUrl, patient.name);
    }

    const waBtn = document.getElementById('modal-whatsapp-share-btn');
    if (waBtn) {
      waBtn.onclick = () => {
        const text = `Hello Doctor, sharing my verified branded diagnostic report for *${report.title}* from Selfcare Diagnostics (Patient: ${patient.name}, Booking ID: ${report.bookingId}).`;
        window.location.href = `https://wa.me/917010174890?text=${encodeURIComponent(text)}`;
      };
    }

    const modal = document.getElementById('report-view-modal');
    if (modal) modal.style.display = 'flex';
  },

  downloadPdf(title, bookingId, reportUrl = '', patientName = '') {
    if (!reportUrl || this.isNonBrandedMarker(reportUrl)) {
      if (typeof Utils !== 'undefined' && Utils.showToast) {
        Utils.showToast('Branded report PDF is still being finalized.', 'warning');
      }
      return;
    }

    try {
      sessionStorage.setItem('selfcare_selected_pdf', JSON.stringify({
        bookingId,
        title,
        patientName,
        reportUrl,
        reportType: 'branded'
      }));
    } catch (e) {}

    const params = new URLSearchParams({
      bookingId: bookingId || '',
      url: reportUrl,
      title: title || 'Lab Report',
      patient: patientName || '',
      type: 'branded'
    });

    if (typeof Utils !== 'undefined' && Utils.showToast) {
      Utils.showToast(`Opening Branded Report for ${bookingId}...`, 'success');
    }

    window.location.href = `pdf.html?${params.toString()}`;
  },

  closeModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.style.display = 'none';
  }
};

document.addEventListener('DOMContentLoaded', () => {
  ReportsPage.init();
});

if (typeof window !== 'undefined') window.ReportsPage = ReportsPage;
if (typeof module !== 'undefined' && module.exports) module.exports = ReportsPage;
