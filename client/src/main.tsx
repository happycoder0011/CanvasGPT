import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/globals.css';
import { useCanvasStore } from './stores/canvas.store';
import { useWorkspaceStore } from './stores/workspace.store';
import { setMockOnDeviceTranscriber } from './lib/speech/ondevice';
import { injectTranscript } from './lib/speech/testBridge';

// Dev-only handle for the Playwright checks (e2e/checks.mjs). Not present in production builds.
if (import.meta.env.DEV) {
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
