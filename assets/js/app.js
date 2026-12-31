/* file: assets/js/app.js */
/**
 * Selfcare Diagnostics - Main Application Controller v4.8.1
 */

const App = {
  cart: [],
  activeUser: null,

  async init() {
    try {
      this.loadActiveUser();
      this.loadCartDirect();
      this.refreshVipBadges();

      if (typeof OfflineDB !== 'undefined' && OfflineDB.init) {
        OfflineDB.init().catch(err => console.warn('[Selfcare App] OfflineDB init notice:', err));
      }

      this.handleServiceWorker();
      this.setupPushSyncListeners();
      this.syncCustomerPushTokenIfReady();

      if (navigator.onLine && typeof OfflineSync !== 'undefined' && OfflineSync.bootstrap) {
        setTimeout(() => {
          OfflineSync.bootstrap().catch(e => console.warn('[Selfcare App] Sync bootstrap notice:', e));
        }, 1500);
      }

      this.setupNavigationListeners();
      this.setupVipListeners();
    } catch (error) {
      console.error('[Selfcare App] Initialization error:', error);
    }
  },

  isStaffSessionActive() {
    try {
      const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      if (params && params.get('customer') === '1') return false;

      if (typeof Auth !== 'undefined' && typeof Auth.isStaffSession === 'function') {
        return Auth.isStaffSession();
      }

      const hasStaffObj = Boolean(
        localStorage.getItem('selfcare_active_tech') ||
        localStorage.getItem('selfcare_active_technician') ||
        localStorage.getItem('selfcare_captain_session')
      );
      const role = String(localStorage.getItem('selfcare_user_role') || '').toLowerCase();
      return hasStaffObj || ['admin', 'tech', 'technician', 'captain', 'lab', 'hclab'].includes(role);
    } catch (e) {
      return false;
    }
  },

  loadActiveUser() {
    try {
      if (this.isStaffSessionActive()) {
        this.activeUser = null;
        return;
      }

      const activeMobile = localStorage.getItem('selfcare_active_user') || '';
      let storedUser = null;

      if (typeof Auth !== 'undefined' && Auth.getUser) {
        storedUser = Auth.getUser();
      }

      if (!storedUser && activeMobile) {
        const raw = localStorage.getItem(`selfcare_profile_${activeMobile}`) || localStorage.getItem('selfcare_permanent_user');
        if (raw) storedUser = JSON.parse(raw);
      }

      this.activeUser = storedUser || (activeMobile ? { mobile: activeMobile } : null);
    } catch (e) {
      console.error('[Selfcare App] User load error:', e);
    }
  },

  /* ==========================================================================
     CUSTOMER FCM TOKEN & SW NOTIFICATION BRIDGE
     ========================================================================== */
  async syncCustomerPushTokenIfReady() {
    try {
      if (this.isStaffSessionActive()) return;
      const mobile = String(this.activeUser?.mobile || localStorage.getItem('selfcare_active_user') || '').replace(/\D/g, '').slice(-10);
      if (!mobile) return;

      if (navigator.serviceWorker?.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: 'CAPTAIN_STATE_SYNC',
          customerPhone: mobile,
          notificationsEnabled: true
        });
      }

      const fcmToken = String(localStorage.getItem(`selfcare_customer_fcm_${mobile}`) || localStorage.getItem('selfcare_fcm_token') || '').trim();
      if (!fcmToken || !navigator.onLine || typeof Api === 'undefined' || typeof Api.saveCustomerFcmToken !== 'function') {
        return;
      }

      const lastSentKey = `selfcare_fcm_synced_${mobile}`;
      if (sessionStorage.getItem(lastSentKey) === fcmToken) return;

      await Api.saveCustomerFcmToken(mobile, fcmToken);
      sessionStorage.setItem(lastSentKey, fcmToken);
    } catch (e) {}
  },

  setupPushSyncListeners() {
    if (!('serviceWorker' in navigator)) return;

    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event?.data;
      if (!data) return;

      if (data.type === 'FCM_PUSH_RECEIVED') {
        const payload = data.payload || {};
        if (payload.title || payload.body) {
          try {
            const list = JSON.parse(localStorage.getItem('selfcare_customer_notifications') || '[]');
            list.unshift({
              id: `FCM_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              title: payload.title || 'Selfcare Diagnostics',
              body: payload.body || '',
              bookingId: payload.bookingId || '',
              time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
              read: false
            });
            localStorage.setItem('selfcare_customer_notifications', JSON.stringify(list.slice(0, 30)));
          } catch (e) {}
        }

        if (typeof BookingsPage !== 'undefined' && typeof BookingsPage.updateBellBadge === 'function') {
          BookingsPage.updateBellBadge();
        }
        if (typeof BookingsPage !== 'undefined' && typeof BookingsPage.syncLiveCloudBookings === 'function') {
          BookingsPage.syncLiveCloudBookings(true).catch(() => {});
        }
      }
    });
  },

  /* ==========================================================================
     VIP MEMBERSHIP & CROWN (👑) CORE CONTROLLER
     ========================================================================== */
  isVipActive(memberObj = null) {
    if (this.isStaffSessionActive()) return false;

    const now = new Date();

    if (memberObj) {
      const isSelf = memberObj.id === 'self' || memberObj.isSelf || String(memberObj.relation || '').toLowerCase() === 'self';
      if (!isSelf) {
        if (memberObj.isVip === true) return true;
        if (memberObj.membership === 'Membership') {
          if (!memberObj.expiryDate) return true;
          const exp = new Date(memberObj.expiryDate);
          return !isNaN(exp.getTime()) && exp > now;
        }
        return false;
      }
    }

    const activeMobile = localStorage.getItem('selfcare_active_user') || '';
    if (!activeMobile) return false;

    const isVipFlag = localStorage.getItem('selfcare_is_vip_member');
    const rawMem = localStorage.getItem(`selfcare_membership_${activeMobile}`);

    if (rawMem) {
      try {
        const mem = JSON.parse(rawMem);
        if (mem && (mem.status === 'Membership' || mem.isMember)) {
          if (!mem.expiryDate) return true;
          const exp = new Date(mem.expiryDate);
          return !isNaN(exp.getTime()) && exp > now;
        }
      } catch (e) {}
    }

    try {
      const pRaw = localStorage.getItem(`selfcare_profile_${activeMobile}`) || localStorage.getItem('selfcare_customer_profile');
      if (pRaw) {
        const p = JSON.parse(pRaw);
        if (p.membership === 'Membership') {
          const expRaw = p.membershipExpiry || p.vipExpiry;
          if (!expRaw) return true;
          const exp = new Date(expRaw);
          return !isNaN(exp.getTime()) && exp > now;
        }
      }
    } catch (e) {}

    return isVipFlag === 'true';
  },

  getVipValidityInfo(memberObj = null) {
    if (this.isStaffSessionActive()) {
      return { isActive: false, formattedDate: '' };
    }

    const activeMobile = localStorage.getItem('selfcare_active_user') || '';
    let expiryStr = null;

    if (memberObj && memberObj.expiryDate) {
      expiryStr = memberObj.expiryDate;
    } else if (activeMobile) {
      const raw = localStorage.getItem(`selfcare_membership_${activeMobile}`);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          expiryStr = parsed.expiryDate;
        } catch (e) {}
      }
      if (!expiryStr) {
        try {
          const p = JSON.parse(localStorage.getItem(`selfcare_profile_${activeMobile}`) || '{}');
          expiryStr = p.membershipExpiry || p.vipExpiry || null;
        } catch (e) {}
      }
    }

    if (!expiryStr) {
      return { isActive: this.isVipActive(memberObj), formattedDate: 'Active' };
    }

    const expDate = new Date(expiryStr);
    const isValid = !isNaN(expDate.getTime()) && expDate > new Date();

    const dStr = expDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const tStr = expDate.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

    return {
      isActive: isValid,
      expiryDate: expDate,
      formattedDate: `${dStr} at ${tStr}`
    };
  },

  formatVipName(name, isVip = false) {
    const safeName = (typeof Utils !== 'undefined' && Utils.escapeHtml) ? Utils.escapeHtml(name) : String(name ?? '');
    if (isVip && !this.isStaffSessionActive()) {
      return `${safeName} <span class="vip-instant-crown" title="Active VIP Member" style="color:#F59E0B; font-size:16px; margin-left:4px; vertical-align:middle; filter:drop-shadow(0 1px 2px rgba(245,158,11,0.5));">👑</span>`;
    }
    return safeName;
  },

  refreshVipBadges() {
    try {
      const isPrimaryVip = this.isVipActive();
      const activeMobile = this.isStaffSessionActive() ? '' : (localStorage.getItem('selfcare_active_user') || '');

      const primaryNameEls = document.querySelectorAll('[data-user-name], #profile-user-name, #header-user-name, .user-display-name');
      primaryNameEls.forEach(el => {
        const rawName = el.getAttribute('data-raw-name') || el.textContent.replace(/👑/g, '').trim();
        el.setAttribute('data-raw-name', rawName);
        el.innerHTML = this.formatVipName(rawName, isPrimaryVip);
      });

      const vipBadges = document.querySelectorAll('[data-primary-vip-badge], #vip-status-pill');
      vipBadges.forEach(badge => {
        if (isPrimaryVip) {
          badge.innerHTML = `<span style="background:linear-gradient(135deg, #FFD700, #FFA500); color:#4A154B; font-weight:bold; font-size:11px; padding:3px 8px; border-radius:12px; display:inline-flex; align-items:center; gap:4px; box-shadow:0 2px 5px rgba(255,165,0,0.3);">👑 VIP ACTIVE</span>`;
          badge.style.display = 'inline-flex';
        } else {
          badge.style.display = 'none';
        }
      });

      if (!activeMobile) return;

      let familyList = [];
      try {
        const rawFam = localStorage.getItem(`selfcare_family_${activeMobile}`) || localStorage.getItem('selfcare_family_members');
        if (rawFam) familyList = JSON.parse(rawFam);
      } catch (e) {}

      if (familyList.length > 0) {
        document.querySelectorAll('[data-family-id]').forEach(card => {
          const mId = card.getAttribute('data-family-id');
          const member = familyList.find(f => String(f.id) === String(mId));
          if (member && this.isVipActive(member)) {
            const nameTarget = card.querySelector('.member-name, [data-member-name]');
            if (nameTarget) {
              const rawFamName = nameTarget.getAttribute('data-raw-name') || nameTarget.textContent.replace(/👑/g, '').trim();
              nameTarget.setAttribute('data-raw-name', rawFamName);
              nameTarget.innerHTML = this.formatVipName(rawFamName, true);
            }
          }
        });
      }
    } catch (e) {}
  },

  notifyVipSuccess() {
    window.dispatchEvent(new CustomEvent('selfcare:vip_activated'));
    this.refreshVipBadges();
  },

  setupVipListeners() {
    window.addEventListener('selfcare:vip_activated', () => {
      this.refreshVipBadges();
    });

    window.addEventListener('storage', (e) => {
      if (e.key && (e.key.includes('membership') || e.key.includes('profile') || e.key.includes('family') || e.key.includes('captain') || e.key.includes('tech') || e.key.includes('fcm'))) {
        this.loadActiveUser();
        this.refreshVipBadges();
        this.syncCustomerPushTokenIfReady();
      }
    });
  },

  safeShowToast(message, type = 'info') {
    if (typeof Utils !== 'undefined' && Utils.showToast) {
      Utils.showToast(message, type);
    } else {
      alert(message);
    }
  },

  getTargetPatientId() {
    try {
      if (typeof window !== 'undefined') {
        const urlParams = new URLSearchParams(window.location.search);
        const pId = urlParams.get('patientId');
        if (pId && pId.trim()) {
          const clean = decodeURIComponent(pId.trim());
          sessionStorage.setItem('selfcare_target_patient_id', clean);
          return clean;
        }
      }
      const stored = sessionStorage.getItem('selfcare_target_patient_id');
      if (stored && stored.trim()) return stored.trim();
    } catch (e) {}
    return 'SELF';
  },

  normalizeCartItems(items) {
    if (!Array.isArray(items)) return [];
    return items
      .filter(item => item && typeof item === 'object')
      .map((item, idx) => {
        const patientId = item.patientId || 'SELF';
        const rawId = item.TestID || item.PackageID || item.id || item.code || `ITEM_${idx}`;
        return {
          ...item,
          patientId,
          cartItemId: item.cartItemId || `${patientId}_${rawId}_${idx}`
        };
      });
  },

  loadCartDirect() {
    try {
      let localCart = null;
      if (typeof localStorage !== 'undefined') {
        const staffActive = this.isStaffSessionActive();
        const activeUser = staffActive ? '' : (localStorage.getItem('selfcare_active_user') || '');
        let raw = null;

        if (!staffActive && activeUser) {
          raw = localStorage.getItem(`selfcare_cart_${activeUser}`);
        }

        if (raw === null && !staffActive) {
          raw = localStorage.getItem('selfcare_cart') ?? localStorage.getItem('cart');
        }

        if (raw !== null) {
          try {
            localCart = JSON.parse(raw);
          } catch (e) {}
        }
      }

      this.cart = this.normalizeCartItems(localCart).filter(i => !i.isExistingLocked && !i.isExistingBookingItem);
      this.updateCartUI();
    } catch (e) {
      this.cart = [];
      this.updateCartUI();
    }
  },

  async loadCart() {
    this.loadCartDirect();
    if (this.isStaffSessionActive()) return;
    if (this.cart.length === 0 && typeof OfflineDB !== 'undefined' && OfflineDB.getCart) {
      try {
        const dbCart = await OfflineDB.getCart();
        const normalized = this.normalizeCartItems(dbCart).filter(i => !i.isExistingLocked && !i.isExistingBookingItem);
        if (normalized.length > 0) {
          this.cart = normalized;
          this.updateCartUI();
        }
      } catch (e) {}
    }
  },

  handleServiceWorker() {
    if (!('serviceWorker' in navigator)) return;

    const isLocalhost = Boolean(
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '' ||
      window.location.port !== '' ||
      window.location.protocol === 'file:'
    );

    if (isLocalhost) {
      navigator.serviceWorker.getRegistrations().then(registrations => {
        for (let registration of registrations) {
          registration.unregister();
        }
      }).catch(() => {});
      return;
    }

    let hadPreviousController = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.register('service-worker.js', { updateViaCache: 'none' }).then((registration) => {
      registration.update();

      if (registration.waiting) {
        registration.waiting.postMessage({ type: 'SKIP_WAITING', action: 'skipWaiting' });
      }

      registration.addEventListener('updatefound', () => {
        const newWorker = registration.installing;
        if (newWorker) {
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              newWorker.postMessage({ type: 'SKIP_WAITING', action: 'skipWaiting' });
            }
          });
        }
      });

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          registration.update().catch(() => {});
        }
      });

      setInterval(() => {
        registration.update().catch(() => {});
      }, 15 * 60 * 1000);

    }).catch(() => {});

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadPreviousController) {
        hadPreviousController = true;
        return;
      }
      if (!refreshing) {
        refreshing = true;
        window.location.reload();
      }
    });
  },

  async saveCart(newCart) {
    try {
      const source = Array.isArray(newCart) ? newCart : this.cart;
      this.cart = this.normalizeCartItems(source).filter(i => !i.isExistingLocked && !i.isExistingBookingItem);
      const cartStr = JSON.stringify(this.cart);
      if (typeof localStorage !== 'undefined' && !this.isStaffSessionActive()) {
        localStorage.setItem('cart', cartStr);
        localStorage.setItem('selfcare_cart', cartStr);

        const activeUser = localStorage.getItem('selfcare_active_user') || '';
        if (activeUser) {
          localStorage.setItem(`selfcare_cart_${activeUser}`, cartStr);
        }
      }
      this.updateCartUI();

      if (!this.isStaffSessionActive() && typeof OfflineDB !== 'undefined' && OfflineDB.saveCart) {
        OfflineDB.saveCart(this.cart).catch(() => {});
      }
    } catch (e) {}
  },

  async addToCart(item) {
    try {
      if (!item || item.isExistingLocked || item.isExistingBookingItem) return;

      const targetPatientId = item.patientId || this.getTargetPatientId() || 'SELF';
      const itemId = String(item.TestID || item.PackageID || item.id || '');
      const itemName = item.TestName || item.PackageName || item.name || 'Diagnostic Item';
      const itemCode = String(item.TestCode || item.PackageCode || item.code || 'ITEM');

      const itemWithPatient = {
        ...item,
        patientId: targetPatientId
      };

      if (typeof ConflictValidator !== 'undefined' && typeof ConflictValidator.checkConflict === 'function') {
        const patientCart = this.cart.filter(i => (i.patientId || 'SELF') === targetPatientId);
        const conflict = ConflictValidator.checkConflict(itemWithPatient, patientCart);

        if (conflict && conflict.hasConflict) {
          this.safeShowToast(conflict.reason, 'error');
          return;
        }
      }

      const alreadyInCartForPatient = this.cart.find(c => {
        const cId = String(c.TestID || c.PackageID || c.id || '');
        const cCode = String(c.TestCode || c.PackageCode || c.code || '');
        const cPatientId = c.patientId || 'SELF';
        return (cId === itemId || cCode === itemCode) && cPatientId === targetPatientId;
      });

      if (alreadyInCartForPatient) {
        this.safeShowToast(`"${itemName}" is already in cart for this member`, 'info');
        return;
      }

      const cartItem = {
        ...item,
        id: itemId,
        TestID: item.TestID || null,
        PackageID: item.PackageID || null,
        name: itemName,
        code: itemCode,
        price: Number(item.OfferPrice || item.price || item.MRP || 0),
        mrp: Number(item.MRP || item.mrp || 0),
        type: (item.PackageID || item.PackageCode || String(itemCode).startsWith('PKG')) ? 'package' : 'test',
        patientId: targetPatientId,
        cartItemId: `${targetPatientId}_${itemId || itemCode}_${this.cart.length}`,
        addedAt: new Date().toISOString()
      };

      this.cart.push(cartItem);
      await this.saveCart(this.cart);

      this.safeShowToast(`Added "${itemName}" to cart`, 'success');
    } catch (e) {
      this.safeShowToast('Could not add item to cart', 'error');
    }
  },

  async removeFromCart(itemId, targetPatientId = null) {
    try {
      const sId = String(itemId).trim().toLowerCase();
      this.cart = this.cart.filter(c => {
        if (c.isExistingLocked || c.isExistingBookingItem) return true;
        const cId = String(c.id || c.TestID || c.PackageID || c.code || '').trim().toLowerCase();
        const cPatientId = c.patientId || 'SELF';

        if (targetPatientId) {
          return !(cId === sId && cPatientId === targetPatientId);
        }
        return cId !== sId;
      });

      await this.saveCart(this.cart);
      this.safeShowToast('Item removed from cart', 'info');
    } catch (e) {}
  },

  updateCartBadge() {
    this.updateCartUI();
  },

  updateCartUI() {
    const badges = document.querySelectorAll('.cart-badge');
    const count = this.cart.filter(i => !i.isExistingLocked && !i.isExistingBookingItem).length;
    badges.forEach(badge => {
      if (count > 0) {
        badge.textContent = count;
        badge.style.display = 'inline-block';
      } else {
        badge.textContent = '0';
        badge.style.display = 'none';
      }
    });
  },

  setupNavigationListeners() {
    window.addEventListener('pageshow', () => {
      this.loadActiveUser();
      this.loadCartDirect();
      this.refreshVipBadges();
      this.syncCustomerPushTokenIfReady();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.loadActiveUser();
        this.loadCartDirect();
        this.refreshVipBadges();
        this.syncCustomerPushTokenIfReady();
      }
    });
  }
};

document.addEventListener('DOMContentLoaded', () => {
  App.init();
});

if (typeof window !== 'undefined') window.App = App;
if (typeof module !== 'undefined' && module.exports) module.exports = App;
