/* file: assets/js/membership.js */
/**
 * Selfcare Diagnostics - VIP Membership & Razorpay Controller v2.4.0
 * - Annual CarePass VIP price: ₹99 / person / year
 * - Instant <1s paint via token-scoped scd_profile_snapshot_v1 + background getAccountBootstrap() sync
 * - Robust session & mobile resolution (matches profile.js)
 * - Supports active VIP status even if MembershipExpiry is blank (legacy/manual rows)
 */

const MembershipPage = {
  PROFILE_SNAPSHOT_KEY: 'scd_profile_snapshot_v1',
  PROFILE_SNAPSHOT_TTL_MS: 10 * 60 * 1000,

  PER_HEAD_PRICE: 99,
  currentUser: null,
  familyMembers: [],
  selectedMemberIds: new Set(),
  isPrimarySelected: false,
  isPrimaryVip: false,
  primaryExpiry: null,

  cleanMobile(mobile) {
    if (!mobile) return '';
    const digits = String(mobile).replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : '';
  },

  safeEscape(str) {
    if (typeof Utils !== 'undefined' && typeof Utils.escapeHtml === 'function') {
      return Utils.escapeHtml(str);
    }
    return String(str || '').replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
    }[m]));
  },

  notify(msg, type = 'info') {
    if (typeof Utils !== 'undefined' && typeof Utils.showToast === 'function') {
      Utils.showToast(msg, type);
    } else {
      console.log(`[Membership:${type}]`, msg);
    }
  },

  isActiveMembershipStatus(status) {
    if (!status) return false;
    const s = String(status).trim().toLowerCase();
    if (s === 'success' || s === 'error' || s === 'regular' || s === 'none') return false;
    return ['membership', 'vip', 'active', 'carepass', 'gold', 'platinum', 'subscribed', 'yes', 'true'].includes(s);
  },

  unwrapResponse(res) {
    if (!res || typeof res !== 'object') return res;
    if (res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
      return { ...res, ...res.data };
    }
    return res;
  },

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

  saveProfileSnapshot(membershipInfo = null) {
    try {
      const prefix = this.getSessionTokenPrefix();
      if (!prefix) return;
      const prev = this.loadProfileSnapshot() || {};
      localStorage.setItem(this.PROFILE_SNAPSHOT_KEY, JSON.stringify({
        token: prefix,
        ts: Date.now(),
        currentUser: this.currentUser,
        familyMembers: this.familyMembers,
        membershipInfo: membershipInfo || prev.membershipInfo || null
      }));
      localStorage.removeItem('scd_reports_snapshot_v1');
    } catch (e) {}
  },

  resolveSessionMobile() {
    const candidates = [];

    if (typeof Auth !== 'undefined' && typeof Auth.getUser === 'function') {
      try {
        const authUser = Auth.getUser();
        if (authUser && typeof authUser === 'object') {
          candidates.push(authUser.mobile, authUser.Mobile, authUser.phone, authUser.Phone, authUser.userId, authUser.UserID);
        }
      } catch (e) {}
    }

    const snap = this.loadProfileSnapshot();
    if (snap && snap.currentUser) {
      candidates.push(snap.currentUser.mobile, snap.currentUser.userId);
    }

    if (typeof localStorage !== 'undefined') {
      candidates.push(localStorage.getItem('selfcare_active_user'));
      const storageKeys = ['selfcare_permanent_user', 'selfcare_customer_profile', 'selfcare_user', 'user'];
      for (const key of storageKeys) {
        try {
          const raw = localStorage.getItem(key);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
              candidates.push(parsed.mobile, parsed.Mobile, parsed.phone, parsed.Phone, parsed.userId, parsed.UserID);
            }
          }
        } catch (e) {}
      }
    }

    for (const item of candidates) {
      const mob = this.cleanMobile(item);
      if (mob && mob.length === 10) {
        if (typeof localStorage !== 'undefined' && !localStorage.getItem('selfcare_active_user')) {
          localStorage.setItem('selfcare_active_user', mob);
        }
        return mob;
      }
    }
    return '';
  },

  isMemberVipActive(member) {
    if (!member) return false;
    if (!this.isActiveMembershipStatus(member.membership)) return false;
    const expStr = member.expiryDate || member.MembershipExpiry || '';
    if (!expStr) return true;
    const exp = new Date(expStr);
    return !isNaN(exp.getTime()) && exp > new Date();
  },

  init() {
    this.loadUserData();
    this.checkExistingMembership();
    this.renderPrimaryUser();
    this.renderFamilyOptions();
    this.calculateTotal();

    if (navigator.onLine) {
      this.hydrateFromBackendBackground().catch((err) => {
        console.warn('Membership background hydrate warning:', err);
      });
    }
  },

  async hydrateFromBackendBackground() {
    if (typeof Auth !== 'undefined' && typeof Auth.checkSession === 'function') {
      const sess = await Auth.checkSession().catch(() => null);
      if (sess && sess.authenticated) {
        if (sess.scope === 'FAMILY') {
          this.familyMembers = [];
        }
        if (sess.user) {
          const u = sess.user;
          const resolvedMob = this.cleanMobile(u.mobile || u.Mobile || u.phone || u.userId) || this.currentUser.mobile;
          this.currentUser = {
            ...this.currentUser,
            name: (u.name || u.Name || '').trim() || this.currentUser.name,
            mobile: resolvedMob,
            email: u.email || u.Email || this.currentUser.email,
            userId: u.userId || u.UserID || this.currentUser.userId || (resolvedMob ? 'SCD_' + resolvedMob : ''),
            membership: u.membership || u.Membership || this.currentUser.membership,
            membershipExpiry: u.membershipExpiry || u.MembershipExpiry || this.currentUser.membershipExpiry || ''
          };
          if (this.isActiveMembershipStatus(this.currentUser.membership)) {
            this.applyPrimaryVipState(this.currentUser.membershipExpiry);
          }
          this.renderPrimaryUser();
          this.calculateTotal();
        }
      }
    }

    const bootstrapped = await this.syncAccountBootstrapFast();
    if (!bootstrapped) {
      await this.syncProfileFromBackend();
      await this.syncMembershipFromBackend();
    }
  },

  async syncAccountBootstrapFast() {
    if (typeof Api === 'undefined' || typeof Api.getAccountBootstrap !== 'function') return false;
    const activeMobile = this.currentUser?.mobile || this.resolveSessionMobile();
    const activeUserId = this.currentUser?.userId || (activeMobile ? 'SCD_' + activeMobile : '');
    if (!activeMobile && !activeUserId) return false;

    try {
      const rawBoot = await Api.getAccountBootstrap({
        userId: activeUserId,
        primaryUserId: activeUserId,
        mobile: activeMobile,
        primaryMobile: activeMobile
      }, true).catch(() => null);

      const boot = this.unwrapResponse(rawBoot);
      if (!boot || typeof boot !== 'object' || (!boot.profile && !boot.familyMembers && !boot.membership)) {
        return false;
      }

      const p = (boot.profile && typeof boot.profile === 'object') ? boot.profile : (boot.user || null);
      const mem = (boot.membership && typeof boot.membership === 'object') ? boot.membership : {};

      if (p) {
        const resolvedMob = this.cleanMobile(p.mobile || p.Mobile || activeMobile);
        const resolvedName = (p.name || p.Name || '').trim();
        const resolvedMem = mem.membership || p.membership || p.Membership || this.currentUser.membership;
        const resolvedExp = mem.expiryDate || mem.primaryExpiry || p.membershipExpiry || p.MembershipExpiry || this.currentUser.membershipExpiry || '';

        this.currentUser = {
          ...this.currentUser,
          userId: p.userId || p.UserID || activeUserId || (resolvedMob ? 'SCD_' + resolvedMob : ''),
          name: resolvedName || this.currentUser.name,
          mobile: resolvedMob || this.currentUser.mobile,
          email: p.email || p.Email || this.currentUser.email,
          membership: resolvedMem,
          membershipExpiry: resolvedExp
        };

        if (resolvedMob) {
          const serialized = JSON.stringify(this.currentUser);
          localStorage.setItem('selfcare_active_user', resolvedMob);
          localStorage.setItem(`selfcare_profile_${resolvedMob}`, serialized);
          localStorage.setItem('selfcare_customer_profile', serialized);
          localStorage.setItem('selfcare_permanent_user', serialized);
        }
      }

      const isVip = Boolean(mem.isPrimaryVip || mem.isMember || this.isActiveMembershipStatus(mem.membership || this.currentUser.membership));
      const expiryStr = mem.primaryExpiry || mem.expiryDate || this.currentUser.membershipExpiry || '';
      if (isVip && this.applyPrimaryVipState(expiryStr)) {
        const mob = this.currentUser.mobile;
        if (mob) {
          localStorage.setItem(`selfcare_membership_${mob}`, JSON.stringify({
            status: 'Membership',
            membership: 'Membership',
            expiryDate: this.primaryExpiry ? this.primaryExpiry.toISOString() : ''
          }));
          localStorage.setItem('selfcare_is_vip_member', 'true');
        }
      }

      const paidIds = mem.paidFamilyMemberIds || [];
      const expiryMap = mem.familyExpiryMap || {};
      const incomingFam = Array.isArray(boot.familyMembers) ? boot.familyMembers : (Array.isArray(mem.familyMembers) ? mem.familyMembers : null);

      if (Array.isArray(incomingFam) && mem.scope !== 'FAMILY') {
        this.familyMembers = incomingFam
          .filter((m) => String((m && (m.status || m.Status)) || '').toLowerCase() !== 'migrated')
          .map((m, idx) => {
            const mId = m.id || m.MemberID || `FAM_${idx}`;
            const isCovered = paidIds.includes(mId);
            return {
              ...m,
              id: mId,
              name: m.name || m.Name || 'Member',
              relation: m.relation || m.Relation || 'Family',
              age: m.age || m.Age || '',
              mobile: this.cleanMobile(m.mobile || m.Mobile || ''),
              membership: isCovered ? 'Membership' : (m.membership || m.Membership || 'Regular'),
              expiryDate: isCovered ? (expiryMap[mId] || expiryStr) : (m.expiryDate || m.MembershipExpiry || '')
            };
          });
        this.selectedMemberIds.forEach((id) => {
          const found = this.familyMembers.find((f) => f.id === id);
          if (found && this.isMemberVipActive(found)) this.selectedMemberIds.delete(id);
        });
        const mob = this.currentUser.mobile;
        localStorage.setItem('selfcare_family_members', JSON.stringify(this.familyMembers));
        if (mob) localStorage.setItem(`selfcare_family_${mob}`, JSON.stringify(this.familyMembers));
      }

      this.saveProfileSnapshot({
        status: isVip ? 'Membership' : 'Regular',
        isPrimaryVip: isVip,
        planName: isVip ? 'CarePass VIP' : 'Regular',
        expiryDate: expiryStr,
        coveredMembers: paidIds
      });

      this.renderPrimaryUser();
      this.renderFamilyOptions();
      this.calculateTotal();
      return true;
    } catch (e) {
      return false;
    }
  },

  loadUserData() {
    const snap = this.loadProfileSnapshot();
    const authUser = (typeof Auth !== 'undefined' && typeof Auth.getUser === 'function') ? Auth.getUser() : null;
    const activeMobile = this.resolveSessionMobile();

    let storedUser = authUser || snap?.currentUser || null;
    if (!storedUser || !storedUser.name) {
      const keys = [
        activeMobile ? `selfcare_profile_${activeMobile}` : null,
        'selfcare_customer_profile',
        'selfcare_permanent_user',
        'selfcare_user'
      ].filter(Boolean);

      for (const k of keys) {
        try {
          const raw = localStorage.getItem(k);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
              storedUser = { ...(parsed || {}), ...(storedUser || {}) };
              if (storedUser.name && this.cleanMobile(storedUser.mobile)) break;
            }
          }
        } catch (e) {}
      }
    }

    const userMobile = activeMobile || this.cleanMobile(storedUser && (storedUser.mobile || storedUser.Mobile || storedUser.phone));

    this.currentUser = {
      name: (storedUser && (storedUser.name || storedUser.Name) || '').trim() || 'Valued Customer',
      mobile: userMobile,
      email: (storedUser && (storedUser.email || storedUser.Email)) || '',
      userId: (storedUser && (storedUser.userId || storedUser.UserID)) || (userMobile ? 'SCD_' + userMobile : ''),
      membership: (storedUser && (storedUser.membership || storedUser.Membership)) || 'Regular',
      membershipExpiry: (storedUser && (storedUser.membershipExpiry || storedUser.MembershipExpiry || storedUser.vipExpiry)) || ''
    };

    try {
      const isFamilyScope = (typeof Auth !== 'undefined' && typeof Auth.isFamilyAccount === 'function')
        ? Auth.isFamilyAccount()
        : false;
      if (isFamilyScope) {
        this.familyMembers = [];
        return;
      }
      const rawFam = (userMobile && localStorage.getItem(`selfcare_family_${userMobile}`))
        || localStorage.getItem('selfcare_family_members');
      const parsed = rawFam ? JSON.parse(rawFam) : (snap?.familyMembers || []);
      this.familyMembers = Array.isArray(parsed)
        ? parsed.filter((m) => String((m && m.status) || '').toLowerCase() !== 'migrated')
        : [];
    } catch (e) {
      this.familyMembers = [];
    }
  },

  applyPrimaryVipState(expiryStr) {
    let validExp = null;
    if (expiryStr) {
      const exp = new Date(expiryStr);
      if (!isNaN(exp.getTime())) {
        if (exp <= new Date()) return false;
        validExp = exp;
      }
    }

    this.isPrimaryVip = true;
    this.primaryExpiry = validExp;
    this.currentUser.membership = 'Membership';
    this.isPrimarySelected = false;

    const banner = document.getElementById('already-member-banner');
    const validText = document.getElementById('membership-validity-text');
    if (banner) banner.style.display = 'flex';
    if (validText) {
      validText.textContent = validExp ? `Valid until: ${this.formatDateTime(validExp)}` : 'Active VIP Member';
    }
    return true;
  },

  checkExistingMembership() {
    const isFamilyScope = (typeof Auth !== 'undefined' && typeof Auth.isFamilyAccount === 'function')
      ? Auth.isFamilyAccount()
      : false;
    const activeMobile = this.currentUser.mobile;
    if (!isFamilyScope && activeMobile) {
      const raw = localStorage.getItem(`selfcare_membership_${activeMobile}`) || localStorage.getItem('selfcare_membership');
      if (raw) {
        try {
          const mem = JSON.parse(raw);
          const status = mem && (mem.status || mem.membership || mem.Membership);
          if (mem && (this.isActiveMembershipStatus(status) || mem.isPrimaryVip === true)) {
            this.applyPrimaryVipState(mem.expiryDate || mem.vipExpiry || mem.primaryExpiry || '');
            return;
          }
        } catch (e) {}
      }
    }

    if (this.isActiveMembershipStatus(this.currentUser.membership)) {
      this.applyPrimaryVipState(this.currentUser.membershipExpiry || '');
    }
  },

  async syncProfileFromBackend() {
    if (!navigator.onLine || typeof Api === 'undefined' || typeof Api.request !== 'function') return;
    const activeMobile = this.currentUser.mobile;
    const activeUserId = this.currentUser.userId || (activeMobile ? 'SCD_' + activeMobile : '');

    try {
      const res = await Api.request('getProfile', { userId: activeUserId, mobile: activeMobile }, true);
      const data = this.unwrapResponse(res);
      const p = (data && data.profile && typeof data.profile === 'object') ? data.profile : null;
      if (!p) return;

      const resolvedMob = this.cleanMobile(p.mobile || p.Mobile || activeMobile);
      const resolvedName = (p.name || p.Name || '').trim();
      const resolvedMem = p.membership || p.Membership || this.currentUser.membership;
      const resolvedExp = p.membershipExpiry || p.MembershipExpiry || this.currentUser.membershipExpiry || '';

      this.currentUser = {
        ...this.currentUser,
        userId: p.userId || p.UserID || activeUserId || (resolvedMob ? 'SCD_' + resolvedMob : ''),
        name: resolvedName || this.currentUser.name,
        mobile: resolvedMob || this.currentUser.mobile,
        email: p.email || p.Email || this.currentUser.email,
        membership: resolvedMem,
        membershipExpiry: resolvedExp
      };

      if (this.isActiveMembershipStatus(resolvedMem)) {
        this.applyPrimaryVipState(resolvedExp);
      }

      if (resolvedMob) {
        const serialized = JSON.stringify(this.currentUser);
        localStorage.setItem('selfcare_active_user', resolvedMob);
        localStorage.setItem(`selfcare_profile_${resolvedMob}`, serialized);
        localStorage.setItem('selfcare_customer_profile', serialized);
        localStorage.setItem('selfcare_permanent_user', serialized);
      }

      this.saveProfileSnapshot();
      this.renderPrimaryUser();
      this.calculateTotal();
    } catch (err) {
      console.warn('Membership profile sync warning:', err);
    }
  },

  async syncMembershipFromBackend() {
    const activeMobile = this.currentUser.mobile;
    if (!activeMobile || activeMobile.length !== 10) return;

    if (navigator.onLine && typeof Api !== 'undefined' && typeof Api.request === 'function') {
      try {
        const res = await Api.request('getMembershipStatus', {
          mobile: activeMobile,
          primaryMobile: activeMobile,
          userId: this.currentUser.userId || ('SCD_' + activeMobile)
        }, true);
        const data = this.unwrapResponse(res);

        if (data && (data.status === 'success' || data.success === true || data.isMember !== undefined)) {
          let updated = false;

          const isVip = Boolean(
            data.isPrimaryVip ||
            data.isMember ||
            this.isActiveMembershipStatus(data.membership)
          );
          const expiryStr = data.primaryExpiry || data.expiryDate || '';

          if (isVip && this.applyPrimaryVipState(expiryStr)) {
            localStorage.setItem(`selfcare_membership_${activeMobile}`, JSON.stringify({
              status: 'Membership',
              membership: 'Membership',
              expiryDate: this.primaryExpiry ? this.primaryExpiry.toISOString() : ''
            }));
            localStorage.setItem('selfcare_is_vip_member', 'true');
            updated = true;
          }

          const paidIds = data.paidFamilyMemberIds || [];
          const expiryMap = data.familyExpiryMap || {};

          if (Array.isArray(data.familyMembers) && data.familyMembers.length > 0 && data.scope !== 'FAMILY') {
            this.familyMembers = data.familyMembers.map((serverMember) => {
              const localMatch = this.familyMembers.find((f) => f.id === serverMember.id) || {};
              return { ...localMatch, ...serverMember };
            });
            updated = true;
          } else if (paidIds.length > 0) {
            this.familyMembers = this.familyMembers.map((m) => {
              if (paidIds.includes(m.id)) {
                this.selectedMemberIds.delete(m.id);
                return {
                  ...m,
                  membership: 'Membership',
                  expiryDate: expiryMap[m.id] || expiryStr
                };
              }
              return m;
            });
            updated = true;
          }

          if (updated) {
            if (data.scope !== 'FAMILY') {
              localStorage.setItem('selfcare_family_members', JSON.stringify(this.familyMembers));
              localStorage.setItem(`selfcare_family_${activeMobile}`, JSON.stringify(this.familyMembers));
            }
            this.saveProfileSnapshot({
              status: isVip ? 'Membership' : 'Regular',
              isPrimaryVip: isVip,
              planName: isVip ? 'CarePass VIP' : 'Regular',
              expiryDate: expiryStr,
              coveredMembers: paidIds
            });
            this.renderPrimaryUser();
            this.renderFamilyOptions();
            this.calculateTotal();
          }
        }
      } catch (err) {
        console.warn('Membership backend sync warning:', err);
      }
    }
  },

  formatDateTime(dateObj) {
    if (!dateObj) return '';
    const d = new Date(dateObj);
    if (isNaN(d.getTime())) return '';
    const dateStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
    return `${dateStr} at ${timeStr}`;
  },

  renderPrimaryUser() {
    const container = document.getElementById('primary-user-container');
    if (!container) return;

    const safeName = this.safeEscape(this.currentUser.name);
    const displayMobile = this.currentUser.mobile ? '+91 ' + this.safeEscape(this.currentUser.mobile) : 'Active Account';

    if (this.isPrimaryVip) {
      const validLine = this.primaryExpiry
        ? `✔ Active • Valid till: ${this.formatDateTime(this.primaryExpiry)}`
        : '✔ Active VIP Member';
      container.innerHTML = `
        <div class="member-select-row vip-active-card">
          <div class="vip-badge-icon">👑</div>
          <div class="member-row-info">
            <div class="name-line">
              <strong>${safeName}</strong>
              <span class="relation-tag vip-tag">PRIMARY (YOU) • VIP</span>
            </div>
            <span class="member-sub">${displayMobile}</span>
            <span class="validity-time-green">${validLine}</span>
          </div>
          <div class="paid-status-text">PAID</div>
        </div>
      `;
    } else {
      container.innerHTML = `
        <div class="member-select-row ${this.isPrimarySelected ? 'selected' : ''}" id="primary-select-row">
          <label class="custom-checkbox">
            <input type="checkbox" id="chk_primary" ${this.isPrimarySelected ? 'checked' : ''}>
            <span class="checkmark"></span>
          </label>
          <div class="member-row-info">
            <div class="name-line">
              <strong>${safeName}</strong>
              <span class="relation-tag self-tag">PRIMARY (YOU)</span>
            </div>
            <span class="member-sub">${displayMobile}</span>
          </div>
          <div class="row-price">₹${this.PER_HEAD_PRICE}</div>
        </div>
      `;
      container.querySelector('#primary-select-row')?.addEventListener('click', () => this.togglePrimarySelect());
      container.querySelector('#chk_primary')?.addEventListener('change', (e) => {
        e.stopPropagation();
        this.togglePrimarySelect();
      });
    }
  },

  togglePrimarySelect() {
    if (this.isPrimaryVip) return;
    this.isPrimarySelected = !this.isPrimarySelected;
    this.renderPrimaryUser();
    this.calculateTotal();
  },

  renderFamilyOptions() {
    const container = document.getElementById('family-members-selection-list');
    if (!container) return;

    if (!this.familyMembers || this.familyMembers.length === 0) {
      container.innerHTML = `
        <div style="font-size:12px; color:#6B7280; padding:10px 0; text-align:center;">
          No family members saved yet. Click below to add.
        </div>
      `;
      return;
    }

    container.innerHTML = this.familyMembers.map((m, idx) => {
      const isVip = this.isMemberVipActive(m);
      const isSelected = this.selectedMemberIds.has(m.id);
      const safeName = this.safeEscape(m.name);
      const relationUpper = this.safeEscape(String(m.relation || 'Member').toUpperCase());
      const memberSub = `${m.age ? this.safeEscape(m.age) + ' Yrs • ' : ''}${m.mobile ? '+91 ' + this.safeEscape(m.mobile) : 'Same address'}`;

      if (isVip) {
        const validLine = m.expiryDate
          ? `✔ Active • Valid till: ${this.formatDateTime(m.expiryDate)}`
          : '✔ Active VIP Member';
        return `
          <div class="member-select-row vip-active-card">
            <div class="vip-badge-icon">👑</div>
            <div class="member-row-info">
              <div class="name-line">
                <strong>${safeName}</strong>
                <span class="relation-tag vip-tag">${relationUpper} • VIP</span>
              </div>
              <span class="member-sub">${memberSub}</span>
              <span class="validity-time-green">${validLine}</span>
            </div>
            <div class="paid-status-text">PAID</div>
          </div>
        `;
      }

      return `
        <div class="member-select-row ${isSelected ? 'selected' : ''}" data-fam-idx="${idx}">
          <label class="custom-checkbox">
            <input type="checkbox" id="chk_${this.safeEscape(m.id)}" ${isSelected ? 'checked' : ''}>
            <span class="checkmark"></span>
          </label>
          <div class="member-row-info">
            <div class="name-line">
              <strong>${safeName}</strong>
              <span class="relation-tag">${relationUpper}</span>
            </div>
            <span class="member-sub">${memberSub}</span>
          </div>
          <div class="row-price">+₹${this.PER_HEAD_PRICE}</div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('[data-fam-idx]').forEach(row => {
      const m = this.familyMembers[Number(row.getAttribute('data-fam-idx'))];
      if (!m) return;
      row.addEventListener('click', () => this.toggleFamilySelect(m.id));
      row.querySelector('input[type="checkbox"]')?.addEventListener('change', (e) => {
        e.stopPropagation();
        this.toggleFamilySelect(m.id);
      });
    });
  },

  toggleFamilySelect(memberId) {
    const member = this.familyMembers.find((m) => m.id === memberId);
    if (member && this.isMemberVipActive(member)) return;

    if (this.selectedMemberIds.has(memberId)) {
      this.selectedMemberIds.delete(memberId);
    } else {
      this.selectedMemberIds.add(memberId);
    }
    this.renderFamilyOptions();
    this.calculateTotal();
  },

  calculateTotal() {
    const isPrimaryBilled = !this.isPrimaryVip && this.isPrimarySelected;
    const primaryCount = isPrimaryBilled ? 1 : 0;
    const familyCount = this.selectedMemberIds.size;
    const totalCount = primaryCount + familyCount;
    const totalAmount = totalCount * this.PER_HEAD_PRICE;

    const primaryBillRow = document.getElementById('bill-primary-row');
    const primaryAmtEl = document.getElementById('bill-primary-amount');
    const famRow = document.getElementById('bill-family-row');
    const famCountEl = document.getElementById('bill-family-count');
    const famAmtEl = document.getElementById('bill-family-amount');
    const grandTotalEl = document.getElementById('bill-grand-total');
    const ctaBtn = document.getElementById('pay-razorpay-btn');
    const ctaText = document.getElementById('cta-btn-text');

    if (primaryBillRow) primaryBillRow.style.display = isPrimaryBilled ? 'flex' : 'none';
    if (primaryAmtEl) primaryAmtEl.textContent = `₹${this.PER_HEAD_PRICE}`;

    if (familyCount > 0) {
      if (famRow) famRow.style.display = 'flex';
      if (famCountEl) famCountEl.textContent = familyCount;
      if (famAmtEl) famAmtEl.textContent = `₹${familyCount * this.PER_HEAD_PRICE}`;
    } else if (famRow) {
      famRow.style.display = 'none';
    }

    if (grandTotalEl) grandTotalEl.textContent = `₹${totalAmount}`;

    if (ctaBtn && ctaText) {
      if (totalCount === 0) {
        ctaBtn.disabled = true;
        ctaText.textContent = this.isPrimaryVip ? 'All members up to date' : 'Select a member to activate VIP';
      } else {
        ctaBtn.disabled = false;
        ctaText.textContent = `Pay ₹${totalAmount} Online & Activate VIP`;
      }
    }
  },

  async initiatePayment() {
    const activeMobile = this.currentUser.mobile;
    if (!activeMobile || activeMobile.length !== 10) {
      this.notify('Please log in with a valid 10-digit mobile number to purchase VIP Membership.', 'error');
      window.location.href = 'login.html';
      return;
    }

    if (typeof Razorpay === 'undefined') {
      this.notify('Razorpay payment gateway failed to load. Please retry.', 'error');
      return;
    }

    const isPrimaryBilled = !this.isPrimaryVip && this.isPrimarySelected;
    const totalMembers = (isPrimaryBilled ? 1 : 0) + this.selectedMemberIds.size;
    const totalAmount = totalMembers * this.PER_HEAD_PRICE;

    if (totalMembers === 0) {
      this.notify('Please select at least one member to activate VIP.', 'error');
      return;
    }

    const selectedFamilyList = this.familyMembers.filter((m) => this.selectedMemberIds.has(m.id));
    const payBtn = document.getElementById('pay-razorpay-btn');
    const originalBtnContent = payBtn ? payBtn.innerHTML : '';

    try {
      if (payBtn) {
        payBtn.disabled = true;
        payBtn.innerHTML = '<span>⏳ Preparing Secure Payment...</span>';
      }

      let orderRes = null;
      if (typeof Api !== 'undefined' && typeof Api.createRazorpayOrder === 'function') {
        orderRes = await Api.createRazorpayOrder({
          amount: totalAmount,
          finalAmount: totalAmount,
          bookingId: 'VIP_' + Date.now(),
          patientName: this.currentUser.name,
          patientPhone: activeMobile
        });
      }

      const razorpayKey = (orderRes && orderRes.keyId)
        || (typeof Config !== 'undefined' && Config.RAZORPAY_KEY_ID)
        || 'rzp_live_Tq9S3sQhh5B3hW';
      const orderId = orderRes && (orderRes.orderId || orderRes.id);

      const options = {
        key: razorpayKey,
        amount: totalAmount * 100,
        currency: 'INR',
        name: 'Selfcare Diagnostics',
        description: `CarePass 1-Year VIP Membership (${totalMembers} Members @ ₹99)`,
        image: 'assets/images/logo.png',
        prefill: {
          name: this.currentUser.name,
          contact: activeMobile,
          email: this.currentUser.email || ''
        },
        theme: { color: '#4A154B' },
        handler: async (response) => {
          await MembershipPage.handlePaymentSuccess(response, totalAmount, selectedFamilyList, isPrimaryBilled);
        },
        modal: {
          ondismiss: function() {
            if (payBtn) {
              payBtn.disabled = false;
              payBtn.innerHTML = originalBtnContent;
            }
          }
        }
      };

      if (orderId) options.order_id = orderId;

      const rzp = new Razorpay(options);
      rzp.on('payment.failed', function(response) {
        MembershipPage.notify(`Payment Incomplete: ${response.error?.description || 'Transaction was not completed.'}`, 'error');
        if (payBtn) {
          payBtn.disabled = false;
          payBtn.innerHTML = originalBtnContent;
        }
      });

      rzp.open();
    } catch (err) {
      console.error(err);
      this.notify(err.message || 'Payment could not be initialized.', 'error');
      if (payBtn) {
        payBtn.disabled = false;
        payBtn.innerHTML = originalBtnContent;
      }
    }
  },

  async handlePaymentSuccess(razorpayResponse, amount, coveredFamily, primaryIncluded) {
    const activeMobile = this.currentUser.mobile;
    const today = new Date();
    const expiry = new Date();
    expiry.setFullYear(today.getFullYear() + 1);
    const selectedFamilyIds = coveredFamily.map((f) => f.id);
    const paymentId = razorpayResponse?.razorpay_payment_id || ('PAY_' + Date.now());

    if (primaryIncluded) {
      this.isPrimaryVip = true;
      this.primaryExpiry = expiry;
      this.currentUser.membership = 'Membership';
      this.isPrimarySelected = false;

      const membershipRecord = {
        status: 'Membership',
        membership: 'Membership',
        plan: 'CarePass 1 Year VIP',
        perHeadPrice: this.PER_HEAD_PRICE,
        amount,
        paymentId,
        startDate: today.toISOString(),
        expiryDate: expiry.toISOString()
      };
      localStorage.setItem(`selfcare_membership_${activeMobile}`, JSON.stringify(membershipRecord));
      localStorage.setItem('selfcare_is_vip_member', 'true');

      let storedUser = {};
      try {
        storedUser = JSON.parse(localStorage.getItem(`selfcare_profile_${activeMobile}`) || '{}');
      } catch (e) {}
      storedUser.membership = 'Membership';
      storedUser.vipExpiry = expiry.toISOString();
      localStorage.setItem(`selfcare_profile_${activeMobile}`, JSON.stringify(storedUser));
    }

    this.familyMembers = this.familyMembers.map((m) => {
      if (selectedFamilyIds.includes(m.id)) {
        return { ...m, membership: 'Membership', expiryDate: expiry.toISOString() };
      }
      return m;
    });

    this.selectedMemberIds.clear();
    localStorage.setItem('selfcare_family_members', JSON.stringify(this.familyMembers));
    localStorage.setItem(`selfcare_family_${activeMobile}`, JSON.stringify(this.familyMembers));
    this.saveProfileSnapshot({
      status: 'Membership',
      isPrimaryVip: true,
      planName: 'CarePass VIP',
      expiryDate: expiry.toISOString()
    });

    if (navigator.onLine && typeof Api !== 'undefined' && typeof Api.request === 'function') {
      try {
        const res = await Api.request('saveMembership', {
          mobile: activeMobile,
          primaryUserId: this.currentUser.userId,
          paymentId,
          amount,
          perHeadPrice: this.PER_HEAD_PRICE,
          expiryDate: expiry.toISOString(),
          primaryIncluded,
          familyMemberIds: JSON.stringify(selectedFamilyIds),
          familyMembers: JSON.stringify(coveredFamily)
        }, false);
        if (res && res.status === 'error') {
          this.notify(res.message || 'Membership saved locally; backend sync pending.', 'error');
        }
      } catch (err) {
        console.warn('Backend sync warning:', err);
        this.notify('Membership saved locally; backend sync pending.', 'info');
      }
    }

    if (typeof App !== 'undefined' && App.notifyVipSuccess) {
      App.notifyVipSuccess();
    }

    this.renderPrimaryUser();
    this.renderFamilyOptions();
    this.calculateTotal();
    this.showSuccessModal(expiry);
  },

  showSuccessModal(expiry) {
    const formattedDate = this.formatDateTime(expiry);
    const modalHtml = `
      <div id="vip-success-modal" style="position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.75); display:flex; align-items:center; justify-content:center; z-index:99999; padding:20px; backdrop-filter:blur(4px);">
        <div style="background:#fff; border-radius:18px; padding:24px; max-width:340px; width:100%; text-align:center; box-shadow:0 15px 35px rgba(0,0,0,0.3); animation: popModal 0.3s ease;">
          <div style="font-size:48px; margin-bottom:10px; filter:drop-shadow(0 2px 5px rgba(245,158,11,0.5));">👑</div>
          <h3 style="color:#4A154B; margin:0 0 8px 0; font-size:20px; font-weight:800;">VIP Membership Activated!</h3>
          <p style="color:#4B5563; font-size:13px; line-height:1.5; margin:0 0 16px 0;">
            Congratulations! VIP Crown status is now active across all member accounts.
          </p>
          <div style="background:#F0FDF4; border:1px solid #86EFAC; border-radius:10px; padding:10px; font-size:12px; color:#15803D; margin-bottom:20px; font-weight:600;">
            ✔ Valid till: ${this.safeEscape(formattedDate)}
          </div>
          <button id="vip-success-done-btn" style="width:100%; background:linear-gradient(135deg, #078866, #045D49); color:#fff; border:none; padding:13px; border-radius:12px; font-weight:800; font-size:14px; cursor:pointer; box-shadow:0 4px 12px rgba(7,136,102,0.3);">
            Done &amp; View Status
          </button>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHtml);
    document.getElementById('vip-success-done-btn')?.addEventListener('click', () => {
      document.getElementById('vip-success-modal')?.remove();
      window.location.reload();
    });
  },

  toggleAddMemberModal(show) {
    const modal = document.getElementById('quick-add-modal');
    if (modal) modal.style.display = show ? 'flex' : 'none';
  },

  async handleSaveQuickMember() {
    const name = document.getElementById('quick-name').value.trim();
    const relation = document.getElementById('quick-relation').value;
    const age = document.getElementById('quick-age').value.trim();
    const mobile = this.cleanMobile(document.getElementById('quick-mobile').value);

    if (!name) {
      this.notify('Please enter member name', 'error');
      return;
    }

    const activeMobile = this.currentUser.mobile;
    const newMember = {
      id: 'FAM_' + Date.now(),
      name,
      relation,
      age,
      mobile,
      membership: 'Regular'
    };

    if (navigator.onLine && typeof Api !== 'undefined' && typeof Api.request === 'function' && activeMobile) {
      try {
        const res = await Api.request('saveFamilyMember', {
          primaryMobile: activeMobile,
          primaryUserId: this.currentUser.userId,
          primaryUserName: this.currentUser.name,
          id: newMember.id,
          name: newMember.name,
          relation: newMember.relation,
          age: newMember.age,
          mobile: newMember.mobile,
          membership: 'Regular'
        }, false);
        if (res && res.status === 'error') {
          this.notify(res.message || 'Could not add family member.', 'error');
          return;
        }
      } catch (err) {
        this.notify(err.message || 'Could not sync family member.', 'error');
        return;
      }
    }

    this.familyMembers.push(newMember);
    this.selectedMemberIds.add(newMember.id);

    const serialized = JSON.stringify(this.familyMembers);
    localStorage.setItem('selfcare_family_members', serialized);
    if (activeMobile) localStorage.setItem(`selfcare_family_${activeMobile}`, serialized);
    this.saveProfileSnapshot();

    this.toggleAddMemberModal(false);
    this.renderFamilyOptions();
    this.calculateTotal();
    this.notify(`${name} added to family members ✓`, 'success');
  }
};

document.addEventListener('DOMContentLoaded', () => {
  MembershipPage.init();
});
