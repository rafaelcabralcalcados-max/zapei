import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { initAppearancePrefs } from './lib/appearancePrefs';
import './index.css';

initAppearancePrefs();

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });
}

if (typeof document !== 'undefined') {
  const syncPageVisibilityClass = () => {
    document.documentElement.classList.toggle(
      'chatfi-page-hidden',
      document.visibilityState === 'hidden'
    );
  };
  syncPageVisibilityClass();
  document.addEventListener('visibilitychange', syncPageVisibilityClass);
}

registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    let lastSwCheckMs = Date.now();
    const SW_UPDATE_COOLDOWN_MS = 30 * 60 * 1000;
    void registration.update().catch(() => {});
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          const now = Date.now();
          if (now - lastSwCheckMs >= SW_UPDATE_COOLDOWN_MS) {
            lastSwCheckMs = now;
            void registration.update().catch(() => {});
          }
        }
      });
    }
  },
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
