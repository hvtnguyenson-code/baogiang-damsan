import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';

async function setupServiceWorkerV2() {
  if (!('serviceWorker' in navigator)) return;

  try {
    // Trong dev (localhost/127.0.0.1): gỡ bỏ SW để tránh cache cũ khi phát triển
    const isLocalDev =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (isLocalDev) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      return;
    }

    // Dọn dẹp mọi SW V1 (khác /sw.js)
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const reg of regs) {
      const scriptUrl = reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
      if (scriptUrl && !scriptUrl.endsWith('/sw.js')) {
        await reg.unregister().catch(() => false);
      }
    }

    // Khi có SW V2 mới tiếp quản -> reload đúng 1 lần (chống lặp vô hạn)
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      try {
        const flag = 'bg_v2_sw_reloaded';
        if (sessionStorage.getItem(flag) === '1') return;
        sessionStorage.setItem(flag, '1');
      } catch {
        // ignore storage errors
      }
      refreshing = true;
      window.location.reload();
    });

    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });

    // Tự kiểm tra bản mới mỗi khi người dùng quay lại ứng dụng
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void registration.update().catch(() => {});
      }
    });
  } catch {
    // ignore browser SW restrictions
  }
}

void setupServiceWorkerV2();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
