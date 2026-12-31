/* file: assets/js/login.js */
/**
 * Selfcare Diagnostics - Healthcare Authentication Controller v11.2.0
 * - Customer Login: Email OTP only (6-digit, single-use, expiring, 60s resend cooldown)
 * - Customer Sign Up: Strict order (Name, DOB, auto Age, Gender, +91 Mobile, Email) + Email OTP
 * - Surfaces automatic FamilyMember -> Customer upgrade & history migration feedback
 * - Staff Login: Role + User ID + Password + Forgot/Reset Password link flow
 * - Zero localStorage PII/password/credential storage (opaque session token only)
 * - Fail-safe session check timeout so curtain never hangs on cold start
 */

const LoginPage = {
  OTP_EXPIRY_SECONDS: 300,
  RESEND_COOLDOWN_SECONDS: 60,
  SESSION_CHECK_TIMEOUT_MS: 4000,

  state: {
    portal: 'customer', // 'customer' | 'staff'
    customerMode: 'login', // 'login' | 'signup'
    loginEmail: '',
    loginChallengeId: '',
    signupPayload: null,
    signupChallengeId: '',
    resetToken: '',
    loginExpiryTimer: null,
    loginResendTimer: null,
    signupExpiryTimer: null,
    signupResendTimer: null
  },

  async init() {
    this.bindOtpInputs();
    this.checkUrlResetToken();

    const params = new URLSearchParams(window.location.search);
    if (params.get('logout') === 'true') {
      await this.performManualLogout(false).catch(() => {});
      this.cleanUrlQuery();
      this.revealAuthShell();
      return;
    }

    try {
      const hasToken = (typeof Auth !== 'undefined' && typeof Auth.getSessionToken === 'function')
        ? Boolean(Auth.getSessionToken())
        : Boolean(localStorage.getItem('scd_session_token'));

      if (hasToken) {
        const session = await this.verifyExistingSession();
        if (session && session.authenticated) {
          const target = this.resolveRedirectForSession(session);
          this.safeReplace(target);
          return;
        }
      }
    } catch (e) {
      console.warn('[LoginPage] Session check notice:', e);
    }

    if ((params.get('portal') || '').toLowerCase() === 'staff') {
      this.switchPortal('staff');
    } else if ((params.get('mode') || '').toLowerCase() === 'signup') {
      this.switchPortal('customer');
      this.switchCustomerMode('signup');
    } else {
      this.switchPortal('customer');
      this.switchCustomerMode('login');
    }

    this.revealAuthShell();
  },

  revealAuthShell() {
    const curtain = document.getElementById('auth-boot-curtain');
    const shell = document.getElementById('auth-shell');
    if (shell) shell.style.visibility = 'visible';
    if (curtain) {
      curtain.classList.add('is-hidden');
      curtain.style.display = 'none';
      curtain.setAttribute('aria-busy', 'false');
    }
  },

  cleanUrlQuery() {
    try {
      if (window.history && window.history.replaceState) {
        const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
        window.history.replaceState({}, document.title, cleanUrl);
      }
    } catch (e) {}
  },

  async verifyExistingSession() {
    try {
      if (typeof Auth !== 'undefined' && typeof Auth.checkSession === 'function') {
        const timeoutPromise = new Promise((resolve) => {
          setTimeout(() => resolve(null), this.SESSION_CHECK_TIMEOUT_MS);
        });
        const res = await Promise.race([
          Auth.checkSession().catch(() => null),
          timeoutPromise
        ]);
        if (res && res.authenticated) return res;
      }
    } catch (e) {}
    return null;
  },

  normalizeStaffRole(rawRole) {
    const r = String(rawRole || '').toLowerCase().trim();
    if (r === 'admin') return 'admin';
    if (r === 'homecollection' || r === 'home_collection' || r === 'captain') return 'homecollection';
    if (r === 'hclab' || r === 'clinic' || r === 'small_lab') return 'hclab';
    return 'technician';
  },

  resolveRedirectForSession(session) {
    const role = String(session?.role || '').toLowerCase();
    const accountType = String(session?.accountType || '').toUpperCase();

    let defaultPage = 'customer.html';
    if (accountType === 'STAFF') {
      const normRole = this.normalizeStaffRole(role);
      if (normRole === 'admin') defaultPage = 'admin.html';
      else if (normRole === 'homecollection') defaultPage = 'home-collection.html';
      else if (normRole === 'hclab') defaultPage = 'hclab.html';
      else defaultPage = 'technician.html';
    }

    const params = new URLSearchParams(window.location.search);
    const rawRedirect = params.get('redirect') || params.get('returnUrl') || '';
    if (!rawRedirect) return defaultPage;

    const trimmed = rawRedirect.trim();
    if (/^(javascript|data|vbscript):/i.test(trimmed)) return defaultPage;

    try {
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        const parsed = new URL(trimmed);
        if (parsed.origin === window.location.origin) {
          const file = parsed.pathname.split('/').pop();
          return this.isPageAllowedForRole(file, accountType, role) ? (file + parsed.search) : defaultPage;
        }
        return defaultPage;
      }
      const file = trimmed.split('?')[0].split('/').pop();
      return this.isPageAllowedForRole(file, accountType, role) ? trimmed : defaultPage;
    } catch (e) {
      return defaultPage;
    }
  },

  isPageAllowedForRole(file, accountType, role) {
    const lower = String(file || '').toLowerCase();
    if (!lower || lower === 'login.html' || lower === 'index.html') return false;
    if (accountType === 'STAFF') {
      const normRole = this.normalizeStaffRole(role);
      if (normRole === 'admin') return true;
      if (normRole === 'homecollection') {
        return ['home-collection.html', 'newbookings.html', 'wallet.html', 'ild.html', 'pdf.html', 'upi-pay.html'].includes(lower);
      }
      if (normRole === 'hclab') return ['hclab.html', 'pdf.html'].includes(lower);
      return ['technician.html', 'pdf.html'].includes(lower);
    }
    return ['customer.html', 'bookings.html', 'reports.html', 'profile.html', 'cart.html', 'tests.html', 'packages.html', 'refer.html', 'membership.html', 'blood.html', 'pdf.html'].includes(lower);
  },

  safeReplace(target) {
    if (!target) return;
    try {
      const key = 'scd_login_loop';
      const now = Date.now();
      const prev = JSON.parse(sessionStorage.getItem(key) || 'null');
      if (prev && prev.target === target && now - prev.ts < 3000 && prev.count >= 2) {
        this.revealAuthShell();
        return;
      }
      const count = prev && prev.target === target && now - prev.ts < 3000 ? prev.count + 1 : 1;
      sessionStorage.setItem(key, JSON.stringify({ target, ts: now, count }));
      window.location.replace(target);
    } catch (e) {
      window.location.replace(target);
    }
  },

  clearBanners() {
    const errEl = document.getElementById('auth-error-banner');
    const okEl = document.getElementById('auth-success-banner');
    if (errEl) {
      errEl.textContent = '';
      errEl.style.display = 'none';
    }
    if (okEl) {
      okEl.textContent = '';
      okEl.style.display = 'none';
    }
  },

  showError(message) {
    this.clearBanners();
    const errEl = document.getElementById('auth-error-banner');
    if (errEl) {
      errEl.textContent = message;
      errEl.style.display = 'block';
    }
  },

  showSuccess(message) {
    this.clearBanners();
    const okEl = document.getElementById('auth-success-banner');
    if (okEl) {
      okEl.textContent = message;
      okEl.style.display = 'block';
    }
  },

  setButtonLoading(btnId, isLoading, loadingText, defaultHtml = '') {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    if (isLoading) {
      if (!btn.dataset.defaultHtml) btn.dataset.defaultHtml = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = `<span>${loadingText}</span>`;
    } else {
      btn.disabled = false;
      btn.innerHTML = defaultHtml || btn.dataset.defaultHtml || btn.innerHTML;
    }
  },

  hideAllViews() {
    ['view-customer-login', 'view-customer-signup', 'view-staff-login', 'view-forgot-password', 'view-reset-password'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.style.display = 'none';
        el.classList.remove('is-active');
      }
    });
  },

  showView(viewId) {
    this.hideAllViews();
    const target = document.getElementById(viewId);
    if (target) {
      target.style.display = 'block';
      void target.offsetWidth;
      target.classList.add('is-active');
    }
  },

  switchPortal(portal) {
    this.clearBanners();
    this.state.portal = portal === 'staff' ? 'staff' : 'customer';

    const custTab = document.getElementById('portal-tab-customer');
    const staffTab = document.getElementById('portal-tab-staff');
    const subtabsWrap = document.getElementById('patient-subtabs-wrap');

    if (this.state.portal === 'staff') {
      if (custTab) {
        custTab.classList.remove('active');
        custTab.setAttribute('aria-selected', 'false');
      }
      if (staffTab) {
        staffTab.classList.add('active');
        staffTab.setAttribute('aria-selected', 'true');
      }
      if (subtabsWrap) subtabsWrap.style.display = 'none';
      this.showView('view-staff-login');
    } else {
      if (staffTab) {
        staffTab.classList.remove('active');
        staffTab.setAttribute('aria-selected', 'false');
      }
      if (custTab) {
        custTab.classList.add('active');
        custTab.setAttribute('aria-selected', 'true');
      }
      if (subtabsWrap) subtabsWrap.style.display = 'grid';
      this.switchCustomerMode(this.state.customerMode);
    }
  },

  switchCustomerMode(mode) {
    this.clearBanners();
    this.state.customerMode = mode === 'signup' ? 'signup' : 'login';

    const subtabsWrap = document.getElementById('patient-subtabs-wrap');
    const loginBtn = document.getElementById('subtab-patient-login');
    const signupBtn = document.getElementById('subtab-patient-signup');

    if (this.state.customerMode === 'signup') {
      if (subtabsWrap) subtabsWrap.classList.add('is-signup');
      if (loginBtn) {
        loginBtn.classList.remove('active');
        loginBtn.setAttribute('aria-selected', 'false');
      }
      if (signupBtn) {
        signupBtn.classList.add('active');
        signupBtn.setAttribute('aria-selected', 'true');
      }
      this.showView('view-customer-signup');
    } else {
      if (subtabsWrap) subtabsWrap.classList.remove('is-signup');
      if (signupBtn) {
        signupBtn.classList.remove('active');
        signupBtn.setAttribute('aria-selected', 'false');
      }
      if (loginBtn) {
        loginBtn.classList.add('active');
        loginBtn.setAttribute('aria-selected', 'true');
      }
      this.showView('view-customer-login');
    }
  },

  openForgotPassword() {
    this.clearBanners();
    const currentId = document.getElementById('staff-id-input')?.value?.trim() || '';
    const forgotId = document.getElementById('forgot-id-input');
    if (forgotId && currentId) forgotId.value = currentId;
    this.showView('view-forgot-password');
  },

  checkUrlResetToken() {
    const params = new URLSearchParams(window.location.search);
    const token = String(params.get('resetToken') || params.get('token') || '').trim();
    if (token) {
      this.state.resetToken = token;
      const subtabsWrap = document.getElementById('patient-subtabs-wrap');
      const portalToggle = document.getElementById('portal-toggle');
      if (subtabsWrap) subtabsWrap.style.display = 'none';
      if (portalToggle) portalToggle.style.display = 'none';
      this.showView('view-reset-password');
    }
  },

  togglePasswordVisibility(inputId, btnEl) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    if (btnEl) {
      btnEl.textContent = isHidden ? 'Hide' : 'Show';
      btnEl.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
    }
  },

  validateMobileInput(inputEl) {
    if (!inputEl) return;
    inputEl.value = inputEl.value.replace(/\D/g, '').slice(0, 10);
  },

  handleDobChange(dobValue) {
    const ageInput = document.getElementById('signup-age-input');
    if (!ageInput) return;

    if (!dobValue) {
      ageInput.value = '';
      return;
    }

    const parts = String(dobValue).split('-');
    if (parts.length !== 3) {
      ageInput.value = '';
      return;
    }

    const year = Number(parts[0]);
    const month = Number(parts[1]) - 1;
    const day = Number(parts[2]);
    const dobDate = new Date(year, month, day);
    const today = new Date();

    if (isNaN(dobDate.getTime()) || dobDate > today) {
      ageInput.value = '';
      return;
    }

    let age = today.getFullYear() - dobDate.getFullYear();
    const monthDiff = today.getMonth() - dobDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dobDate.getDate())) {
      age--;
    }

    ageInput.value = age >= 0 ? String(age) : '';
  },

  normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  },

  isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(this.normalizeEmail(email));
  },

  bindOtpInputs() {
    const inputs = document.querySelectorAll('.otp-digit');
    inputs.forEach((input) => {
      input.addEventListener('input', (e) => {
        const val = e.target.value.replace(/\D/g, '').slice(-1);
        e.target.value = val;
        const group = input.dataset.group;
        const idx = Number(input.dataset.index);
        this.syncOtpHidden(group);
        if (val && idx < 5) {
          const next = document.querySelector(`.otp-digit[data-group="${group}"][data-index="${idx + 1}"]`);
          if (next) next.focus();
        }
      });

      input.addEventListener('keydown', (e) => {
        const group = input.dataset.group;
        const idx = Number(input.dataset.index);
        if (e.key === 'Backspace' && !input.value && idx > 0) {
          const prev = document.querySelector(`.otp-digit[data-group="${group}"][data-index="${idx - 1}"]`);
          if (prev) {
            prev.value = '';
            prev.focus();
            this.syncOtpHidden(group);
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (group === 'login') this.handleVerifyLoginOtp();
          if (group === 'signup') this.handleVerifySignupOtp();
        }
      });

      input.addEventListener('paste', (e) => {
        e.preventDefault();
        const pasted = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6);
        if (!pasted) return;
        const group = input.dataset.group;
        for (let i = 0; i < 6; i++) {
          const box = document.querySelector(`.otp-digit[data-group="${group}"][data-index="${i}"]`);
          if (box) box.value = pasted[i] || '';
        }
        this.syncOtpHidden(group);
        const focusIdx = Math.min(pasted.length, 5);
        const focusBox = document.querySelector(`.otp-digit[data-group="${group}"][data-index="${focusIdx}"]`);
        if (focusBox) focusBox.focus();
      });
    });
  },

  syncOtpHidden(group) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      const box = document.querySelector(`.otp-digit[data-group="${group}"][data-index="${i}"]`);
      code += box ? box.value : '';
    }
    const hidden = document.getElementById(`${group}-otp-input`);
    if (hidden) hidden.value = code;
    return code;
  },

  clearOtpBoxes(group) {
    for (let i = 0; i < 6; i++) {
      const box = document.querySelector(`.otp-digit[data-group="${group}"][data-index="${i}"]`);
      if (box) box.value = '';
    }
    const hidden = document.getElementById(`${group}-otp-input`);
    if (hidden) hidden.value = '';
  },

  startOtpTimers(group) {
    this.stopOtpTimers(group);
    let remainingExpiry = this.OTP_EXPIRY_SECONDS;
    let remainingResend = this.RESEND_COOLDOWN_SECONDS;

    const expiryEl = document.getElementById(`${group}-otp-expiry`);
    const resendBtn = document.getElementById(`btn-resend-${group}-otp`);
    const timerSpan = document.getElementById(`${group}-resend-timer`);

    const updateExpiryText = () => {
      if (!expiryEl) return;
      if (remainingExpiry <= 0) {
        expiryEl.textContent = 'OTP expired';
        return;
      }
      const mins = String(Math.floor(remainingExpiry / 60)).padStart(2, '0');
      const secs = String(remainingExpiry % 60).padStart(2, '0');
      expiryEl.textContent = `Expires in ${mins}:${secs}`;
    };

    const updateResendText = () => {
      if (!resendBtn) return;
      if (remainingResend > 0) {
        resendBtn.disabled = true;
        resendBtn.innerHTML = `Resend in <span id="${group}-resend-timer">${remainingResend}</span>s`;
      } else {
        resendBtn.disabled = false;
        resendBtn.textContent = 'Resend OTP';
      }
    };

    updateExpiryText();
    updateResendText();

    const expiryInterval = setInterval(() => {
      remainingExpiry--;
      updateExpiryText();
      if (remainingExpiry <= 0) clearInterval(expiryInterval);
    }, 1000);

    const resendInterval = setInterval(() => {
      remainingResend--;
      if (timerSpan) timerSpan.textContent = String(Math.max(0, remainingResend));
      updateResendText();
      if (remainingResend <= 0) clearInterval(resendInterval);
    }, 1000);

    if (group === 'login') {
      this.state.loginExpiryTimer = expiryInterval;
      this.state.loginResendTimer = resendInterval;
    } else {
      this.state.signupExpiryTimer = expiryInterval;
      this.state.signupResendTimer = resendInterval;
    }
  },

  stopOtpTimers(group) {
    if (group === 'login') {
      if (this.state.loginExpiryTimer) clearInterval(this.state.loginExpiryTimer);
      if (this.state.loginResendTimer) clearInterval(this.state.loginResendTimer);
      this.state.loginExpiryTimer = null;
      this.state.loginResendTimer = null;
    } else {
      if (this.state.signupExpiryTimer) clearInterval(this.state.signupExpiryTimer);
      if (this.state.signupResendTimer) clearInterval(this.state.signupResendTimer);
      this.state.signupExpiryTimer = null;
      this.state.signupResendTimer = null;
    }
  },

  resetLoginToEmail() {
    this.clearBanners();
    this.stopOtpTimers('login');
    this.clearOtpBoxes('login');
    this.state.loginChallengeId = '';
    document.getElementById('login-step-otp').style.display = 'none';
    document.getElementById('login-step-email').style.display = 'block';
    document.getElementById('login-email-input')?.focus();
  },

  resetSignupToForm() {
    this.clearBanners();
    this.stopOtpTimers('signup');
    this.clearOtpBoxes('signup');
    this.state.signupChallengeId = '';
    document.getElementById('signup-step-otp').style.display = 'none';
    document.getElementById('signup-step-form').style.display = 'block';
    document.getElementById('signup-name-input')?.focus();
  },

  async apiPost(action, payload) {
    if (!navigator.onLine) {
      throw new Error('No internet connection. Please check your network and try again.');
    }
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
      throw new Error(json.message || 'Request failed.');
    }
    return json.data !== undefined ? json.data : json;
  },

  async handleRequestLoginOtp() {
    this.clearBanners();
    const input = document.getElementById('login-email-input');
    const email = this.normalizeEmail(input?.value);

    if (!this.isValidEmail(email)) {
      this.showError('Please enter a valid registered email address.');
      input?.focus();
      return;
    }

    this.setButtonLoading('btn-request-login-otp', true, 'Checking account…');
    try {
      const res = await this.apiPost('requestEmailLoginOtp', { email });
      if (res && (res.notRegistered || res.registered === false)) {
        this.showError('Not registered');
        return;
      }
      if (res && (res.isFamilyMember || res.success === false)) {
        this.showError(res.message || 'This email belongs to a family member profile.');
        return;
      }

      this.state.loginEmail = email;
      this.state.loginChallengeId = String(res?.challengeId || res?.otpId || '').trim();

      document.getElementById('login-otp-email-display').textContent = email;
      document.getElementById('login-step-email').style.display = 'none';
      document.getElementById('login-step-otp').style.display = 'block';
      this.clearOtpBoxes('login');
      this.startOtpTimers('login');
      this.showSuccess('6-digit OTP sent to your registered email.');
      document.querySelector('.otp-digit[data-group="login"][data-index="0"]')?.focus();
    } catch (err) {
      const msg = String(err?.message || 'Unable to send OTP.');
      this.showError(/not registered/i.test(msg) ? 'Not registered' : msg);
    } finally {
      this.setButtonLoading('btn-request-login-otp', false);
    }
  },

  async handleResendLoginOtp() {
    if (!this.state.loginEmail) return;
    this.clearBanners();
    const resendBtn = document.getElementById('btn-resend-login-otp');
    if (resendBtn) resendBtn.disabled = true;

    try {
      const res = await this.apiPost('requestEmailLoginOtp', {
        email: this.state.loginEmail,
        resend: true
      });
      if (res && (res.notRegistered || res.registered === false)) {
        this.showError('Not registered');
        this.resetLoginToEmail();
        return;
      }
      this.state.loginChallengeId = String(res?.challengeId || res?.otpId || this.state.loginChallengeId || '').trim();
      this.clearOtpBoxes('login');
      this.startOtpTimers('login');
      this.showSuccess('A new 6-digit OTP has been sent.');
    } catch (err) {
      this.showError(err?.message || 'Could not resend OTP.');
      this.startOtpTimers('login');
    }
  },

  async handleVerifyLoginOtp() {
    this.clearBanners();
    const otp = this.syncOtpHidden('login');
    if (!/^\d{6}$/.test(otp)) {
      this.showError('Please enter the 6-digit OTP sent to your email.');
      return;
    }

    this.setButtonLoading('btn-verify-login-otp', true, 'Verifying OTP…');
    try {
      const res = await this.apiPost('verifyEmailLoginOtp', {
        email: this.state.loginEmail,
        challengeId: this.state.loginChallengeId,
        otp
      });

      const token = String(res?.sessionToken || res?.token || '').trim();
      if (!token) throw new Error('Invalid session response from server.');

      if (typeof Auth !== 'undefined' && typeof Auth.saveSessionToken === 'function') {
        Auth.saveSessionToken(token, {
          accountType: res.accountType || 'CUSTOMER',
          scope: res.scope || 'MAIN',
          role: res.role || 'customer',
          activeId: res.activeId || ''
        });
      }

      this.showSuccess('Signed in securely. Redirecting…');
      const target = this.resolveRedirectForSession({
        authenticated: true,
        accountType: res.accountType || 'CUSTOMER',
        role: res.role || 'customer'
      });
      setTimeout(() => this.safeReplace(target), 250);
    } catch (err) {
      this.showError(err?.message || 'OTP verification failed.');
    } finally {
      this.setButtonLoading('btn-verify-login-otp', false);
    }
  },

  async handleRequestSignupOtp() {
    this.clearBanners();

    const name = String(document.getElementById('signup-name-input')?.value || '').trim();
    const dob = String(document.getElementById('signup-dob-input')?.value || '').trim();
    this.handleDobChange(dob);
    const age = String(document.getElementById('signup-age-input')?.value || '').trim();
    const gender = String(document.getElementById('signup-gender-select')?.value || '').trim();
    const mobile = String(document.getElementById('signup-mobile-input')?.value || '').replace(/\D/g, '').slice(-10);
    const email = this.normalizeEmail(document.getElementById('signup-email-input')?.value);

    if (name.length < 2) {
      this.showError('Please enter your full name.');
      document.getElementById('signup-name-input')?.focus();
      return;
    }
    if (!dob || age === '' || Number(age) < 0 || Number(age) > 125) {
      this.showError('Please enter a valid Date of Birth.');
      document.getElementById('signup-dob-input')?.focus();
      return;
    }
    if (!gender) {
      this.showError('Please select your gender.');
      document.getElementById('signup-gender-select')?.focus();
      return;
    }
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      this.showError('Please enter a valid 10-digit Indian mobile number.');
      document.getElementById('signup-mobile-input')?.focus();
      return;
    }
    if (!this.isValidEmail(email)) {
      this.showError('Please enter a valid email address.');
      document.getElementById('signup-email-input')?.focus();
      return;
    }

    const payload = { name, dob, age: Number(age), gender, mobile, email };

    this.setButtonLoading('btn-request-signup-otp', true, 'Sending OTP…');
    try {
      const res = await this.apiPost('requestSignupEmailOtp', payload);
      this.state.signupPayload = payload;
      this.state.signupChallengeId = String(res?.challengeId || res?.otpId || '').trim();

      document.getElementById('signup-otp-email-display').textContent = email;
      document.getElementById('signup-step-form').style.display = 'none';
      document.getElementById('signup-step-otp').style.display = 'block';
      this.clearOtpBoxes('signup');
      this.startOtpTimers('signup');
      this.showSuccess(
        res?.isFamilyUpgrade
          ? 'Family profile found — verification OTP sent to migrate your history.'
          : 'Verification OTP sent to your email.'
      );
      document.querySelector('.otp-digit[data-group="signup"][data-index="0"]')?.focus();
    } catch (err) {
      this.showError(err?.message || 'Unable to send verification OTP.');
    } finally {
      this.setButtonLoading('btn-request-signup-otp', false);
    }
  },

  async handleResendSignupOtp() {
    if (!this.state.signupPayload) return;
    this.clearBanners();
    const resendBtn = document.getElementById('btn-resend-signup-otp');
    if (resendBtn) resendBtn.disabled = true;

    try {
      const res = await this.apiPost('requestSignupEmailOtp', {
        ...this.state.signupPayload,
        resend: true
      });
      this.state.signupChallengeId = String(res?.challengeId || res?.otpId || this.state.signupChallengeId || '').trim();
      this.clearOtpBoxes('signup');
      this.startOtpTimers('signup');
      this.showSuccess('A new verification OTP has been sent.');
    } catch (err) {
      this.showError(err?.message || 'Could not resend verification OTP.');
      this.startOtpTimers('signup');
    }
  },

  async handleVerifySignupOtp() {
    this.clearBanners();
    const otp = this.syncOtpHidden('signup');
    if (!/^\d{6}$/.test(otp)) {
      this.showError('Please enter the 6-digit verification OTP.');
      return;
    }
    if (!this.state.signupPayload) {
      this.resetSignupToForm();
      this.showError('Signup session expired. Please enter your details again.');
      return;
    }

    this.setButtonLoading('btn-verify-signup-otp', true, 'Creating account…');
    try {
      const res = await this.apiPost('verifySignupEmailOtp', {
        ...this.state.signupPayload,
        challengeId: this.state.signupChallengeId,
        otp
      });

      const token = String(res?.sessionToken || res?.token || '').trim();
      if (!token) throw new Error('Account created, but session token was missing.');

      if (typeof Auth !== 'undefined' && typeof Auth.saveSessionToken === 'function') {
        Auth.saveSessionToken(token, {
          accountType: 'CUSTOMER',
          scope: 'MAIN',
          role: 'customer',
          activeId: res.activeId || ''
        });
      }

      this.showSuccess(
        res?.upgradedFromFamily
          ? 'Account upgraded & existing bookings/reports migrated. Redirecting…'
          : 'Account verified and created. Redirecting…'
      );
      setTimeout(() => this.safeReplace('customer.html'), 450);
    } catch (err) {
      this.showError(err?.message || 'Verification failed.');
    } finally {
      this.setButtonLoading('btn-verify-signup-otp', false);
    }
  },

  async handleStaffLogin() {
    this.clearBanners();
    const role = String(document.getElementById('staff-role-select')?.value || '').trim();
    const userId = String(document.getElementById('staff-id-input')?.value || '').trim().toUpperCase();
    const password = String(document.getElementById('staff-password-input')?.value || '');

    if (!role || !userId || !password) {
      this.showError('Please select a role and enter both User ID and Password.');
      return;
    }

    this.setButtonLoading('btn-staff-login', true, 'Signing in…');
    try {
      const normalizedRole = this.normalizeStaffRole(role);
      const res = await this.apiPost('staffLogin', {
        role: normalizedRole,
        userId,
        id: userId,
        password
      });

      const token = String(res?.sessionToken || res?.token || '').trim();
      if (!token) throw new Error('Invalid staff session response.');

      const resolvedRole = this.normalizeStaffRole(res?.role || normalizedRole);
      if (typeof Auth !== 'undefined' && typeof Auth.saveSessionToken === 'function') {
        Auth.saveSessionToken(token, {
          accountType: 'STAFF',
          scope: 'STAFF',
          role: resolvedRole,
          activeId: res.activeId || userId
        });
      }

      const target = this.resolveRedirectForSession({
        authenticated: true,
        accountType: 'STAFF',
        role: resolvedRole
      });
      this.showSuccess('Staff authenticated. Opening workspace…');
      setTimeout(() => this.safeReplace(target), 250);
    } catch (err) {
      this.showError(err?.message || 'Invalid staff credentials.');
    } finally {
      this.setButtonLoading('btn-staff-login', false);
    }
  },

  async handleForgotPassword() {
    this.clearBanners();
    const userId = String(document.getElementById('forgot-id-input')?.value || '').trim().toUpperCase();
    const email = this.normalizeEmail(document.getElementById('forgot-email-input')?.value);

    if (!userId || !this.isValidEmail(email)) {
      this.showError('Please enter your Staff User ID and registered email address.');
      return;
    }

    this.setButtonLoading('btn-forgot-password', true, 'Sending link…');
    try {
      await this.apiPost('requestStaffPasswordReset', { userId, email });
      this.showSuccess('If the User ID and email match an active staff account, an expiring reset link has been sent.');
    } catch (err) {
      this.showError(err?.message || 'Could not process password reset request.');
    } finally {
      this.setButtonLoading('btn-forgot-password', false);
    }
  },

  async handleResetPassword() {
    this.clearBanners();
    const newPassword = String(document.getElementById('reset-new-password')?.value || '');
    const confirmPassword = String(document.getElementById('reset-confirm-password')?.value || '');

    if (!this.state.resetToken) {
      this.showError('Reset token is missing or expired. Please request a new reset link.');
      return;
    }
    if (newPassword.length < 6) {
      this.showError('New password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      this.showError('Passwords do not match.');
      return;
    }

    this.setButtonLoading('btn-reset-password', true, 'Updating password…');
    try {
      await this.apiPost('resetStaffPassword', {
        token: this.state.resetToken,
        newPassword
      });
      this.showSuccess('Password updated successfully. Redirecting to login…');
      this.state.resetToken = '';
      this.cleanUrlQuery();
      setTimeout(() => {
        const portalToggle = document.getElementById('portal-toggle');
        if (portalToggle) portalToggle.style.display = 'grid';
        this.switchPortal('staff');
        this.showSuccess('Password updated. Please sign in with your new password.');
      }, 900);
    } catch (err) {
      this.showError(err?.message || 'Unable to reset password.');
    } finally {
      this.setButtonLoading('btn-reset-password', false);
    }
  },

  async performManualLogout(redirect = true) {
    this.stopOtpTimers('login');
    this.stopOtpTimers('signup');
    if (typeof Auth !== 'undefined' && typeof Auth.logout === 'function') {
      await Auth.logout({ redirect });
    }
  }
};

document.addEventListener('DOMContentLoaded', () => {
  LoginPage.init();
});

if (typeof window !== 'undefined') {
  window.LoginPage = LoginPage;
}
