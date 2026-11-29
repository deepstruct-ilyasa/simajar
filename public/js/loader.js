/**
 * SIMAJAR Global Loader & Partial Content Replacer
 * Menyediakan:
 * - Top gradient progress bar
 * - Glassmorphism backdrop-blur overlay dengan kartu spinner modern
 * - Helper SimajarLoader.show() / SimajarLoader.hide()
 * - Helper SimajarLoader.fetchReplace(options) untuk update parsial tanpa refresh sidebar
 */
(function () {
  const STYLE_ID = 'simajar-global-loader-style';
  const BAR_ID = 'simajar-top-progress-bar';
  const OVERLAY_ID = 'simajar-blur-overlay';
  const TEXT_ID = 'simajar-loader-text';
  const SUBTEXT_ID = 'simajar-loader-subtext';

  function injectAssets() {
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = `
        @keyframes simajarSlideBar {
          0% { transform: translateX(-100%); }
          50% { transform: translateX(120%); }
          100% { transform: translateX(350%); }
        }
        @keyframes simajarPulseRing {
          0%, 100% { transform: scale(0.95); opacity: 0.7; }
          50% { transform: scale(1.08); opacity: 1; }
        }
        .simajar-progress-track {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          height: 3px;
          z-index: 9999;
          background: rgba(15, 23, 42, 0.45);
          overflow: hidden;
          pointer-events: none;
          opacity: 0;
          transition: opacity 0.2s ease;
        }
        .simajar-progress-track.is-active {
          opacity: 1;
        }
        .simajar-progress-bar {
          height: 100%;
          width: 32%;
          background: linear-gradient(90deg, #10b981, #38bdf8, #10b981);
          box-shadow: 0 0 12px rgba(16, 185, 129, 0.85);
          border-radius: 0 999px 999px 0;
          animation: simajarSlideBar 1.15s cubic-bezier(0.4, 0, 0.2, 1) infinite;
        }
        .simajar-overlay-backdrop {
          position: fixed;
          inset: 0;
          z-index: 9990;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 1rem;
          background: rgba(2, 6, 23, 0.58);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          opacity: 0;
          visibility: hidden;
          pointer-events: none;
          transition: opacity 0.22s ease, visibility 0.22s ease;
        }
        .simajar-overlay-backdrop.is-active {
          opacity: 1;
          visibility: visible;
          pointer-events: auto;
        }
        .simajar-loader-card {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 0.75rem;
          min-width: 220px;
          max-width: 320px;
          padding: 1.35rem 1.75rem;
          border-radius: 1rem;
          background: rgba(15, 23, 42, 0.88);
          border: 1px solid rgba(51, 65, 85, 0.85);
          box-shadow: 0 20px 45px -12px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(16, 185, 129, 0.15);
          text-align: center;
        }
        .simajar-spinner-wrap {
          position: relative;
          width: 44px;
          height: 44px;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .simajar-spinner-glow {
          position: absolute;
          inset: -4px;
          border-radius: 9999px;
          background: radial-gradient(circle, rgba(16, 185, 129, 0.28) 0%, transparent 70%);
          animation: simajarPulseRing 1.6s ease-in-out infinite;
        }
        .simajar-spinner-ring {
          width: 38px;
          height: 38px;
          border-radius: 9999px;
          border: 3px solid rgba(51, 65, 85, 0.8);
          border-top-color: #10b981;
          border-right-color: #38bdf8;
          animation: spin 0.75s linear infinite;
        }
      `;
      document.head.appendChild(style);
    }

    if (!document.getElementById(BAR_ID)) {
      const bar = document.createElement('div');
      bar.id = BAR_ID;
      bar.className = 'simajar-progress-track';
      bar.innerHTML = '<div class="simajar-progress-bar"></div>';
      document.body.appendChild(bar);
    }

    if (!document.getElementById(OVERLAY_ID)) {
      const overlay = document.createElement('div');
      overlay.id = OVERLAY_ID;
      overlay.className = 'simajar-overlay-backdrop';
      overlay.innerHTML = `
        <div class="simajar-loader-card">
          <div class="simajar-spinner-wrap">
            <div class="simajar-spinner-glow"></div>
            <div class="simajar-spinner-ring"></div>
          </div>
          <div>
            <div id="${TEXT_ID}" class="text-sm font-semibold text-white tracking-wide">Memuat Data...</div>
            <div id="${SUBTEXT_ID}" class="text-[11px] text-slate-400 mt-0.5">Mohon tunggu sebentar</div>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
    }
  }

  function show(title = 'Memuat Data...', subtitle = 'Mohon tunggu sebentar', withBlurOverlay = true) {
    injectAssets();
    const bar = document.getElementById(BAR_ID);
    const overlay = document.getElementById(OVERLAY_ID);
    const textEl = document.getElementById(TEXT_ID);
    const subEl = document.getElementById(SUBTEXT_ID);

    if (textEl) textEl.textContent = title;
    if (subEl) subEl.textContent = subtitle;
    if (bar) bar.classList.add('is-active');
    if (overlay && withBlurOverlay) overlay.classList.add('is-active');
  }

  function hide() {
    const bar = document.getElementById(BAR_ID);
    const overlay = document.getElementById(OVERLAY_ID);
    if (bar) bar.classList.remove('is-active');
    if (overlay) overlay.classList.remove('is-active');
  }

  /**
   * Fetch halaman dan ganti hanya elemen target tanpa me-refresh sidebar/layout luar
   */
  async function fetchReplace({
    url,
    targetSelector,
    form = null,
    title = 'Memperbarui Data...',
    subtitle = 'Menyinkronkan tampilan konten',
    blurTarget = true,
    updateHistory = false,
    onSuccess = null
  }) {
    const currentEl = document.querySelector(targetSelector);
    if (!currentEl) {
      window.location.href = url;
      return;
    }

    show(title, subtitle, true);
    if (form) {
      form.querySelectorAll('select, button, input').forEach(el => { el.disabled = true; });
    }
    if (blurTarget) {
      currentEl.style.transition = 'filter 0.2s ease, opacity 0.2s ease';
      currentEl.style.filter = 'blur(4px)';
      currentEl.style.opacity = '0.45';
      currentEl.style.pointerEvents = 'none';
    }

    try {
      const res = await fetch(url, {
        headers: { 'X-Requested-With': 'XMLHttpRequest' }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const htmlText = await res.text();
      const doc = new DOMParser().parseFromString(htmlText, 'text/html');
      const nextEl = doc.querySelector(targetSelector);

      if (!nextEl) {
        window.location.href = url;
        return;
      }

      currentEl.replaceWith(nextEl);
      if (updateHistory) {
        window.history.replaceState({}, '', url);
      }

      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
      }
      if (typeof onSuccess === 'function') {
        onSuccess(nextEl);
      }
    } catch (err) {
      console.error('[SimajarLoader] Gagal memuat konten parsial:', err);
      window.location.href = url;
    } finally {
      hide();
    }
  }

  // Dukungan otomatis untuk form/tombol bertanda data-simajar-loading="Pesan..."
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (form && form.hasAttribute('data-simajar-loading') && !e.defaultPrevented) {
      const msg = form.getAttribute('data-simajar-loading') || 'Memproses Permintaan...';
      show(msg, 'Jangan tutup atau muat ulang halaman');
    }
  });

  document.addEventListener('DOMContentLoaded', injectAssets);

  window.SimajarLoader = { show, hide, fetchReplace };
})();