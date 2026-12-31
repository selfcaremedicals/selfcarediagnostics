/* file: assets/js/ild.js */
const IldApp = {
  selectedLabFilter: '',
  ildList: [
    {
      id: 'ILD01',
      labName: 'Vettuvankeni Main Hub (ECR)',
      ildName: 'Mohamed Adamkani',
      area: 'Vettuvankeni',
      phone: '7010174890',
      timing: '24x7 Central Processing'
    },
    {
      id: 'ILD02',
      labName: 'Neelankarai & Palavakkam Lab',
      ildName: 'Karthik R',
      area: 'Neelankarai',
      phone: '9840112202',
      timing: '06:00 AM - 10:00 PM'
    },
    {
      id: 'ILD03',
      labName: 'Thiruvanmiyur & Adyar Hub',
      ildName: 'Suresh Kumar',
      area: 'Adyar',
      phone: '9840112203',
      timing: '06:00 AM - 10:00 PM'
    },
    {
      id: 'ILD04',
      labName: 'Velachery & Taramani Lab',
      ildName: 'Aravind S',
      area: 'Velachery',
      phone: '9840112204',
      timing: '06:00 AM - 10:00 PM'
    },
    {
      id: 'ILD05',
      labName: 'Thoraipakkam OMR Hub',
      ildName: 'Prakash M',
      area: 'Thoraipakkam',
      phone: '9840112205',
      timing: '06:00 AM - 10:00 PM'
    }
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
      console.log(`[IldApp:${type}]`, msg);
    }
  },

  init() {
    this.loadAdminIldFromStorage();
    this.renderChips();
    this.filterByLabName('');
    this.syncDirectory(false);
  },

  normalizeIldItem(raw, idx = 0) {
    const rawPhone = String(raw?.phone || raw?.mobile || '').replace(/\D/g, '').slice(-10);
    return {
      id: raw?.id || raw?.ildId || `ILD_${idx + 1}`,
      labName: String(raw?.labName || raw?.deliveryLabName || raw?.lab || 'Selfcare Lab').trim(),
      ildName: String(raw?.ildName || raw?.staffName || raw?.name || 'ILD Executive').trim(),
      area: String(raw?.area || raw?.zone || raw?.location || 'Chennai').trim(),
      phone: rawPhone || '7010174890',
      timing: String(raw?.timing || '06:00 AM - 10:00 PM').trim()
    };
  },

  loadAdminIldFromStorage() {
    try {
      const keys = ['selfcare_admin_ild_directory', 'selfcare_ild_directory', 'selfcare_admin_labs'];
      for (const k of keys) {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const arr = Array.isArray(parsed) ? parsed : (parsed?.list || parsed?.ildList || []);
        if (Array.isArray(arr) && arr.length > 0) {
          this.ildList = arr.map((item, idx) => this.normalizeIldItem(item, idx));
          return;
        }
      }
    } catch (e) {}
  },

  async syncDirectory(showToast = false) {
    this.loadAdminIldFromStorage();
    if (navigator.onLine && typeof Api !== 'undefined' && typeof Api.request === 'function') {
      const actions = ['getIldDirectory', 'getAdminIldDirectory', 'getDeliveryLabSettings'];
      for (const act of actions) {
        try {
          const res = await Api.request(act, {}, false);
          const arr = res?.ildDirectory || res?.directory || res?.labs || res?.data?.ildDirectory || (Array.isArray(res?.data) ? res.data : []);
          if (Array.isArray(arr) && arr.length > 0) {
            this.ildList = arr.map((item, idx) => this.normalizeIldItem(item, idx));
            localStorage.setItem('selfcare_admin_ild_directory', JSON.stringify(this.ildList));
            this.renderChips();
            this.filterByLabName(document.getElementById('ild-lab-search-input')?.value || '');
            if (showToast) this.safeToast('Lab & ILD contacts synced!', 'success');
            return;
          }
        } catch (e) {}
      }
    }
    if (showToast) this.safeToast('Showing latest saved Lab & ILD directory', 'info');
  },

  renderChips() {
    const wrap = document.getElementById('ild-lab-chips');
    if (!wrap) return;
    const uniqueLabs = Array.from(new Set(this.ildList.map(i => i.labName).filter(Boolean)));
    wrap.innerHTML = [
      `<button type="button" class="hc-filter-btn ${!this.selectedLabFilter ? 'active' : ''}" data-lab="">All Labs</button>`,
      ...uniqueLabs.map(lab => `
        <button type="button" class="hc-filter-btn ${this.selectedLabFilter === lab ? 'active' : ''}" data-lab="${this.safeEscape(lab)}">
          ${this.safeEscape(lab)}
        </button>
      `)
    ].join('');

    wrap.querySelectorAll('.hc-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => this.selectLabChip(btn.getAttribute('data-lab') || ''));
    });
  },

  selectLabChip(labName) {
    this.selectedLabFilter = labName;
    const inp = document.getElementById('ild-lab-search-input');
    if (inp) inp.value = labName;
    this.renderChips();
    this.filterByLabName(labName);
  },

  clearSearch() {
    this.selectedLabFilter = '';
    const inp = document.getElementById('ild-lab-search-input');
    if (inp) inp.value = '';
    this.renderChips();
    this.filterByLabName('');
  },

  filterByLabName(query) {
    const q = String(query || '').trim().toLowerCase();
    const clearBtn = document.getElementById('ild-clear-btn');
    if (clearBtn) clearBtn.style.display = q ? 'block' : 'none';

    const matched = this.ildList.filter(item => {
      if (!q) return true;
      return (
        item.labName.toLowerCase().includes(q) ||
        item.ildName.toLowerCase().includes(q) ||
        item.area.toLowerCase().includes(q)
      );
    });

    const badge = document.getElementById('ild-total-badge');
    const heading = document.getElementById('ild-results-heading');
    const listEl = document.getElementById('ild-contacts-list');

    if (badge) badge.textContent = `${matched.length} ${matched.length === 1 ? 'Contact' : 'Contacts'}`;
    if (heading) {
      heading.textContent = q
        ? `ILD Contacts for "${query.trim()}"`
        : 'All Registered Labs & ILD Contacts';
    }
    if (!listEl) return;

    if (matched.length === 0) {
      listEl.innerHTML = `<div class="hc-empty-state">No ILD contacts found for "<strong>${this.safeEscape(query)}</strong>".</div>`;
      return;
    }

    listEl.innerHTML = matched.map(item => `
      <a href="tel:+91${this.safeEscape(item.phone)}" class="ild-person-card">
        <div>
          <strong style="font-size:14px; display:block; color:#0F172A;">
            ${this.safeEscape(item.ildName)} (${this.safeEscape(item.area)})
          </strong>
          <span class="ild-lab-tag">🏥 ${this.safeEscape(item.labName)}</span>
          <span style="display:block; font-size:10.5px; color:#64748B; margin-top:4px;">
            ⏰ ${this.safeEscape(item.timing)} • +91 ${this.safeEscape(item.phone)}
          </span>
        </div>
        <span class="ild-call-btn">📞 Call</span>
      </a>
    `).join('');
  }
};

document.addEventListener('DOMContentLoaded', () => IldApp.init());
