/* ==========================================================================
   FILE: privacy.js
   BUSINESS: SELFCARE DIAGNOSTICS (https://selfcarediagnostics.in)
   DESCRIPTION: Lightweight, privacy-respecting client controller.
                - No external libraries.
                - No tracking or telemetry.
                - No personal data collection or transmission.
   ========================================================================== */

(function () {
  'use strict';

  const FIXED_LAST_UPDATED = null;

  document.addEventListener('DOMContentLoaded', initPrivacyPage);

  function initPrivacyPage() {
    renderDates();
    setupHeaderScroll();
    setupBackToTop();
    setupPrintButton();
    setupTableOfContents();
  }

  function prefersReducedMotion() {
    return typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function renderDates() {
    const updatedEl = document.getElementById('last-updated-date');
    const yearEl = document.getElementById('footer-year');
    const today = new Date();

    if (yearEl) yearEl.textContent = today.getFullYear();

    if (updatedEl) {
      if (FIXED_LAST_UPDATED && typeof FIXED_LAST_UPDATED === 'string') {
        updatedEl.textContent = FIXED_LAST_UPDATED;
      } else {
        updatedEl.textContent = today.toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'long',
          year: 'numeric'
        });
      }
    }
  }

  function setupHeaderScroll() {
    const header = document.getElementById('policy-header');
    if (!header) return;

    let ticking = false;
    window.addEventListener('scroll', function () {
      if (!ticking) {
        window.requestAnimationFrame(function () {
          header.classList.toggle('scrolled', window.scrollY > 15);
          ticking = false;
        });
        ticking = true;
      }
    }, { passive: true });
  }

  function setupBackToTop() {
    const btn = document.getElementById('btn-back-to-top');
    if (!btn) return;

    let ticking = false;
    window.addEventListener('scroll', function () {
      if (!ticking) {
        window.requestAnimationFrame(function () {
          btn.classList.toggle('visible', window.scrollY > 400);
          ticking = false;
        });
        ticking = true;
      }
    }, { passive: true });

    btn.addEventListener('click', function () {
      window.scrollTo({
        top: 0,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth'
      });
    });
  }

  function setupPrintButton() {
    const printBtn = document.getElementById('btn-print-policy');
    if (printBtn) {
      printBtn.addEventListener('click', function () {
        window.print();
      });
    }
  }

  function setupTableOfContents() {
    const tocLinks = Array.from(document.querySelectorAll('.toc-link'));
    const sections = Array.from(document.querySelectorAll('.policy-card'));
    const mobileToggle = document.getElementById('toc-mobile-toggle');
    const tocNav = document.getElementById('toc-nav-list');
    const toggleText = document.getElementById('toc-toggle-text');

    function setActiveLink(targetId) {
      tocLinks.forEach(function (link) {
        const isMatch = link.getAttribute('href') === '#' + targetId;
        link.classList.toggle('active', isMatch);
        if (isMatch && typeof link.scrollIntoViewIfNeeded === 'function') {
          link.scrollIntoViewIfNeeded(false);
        }
      });
    }

    if (mobileToggle && tocNav) {
      mobileToggle.addEventListener('click', function () {
        const isOpen = tocNav.classList.toggle('open');
        mobileToggle.setAttribute('aria-expanded', String(isOpen));
        if (toggleText) toggleText.textContent = isOpen ? 'Hide Sections' : 'Show Sections';
      });

      tocLinks.forEach(function (link) {
        link.addEventListener('click', function () {
          if (window.innerWidth < 992 && tocNav.classList.contains('open')) {
            tocNav.classList.remove('open');
            mobileToggle.setAttribute('aria-expanded', 'false');
            if (toggleText) toggleText.textContent = 'Show Sections';
          }
        });
      });
    }

    tocLinks.forEach(function (link) {
      link.addEventListener('click', function (e) {
        const href = this.getAttribute('href');
        if (!href || !href.startsWith('#') || href.length === 1) return;

        const id = href.slice(1);
        const targetEl = document.getElementById(id);
        if (!targetEl) return;

        e.preventDefault();
        const headerOffset = 80;
        const offsetPosition = targetEl.getBoundingClientRect().top + window.pageYOffset - headerOffset;

        window.scrollTo({
          top: Math.max(0, offsetPosition),
          behavior: prefersReducedMotion() ? 'auto' : 'smooth'
        });

        targetEl.setAttribute('tabindex', '-1');
        targetEl.focus({ preventScroll: true });
        setActiveLink(id);

        if (history.pushState) {
          history.pushState(null, null, href);
        }
      });
    });

    if ('IntersectionObserver' in window && sections.length > 0) {
      const visibleIds = new Set();
      const observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.target.id) return;
          if (entry.isIntersecting) visibleIds.add(entry.target.id);
          else visibleIds.delete(entry.target.id);
        });

        const firstVisible = sections.find(function (sec) {
          return visibleIds.has(sec.id);
        });
        if (firstVisible) {
          setActiveLink(firstVisible.id);
        }
      }, {
        root: null,
        rootMargin: '-85px 0px -65% 0px',
        threshold: 0
      });

      sections.forEach(function (sec) {
        observer.observe(sec);
      });
    }
  }
})();
