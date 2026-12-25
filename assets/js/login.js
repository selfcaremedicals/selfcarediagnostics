/* file: assets/js/login.js */
/**
 * Selfcare Diagnostics - Unified Direct-Route Authentication Engine v10.3.0
 * Strict Rule: A single 10-digit mobile number cannot be both a Main User and a Family Member at the same time.
 * Online Source-of-Truth: Backend patientLogin & checkMobileConflict override stale localStorage caches.
 * Shows exact conflict owner name: "This number already exists in [Name]. Please add another number."
 * Direct Routing Rules:
 * 1. `admin@selfcare` (or `SCDADMIN...`) -> `admin.html` (or safe ?redirect=)
 * 2. `SCDTECH...`                       -> `home-collection.html` (or safe ?redirect=)
 * 3. `SCDLAB...`                        -> `technician.html` (or safe ?redirect=)
 * 4. `SCDHC...`                         -> `hclab.html` (or safe ?redirect=)
 * 5. 10-digit Mobile Number             -> `customer.html` (Lifetime Session)
 */

const LoginPage = {
  init() {
    this.checkIfAlreadyLoggedIn();

    const urlParams = new URLSearchParams(window.location.search);
    if ((urlParams.get('mode') || '').toLowerCase() === 'signup') {
      this.switchPatientMode('signup');
    }
  },

  safeShowToast(message, type = 'info') {
    if (typeof Utils !== 'undefined' && Utils.showToast) {
      Utils.showToast(message, type);
    } else {
      alert(message);
    }
  },

  showInlineError(el, message) {
    if (!el) return;
    el.textContent = message;
    el.style.display = 'block';
  },

  formatConflictMessage(name) {
    const cleanName = String(name || 'Family Member').trim();
    return `This number already exists in ${cleanName}. Please add another number.`;
  },

  resolveSafeRedirect(defaultTarget) {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const rawRedirect = urlParams.get('returnUrl') || urlParams.get('redirect') || '';
      if (!rawRedirect) return defaultTarget;

      const trimmed = rawRedirect.trim();
      if (/^(javascript|data|vbscript):/i.test(trimmed)) return defaultTarget;

      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        const parsed = new URL(trimmed);
        if (parsed.origin === window.location.origin) {
          return parsed.pathname.split('/').pop() + parsed.search || defaultTarget;
        }
        return defaultTarget;
      }

      return trimmed;
    } catch (e) {
      return defaultTarget;
    }
  },

  switchPatientMode(mode) {
    const subtabsWrap = document.getElementById('patient-subtabs-wrap');
    const loginSubtab = document.getElementById('subtab-patient-login');
    const signupSubtab = document.getElementById('subtab-patient-signup');
    const loginView = document.getElementById('view-patient-login');
    const signupView = document.getElementById('view-patient-signup');
    const loginErr = document.getElementById('patient-login-error');
    const signupErr = document.getElementById('patient-signup-error');

    if (loginErr) loginErr.style.display = 'none';
    if (signupErr) signupErr.style.display = 'none';

    if (mode === 'signup') {
      if (subtabsWrap) subtabsWrap.classList.add('is-signup');
      if (loginSubtab) loginSubtab.classList.remove('active');
      if (signupSubtab) signupSubtab.classList.add('active');
      if (loginView) {
        loginView.style.display = 'none';
        loginView.classList.remove('is-active');
      }
      if (signupView) {
        signupView.style.display = 'block';
        void signupView.offsetWidth;
        signupView.classList.add('is-active');
      }
    } else {
      if (subtabsWrap) subtabsWrap.classList.remove('is-signup');
      if (signupSubtab) signupSubtab.classList.remove('active');
      if (loginSubtab) loginSubtab.classList.add('active');
      if (signupView) {
        signupView.style.display = 'none';
        signupView.classList.remove('is-active');
      }
      if (loginView) {
        loginView.style.display = 'block';
        void loginView.offsetWidth;
        loginView.classList.add('is-active');
      }
    }
  },

  togglePasswordVisibility(inputId, btnEl) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    if (btnEl) {
      btnEl.textContent = isHidden ? 'Hide' : 'Show';
    }
  },

  normalizeMobile(value) {
    return String(value || '').replace(/\D/g, '').slice(-10);
  },

  clearStaleLocalFamilyCacheForMobile(target) {
    try {
      const stripTarget = (arr) => {
        if (!Array.isArray(arr)) return arr;
        return arr.filter((m) => {
          if (!m || typeof m !== 'object') return true;
          const mPhone = this.normalizeMobile(m.mobile || m.phone || m.contact || m.phoneNumber);
          return mPhone !== target;
        });
      };

      const globalRaw = localStorage.getItem('selfcare_family_members');
      if (globalRaw) {
        const cleaned = stripTarget(JSON.parse(globalRaw));
        localStorage.setItem('selfcare_family_members', JSON.stringify(cleaned));
      }

      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (!key) continue;

        if (key.startsWith('selfcare_family_') && key !== 'selfcare_family_members') {
          const fam = JSON.parse(localStorage.getItem(key) || '[]');
          const cleanedFam = stripTarget(fam);
          localStorage.setItem(key, JSON.stringify(cleanedFam));
        }

        if (key.startsWith('selfcare_profile_')) {
          const prof = JSON.parse(localStorage.getItem(key) || '{}');
          if (prof && Array.isArray(prof.familyMembers)) {
            prof.familyMembers = stripTarget(prof.familyMembers);
            localStorage.setItem(key, JSON.stringify(prof));
          }
        }
      }
    } catch (e) {}
  },

  removeLocalCredential(mobile) {
    try {
      const creds = this.getStoredPatientCredentials();
      if (creds && Object.prototype.hasOwnProperty.call(creds, mobile)) {
        delete creds[mobile];
        localStorage.setItem('selfcare_patient_credentials', JSON.stringify(creds));
      }
      const usersList = JSON.parse(localStorage.getItem('selfcare_users_db') || '[]');
      if (Array.isArray(usersList)) {
        const filtered = usersList.filter(u => this.normalizeMobile(u && (u.phone || u.mobile)) !== mobile);
        localStorage.setItem('selfcare_users_db', JSON.stringify(filtered));
      }
      localStorage.removeItem(`selfcare_profile_${mobile}`);
      if (this.normalizeMobile(localStorage.getItem('selfcare_active_user') || '') === mobile) {
        localStorage.removeItem('selfcare_active_user');
        localStorage.removeItem('selfcare_auth_token');
        localStorage.removeItem('selfcare_customer_profile');
        localStorage.removeItem('selfcare_permanent_user');
      }
    } catch (e) {}
  },

  /**
   * Checks if this mobile exists as a family member anywhere.
   * When online, backend checkMobileConflict is the source of truth and clears stale local cache if clean.
   */
  async checkIfInFamilyMember(mobile, context = 'login') {
    const target = this.normalizeMobile(mobile);
    if (!/^[6-9]\d{9}$/.test(target)) return null;

    if (navigator.onLine && typeof Api !== 'undefined') {
      try {
        let res = null;
        if (typeof Api.request === 'function') {
          res = await Api.request('checkMobileConflict', { mobile: target, checkFor: context }, false);
        }
        const data = (res && res.data && typeof res.data === 'object') ? { ...res, ...res.data } : res;

        if (data && (data.conflict === true || data.isFamilyMember === true || data.alreadyInFamily === true || data.inFamily === true || data.status === 'family_conflict')) {
          const conflictType = String(data.conflictType || '').toLowerCase();
          if (
            conflictType === 'family_member' ||
            data.isFamilyMember === true ||
            data.alreadyInFamily === true ||
            data.inFamily === true ||
            data.status === 'family_conflict'
          ) {
            return {
              conflict: true,
              name: data.existingName || data.ownerName || data.name || 'Family Member'
            };
          }
        }

        if (data && data.conflict === false) {
          this.clearStaleLocalFamilyCacheForMobile(target);
          return null;
        }
      } catch (e) {}
    }

    const findInList = (membersList) => {
      if (!Array.isArray(membersList)) return null;
      return membersList.find((m) => {
        if (!m || typeof m !== 'object') return false;
        const rel = String(m.relation || m.relationship || '').trim().toLowerCase();
        if (rel === 'self' || m.isPrimary === true) return false;
        const mPhone = this.normalizeMobile(m.mobile || m.phone || m.contact || m.phoneNumber);
        return mPhone === target;
      }) || null;
    };

    try {
      const globalFamily = JSON.parse(localStorage.getItem('selfcare_family_members') || '[]');
      const hitGlobal = findInList(globalFamily);
      if (hitGlobal) {
        return { conflict: true, name: hitGlobal.name || hitGlobal.fullName || 'Family Member' };
      }

      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;

        if (key.startsWith('selfcare_family_') && key !== 'selfcare_family_members') {
          const famList = JSON.parse(localStorage.getItem(key) || '[]');
          const hitFam = findInList(famList);
          if (hitFam) {
            return { conflict: true, name: hitFam.name || hitFam.fullName || 'Family Member' };
          }
        }

        if (key.startsWith('selfcare_profile_')) {
          const profile = JSON.parse(localStorage.getItem(key) || '{}');
          const hitProf = findInList(profile.familyMembers || profile.family || profile.members);
          if (hitProf) {
            return { conflict: true, name: hitProf.name || hitProf.fullName || 'Family Member' };
          }
        }
      }

      const usersDb = JSON.parse(localStorage.getItem('selfcare_users_db') || '[]');
      if (Array.isArray(usersDb)) {
        for (const u of usersDb) {
          const hitUser = findInList(u && (u.familyMembers || u.family || u.members));
          if (hitUser) {
            return { conflict: true, name: hitUser.name || hitUser.fullName || 'Family Member' };
          }
        }
      }
    } catch (e) {}

    return null;
  },

  checkIfAlreadyLoggedIn() {
    const urlParams = new URLSearchParams(window.location.search);
    const forceLogout = urlParams.get('logout') === 'true';

    if (forceLogout) {
      this.performManualLogout();
      if (window.history && window.history.replaceState) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
      return;
    }

    const userRole = localStorage.getItem('selfcare_user_role');
    const activeUser = (localStorage.getItem('selfcare_active_user') || '').trim();
    const upperUser = activeUser.toUpperCase();
    const authToken = localStorage.getItem('selfcare_auth_token');
    const permanentUser = localStorage.getItem('selfcare_permanent_user');

    if (userRole === 'admin' && (upperUser === 'ADMIN@SELFCARE' || upperUser.startsWith('SCDADMIN'))) {
      window.location.replace(this.resolveSafeRedirect('admin.html'));
      return;
    }

    if (authToken && upperUser) {
      if (upperUser.startsWith('SCDTECH')) {
        window.location.replace(this.resolveSafeRedirect('home-collection.html'));
        return;
      }
      if (upperUser.startsWith('SCDLAB')) {
        window.location.replace(this.resolveSafeRedirect('technician.html'));
        return;
      }
      if (upperUser.startsWith('SCDHC')) {
        window.location.replace(this.resolveSafeRedirect('hclab.html'));
        return;
      }
    }

    if ((activeUser && authToken) || permanentUser) {
      let restoredMobile = activeUser;
      if (!restoredMobile && permanentUser) {
        try {
          const p = JSON.parse(permanentUser);
          restoredMobile = p.mobile || p.phone || p.userId;
          if (restoredMobile) {
            localStorage.setItem('selfcare_active_user', restoredMobile);
            localStorage.setItem('selfcare_user_role', 'patient');
            localStorage.setItem('selfcare_auth_token', p.token || `LIFETIME_NABL_TOKEN_${restoredMobile}`);
          }
        } catch (e) {}
      }

      if (restoredMobile) {
        const pendingShare = localStorage.getItem('scd_pending_share_url');
        const targetRedirect = this.resolveSafeRedirect(pendingShare || 'customer.html');
        if (pendingShare) localStorage.removeItem('scd_pending_share_url');
        window.location.replace(targetRedirect);
      }
    }
  },

  handleUnifiedIdInput(inputEl) {
    inputEl.value = inputEl.value.replace(/[^a-zA-Z0-9@_.-]/g, '');
    const loginErr = document.getElementById('patient-login-error');
    if (loginErr) loginErr.style.display = 'none';
  },

  validateMobileInput(inputEl) {
    inputEl.value = inputEl.value.replace(/\D/g, '').slice(0, 10);
    const signupErr = document.getElementById('patient-signup-error');
    if (signupErr) signupErr.style.display = 'none';
  },

  checkPasswordMatch() {
    const pwdEl = document.getElementById('signup-password-input');
    const confirmEl = document.getElementById('signup-confirm-input');
    const badgeEl = document.getElementById('password-match-badge');
    if (!pwdEl || !confirmEl || !badgeEl) return false;

    const pwd = pwdEl.value;
    const confirmPwd = confirmEl.value;

    if (!confirmPwd) {
      badgeEl.style.display = 'none';
      badgeEl.textContent = '';
      return false;
    }

    badgeEl.style.display = 'block';
    if (pwd === confirmPwd) {
      badgeEl.className = 'password-match-badge match-ok';
      badgeEl.textContent = 'Passwords match';
      return true;
    } else {
      badgeEl.className = 'password-match-badge match-err';
      badgeEl.textContent = 'Passwords do not match';
      return false;
    }
  },

  getStoredPatientCredentials() {
    try {
      const raw = localStorage.getItem('selfcare_patient_credentials');
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  },

  savePatientCredential(mobile, password, name = 'Valued Customer', serverProfile = null) {
    const map = this.getStoredPatientCredentials();
    const resolvedName = (serverProfile && serverProfile.name) || name || (map[mobile] && map[mobile].name) || 'Valued Customer';
    const userId = (serverProfile && serverProfile.userId) || `SCD_${mobile}`;

    map[mobile] = {
      mobile,
      password,
      userId,
      name: resolvedName,
      updatedAt: new Date().toISOString()
    };
    localStorage.setItem('selfcare_patient_credentials', JSON.stringify(map));

    try {
      const usersList = JSON.parse(localStorage.getItem('selfcare_users_db') || '[]');
      const idx = usersList.findIndex(u => String(u.phone || u.mobile) === mobile);
      const userEntry = {
        userId,
        name: resolvedName,
        phone: mobile,
        mobile,
        password,
        lastLogin: new Date().toLocaleDateString('en-GB')
      };
      if (idx !== -1) usersList[idx] = { ...usersList[idx], ...userEntry };
      else usersList.unshift(userEntry);
      localStorage.setItem('selfcare_users_db', JSON.stringify(usersList));
    } catch (e) {}
  },

  async verifyStaffCredentials(upperId, password) {
    let matchedRecord = null;

    try {
      const listA = JSON.parse(localStorage.getItem('selfcare_technicians') || '[]');
      const listB = JSON.parse(localStorage.getItem('selfcare_admin_captains') || '[]');
      const listC = JSON.parse(localStorage.getItem('selfcare_lab_staff') || '[]');
      const combined = [...listA, ...listB, ...listC];

      const found = combined.find(t => {
        const tid = String(t.id || t.captainId || t.staffId || t.TechID || '').trim().toUpperCase();
        const tpwd = String(t.pass || t.password || t.Password || '').trim();
        const active = t.active !== false && String(t.status || 'Active') === 'Active';
        return tid === upperId && tpwd === password && active;
      });

      if (found) {
        matchedRecord = {
          id: upperId,
          staffId: upperId,
          name: found.name || found.technicianName || upperId,
          technicianName: found.name || found.technicianName || upperId,
          mobile: found.phone || found.mobile || '7010174890',
          zone: found.zone || found.area || 'Vettuvankeni, ECR & OMR',
          upiId: found.upiId || ''
        };
      }
    } catch (e) {}

    if (!matchedRecord && navigator.onLine && typeof Api !== 'undefined') {
      try {
        const res = await (typeof Api.staffLogin === 'function'
          ? Api.staffLogin(upperId, password)
          : Api.request('verifyCaptainLogin', { captainId: upperId, techId: upperId, staffId: upperId, password }));
        const rec = res?.captain || res?.technician || res?.staff || res;
        if (res && (res.success || res.userId || rec?.id)) {
          matchedRecord = {
            id: upperId,
            staffId: upperId,
            name: rec.name || rec.technicianName || upperId,
            technicianName: rec.name || rec.technicianName || upperId,
            mobile: rec.mobile || rec.phone || '7010174890',
            zone: rec.zone || rec.area || 'Vettuvankeni, ECR & OMR',
            upiId: rec.upiId || ''
          };
        }
      } catch (e) {}
    }

    return matchedRecord;
  },

  finalizePatientSession(mobile, serverUser = null) {
    const previousMobile = localStorage.getItem('selfcare_active_user');

    if (previousMobile && previousMobile !== mobile) {
      try {
        const activeCart = localStorage.getItem('selfcare_cart');
        if (activeCart) localStorage.setItem(`selfcare_cart_${previousMobile}`, activeCart);
        localStorage.removeItem('cart');
        localStorage.removeItem('selfcare_cart');
      } catch (e) {}
    }

    let existingVault = {};
    try {
      const rawVault = localStorage.getItem(`selfcare_profile_${mobile}`);
      if (rawVault) existingVault = JSON.parse(rawVault);
    } catch (e) {}

    const credsMap = this.getStoredPatientCredentials();
    const savedName = (serverUser && serverUser.name) || existingVault.name || (credsMap[mobile] && credsMap[mobile].name) || 'Valued Customer';

    const userData = {
      ...existingVault,
      userId: (serverUser && serverUser.userId) ? serverUser.userId : (existingVault.userId || `SCD_${mobile}`),
      mobile: mobile,
      phone: mobile,
      name: savedName,
      token: (serverUser && serverUser.token) ? serverUser.token : `LIFETIME_NABL_TOKEN_${mobile}`,
      role: 'patient',
      lifetimeSession: true
    };

    if (typeof Auth !== 'undefined' && typeof Auth.savePermanentSession === 'function') {
      Auth.savePermanentSession(userData);
    }

    const serialized = JSON.stringify(userData);
    localStorage.setItem('selfcare_active_user', mobile);
    localStorage.setItem('selfcare_user_role', 'patient');
    localStorage.setItem('selfcare_auth_token', userData.token);
    localStorage.setItem('selfcare_customer_profile', serialized);
    localStorage.setItem('selfcare_permanent_user', serialized);
    localStorage.setItem(`selfcare_profile_${mobile}`, serialized);

    try {
      const userVaultCart = localStorage.getItem(`selfcare_cart_${mobile}`);
      if (userVaultCart) {
        localStorage.setItem('selfcare_cart', userVaultCart);
        localStorage.setItem('cart', userVaultCart);
      } else {
        const emptyCart = JSON.stringify([]);
        localStorage.setItem('selfcare_cart', emptyCart);
        localStorage.setItem('cart', emptyCart);
        localStorage.setItem(`selfcare_cart_${mobile}`, emptyCart);
      }
    } catch (e) {}

    this.safeShowToast('Login successful!', 'success');

    setTimeout(() => {
      const pendingShare = localStorage.getItem('scd_pending_share_url');
      const targetRedirect = this.resolveSafeRedirect(pendingShare || 'customer.html');
      if (pendingShare) localStorage.removeItem('scd_pending_share_url');
      window.location.replace(targetRedirect);
    }, 350);
  },

  async handleUnifiedLogin() {
    const idInput = document.getElementById('mobile-number-input');
    const pwdInput = document.getElementById('patient-password-input');
    const errHint = document.getElementById('patient-login-error');
    const loginBtn = document.getElementById('patient-login-btn');

    const rawId = idInput ? idInput.value.trim() : '';
    const upperId = rawId.toUpperCase();
    const password = pwdInput ? pwdInput.value.trim() : '';

    if (errHint) errHint.style.display = 'none';

    if (!rawId || !password) {
      this.showInlineError(errHint, 'Please enter your Mobile Number / ID and Password.');
      return;
    }

    if (loginBtn) {
      loginBtn.disabled = true;
      loginBtn.innerHTML = '<span>Verifying...</span>';
    }

    // ROUTE 1: ADMIN
    if (upperId === 'ADMIN@SELFCARE' || upperId.startsWith('SCDADMIN')) {
      let adminVerified = false;
      if (navigator.onLine && typeof Api !== 'undefined' && typeof Api.staffLogin === 'function') {
        try {
          const res = await Api.staffLogin(rawId, password);
          if (res && (res.success || res.userId) && String(res.role || '').toLowerCase() === 'admin') {
            adminVerified = true;
          }
        } catch (e) {}
      }
      if (!adminVerified && (upperId === 'ADMIN@SELFCARE' || upperId === 'SCDADMIN01' || upperId === 'SCDADMIN') && password === 'admin@123') {
        adminVerified = true;
      }
      if (!adminVerified) {
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Continue</span>';
        }
        this.showInlineError(errHint, 'Invalid Admin ID or Password.');
        this.safeShowToast('Invalid Admin credentials', 'error');
        return;
      }
      localStorage.setItem('selfcare_active_user', rawId);
      localStorage.setItem('selfcare_user_role', 'admin');
      localStorage.setItem('selfcare_auth_token', `SELFCARE_ADMIN_TOKEN_${upperId}`);
      this.safeShowToast('Welcome, Selfcare Administrator!', 'success');
      setTimeout(() => window.location.replace(this.resolveSafeRedirect('admin.html')), 350);
      return;
    }

    // ROUTE 2: SCDTECH
    if (upperId.startsWith('SCDTECH')) {
      const matchedTech = await this.verifyStaffCredentials(upperId, password);
      if (!matchedTech) {
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Continue</span>';
        }
        this.showInlineError(errHint, 'Invalid Home Collection ID or Password.');
        return;
      }
      const sessionObj = { ...matchedTech, role: 'technician' };
      const serialized = JSON.stringify(sessionObj);
      localStorage.setItem('selfcare_active_user', upperId);
      localStorage.setItem('selfcare_user_role', 'technician');
      localStorage.setItem('selfcare_active_tech', serialized);
      localStorage.setItem('selfcare_active_technician', serialized);
      localStorage.setItem('selfcare_captain_session', serialized);
      localStorage.setItem('selfcare_tech_workspace', 'home-collection.html');
      localStorage.setItem('selfcare_auth_token', `TECH_TOKEN_${upperId}`);
      setTimeout(() => window.location.replace(this.resolveSafeRedirect('home-collection.html')), 350);
      return;
    }

    // ROUTE 3: SCDLAB
    if (upperId.startsWith('SCDLAB')) {
      const matchedLab = await this.verifyStaffCredentials(upperId, password);
      if (!matchedLab) {
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Continue</span>';
        }
        this.showInlineError(errHint, 'Invalid Lab Desk ID or Password.');
        return;
      }
      const sessionObj = { ...matchedLab, role: 'technician' };
      const serialized = JSON.stringify(sessionObj);
      localStorage.setItem('selfcare_active_user', upperId);
      localStorage.setItem('selfcare_user_role', 'technician');
      localStorage.setItem('selfcare_active_tech', serialized);
      localStorage.setItem('selfcare_active_technician', serialized);
      localStorage.setItem('selfcare_tech_workspace', 'technician.html');
      localStorage.setItem('selfcare_auth_token', `LAB_TOKEN_${upperId}`);
      setTimeout(() => window.location.replace(this.resolveSafeRedirect('technician.html')), 350);
      return;
    }

    // ROUTE 4: SCDHC
    if (upperId.startsWith('SCDHC')) {
      const matchedHcLab = await this.verifyStaffCredentials(upperId, password);
      if (!matchedHcLab) {
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Continue</span>';
        }
        this.showInlineError(errHint, 'Invalid HC Lab ID or Password.');
        return;
      }
      const sessionObj = { ...matchedHcLab, role: 'hclab' };
      const serialized = JSON.stringify(sessionObj);
      localStorage.setItem('selfcare_active_user', upperId);
      localStorage.setItem('selfcare_user_role', 'hclab');
      localStorage.setItem('selfcare_active_tech', serialized);
      localStorage.setItem('selfcare_active_hclab', serialized);
      localStorage.setItem('selfcare_tech_workspace', 'hclab.html');
      localStorage.setItem('selfcare_auth_token', `HCLAB_TOKEN_${upperId}`);
      setTimeout(() => window.location.replace(this.resolveSafeRedirect('hclab.html')), 350);
      return;
    }

    // ROUTE 5: PATIENT LOGIN
    const mobile = this.normalizeMobile(rawId);
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      if (loginBtn) {
        loginBtn.disabled = false;
        loginBtn.innerHTML = '<span>Continue</span>';
      }
      this.showInlineError(errHint, 'Please enter a valid 10-digit mobile number.');
      return;
    }

    try {
      const famConflict = await this.checkIfInFamilyMember(mobile, 'login');
      if (famConflict && famConflict.conflict) {
        const msg = this.formatConflictMessage(famConflict.name);
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Continue</span>';
        }
        this.showInlineError(errHint, msg);
        this.safeShowToast(msg, 'error');
        return;
      }

      const credentialsMap = this.getStoredPatientCredentials();
      const localRecord = credentialsMap[mobile];
      let isAuthenticated = false;
      let serverUser = null;
      let backendReached = false;
      let backendErrorMsg = '';

      if (navigator.onLine && typeof Api !== 'undefined') {
        try {
          let serverRes = null;
          if (typeof Api.patientLogin === 'function') {
            serverRes = await Api.patientLogin(mobile, password);
          } else if (typeof Api.request === 'function') {
            serverRes = await Api.request('patientLogin', { mobile, password }, false);
          }
          backendReached = true;

          const data = (serverRes && serverRes.data && typeof serverRes.data === 'object')
            ? { ...serverRes, ...serverRes.data }
            : serverRes;

          if (data && (data.isFamilyMember === true || data.alreadyInFamily === true || data.status === 'family_conflict')) {
            const msg = this.formatConflictMessage(data.existingName || data.ownerName || data.name);
            if (loginBtn) {
              loginBtn.disabled = false;
              loginBtn.innerHTML = '<span>Continue</span>';
            }
            this.showInlineError(errHint, msg);
            this.safeShowToast(msg, 'error');
            return;
          }

          if (data && (data.status === 'success' || data.success || data.userId)) {
            isAuthenticated = true;
            serverUser = data.user || data.profile || data;
            this.savePatientCredential(mobile, password, serverUser.name, serverUser);
          } else if (data && data.message) {
            backendErrorMsg = String(data.message);
          }
        } catch (netErr) {
          if (netErr && netErr.message && !/fetch|network|failed to load/i.test(netErr.message)) {
            backendReached = true;
            backendErrorMsg = netErr.message;
          }
        }
      }

      // If backend explicitly rejected (e.g., deleted from Customers sheet), purge stale local credential
      if (backendReached && !isAuthenticated) {
        this.removeLocalCredential(mobile);
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Continue</span>';
        }
        const msg = backendErrorMsg || 'Mobile number not registered. Please sign up to create an account.';
        this.showInlineError(errHint, msg);
        this.safeShowToast(msg, 'error');
        return;
      }

      // Offline-only fallback
      if (!backendReached && localRecord && localRecord.password === password) {
        isAuthenticated = true;
      }

      if (!isAuthenticated) {
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Continue</span>';
        }
        const msg = localRecord
          ? 'Incorrect password. Please try again.'
          : 'Mobile number not registered. Please sign up to create an account.';
        this.showInlineError(errHint, msg);
        this.safeShowToast(msg, 'error');
        return;
      }

      this.finalizePatientSession(mobile, serverUser);
    } catch (err) {
      if (loginBtn) {
        loginBtn.disabled = false;
        loginBtn.innerHTML = '<span>Continue</span>';
      }
      this.safeShowToast(err.message || 'Login failed. Please try again.', 'error');
    }
  },

  async handlePatientSignup() {
    const nameInput = document.getElementById('signup-name-input');
    const mobileInput = document.getElementById('signup-mobile-input');
    const pwdInput = document.getElementById('signup-password-input');
    const confirmInput = document.getElementById('signup-confirm-input');
    const errHint = document.getElementById('patient-signup-error');
    const signupBtn = document.getElementById('patient-signup-btn');

    const fullName = nameInput ? nameInput.value.trim() : '';
    const mobile = mobileInput ? this.normalizeMobile(mobileInput.value) : '';
    const password = pwdInput ? pwdInput.value.trim() : '';
    const confirmPwd = confirmInput ? confirmInput.value.trim() : '';

    if (errHint) errHint.style.display = 'none';

    if (!fullName || fullName.length < 2) {
      this.showInlineError(errHint, 'Please enter your full name.');
      if (nameInput) nameInput.focus();
      return;
    }

    if (!/^[6-9]\d{9}$/.test(mobile)) {
      this.showInlineError(errHint, 'Please enter a valid 10-digit Indian mobile number.');
      if (mobileInput) mobileInput.focus();
      return;
    }

    if (password.length < 4) {
      this.showInlineError(errHint, 'Password must be at least 4 characters long.');
      if (pwdInput) pwdInput.focus();
      return;
    }

    if (password !== confirmPwd) {
      this.showInlineError(errHint, 'Passwords do not match.');
      if (confirmInput) confirmInput.focus();
      return;
    }

    if (signupBtn) {
      signupBtn.disabled = true;
      signupBtn.innerHTML = '<span>Checking details...</span>';
    }

    try {
      const famConflict = await this.checkIfInFamilyMember(mobile, 'signup');
      if (famConflict && famConflict.conflict) {
        const msg = this.formatConflictMessage(famConflict.name);
        if (signupBtn) {
          signupBtn.disabled = false;
          signupBtn.innerHTML = '<span>Create Account &amp; Continue</span>';
        }
        this.showInlineError(errHint, msg);
        this.safeShowToast(msg, 'error');
        return;
      }

      if (signupBtn) {
        signupBtn.innerHTML = '<span>Creating Account...</span>';
      }

      let serverUser = null;

      if (navigator.onLine && typeof Api !== 'undefined') {
        try {
          if (typeof Api.patientRegister === 'function') {
            serverUser = await Api.patientRegister(mobile, password, fullName);
          } else if (typeof Api.request === 'function') {
            serverUser = await Api.request('patientRegister', {
              name: fullName,
              mobile,
              password,
              userId: `SCD_${mobile}`
            }, false);
          }

          if (serverUser && (serverUser.isFamilyMember === true || serverUser.alreadyInFamily === true || serverUser.status === 'family_conflict')) {
            const msg = this.formatConflictMessage(serverUser.existingName || serverUser.ownerName || serverUser.name);
            if (signupBtn) {
              signupBtn.disabled = false;
              signupBtn.innerHTML = '<span>Create Account &amp; Continue</span>';
            }
            this.showInlineError(errHint, msg);
            this.safeShowToast(msg, 'error');
            return;
          }
        } catch (netErr) {}
      }

      this.savePatientCredential(mobile, password, fullName, serverUser);
      this.finalizePatientSession(mobile, { ...(serverUser || {}), name: fullName });
    } catch (err) {
      if (signupBtn) {
        signupBtn.disabled = false;
        signupBtn.innerHTML = '<span>Create Account &amp; Continue</span>';
      }
      this.showInlineError(errHint, err.message || 'Registration failed. Please try again.');
    }
  },

  performManualLogout() {
    try {
      const currentUser = localStorage.getItem('selfcare_active_user');
      if (currentUser) {
        const activeCart = localStorage.getItem('selfcare_cart');
        if (activeCart) localStorage.setItem(`selfcare_cart_${currentUser}`, activeCart);
      }
    } catch (e) {}

    [
      'selfcare_active_user',
      'selfcare_user_role',
      'selfcare_auth_token',
      'selfcare_active_tech',
      'selfcare_active_technician',
      'selfcare_active_hclab',
      'selfcare_captain_session',
      'selfcare_tech_workspace',
      'selfcare_cart',
      'cart',
      'selfcare_customer_profile',
      'selfcare_permanent_user',
      'selfcare_family_members',
      'selfcare_active_addon_booking_id',
      'selfcare_active_addon_booking_data',
      'scd_pending_share_url'
    ].forEach(k => localStorage.removeItem(k));

    this.safeShowToast('You have been logged out securely.', 'info');
  }
};

document.addEventListener('DOMContentLoaded', () => {
  LoginPage.init();
});

if (typeof window !== 'undefined') {
  window.LoginPage = LoginPage;
}
