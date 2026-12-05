import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/globals.css';
import { useCanvasStore } from './stores/canvas.store';
import { useWorkspaceStore } from './stores/workspace.store';

// Dev-only handle for the Playwright checks (e2e/checks.mjs). Not present in production builds.
if (import.meta.env.DEV) {
  (window as unknown as { __canvasgpt: unknown }).__canvasgpt = { canvas: useCanvasStore, workspace: useWorkspaceStore };
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
