/* file: assets/js/api.js */
/**
 * Selfcare Diagnostics - Direct Google Apps Script API Client v8.1.1
 * - Attaches opaque sessionToken automatically (zero localStorage PII/credentials)
 * - Handles UNAUTHORIZED session revocation cleanly
 * - Preserves booking, report, family, wallet, staff IDs, and sample photo APIs
 */

const Api = {
  activeRequests: new Map(),
  responseCache: new Map(),

  CACHE_TTL: {
    getBloodData: 20000,
    getReferralData: 30000,
    getFamilyMembers: 45000,
    getProfile: 45000,
    getMembershipStatus: 30000,
    getTests: 180000,
    getPackages: 180000,
    defaultRead: 30000
  },

  getTimeoutForAction(action) {
    const fastReadActions = [
      'checkSession',
      'logoutSession',
      'getBloodData',
      'getTests',
      'getPackages',
      'getTestById',
      'getPackageById',
      'searchTests',
      'searchPackages',
      'getProfile',
      'getFamilyMembers',
      'getMembershipStatus',
      'getBookingsByPatient',
      'getBookingDetails',
      'getAdminTests',
      'getAdminPackages',
      'getAllBookings',
      'getPendingHomeCollections',
      'getCaptainProfileAndRatings',
      'getPaymentStatus',
      'getBookingReport',
      'getTechnicians',
      'getNextStaffId',
      'aiSearch'
    ];

    if (fastReadActions.includes(action)) return 15000;
    if (
      action === 'requestEmailLoginOtp' ||
      action === 'verifyEmailLoginOtp' ||
      action === 'requestSignupEmailOtp' ||
      action === 'verifySignupEmailOtp' ||
      action === 'staffLogin' ||
      action === 'requestStaffPasswordReset' ||
      action === 'resetStaffPassword' ||
      action === 'checkMobileConflict' ||
      action === 'checkFamilyMemberConflict' ||
      action === 'saveTechnician' ||
      action === 'createTechnician' ||
      action === 'deleteTechnician'
    ) return 18000;
    if (action === 'validateReferralCode' || action === 'claimReferralReward' || action === 'getReferralData') return 35000;
    if (action === 'processPrescriptionOCR' || action === 'uploadPrescription') return 90000;
    if (action === 'uploadSamplePhoto' || action === 'uploadFileToDrive') return 60000;
    if (
      action === 'createRazorpayOrder' ||
      action === 'verifyRazorpayPayment' ||
      action === 'saveMembership' ||
      action === 'updateReport' ||
      action === 'saveBookingPickupOtp' ||
      action === 'assignHomeCollection' ||
      action === 'recordCashCollection' ||
      action === 'completeHomeCollection' ||
      action === 'saveCustomerFcmToken'
    ) return 30000;
    return 45000;
  },

  invalidateCache(actionPrefix) {
    for (const key of this.responseCache.keys()) {
      if (key.startsWith(actionPrefix)) {
        this.responseCache.delete(key);
      }
    }
  },

  async request(action, params = {}, allowCache = false, customTimeout = null) {
    const token = (typeof Auth !== 'undefined' && typeof Auth.getSessionToken === 'function')
      ? Auth.getSessionToken()
      : String(localStorage.getItem('scd_session_token') || '').trim();

    const payloadData = {
      action: action,
      ...(token && !params.sessionToken ? { sessionToken: token } : {}),
      ...params
    };

    const cacheKey = `${action}_${JSON.stringify(payloadData)}`;

    if (allowCache && this.responseCache.has(cacheKey)) {
      const cached = this.responseCache.get(cacheKey);
      const ttl = this.CACHE_TTL[action] || this.CACHE_TTL.defaultRead;
      if (Date.now() - cached.timestamp < ttl) {
        return cached.data;
      }
      this.responseCache.delete(cacheKey);
    }

    if (this.activeRequests.has(cacheKey)) {
      return this.activeRequests.get(cacheKey);
    }

    const promise = (async () => {
      try {
        if (!navigator.onLine) {
          throw new Error('No internet connection. Operating in offline mode.');
        }

        const gasUrl = (typeof Config !== 'undefined' && Config.GAS_WEB_APP_URL) ? Config.GAS_WEB_APP_URL.trim() : '';
        if (!gasUrl || !gasUrl.startsWith('https://')) {
          throw new Error('GAS_WEB_APP_URL is not configured in config.js');
        }

        const url = new URL(gasUrl);
        url.searchParams.append('action', action);

        const timeoutMs = customTimeout || this.getTimeoutForAction(action);
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        let response;
        try {
          response = await fetch(url.toString(), {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(payloadData),
            signal: controller.signal
          });
        } catch (fetchErr) {
          clearTimeout(timeoutId);
          if (fetchErr.name === 'AbortError') {
            throw new Error(`Server request timed out after ${Math.round(timeoutMs / 1000)}s for action: ${action}`);
          }
          throw fetchErr;
        }
        clearTimeout(timeoutId);

        if (!response.ok) {
          throw new Error(`Server error response: ${response.status}`);
        }

        const data = await response.json();

        if (data && data.status === 'error') {
          if (data.code === 'UNAUTHORIZED' && typeof Auth !== 'undefined' && typeof Auth.clearLocalAuth === 'function') {
            Auth.clearLocalAuth();
            if (typeof window !== 'undefined' && !window.location.pathname.toLowerCase().endsWith('login.html')) {
              const target = encodeURIComponent(window.location.href);
              window.location.replace(`login.html?redirect=${target}`);
            }
          }
          throw new Error(data.message || 'Unknown server error');
        }

        const result = (data && data.data !== undefined) ? data.data : data;

        if (allowCache) {
          this.responseCache.set(cacheKey, {
            data: result,
            timestamp: Date.now()
          });
        }

        return result;
      } catch (error) {
        console.warn(`API [${action}] Notice:`, error.message || error);
        throw error;
      } finally {
        this.activeRequests.delete(cacheKey);
      }
    })();

    this.activeRequests.set(cacheKey, promise);
    return promise;
  },

  async checkSession(sessionToken) {
    return this.request('checkSession', { sessionToken }, false);
  },

  async logoutSession(sessionToken) {
    this.responseCache.clear();
    return this.request('logoutSession', { sessionToken }, false);
  },

  async requestEmailLoginOtp(email, resend = false) {
    return this.request('requestEmailLoginOtp', { email, resend }, false);
  },

  async verifyEmailLoginOtp(email, challengeId, otp) {
    this.responseCache.clear();
    return this.request('verifyEmailLoginOtp', { email, challengeId, otp }, false);
  },

  async requestSignupEmailOtp(payload) {
    return this.request('requestSignupEmailOtp', payload, false);
  },

  async verifySignupEmailOtp(payload) {
    this.responseCache.clear();
    return this.request('verifySignupEmailOtp', payload, false);
  },

  async staffLogin(role, userId, password) {
    this.responseCache.clear();
    return this.request('staffLogin', { role, userId, id: userId, password }, false);
  },

  async getNextStaffId(role) {
    return this.request('getNextStaffId', { role }, false);
  },

  async getTechnicians() {
    return this.request('getTechnicians', {}, false);
  },

  async saveTechnician(staffPayload) {
    this.invalidateCache('getTechnicians');
    return this.request('saveTechnician', staffPayload, false);
  },

  async deleteTechnician(id) {
    this.invalidateCache('getTechnicians');
    return this.request('deleteTechnician', { id, techId: id }, false);
  },

  async requestStaffPasswordReset(userId, email) {
    return this.request('requestStaffPasswordReset', { userId, email }, false);
  },

  async resetStaffPassword(token, newPassword) {
    return this.request('resetStaffPassword', { token, newPassword }, false);
  },

  async saveCustomerFcmToken(mobile, fcmToken) {
    const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);
    const cleanToken = String(fcmToken || '').trim();
    if (!cleanMobile || !cleanToken) return null;
    return this.request('saveCustomerFcmToken', { mobile: cleanMobile, fcmToken: cleanToken }, false);
  },

  async updateReport(payload) {
    this.invalidateCache('getBookingsByPatient');
    this.invalidateCache('getBookingDetails');
    this.invalidateCache('getBookingReport');
    return this.request('updateReport', payload, false);
  },

  async getBookingReport(bookingId, patientPhone) {
    return this.request('getBookingReport', { bookingId, patientPhone }, false);
  },

  async validateReferralCode(code, mobile, amount) {
    return this.request('validateReferralCode', { code, mobile, amount }, false);
  },

  async getReferralData(mobile) {
    return this.request('getReferralData', { mobile }, false);
  },

  async claimReferralReward(mobile) {
    this.invalidateCache('getReferralData');
    return this.request('claimReferralReward', { mobile }, false);
  },

  async getBloodData() {
    return this.request('getBloodData', {}, true);
  },

  async saveBloodRequest(requestPayload) {
    this.invalidateCache('getBloodData');
    return this.request('saveBloodRequest', requestPayload, false);
  },

  async updateBloodRequest(updatePayload) {
    this.invalidateCache('getBloodData');
    return this.request('updateBloodRequest', updatePayload, false);
  },

  async registerBloodDonor(donorPayload) {
    this.invalidateCache('getBloodData');
    return this.request('registerBloodDonor', donorPayload, false);
  },

  async getProfile(userId) {
    return this.request('getProfile', { userId, mobile: userId }, true);
  },

  async updateProfile(profileData) {
    this.invalidateCache('getProfile');
    this.invalidateCache('getMembershipStatus');
    return this.request('updateProfile', profileData, false);
  },

  async saveMembership(membershipPayload) {
    this.invalidateCache('getProfile');
    this.invalidateCache('getFamilyMembers');
    this.invalidateCache('getMembershipStatus');
    return this.request('saveMembership', membershipPayload, false);
  },

  async getMembershipStatus(mobile) {
    return this.request('getMembershipStatus', { mobile }, false);
  },

  async getFamilyMembers(primaryMobile) {
    return this.request('getFamilyMembers', { mobile: primaryMobile, primaryMobile }, true);
  },

  async saveFamilyMember(memberPayload) {
    this.invalidateCache('getFamilyMembers');
    this.invalidateCache('getProfile');
    this.invalidateCache('getMembershipStatus');
    return this.request('saveFamilyMember', memberPayload, false);
  },

  async deleteFamilyMember(payload) {
    this.invalidateCache('getFamilyMembers');
    this.invalidateCache('getProfile');
    this.invalidateCache('getMembershipStatus');
    return this.request('deleteFamilyMember', payload, false);
  },

  async checkFamilyMember(mobile) {
    const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);
    return this.request('checkFamilyMemberConflict', { mobile: cleanMobile }, false);
  },

  async getTests() {
    return this.request('getTests', {}, true);
  },

  async getTestById(testId) {
    return this.request('getTestById', { testId }, true);
  },

  async searchTests(query) {
    return this.request('searchTests', { query }, true);
  },

  async getPackages() {
    return this.request('getPackages', {}, true);
  },

  async getPackageById(packageId) {
    return this.request('getPackageById', { packageId }, true);
  },

  async searchPackages(query) {
    return this.request('searchPackages', { query }, true);
  },

  async aiSearch(query) {
    return this.request('aiSearch', { query }, true);
  },

  async uploadPrescription(payload) {
    return this.request('uploadPrescription', payload, false);
  },

  async processPrescriptionOCR(base64Data, mimeType, optionalParams = {}) {
    return this.request('processPrescriptionOCR', { base64Data, mimeType, ...optionalParams }, false);
  },

  async matchPrescriptionTests(ocrText) {
    return this.request('matchPrescriptionTests', { ocrText }, false);
  },

  async getPrescriptionMatches(prescriptionId) {
    return this.request('getPrescriptionMatches', { prescriptionId }, false);
  },

  async confirmPrescriptionTests(prescriptionId, confirmedTestIds) {
    return this.request('confirmPrescriptionTests', { prescriptionId, confirmedTestIds }, false);
  },

  async createBooking(bookingData) {
    this.invalidateCache('getBookingsByPatient');
    this.invalidateCache('getReferralData');
    this.invalidateCache('getPendingHomeCollections');

    const generatedOtp = bookingData.pickupOtp || bookingData.otp || String(Math.floor(1000 + Math.random() * 9000));
    const enrichedPayload = {
      ...bookingData,
      pickupOtp: generatedOtp,
      otp: generatedOtp,
      createdAt: bookingData.createdAt || new Date().toISOString()
    };

    return this.request('createBooking', enrichedPayload, false);
  },

  async uploadSamplePhoto(payload) {
    this.invalidateCache('getPendingHomeCollections');
    return this.request('uploadSamplePhoto', payload, false, 60000);
  },

  async saveBookingPickupOtp(payload) {
    this.invalidateCache('getBookingsByPatient');
    this.invalidateCache('getBookingDetails');
    this.invalidateCache('getPendingHomeCollections');
    return this.request('saveBookingPickupOtp', payload, false);
  },

  async getBookingDetails(bookingId) {
    return this.request('getBookingDetails', { bookingId }, false);
  },

  async getBookingsByPatient(patientPhone) {
    return this.request('getBookingsByPatient', { patientPhone }, false);
  },

  async getPaymentStatus(bookingId, paymentReference) {
    return this.request('getPaymentStatus', { bookingId, paymentReference }, false);
  },

  async createRazorpayOrder(orderPayload) {
    return this.request('createRazorpayOrder', orderPayload, false);
  },

  async verifyRazorpayPayment(verificationPayload) {
    return this.request('verifyRazorpayPayment', verificationPayload, false);
  }
};

if (typeof window !== 'undefined') {
  window.Api = Api;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = Api;
}
