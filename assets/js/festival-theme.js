/* file: assets/js/festival-theme.js */
/**
 * Selfcare Diagnostics — Festival Theme Engine (Index-Only FX)
 * - Keeps original Selfcare emerald green theme (#045D49 / #078866).
 * - Active window: 5 days BEFORE to 5 days AFTER each main festival date.
 * - Normal canvas snow/sparkle FX runs ONLY on index.html.
 */

const FestivalTheme = {
  DAYS_BEFORE: 5,
  DAYS_AFTER: 5,
  rafId: null,
  particles: [],

  SCHEDULE: [
    { id: 'pongal',    label: 'Happy Pongal',    dates: ['2026-01-14', '2027-01-15'] },
    { id: 'ramzan',    label: 'Ramzan Mubarak',  dates: ['2026-03-20', '2027-03-09'] },
    { id: 'bakrid',    label: 'Eid al-Adha',     dates: ['2026-05-27', '2027-05-17'] },
    { id: 'diwali',    label: 'Happy Diwali',    dates: ['2026-11-08', '2027-10-29'] },
    { id: 'christmas', label: 'Merry Christmas', dates: ['2026-12-25', '2027-12-25'] }
  ],

  isIndexPage() {
    if (document.documentElement.classList.contains('scd-fest-index')) return true;
    const p = (window.location.pathname || '').toLowerCase();
    return p === '/' || p.endsWith('/index.html') || p === 'index.html';
  },

  parseLocalDate(ymd) {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(y, m - 1, d);
  },

  getTodayLocal() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  },

  diffInDays(dateA, dateB) {
    return Math.round((dateA.getTime() - dateB.getTime()) / 86400000);
  },

  detectActive() {
    const override = (localStorage.getItem('scd_festival_override') || '').toLowerCase().trim();
    if (override === 'none') return null;
    if (override && this.SCHEDULE.some(s => s.id === override)) {
      return this.SCHEDULE.find(s => s.id === override);
    }

    const today = this.getTodayLocal();
    for (const item of this.SCHEDULE) {
      for (const mainDateStr of item.dates) {
        const diff = this.diffInDays(today, this.parseLocalDate(mainDateStr));
        if (diff >= -this.DAYS_BEFORE && diff <= this.DAYS_AFTER) return item;
      }
    }
    return null;
  },

  clearFX() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    const canvas = document.getElementById('scd-festival-canvas');
    if (canvas) canvas.remove();
  },

  mountCanvasFX(festivalId) {
    if (!this.isIndexPage() || !document.body || document.getElementById('scd-festival-canvas')) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const canvas = document.createElement('canvas');
    canvas.id = 'scd-festival-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);

    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    const w = () => window.innerWidth;
    const h = () => window.innerHeight;
    const count = festivalId === 'christmas' ? 42 : 20;

    this.particles = Array.from({ length: count }, (_, i) => ({
      x: Math.random() * w(),
      y: Math.random() * h(),
      r: 1.5 + Math.random() * 2.8,
      vy: 0.7 + Math.random() * 1.15,
      vx: (Math.random() - 0.5) * 0.5,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.35 + Math.random() * 0.5,
      isSparkle: festivalId !== 'christmas' && i % 2 === 0
    }));

    const render = () => {
      ctx.clearRect(0, 0, w(), h());
      for (const p of this.particles) {
        p.phase += 0.02;
        p.y += p.vy;
        p.x += p.vx + Math.sin(p.phase) * 0.4;

        if (p.y > h() + 12) {
          p.y = -12;
          p.x = Math.random() * w();
        }
        if (p.x > w() + 12) p.x = -12;
        if (p.x < -12) p.x = w() + 12;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = p.isSparkle
          ? `rgba(253, 224, 71, ${p.alpha})`
          : `rgba(255, 255, 255, ${p.alpha})`;
        ctx.fill();
      }
      this.rafId = requestAnimationFrame(render);
    };

    this.rafId = requestAnimationFrame(render);
  },

  apply() {
    const active = this.detectActive();
    const root = document.documentElement;
    const badge = document.getElementById('festival-greeting-pill');
    const meta = document.querySelector('meta[name="theme-color"]');

    if (meta) meta.setAttribute('content', '#045D49');
    this.clearFX();

    if (!active) {
      root.removeAttribute('data-festival');
      if (badge) badge.style.display = 'none';
      return;
    }

    root.setAttribute('data-festival', active.id);
    if (badge) {
      badge.textContent = active.label;
      badge.style.display = 'inline-flex';
    }

    if (this.isIndexPage()) {
      this.mountCanvasFX(active.id);
    }
  },

  setOverride(festivalId) {
    if (!festivalId || festivalId === 'auto') localStorage.removeItem('scd_festival_override');
    else localStorage.setItem('scd_festival_override', festivalId);
    this.apply();
  }
};

document.addEventListener('DOMContentLoaded', () => FestivalTheme.apply());

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'SW_UPDATED') FestivalTheme.apply();
  });
}

window.FestivalTheme = FestivalTheme;
