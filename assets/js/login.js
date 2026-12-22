/* file: assets/js/login.js */
/**
 * Selfcare Diagnostics - Unified Direct-Route Authentication Engine v9.0.0
 * Direct Routing Rules:
 * 1. `admin@selfcare` (or `SCDADMIN...`) -> `admin.html`
 * 2. `SCDTECH...`                       -> `home-collection.html`
 * 3. `SCDLAB...`                        -> `technician.html` (Lab Desk)
 * 4. `SCDHC...`                         -> `hclab.html`
 * 5. 10-digit Mobile Number             -> `customer.html` (Lifetime Session)
 */

const LoginPage = {
  init() {
    this.checkIfAlreadyLoggedIn();
    this.init3DTiltEffects();

    const urlParams = new URLSearchParams(window.location.search);
    if ((urlParams.get('mode') || '').toLowerCase() === 'signup') {
      this.switchPatientMode('signup');
    }
  },

  /**
   * Interactive 3D Card Tilt & Specular Light Reflection
   */
  init3DTiltEffects() {
    const cards = document.querySelectorAll('.tilt-card-3d');
    if (!cards.length) return;

    cards.forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        const rect = card.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const centerX = rect.width / 2;
        const centerY = rect.height / 2;

        const rotateX = ((y - centerY) / centerY) * -4.5;
        const rotateY = ((x - centerX) / centerX) * 4.5;

        card.style.transform = `perspective(1100px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) translateZ(6px)`;
        card.style.setProperty('--glare-x', `${((x / rect.width) * 100).toFixed(1)}%`);
        card.style.setProperty('--glare-y', `${((y / rect.height) * 100).toFixed(1)}%`);
      });

      card.addEventListener('pointerleave', () => {
        card.style.transform = 'perspective(1100px) rotateX(0deg) rotateY(0deg) translateZ(0px)';
        card.style.setProperty('--glare-x', '50%');
        card.style.setProperty('--glare-y', '20%');
      });
    });
  },

  safeShowToast(message, type = 'info') {
    if (typeof Utils !== 'undefined' && Utils.showToast) {
      Utils.showToast(message, type);
    } else {
      alert(message);
    }
  },

  switchPatientMode(mode) {
    const subtabsWrap = document.querySelector('.patient-subtabs-wrap');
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
      if (loginView) loginView.style.display = 'none';
      if (signupView) {
        signupView.style.display = 'block';
        signupView.classList.remove('anim-3d-flip');
        void signupView.offsetWidth;
        signupView.classList.add('anim-3d-flip');
      }
    } else {
      if (subtabsWrap) subtabsWrap.classList.remove('is-signup');
      if (signupSubtab) signupSubtab.classList.remove('active');
      if (loginSubtab) loginSubtab.classList.add('active');
      if (signupView) signupView.style.display = 'none';
      if (loginView) {
        loginView.style.display = 'block';
        loginView.classList.remove('anim-3d-flip');
        void loginView.offsetWidth;
        loginView.classList.add('anim-3d-flip');
      }
    }
  },

  togglePasswordVisibility(inputId, btnEl) {
    const input = document.getElementById(inputId);
    if (!input) return;
    input.type = input.type === 'password' ? 'text' : 'password';
    if (btnEl) {
      btnEl.textContent = input.type === 'password' ? '👁️' : '🙈';
    }
  },

  /**
   * Auto-Restore Active Sessions (Admin, SCDTECH, SCDLAB, SCDHC, Patient)
   */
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

    // 1. Admin persistent redirect
    if (userRole === 'admin' && (upperUser === 'ADMIN@SELFCARE' || upperUser.startsWith('SCDADMIN'))) {
      window.location.replace('admin.html');
      return;
    }

    // 2. Staff / Technician persistent redirect by prefix
    if (authToken && upperUser) {
      if (upperUser.startsWith('SCDTECH')) {
        window.location.replace('home-collection.html');
        return;
      }
      if (upperUser.startsWith('SCDLAB')) {
        window.location.replace('technician.html');
        return;
      }
      if (upperUser.startsWith('SCDHC')) {
        window.location.replace('hclab.html');
        return;
      }
    }

    // 3. Lifetime Patient Session Auto-Restore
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
        const targetRedirect = urlParams.get('returnUrl') || urlParams.get('redirect') || pendingShare || 'customer.html';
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

    badgeEl.style.display = 'flex';
    if (pwd === confirmPwd) {
      badgeEl.className = 'password-match-badge match-ok';
      badgeEl.textContent = '✓ Passwords match perfectly';
      return true;
    } else {
      badgeEl.className = 'password-match-badge match-err';
      badgeEl.textContent = '✗ Passwords do not match';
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

  /**
   * Helper: Verify Staff / Technician Record from Local Admin Roster or Cloud API
   */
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
          zone: found.zone || 'Vettuvankeni, ECR & OMR',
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

  /**
   * Save Permanent Lifetime Patient Session (Never Logs Out)
   */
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

    this.safeShowToast('Login successful! Welcome to Selfcare Diagnostics', 'success');

    setTimeout(() => {
      const urlParams = new URLSearchParams(window.location.search);
      const pendingShare = localStorage.getItem('scd_pending_share_url');
      const targetRedirect = urlParams.get('returnUrl') || urlParams.get('redirect') || pendingShare || 'customer.html';
      if (pendingShare) localStorage.removeItem('scd_pending_share_url');
      window.location.replace(targetRedirect);
    }, 400);
  },

  /* =========================================================
     UNIFIED DIRECT LOGIN ROUTER:
     - `admin@selfcare` (or `SCDADMIN...`) -> `admin.html`
     - `SCDTECH...`                       -> `home-collection.html`
     - `SCDLAB...`                        -> `technician.html` (Lab Desk)
     - `SCDHC...`                         -> `hclab.html`
     - 10-digit Mobile Number             -> `customer.html`
     ========================================================= */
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
      if (errHint) {
        errHint.textContent = 'Please enter your Mobile Number / ID and Password.';
        errHint.style.display = 'block';
      }
      return;
    }

    if (loginBtn) {
      loginBtn.disabled = true;
      loginBtn.innerHTML = '<span>Verifying...</span>';
    }

    // ---------------------------------------------------------
    // ROUTE 1: `admin@selfcare` (or `SCDADMIN...`) -> ADMIN PAGE
    // ---------------------------------------------------------
    if (upperId === 'ADMIN@SELFCARE' || upperId.startsWith('SCDADMIN')) {
      let adminVerified = false;

      if ((upperId === 'ADMIN@SELFCARE' || upperId === 'SCDADMIN01' || upperId === 'SCDADMIN') && password === 'admin@123') {
        adminVerified = true;
      }

      if (!adminVerified && navigator.onLine && typeof Api !== 'undefined' && typeof Api.staffLogin === 'function') {
        try {
          const res = await Api.staffLogin(rawId, password);
          if (res && (res.success || res.userId) && String(res.role || '').toLowerCase() === 'admin') {
            adminVerified = true;
          }
        } catch (e) {}
      }

      if (!adminVerified) {
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Login ➔</span>';
        }
        if (errHint) {
          errHint.textContent = 'Invalid Admin ID or Password.';
          errHint.style.display = 'block';
        }
        this.safeShowToast('Invalid Admin credentials', 'error');
        return;
      }

      localStorage.setItem('selfcare_active_user', rawId);
      localStorage.setItem('selfcare_user_role', 'admin');
      localStorage.setItem('selfcare_auth_token', `SELFCARE_ADMIN_TOKEN_${upperId}`);

      this.safeShowToast('Welcome, Selfcare Administrator!', 'success');
      setTimeout(() => window.location.replace('admin.html'), 350);
      return;
    }

    // ---------------------------------------------------------
    // ROUTE 2: `SCDTECH...` -> HOME COLLECTION (`home-collection.html`)
    // ---------------------------------------------------------
    if (upperId.startsWith('SCDTECH')) {
      const matchedTech = await this.verifyStaffCredentials(upperId, password);

      if (!matchedTech) {
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Login ➔</span>';
        }
        if (errHint) {
          errHint.textContent = 'Invalid Home Collection ID or Password.';
          errHint.style.display = 'block';
        }
        this.safeShowToast('Invalid Home Collection credentials', 'error');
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

      this.safeShowToast(`Welcome ${sessionObj.name}! Opening Home Collection...`, 'success');
      setTimeout(() => window.location.replace('home-collection.html'), 350);
      return;
    }

    // ---------------------------------------------------------
    // ROUTE 3: `SCDLAB...` -> LAB DESK (`technician.html`)
    // ---------------------------------------------------------
    if (upperId.startsWith('SCDLAB')) {
      const matchedLab = await this.verifyStaffCredentials(upperId, password);

      if (!matchedLab) {
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Login ➔</span>';
        }
        if (errHint) {
          errHint.textContent = 'Invalid Lab Desk ID or Password.';
          errHint.style.display = 'block';
        }
        this.safeShowToast('Invalid Lab Desk credentials', 'error');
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

      this.safeShowToast(`Welcome ${sessionObj.name}! Opening Lab Desk...`, 'success');
      setTimeout(() => window.location.replace('technician.html'), 350);
      return;
    }

    // ---------------------------------------------------------
    // ROUTE 4: `SCDHC...` -> HC LAB (`hclab.html`)
    // ---------------------------------------------------------
    if (upperId.startsWith('SCDHC')) {
      const matchedHcLab = await this.verifyStaffCredentials(upperId, password);

      if (!matchedHcLab) {
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Login ➔</span>';
        }
        if (errHint) {
          errHint.textContent = 'Invalid HC Lab ID or Password.';
          errHint.style.display = 'block';
        }
        this.safeShowToast('Invalid HC Lab credentials', 'error');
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

      this.safeShowToast(`Welcome ${sessionObj.name}! Opening HC Lab...`, 'success');
      setTimeout(() => window.location.replace('hclab.html'), 350);
      return;
    }

    // ---------------------------------------------------------
    // ROUTE 5: PATIENT LOGIN (10-DIGIT MOBILE NUMBER)
    // ---------------------------------------------------------
    const mobile = rawId.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      if (loginBtn) {
        loginBtn.disabled = false;
        loginBtn.innerHTML = '<span>Login ➔</span>';
      }
      if (errHint) {
        errHint.textContent = 'Please enter a valid 10-digit mobile number.';
        errHint.style.display = 'block';
      }
      this.safeShowToast('Enter a valid 10-digit mobile number', 'error');
      return;
    }

    try {
      const credentialsMap = this.getStoredPatientCredentials();
      const localRecord = credentialsMap[mobile];
      let isAuthenticated = false;
      let serverUser = null;

      if (localRecord && localRecord.password === password) {
        isAuthenticated = true;
      }

      if (!isAuthenticated && navigator.onLine && typeof Api !== 'undefined') {
        try {
          let serverRes = null;
          if (typeof Api.patientLogin === 'function') {
            serverRes = await Api.patientLogin(mobile, password);
          } else if (typeof Api.request === 'function') {
            serverRes = await Api.request('patientLogin', { mobile, password }, false);
          }

          if (serverRes && (serverRes.status === 'success' || serverRes.success || serverRes.userId)) {
            isAuthenticated = true;
            serverUser = serverRes.user || serverRes.profile || serverRes;
            this.savePatientCredential(mobile, password, serverUser.name, serverUser);
          }
        } catch (netErr) {}
      }

      if (!isAuthenticated) {
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.innerHTML = '<span>Login ➔</span>';
        }
        const msg = localRecord
          ? 'Incorrect password. Please try again.'
          : 'Mobile number not registered. Please click "Customer Sign Up" to create an account.';
        if (errHint) {
          errHint.textContent = msg;
          errHint.style.display = 'block';
        }
        this.safeShowToast(msg, 'error');
        return;
      }

      this.finalizePatientSession(mobile, serverUser);
    } catch (err) {
      if (loginBtn) {
        loginBtn.disabled = false;
        loginBtn.innerHTML = '<span>Login ➔</span>';
      }
      this.safeShowToast(err.message || 'Login failed. Please try again.', 'error');
    }
  },

  /**
   * CUSTOMER SIGN UP HANDLER (CUSTOMERS ONLY)
   */
  async handlePatientSignup() {
    const nameInput = document.getElementById('signup-name-input');
    const mobileInput = document.getElementById('signup-mobile-input');
    const pwdInput = document.getElementById('signup-password-input');
    const confirmInput = document.getElementById('signup-confirm-input');
    const errHint = document.getElementById('patient-signup-error');
    const signupBtn = document.getElementById('patient-signup-btn');

    const fullName = nameInput ? nameInput.value.trim() : '';
    const mobile = mobileInput ? mobileInput.value.trim() : '';
    const password = pwdInput ? pwdInput.value.trim() : '';
    const confirmPwd = confirmInput ? confirmInput.value.trim() : '';

    if (errHint) errHint.style.display = 'none';

    if (!fullName || fullName.length < 2) {
      if (errHint) {
        errHint.textContent = 'Please enter your full name.';
        errHint.style.display = 'block';
      }
      if (nameInput) nameInput.focus();
      return;
    }

    if (!/^[6-9]\d{9}$/.test(mobile)) {
      if (errHint) {
        errHint.textContent = 'Please enter a valid 10-digit Indian mobile number.';
        errHint.style.display = 'block';
      }
      if (mobileInput) mobileInput.focus();
      return;
    }

    if (password.length < 4) {
      if (errHint) {
        errHint.textContent = 'Password must be at least 4 characters long.';
        errHint.style.display = 'block';
      }
      if (pwdInput) pwdInput.focus();
      return;
    }

    if (password !== confirmPwd) {
      if (errHint) {
        errHint.textContent = 'Passwords do not match. Please enter matching passwords.';
        errHint.style.display = 'block';
      }
      if (confirmInput) confirmInput.focus();
      return;
    }

    if (signupBtn) {
      signupBtn.disabled = true;
      signupBtn.innerHTML = '<span>Creating Account...</span>';
    }

    try {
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
        } catch (netErr) {}
      }

      this.savePatientCredential(mobile, password, fullName, serverUser);
      this.finalizePatientSession(mobile, { ...(serverUser || {}), name: fullName });
    } catch (err) {
      if (signupBtn) {
        signupBtn.disabled = false;
        signupBtn.innerHTML = '<span>Create Account &amp; Login ✓</span>';
      }
      if (errHint) {
        errHint.textContent = err.message || 'Registration failed. Please try again.';
        errHint.style.display = 'block';
      }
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

    localStorage.removeItem('selfcare_active_user');
    localStorage.removeItem('selfcare_user_role');
    localStorage.removeItem('selfcare_auth_token');
    localStorage.removeItem('selfcare_active_tech');
    localStorage.removeItem('selfcare_active_technician');
    localStorage.removeItem('selfcare_active_hclab');
    localStorage.removeItem('selfcare_captain_session');
    localStorage.removeItem('selfcare_tech_workspace');
    localStorage.removeItem('selfcare_cart');
    localStorage.removeItem('cart');
    localStorage.removeItem('selfcare_customer_profile');
    localStorage.removeItem('selfcare_permanent_user');
    localStorage.removeItem('selfcare_family_members');
    localStorage.removeItem('scd_pending_share_url');

    this.safeShowToast('You have been logged out securely.', 'info');
  }
};

document.addEventListener('DOMContentLoaded', () => {
  LoginPage.init();
});

if (typeof window !== 'undefined') {
  window.LoginPage = LoginPage;
}
