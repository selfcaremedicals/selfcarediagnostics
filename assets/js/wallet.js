/* file: assets/js/wallet.js */
const WalletApp = {
  SINGLE_VISIT_FEE: 200,
  WITHDRAW_START_HOUR: 19, // 7:00 PM
  WITHDRAW_END_HOUR: 21,   // 9:00 PM
  currentCaptain: null,
  completedTrips: [],
  windowTimer: null,
  wallet: {
    availableBalance: 0,
    totalEarned: 0,
    totalPaidOut: 0,
    codCashHeld: 0,
    codPendingSinceDate: '',
    cashSettlementStatus: 'PENDING',
    lastSettlementRef: '',
    lastSettledAt: '',
    bank: { holderName: '', upiId: '', accountNo: '', ifsc: '' },
    ledger: []
  },

  getSupportWhatsAppNumber() {
    const raw = (typeof Config !== 'undefined' && (Config.SUPPORT_WHATSAPP || Config.WHATSAPP_NUMBER || Config.ADMIN_WHATSAPP)) || '917010174890';
    return String(raw).replace(/\D/g, '') || '917010174890';
  },

  getFormattedSupportWhatsApp() {
    const digits = this.getSupportWhatsAppNumber();
    return digits.startsWith('91') && digits.length === 12
      ? `+91 ${digits.slice(2)}`
      : `+${digits}`;
  },

  getRazorpayKeyId() {
    const cfgKey = (typeof Config !== 'undefined' && (Config.RAZORPAY_KEY_ID || Config.RAZORPAY_KEY)) || '';
    return String(cfgKey || '').trim() || 'rzp_live_Tq9S3sQhh5B3hW';
  },

  async hydrateCaptainFromAuth() {
    if (typeof Auth === 'undefined' || typeof Auth.checkSession !== 'function') return null;
    try {
      const sess = await Auth.checkSession().catch(() => null);
      if (!sess || !sess.authenticated || String(sess.accountType || '').toUpperCase() !== 'STAFF') {
        return null;
      }
      const role = String(sess.role || 'homecollection').toLowerCase();
      if (role === 'technician' || role === 'lab') {
        window.location.replace('technician.html');
        return null;
      }
      const id = sess.activeId || sess.user?.staffId || sess.user?.userId || 'SCDTECH001';
      const prof = JSON.parse(localStorage.getItem(`selfcare_hc_profile_${id}`) || '{}');
      return {
        id,
        name: prof.name || sess.user?.name || 'Selfcare Captain',
        age: prof.age || '',
        gender: prof.gender || 'Male',
        mobile: prof.mobile || '',
        upiId: prof.upiId || '',
        upiHolderName: prof.upiHolderName || prof.name || sess.user?.name || 'Selfcare Captain',
        accountNo: prof.accountNo || '',
        ifsc: prof.ifsc || ''
      };
    } catch (e) {
      return null;
    }
  },

  async init() {
    this.currentCaptain = this.getSavedCaptainSession() || await this.hydrateCaptainFromAuth();
    if (!this.currentCaptain) {
      window.location.replace('login.html');
      return;
    }
    this.loadData();
    this.syncBookingLockFlag();
    this.render();
    this.syncFromServer();

    this.windowTimer = setInterval(() => this.render(), 30000);
  },

  getSavedCaptainSession() {
    try {
      const raw = localStorage.getItem('selfcare_captain_session') || localStorage.getItem('selfcare_active_tech');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const id = parsed?.id || parsed?.staffId || parsed?.captainId;
      if (!id) return null;
      const prof = JSON.parse(localStorage.getItem(`selfcare_hc_profile_${id}`) || '{}');
      return {
        id,
        name: prof.name || parsed.name || 'Selfcare Captain',
        age: prof.age || parsed.age || '',
        gender: prof.gender || parsed.gender || 'Male',
        mobile: prof.mobile || parsed.mobile || '',
        upiId: prof.upiId || parsed.upiId || '',
        upiHolderName: prof.upiHolderName || parsed.upiHolderName || parsed.name || '',
        accountNo: prof.accountNo || parsed.accountNo || '',
        ifsc: prof.ifsc || parsed.ifsc || ''
      };
    } catch (e) {
      return null;
    }
  },

  getLocalYmd(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },

  loadData() {
    try {
      const wRaw = localStorage.getItem(`selfcare_hc_wallet_${this.currentCaptain.id}`);
      if (wRaw) {
        const parsed = JSON.parse(wRaw);
        this.wallet = {
          ...this.wallet,
          ...parsed,
          codCashHeld: Math.max(0, Number(parsed.codCashHeld || 0))
        };
      }
      const cRaw = localStorage.getItem(`selfcare_hc_completed_${this.currentCaptain.id}`);
      if (cRaw) this.completedTrips = JSON.parse(cRaw);
    } catch (e) {}
  },

  syncBookingLockFlag() {
    const due = Math.max(0, Number(this.wallet.codCashHeld || 0));
    const isLocked = due > 0;
    const lockPayload = {
      captainId: this.currentCaptain.id,
      locked: isLocked,
      pendingCash: due,
      reason: isLocked ? `Settle ₹${due} collected cash before taking new bookings` : '',
      updatedAt: new Date().toISOString()
    };
    try {
      localStorage.setItem(`selfcare_captain_booking_lock_${this.currentCaptain.id}`, JSON.stringify(lockPayload));
      localStorage.setItem('selfcare_active_booking_lock', JSON.stringify(lockPayload));
    } catch (e) {}
  },

  saveWalletData() {
    this.wallet.codCashHeld = Math.max(0, Number(this.wallet.codCashHeld || 0));
    localStorage.setItem(`selfcare_hc_wallet_${this.currentCaptain.id}`, JSON.stringify(this.wallet));
    this.syncBookingLockFlag();
    this.render();
  },

  getTotalLifetimeCashCollected() {
    return (this.completedTrips || []).reduce((sum, t) => {
      if (t && t.isCash) {
        return sum + Number(t.finalAmount || t.totalAmount || 0);
      }
      return sum;
    }, 0);
  },

  applyVerifiedSettlement({ refId, sourceLabel, amountSettled, settledAt }) {
    const clearedAmt = Number(amountSettled || this.wallet.codCashHeld || 0);
    if (clearedAmt <= 0 && Number(this.wallet.codCashHeld || 0) <= 0) return;

    this.wallet.codCashHeld = 0;
    this.wallet.codPendingSinceDate = '';
    this.wallet.cashSettlementStatus = 'CASH_SETTLED';
    this.wallet.lastSettlementRef = refId;
    this.wallet.lastSettledAt = settledAt || new Date().toISOString();

    this.wallet.ledger.unshift({
      id: refId,
      type: 'SETTLED',
      title: `SETTLED • ${sourceLabel}`,
      sub: `Ref: ${refId} • Bookings & Wallet Unlocked`,
      amount: clearedAmt,
      date: this.wallet.lastSettledAt
    });

    this.saveWalletData();
  },

  async syncFromServer() {
    const due = Math.max(0, Number(this.wallet.codCashHeld || 0));
    if (due <= 0) return;

    try {
      const settleMap = JSON.parse(localStorage.getItem('selfcare_tech_cash_settlement_status') || '{}');
      const localAdminEntry = settleMap[this.currentCaptain.id];
      if (localAdminEntry && Number(localAdminEntry.cashInHand) === 0 && localAdminEntry.settledAt) {
        const settleRef = `ADMIN_${localAdminEntry.settledAt}`;
        const isNewerThanLast = !this.wallet.lastSettledAt || new Date(localAdminEntry.settledAt) > new Date(this.wallet.lastSettledAt);
        if (isNewerThanLast && settleRef !== this.wallet.lastSettlementRef) {
          this.applyVerifiedSettlement({
            refId: settleRef,
            sourceLabel: 'Cash Settled by Admin',
            amountSettled: due,
            settledAt: localAdminEntry.settledAt
          });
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
          const lifetimeCash = this.getTotalLifetimeCashCollected();

          const isSettledInSheet =
            (sheetStatus === 'cash settled' || sheetStatus === 'cash_settled' || sheetStatus === 'settled') &&
            sheetSettledAt !== '' &&
            (!this.wallet.lastSettledAt || new Date(sheetSettledAt) > new Date(this.wallet.lastSettledAt)) &&
            (lifetimeCash === 0 || sheetSettledTotal >= lifetimeCash);

          if (isSettledInSheet) {
            const settleRef = `ADMIN_${sheetSettledAt}`;
            this.applyVerifiedSettlement({
              refId: settleRef,
              sourceLabel: 'Cash Settled by Admin',
              amountSettled: due,
              settledAt: sheetSettledAt
            });
            if (typeof Utils !== 'undefined' && Utils.showToast) {
              Utils.showToast('Admin confirmed your cash settlement! Bookings unlocked.', 'success');
            }
          }
        }
      }
    } catch (e) {}
  },

  isWithinWithdrawalWindow(now = new Date()) {
    const hr = now.getHours();
    return hr >= this.WITHDRAW_START_HOUR && hr < this.WITHDRAW_END_HOUR;
  },

  getTodayEarnedAmount() {
    const todayYmd = this.getLocalYmd(new Date());
    return (this.completedTrips || []).reduce((sum, t) => {
      const d = new Date(t.completedAt || t.collectionDate || 0);
      if (!isNaN(d.getTime()) && this.getLocalYmd(d) === todayYmd) {
        return sum + Number(t.techEarning || this.SINGLE_VISIT_FEE);
      }
      return sum;
    }, 0);
  },

  renderPeriodStats() {
    const now = new Date();
    const todayYmd = this.getLocalYmd(now);
    const weekStart = new Date(now);
    const dow = weekStart.getDay();
    weekStart.setDate(now.getDate() + (dow === 0 ? -6 : 1 - dow));
    weekStart.setHours(0, 0, 0, 0);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    weekEnd.setHours(23, 59, 59, 999);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

    let dC = 0, dE = 0, wC = 0, wE = 0, mC = 0, mE = 0;
    (this.completedTrips || []).forEach(t => {
      const d = new Date(t.completedAt || t.collectionDate || 0);
      if (isNaN(d.getTime())) return;
      const earn = Number(t.techEarning || this.SINGLE_VISIT_FEE);
      if (this.getLocalYmd(d) === todayYmd) { dC++; dE += earn; }
      if (d >= weekStart && d <= weekEnd) { wC++; wE += earn; }
      if (d >= monthStart && d <= monthEnd) { mC++; mE += earn; }
    });

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('hc-w-day-cnt', `${dC} ${dC === 1 ? 'Visit' : 'Visits'}`);
    set('hc-w-day-amt', `₹${dE.toLocaleString('en-IN')}`);
    set('hc-w-week-cnt', `${wC} ${wC === 1 ? 'Visit' : 'Visits'}`);
    set('hc-w-week-amt', `₹${wE.toLocaleString('en-IN')}`);
    set('hc-w-month-cnt', `${mC} ${mC === 1 ? 'Visit' : 'Visits'}`);
    set('hc-w-month-amt', `₹${mE.toLocaleString('en-IN')}`);
  },

  render() {
    const w = this.wallet;
    const rawBal = Math.floor(Number(w.availableBalance || 0));
    const withdrawable = Math.max(0, rawBal);
    const balDisplay = rawBal < 0 ? `-₹${Math.abs(rawBal)}` : `₹${rawBal}`;
    const codDue = Math.max(0, Number(w.codCashHeld || 0));
    const hasPendingCash = codDue > 0;
    const todayEarned = this.getTodayEarnedAmount();
    const inWindow = this.isWithinWithdrawalWindow();

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('w-header-bal', balDisplay);
    set('hc-wallet-avail', balDisplay);
    const availEl = document.getElementById('hc-wallet-avail');
    if (availEl) availEl.style.color = rawBal < 0 ? '#DC2626' : '';

    set('hc-wallet-total', `₹${w.totalEarned || 0}`);
    set('hc-wallet-today-hold', `₹${todayEarned}`);

    const lockBanner = document.getElementById('hc-booking-lock-alert');
    if (lockBanner) {
      lockBanner.style.display = hasPendingCash ? 'flex' : 'none';
      set('hc-lock-cash-amt', `₹${codDue}`);
    }

    const codEl = document.getElementById('hc-wallet-cod');
    if (codEl) {
      codEl.innerHTML = hasPendingCash
        ? `<span style="color:#DC2626; font-weight:900;">₹${codDue} • Pending</span>`
        : `<span style="color:#059669; font-weight:900;">₹0 • ✅ Settled</span>`;
    }

    const noteEl = document.getElementById('hc-withdraw-window-note');
    if (noteEl) {
      if (rawBal < 0) {
        noteEl.style.color = '#DC2626';
        noteEl.textContent = `⚠️ Penalty Due (${balDisplay}) • Auto-adjusted on next trip`;
      } else if (hasPendingCash) {
        noteEl.style.color = '#DC2626';
        noteEl.textContent = `🔒 Locked • Settle ₹${codDue} Cash First`;
      } else if (inWindow) {
        noteEl.style.color = '#059669';
        noteEl.textContent = '✅ Withdrawal Window OPEN (7:00 PM – 9:00 PM)';
      } else {
        noteEl.style.color = '#D97706';
        noteEl.textContent = '⏰ Opens Strictly 7:00 PM – 9:00 PM Daily';
      }
    }

    const codBox = document.getElementById('hc-cod-settle-box');
    set('hc-cod-due-inline', `₹${codDue}`);
    if (codBox) codBox.style.display = hasPendingCash ? 'flex' : 'none';

    const btn = document.getElementById('hc-withdraw-main-btn');
    if (btn) {
      if (hasPendingCash) {
        btn.disabled = true;
        btn.style.opacity = '0.50';
        btn.textContent = `🔒 Settle ₹${codDue} Cash First`;
      } else if (!inWindow) {
        btn.disabled = true;
        btn.style.opacity = '0.55';
        btn.textContent = '⏰ Open 7:00 PM – 9:00 PM Only';
      } else if (withdrawable < this.SINGLE_VISIT_FEE) {
        btn.disabled = true;
        btn.style.opacity = '0.55';
        btn.textContent = `Min ₹${this.SINGLE_VISIT_FEE} Balance Required`;
      } else {
        btn.disabled = false;
        btn.style.opacity = '1';
        btn.textContent = `Withdraw ₹${withdrawable} ➔`;
      }
    }

    const upiVal = w.bank?.upiId || this.currentCaptain?.upiId;
    set('hc-linked-upi-text', upiVal ? `${upiVal} (${this.currentCaptain?.name || ''})` : 'Not Set • Update in Profile');

    this.renderPeriodStats();

    const ledgerBox = document.getElementById('hc-ledger-container');
    if (!ledgerBox) return;
    if (!w.ledger || w.ledger.length === 0) {
      ledgerBox.innerHTML = `<div class="hc-empty-state">No wallet transactions yet. Complete a home collection to earn.</div>`;
      return;
    }

    ledgerBox.innerHTML = w.ledger.map(item => {
      const color = item.type === 'CREDIT' ? '#059669' : (item.type === 'SETTLED' ? '#0284C7' : '#DC2626');
      const prefix = item.type === 'CREDIT' ? '+' : (item.type === 'SETTLED' ? '✓ ' : '- ');
      return `
        <div class="hc-ledger-row">
          <div>
            <strong style="font-size:12.5px; display:block;">${Utils.escapeHtml(item.title)}</strong>
            <span style="font-size:10.5px; color:#64748B;">${Utils.escapeHtml(item.sub)} • ${new Date(item.date).toLocaleDateString('en-GB')}</span>
          </div>
          <strong style="color:${color}; font-size:13.5px;">${prefix}₹${item.amount}</strong>
        </div>
      `;
    }).join('');
  },

  openPayoutModal() {
    const codDue = Math.max(0, Number(this.wallet.codCashHeld || 0));
    if (codDue > 0) {
      Utils.showToast(`Settle ₹${codDue} cash via Razorpay or Admin push before withdrawing!`, 'error');
      return;
    }
    if (!this.isWithinWithdrawalWindow()) {
      Utils.showToast('Withdrawals are allowed strictly between 7:00 PM and 9:00 PM only!', 'warning');
      return;
    }
    const targetUpi = String(this.wallet.bank?.upiId || this.currentCaptain?.upiId || '').trim();
    if (!targetUpi) {
      Utils.showToast('Please set your UPI ID in Profile first.', 'error');
      window.location.href = 'home-collection.html?tab=profile';
      return;
    }
    const withdrawable = Math.max(0, Math.floor(Number(this.wallet.availableBalance || 0)));
    if (withdrawable < this.SINGLE_VISIT_FEE) {
      Utils.showToast(`Minimum ₹${this.SINGLE_VISIT_FEE} wallet balance required`, 'error');
      return;
    }

    document.getElementById('hc-modal-avail').textContent = `₹${withdrawable}`;
    document.getElementById('hc-modal-max-lbl').textContent = `₹${withdrawable}`;
    const amtInput = document.getElementById('hc-payout-amt');
    const confirmBtn = document.getElementById('hc-confirm-payout-btn');
    amtInput.min = this.SINGLE_VISIT_FEE;
    amtInput.max = withdrawable;
    amtInput.value = withdrawable;

    const preview = () => {
      let val = Math.floor(Number(amtInput.value || 0));
      if (val > withdrawable) { val = withdrawable; amtInput.value = withdrawable; }
      const noCashPending = Number(this.wallet.codCashHeld || 0) === 0;
      const ok = noCashPending && this.isWithinWithdrawalWindow() && val >= this.SINGLE_VISIT_FEE && val <= withdrawable;
      if (confirmBtn) { confirmBtn.disabled = !ok; confirmBtn.style.opacity = ok ? '1' : '0.5'; }
      document.getElementById('hc-payout-preview-box').innerHTML = `
        <strong>WhatsApp Payout Slip (To ${Utils.escapeHtml(this.getFormattedSupportWhatsApp())}):</strong><br>
        Technician: <b>${Utils.escapeHtml(this.currentCaptain.name)}</b> (${Utils.escapeHtml(this.currentCaptain.id)})<br>
        UPI ID: <b>${Utils.escapeHtml(targetUpi)}</b><br>
        Withdraw Amount: <b>₹${val}</b>
      `;
    };
    amtInput.oninput = preview;
    preview();
    document.getElementById('hc-payout-modal').style.display = 'flex';
  },

  confirmPayout() {
    if (Number(this.wallet.codCashHeld || 0) > 0) {
      Utils.showToast('Cash settlement pending! Withdrawal blocked.', 'error');
      return;
    }
    const withdrawable = Math.max(0, Math.floor(Number(this.wallet.availableBalance || 0)));
    const amt = Math.floor(Number(document.getElementById('hc-payout-amt').value || 0));
    const targetUpi = String(this.wallet.bank?.upiId || this.currentCaptain?.upiId || '').trim();
    if (!this.isWithinWithdrawalWindow() || amt < this.SINGLE_VISIT_FEE || amt > withdrawable || !targetUpi) return;

    const payoutId = `PAY${Math.floor(100000 + Math.random() * 900000)}`;
    const c = this.currentCaptain;
    const holderName = String(c.upiHolderName || c.name || 'Selfcare Captain').trim();
    const baseSite = window.location.origin?.startsWith('http') ? window.location.origin : 'https://selfcarediagnostics.in';
    const directPayLink = `${baseSite}/upi-pay.html?pa=${encodeURIComponent(targetUpi)}&pn=${encodeURIComponent(holderName)}&am=${amt}&id=${encodeURIComponent(payoutId)}`;

    const waText = [
      `*SELFCARE CAPTAIN PAYOUT REQUEST*`,
      `Request ID: ${payoutId}`,
      `Technician: ${c.name} (${c.id})`,
      `Phone: +91 ${c.mobile || 'N/A'}`,
      `UPI ID: ${targetUpi}`,
      `*Withdraw Amount: ₹${amt}*`,
      `Cash Settlement: SETTLED (₹0 Pending)`,
      ``,
      `*Tap Link to Pay Directly:*`,
      directPayLink
    ].join('\n');

    const withdrawEntry = {
      id: payoutId,
      payoutId,
      captainId: c.id,
      techId: c.id,
      captainName: c.name,
      techName: c.name,
      phone: c.mobile,
      amount: amt,
      upiId: targetUpi,
      status: 'PENDING',
      date: this.getLocalYmd(new Date())
    };

    try {
      const list = JSON.parse(localStorage.getItem('selfcare_captain_withdraw_requests') || '[]');
      list.unshift(withdrawEntry);
      localStorage.setItem('selfcare_captain_withdraw_requests', JSON.stringify(list));
    } catch (e) {}

    if (navigator.onLine && typeof Api !== 'undefined') {
      Api.request('saveWithdrawRequest', withdrawEntry).catch(() => {});
      Api.request('requestTechnicianPayout', { ...withdrawEntry, mode: 'WHATSAPP_UPI' }).catch(() => {});
    }

    this.wallet.availableBalance = Math.max(0, withdrawable - amt);
    this.wallet.totalPaidOut += amt;
    this.wallet.ledger.unshift({
      id: payoutId,
      type: 'DEBIT',
      title: `Withdraw Request Sent to Admin`,
      sub: `UPI: ${targetUpi} • Remaining: ₹${this.wallet.availableBalance}`,
      amount: amt,
      date: new Date().toISOString()
    });

    this.saveWalletData();
    this.closeModal('hc-payout-modal');
    const waNumber = this.getSupportWhatsAppNumber();
    window.open(`https://wa.me/${waNumber}?text=${encodeURIComponent(waText)}`, '_blank', 'noopener,noreferrer');
  },

  async payCodViaRazorpay() {
    const fullDue = Math.max(0, Number(this.wallet.codCashHeld || 0));
    if (fullDue <= 0) return;
    if (!navigator.onLine) {
      Utils.showToast('Internet required for Razorpay settlement.', 'error');
      return;
    }
    if (typeof Razorpay === 'undefined') {
      Utils.showToast('Razorpay SDK loading... Check internet connection.', 'error');
      return;
    }

    const settleBtn = document.getElementById('hc-rzp-settle-btn');
    if (settleBtn) { settleBtn.disabled = true; settleBtn.textContent = 'Opening Razorpay...'; }

    try {
      const refId = `COD${Date.now()}`;
      let orderId = '';
      if (typeof Api !== 'undefined' && typeof Api.createRazorpayOrder === 'function') {
        const res = await Api.createRazorpayOrder({
          bookingId: refId,
          finalAmount: fullDue,
          patientName: this.currentCaptain.name,
          patientPhone: this.currentCaptain.mobile
        });
        orderId = res?.orderId || '';
      }

      const rzp = new Razorpay({
        key: this.getRazorpayKeyId(),
        amount: Math.round(fullDue * 100),
        currency: 'INR',
        name: 'Selfcare Diagnostics',
        description: `Full Cash Settlement (${this.currentCaptain.name})`,
        image: 'assets/images/logo.png',
        ...(orderId ? { order_id: orderId } : {}),
        modal: {
          ondismiss: () => {
            if (settleBtn) { settleBtn.disabled = false; settleBtn.textContent = 'Pay via Razorpay'; }
          }
        },
        handler: (response) => {
          if (settleBtn) { settleBtn.disabled = false; settleBtn.textContent = 'Pay via Razorpay'; }
          if (!response?.razorpay_payment_id) return;

          this.applyVerifiedSettlement({
            refId: response.razorpay_payment_id,
            sourceLabel: 'Cash Deposited via Razorpay',
            amountSettled: fullDue
          });

          if (navigator.onLine && typeof Api !== 'undefined') {
            Api.request('settleCaptainCodCash', {
              captainId: this.currentCaptain.id,
              amount: fullDue,
              status: 'CASH_SETTLED',
              settledVia: 'RAZORPAY',
              razorpayPaymentId: response.razorpay_payment_id
            }).catch(() => {});

            const lifetimeCash = this.getTotalLifetimeCashCollected();
            Api.request('settleTechnicianCash', {
              techId: this.currentCaptain.id,
              techName: this.currentCaptain.name,
              cashInHand: 0,
              cashSettledTotal: Math.max(lifetimeCash, fullDue),
              status: 'CASH_SETTLED'
            }).catch(() => {});
          }
          Utils.showToast(`₹${fullDue} Cash Settled! Bookings & Wallet unlocked.`, 'success');
        },
        prefill: { name: this.currentCaptain.name, contact: this.currentCaptain.mobile },
        theme: { color: '#0F172A' }
      });
      rzp.open();
    } catch (e) {
      if (settleBtn) { settleBtn.disabled = false; settleBtn.textContent = 'Pay via Razorpay'; }
      Utils.showToast('Unable to open Razorpay checkout.', 'error');
    }
  },

  closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
};

document.addEventListener('DOMContentLoaded', () => WalletApp.init());
