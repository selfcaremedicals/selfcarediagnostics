/* file: assets/js/admin.js */
/**
 * Selfcare Diagnostics - Mobile-First Master Admin OS v10.2.5
 * Features:
 * 1. Today Collections (Automatic Technician Assign + Live Notifications)
 * 2. Technician Details (Area, Role, Accepted/Rejected count, Cash in Hand -> 0 = "Cash Settled" persisted in Backend Sheet, Wallet Withdraw Requests)
 * 3. B2B & Profit (Customer-wise & Total across Today / Weekly / Monthly / Yearly)
 * 4. Most Booked Tests & Health Packages
 * 5. Complete Backend Lab Catalog, Staffs/Captains (Auto-generated Role IDs) & Customer Lifetime Financial Profile
 */

const AdminApp = {
  editingTestId: null,
  editingPackageId: null,
  currentFinancialPeriod: 'today',
  currentPackageMappingId: null,
  unreadNotificationsCount: 0,
  _staffIdRequestSeq: 0,

  unwrapListResponse(res, keys = []) {
    if (Array.isArray(res)) return res;
    if (!res || typeof res !== 'object') return [];
    for (const k of keys) {
      if (Array.isArray(res[k])) return res[k];
    }
    if (Array.isArray(res.data)) return res.data;
    if (res.data && typeof res.data === 'object') {
      for (const k of keys) {
        if (Array.isArray(res.data[k])) return res.data[k];
      }
    }
    return [];
  },

  getLocalYmd(dateObj = new Date()) {
    const dt = (dateObj instanceof Date && !isNaN(dateObj.getTime())) ? dateObj : new Date();
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  },

  inferStaffRole(staffObj) {
    const explicit = String(staffObj?.role || staffObj?.Role || '').trim().toLowerCase();
    if (explicit) return explicit;
    const idUpper = String(staffObj?.id || staffObj?.captainId || '').trim().toUpperCase();
    if (idUpper.startsWith('SCDADMIN')) return 'admin';
    if (idUpper.startsWith('SCDHCLAB') || idUpper.startsWith('SCDHC')) return 'hclab';
    if (idUpper.startsWith('SCDLAB')) return 'technician';
    return 'homecollection';
  },

  getStaffPrefixForRole(role) {
    const r = String(role || '').trim().toLowerCase();
    if (r === 'admin') return 'SCDADMIN';
    if (r === 'hclab' || r === 'clinic' || r === 'small_lab') return 'SCDHCLAB';
    if (r === 'technician' || r === 'lab' || r === 'lab_desk') return 'SCDLAB';
    return 'SCDTECH';
  },

  getLocalNextStaffId(role) {
    const prefix = this.getStaffPrefixForRole(role);
    let maxNum = 0;
    const used = new Set();

    const pools = [
      JSON.parse(localStorage.getItem('selfcare_technicians') || '[]'),
      JSON.parse(localStorage.getItem('selfcare_admin_captains') || '[]')
    ];

    pools.forEach(list => {
      if (!Array.isArray(list)) return;
      list.forEach(t => {
        const id = String(t?.id || t?.captainId || '').trim().toUpperCase();
        if (!id) return;
        used.add(id);
        if (id.startsWith(prefix)) {
          const digits = id.slice(prefix.length).replace(/\D/g, '');
          const num = parseInt(digits, 10);
          if (!isNaN(num) && num > maxNum) maxNum = num;
        }
      });
    });

    let nextNum = maxNum + 1;
    let candidate = `${prefix}${String(nextNum).padStart(3, '0')}`;
    while (used.has(candidate)) {
      nextNum++;
      candidate = `${prefix}${String(nextNum).padStart(3, '0')}`;
    }
    return candidate;
  },

  async handleStaffRoleChange(role) {
    const cleanRole = String(role || document.getElementById('tech-role-select')?.value || 'homecollection').trim().toLowerCase();
    const idInput = document.getElementById('tech-id-input');
    if (!idInput) return;

    const localCandidate = this.getLocalNextStaffId(cleanRole);
    idInput.value = localCandidate;

    const seq = ++this._staffIdRequestSeq;
    if (navigator.onLine && typeof Api !== 'undefined' && typeof Api.request === 'function') {
      try {
        const res = await Api.request('getNextStaffId', { role: cleanRole }, false);
        const nextId = String(res?.nextId || res?.data?.nextId || '').trim().toUpperCase();
        if (seq === this._staffIdRequestSeq && nextId) {
          idInput.value = nextId;
        }
      } catch (e) {}
    }
  },

  async init() {
    this.seedDefaultDataIfEmpty();
    this.initCurrentDateLabel();

    this.refreshAllViews();
    this.handleStaffRoleChange(document.getElementById('tech-role-select')?.value || 'homecollection');

    await this.syncEverythingFromBackend();
    this.refreshAllViews();
    this.handleStaffRoleChange(document.getElementById('tech-role-select')?.value || 'homecollection');
  },

  initCurrentDateLabel() {
    const el = document.getElementById('home-current-date');
    if (el) {
      el.textContent = new Date().toLocaleDateString('en-IN', {
        weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
      });
    }
  },

  seedDefaultDataIfEmpty() {
    if (!localStorage.getItem('selfcare_technicians')) {
      const initialTechs = [
        {
          id: 'SCDTECH001',
          captainId: 'SCDTECH001',
          role: 'homecollection',
          name: 'Mohamed Adamkani',
          phone: '7010174890',
          mobile: '7010174890',
          zone: 'Vettuvankeni, ECR & OMR',
          pass: '',
          password: '',
          upiId: '',
          status: 'Active',
          active: true,
          cashSettledTotal: 0,
          cashSettlementStatus: 'Cash Settled'
        }
      ];
      this.syncDualStaffStorage(initialTechs);
    }
  },

  syncDualStaffStorage(staffList) {
    const localSettlementMap = JSON.parse(localStorage.getItem('selfcare_tech_cash_settlement_status') || '{}');

    const normalized = (staffList || []).map(t => {
      const id = String(t.id || t.captainId || '').trim();
      const role = this.inferStaffRole(t);
      const cloudSettled = Number(t.cashSettledTotal || 0);
      const localEntry = localSettlementMap[id];
      const effectiveSettled = (localEntry && Number(localEntry.cashSettledTotal || 0) > cloudSettled)
        ? Number(localEntry.cashSettledTotal)
        : cloudSettled;

      return {
        id,
        captainId: id,
        role,
        name: String(t.name || t.captainName || '').trim(),
        phone: String(t.phone || t.mobile || '').trim(),
        mobile: String(t.phone || t.mobile || '').trim(),
        zone: String(t.zone || 'Vettuvankeni, ECR & OMR').trim(),
        pass: String(t.pass || t.password || '').trim(),
        password: String(t.pass || t.password || '').trim(),
        upiId: String(t.upiId || '').trim(),
        status: t.status || 'Active',
        active: (t.status || 'Active') === 'Active',
        cashSettledTotal: effectiveSettled,
        cashSettlementStatus: t.cashSettlementStatus || 'Cash Settled',
        lastSettledAt: t.lastSettledAt || (localEntry ? localEntry.settledAt : '')
      };
    });
    localStorage.setItem('selfcare_technicians', JSON.stringify(normalized));
    localStorage.setItem('selfcare_admin_captains', JSON.stringify(normalized));
  },

  async syncEverythingFromBackend() {
    await Promise.all([
      this.loadAllBookings(),
      this.loadAllCustomers(),
      this.loadAllTechnicians(),
      this.loadWithdrawRequests(),
      this.loadAllTests(),
      this.loadAllPackages()
    ]);
  },

  async loadAllBookings() {
    let cloudList = [];
    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      try {
        const res = await Api.request('getAllBookings', {}, false);
        cloudList = this.unwrapListResponse(res, ['bookings']);
      } catch (e) {}
    }

    const sources = [
      'selfcare_bookings_db',
      'selfcare_recent_bookings',
      'selfcare_all_bookings',
      'selfcare_user_bookings'
    ];
    const mergedMap = new Map();

    sources.forEach(key => {
      try {
        const arr = JSON.parse(localStorage.getItem(key) || '[]');
        if (Array.isArray(arr)) {
          arr.forEach(b => {
            const id = b.bookingId || b.id;
            if (id) {
              mergedMap.set(id, { ...(mergedMap.get(id) || {}), ...b });
            }
          });
        }
      } catch (e) {}
    });

    cloudList.forEach(b => {
      const id = b.bookingId || b.id;
      if (id) {
        mergedMap.set(id, { ...(mergedMap.get(id) || {}), ...b });
      }
    });

    const techs = JSON.parse(localStorage.getItem('selfcare_technicians') || '[]');
    const activeTechs = techs.filter(t => t.status === 'Active');

    const finalBookings = Array.from(mergedMap.values()).map((b, idx) => {
      const id = b.bookingId || b.id;
      let assignedName = b.assignedTechName || b.captainName || '';
      let assignedId = b.assignedTechId || b.captainId || '';

      if (!assignedName && activeTechs.length > 0) {
        const autoTech = activeTechs[idx % activeTechs.length];
        assignedName = `${autoTech.name} (Auto)`;
        assignedId = autoTech.id;
      }

      const brandedUrl = b.brandedReportUrl || b.reportUrl || b.reportPdfUrl || '';

      return {
        ...b,
        id,
        bookingId: id,
        patientName: b.patientName || 'Customer',
        patientPhone: String(b.patientPhone || b.mobile || '').replace(/\D/g, '').slice(-10),
        location: b.address || b.location?.link || b.location || 'Chennai',
        mode: b.collectionType === 'lab' ? 'Lab Walk-in' : 'Home Collection',
        slot: b.timeSlot || b.slot || 'Scheduled',
        totalAmount: Number(b.finalAmount || b.totalAmount || 0),
        paymentMode: b.paymentMode || 'CASH',
        paymentStatus: b.paymentStatus || 'CONFIRMED',
        assignedTechId: assignedId,
        assignedTechName: assignedName || 'Auto-Dispatched',
        brandedReportUrl: brandedUrl,
        reportUrl: brandedUrl,
        currentStage: brandedUrl ? 5 : Number(b.currentStage || 1),
        date: b.createdAt || b.collectionDate || b.date || new Date().toISOString()
      };
    });

    finalBookings.sort((a, b) => new Date(b.date) - new Date(a.date));
    localStorage.setItem('selfcare_bookings_db', JSON.stringify(finalBookings));
    return finalBookings;
  },

  async loadAllCustomers() {
    let cloudCustomers = [];
    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      try {
        const res = await Api.request('getAllCustomers', {}, false);
        cloudCustomers = this.unwrapListResponse(res, ['customers', 'users']);
      } catch (e) {}
    }

    const custMap = new Map();
    const todayStr = this.getLocalYmd(new Date());
    cloudCustomers.forEach(u => {
      const phone = String(u.phone || u.mobile || u.userId || '').replace(/\D/g, '').slice(-10);
      if (!phone) return;
      custMap.set(phone, {
        customerId: u.userId || u.customerId || `SCD_${phone}`,
        name: u.name || u.fullName || 'Customer',
        phone,
        password: u.password || u.pass || '—',
        address: u.address || u.city || 'Chennai',
        registeredDate: String(u.createdAt || u.registeredDate || todayStr).slice(0, 10)
      });
    });

    try {
      const localUsers = JSON.parse(localStorage.getItem('selfcare_users_db') || localStorage.getItem('selfcare_registered_users') || '[]');
      if (Array.isArray(localUsers)) {
        localUsers.forEach(u => {
          const phone = String(u.phone || u.mobile || '').replace(/\D/g, '').slice(-10);
          if (!phone) return;
          const prev = custMap.get(phone) || {};
          custMap.set(phone, {
            customerId: u.userId || prev.customerId || `SCD_${phone}`,
            name: u.name || prev.name || 'Customer',
            phone,
            password: u.password || u.pass || prev.password || '—',
            address: u.address || prev.address || 'Chennai',
            registeredDate: String(u.createdAt || prev.registeredDate || todayStr).slice(0, 10)
          });
        });
      }
    } catch (e) {}

    const bookings = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
    bookings.forEach(b => {
      const phone = String(b.patientPhone || '').replace(/\D/g, '').slice(-10);
      if (!phone) return;
      if (!custMap.has(phone)) {
        custMap.set(phone, {
          customerId: b.userId || `SCD_${phone}`,
          name: b.patientName || 'Customer',
          phone,
          password: b.userPassword || 'OTP Login',
          address: b.location || 'Chennai',
          registeredDate: String(b.date || todayStr).slice(0, 10)
        });
      }
    });

    const list = Array.from(custMap.values());
    localStorage.setItem('selfcare_admin_customers_cache', JSON.stringify(list));
    return list;
  },

  async loadAllTechnicians() {
    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      try {
        const res = await Api.request('getTechnicians', {}, false);
        const list = this.unwrapListResponse(res, ['technicians']);
        if (Array.isArray(list) && list.length > 0) {
          this.syncDualStaffStorage(list);
        }
      } catch (e) {}
    }
  },

  async loadWithdrawRequests() {
    let cloudReqs = [];
    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      try {
        const res = await Api.request('getWithdrawRequests', {}, false);
        cloudReqs = this.unwrapListResponse(res, ['requests']);
      } catch (e) {}
    }

    const localReqs = JSON.parse(localStorage.getItem('selfcare_captain_withdraw_requests') || '[]');
    const mergedMap = new Map();
    [...localReqs, ...cloudReqs].forEach(r => {
      if (r && r.id) mergedMap.set(r.id, r);
    });

    const allReqs = Array.from(mergedMap.values());
    localStorage.setItem('selfcare_captain_withdraw_requests', JSON.stringify(allReqs));
    return allReqs;
  },

  async loadAllTests() {
    let cloudTests = [];
    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        const res = await Api.request('getAdminTests', {}, false).catch(() => null);
        cloudTests = this.unwrapListResponse(res, ['tests']);
        if (cloudTests.length === 0 && typeof Api.getTests === 'function') {
          const fallbackRes = await Api.getTests().catch(() => null);
          cloudTests = this.unwrapListResponse(fallbackRes, ['tests']);
        }
      } catch (err) {}
    }

    if (Array.isArray(cloudTests) && cloudTests.length > 0) {
      const sanitized = cloudTests.map((t, idx) => {
        const tid = String(t.TestID || t.TestCode || t.id || ('T' + String(idx + 1).padStart(4, '0'))).trim();
        return {
          ...t,
          TestID: tid,
          TestCode: t.TestCode || tid,
          TestName: t.TestName || t.name || 'Diagnostic Test',
          Category: t.Category || 'General',
          SampleType: t.SampleType || 'Blood',
          FastingRequired: t.FastingRequired || 'No',
          MRP: Number(t.MRP || 0),
          OfferPrice: Number(t.OfferPrice || t.price || 0),
          B2BCost: Number(t.B2BCost || Math.round((t.OfferPrice || 0) * 0.35)),
          Status: t.Status || 'Active'
        };
      });
      localStorage.setItem('selfcare_tests_admin_db', JSON.stringify(sanitized));
      this.syncPublicTestsCache(sanitized);
    }
  },

  async loadAllPackages() {
    let cloudPkgs = [];
    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        const res = await Api.request('getAdminPackages', {}, false).catch(() => null);
        cloudPkgs = this.unwrapListResponse(res, ['packages']);
        if (cloudPkgs.length === 0 && typeof Api.getPackages === 'function') {
          const fallbackRes = await Api.getPackages().catch(() => null);
          cloudPkgs = this.unwrapListResponse(fallbackRes, ['packages']);
        }
      } catch (err) {}
    }

    if (Array.isArray(cloudPkgs) && cloudPkgs.length > 0) {
      const sanitized = cloudPkgs.map((p, idx) => {
        const pid = String(p.PackageID || p.PackageCode || p.id || ('PKG' + String(idx + 1).padStart(3, '0'))).trim();
        return {
          ...p,
          PackageID: pid,
          PackageCode: p.PackageCode || pid,
          PackageName: p.PackageName || p.name || 'Health Package',
          Category: p.Category || 'Preventive Care',
          Parameters: p.Parameters || 'Complete Evaluation',
          MRP: Number(p.MRP || 0),
          OfferPrice: Number(p.OfferPrice || p.price || 0),
          B2BCost: Number(p.B2BCost || Math.round((p.OfferPrice || 0) * 0.35)),
          Status: p.Status || 'Active',
          Featured: String(p.Featured || 'FALSE').toUpperCase()
        };
      });
      localStorage.setItem('selfcare_packages_admin_db', JSON.stringify(sanitized));
      this.syncPublicPackagesCache(sanitized);
    }
  },

  computeBookingFinancials(b, adminTests, adminPackages) {
    const rev = Number(b.totalAmount || b.finalAmount || 0);
    let orderMrp = Number(b.totalMrp || b.mrp || 0);
    let orderB2b = Number(b.b2bCost || 0);

    let items = b.items;
    if (typeof items === 'string') {
      try { items = JSON.parse(items); } catch (e) { items = []; }
    }
    if (!Array.isArray(items)) items = [];

    if (orderMrp === 0 || orderB2b === 0) {
      let calcMrp = 0, calcB2b = 0;
      items.forEach(item => {
        const name = (item.name || item.TestName || item.PackageName || '').toLowerCase();
        const t = adminTests.find(x => x.TestName.toLowerCase() === name || x.TestID === item.id);
        const p = adminPackages.find(x => x.PackageName.toLowerCase() === name || x.PackageID === item.id);

        if (t) {
          calcMrp += Number(t.MRP || 0);
          calcB2b += Number(t.B2BCost || Math.round(t.OfferPrice * 0.35));
        } else if (p) {
          calcMrp += Number(p.MRP || 0);
          calcB2b += Number(p.B2BCost || Math.round(p.OfferPrice * 0.35));
        } else {
          const itemPrice = Number(item.price || 0);
          calcMrp += Number(item.mrp || Math.round(itemPrice * 1.4));
          calcB2b += Math.round(itemPrice * 0.35);
        }
      });
      if (orderMrp === 0) orderMrp = calcMrp;
      if (orderB2b === 0) orderB2b = calcB2b;
    }

    if (orderMrp < rev) orderMrp = Math.round(rev * 1.4);
    if (orderB2b === 0 && rev > 0) orderB2b = Math.round(rev * 0.35);

    const netProfit = Math.max(0, rev - orderB2b);
    return { mrp: orderMrp, revenue: rev, b2b: orderB2b, profit: netProfit, items };
  },

  refreshAllViews() {
    this.renderHomeFourCards();
    this.renderTodayCollections();
    this.renderTechnicianAnalytics();
    this.renderFinancialLedger();
    this.renderTopBooked('all');
    this.renderCustomersList();
    this.renderTechniciansList();
    this.renderTests();
    this.renderPackages();
    this.renderCarousel();
    this.populateReportBookingSelect();
    this.initPackageMappingEngine();
    this.populateSocialItemSelect();
  },

  renderHomeFourCards() {
    const bookings = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
    const techs = JSON.parse(localStorage.getItem('selfcare_technicians') || '[]');
    const adminTests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || '[]');
    const adminPackages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');
    const withdrawReqs = JSON.parse(localStorage.getItem('selfcare_captain_withdraw_requests') || '[]');

    const todayStr = this.getLocalYmd(new Date());
    const todayBookings = bookings.filter(b => this.getLocalYmd(new Date(b.date || Date.now())) === todayStr);

    this.safeSetText('card-today-count', `${todayBookings.length} Orders`);
    this.safeSetText('card-today-notif-badge', `🔔 ${todayBookings.length} Today`);
    this.safeSetText('topbar-notif-count', todayBookings.length);

    let totalCashHand = 0;
    let totalSettled = 0;
    techs.forEach(t => {
      const stats = this.computeTechStats(t, bookings);
      totalCashHand += stats.cashInHand;
      totalSettled += stats.settledAmount;
    });

    const pendingWithdraws = withdrawReqs.filter(r => r.status === 'PENDING').length;
    const wBadge = document.getElementById('card-withdraw-notif-badge');
    if (wBadge) {
      if (pendingWithdraws > 0) {
        wBadge.style.display = 'inline-block';
        wBadge.textContent = `💸 ${pendingWithdraws} Withdraw Req`;
      } else {
        wBadge.style.display = 'none';
      }
    }

    this.safeSetText('card-tech-total-count', `${techs.length} Technicians`);
    this.safeSetText('card-tech-cash-summary', `Cash in Hand: ₹${totalCashHand.toLocaleString('en-IN')} • Settled: ₹${totalSettled.toLocaleString('en-IN')}`);

    let todayBill = 0, todayB2b = 0, todayProfit = 0;
    todayBookings.forEach(b => {
      const fin = this.computeBookingFinancials(b, adminTests, adminPackages);
      todayBill += fin.revenue;
      todayB2b += fin.b2b;
      todayProfit += fin.profit;
    });
    this.safeSetText('card-today-profit', `₹${todayProfit.toLocaleString('en-IN')} Profit`);
    this.safeSetText('card-today-bill-b2b', `Today Bill: ₹${todayBill.toLocaleString('en-IN')} • B2B: ₹${todayB2b.toLocaleString('en-IN')}`);

    const rankings = this.computeItemRankings(bookings);
    if (rankings.length > 0) {
      this.safeSetText('card-top-item-name', rankings[0].name);
      this.safeSetText('card-top-item-count', `Booked ${rankings[0].count} times • ₹${rankings[0].revenue.toLocaleString('en-IN')}`);
    } else {
      this.safeSetText('card-top-item-name', 'No Bookings Yet');
      this.safeSetText('card-top-item-count', 'Tests & packages ranking');
    }
  },

  renderTodayCollections(filterMode = 'today') {
    const bookings = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
    const todayStr = this.getLocalYmd(new Date());

    const notifBox = document.getElementById('today-notifications-list');
    if (notifBox) {
      const recent = bookings.slice(0, 8);
      if (recent.length === 0) {
        notifBox.innerHTML = `<div class="notif-row">No new collection notifications today.</div>`;
      } else {
        notifBox.innerHTML = recent.map(b => `
          <div class="notif-row">
            <strong>🆕 ${b.bookingId}</strong> • ${b.patientName} (₹${b.totalAmount})<br>
            <span style="color:#045D49; font-weight:700;">🤖 Auto-Assigned: ${b.assignedTechName} • Slot: ${b.slot}</span>
          </div>
        `).join('');
      }
    }

    let list = bookings;
    if (filterMode === 'today') {
      list = bookings.filter(b => this.getLocalYmd(new Date(b.date || Date.now())) === todayStr);
    } else if (filterMode === 'completed') {
      list = bookings.filter(b => String(b.bookingStatus || '').toUpperCase().includes('COMPLETED') || b.reportUrl);
    }

    const container = document.getElementById('today-collections-cards');
    if (!container) return;

    if (list.length === 0) {
      container.innerHTML = `<div class="item-mobile-card" style="text-align:center; color:#64748B;">No collections in this view.</div>`;
      return;
    }

    container.innerHTML = list.map(b => `
      <div class="item-mobile-card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
          <strong style="color:#033F33; font-size:13px;">${b.bookingId}</strong>
          <span class="status-pill status-assigned">🤖 ${b.assignedTechName}</span>
        </div>
        <div style="font-size:13px; font-weight:800;">👤 ${b.patientName} (${b.patientPhone})</div>
        <div style="font-size:11.5px; color:#536E66; margin:3px 0;">📍 ${b.location}</div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; padding-top:8px; border-top:1px solid #F1F5F9; font-size:11.5px;">
          <span>⏰ ${b.slot}</span>
          <strong class="green-text">₹${Number(b.totalAmount || 0).toLocaleString('en-IN')} (${b.paymentMode})</strong>
        </div>
      </div>
    `).join('');
  },

  filterTodayCollections(mode, btn) {
    document.querySelectorAll('#tab-today-collections .filter-pill').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    this.renderTodayCollections(mode);
  },

  markNotificationsRead() {
    this.safeSetText('topbar-notif-count', '0');
    this.safeSetText('card-today-notif-badge', '🔔 All Read');
    this.showToast('Notifications marked as read ✓');
  },

  computeTechStats(tech, bookings) {
    const tId = String(tech.id || '').toLowerCase();
    const tName = String(tech.name || '').toLowerCase();

    const techOrders = bookings.filter(b => {
      const aId = String(b.assignedTechId || '').toLowerCase();
      const aName = String(b.assignedTechName || '').toLowerCase();
      return (tId && aId === tId) || (tName && aName.includes(tName));
    });

    const acceptedCount = techOrders.filter(b => !String(b.bookingStatus || '').toUpperCase().includes('REJECT')).length;
    const rejectedCount = techOrders.filter(b => String(b.bookingStatus || '').toUpperCase().includes('REJECT')).length;

    const totalCashCollected = techOrders
      .filter(b => String(b.paymentMode || '').toUpperCase().includes('CASH'))
      .reduce((sum, b) => sum + Number(b.totalAmount || 0), 0);

    const settledAmount = Number(tech.cashSettledTotal || 0);
    const cashInHand = Math.max(0, totalCashCollected - settledAmount);

    return {
      acceptedCount,
      rejectedCount,
      totalCashCollected,
      settledAmount,
      cashInHand
    };
  },

  renderTechnicianAnalytics() {
    const techs = JSON.parse(localStorage.getItem('selfcare_technicians') || '[]');
    const bookings = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
    const withdrawReqs = JSON.parse(localStorage.getItem('selfcare_captain_withdraw_requests') || '[]');

    let grandCashInHand = 0;
    let grandSettled = 0;

    const perfContainer = document.getElementById('tech-performance-cards');
    if (perfContainer) {
      perfContainer.innerHTML = techs.map((t, idx) => {
        const st = this.computeTechStats(t, bookings);
        grandCashInHand += st.cashInHand;
        grandSettled += st.settledAmount;

        const isSettled = st.cashInHand === 0;

        return `
          <div class="item-mobile-card">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
              <div>
                <strong style="font-size:14px; color:#033F33;">🧑‍⚕️ ${t.name}</strong>
                <span style="font-size:10.5px; color:#64748B; display:block;">ID: ${t.id} • Role: ${this.inferStaffRole(t)} • 📱 ${t.phone || '—'}</span>
              </div>
              <span class="status-pill ${isSettled ? 'status-assigned' : 'status-pending'}">
                ${isSettled ? '✅ Cash Settled' : '⏳ Cash Pending'}
              </span>
            </div>

            <div style="font-size:11.5px; color:#078866; font-weight:800; margin-bottom:8px;">
              📍 Area: ${t.zone}
            </div>

            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; background:#F8FAFC; padding:10px; border-radius:10px; font-size:11.5px; margin-bottom:10px;">
              <div>✅ Collections Done: <strong>${st.acceptedCount}</strong></div>
              <div>❌ Rejected: <strong class="pink-text">${st.rejectedCount}</strong></div>
              <div>💵 Cash in Hand: <strong class="${st.cashInHand > 0 ? 'pink-text' : 'green-text'}">₹${st.cashInHand.toLocaleString('en-IN')}</strong></div>
              <div>🏦 Total Settled: <strong class="green-text">₹${st.settledAmount.toLocaleString('en-IN')}</strong></div>
            </div>

            <button class="btn-emerald-solid" id="settle-btn-${idx}" style="width:100%;" onclick="AdminApp.settleTechnicianCash(${idx}, ${st.totalCashCollected})">
              ${isSettled ? '✓ Cash Settled (₹0 in Hand)' : `Settle ₹${st.cashInHand.toLocaleString('en-IN')} to ₹0 (Mark Cash Settled)`}
            </button>
          </div>
        `;
      }).join('');
    }

    this.safeSetText('tech-stat-total', techs.length);
    this.safeSetText('tech-stat-cash-hand', `₹${grandCashInHand.toLocaleString('en-IN')}`);
    this.safeSetText('tech-stat-settled', `₹${grandSettled.toLocaleString('en-IN')}`);

    const wContainer = document.getElementById('tech-withdraw-requests-list');
    this.safeSetText('withdraw-req-count', withdrawReqs.length);
    if (wContainer) {
      if (withdrawReqs.length === 0) {
        wContainer.innerHTML = `<p style="font-size:11.5px; color:#78350F;">No wallet withdraw requests from technicians yet.</p>`;
      } else {
        wContainer.innerHTML = withdrawReqs.map((r, rIdx) => `
          <div style="background:#FFFFFF; padding:10px; border-radius:10px; border:1px solid #FDE68A; margin-bottom:8px; font-size:12px;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong>${r.captainName || r.techName} (${r.captainId || r.techId})</strong>
              <strong class="green-text" style="font-size:14px;">₹${Number(r.amount || 0).toLocaleString('en-IN')}</strong>
            </div>
            <div style="font-size:11px; color:#64748B; margin:3px 0;">UPI: ${r.upiId || 'Registered UPI'} • ${r.date || 'Today'}</div>
            <div style="margin-top:6px;">
              ${r.status === 'PAID'
                ? `<span class="status-pill status-assigned">✅ Paid & Settled</span>`
                : `<button class="btn-emerald-solid" style="padding:6px 12px; font-size:11px; width:100%;" onclick="AdminApp.approveWithdrawRequest(${rIdx})">Approve & Mark Paid ✓</button>`
              }
            </div>
          </div>
        `).join('');
      }
    }
  },

  async settleTechnicianCash(techIdx, totalCashCollected) {
    let techs = JSON.parse(localStorage.getItem('selfcare_technicians') || '[]');
    const tech = techs[techIdx];
    if (!tech) return;

    const btn = document.getElementById(`settle-btn-${techIdx}`);
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Saving Settlement to Sheet...';
    }

    const nowIso = new Date().toISOString();

    tech.cashSettledTotal = totalCashCollected;
    tech.cashSettlementStatus = 'CASH_SETTLED';
    tech.lastSettledAt = nowIso;

    techs[techIdx] = tech;

    const settlementMap = JSON.parse(localStorage.getItem('selfcare_tech_cash_settlement_status') || '{}');
    settlementMap[tech.id] = {
      cashInHand: 0,
      cashSettledTotal: totalCashCollected,
      status: 'CASH_SETTLED',
      settledAt: nowIso
    };
    localStorage.setItem('selfcare_tech_cash_settlement_status', JSON.stringify(settlementMap));

    this.syncDualStaffStorage(techs);
    this.refreshAllViews();

    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      try {
        const res = await Api.request('settleTechnicianCash', {
          techId: tech.id,
          techName: tech.name,
          cashInHand: 0,
          cashSettledTotal: totalCashCollected,
          status: 'CASH_SETTLED'
        }, false);

        if (res && (res.success || res.status === 'success')) {
          this.showToast(`${tech.name} Cash Settled (₹0) saved to Sheet ✓`);
        } else {
          this.showToast(`⚠️ Backend warning: ${res?.message || 'Check Sheet sync'}`);
        }
      } catch (err) {
        this.showToast('⚠️ Network error while saving settlement to Sheet.');
      }
    } else {
      this.showToast(`${tech.name} Cash Settled locally (Offline) ✓`);
    }
  },

  async approveWithdrawRequest(reqIdx) {
    let reqs = JSON.parse(localStorage.getItem('selfcare_captain_withdraw_requests') || '[]');
    if (!reqs[reqIdx]) return;

    reqs[reqIdx].status = 'PAID';
    reqs[reqIdx].paidAt = new Date().toISOString();
    localStorage.setItem('selfcare_captain_withdraw_requests', JSON.stringify(reqs));
    this.refreshAllViews();

    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      try {
        await Api.request('approveWithdrawRequest', {
          requestId: reqs[reqIdx].id,
          techId: reqs[reqIdx].captainId || reqs[reqIdx].techId,
          amount: reqs[reqIdx].amount,
          status: 'PAID'
        }, false);
        this.showToast('Withdraw request approved & saved to Sheet ✓');
      } catch (e) {
        this.showToast('⚠️ Saved locally; Sheet sync failed.');
      }
    }
  },

  setFinancialPeriod(period) {
    this.currentFinancialPeriod = period;
    ['today', 'weekly', 'monthly', 'yearly'].forEach(p => {
      document.getElementById(`fin-btn-${p}`)?.classList.toggle('active', p === period);
    });
    this.renderFinancialLedger();
  },

  isDateInPeriod(dateStr, period) {
    const d = new Date(dateStr || Date.now());
    if (isNaN(d.getTime())) return true;
    const now = new Date();

    if (period === 'today') {
      return this.getLocalYmd(d) === this.getLocalYmd(now);
    }
    if (period === 'weekly') {
      const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      return d >= weekAgo;
    }
    if (period === 'monthly') {
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }
    if (period === 'yearly') {
      return d.getFullYear() === now.getFullYear();
    }
    return true;
  },

  renderFinancialLedger() {
    const bookings = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
    const adminTests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || '[]');
    const adminPackages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');

    let totalBill = 0, totalB2b = 0, orderCount = 0;
    const customerGroup = new Map();

    bookings.forEach(b => {
      if (!this.isDateInPeriod(b.date, this.currentFinancialPeriod)) return;
      orderCount++;
      const fin = this.computeBookingFinancials(b, adminTests, adminPackages);
      totalBill += fin.revenue;
      totalB2b += fin.b2b;

      const key = b.patientPhone || b.patientName || b.bookingId;
      const prev = customerGroup.get(key) || {
        name: b.patientName || 'Customer',
        phone: b.patientPhone || '',
        billsCount: 0,
        billAmount: 0,
        b2bAmount: 0,
        profitAmount: 0
      };
      prev.billsCount += 1;
      prev.billAmount += fin.revenue;
      prev.b2bAmount += fin.b2b;
      prev.profitAmount += fin.profit;
      customerGroup.set(key, prev);
    });

    const totalProfit = Math.max(0, totalBill - totalB2b);
    const margin = totalBill > 0 ? ((totalProfit / totalBill) * 100).toFixed(1) : 0;

    this.safeSetText('fin-total-revenue', `₹${totalBill.toLocaleString('en-IN')}`);
    this.safeSetText('fin-total-b2b', `₹${totalB2b.toLocaleString('en-IN')}`);
    this.safeSetText('fin-actual-profit', `₹${totalProfit.toLocaleString('en-IN')}`);
    this.safeSetText('fin-margin-percentage', `Profit Margin: ${margin}% • ${orderCount} Bills (${this.currentFinancialPeriod.toUpperCase()})`);

    const container = document.getElementById('finance-customer-cards');
    if (!container) return;

    const list = Array.from(customerGroup.values());
    if (list.length === 0) {
      container.innerHTML = `<div class="item-mobile-card" style="text-align:center; color:#64748B;">No bills recorded for ${this.currentFinancialPeriod}.</div>`;
      return;
    }

    container.innerHTML = list.map(c => `
      <div class="item-mobile-card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
          <strong>👤 ${c.name} <small style="color:#64748B;">(${c.phone})</small></strong>
          <span class="status-pill status-assigned">${c.billsCount} Bills</span>
        </div>
        <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:6px; background:#F8FAFC; padding:8px; border-radius:9px; text-align:center; font-size:11.5px;">
          <div><span>Bill</span><br><strong>₹${c.billAmount.toLocaleString('en-IN')}</strong></div>
          <div><span>B2B Cost</span><br><strong class="b2b-color">₹${c.b2bAmount.toLocaleString('en-IN')}</strong></div>
          <div><span>Profit</span><br><strong class="green-text">+₹${c.profitAmount.toLocaleString('en-IN')}</strong></div>
        </div>
      </div>
    `).join('');
  },

  computeItemRankings(bookings) {
    const map = new Map();
    bookings.forEach(b => {
      let items = b.items;
      if (typeof items === 'string') {
        try { items = JSON.parse(items); } catch (e) { items = []; }
      }
      if (!Array.isArray(items)) return;

      items.forEach(it => {
        const name = (it.name || it.TestName || it.PackageName || '').trim();
        if (!name) return;
        const isPkg = it.type === 'package' || String(it.code || it.PackageID || '').toUpperCase().startsWith('PKG') || name.toLowerCase().includes('package');
        const prev = map.get(name.toLowerCase()) || {
          name,
          type: isPkg ? 'package' : 'test',
          count: 0,
          revenue: 0
        };
        prev.count += 1;
        prev.revenue += Number(it.price || it.OfferPrice || 0);
        map.set(name.toLowerCase(), prev);
      });
    });

    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  },

  renderTopBooked(typeFilter = 'all') {
    ['all', 'test', 'package'].forEach(t => {
      const btnId = t === 'package' ? 'top-filter-pkg' : `top-filter-${t}`;
      document.getElementById(btnId)?.classList.toggle('active', t === typeFilter);
    });

    const bookings = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
    let rankings = this.computeItemRankings(bookings);

    if (typeFilter !== 'all') {
      rankings = rankings.filter(r => r.type === typeFilter);
    }

    const container = document.getElementById('top-booked-list');
    if (!container) return;

    if (rankings.length === 0) {
      container.innerHTML = `<div class="item-mobile-card" style="text-align:center; color:#64748B;">No booked tests/packages data yet.</div>`;
      return;
    }

    container.innerHTML = rankings.map((r, i) => `
      <div class="item-mobile-card" style="display:flex; justify-content:space-between; align-items:center;">
        <div>
          <span class="status-pill ${r.type === 'package' ? 'status-pending' : 'status-assigned'}" style="margin-bottom:4px;">
            #${i + 1} • ${r.type === 'package' ? 'PACKAGE' : 'TEST'}
          </span>
          <strong style="display:block; font-size:13px;">${r.name}</strong>
          <small style="color:#64748B;">Total Revenue: ₹${r.revenue.toLocaleString('en-IN')}</small>
        </div>
        <div style="text-align:right;">
          <strong style="font-size:18px; color:#078866;">${r.count}</strong>
          <small style="display:block; font-size:10px; color:#64748B;">Bookings</small>
        </div>
      </div>
    `).join('');
  },

  renderCustomersList() {
    const container = document.getElementById('customers-cards-list');
    if (!container) return;

    const customers = JSON.parse(localStorage.getItem('selfcare_admin_customers_cache') || '[]');
    const bookings = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
    const adminTests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || '[]');
    const adminPackages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');

    const query = (document.getElementById('customer-search-input')?.value || '').toLowerCase();
    const dateFilter = document.getElementById('customer-date-filter')?.value || '';

    this.safeSetText('customers-total-badge', customers.length);

    let filtered = customers.filter(c => {
      const matchQuery = !query || `${c.customerId} ${c.name} ${c.phone} ${c.address}`.toLowerCase().includes(query);
      const matchDate = !dateFilter || (c.registeredDate || '').startsWith(dateFilter);
      return matchQuery && matchDate;
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="item-mobile-card" style="text-align:center; color:#64748B;">No customers found for selected filter.</div>`;
      return;
    }

    container.innerHTML = filtered.map(c => {
      const userBills = bookings.filter(b => String(b.patientPhone || '').slice(-10) === c.phone);
      let totalBilled = 0, totalB2b = 0, totalProfit = 0;
      userBills.forEach(b => {
        const fin = this.computeBookingFinancials(b, adminTests, adminPackages);
        totalBilled += fin.revenue;
        totalB2b += fin.b2b;
        totalProfit += fin.profit;
      });

      return `
        <div class="item-mobile-card clickable" onclick="AdminApp.openCustomerFinancialProfile('${c.phone}')">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <strong style="font-size:13.5px; color:#033F33;">👤 ${c.name}</strong>
            <span class="status-pill status-assigned">${userBills.length} Bills</span>
          </div>
          <div style="font-size:11.5px; color:#334155;">
            ID: <code>${c.customerId}</code> • Pass: <code style="background:#FEF3C7; padding:1px 5px; border-radius:4px;">${c.password}</code>
          </div>
          <div style="font-size:11px; color:#64748B; margin-top:3px;">
            📱 ${c.phone} • 📅 Reg: ${c.registeredDate}
          </div>
          <div style="margin-top:8px; padding-top:6px; border-top:1px dashed #CBD5E1; display:flex; justify-content:space-between; font-size:11.5px;">
            <span>Total Bill: <strong>₹${totalBilled.toLocaleString('en-IN')}</strong></span>
            <span class="green-text"><strong>Profit: +₹${totalProfit.toLocaleString('en-IN')} ➔</strong></span>
          </div>
        </div>
      `;
    }).join('');
  },

  clearCustomerDateFilter() {
    const el = document.getElementById('customer-date-filter');
    if (el) el.value = '';
    this.renderCustomersList();
  },

  openCustomerFinancialProfile(phone) {
    const customers = JSON.parse(localStorage.getItem('selfcare_admin_customers_cache') || '[]');
    const bookings = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
    const adminTests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || '[]');
    const adminPackages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');

    const cust = customers.find(c => c.phone === phone) || { name: 'Customer', phone, customerId: `SCD_${phone}`, password: '—' };
    const userBills = bookings.filter(b => String(b.patientPhone || '').slice(-10) === phone);

    let totalBill = 0, totalB2b = 0, totalProfit = 0;
    const billsHtml = userBills.map(b => {
      const fin = this.computeBookingFinancials(b, adminTests, adminPackages);
      totalBill += fin.revenue;
      totalB2b += fin.b2b;
      totalProfit += fin.profit;

      return `
        <div style="background:#F8FAFC; padding:9px; border-radius:9px; border:1px solid #E2E8F0; margin-bottom:7px; font-size:11.5px;">
          <div style="display:flex; justify-content:space-between;">
            <strong>${b.bookingId}</strong>
            <span>${(b.date || '').slice(0, 10)}</span>
          </div>
          <div style="margin-top:4px; display:flex; justify-content:space-between;">
            <span>Bill: <strong>₹${fin.revenue}</strong></span>
            <span class="b2b-color">B2B: ₹${fin.b2b}</span>
            <span class="green-text">Profit: +₹${fin.profit}</span>
          </div>
        </div>
      `;
    }).join('');

    this.safeSetText('cust-modal-title', `${cust.name} (${cust.phone})`);
    document.getElementById('cust-modal-body').innerHTML = `
      <div style="background:#F0FDF9; padding:10px; border-radius:10px; margin-bottom:12px; font-size:12px;">
        <div>Login ID: <strong>${cust.customerId}</strong> • Password: <strong>${cust.password}</strong></div>
        <div style="margin-top:4px;">Address: ${cust.address || 'Chennai'}</div>
      </div>

      <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; text-align:center; margin-bottom:14px;">
        <div style="background:#F8FAFC; padding:10px; border-radius:10px; border:1px solid #CBD5E1;">
          <span style="font-size:10px; color:#64748B;">Total Billed</span><br>
          <strong style="font-size:15px;">₹${totalBill.toLocaleString('en-IN')}</strong>
        </div>
        <div style="background:#FAF5FF; padding:10px; border-radius:10px; border:1px solid #DDD6FE;">
          <span style="font-size:10px; color:#6B21A8;">Total B2B</span><br>
          <strong class="b2b-color" style="font-size:15px;">₹${totalB2b.toLocaleString('en-IN')}</strong>
        </div>
        <div style="background:#ECFDF5; padding:10px; border-radius:10px; border:1px solid #A7F3D0;">
          <span style="font-size:10px; color:#045D49;">Net Profit</span><br>
          <strong class="green-text" style="font-size:15px;">+₹${totalProfit.toLocaleString('en-IN')}</strong>
        </div>
      </div>

      <h4 style="font-size:12px; margin-bottom:8px;">Order-Wise History (${userBills.length})</h4>
      ${billsHtml || '<p style="font-size:12px; color:#64748B;">No orders yet.</p>'}
    `;

    document.getElementById('customer-detail-modal').style.display = 'flex';
  },

  renderTechniciansList() {
    const container = document.getElementById('technicians-card-container');
    if (!container) return;

    const techs = JSON.parse(localStorage.getItem('selfcare_technicians') || '[]');
    container.innerHTML = techs.map((t, idx) => {
      const role = this.inferStaffRole(t);
      return `
        <div class="item-mobile-card">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>${t.name}</strong>
            <span class="status-pill status-assigned">${role} • ${t.status}</span>
          </div>
          <div style="font-size:11.5px; margin:4px 0;">
            ID: <code>${t.id}</code> • Pass: <code style="background:#FEF3C7; padding:1px 5px; border-radius:4px;">${t.pass || 'Hashed'}</code>
          </div>
          <div style="font-size:11px; color:#078866; font-weight:700;">📍 ${t.zone} • 📱 ${t.phone}</div>
          <div style="display:flex; gap:8px; margin-top:8px;">
            <button class="btn-cancel" style="flex:1;" onclick="AdminApp.openEditTechModal(${idx})">✏️ Edit</button>
            <button class="btn-cancel" style="color:#DC2626;" onclick="AdminApp.deleteTechnician(${idx})">🗑️</button>
          </div>
        </div>
      `;
    }).join('');
  },

  async handleCreateTechnician(e) {
    e.preventDefault();
    const role = (document.getElementById('tech-role-select')?.value || 'homecollection').trim().toLowerCase();
    const idInput = document.getElementById('tech-id-input');
    const id = String(idInput?.value || '').trim().toUpperCase() || this.getLocalNextStaffId(role);
    const pass = document.getElementById('tech-pass-input').value.trim();
    const name = document.getElementById('tech-name-input').value.trim();
    const phone = document.getElementById('tech-phone-input').value.trim();
    const zone = document.getElementById('tech-zone-input').value.trim();
    const upiId = document.getElementById('tech-upi-input').value.trim();
    const status = document.getElementById('tech-status-select').value;

    let techs = JSON.parse(localStorage.getItem('selfcare_technicians') || '[]');
    if (techs.some(t => String(t.id || '').toLowerCase() === id.toLowerCase())) {
      this.showToast('ID already exists!');
      return;
    }

    const staffObj = { id, captainId: id, role, name, phone, mobile: phone, zone, pass, password: pass, upiId, status, active: status === 'Active', cashSettledTotal: 0 };
    techs.push(staffObj);
    this.syncDualStaffStorage(techs);

    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      await Api.request('saveTechnician', staffObj, false).catch(() => {});
    }

    document.getElementById('tech-create-form').reset();
    if (document.getElementById('tech-role-select')) {
      document.getElementById('tech-role-select').value = role;
    }
    this.showToast(`Created Staff ID "${id}" (${role}) ✓`);
    this.refreshAllViews();
    this.handleStaffRoleChange(role);
  },

  openEditTechModal(idx) {
    const techs = JSON.parse(localStorage.getItem('selfcare_technicians') || '[]');
    const t = techs[idx];
    if (!t) return;
    document.getElementById('edit-tech-index').value = idx;
    document.getElementById('edit-tech-id').value = t.id;
    const roleEl = document.getElementById('edit-tech-role');
    if (roleEl) roleEl.value = this.inferStaffRole(t);
    document.getElementById('edit-tech-pass').value = t.pass || '';
    document.getElementById('edit-tech-name').value = t.name;
    document.getElementById('edit-tech-phone').value = t.phone;
    document.getElementById('edit-tech-zone').value = t.zone;
    document.getElementById('edit-tech-upi').value = t.upiId || '';
    document.getElementById('edit-tech-status').value = t.status || 'Active';
    document.getElementById('edit-tech-modal').style.display = 'flex';
  },

  async saveEditedTechnician(e) {
    e.preventDefault();
    const idx = Number(document.getElementById('edit-tech-index').value);
    let techs = JSON.parse(localStorage.getItem('selfcare_technicians') || '[]');
    if (!techs[idx]) return;

    const role = (document.getElementById('edit-tech-role')?.value || this.inferStaffRole(techs[idx])).trim().toLowerCase();
    const nextPass = document.getElementById('edit-tech-pass').value.trim();
    const updated = {
      ...techs[idx],
      role,
      pass: nextPass || techs[idx].pass || '',
      password: nextPass || techs[idx].password || '',
      name: document.getElementById('edit-tech-name').value.trim(),
      phone: document.getElementById('edit-tech-phone').value.trim(),
      mobile: document.getElementById('edit-tech-phone').value.trim(),
      zone: document.getElementById('edit-tech-zone').value.trim(),
      upiId: document.getElementById('edit-tech-upi').value.trim(),
      status: document.getElementById('edit-tech-status').value,
      active: document.getElementById('edit-tech-status').value === 'Active'
    };

    techs[idx] = updated;
    this.syncDualStaffStorage(techs);
    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      await Api.request('saveTechnician', updated, false).catch(() => {});
    }

    this.closeModal('edit-tech-modal');
    this.refreshAllViews();
    this.showToast('Staff details & role updated ✓');
  },

  async deleteTechnician(idx) {
    if (!confirm('Delete this Staff / Captain ID?')) return;
    let techs = JSON.parse(localStorage.getItem('selfcare_technicians') || '[]');
    const removed = techs.splice(idx, 1);
    this.syncDualStaffStorage(techs);
    if (removed[0] && navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      await Api.request('deleteTechnician', { id: removed[0].id }, false).catch(() => {});
    }
    this.refreshAllViews();
  },

  syncPublicTestsCache(adminTests) {
    const publicTests = adminTests.map(({ B2BCost, ...rest }) => rest);
    localStorage.setItem('cache_tests', JSON.stringify(publicTests));
    localStorage.setItem('selfcare_tests_db', JSON.stringify(publicTests));
  },

  syncPublicPackagesCache(adminPackages) {
    const publicPackages = adminPackages.map(({ B2BCost, ...rest }) => rest);
    localStorage.setItem('cache_packages', JSON.stringify(publicPackages));
    localStorage.setItem('selfcare_packages_db', JSON.stringify(publicPackages));
  },

  renderTests() {
    const container = document.getElementById('tests-mobile-cards');
    if (!container) return;

    let tests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || '[]');
    this.safeSetText('tests-count-badge', tests.length);

    const query = (document.getElementById('test-search-filter')?.value || '').toLowerCase();
    if (query) tests = tests.filter(t => `${t.TestName} ${t.TestCode} ${t.TestID}`.toLowerCase().includes(query));

    if (tests.length === 0) {
      container.innerHTML = `<div class="item-mobile-card" style="text-align:center; color:#64748B;">No tests found in backend.</div>`;
      return;
    }

    container.innerHTML = tests.map(t => {
      const profit = Math.max(0, Number(t.OfferPrice || 0) - Number(t.B2BCost || 0));
      return `
        <div class="item-mobile-card">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <code>${t.TestID} • ${t.TestCode}</code>
            <span class="status-pill status-assigned">${t.Status || 'Active'}</span>
          </div>
          <strong style="display:block; font-size:13.5px; margin:4px 0;">🧪 ${t.TestName}</strong>
          <div style="font-size:11.5px; display:flex; justify-content:space-between; background:#F8FAFC; padding:7px; border-radius:8px; margin:6px 0;">
            <span>MRP: <s class="strikethrough">₹${t.MRP}</s></span>
            <span>Price: <strong class="green-text">₹${t.OfferPrice}</strong></span>
            <span>B2B: <strong class="b2b-color">₹${t.B2BCost}</strong></span>
            <span>Profit: <strong class="green-text">+₹${profit}</strong></span>
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn-cancel" style="flex:1;" onclick="AdminApp.openTestModal('edit', '${t.TestID}')">✏️ Edit</button>
            <button class="btn-cancel" style="color:#DC2626;" onclick="AdminApp.deleteTest('${t.TestID}')">🗑️</button>
          </div>
        </div>
      `;
    }).join('');
  },

  openTestModal(action, testId = null) {
    document.getElementById('test-backend-form').reset();
    if (action === 'add') {
      this.editingTestId = null;
      document.getElementById('test-modal-title').innerText = '+ Add Diagnostic Test';
      document.getElementById('t-TestID').value = 'T' + Date.now().toString().slice(-4);
      document.getElementById('t-TestID').readOnly = false;
    } else {
      this.editingTestId = testId;
      document.getElementById('test-modal-title').innerText = '✏️ Edit Test: ' + testId;
      const tests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || '[]');
      const t = tests.find(item => item.TestID === testId);
      if (!t) return;
      document.getElementById('t-TestID').value = t.TestID;
      document.getElementById('t-TestID').readOnly = true;
      document.getElementById('t-TestCode').value = t.TestCode || '';
      document.getElementById('t-TestName').value = t.TestName || '';
      document.getElementById('t-Category').value = t.Category || '';
      document.getElementById('t-SampleType').value = t.SampleType || 'Blood';
      document.getElementById('t-FastingRequired').value = t.FastingRequired || 'No';
      document.getElementById('t-TAT').value = t.TAT || 'Same Day';
      document.getElementById('t-MRP').value = t.MRP || 0;
      document.getElementById('t-OfferPrice').value = t.OfferPrice || 0;
      document.getElementById('t-B2BCost').value = t.B2BCost || 0;
      document.getElementById('t-Status').value = t.Status || 'Active';
    }
    document.getElementById('test-edit-modal').style.display = 'flex';
  },

  async saveTestRecord(e) {
    e.preventDefault();
    let tests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || '[]');
    const record = {
      TestID: document.getElementById('t-TestID').value.trim(),
      TestCode: document.getElementById('t-TestCode').value.trim(),
      TestName: document.getElementById('t-TestName').value.trim(),
      Category: document.getElementById('t-Category').value.trim(),
      SampleType: document.getElementById('t-SampleType').value.trim(),
      FastingRequired: document.getElementById('t-FastingRequired').value,
      TAT: document.getElementById('t-TAT').value.trim(),
      MRP: Number(document.getElementById('t-MRP').value),
      OfferPrice: Number(document.getElementById('t-OfferPrice').value),
      B2BCost: Number(document.getElementById('t-B2BCost').value),
      Status: document.getElementById('t-Status').value
    };

    if (this.editingTestId) {
      const idx = tests.findIndex(t => t.TestID === this.editingTestId);
      if (idx !== -1) tests[idx] = record;
    } else {
      tests.unshift(record);
    }

    localStorage.setItem('selfcare_tests_admin_db', JSON.stringify(tests));
    this.syncPublicTestsCache(tests);
    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      await Api.request('saveTest', record, false).catch(() => {});
    }

    this.closeModal('test-edit-modal');
    this.renderTests();
    this.showToast(`Test "${record.TestName}" saved to Backend ✓`);
  },

  async deleteTest(testId) {
    if (!confirm(`Delete test ${testId}?`)) return;
    let tests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || '[]').filter(t => t.TestID !== testId);
    localStorage.setItem('selfcare_tests_admin_db', JSON.stringify(tests));
    this.syncPublicTestsCache(tests);
    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      await Api.request('deleteTest', { testId }, false).catch(() => {});
    }
    this.renderTests();
  },

  renderPackages() {
    const container = document.getElementById('packages-mobile-cards');
    if (!container) return;

    let packages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');
    this.safeSetText('packages-count-badge', packages.length);

    const query = (document.getElementById('package-search-filter')?.value || '').toLowerCase();
    if (query) packages = packages.filter(p => `${p.PackageName} ${p.PackageCode} ${p.PackageID}`.toLowerCase().includes(query));

    if (packages.length === 0) {
      container.innerHTML = `<div class="item-mobile-card" style="text-align:center; color:#64748B;">No packages found in backend.</div>`;
      return;
    }

    container.innerHTML = packages.map(p => {
      const profit = Math.max(0, Number(p.OfferPrice || 0) - Number(p.B2BCost || 0));
      return `
        <div class="item-mobile-card">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <code>${p.PackageID} • ${p.PackageCode}</code>
            <span class="status-pill status-assigned">${p.Featured === 'TRUE' ? '⭐ FEATURED' : p.Status}</span>
          </div>
          <strong style="display:block; font-size:13.5px; margin:4px 0;">📦 ${p.PackageName}</strong>
          <div style="font-size:11px; color:#64748B;">${p.Parameters || ''}</div>
          <div style="font-size:11.5px; display:flex; justify-content:space-between; background:#F8FAFC; padding:7px; border-radius:8px; margin:6px 0;">
            <span>MRP: <s class="strikethrough">₹${p.MRP}</s></span>
            <span>Price: <strong class="green-text">₹${p.OfferPrice}</strong></span>
            <span>B2B: <strong class="b2b-color">₹${p.B2BCost}</strong></span>
            <span>Profit: <strong class="green-text">+₹${profit}</strong></span>
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn-cancel" style="flex:1;" onclick="AdminApp.openPackageModal('edit', '${p.PackageID}')">✏️ Edit</button>
            <button class="btn-cancel" style="color:#DC2626;" onclick="AdminApp.deletePackage('${p.PackageID}')">🗑️</button>
          </div>
        </div>
      `;
    }).join('');
  },

  openPackageModal(action, packageId = null) {
    document.getElementById('package-backend-form').reset();
    if (action === 'add') {
      this.editingPackageId = null;
      document.getElementById('package-modal-title').innerText = '+ Add Health Package';
      document.getElementById('p-PackageID').value = 'PKG_' + Date.now().toString().slice(-4);
      document.getElementById('p-PackageID').readOnly = false;
    } else {
      this.editingPackageId = packageId;
      document.getElementById('package-modal-title').innerText = '✏️ Edit Package: ' + packageId;
      const packages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');
      const p = packages.find(item => item.PackageID === packageId);
      if (!p) return;
      document.getElementById('p-PackageID').value = p.PackageID;
      document.getElementById('p-PackageID').readOnly = true;
      document.getElementById('p-PackageCode').value = p.PackageCode || '';
      document.getElementById('p-PackageName').value = p.PackageName || '';
      document.getElementById('p-Category').value = p.Category || '';
      document.getElementById('p-Parameters').value = p.Parameters || '';
      document.getElementById('p-TestIDs').value = p.TestIDs || '';
      document.getElementById('p-MRP').value = p.MRP || 0;
      document.getElementById('p-OfferPrice').value = p.OfferPrice || 0;
      document.getElementById('p-B2BCost').value = p.B2BCost || 0;
      document.getElementById('p-Featured').value = p.Featured || 'FALSE';
      document.getElementById('p-Status').value = p.Status || 'Active';
    }
    document.getElementById('package-edit-modal').style.display = 'flex';
  },

  async savePackageRecord(e) {
    e.preventDefault();
    let packages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');
    const record = {
      PackageID: document.getElementById('p-PackageID').value.trim(),
      PackageCode: document.getElementById('p-PackageCode').value.trim(),
      PackageName: document.getElementById('p-PackageName').value.trim(),
      Category: document.getElementById('p-Category').value.trim(),
      Parameters: document.getElementById('p-Parameters').value.trim(),
      TestIDs: document.getElementById('p-TestIDs').value.trim(),
      MRP: Number(document.getElementById('p-MRP').value),
      OfferPrice: Number(document.getElementById('p-OfferPrice').value),
      B2BCost: Number(document.getElementById('p-B2BCost').value),
      Featured: document.getElementById('p-Featured').value,
      Status: document.getElementById('p-Status').value
    };

    if (this.editingPackageId) {
      const idx = packages.findIndex(p => p.PackageID === this.editingPackageId);
      if (idx !== -1) packages[idx] = record;
    } else {
      packages.unshift(record);
    }

    localStorage.setItem('selfcare_packages_admin_db', JSON.stringify(packages));
    this.syncPublicPackagesCache(packages);
    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      await Api.request('savePackage', record, false).catch(() => {});
    }

    this.closeModal('package-edit-modal');
    this.renderPackages();
    this.showToast(`Package "${record.PackageName}" saved to Backend ✓`);
  },

  async deletePackage(packageId) {
    if (!confirm(`Delete package ${packageId}?`)) return;
    let packages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]').filter(p => p.PackageID !== packageId);
    localStorage.setItem('selfcare_packages_admin_db', JSON.stringify(packages));
    this.syncPublicPackagesCache(packages);
    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      await Api.request('deletePackage', { packageId }, false).catch(() => {});
    }
    this.renderPackages();
  },

  initPackageMappingEngine() {
    const select = document.getElementById('map-target-package-select');
    if (!select) return;
    const packages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');
    select.innerHTML = packages.map(p => `<option value="${p.PackageID}">${p.PackageName}</option>`).join('');
    if (packages.length > 0) {
      this.currentPackageMappingId = packages[0].PackageID;
      this.handlePackageMappingSelection(packages[0].PackageID);
    }
  },

  handlePackageMappingSelection(pkgId) {
    this.currentPackageMappingId = pkgId;
    const packages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');
    const tests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || '[]');
    const pkg = packages.find(p => p.PackageID === pkgId);
    if (!pkg) return;

    const bundledIds = (pkg.TestIDs || '').split(',').map(s => s.trim()).filter(Boolean);
    document.getElementById('map-available-tests-list').innerHTML = tests.filter(t => !bundledIds.includes(t.TestID)).map(t => `
      <label class="mapping-item">
        <input type="checkbox" value="${t.TestID}" class="map-avail-chk">
        <span>${t.TestName} (₹${t.OfferPrice})</span>
      </label>
    `).join('');

    let totalMrp = 0, totalB2b = 0;
    document.getElementById('map-bundled-tests-list').innerHTML = bundledIds.map(tid => {
      const m = tests.find(t => t.TestID === tid);
      if (m) { totalMrp += Number(m.MRP || 0); totalB2b += Number(m.B2BCost || 0); }
      return `
        <div class="mapping-item" style="justify-content:space-between;">
          <span>${m ? m.TestName : tid}</span>
          <button class="btn-cancel" style="padding:2px 6px; color:#DC2626;" onclick="AdminApp.removeSingleTestFromPackage('${tid}')">✕</button>
        </div>
      `;
    }).join('');

    document.getElementById('map-selection-summary').innerHTML = `Tests: <strong>${bundledIds.length}</strong> | MRP: <strong>₹${totalMrp}</strong> | B2B: <strong>₹${totalB2b}</strong>`;
  },

  addSelectedTestsToPackage() {
    const newIds = Array.from(document.querySelectorAll('.map-avail-chk:checked')).map(c => c.value);
    let packages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');
    const idx = packages.findIndex(p => p.PackageID === this.currentPackageMappingId);
    if (idx === -1) return;
    const existing = (packages[idx].TestIDs || '').split(',').map(s => s.trim()).filter(Boolean);
    packages[idx].TestIDs = Array.from(new Set([...existing, ...newIds])).join(', ');
    localStorage.setItem('selfcare_packages_admin_db', JSON.stringify(packages));
    this.handlePackageMappingSelection(this.currentPackageMappingId);
  },

  removeSingleTestFromPackage(testId) {
    let packages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');
    const idx = packages.findIndex(p => p.PackageID === this.currentPackageMappingId);
    if (idx === -1) return;
    packages[idx].TestIDs = (packages[idx].TestIDs || '').split(',').map(s => s.trim()).filter(id => id && id !== testId).join(', ');
    localStorage.setItem('selfcare_packages_admin_db', JSON.stringify(packages));
    this.handlePackageMappingSelection(this.currentPackageMappingId);
  },

  async savePackageTestMapping() {
    const packages = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');
    const pkg = packages.find(p => p.PackageID === this.currentPackageMappingId);
    if (!pkg) return;
    this.syncPublicPackagesCache(packages);
    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      await Api.request('savePackage', pkg, false).catch(() => {});
    }
    this.showToast('Package mapping saved to Backend ✓');
  },

  populateReportBookingSelect() {
    const select = document.getElementById('report-booking-select');
    if (!select) return;
    const bookings = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
    select.innerHTML = '<option value="">-- Choose Booking ID --</option>' +
      bookings.map(b => `<option value="${b.bookingId}">${b.bookingId} - ${b.patientName}</option>`).join('');
  },

  autofillReportPatient(bookingId) {
    const bookings = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
    const b = bookings.find(item => item.bookingId === bookingId);
    if (b) {
      document.getElementById('report-patient-info').value = `${b.patientName} (${b.patientPhone})`;
    }
  },

  previewReportFile(input) {
    if (input.files && input.files[0]) {
      document.getElementById('upload-file-label').innerHTML = `Selected: <strong>${input.files[0].name}</strong>`;
    }
  },

  readFileAsDataUrl(file) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  },

  syncBookingReportAcrossCaches(bookingId, reportUrl, doctor, clinicalStatus) {
    const cleanId = String(bookingId || '').trim().toUpperCase();
    const keys = ['selfcare_bookings_db', 'selfcare_recent_bookings', 'selfcare_all_bookings'];
    let patientPhone = '';

    keys.forEach(key => {
      try {
        const list = JSON.parse(localStorage.getItem(key) || '[]');
        if (!Array.isArray(list)) return;
        let changed = false;
        const updated = list.map(b => {
          if (!b || String(b.bookingId || '').trim().toUpperCase() !== cleanId) return b;
          changed = true;
          patientPhone = String(b.patientPhone || b.mobile || '').replace(/\D/g, '').slice(-10) || patientPhone;
          return {
            ...b,
            brandedReportUrl: reportUrl,
            reportUrl: reportUrl,
            reportPdfUrl: reportUrl,
            reportType: 'Branded Report',
            reportStatus: 'Report Ready',
            bookingStatus: 'REPORT_READY',
            currentStage: 5,
            reportDoctor: doctor || b.reportDoctor || '',
            clinicalStatus: clinicalStatus || b.clinicalStatus || '',
            updatedAt: new Date().toISOString()
          };
        });
        if (changed) localStorage.setItem(key, JSON.stringify(updated));
      } catch (e) {}
    });

    if (patientPhone) {
      const pKey = `selfcare_bookings_${patientPhone}`;
      try {
        const pList = JSON.parse(localStorage.getItem(pKey) || '[]');
        if (Array.isArray(pList)) {
          const updated = pList.map(b => {
            if (!b || String(b.bookingId || '').trim().toUpperCase() !== cleanId) return b;
            return {
              ...b,
              brandedReportUrl: reportUrl,
              reportUrl: reportUrl,
              reportPdfUrl: reportUrl,
              reportType: 'Branded Report',
              reportStatus: 'Report Ready',
              bookingStatus: 'REPORT_READY',
              currentStage: 5,
              updatedAt: new Date().toISOString()
            };
          });
          localStorage.setItem(pKey, JSON.stringify(updated));
        }
      } catch (e) {}
    }
  },

  async handleReportSubmit(e) {
    e.preventDefault();
    const bookingId = document.getElementById('report-booking-select').value;
    const fileInput = document.getElementById('report-file-input');
    const directLink = document.getElementById('report-link-input').value.trim();
    const doctor = document.getElementById('report-doctor-input').value.trim();
    const clinicalStatus = document.getElementById('report-status-input').value;

    let reportUrl = directLink || '';
    if (fileInput.files && fileInput.files[0]) {
      const base64Report = await this.readFileAsDataUrl(fileInput.files[0]);
      if (base64Report) reportUrl = base64Report;
    }
    if (!reportUrl || !bookingId) return;

    this.syncBookingReportAcrossCaches(bookingId, reportUrl, doctor, clinicalStatus);

    if (navigator.onLine && typeof Api !== 'undefined' && Api.request) {
      await Api.request('uploadReport', {
        bookingId,
        reportUrl,
        brandedReportUrl: reportUrl,
        reportPdfUrl: reportUrl,
        reportType: 'Branded Report',
        reportStatus: 'Report Ready',
        doctor,
        clinicalStatus
      }, false).catch(() => {});
    }

    this.showToast(`Branded report for ${bookingId} published ✓`);
    document.getElementById('report-upload-form').reset();
    this.refreshAllViews();
  },

  renderCarousel() {
    const container = document.getElementById('carousel-cards-list');
    if (!container) return;
    const banners = JSON.parse(localStorage.getItem('selfcare_carousel_db') || '[]');
    container.innerHTML = banners.map((b, idx) => `
      <div class="item-mobile-card">
        <strong>${b.title}</strong>
        <p style="font-size:11px; color:#64748B;">${b.subtitle || ''}</p>
        <div style="display:flex; justify-content:space-between; margin-top:8px;">
          <span class="status-pill status-assigned">${b.status}</span>
          <button class="btn-cancel" style="color:#DC2626;" onclick="AdminApp.deleteCarouselBanner(${idx})">Delete</button>
        </div>
      </div>
    `).join('');
  },

  openCarouselModal() {
    document.getElementById('carousel-form').reset();
    document.getElementById('carousel-edit-modal').style.display = 'flex';
  },

  saveCarouselBanner(e) {
    e.preventDefault();
    const banners = JSON.parse(localStorage.getItem('selfcare_carousel_db') || '[]');
    banners.push({
      id: 'BAN_' + Date.now(),
      title: document.getElementById('banner-title-input').value.trim(),
      subtitle: document.getElementById('banner-subtitle-input').value.trim(),
      image: document.getElementById('banner-img-input').value.trim(),
      link: document.getElementById('banner-link-input').value.trim(),
      status: document.getElementById('banner-status-input').value
    });
    localStorage.setItem('selfcare_carousel_db', JSON.stringify(banners));
    this.closeModal('carousel-edit-modal');
    this.renderCarousel();
  },

  deleteCarouselBanner(idx) {
    const banners = JSON.parse(localStorage.getItem('selfcare_carousel_db') || '[]');
    banners.splice(idx, 1);
    localStorage.setItem('selfcare_carousel_db', JSON.stringify(banners));
    this.renderCarousel();
  },

  populateSocialItemSelect() {
    const select = document.getElementById('social-share-item-select');
    if (!select) return;
    const tests = JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || '[]');
    const pkgs = JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]');
    let html = '<option value="">-- Choose Test / Package --</option>';
    pkgs.forEach(p => html += `<option value="pkg_${p.PackageID}">[Package] ${p.PackageName} (₹${p.OfferPrice})</option>`);
    tests.forEach(t => html += `<option value="test_${t.TestID}">[Test] ${t.TestName} (₹${t.OfferPrice})</option>`);
    select.innerHTML = html;
  },

  prepareSocialSharePreview() {
    const val = document.getElementById('social-share-item-select').value;
    if (!val) return;
    const [type, id] = val.split('_');
    const item = type === 'pkg'
      ? JSON.parse(localStorage.getItem('selfcare_packages_admin_db') || '[]').find(x => x.PackageID === id)
      : JSON.parse(localStorage.getItem('selfcare_tests_admin_db') || '[]').find(x => x.TestID === id);
    if (!item) return;

    const title = item.TestName || item.PackageName;
    document.getElementById('social-share-msg').value =
      `🌟 Selfcare Diagnostics Offer!\n\nGet ${title} at just ₹${item.OfferPrice} (MRP: ₹${item.MRP}).\nBook home pickup: https://selfcarediagnostics.in?ref=${id}`;
  },

  shareOnWhatsApp() {
    const phone = (typeof Config !== 'undefined' && Config.SUPPORT_PHONE) ? Config.SUPPORT_PHONE : '917010174890';
    const text = encodeURIComponent(document.getElementById('social-share-msg').value);
    window.open(`https://wa.me/${phone}?text=${text}`, '_blank');
  },

  copyInstagramCaption() {
    navigator.clipboard.writeText(document.getElementById('social-share-msg').value);
    this.showToast('Caption copied ✓');
  },

  toggleDrawer() {
    document.getElementById('admin-drawer')?.classList.toggle('open');
    document.getElementById('admin-drawer-overlay')?.classList.toggle('active');
  },

  closeDrawer() {
    document.getElementById('admin-drawer')?.classList.remove('open');
    document.getElementById('admin-drawer-overlay')?.classList.remove('active');
  },

  switchTab(tabId) {
    document.querySelectorAll('.admin-tab-content').forEach(el => el.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
    document.getElementById(tabId)?.classList.add('active');
    document.querySelector(`.nav-item[data-tab="${tabId}"]`)?.classList.add('active');

    this.closeDrawer();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  safeSetText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  },

  showToast(message) {
    const container = document.getElementById('admin-toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'admin-toast';
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
  },

  closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  },

  async forceSyncCloud() {
    this.showToast('Syncing all data with Backend...');
    await this.syncEverythingFromBackend();
    this.refreshAllViews();
    this.showToast('Backend Sync Complete ✓');
  },

  async logout() {
    if (!confirm('Log out from Admin OS?')) return;

    if (typeof Auth !== 'undefined' && typeof Auth.logout === 'function') {
      await Auth.logout({ redirect: true });
      return;
    }

    [
      'scd_session_token',
      'scd_session_hint',
      'selfcare_active_user',
      'selfcare_user_role',
      'selfcare_auth_token',
      'selfcare_permanent_user',
      'selfcare_customer_profile',
      'selfcare_active_tech',
      'selfcare_active_technician',
      'selfcare_captain_session',
      'selfcare_tech_workspace',
      'selfcare_bookings_db',
      'selfcare_admin_customers_cache'
    ].forEach(k => localStorage.removeItem(k));
    window.location.replace('login.html?logout=true');
  }
};

document.addEventListener('DOMContentLoaded', () => AdminApp.init());
