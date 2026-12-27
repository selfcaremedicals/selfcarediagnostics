/* file: assets/js/auth.js */
/**
 * Selfcare Diagnostics - Instant Zero-Lag Permanent Auth Engine v3.9.6
 * Features:
 * - Lifetime sessions for Customer, SCDTECH, SCDLAB, SCDHC & SCDADMIN until manual logout
 * - Strict role-lock so SCDTECH cannot enter/back-swipe into Lab Desk (technician.html) or HC Lab
 * - Same-tab redirect loop guard (prevents login <-> home-collection ping-pong)
 * - Isolates Staff & Customer sessions so VIP badges don't leak without wiping stored logins
 */

const Auth = {
  ACTIVE_USER_KEY: 'selfcare_active_user',
  PROFILE_KEY: 'selfcare_customer_profile',
  TOKEN_KEY: 'selfcare_auth_token',
  ROLE_KEY: 'selfcare_user_role',
  STAFF_SESSION_KEY: 'selfcare_staff_session',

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
    if (!target || !this.canRedirect(target)) return false;
    window.location.replace(target);
    return true;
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
          const id = String(parsed?.id || parsed?.staffId || '').trim().toUpperCase();
          if (id) return id;
        } catch (e) {
          const plain = String(raw).trim().toUpperCase();
          if (plain.startsWith('SCD')) return plain;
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
    if (staffId.startsWith('SCDTECH') || workspace.includes('home-collection') || localStorage.getItem('selfcare_captain_session')) {
      return 'home_collection';
    }
    if (staffId.startsWith('SCDHC') || workspace.includes('hclab') || localStorage.getItem('selfcare_active_hclab')) {
      return 'hclab';
    }
    if (staffId.startsWith('SCDLAB') || role === 'lab' || role === 'tech' || role === 'technician') {
      return 'lab_desk';
    }
    return '';
  },

  isStaffSession() {
    try {
      if (this.getStaffRoleKey()) return true;
      if (this.getStaffSessionRaw()) return true;
      const role = String(localStorage.getItem(this.ROLE_KEY) || '').toLowerCase();
      return ['admin', 'tech', 'technician', 'captain', 'lab', 'hclab'].includes(role);
    } catch (e) {
      return false;
    }
  },

  getStaffHomePage() {
    try {
      const roleKey = this.getStaffRoleKey();
      if (roleKey === 'admin') return 'admin.html';
      if (roleKey === 'home_collection') return 'home-collection.html';
      if (roleKey === 'hclab') return 'hclab.html';
      if (roleKey === 'lab_desk') return 'technician.html';

      const workspace = String(localStorage.getItem('selfcare_tech_workspace') || '').toLowerCase();
      if (workspace.includes('home-collection')) return 'home-collection.html';
      if (workspace.includes('hclab')) return 'hclab.html';
      return 'technician.html';
    } catch (e) {
      return 'home-collection.html';
    }
  },

  enforceStaffPageLock(currentPath) {
    const roleKey = this.getStaffRoleKey();
    if (!roleKey) return false;

    const homePage = this.getStaffHomePage();
    const isAdminPage = currentPath.endsWith('admin.html');
    const isHomeCollectionPage = currentPath.endsWith('home-collection.html');
    const isLabDeskPage = currentPath.endsWith('technician.html');
    const isHcLabPage = currentPath.endsWith('hclab.html');
    const isCustomerPage =
      currentPath.endsWith('bookings.html') ||
      currentPath.endsWith('profile.html') ||
      currentPath.endsWith('reports.html') ||
      currentPath.endsWith('customer.html');

    const params = new URLSearchParams(window.location.search);
    const allowCustomerOverride = params.get('customer') === '1';

    if (roleKey === 'home_collection' && !isHomeCollectionPage) {
      return this.safeReplace('home-collection.html');
    }
    if (roleKey === 'lab_desk' && !isLabDeskPage) {
      return this.safeReplace('technician.html');
    }
    if (roleKey === 'hclab' && !isHcLabPage) {
      return this.safeReplace('hclab.html');
    }
    if (roleKey === 'admin' && !isAdminPage && (isCustomerPage || isHomeCollectionPage || isLabDeskPage || isHcLabPage)) {
      return this.safeReplace('admin.html');
    }
    if (isCustomerPage && !allowCustomerOverride && homePage) {
      return this.safeReplace(homePage);
    }
    return false;
  },

  checkRouteGuard() {
    try {
      if (typeof window === 'undefined') return;

      const currentPath = window.location.pathname.toLowerCase();
      const currentUrl = window.location.href;

      if (
        currentPath.endsWith('index.html') ||
        currentPath.endsWith('/') ||
        currentPath.endsWith('login.html')
      ) {
        return;
      }

      const isLogged = this.isLoggedIn();
      if (!isLogged) {
        const target = encodeURIComponent(currentUrl);
        this.safeReplace(`login.html?redirect=${target}`);
        return;
      }

      if (this.enforceStaffPageLock(currentPath)) {
        return;
      }

      const roleKey = this.getStaffRoleKey();
      const activeTech = this.getStaffSessionRaw();
      if (roleKey === 'lab_desk' && currentPath.endsWith('technician.html') && !activeTech) {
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

  isLoggedIn() {
    try {
      if (this.isStaffSession()) return true;

      const activeUser = localStorage.getItem(this.ACTIVE_USER_KEY);
      const token = localStorage.getItem(this.TOKEN_KEY);
      if (activeUser && token) return true;

      const legacy = localStorage.getItem('selfcare_permanent_user') || localStorage.getItem('selfcare_user_session');
      if (legacy) {
        const parsed = JSON.parse(legacy);
        return Boolean(parsed && (parsed.mobile || parsed.phone));
      }
      return false;
    } catch (e) {
      return false;
    }
  },

  getUser() {
    try {
      const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      const allowCustomerOverride = params && params.get('customer') === '1';
      if (this.isStaffSession() && !allowCustomerOverride) {
        return null;
      }

      const profileRaw = localStorage.getItem(this.PROFILE_KEY);
      if (profileRaw) {
        const profile = JSON.parse(profileRaw);
        if (!profile.mobile) {
          profile.mobile = localStorage.getItem(this.ACTIVE_USER_KEY) || '';
        }
        if (!profile.userId) {
          profile.userId = `SCD_${profile.mobile}`;
        }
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
      role: userData.role || existingProfile.role || 'patient',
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

      const keysToRemove = [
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
      ];
      keysToRemove.forEach(k => localStorage.removeItem(k));
      sessionStorage.removeItem('scd_guard_loop');

      if (typeof Utils !== 'undefined' && Utils.showToast) {
        Utils.showToast('Logged out successfully', 'info');
      }
      setTimeout(() => {
        window.location.replace('login.html?logout=true');
      }, 350);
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
