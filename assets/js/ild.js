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

  init() {
    this.loadAdminIldFromStorage();
    this.syncDirectory(false);
    this.renderChips();
    this.filterByLabName('');
  },

  normalizeIldItem(raw, idx = 0) {
    return {
      id: raw.id || raw.ildId || `ILD_${idx + 1}`,
      labName: String(raw.labName || raw.deliveryLabName || raw.lab || 'Selfcare Lab').trim(),
      ildName: String(raw.ildName || raw.staffName || raw.name || 'ILD Executive').trim(),
      area: String(raw.area || raw.zone || raw.location || 'Chennai').trim(),
      phone: String(raw.phone || raw.mobile || '7010174890').replace(/\D/g, '').slice(-10),
      timing: String(raw.timing || '06:00 AM - 10:00 PM').trim()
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
    if (navigator.onLine && typeof Api !== 'undefined') {
      const actions = ['getIldDirectory', 'getAdminIldDirectory', 'getDeliveryLabSettings'];
      for (const act of actions) {
        try {
          const res = await Api.request(act, {});
          const arr = res?.ildDirectory || res?.directory || res?.labs || res?.data?.ildDirectory || (Array.isArray(res?.data) ? res.data : []);
          if (Array.isArray(arr) && arr.length > 0) {
            this.ildList = arr.map((item, idx) => this.normalizeIldItem(item, idx));
            localStorage.setItem('selfcare_admin_ild_directory', JSON.stringify(this.ildList));
            this.renderChips();
            this.filterByLabName(document.getElementById('ild-lab-search-input')?.value || '');
            if (showToast) Utils.showToast('Lab & ILD contacts synced!', 'success');
            return;
          }
        } catch (e) {}
      }
    }
    if (showToast) Utils.showToast('Showing latest saved Lab & ILD directory', 'info');
  },

  renderChips() {
    const wrap = document.getElementById('ild-lab-chips');
    if (!wrap) return;
    const uniqueLabs = Array.from(new Set(this.ildList.map(i => i.labName).filter(Boolean)));
    wrap.innerHTML = [
      `<button type="button" class="hc-filter-btn ${!this.selectedLabFilter ? 'active' : ''}" onclick="IldApp.selectLabChip('')">All Labs</button>`,
      ...uniqueLabs.map(lab => `
        <button type="button" class="hc-filter-btn ${this.selectedLabFilter === lab ? 'active' : ''}" onclick="IldApp.selectLabChip('${Utils.escapeHtml(lab)}')">
          ${Utils.escapeHtml(lab)}
        </button>
      `)
    ].join('');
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
      return item.labName.toLowerCase().includes(q);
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
      listEl.innerHTML = `<div class="hc-empty-state">No ILD contacts found for lab "<strong>${Utils.escapeHtml(query)}</strong>".</div>`;
      return;
    }

    listEl.innerHTML = matched.map(item => `
      <a href="tel:+91${Utils.escapeHtml(item.phone)}" class="ild-person-card">
        <div>
          <strong style="font-size:14px; display:block; color:#0F172A;">
            ${Utils.escapeHtml(item.ildName)} (${Utils.escapeHtml(item.area)})
          </strong>
          <span class="ild-lab-tag">🏥 ${Utils.escapeHtml(item.labName)}</span>
          <span style="display:block; font-size:10.5px; color:#64748B; margin-top:4px;">
            ⏰ ${Utils.escapeHtml(item.timing)} • +91 ${Utils.escapeHtml(item.phone)}
          </span>
        </div>
        <span class="ild-call-btn">📞 Call</span>
      </a>
    `).join('');
  }
};

document.addEventListener('DOMContentLoaded', () => IldApp.init());
