/* file: assets/js/offline-db.js */
/**
 * Selfcare Diagnostics - Offline Database (IndexedDB) v6.0.1
 * - Zero reliance on legacy localStorage PII keys (selfcare_active_user / selfcare_profile_*)
 * - Session-scoped cart vault keys (derived from non-PII session hint/token hash only)
 * - Fast open caching with non-blocking storage fallbacks
 */

const OfflineDB = {
  db: null,
  _openingPromise: null,
  _memoryCache: new Map(),

  _getCartScopeKey() {
    try {
      const token = (typeof Auth !== 'undefined' && typeof Auth.getSessionToken === 'function')
        ? Auth.getSessionToken()
        : String(localStorage.getItem('scd_session_token') || '').trim();
      if (!token) return 'guest';

      let hash = 2166136261;
      for (let i = 0; i < token.length; i++) {
        hash ^= token.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      return `sess_${(hash >>> 0).toString(16)}`;
    } catch (e) {
      return 'guest';
    }
  },

  _readLocalJson(key, fallback = null) {
    if (this._memoryCache.has(key)) return this._memoryCache.get(key);
    try {
      const raw = localStorage.getItem(key);
      if (raw === null || raw === undefined) return fallback;
      const parsed = JSON.parse(raw);
      this._memoryCache.set(key, parsed);
      return parsed;
    } catch (e) {
      return fallback;
    }
  },

  _writeLocalJson(key, value) {
    this._memoryCache.set(key, value);
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {}
  },

  async init() {
    if (this.db) {
      try {
        if (this.db.objectStoreNames.contains('tests')) {
          this.db.transaction('tests', 'readonly');
        }
        return this.db;
      } catch (e) {
        this.db = null;
      }
    }

    if (this._openingPromise) return this._openingPromise;

    this._openingPromise = new Promise((resolve) => {
      const dbName = (typeof Config !== 'undefined' && Config.DB_NAME) ? Config.DB_NAME : 'selfcare_db';
      const dbVersion = (typeof Config !== 'undefined' && Config.DB_VERSION) ? Config.DB_VERSION : 1;

      let settled = false;
      const finish = (dbInstance) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this._openingPromise = null;
        resolve(dbInstance);
      };

      const timer = setTimeout(() => finish(null), 900);

      try {
        const request = indexedDB.open(dbName, dbVersion);

        request.onblocked = () => finish(null);
        request.onerror = () => finish(null);

        request.onsuccess = (event) => {
          const instance = event.target.result;
          this.db = instance;

          instance.onversionchange = () => {
            try { instance.close(); } catch (e) {}
            if (this.db === instance) this.db = null;
          };

          instance.onclose = () => {
            if (this.db === instance) this.db = null;
          };

          finish(instance);
        };

        request.onupgradeneeded = (event) => {
          const db = event.target.result;
          const stores = ['tests', 'packages', 'packageTests', 'offers', 'cart', 'appState', 'metadata'];

          stores.forEach((storeName) => {
            if (!db.objectStoreNames.contains(storeName)) {
              if (storeName === 'metadata' || storeName === 'appState') {
                db.createObjectStore(storeName);
              } else if (storeName === 'tests') {
                db.createObjectStore(storeName, { keyPath: 'TestID' });
              } else if (storeName === 'packages') {
                db.createObjectStore(storeName, { keyPath: 'PackageID' });
              } else {
                db.createObjectStore(storeName, { keyPath: 'id', autoIncrement: true });
              }
            }
          });
        };
      } catch (err) {
        finish(null);
      }
    });

    return this._openingPromise;
  },

  async getAll(storeName) {
    const cachedMem = this._readLocalJson(`cache_${storeName}`, null);
    if (Array.isArray(cachedMem) && cachedMem.length > 0) {
      return cachedMem;
    }

    const fallback = this._readLocalJson(`cache_${storeName}`, []);
    const db = await this.init();
    if (!db || !db.objectStoreNames.contains(storeName)) {
      return Array.isArray(fallback) ? fallback : [];
    }

    return new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(Array.isArray(fallback) ? fallback : []), 750);

      try {
        const transaction = db.transaction(storeName, 'readonly');
        const store = transaction.objectStore(storeName);
        const request = store.getAll();

        request.onsuccess = () => {
          clearTimeout(timeout);
          const result = Array.isArray(request.result) ? request.result : [];
          if (result.length > 0) {
            this._writeLocalJson(`cache_${storeName}`, result);
          }
          resolve(result);
        };

        request.onerror = () => {
          clearTimeout(timeout);
          resolve(Array.isArray(fallback) ? fallback : []);
        };
      } catch (err) {
        clearTimeout(timeout);
        resolve(Array.isArray(fallback) ? fallback : []);
      }
    });
  },

  async putAll(storeName, items, clearFirst = true) {
    const list = Array.isArray(items) ? items : [];
    if (list.length > 0 || clearFirst) {
      this._writeLocalJson(`cache_${storeName}`, list);
    }

    const db = await this.init();
    if (!db || !db.objectStoreNames.contains(storeName)) return true;

    return new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(true), 1200);

      try {
        const transaction = db.transaction(storeName, 'readwrite');
        const store = transaction.objectStore(storeName);

        transaction.oncomplete = () => {
          clearTimeout(timeout);
          resolve(true);
        };
        transaction.onerror = () => {
          clearTimeout(timeout);
          resolve(true);
        };

        if (clearFirst) store.clear();

        list.forEach((item, idx) => {
          if (!item || typeof item !== 'object') return;
          try {
            const record = { ...item };
            if (storeName === 'tests') {
              record.TestID = String(record.TestID || record.TestCode || record.id || ('T' + String(idx + 1).padStart(4, '0'))).trim();
            } else if (storeName === 'packages') {
              record.PackageID = String(record.PackageID || record.PackageCode || record.id || ('PKG' + String(idx + 1).padStart(3, '0'))).trim();
            }
            store.put(record);
          } catch (putErr) {}
        });
      } catch (err) {
        clearTimeout(timeout);
        resolve(true);
      }
    });
  },

  async save(storeName, items, clearFirst = true) {
    return this.putAll(storeName, items, clearFirst);
  },

  async getById(storeName, key) {
    try {
      const all = await this.getAll(storeName);
      const cleanKey = String(key || '').trim().toLowerCase();
      return all.find((item) => {
        const tId = String(item.TestID || '').trim().toLowerCase();
        const pId = String(item.PackageID || '').trim().toLowerCase();
        const iId = String(item.id || '').trim().toLowerCase();
        const tCode = String(item.TestCode || item.PackageCode || item.code || '').trim().toLowerCase();
        return tId === cleanKey || pId === cleanKey || iId === cleanKey || tCode === cleanKey;
      }) || null;
    } catch (e) {
      return null;
    }
  },

  async clear(storeName) {
    this._memoryCache.delete(`cache_${storeName}`);
    try { localStorage.removeItem(`cache_${storeName}`); } catch (e) {}

    const db = await this.init();
    if (!db || !db.objectStoreNames.contains(storeName)) return true;

    return new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(true), 800);
      try {
        const transaction = db.transaction(storeName, 'readwrite');
        const store = transaction.objectStore(storeName);
        store.clear();
        transaction.oncomplete = () => {
          clearTimeout(timeout);
          resolve(true);
        };
        transaction.onerror = () => {
          clearTimeout(timeout);
          resolve(true);
        };
      } catch (e) {
        clearTimeout(timeout);
        resolve(true);
      }
    });
  },

  async clearCartScope() {
    const scopeKey = this._getCartScopeKey();
    ['cart', 'selfcare_cart', `selfcare_cart_${scopeKey}`].forEach((k) => {
      this._memoryCache.delete(k);
      try { localStorage.removeItem(k); } catch (e) {}
    });
    return this.clear('cart');
  },

  async setMetadata(key, value) {
    this._writeLocalJson(`meta_${key}`, value);
    const db = await this.init();
    if (!db || !db.objectStoreNames.contains('metadata')) return true;

    return new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(true), 700);
      try {
        const transaction = db.transaction('metadata', 'readwrite');
        transaction.objectStore('metadata').put(value, key);
        transaction.oncomplete = () => {
          clearTimeout(timeout);
          resolve(true);
        };
        transaction.onerror = () => {
          clearTimeout(timeout);
          resolve(true);
        };
      } catch (e) {
        clearTimeout(timeout);
        resolve(true);
      }
    });
  },

  async getMetadata(key) {
    const localVal = this._readLocalJson(`meta_${key}`, null);
    if (localVal !== null) return localVal;

    const db = await this.init();
    if (!db || !db.objectStoreNames.contains('metadata')) return null;

    return new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(null), 600);
      try {
        const req = db.transaction('metadata', 'readonly').objectStore('metadata').get(key);
        req.onsuccess = () => {
          clearTimeout(timeout);
          resolve(req.result ?? null);
        };
        req.onerror = () => {
          clearTimeout(timeout);
          resolve(null);
        };
      } catch (e) {
        clearTimeout(timeout);
        resolve(null);
      }
    });
  },

  async saveCart(cartItems) {
    try {
      const itemsList = (Array.isArray(cartItems) ? cartItems : [])
        .filter((item) => item && !item.isExistingLocked && !item.isExistingBookingItem);

      const scopeKey = this._getCartScopeKey();
      this._writeLocalJson('cart', itemsList);
      this._writeLocalJson('selfcare_cart', itemsList);
      this._writeLocalJson(`selfcare_cart_${scopeKey}`, itemsList);

      const db = await this.init();
      if (!db || !db.objectStoreNames.contains('cart')) return true;

      return new Promise((resolve) => {
        const timeout = setTimeout(() => resolve(true), 1000);
        try {
          const transaction = db.transaction('cart', 'readwrite');
          const store = transaction.objectStore('cart');
          store.clear();

          itemsList.forEach((item, idx) => {
            const rawItemId = item.id || item.TestID || item.PackageID || item.TestCode || item.PackageCode || idx;
            const patientScope = item.patientId || 'SELF';
            const compositeId = item.cartItemId || `${scopeKey}_${patientScope}_${rawItemId}_${idx}`;
            try {
              store.put({ ...item, id: compositeId, cartItemId: compositeId });
            } catch (putErr) {}
          });

          transaction.oncomplete = () => {
            clearTimeout(timeout);
            resolve(true);
          };
          transaction.onerror = () => {
            clearTimeout(timeout);
            resolve(true);
          };
        } catch (e) {
          clearTimeout(timeout);
          resolve(true);
        }
      });
    } catch (e) {
      return true;
    }
  },

  async getCart() {
    try {
      const scopeKey = this._getCartScopeKey();
      const scopedVal = this._readLocalJson(`selfcare_cart_${scopeKey}`, null);
      if (Array.isArray(scopedVal) && scopedVal.length > 0) {
        return scopedVal.filter((item) => item && !item.isExistingLocked && !item.isExistingBookingItem);
      }

      if (scopeKey === 'guest') {
        for (const k of ['selfcare_cart', 'cart']) {
          const parsed = this._readLocalJson(k, null);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.filter((item) => item && !item.isExistingLocked && !item.isExistingBookingItem);
          }
        }
      }

      const db = await this.init();
      if (!db || !db.objectStoreNames.contains('cart')) return [];

      return new Promise((resolve) => {
        const timeout = setTimeout(() => resolve([]), 700);
        try {
          const request = db.transaction('cart', 'readonly').objectStore('cart').getAll();
          request.onsuccess = () => {
            clearTimeout(timeout);
            const prefix = `${scopeKey}_`;
            const dbCart = (request.result || [])
              .filter((item) => item && !item.isExistingLocked && !item.isExistingBookingItem)
              .filter((item) => scopeKey === 'guest' || String(item.cartItemId || item.id || '').startsWith(prefix));
            if (dbCart.length > 0) {
              this._writeLocalJson(`selfcare_cart_${scopeKey}`, dbCart);
            }
            resolve(dbCart);
          };
          request.onerror = () => {
            clearTimeout(timeout);
            resolve([]);
          };
        } catch (readErr) {
          clearTimeout(timeout);
          resolve([]);
        }
      });
    } catch (e) {
      return [];
    }
  }
};

if (typeof window !== 'undefined') window.OfflineDB = OfflineDB;
if (typeof module !== 'undefined' && module.exports) module.exports = OfflineDB;
