/* file: assets/js/offline-sync.js */
/**
 * Selfcare Diagnostics - Real-Time Offline Synchronization v5.2.0
 * Instant 0ms Local-First load with deduplicated background Google Sheets sync.
 * Auto-sanitizes TestID and PackageID to prevent IndexedDB keyPath errors.
 */

const OfflineSync = {
  _inflight: new Map(),

  async shouldSync(storeName, maxAgeMinutes = 0.5) {
    try {
      const lastSync = await OfflineDB.getMetadata(`${storeName}LastSync`);
      if (!lastSync) return true;
      const diffMinutes = (Date.now() - new Date(lastSync).getTime()) / (1000 * 60);
      return !Number.isFinite(diffMinutes) || diffMinutes > maxAgeMinutes;
    } catch (e) {
      return true;
    }
  },

  _extractArray(res, fieldName) {
    if (Array.isArray(res)) return res;
    if (!res || typeof res !== 'object') return [];
    if (Array.isArray(res.data)) return res.data;
    if (Array.isArray(res[fieldName])) return res[fieldName];
    if (Array.isArray(res.result)) return res.result;
    return [];
  },

  async syncTests(force = true) {
    const cacheKey = force ? 'tests_force' : 'tests_soft';
    if (this._inflight.has(cacheKey)) return this._inflight.get(cacheKey);

    const task = (async () => {
      try {
        if (!force && !(await this.shouldSync('tests', 0.5))) return null;
        if (typeof Api === 'undefined' || typeof Api.getTests !== 'function') return null;

        const res = await Api.getTests();
        const rawTests = this._extractArray(res, 'tests');
        if (rawTests.length === 0) return null;

        const tests = rawTests.map((t, idx) => {
          const tid = String(t.TestID || t.TestCode || t.id || ('T' + String(idx + 1).padStart(4, '0'))).trim();
          return {
            ...t,
            TestID: tid,
            TestCode: t.TestCode || tid,
            TestName: t.TestName || t.name || 'Diagnostic Test'
          };
        });

        try { localStorage.setItem('selfcare_tests_db', JSON.stringify(tests)); } catch (e) {}
        await Promise.all([
          OfflineDB.putAll('tests', tests, true),
          OfflineDB.setMetadata('testsLastSync', new Date().toISOString())
        ]);
        return tests;
      } catch (error) {
        console.warn('Sync tests failed (offline or network error):', error);
        return null;
      } finally {
        this._inflight.delete(cacheKey);
      }
    })();

    this._inflight.set(cacheKey, task);
    return task;
  },

  async syncPackages(force = true) {
    const cacheKey = force ? 'packages_force' : 'packages_soft';
    if (this._inflight.has(cacheKey)) return this._inflight.get(cacheKey);

    const task = (async () => {
      try {
        if (!force && !(await this.shouldSync('packages', 0.5))) return null;
        if (typeof Api === 'undefined' || typeof Api.getPackages !== 'function') return null;

        const res = await Api.getPackages();
        const rawPackages = this._extractArray(res, 'packages');
        if (rawPackages.length === 0) return null;

        const packages = rawPackages.map((p, idx) => {
          const pid = String(p.PackageID || p.PackageCode || p.id || ('PKG' + String(idx + 1).padStart(3, '0'))).trim();
          return {
            ...p,
            PackageID: pid,
            PackageCode: p.PackageCode || pid,
            PackageName: p.PackageName || p.name || 'Health Package'
          };
        });

        try { localStorage.setItem('selfcare_packages_db', JSON.stringify(packages)); } catch (e) {}
        await Promise.all([
          OfflineDB.putAll('packages', packages, true),
          OfflineDB.setMetadata('packagesLastSync', new Date().toISOString())
        ]);
        return packages;
      } catch (error) {
        console.warn('Sync packages failed (offline or network error):', error);
        return null;
      } finally {
        this._inflight.delete(cacheKey);
      }
    })();

    this._inflight.set(cacheKey, task);
    return task;
  },

  async checkForUpdates(force = true) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    await Promise.allSettled([
      this.syncTests(force),
      this.syncPackages(force)
    ]);
  },

  async bootstrap() {
    await this.checkForUpdates(false);
  }
};

if (typeof window !== 'undefined') window.OfflineSync = OfflineSync;
if (typeof module !== 'undefined' && module.exports) module.exports = OfflineSync;
