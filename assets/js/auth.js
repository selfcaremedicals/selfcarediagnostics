/* file: assets/js/auth.js */
/**
 * Selfcare Diagnostics - Zero-Flash Isolated Permanent Auth Engine v4.0.0
 * Strict Role Separation (Lifetime Sessions until Manual Logout):
 * - Customer (10-digit mobile) -> customer.html / bookings.html / reports.html / profile.html / cart.html
 * - SCDTECH  (Home Collection) -> home-collection.html / newbookings.html / wallet.html / ild.html / pdf.html
 * - SCDLAB   (Lab Desk)        -> technician.html / pdf.html
 * - SCDHC    (HC Lab)          -> hclab.html
 * - SCDADMIN (Admin)           -> admin.html
 */

const Auth = {
  ACTIVE_USER_KEY: 'selfcare_active_user',
  PROFILE_KEY: 'selfcare_customer_profile',
  TOKEN_KEY: 'selfcare_auth_token',
  ROLE_KEY: 'selfcare_user_role',
  STAFF_SESSION_KEY: 'selfcare_staff_session',

  ROLE_HOME_PAGES: {
    admin: 'admin.html',
    home_collection: 'home-collection.html',
    lab_desk: 'technician.html',
    hclab: 'hclab.html',
    customer: 'customer.html'
  },

  ROLE_ALLOWED_PAGES: {
    home_collection: ['home-collection.html', 'newbookings.html', 'wallet.html', 'ild.html', 'pdf.html', 'upi-pay.html'],
    lab_desk: ['technician.html', 'pdf.html'],
    hclab: ['hclab.html', 'pdf.html'],
    admin: ['admin.html', 'home-collection.html', 'technician.html', 'hclab.html', 'newbookings.html', 'wallet.html', 'ild.html', 'pdf.html', 'customer.html', 'bookings.html', 'reports.html', 'profile.html', 'cart.html', 'tests.html', 'packages.html'],
    customer: ['customer.html', 'bookings.html', 'reports.html', 'profile.html', 'cart.html', 'tests.html', 'packages.html', 'refer.html', 'membership.html', 'blood.html', 'pdf.html']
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

  getCurrentPage() {
    if (typeof window === 'undefined') return '';
    const p = window.location.pathname.toLowerCase();
    return p.split('/').pop() || 'index.html';
  },

  getStaffSessionRaw() {
    try {
      return (
        localStorage.getItem(this.STAFF_SESSION_KEY) ||
        localStorage.getItem('selfcare_captain_session') ||
        localStorage.getItem('selfcare_active_tech') ||
        localStorage.getItem('selfcare_active_technician') ||
        localStorage.getItem('selfcare_active_hclab') ||
        ''
      );
    } catch (e) {
      return '';
    }
  },

  getStaffId() {
    try {
      const raw = this.getStaffSessionRaw();
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          const id = String(parsed?.id || parsed?.staffId || parsed?.captainId || parsed?.techId || '').trim().toUpperCase();
          if (id) return id;
        } catch (e) {
          const plain = String(raw).trim().toUpperCase();
          if (plain.startsWith('SCD') || plain === 'ADMIN@SELFCARE') return plain;
        }
      }
      const activeUser = String(localStorage.getItem(this.ACTIVE_USER_KEY) || '').trim().toUpperCase();
      if (activeUser.startsWith('SCD') || activeUser === 'ADMIN@SELFCARE') return activeUser;
      return '';
    } catch (e) {
      return '';
    }
  },

  getStaffRoleKey() {
    const staffId = this.getStaffId();
    const role = String(localStorage.getItem(this.ROLE_KEY) || '').trim().toLowerCase();
    const workspace = String(localStorage.getItem('selfcare_tech_workspace') || '').trim().toLowerCase();

    if (staffId === 'ADMIN@SELFCARE' || staffId.startsWith('SCDADMIN') || role === 'admin') {
      return 'admin';
    }
    if (staffId.startsWith('SCDTECH') || role === 'captain' || workspace.includes('home-collection') || Boolean(localStorage.getItem('selfcare_captain_session'))) {
      return 'home_collection';
    }
    if (staffId.startsWith('SCDHC') || role === 'hclab' || workspace.includes('hclab') || Boolean(localStorage.getItem('selfcare_active_hclab'))) {
      return 'hclab';
    }
    if (staffId.startsWith('SCDLAB') || role === 'lab' || role === 'tech' || role === 'technician' || workspace.includes('technician')) {
      return 'lab_desk';
    }
    return '';
  },

  isStaffSession() {
    return Boolean(this.getStaffRoleKey());
  },

  isCustomerLoggedIn() {
    try {
      if (this.isStaffSession()) return false;
      const activeUser = String(localStorage.getItem(this.ACTIVE_USER_KEY) || '').trim();
      const token = String(localStorage.getItem(this.TOKEN_KEY) || '').trim();
      if (activeUser && token && /^\d{10}$/.test(activeUser.replace(/\D/g, '').slice(-10))) return true;

      const legacy = localStorage.getItem('selfcare_permanent_user') || localStorage.getItem('selfcare_user_session');
      if (legacy) {
        const parsed = JSON.parse(legacy);
        const mob = String(parsed?.mobile || parsed?.phone || '').replace(/\D/g, '').slice(-10);
        return mob.length === 10;
      }
      return false;
    } catch (e) {
      return false;
    }
  },

  isLoggedIn() {
    return this.isStaffSession() || this.isCustomerLoggedIn();
  },

  getActiveRoleKey() {
    const staffRole = this.getStaffRoleKey();
    if (staffRole) return staffRole;
    if (this.isCustomerLoggedIn()) return 'customer';
    return '';
  },

  getStaffHomePage() {
    const roleKey = this.getStaffRoleKey();
    return this.ROLE_HOME_PAGES[roleKey] || 'login.html';
  },

  getHomePageForActiveRole() {
    const roleKey = this.getActiveRoleKey();
    return this.ROLE_HOME_PAGES[roleKey] || 'login.html';
  },

  checkRouteGuard() {
    try {
      if (typeof window === 'undefined') return;

      const currentFile = this.getCurrentPage();
      const currentUrl = window.location.href;
      const activeRole = this.getActiveRoleKey();

      // If on login.html or index.html: skip guard if logged out,
      // jump straight to the active role's page without flashing if logged in.
      if (currentFile === 'login.html' || currentFile === 'index.html' || currentFile === '') {
        const params = new URLSearchParams(window.location.search);
        if (params.get('logout') === 'true') return;
        if (activeRole) {
          this.safeReplace(this.ROLE_HOME_PAGES[activeRole]);
        }
        return;
      }

      // Not logged in at all -> single clean redirect to login.html
      if (!activeRole) {
        const target = encodeURIComponent(currentUrl);
        this.safeReplace(`login.html?redirect=${target}`);
        return;
      }

      // Logged in! Clear any stale loop marker
      try { sessionStorage.removeItem('scd_guard_loop'); } catch (e) {}

      // Strict role-page isolation check
      const allowed = this.ROLE_ALLOWED_PAGES[activeRole] || [];
      if (allowed.length > 0 && !allowed.includes(currentFile)) {
        const home = this.ROLE_HOME_PAGES[activeRole];
        if (home && currentFile !== home) {
          this.safeReplace(home);
          return;
        }
      }

      // Ensure Lab Desk fallback object exists if SCDLAB lands on technician.html
      if (activeRole === 'lab_desk' && currentFile === 'technician.html' && !this.getStaffSessionRaw()) {
        const staffId = this.getStaffId() || 'SCDLAB001';
        const defaultLab = {
          id: staffId,
          staffId,
          role: 'lab',
          workspace: 'technician.html',
          name: 'Lab Desk Staff',
          zone: 'Vettuvankeni Branch'
        };
        const serialized = JSON.stringify(defaultLab);
        localStorage.setItem(this.STAFF_SESSION_KEY, serialized);
        localStorage.setItem('selfcare_active_tech', serialized);
        localStorage.setItem('selfcare_active_technician', serialized);
      }
    } catch (e) {
      console.warn('[Auth] Route guard check notice:', e);
    }
  },

  getUser() {
    try {
      const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      const allowCustomerOverride = params && params.get('customer') === '1';
      if (this.isStaffSession() && !allowCustomerOverride) return null;

      const profileRaw = localStorage.getItem(this.PROFILE_KEY);
      if (profileRaw) {
        const profile = JSON.parse(profileRaw);
        if (!profile.mobile) profile.mobile = localStorage.getItem(this.ACTIVE_USER_KEY) || '';
        if (!profile.userId) profile.userId = `SCD_${profile.mobile}`;
        return profile;
      }

      const activeMobile = localStorage.getItem(this.ACTIVE_USER_KEY);
      if (activeMobile && /^\d{10}$/.test(String(activeMobile).replace(/\D/g, '').slice(-10))) {
        const clean = String(activeMobile).replace(/\D/g, '').slice(-10);
        const userVault = localStorage.getItem(`selfcare_profile_${clean}`);
        if (userVault) return JSON.parse(userVault);
        return {
          userId: `SCD_${clean}`,
          mobile: clean,
          phone: clean,
          salutation: 'Mr.',
          name: 'Customer (Self)',
          relation: 'Self',
          membership: 'Regular'
        };
      }

      const legacy = localStorage.getItem('selfcare_permanent_user') || localStorage.getItem('selfcare_user_session');
      return legacy ? JSON.parse(legacy) : null;
    } catch (e) {
      return null;
    }
  },

  getSession() {
    return this.getUser();
  },

  savePermanentSession(userData) {
    if (!userData) return false;
    const rawMobile = userData.mobile || userData.phone || '';
    const cleanMobile = String(rawMobile).replace(/\D/g, '').slice(-10);
    if (!cleanMobile) return false;

    let existingProfile = {};
    try {
      const stored = localStorage.getItem(this.PROFILE_KEY) || localStorage.getItem(`selfcare_profile_${cleanMobile}`);
      if (stored) existingProfile = JSON.parse(stored);
    } catch (e) {}

    const memStatus = userData.membership || existingProfile.membership || 'Regular';
    const memExpiry = userData.membershipExpiry || userData.vipExpiry || existingProfile.membershipExpiry || existingProfile.vipExpiry || '';
    const isVipValid = memStatus === 'Membership' && (!memExpiry || new Date(memExpiry) > new Date());

    const permanentUser = {
      ...existingProfile,
      ...userData,
      userId: userData.userId || userData.UserID || existingProfile.userId || `SCD_${cleanMobile}`,
      mobile: cleanMobile,
      phone: cleanMobile,
      salutation: userData.salutation || userData.Salutation || existingProfile.salutation || 'Mr.',
      name: userData.name || userData.Name || existingProfile.name || 'Customer (Self)',
      age: userData.age || userData.Age || existingProfile.age || existingProfile.Age || '',
      dob: userData.dob || userData.DOB || userData.dateOfBirth || existingProfile.dob || '',
      gender: userData.gender || userData.Gender || existingProfile.gender || 'Male',
      bloodGroup: userData.bloodGroup || userData.BloodGroup || existingProfile.bloodGroup || 'O+',
      email: userData.email || userData.Email || existingProfile.email || '',
      role: 'patient',
      address: userData.address || userData.Address || existingProfile.address || '',
      location: userData.location || userData.Location || existingProfile.location || '',
      membership: isVipValid ? 'Membership' : 'Regular',
      membershipExpiry: memExpiry,
      vipExpiry: memExpiry,
      verifiedAt: userData.verifiedAt || existingProfile.verifiedAt || new Date().toISOString(),
      isPermanent: true,
      lifetimeSession: true
    };

    try {
      // Clear any leftover staff keys so customer & staff never mix
      [
        this.STAFF_SESSION_KEY,
        'selfcare_active_tech',
        'selfcare_active_technician',
        'selfcare_active_hclab',
        'selfcare_captain_session',
        'selfcare_tech_workspace'
      ].forEach(k => localStorage.removeItem(k));

      const serialized = JSON.stringify(permanentUser);
      localStorage.setItem(this.ACTIVE_USER_KEY, cleanMobile);
      localStorage.setItem(this.PROFILE_KEY, serialized);
      localStorage.setItem(`selfcare_profile_${cleanMobile}`, serialized);
      localStorage.setItem(this.TOKEN_KEY, userData.token || existingProfile.token || `LIFETIME_NABL_TOKEN_${cleanMobile}`);
      localStorage.setItem(this.ROLE_KEY, 'patient');
      localStorage.setItem('selfcare_permanent_user', serialized);
      localStorage.setItem('selfcare_user_session', serialized);

      if (isVipValid) {
        localStorage.setItem('selfcare_is_vip_member', 'true');
        localStorage.setItem(`selfcare_membership_${cleanMobile}`, JSON.stringify({
          status: 'Membership',
          plan: 'CarePass 1 Year VIP',
          expiryDate: memExpiry
        }));
      } else {
        localStorage.removeItem('selfcare_is_vip_member');
      }

      if (typeof App !== 'undefined' && App.refreshVipBadges) {
        App.refreshVipBadges();
      }
      return true;
    } catch (e) {
      return false;
    }
  },

  setSession(sessionData) {
    return this.savePermanentSession(sessionData);
  },

  updateProfile(updatedFields) {
    const current = this.getUser() || {};
    return this.savePermanentSession({ ...current, ...updatedFields });
  },

  requireAuth(redirectUrl = 'login.html') {
    if (!this.isLoggedIn()) {
      const target = encodeURIComponent(window.location.href);
      this.safeReplace(`${redirectUrl}?redirect=${target}`);
      return false;
    }
    return true;
  },

  logout() {
    try {
      const activeMobile = localStorage.getItem(this.ACTIVE_USER_KEY);
      if (activeMobile) {
        const activeCart = localStorage.getItem('selfcare_cart');
        if (activeCart) localStorage.setItem(`selfcare_cart_${activeMobile}`, activeCart);
        localStorage.removeItem(`selfcare_membership_${activeMobile}`);
      }

      [
        this.ACTIVE_USER_KEY,
        this.PROFILE_KEY,
        this.TOKEN_KEY,
        this.ROLE_KEY,
        this.STAFF_SESSION_KEY,
        'selfcare_active_tech',
        'selfcare_active_technician',
        'selfcare_active_hclab',
        'selfcare_captain_session',
        'selfcare_tech_workspace',
        'selfcare_is_vip_member',
        'selfcare_permanent_user',
        'selfcare_user_session',
        'selfcare_cart',
        'cart',
        'selfcare_family_members',
        'selfcare_active_addon_booking_id',
        'selfcare_active_addon_booking_data',
        'scd_pending_share_url'
      ].forEach(k => localStorage.removeItem(k));
      try { sessionStorage.removeItem('scd_guard_loop'); } catch (e) {}

      if (typeof Utils !== 'undefined' && Utils.showToast) {
        Utils.showToast('Logged out successfully', 'info');
      }
      setTimeout(() => {
        window.location.replace('login.html?logout=true');
      }, 250);
    } catch (e) {}
  }
};

Auth.checkRouteGuard();

if (typeof window !== 'undefined') {
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      Auth.checkRouteGuard();
    }
  });
  window.Auth = Auth;
}
if (typeof module !== 'undefined' && module.exports) module.exports = Auth;
