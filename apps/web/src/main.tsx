import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';

async function purgeLegacyServiceWorkersAndCaches() {
  let unregisteredCount = 0;
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      if (regs.length > 0) {
        const results = await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
        unregisteredCount = results.filter(Boolean).length;
      }
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
    }
  } catch {
    // ignore browser restrictions
  }

  if (unregisteredCount > 0) {
    try {
      const flag = 'bg_v2_sw_cleaned';
      if (!sessionStorage.getItem(flag)) {
        sessionStorage.setItem(flag, '1');
        window.location.reload();
        return;
      }
    } catch {
      // ignore sessionStorage errors
    }
  }
}

void purgeLegacyServiceWorkersAndCaches();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
