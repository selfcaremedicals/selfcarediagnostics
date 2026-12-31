/* file: assets/js/pdf.js */
const PdfViewerApp = {
  booking: null,
  batchBookings: [],

  async init() {
    const params = new URLSearchParams(window.location.search);
    const bookingId = String(params.get('bookingId') || '').trim();
    this.batchBookings = this.loadBatchFromStorage(bookingId);
    this.booking = this.loadBookingFromStorage(bookingId);

    if (!this.booking && bookingId && navigator.onLine && typeof Api !== 'undefined') {
      try {
        const res = await Api.getBookingDetails(bookingId);
        this.booking = res?.booking || res?.data || res;
      } catch (e) {}
    }

    if (!this.booking && this.batchBookings.length > 0) {
      this.booking = this.batchBookings[0];
    }

    if (!this.booking) {
      if (typeof Utils !== 'undefined' && Utils.showToast) {
        Utils.showToast('Invoice record not found.', 'error');
      }
      return;
    }

    this.renderBatchSwitcherBar();
    this.applySourceContext(this.booking);
    this.renderInvoice(this.booking);
  },

  loadBatchFromStorage(bookingId) {
    try {
      const rawBatch = JSON.parse(localStorage.getItem('selfcare_multi_print_batch') || '[]');
      if (!Array.isArray(rawBatch) || rawBatch.length <= 1) return [];
      if (!bookingId) return rawBatch;
      const found = rawBatch.some(b => b && b.bookingId === bookingId);
      return found ? rawBatch : [];
    } catch (e) {
      return [];
    }
  },

  renderBatchSwitcherBar() {
    if (!Array.isArray(this.batchBookings) || this.batchBookings.length <= 1) return;

    let bar = document.getElementById('pdf-batch-switcher-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'pdf-batch-switcher-bar';
      bar.className = 'pdf-drive-strip no-print';
      bar.style.background = '#F8FAFC';
      bar.style.borderColor = '#111827';
      bar.style.color = '#111827';
      bar.style.flexWrap = 'wrap';
      bar.style.gap = '6px';

      const container = document.querySelector('.pdf-sheet-container');
      if (container && container.parentNode) {
        container.parentNode.insertBefore(bar, container);
      }
    }

    const buttonsHtml = this.batchBookings.map((b, idx) => {
      const isActive = this.booking && b.bookingId === this.booking.bookingId;
      const pName = String(b.patientName || `Patient ${idx + 1}`).trim();
      return `
        <button type="button"
                class="pdf-btn ${isActive ? 'pdf-btn-dark' : 'pdf-btn-outline'}"
                style="padding: 6px 10px; font-size: 11px;"
                data-booking-id="${this.escapeHtml(b.bookingId)}">
          #${idx + 1} ${this.escapeHtml(pName)} (${this.escapeHtml(b.bookingId)})
        </button>
      `;
    }).join('');

    bar.innerHTML = `
      <strong style="font-size: 11px;">Generated Bills (${this.batchBookings.length}):</strong>
      <div style="display: flex; gap: 6px; flex-wrap: wrap;">${buttonsHtml}</div>
    `;

    bar.querySelectorAll('[data-booking-id]').forEach(btn => {
      btn.addEventListener('click', () => this.switchToBatchBill(btn.getAttribute('data-booking-id')));
    });
  },

  switchToBatchBill(bookingId) {
    const target = this.batchBookings.find(b => b && b.bookingId === bookingId);
    if (!target) return;
    this.booking = target;
    try {
      localStorage.setItem('selfcare_last_generated_receipt', JSON.stringify(target));
    } catch (e) {}
    this.renderBatchSwitcherBar();
    this.applySourceContext(this.booking);
    this.renderInvoice(this.booking);
  },

  loadBookingFromStorage(bookingId) {
    try {
      if (bookingId) {
        const batch = JSON.parse(localStorage.getItem('selfcare_multi_print_batch') || '[]');
        if (Array.isArray(batch)) {
          const matchedBatch = batch.find(b => b && b.bookingId === bookingId);
          if (matchedBatch) return matchedBatch;
        }
      }

      const last = JSON.parse(localStorage.getItem('selfcare_last_generated_receipt') || 'null');
      if (last && (!bookingId || last.bookingId === bookingId)) return last;

      const labBills = JSON.parse(localStorage.getItem('selfcare_lab_desk_bills_db') || '[]');
      if (Array.isArray(labBills)) {
        const foundLab = labBills.find(b => b && b.bookingId === bookingId);
        if (foundLab) return foundLab;
      }

      const db = JSON.parse(localStorage.getItem('selfcare_bookings_db') || '[]');
      if (Array.isArray(db)) {
        const found = db.find(b => b && b.bookingId === bookingId);
        if (found) return found;
      }
    } catch (e) {}
    return null;
  },

  applySourceContext(b) {
    const isLabDesk =
      b.collectionType === 'lab' ||
      b.isLabDesk === true ||
      String(b.bookingSource || '').toUpperCase() === 'LAB_DESK' ||
      String(b.bookingId || '').toUpperCase().startsWith('SCDLAB');

    const backBtn = document.getElementById('pdf-back-btn');
    const badge = document.getElementById('pdf-visit-badge');
    const subtitle = document.getElementById('pdf-service-subtitle');
    const chargeLbl = document.getElementById('pdf-charge-label');
    const addrRow = document.getElementById('pdf-address-row');

    if (isLabDesk) {
      if (backBtn) {
        backBtn.textContent = '← Lab Desk';
        backBtn.onclick = () => { window.location.href = 'technician.html'; };
      }
      if (badge) badge.textContent = b.branchName || 'Lab Walk-in';
      if (subtitle) subtitle.textContent = 'Diagnostic Laboratory Services';
      if (chargeLbl) chargeLbl.textContent = 'Lab Service Charge';
      if (addrRow && (!b.address || String(b.address).startsWith('Lab Visit'))) {
        addrRow.style.display = 'none';
      }
    } else {
      if (backBtn) {
        backBtn.textContent = '← Home';
        backBtn.onclick = () => { window.location.href = 'home-collection.html'; };
      }
      if (badge) badge.textContent = 'Home Collection';
      if (subtitle) subtitle.textContent = 'Diagnostic Home Sample Collection Services';
      if (chargeLbl) chargeLbl.textContent = 'Home Collection Charge';
      if (addrRow) addrRow.style.display = '';
    }
  },

  calculateAgeFromDob(rawDob, fallbackAge = '') {
    if (rawDob) {
      const s = String(rawDob).trim().replace(/^'/, '');
      const match =
        s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/) ||
        s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/);

      let y = 0;
      let mo = 0;
      let d = 0;
      if (match && match[1].length === 4) {
        [, y, mo, d] = match.map(Number);
      } else if (match) {
        [, d, mo, y] = match.map(Number);
      }

      if (y && mo && d) {
        const dobDate = new Date(y, mo - 1, d);
        if (!isNaN(dobDate.getTime())) {
          const today = new Date();
          let age = today.getFullYear() - dobDate.getFullYear();
          const diff = today.getMonth() - dobDate.getMonth();
          if (diff < 0 || (diff === 0 && today.getDate() < dobDate.getDate())) age--;
          if (age >= 0) return age;
        }
      }
    }
    return fallbackAge !== '' && fallbackAge !== undefined && fallbackAge !== null ? fallbackAge : '-';
  },

  renderInvoice(b) {
    const billDate = new Date(b.createdAt || Date.now());
    const dateTimeStr = billDate.toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric'
    }) + ', ' + billDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });

    const liveAge = this.calculateAgeFromDob(b.dob, b.patientAge);
    const genderStr = b.patientGender || 'Male';
    const ageSexStr = `${liveAge} Yrs / ${genderStr}`;

    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    set('pdf-patient-name', (b.patientName || 'PATIENT').toUpperCase());
    set('pdf-patient-age-sex', ageSexStr);
    set('pdf-patient-mobile', `+91 ${b.patientPhone || ''}`);
    set('pdf-ref-doctor', b.referringDoctor || 'Self');
    set('pdf-patient-address', b.address || '-');
    set('pdf-invoice-id', b.bookingId || '-');
    set('pdf-invoice-datetime', dateTimeStr);
    set('pdf-sample-id', `SC${billDate.toISOString().slice(2, 10).replace(/-/g, '')}${String(b.bookingId || '').slice(-3)}`);
    set('pdf-captain-name', b.billedByTechName || b.captainName || b.assignedTechName || 'Selfcare Lab');

    const tbody = document.getElementById('pdf-items-tbody');
    if (tbody) {
      tbody.innerHTML = (b.items || []).map((item, idx) => `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td><strong>${this.escapeHtml(item.name || item.TestName || 'Diagnostic Item')}</strong></td>
          <td style="text-align:center;">${this.escapeHtml(item.TAT || '6-12 Hours')}</td>
          <td style="text-align:right; font-weight:700;">${Number(item.price || 0).toLocaleString('en-IN')}</td>
        </tr>
      `).join('');
    }

    const totalMrp = Number(b.totalAmount || b.finalAmount || 0);
    const subtotal = Number(b.subtotal || totalMrp);
    const offerDisc = Math.max(0, totalMrp - subtotal);
    const vipDisc = Number(b.membershipDiscount || 0);
    const coupDisc = Number(b.couponDiscount || 0);
    const doorstep = Number(b.doorstepCharge || 0);

    set('pdf-mrp', `Rs. ${totalMrp}`);
    set('pdf-offer-disc', `- Rs. ${offerDisc}`);

    const vipRow = document.getElementById('pdf-vip-row');
    if (vipRow) {
      if (vipDisc > 0) {
        vipRow.style.display = 'flex';
        set('pdf-vip-disc', `- Rs. ${vipDisc}`);
      } else {
        vipRow.style.display = 'none';
      }
    }

    const coupRow = document.getElementById('pdf-coupon-row');
    if (coupRow) {
      if (coupDisc > 0) {
        coupRow.style.display = 'flex';
        set('pdf-coupon-lbl', b.couponCode ? `Coupon (${b.couponCode})` : 'Coupon Discount');
        set('pdf-coupon-disc', `- Rs. ${coupDisc}`);
      } else {
        coupRow.style.display = 'none';
      }
    }

    set('pdf-doorstep', doorstep > 0 ? `+ Rs. ${doorstep}` : 'FREE');
    set('pdf-grand-paid', `Rs. ${b.finalAmount || 0}`);
    set('pdf-pay-mode', b.paymentMode || 'CASH');
    set('pdf-pay-status', b.paymentStatus || 'PAID');

    const strip = document.getElementById('pdf-drive-status-bar');
    const link = document.getElementById('pdf-drive-open-link');
    if (strip && link) {
      const safeDriveUrl = /^https?:\/\//i.test(String(b.receiptDriveUrl || '').trim())
        ? String(b.receiptDriveUrl).trim()
        : '';
      if (safeDriveUrl) {
        strip.style.display = 'flex';
        link.href = safeDriveUrl;
      } else {
        strip.style.display = 'none';
      }
    }
  },

  escapeHtml(str) {
    if (typeof Utils !== 'undefined' && Utils.escapeHtml) return Utils.escapeHtml(str);
    return String(str || '').replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
    }[m]));
  },

  getFileName() {
    const rawName = String(this.booking?.patientName || 'Customer')
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '')
      .replace(/\s+/g, '_');
    return `${rawName}_${this.booking?.bookingId || 'INVOICE'}.pdf`;
  },

  async generateExactPdfBlob() {
    const element = document.getElementById('printable-invoice-card');
    if (!element) throw new Error('Invoice card not found');
    if (typeof html2canvas === 'undefined') throw new Error('html2canvas missing');

    const JsPDFClass = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
    if (!JsPDFClass) throw new Error('jsPDF missing');

    element.classList.add('pdf-exporting-a4');

    try {
      const canvas = await html2canvas(element, {
        scale: 2,
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#FFFFFF',
        logging: false
      });

      const imgData = canvas.toDataURL('image/jpeg', 0.96);
      const pdf = new JsPDFClass({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true
      });

      const pageW = 210;
      const pageH = 297;
      const margin = 8;
      const usableW = pageW - margin * 2;
      let imgH = (canvas.height * usableW) / canvas.width;

      if (imgH > pageH - margin * 2) {
        imgH = pageH - margin * 2;
      }

      pdf.addImage(imgData, 'JPEG', margin, margin, usableW, imgH);
      return pdf.output('blob');
    } catch (canvasErr) {
      if (canvasErr && String(canvasErr.name || '').toLowerCase().includes('security')) {
        throw new Error('Cross-origin image blocked PDF export. Use Print / Save as PDF.');
      }
      throw canvasErr;
    } finally {
      element.classList.remove('pdf-exporting-a4');
    }
  },

  async downloadPDF() {
    if (!this.booking) return;
    const btn = document.getElementById('btn-pdf-download');
    const origText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Generating PDF...'; }

    try {
      const fileName = this.getFileName();
      const blob = await this.generateExactPdfBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 4000);

      if (typeof Utils !== 'undefined' && Utils.showToast) {
        Utils.showToast(`Downloaded: ${fileName}`, 'success');
      }
    } catch (e) {
      console.error('PDF Download Error:', e);
      if (typeof Utils !== 'undefined' && Utils.showToast) {
        Utils.showToast('PDF Error: ' + (e.message || 'Failed'), 'error');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = origText; }
    }
  },

  buildWhatsAppCaption(includeDriveLink = false) {
    const b = this.booking;
    const phone = String(b.patientPhone || '').replace(/\D/g, '').slice(-10);
    const liveAge = this.calculateAgeFromDob(b.dob, b.patientAge);
    const itemsList = (b.items || [])
      .map((i, idx) => `${idx + 1}. ${i.name || i.TestName} - Rs. ${Number(i.price || 0).toLocaleString('en-IN')}`)
      .join('\n');

    const safeDriveUrl = /^https?:\/\//i.test(String(b.receiptDriveUrl || '').trim())
      ? String(b.receiptDriveUrl).trim()
      : '';
    const driveSection = (includeDriveLink && safeDriveUrl)
      ? `\n*Download Invoice PDF:*\n${safeDriveUrl}\n`
      : '';
    const supportPhone = (typeof Config !== 'undefined' && Config.SUPPORT_PHONE)
      ? String(Config.SUPPORT_PHONE).replace(/^91/, '')
      : '7010174890';
    const baseUrl = (typeof Config !== 'undefined' && Config.APP_BASE_URL)
      ? String(Config.APP_BASE_URL).replace(/\/+$/, '')
      : 'https://selfcarediagnostics.in';

    return (
      `Greetings from *SELFCARE DIAGNOSTICS*! 🙏\n` +
      `Your official laboratory invoice is here.\n\n` +
      `*SELFCARE DIAGNOSTICS - LAB INVOICE*\n` +
      `----------------------------------------\n` +
      `*Invoice No:* ${b.bookingId}\n` +
      `*Patient:* ${(b.patientName || 'Customer').trim()} (${liveAge} Yrs / ${b.patientGender || 'Male'})\n` +
      `*Mobile:* +91 ${phone}\n` +
      `----------------------------------------\n` +
      `*Booked Tests:*\n${itemsList}\n` +
      `----------------------------------------\n` +
      `*Total Paid:* Rs. ${Number(b.finalAmount || 0).toLocaleString('en-IN')} (${String(b.paymentMode || 'CASH').replace('ONLINE_RAZORPAY', 'ONLINE')} - ${b.paymentStatus || 'PAID'})\n` +
      driveSection +
      `*Report Delivery:* Digital verified reports will be shared on WhatsApp within 6-12 hours.\n\n` +
      `*SELFCARE DIAGNOSTICS*\n` +
      `Masjid Street, 4th Main Road, Mahatma Gandhi Nagar, Vettuvankeni, ECR, Chennai - 600115\n` +
      `*Phone:* +91 ${supportPhone}\n` +
      `*Website:* ${baseUrl}`
    );
  },

  async copyGreetingToClipboard(caption) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(caption);
        return true;
      }
    } catch (e) {}
    return false;
  },

  async shareOnWhatsApp() {
    if (!this.booking) return;
    const caption = this.buildWhatsAppCaption(true);
    const fileName = this.getFileName();

    const btn = document.getElementById('btn-wa-share');
    const origText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Preparing PDF...'; }

    try {
      await this.copyGreetingToClipboard(caption);

      const pdfBlob = await this.generateExactPdfBlob();
      const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });

      if (navigator.share && navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
        if (typeof Utils !== 'undefined' && Utils.showToast) {
          Utils.showToast('Greeting copied! Paste in WhatsApp caption if needed.', 'info');
        }
        await navigator.share({
          files: [pdfFile],
          title: `Selfcare Diagnostics Invoice - ${this.booking.bookingId || ''}`,
          text: caption
        });
        return;
      }

      const url = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 4000);

      this.sendDirectWhatsAppText();
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.error('WhatsApp Share Error:', e);
      if (typeof Utils !== 'undefined' && Utils.showToast) {
        Utils.showToast('Share Error: ' + (e.message || 'Unable to create PDF'), 'error');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = origText; }
    }
  },

  sendDirectWhatsAppText() {
    if (!this.booking) return;
    const phone = String(this.booking.patientPhone || '').replace(/\D/g, '').slice(-10);
    const caption = this.buildWhatsAppCaption(true);
    const waUrl = phone.length === 10
      ? `https://wa.me/91${phone}?text=${encodeURIComponent(caption)}`
      : `https://wa.me/?text=${encodeURIComponent(caption)}`;
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  }
};

document.addEventListener('DOMContentLoaded', () => PdfViewerApp.init());
