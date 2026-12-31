/* file: assets/js/auth.js */
/**
 * Selfcare Diagnostics - Backend-Verified Session & Route Guard v5.2.1
 * - Zero localStorage PII / passwords / credentials (opaque sessionToken only)
 * - In-memory user profile hydration via backend checkSession()
 * - Lifetime backend sessions until manual logout revokes SessionToken
 * - Strict role & account-scope isolation (MAIN vs FAMILY vs STAFF)
 */

const Auth = {
  SESSION_TOKEN_KEY: 'scd_session_token',
  SESSION_HINT_KEY: 'scd_session_hint', // Non-PII routing hint: { accountType, scope, role }

  _memorySession: null,
  _memoryUser: null,
  _sessionPromise: null,

  ROLE_HOME_PAGES: {
    admin: 'admin.html',
    homecollection: 'home-collection.html',
    home_collection: 'home-collection.html',
    captain: 'home-collection.html',
    technician: 'technician.html',
    lab: 'technician.html',
    lab_desk: 'technician.html',
    hclab: 'hclab.html',
    customer: 'customer.html',
    patient: 'customer.html'
  },

  ROLE_ALLOWED_PAGES: {
    homecollection: ['home-collection.html', 'newbookings.html', 'wallet.html', 'ild.html', 'pdf.html', 'upi-pay.html'],
    technician: ['technician.html', 'pdf.html'],
    hclab: ['hclab.html', 'pdf.html'],
    admin: [
      'admin.html', 'home-collection.html', 'technician.html', 'hclab.html',
      'newbookings.html', 'wallet.html', 'ild.html', 'pdf.html',
      'customer.html', 'bookings.html', 'reports.html', 'profile.html',
      'cart.html', 'tests.html', 'packages.html', 'refer.html', 'membership.html', 'blood.html'
    ],
    customer: [
      'customer.html', 'bookings.html', 'reports.html', 'profile.html',
      'cart.html', 'tests.html', 'packages.html', 'refer.html', 'membership.html', 'blood.html', 'pdf.html'
    ]
  },

  LEGACY_KEYS_TO_PURGE: [
    'selfcare_active_user',
    'selfcare_customer_profile',
    'selfcare_auth_token',
    'selfcare_user_role',
    'selfcare_staff_session',
    'selfcare_active_tech',
    'selfcare_active_technician',
    'selfcare_active_hclab',
    'selfcare_captain_session',
    'selfcare_tech_workspace',
    'selfcare_permanent_user',
    'selfcare_user_session',
    'selfcare_patient_credentials',
    'selfcare_users_db',
    'selfcare_family_members',
    'selfcare_is_vip_member',
    'selfcare_membership'
  ],

  purgeLegacyPiiStorage() {
    try {
      this.LEGACY_KEYS_TO_PURGE.forEach((k) => localStorage.removeItem(k));
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (
          key.startsWith('selfcare_profile_') ||
          key.startsWith('selfcare_family_') ||
          key.startsWith('selfcare_membership_') ||
          key.startsWith('selfcare_bookings_') ||
          key.startsWith('selfcare_cart_')
        ) {
          localStorage.removeItem(key);
        }
      }
    } catch (e) {}
  },

  getCurrentPage() {
    if (typeof window === 'undefined') return '';
    const p = window.location.pathname.toLowerCase();
    return p.split('/').pop() || 'index.html';
  },

  canRedirect(target) {
    try {
      const key = 'scd_guard_loop';
      const now = Date.now();
      const prev = JSON.parse(sessionStorage.getItem(key) || 'null');
      if (prev && prev.target === target && now - prev.ts < 3000 && prev.count >= 2) {
        console.warn('[Auth] Redirect loop prevented for:', target);
        return false;
      }
      const count = prev && prev.target === target && now - prev.ts < 3000 ? prev.count + 1 : 1;
      sessionStorage.setItem(key, JSON.stringify({ target, ts: now, count }));
      return true;
    } catch (e) {
      return true;
    }
  },

  safeReplace(target) {
    if (!target) return false;
    const currentFile = this.getCurrentPage();
    const targetFile = String(target).split('?')[0].split('/').pop().toLowerCase();
    if (currentFile === targetFile) return false;
    if (!this.canRedirect(target)) return false;
    window.location.replace(target);
    return true;
  },

  getSessionToken() {
    try {
      return String(localStorage.getItem(this.SESSION_TOKEN_KEY) || '').trim();
    } catch (e) {
      return '';
    }
  },

  getSessionHint() {
    try {
      const raw = localStorage.getItem(this.SESSION_HINT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  },

  saveSessionToken(token, meta = {}) {
    const cleanToken = String(token || '').trim();
    if (!cleanToken) return false;
    try {
      this.purgeLegacyPiiStorage();
      localStorage.setItem(this.SESSION_TOKEN_KEY, cleanToken);
      const hint = {
        accountType: String(meta.accountType || 'CUSTOMER').toUpperCase(),
        scope: String(meta.scope || (meta.accountType === 'STAFF' ? 'STAFF' : 'MAIN')).toUpperCase(),
        role: this.normalizeRoleKey(meta.role || 'customer', meta.accountType || '')
      };
      localStorage.setItem(this.SESSION_HINT_KEY, JSON.stringify(hint));
      this._memorySession = { authenticated: true, token: cleanToken, activeId: meta.activeId || '', ...hint };
      this._memoryUser = null;
      this._sessionPromise = null;
      try { sessionStorage.removeItem('scd_guard_loop'); } catch (e) {}
      return true;
    } catch (e) {
      return false;
    }
  },

  setMemoryUser(userProfile = null) {
    if (!userProfile || typeof userProfile !== 'object') return;
    this._memoryUser = { ...(this._memoryUser || {}), ...userProfile };
    if (this._memorySession && this._memorySession.authenticated) {
      this._memorySession = { ...this._memorySession, user: this._memoryUser };
    }
  },

  clearLocalAuth() {
    this._memorySession = null;
    this._memoryUser = null;
    this._sessionPromise = null;
    try {
      localStorage.removeItem(this.SESSION_TOKEN_KEY);
      localStorage.removeItem(this.SESSION_HINT_KEY);
      this.purgeLegacyPiiStorage();
      sessionStorage.removeItem('scd_guard_loop');
      sessionStorage.removeItem('scd_login_loop');
    } catch (e) {}
  },

  normalizeRoleKey(rawRole, accountType = '') {
    const typeUpper = String(accountType || '').toUpperCase().trim();
    const role = String(rawRole || '').toLowerCase().trim();

    if (typeUpper === 'STAFF' || ['admin', 'technician', 'homecollection', 'home_collection', 'captain', 'hclab', 'lab', 'lab_desk'].includes(role)) {
      if (role === 'admin') return 'admin';
      if (role === 'homecollection' || role === 'home_collection' || role === 'captain') return 'homecollection';
      if (role === 'hclab' || role === 'clinic' || role === 'small_lab') return 'hclab';
      return 'technician';
    }
    return 'customer';
  },

  getHomePageForRole(role, accountType = '') {
    const key = this.normalizeRoleKey(role, accountType);
    return this.ROLE_HOME_PAGES[key] || 'customer.html';
  },

  getStaffHomePage() {
    const role = this.getRole();
    if (role === 'admin') return 'admin.html';
    if (role === 'homecollection') return 'home-collection.html';
    if (role === 'hclab') return 'hclab.html';
    return 'technician.html';
  },

  async apiCall(action, payload = {}) {
    if (typeof Api !== 'undefined' && typeof Api.request === 'function') {
      return Api.request(action, payload, false);
    }
    const gasUrl = (typeof Config !== 'undefined' && Config.GAS_WEB_APP_URL) ? Config.GAS_WEB_APP_URL.trim() : '';
    if (!gasUrl) throw new Error('Backend endpoint is not configured.');

    const url = new URL(gasUrl);
    url.searchParams.set('action', action);
    const res = await fetch(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, ...payload })
    });
    const json = await res.json();
    if (!res.ok || json.status === 'error') {
      const err = new Error(json.message || 'Session request failed.');
      err.code = json.code || (res.status === 401 ? 'UNAUTHORIZED' : '');
      err.status = res.status;
      throw err;
    }
    return json.data !== undefined ? json.data : json;
  },

  async checkSession(forceRefresh = false) {
    const token = this.getSessionToken();
    if (!token) {
      this._memorySession = { authenticated: false };
      this._memoryUser = null;
      return this._memorySession;
    }

    if (!forceRefresh && this._memorySession && this._memorySession.authenticated && this._memoryUser) {
      return this._memorySession;
    }

    if (!forceRefresh && this._sessionPromise) {
      return this._sessionPromise;
    }

    this._sessionPromise = (async () => {
      try {
        const res = await this.apiCall('checkSession', { sessionToken: token });
        if (!res || res.revoked === true || res.authenticated === false) {
          this.clearLocalAuth();
          return { authenticated: false, revoked: Boolean(res?.revoked) };
        }

        const accountType = String(res.accountType || 'CUSTOMER').toUpperCase();
        const role = this.normalizeRoleKey(res.role || (accountType === 'STAFF' ? 'technician' : 'customer'), accountType);
        const activeId = String(res.activeId || '').trim();
        const scope = String(res.scope || (activeId.startsWith('FAM_') ? 'FAMILY' : (accountType === 'STAFF' ? 'STAFF' : 'MAIN'))).toUpperCase();

        const rawUser = res.user || res.profile || null;
        this._memoryUser = rawUser ? { ...(this._memoryUser || {}), ...rawUser } : this._memoryUser;
        this._memorySession = {
          authenticated: true,
          token,
          accountType,
          scope,
          role,
          activeId,
          user: this._memoryUser
        };

        try {
          localStorage.setItem(this.SESSION_HINT_KEY, JSON.stringify({ accountType, scope, role }));
        } catch (e) {}

        return this._memorySession;
      } catch (err) {
        const msg = String(err?.message || '').toUpperCase();
        const code = String(err?.code || '').toUpperCase();
        const isExplicitRevocation =
          err?.status === 401 ||
          code === 'UNAUTHORIZED' ||
          code === 'SESSION_REVOKED' ||
          code === 'SESSION_EXPIRED' ||
          msg.includes('UNAUTHORIZED') ||
          msg.includes('REVOKED');

        if (isExplicitRevocation) {
          this.clearLocalAuth();
          return { authenticated: false, revoked: true, error: err?.message || '' };
        }

        // Offline/transient error: preserve session hint so staff/customer pages don't bounce
        const hint = this.getSessionHint();
        if (hint && token) {
          return {
            authenticated: true,
            offline: true,
            token,
            accountType: hint.accountType || 'CUSTOMER',
            scope: hint.scope || 'MAIN',
            role: hint.role || 'customer',
            activeId: '',
            user: this._memoryUser,
            error: err?.message || ''
          };
        }

        return { authenticated: false, offline: true, error: err?.message || '' };
      } finally {
        this._sessionPromise = null;
      }
    })();

    return this._sessionPromise;
  },

  isLoggedIn() {
    if (this._memorySession && this._memorySession.authenticated) return true;
    return Boolean(this.getSessionToken());
  },

  isStaffSession() {
    const role = String(this._memorySession?.role || this.getSessionHint()?.role || '').toLowerCase();
    const type = String(this._memorySession?.accountType || this.getSessionHint()?.accountType || '').toUpperCase();
    return type === 'STAFF' || ['admin', 'technician', 'homecollection', 'hclab', 'captain', 'lab'].includes(role);
  },

  isMainAccount() {
    const scope = String(this._memorySession?.scope || this.getSessionHint()?.scope || '').toUpperCase();
    return !this.isStaffSession() && scope === 'MAIN';
  },

  isFamilyAccount() {
    const scope = String(this._memorySession?.scope || this.getSessionHint()?.scope || '').toUpperCase();
    return !this.isStaffSession() && scope === 'FAMILY';
  },

  getActiveScope() {
    const scope = String(this._memorySession?.scope || this.getSessionHint()?.scope || '').toUpperCase();
    if (scope) return scope;
    return this.isStaffSession() ? 'STAFF' : 'MAIN';
  },

  getActiveId() {
    return String(this._memorySession?.activeId || this._memoryUser?.memberId || this._memoryUser?.userId || '').trim();
  },

  getActivePatientId() {
    if (this.isFamilyAccount()) {
      const famId = this.getActiveId();
      return famId || 'SELF';
    }
    return 'SELF';
  },

  getRole() {
    return this.normalizeRoleKey(
      this._memorySession?.role || this.getSessionHint()?.role || '',
      this._memorySession?.accountType || this.getSessionHint()?.accountType || ''
    );
  },

  getUser() {
    return this._memoryUser || null;
  },

  getSession() {
    return this._memorySession || null;
  },

  async requireAuth(redirectUrl = 'login.html') {
    const session = await this.checkSession();
    if (!session || !session.authenticated) {
      if (session?.offline) return false;
      const target = encodeURIComponent(window.location.href);
      this.safeReplace(`${redirectUrl}?redirect=${target}`);
      return false;
    }

    const currentFile = this.getCurrentPage();
    const roleKey = this.normalizeRoleKey(session.role, session.accountType);
    const allowed = this.ROLE_ALLOWED_PAGES[roleKey] || [];
    if (allowed.length > 0 && currentFile && !allowed.includes(currentFile)) {
      const home = this.getHomePageForRole(session.role, session.accountType);
      this.safeReplace(home);
      return false;
    }
    return true;
  },

  async checkRouteGuard() {
    if (typeof window === 'undefined') return;
    const currentFile = this.getCurrentPage();

    if (currentFile === 'login.html' || currentFile === 'index.html' || currentFile === '') {
      this.purgeLegacyPiiStorage();
      return;
    }

    const token = this.getSessionToken();
    if (!token) {
      const target = encodeURIComponent(window.location.href);
      this.safeReplace(`login.html?redirect=${target}`);
      return;
    }

    await this.requireAuth('login.html');
  },

  async logout(options = {}) {
    const { redirect = true } = options;
    const token = this.getSessionToken();

    try {
      if (token && navigator.onLine) {
        await this.apiCall('logoutSession', { sessionToken: token });
      }
    } catch (e) {}

    this.clearLocalAuth();

    if (redirect && typeof window !== 'undefined') {
      this.safeReplace('login.html?logout=true');
    }
  }
};

Auth.purgeLegacyPiiStorage();

if (typeof window !== 'undefined') {
  window.Auth = Auth;
  window.addEventListener('pageshow', (event) => {
    const currentFile = Auth.getCurrentPage();
    if (event.persisted && currentFile !== 'login.html' && currentFile !== 'index.html') {
      Auth.checkRouteGuard();
    }
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Auth;
}
