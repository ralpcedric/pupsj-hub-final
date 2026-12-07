/* ============================================
   PUPSJ HUB - Landing Page & Carousel Module
   ============================================ */

import { state } from '../../core/state.js';
import { escHtml } from '../../core/utils.js';

let activeSlide = 0;
let carouselTimer = null;

export const DEFAULT_LANDING_FEATURES = [
  { icon: 'fas fa-bullhorn', title: 'Announcements', desc: 'Stay updated with real-time official school announcements, news, and notifications.' },
  { icon: 'fas fa-calendar-alt', title: 'Event Calendar', desc: 'Explore school activities, student organization events, and campus updates.' },
  { icon: 'fas fa-search-location', title: 'Lost & Found', desc: 'Report lost property or easily locate found items on campus.' },
  { icon: 'fas fa-clock', title: 'Class Schedules', desc: 'Quickly lookup student class schedules and room assignments.' },
  { icon: 'fas fa-robot', title: 'PUPBot AI', desc: 'Chat with our smart AI student assistant for inquiries and academic guides.' },
  { icon: 'fas fa-folder-open', title: 'Document Templates', desc: 'Download official school templates, guidelines, and faculty papers.' }
];

export function getCarouselSlides() {
  if (state.systemSettings?.landing_carousel_slides) {
    try {
      const parsed = typeof state.systemSettings.landing_carousel_slides === 'string'
        ? JSON.parse(state.systemSettings.landing_carousel_slides)
        : state.systemSettings.landing_carousel_slides;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map(s => ({
          image: s.image || '/landing_hero.png',
          title: s.title || `${state.systemSettings?.app_title || 'PUPSJ HUB'}`,
          subtitle: s.subtitle || ''
        }));
      }
    } catch (e) {}
  }

  const heroRaw = state.systemSettings?.app_landing_hero || '/landing_hero.png';
  const heroImages = heroRaw.split(',').map(u => u.trim()).filter(Boolean);
  
  const defaultSlideTitles = [
    { title: `${state.systemSettings?.app_title || 'PUPSJ HUB'} Main Campus`, subtitle: 'San Juan Campus building & landmarks' },
    { title: 'Interactive Portal', subtitle: 'Keep track of all campus announcements & event calendars' },
    { title: 'Smart PUPBot AI', subtitle: 'Interact with our smart campus companion anytime' },
    { title: 'Campus Community', subtitle: 'Connect with student organizations and committees' },
    { title: 'Digital Hub', subtitle: 'Access academic documents and class schedules easily' }
  ];

  if (heroImages.length > 0) {
    return heroImages.map((img, i) => {
      const defaults = defaultSlideTitles[i % defaultSlideTitles.length];
      return {
        image: img,
        title: defaults.title,
        subtitle: defaults.subtitle
      };
    });
  }

  return [
    { image: '/landing_hero.png', title: `${state.systemSettings?.app_title || 'PUPSJ HUB'} Main Campus`, subtitle: 'San Juan Campus building & landmarks' }
  ];
}

export function getLandingFeatures() {
  if (state.systemSettings?.landing_features_json) {
    try {
      const parsed = typeof state.systemSettings.landing_features_json === 'string'
        ? JSON.parse(state.systemSettings.landing_features_json)
        : state.systemSettings.landing_features_json;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch (e) {}
  }
  return DEFAULT_LANDING_FEATURES;
}

export function renderFeatureCards() {
  const features = getLandingFeatures();
  return features.map((f) => {
    const safeIcon = String(f.icon || 'fas fa-star').replace(/[^a-zA-Z0-9\s-]/g, '');
    return `
    <div class="feature-card">
      <div class="feature-icon"><i class="${safeIcon}"></i></div>
      <h3 class="feature-name">${escHtml(f.title || '')}</h3>
      <p class="feature-desc">${escHtml(f.desc || '')}</p>
    </div>
  `;
  }).join('');
}

export function updateCarousel() {
  const track = document.querySelector('.carousel-container .carousel-track');
  if (track) {
    track.style.transform = `translateX(-${activeSlide * 100}%)`;
  }
  const indicators = document.querySelectorAll('.carousel-container .carousel-indicators .indicator');
  indicators.forEach((ind, i) => {
    ind.classList.toggle('active', activeSlide === i);
  });
}

export function startCarouselAutoplay() {
  stopCarouselAutoplay();
  if (state.authViewActive) return;
  carouselTimer = setInterval(() => {
    if (state.authViewActive) {
      stopCarouselAutoplay();
      return;
    }
    const slides = getCarouselSlides();
    if (slides.length <= 1) return;
    activeSlide = (activeSlide + 1) % slides.length;
    updateCarousel();
  }, 4500);
}

export function stopCarouselAutoplay() {
  if (carouselTimer) {
    clearInterval(carouselTimer);
    carouselTimer = null;
  }
}

window._prevSlide = () => {
  const slides = getCarouselSlides();
  if (slides.length <= 1) return;
  activeSlide = (activeSlide - 1 + slides.length) % slides.length;
  updateCarousel();
  startCarouselAutoplay();
};

window._nextSlide = () => {
  const slides = getCarouselSlides();
  if (slides.length <= 1) return;
  activeSlide = (activeSlide + 1) % slides.length;
  updateCarousel();
  startCarouselAutoplay();
};

window._setSlide = (idx) => {
  const slides = getCarouselSlides();
  if (slides.length <= 1) return;
  activeSlide = idx;
  updateCarousel();
  startCarouselAutoplay();
};

window._toggleLandingMenu = (forceClose = false) => {
  const drawer = document.getElementById('landingMobileDrawer');
  const btn = document.getElementById('landingMenuBtn');
  if (!drawer) return;
  const next = forceClose ? false : !drawer.classList.contains('open');
  drawer.classList.toggle('open', next);
  if (btn) btn.setAttribute('aria-expanded', next ? 'true' : 'false');
};

export function renderCarousel() {
  const slides = getCarouselSlides();
  const currentIdx = Math.min(activeSlide, Math.max(0, slides.length - 1));
  return `
    <div class="carousel-container" style="overflow: hidden; position: relative; border-radius: 12px;">
      <div class="carousel-track" style="display: flex; transition: transform 0.6s cubic-bezier(0.25, 1, 0.5, 1); transform: translateX(-${currentIdx * 100}%);">
        ${slides.map(slide => `
          <div class="carousel-slide" style="min-width: 100%; box-sizing: border-box; position: relative;">
            <img src="${escHtml(slide.image)}" alt="${escHtml(slide.title)}" style="width: 100%; display: block; object-fit: cover;">
            <div class="carousel-caption">
              <h4>${escHtml(slide.title)}</h4>
              <p>${escHtml(slide.subtitle)}</p>
            </div>
          </div>
        `).join('')}
      </div>
      ${slides.length > 1 ? `
        <button type="button" class="carousel-arrow prev" onclick="window._prevSlide()" aria-label="Previous Slide"><i class="fas fa-chevron-left"></i></button>
        <button type="button" class="carousel-arrow next" onclick="window._nextSlide()" aria-label="Next Slide"><i class="fas fa-chevron-right"></i></button>
        <div class="carousel-indicators">
          ${slides.map((_, i) => `<span class="indicator ${currentIdx === i ? 'active' : ''}" onclick="window._setSlide(${i})"></span>`).join('')}
        </div>
      ` : ''}
    </div>
  `;
}

export function renderLandingPage() {
  return `
    <div class="landing-page">
      <!-- NAVBAR -->
      <header class="landing-navbar">
        <div class="navbar-container">
          <a href="#" class="navbar-brand">
            <img src="${state.systemSettings?.app_logo || '/icons/pup_logo.png'}" alt="PUP Logo">
            <span>${escHtml(state.systemSettings?.app_title || 'PUPSJ HUB')}</span>
          </a>
          <nav class="navbar-menu">
            <a href="#" class="nav-link active">Home</a>
            <a href="#features" class="nav-link">Features</a>
            <a href="#about" class="nav-link">About</a>
          </nav>
          <div class="navbar-actions">
            <button class="landing-theme-btn" onclick="window._toggleTheme()" title="Toggle Dark/Light Mode" aria-label="Toggle theme">
              <i class="${document.documentElement.getAttribute('data-theme') === 'dark' ? 'fas fa-sun' : 'fas fa-moon'}"></i>
            </button>
            <a href="#" class="btn-text-link" onclick="event.preventDefault(); window._openAuthView('register')">Sign up</a>
            <button class="btn btn-primary nav-login-btn" onclick="window._openAuthView('login')">Log In</button>
            <button class="btn btn-outlined nav-guest-btn" onclick="window._guestLogin()">Guest Access</button>
            <button type="button" class="landing-mobile-menu-btn" id="landingMenuBtn" onclick="window._toggleLandingMenu()" aria-label="Open navigation menu" aria-expanded="false">
              <i class="fas fa-bars"></i>
            </button>
          </div>
        </div>
        <div class="landing-mobile-drawer" id="landingMobileDrawer">
          <a href="#" class="landing-drawer-link" onclick="window._toggleLandingMenu(true)">Home</a>
          <a href="#features" class="landing-drawer-link" onclick="window._toggleLandingMenu(true)">Features</a>
          <a href="#about" class="landing-drawer-link" onclick="window._toggleLandingMenu(true)">About</a>
          <div class="landing-drawer-actions">
            <button type="button" class="btn btn-primary" onclick="window._toggleLandingMenu(true); window._openAuthView('login')">Log In</button>
            <button type="button" class="btn btn-outlined" onclick="window._toggleLandingMenu(true); window._openAuthView('register')">Sign Up</button>
            <button type="button" class="btn btn-outlined" onclick="window._toggleLandingMenu(true); window._guestLogin()">Guest Access</button>
            <button type="button" class="btn btn-outlined landing-drawer-theme-btn" onclick="window._toggleTheme(); window._toggleLandingMenu(true)">
              <i class="${document.documentElement.getAttribute('data-theme') === 'dark' ? 'fas fa-sun' : 'fas fa-moon'}"></i> Switch Theme
            </button>
          </div>
        </div>
      </header>

      <div class="landing-scroll-container">
        <!-- HERO SECTION -->
        <section class="landing-hero" id="home">
          <div class="hero-container">
            <div class="hero-content">
              <span class="hero-label">${escHtml(state.systemSettings?.landing_hero_kicker || 'ABOUT US')}</span>
              <h1 class="hero-title">${escHtml(state.systemSettings?.landing_hero_title || state.systemSettings?.app_title || 'PUPSJ HUB')}</h1>
              <h2 class="hero-subtitle">${escHtml(state.systemSettings?.landing_hero_subtitle || state.systemSettings?.app_title_subtitle || 'San Juan Campus Hub')}</h2>
              <p class="hero-body">${escHtml(state.systemSettings?.landing_hero_body || 'Welcome to the complete campus progressive web application. Access class schedules, stay updated with campus announcements, report or find lost items, download academic forms & templates, and interact with our smart AI companion, PUPBot.')}</p>
              <div class="hero-ctas">
                <button class="btn btn-primary btn-lg" onclick="window._guestLogin()">${escHtml(state.systemSettings?.landing_hero_cta_primary || 'Explore as Guest')}</button>
                <button class="btn btn-outlined btn-lg" onclick="window._openAuthView('login')">${escHtml(state.systemSettings?.landing_hero_cta_secondary || 'Log In / Sign Up')}</button>
              </div>
            </div>
            <div class="hero-graphics">
              <div class="carousel-container-wrapper">
                ${renderCarousel()}
              </div>
            </div>
          </div>
        </section>

        <!-- LONG-FORM SHOWCASE SECTION -->
        <section class="landing-showcase landing-showcase-intro">
          <div class="section-container showcase-grid">
            <div class="showcase-copy">
              <span class="section-kicker">${escHtml(state.systemSettings?.landing_showcase1_kicker || 'One hub. Every campus day.')}</span>
              <h2 class="section-title">${escHtml(state.systemSettings?.landing_showcase1_title || 'Everything that keeps San Juan moving.')}</h2>
              <p>${escHtml(state.systemSettings?.landing_showcase1_desc || 'From the first announcement to the last class of the day, PUPSJ HUB keeps the essentials close, clear, and easy to use.')}</p>
              <button class="about-link" onclick="window._guestLogin()">${escHtml(state.systemSettings?.landing_showcase1_btn_text || 'Explore the hub')} <i class="fas fa-arrow-right"></i></button>
            </div>
            <div class="showcase-visual showcase-visual-collage">
              <div class="collage-card collage-card-main">
                <img src="${state.systemSettings?.landing_showcase1_image || '/landing_hero.png'}" alt="PUP San Juan campus community">
              </div>
              <div class="collage-card collage-card-small">
                <i class="fas fa-bullhorn"></i>
                <strong>${escHtml(state.systemSettings?.landing_showcase1_badge_title || 'Campus updates')}</strong>
                <span>${escHtml(state.systemSettings?.landing_showcase1_badge_desc || 'Always within reach')}</span>
              </div>
              <div class="collage-badge">
                <strong>${escHtml(state.systemSettings?.landing_showcase1_badge_num || '01')}</strong>
                <span>${escHtml(state.systemSettings?.landing_showcase1_badge_sub || 'Stay connected')}</span>
              </div>
            </div>
          </div>
        </section>

        <!-- FEATURES SECTION -->
        <section class="landing-features" id="features">
          <div class="section-container">
            <h2 class="section-title">${escHtml(state.systemSettings?.landing_features_title || 'Features')}</h2>
            <div class="features-grid">
              ${renderFeatureCards()}
            </div>
          </div>
        </section>

        <section class="landing-showcase landing-showcase-soft">
          <div class="section-container showcase-grid showcase-grid-reverse">
            <div class="showcase-visual showcase-visual-dashboard">
              <div class="mini-dashboard">
                <div class="mini-dashboard-head">
                  <span>${escHtml(state.systemSettings?.landing_showcase2_dash_title || 'Today at PUP San Juan')}</span>
                  <i class="fas fa-ellipsis-h"></i>
                </div>
                <div class="mini-dashboard-row clickable-dash-row" onclick="window._guestLogin('announcements')" title="View Campus Announcements" role="button" tabindex="0">
                  <i class="fas fa-bullhorn"></i>
                  <span>${escHtml(state.systemSettings?.landing_showcase2_row1 || 'Campus announcements')}</span>
                  <button type="button" class="mini-dash-btn" onclick="event.stopPropagation(); window._guestLogin('announcements')">View</button>
                </div>
                <div class="mini-dashboard-row clickable-dash-row" onclick="window._guestLogin('documents')" title="Open Document Templates" role="button" tabindex="0">
                  <i class="fas fa-folder-open"></i>
                  <span>${escHtml(state.systemSettings?.landing_showcase2_row2 || 'Document templates')}</span>
                  <button type="button" class="mini-dash-btn" onclick="event.stopPropagation(); window._guestLogin('documents')">Open</button>
                </div>
                <div class="mini-dashboard-row clickable-dash-row" onclick="window._guestLogin('chatbot')" title="Chat with PUPBot AI" role="button" tabindex="0">
                  <i class="fas fa-robot"></i>
                  <span>${escHtml(state.systemSettings?.landing_showcase2_row3 || 'PUPBot AI assistant')}</span>
                  <button type="button" class="mini-dash-btn" onclick="event.stopPropagation(); window._guestLogin('chatbot')">Chat</button>
                </div>
              </div>
            </div>
            <div class="showcase-copy">
              <span class="section-kicker">${escHtml(state.systemSettings?.landing_showcase2_kicker || 'Designed around you')}</span>
              <h2 class="section-title">${escHtml(state.systemSettings?.landing_showcase2_title || 'A calmer way to navigate campus.')}</h2>
              <p>${escHtml(state.systemSettings?.landing_showcase2_desc || 'No more jumping between links, group chats, and scattered files. Your everyday campus tools live together in one thoughtful experience.')}</p>
              <div class="showcase-points">
                <span><i class="fas fa-check"></i> ${escHtml(state.systemSettings?.landing_showcase2_point1 || 'Clear and organized')}</span>
                <span><i class="fas fa-check"></i> ${escHtml(state.systemSettings?.landing_showcase2_point2 || 'Built for the PUP community')}</span>
                <span><i class="fas fa-check"></i> ${escHtml(state.systemSettings?.landing_showcase2_point3 || 'Available wherever you are')}</span>
              </div>
            </div>
          </div>
        </section>

        <!-- ABOUT SECTION -->
        <section class="landing-about" id="about" style="padding: 80px 0; border-top: 1px solid var(--border);">
          <div class="section-container" style="max-width: 800px; margin: 0 auto; text-align: center;">
            <h2 class="section-title" style="margin-bottom: 24px;">${escHtml(state.systemSettings?.landing_about_title || ('About ' + (state.systemSettings?.app_title || 'PUPSJ HUB')))}</h2>
            <p style="font-size: 15px; color: var(--text-secondary); line-height: 1.8; margin-bottom: 0;">${escHtml(state.systemSettings?.landing_about_desc || state.systemSettings?.app_description || 'PUPSJ HUB is the centralized campus portal designed exclusively for the Polytechnic University of the Philippines San Juan Campus. Engineered to optimize campus communication and student organization coordination, this portal serves as a unified progressive portal for faculty, students, and campus administrators alike.')}</p>
          </div>
        </section>

        <!-- FOOTER -->
        <footer class="landing-footer">
          <div class="footer-container landing-footer-inner">
            <p>${escHtml(state.systemSettings?.landing_footer_text || '© 2026 PUPSJ HUB. All Rights Reserved. Dedicated to Academic Excellence.')}</p>
            <div class="landing-footer-links">
              <a href="#" onclick="event.preventDefault(); window._openLegalModal('privacy')">Privacy Policy (RA 10173)</a>
              <span aria-hidden="true">·</span>
              <a href="#" onclick="event.preventDefault(); window._openLegalModal('terms')">Terms of Use</a>
            </div>
          </div>
        </footer>
      </div>
    </div>
  `;
}
