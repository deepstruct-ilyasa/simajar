/**
 * SIMAJAR Scoped Content Loader & Partial Content Replacer
 * - Gambar logo aplikasi berada di tengah cincin spinner berputar
 * - Sidebar tetap bersih, tidak tertutup overlay, dan tetap interaktif
 * - Responsif penuh (Desktop & Mobile) dengan posisi kartu sticky di area konten
 * - Otomatis menyesuaikan Tema Gelap (html.dark) & Tema Terang
 */
(function () {
  const STYLE_ID = 'simajar-global-loader-style';
  const BAR_ID = 'simajar-top-progress-bar';

  // Sesuaikan path logo sesuai lokasi file di folder public/ Anda
  const DEFAULT_LOGO_URL = '../img/favicon.ico';

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      @keyframes simajarSlideBar {
        0% { transform: translateX(-100%); }
        50% { transform: translateX(120%); }
        100% { transform: translateX(350%); }
      }
      @keyframes simajarPulseRing {
        0%, 100% { transform: scale(0.95); opacity: 0.75; }
        50% { transform: scale(1.08); opacity: 1; }
      }

      /* Top progress bar tipis di bagian atas area konten */
      .simajar-progress-track {
        position: sticky;
        top: 0;
        left: 0;
        right: 0;
        height: 3px;
        z-index: 45;
        background: rgba(148, 163, 184, 0.25);
        overflow: hidden;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.2s ease;
      }
      html.dark .simajar-progress-track {
        background: rgba(15, 23, 42, 0.55);
      }
      .simajar-progress-track.is-active {
        opacity: 1;
      }
      .simajar-progress-bar {
        height: 100%;
        width: 34%;
        background: linear-gradient(90deg, #10b981, #0ea5e9, #10b981);
        box-shadow: 0 0 10px rgba(16, 185, 129, 0.75);
        border-radius: 0 999px 999px 0;
        animation: simajarSlideBar 1.1s cubic-bezier(0.4, 0, 0.2, 1) infinite;
      }

      /* Wrapper konten yang sedang memuat */
      .simajar-scoped-host {
        position: relative !important;
      }
      .simajar-scoped-host.is-loading > *:not(.simajar-scoped-overlay) {
        filter: blur(4px);
        opacity: 0.45;
        pointer-events: none;
        user-select: none;
        transition: filter 0.2s ease, opacity 0.2s ease;
      }

      /* Overlay HANYA menutupi area konten (tidak menyentuh sidebar) */
      .simajar-scoped-overlay {
        position: absolute;
        inset: 0;
        z-index: 30;
        display: flex;
        align-items: flex-start;
        justify-content: center;
        padding: 1rem;
        border-radius: inherit;
        background: rgba(248, 250, 252, 0.45);
        backdrop-filter: blur(5px);
        -webkit-backdrop-filter: blur(5px);
        opacity: 0;
        visibility: hidden;
        transition: opacity 0.2s ease, visibility 0.2s ease;
      }
      html.dark .simajar-scoped-overlay {
        background: rgba(2, 6, 23, 0.45);
      }
      .simajar-scoped-overlay.is-active {
        opacity: 1;
        visibility: visible;
      }

      /* Kartu loader sticky agar tetap terlihat di tengah layar baik di desktop maupun mobile */
      .simajar-loader-card {
        position: sticky;
        top: min(38vh, 260px);
        margin-top: clamp(2rem, 14vh, 8rem);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 0.75rem;
        width: 100%;
        max-width: 280px;
        padding: 1.25rem 1.5rem;
        border-radius: 1rem;
        text-align: center;
        transition: background-color 0.2s ease, border-color 0.2s ease;

        /* Tema Terang */
        background: rgba(255, 255, 255, 0.94);
        border: 1px solid rgba(203, 213, 225, 0.95);
        box-shadow: 0 20px 40px -12px rgba(15, 23, 42, 0.16), 0 0 0 1px rgba(16, 185, 129, 0.18);
      }
      html.dark .simajar-loader-card {
        /* Tema Gelap */
        background: rgba(15, 23, 42, 0.92);
        border: 1px solid rgba(51, 65, 85, 0.9);
        box-shadow: 0 20px 45px -12px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(16, 185, 129, 0.2);
      }

      @media (max-width: 640px) {
        .simajar-loader-card {
          top: 32vh;
          margin-top: 3.5rem;
          max-width: 240px;
          padding: 1rem 1.25rem;
        }
      }

      .simajar-loader-title {
        font-size: 0.875rem;
        font-weight: 600;
        line-height: 1.3;
        color: #0f172a;
      }
      html.dark .simajar-loader-title {
        color: #f8fafc;
      }

      .simajar-loader-subtitle {
        font-size: 0.7rem;
        margin-top: 0.2rem;
        color: #64748b;
      }
      html.dark .simajar-loader-subtitle {
        color: #94a3b8;
      }

      /* Container Cincin & Logo Tengah */
      .simajar-spinner-wrap {
        position: relative;
        width: 56px;
        height: 56px;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .simajar-spinner-glow {
        position: absolute;
        inset: -5px;
        border-radius: 9999px;
        background: radial-gradient(circle, rgba(16, 185, 129, 0.28) 0%, transparent 70%);
        animation: simajarPulseRing 1.6s ease-in-out infinite;
      }
      .simajar-spinner-ring {
        position: absolute;
        inset: 0;
        border-radius: 9999px;
        border: 3px solid rgba(203, 213, 225, 0.85);
        border-top-color: #10b981;
        border-right-color: #0ea5e9;
        animation: spin 0.85s linear infinite;
      }
      html.dark .simajar-spinner-ring {
        border-color: rgba(51, 65, 85, 0.85);
        border-top-color: #10b981;
        border-right-color: #38bdf8;
      }
      .simajar-loader-logo {
        position: relative;
        z-index: 1;
        width: 32px;
        height: 32px;
        object-fit: contain;
        border-radius: 6px;
      }
    `;
    document.head.appendChild(style);
  }

  /**
   * Mendapatkan kontainer area konten utama (tidak mencakup sidebar)
   */
  function resolveContentContainer(targetEl) {
    if (targetEl instanceof Element) return targetEl;
    if (typeof targetEl === 'string') {
      const found = document.querySelector(targetEl);
      if (found) return found;
    }
    return document.querySelector('main') || document.body;
  }

  function ensureScopedOverlay(hostEl) {
    injectStyles();
    hostEl.classList.add('simajar-scoped-host');

    // Ambil logo dari atribut data-loader-logo di <body> jika diset, atau pakai DEFAULT_LOGO_URL
    const logoSrc = document.body?.getAttribute('data-loader-logo') || DEFAULT_LOGO_URL;

    let overlay = hostEl.querySelector(':scope > .simajar-scoped-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = 'simajar-scoped-overlay';
      overlay.innerHTML = `
        <div class="simajar-loader-card" role="status" aria-live="polite">
          <div class="simajar-spinner-wrap">
            <div class="simajar-spinner-glow"></div>
            <div class="simajar-spinner-ring"></div>
            <img src="${logoSrc}" alt="Logo" class="simajar-loader-logo" onerror="this.style.display='none'" />
          </div>
          <div>
            <div class="simajar-loader-title">Memuat Data...</div>
            <div class="simajar-loader-subtitle">Mohon tunggu sebentar</div>
          </div>
        </div>
      `;
      hostEl.appendChild(overlay);
    }

    let bar = hostEl.querySelector(':scope > .simajar-progress-track');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = BAR_ID;
      bar.className = 'simajar-progress-track';
      bar.innerHTML = '<div class="simajar-progress-bar"></div>';
      hostEl.prepend(bar);
    }

    return { overlay, bar };
  }

  function show(title = 'Memuat Data...', subtitle = 'Mohon tunggu sebentar', target = null) {
    const hostEl = resolveContentContainer(target);
    const { overlay, bar } = ensureScopedOverlay(hostEl);

    const titleEl = overlay.querySelector('.simajar-loader-title');
    const subEl = overlay.querySelector('.simajar-loader-subtitle');
    if (titleEl) titleEl.textContent = title;
    if (subEl) subEl.textContent = subtitle;

    hostEl.classList.add('is-loading');
    bar.classList.add('is-active');
    overlay.classList.add('is-active');
  }

  function hide(target = null) {
    if (target) {
      const hostEl = resolveContentContainer(target);
      hostEl.classList.remove('is-loading');
      hostEl.querySelector(':scope > .simajar-progress-track')?.classList.remove('is-active');
      hostEl.querySelector(':scope > .simajar-scoped-overlay')?.classList.remove('is-active');
      return;
    }

    document.querySelectorAll('.simajar-scoped-host.is-loading').forEach(hostEl => {
      hostEl.classList.remove('is-loading');
      hostEl.querySelector(':scope > .simajar-progress-track')?.classList.remove('is-active');
      hostEl.querySelector(':scope > .simajar-scoped-overlay')?.classList.remove('is-active');
    });
  }

  /**
   * Fetch halaman dan ganti hanya elemen target tanpa me-refresh maupun menutupi sidebar
   */
  async function fetchReplace({
    url,
    targetSelector,
    form = null,
    title = 'Memperbarui Data...',
    subtitle = 'Menyinkronkan tampilan konten',
    updateHistory = false,
    onSuccess = null
  }) {
    const currentEl = document.querySelector(targetSelector);
    if (!currentEl) {
      window.location.href = url;
      return;
    }

    show(title, subtitle, currentEl);
    if (form) {
      form.querySelectorAll('select, button, input').forEach(el => { el.disabled = true; });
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

  // Dukungan otomatis untuk form bertanda data-simajar-loading="Pesan..."
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (form && form.hasAttribute('data-simajar-loading') && !e.defaultPrevented) {
      const msg = form.getAttribute('data-simajar-loading') || 'Memproses Permintaan...';
      show(msg, 'Mohon tunggu sebentar');
    }
  });

  document.addEventListener('DOMContentLoaded', injectStyles);

  window.SimajarLoader = { show, hide, fetchReplace };
})();