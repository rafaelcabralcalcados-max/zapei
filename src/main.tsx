import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { initAppearancePrefs } from './lib/appearancePrefs';
import './index.css';

initAppearancePrefs();

if (typeof document !== 'undefined') {
  const syncPageVisibilityClass = () => {
    document.documentElement.classList.toggle(
      'chatfi-page-hidden',
      document.visibilityState === 'hidden'
    );
  };
  syncPageVisibilityClass();
  document.addEventListener('visibilitychange', syncPageVisibilityClass);

  // Dynamically keep the app fitted to the exact visible screen height on every phone,
  // tablet, iPad (portrait/landscape/Split View), and when mobile keyboards open/close.
  let vpRaf = 0;
  const syncViewportHeight = () => {
    if (vpRaf) cancelAnimationFrame(vpRaf);
    vpRaf = requestAnimationFrame(() => {
      vpRaf = 0;
      const vv = window.visualViewport;
      if (vv && vv.scale <= 1.01 && vv.height > 200) {
        document.documentElement.style.setProperty('--app-height', `${Math.round(vv.height)}px`);
      } else {
        document.documentElement.style.removeProperty('--app-height');
      }
    });
  };
  syncViewportHeight();
  window.addEventListener('resize', syncViewportHeight, { passive: true });
  window.addEventListener('orientationchange', syncViewportHeight, { passive: true });
  window.visualViewport?.addEventListener('resize', syncViewportHeight, { passive: true });
}

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    // Activate the updated service worker immediately so next reload/reopen uses fresh CSS & assets
    void updateSW(false);
  },
  onNeedReload() {
    // Never force-reload mid-session while the user is navigating.
  },
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    void registration.update().catch(() => {});
  },
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
