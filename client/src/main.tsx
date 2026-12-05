import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/globals.css';
import { useCanvasStore } from './stores/canvas.store';
import { useWorkspaceStore } from './stores/workspace.store';
import { setMockOnDeviceTranscriber } from './lib/speech/ondevice';
import { injectTranscript } from './lib/speech/testBridge';

// Handle for the Playwright checks (e2e/checks.mjs): dev server, or a build made with VITE_E2E_HANDLE=1.
// The deployed build does not set it. Speech helpers let checks drive the mic without a real model.
if (import.meta.env.DEV || import.meta.env.VITE_E2E_HANDLE) {
  (window as unknown as { __canvasgpt: unknown }).__canvasgpt = {
    canvas: useCanvasStore,
    workspace: useWorkspaceStore,
    speech: { setMockOnDeviceTranscriber, injectTranscript },
  };
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Offline-capable app shell. index.html stays network-first (see sw/sw.template.js), so new deploys
// are picked up on the next load. Skipped in dev, where Vite serves modules directly.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    setTimeout(() => sessionStorage.removeItem('canvasgpt-chunk-reload'), 10000);
  });
}

// A lazy chunk that vanished (new deploy while this tab was open): reload once to get the new build.
window.addEventListener('vite:preloadError', () => {
  if (sessionStorage.getItem('canvasgpt-chunk-reload') === '1') return;
  sessionStorage.setItem('canvasgpt-chunk-reload', '1');
  location.reload();
});
